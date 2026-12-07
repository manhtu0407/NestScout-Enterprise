use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::thread;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use pi_durable::ai::event_stream::AssistantMessageEventStream;
use pi_durable::ai::models::{Models, ModelsError};
use pi_durable::ai::registry::{Auth, Providers};
use pi_durable::ai::stream::error_stream;
use pi_durable::ai::types::{AssistantBlock, AssistantMessage, AssistantMessageEvent, DoneReason, DeferredHandle, Message, Model, SimpleStreamOptions, TranscriptContext, UserBlock, UserContent};
use pi_durable::cancel::CancelToken;
use serde_json::{Value, json};

use crate::config::Config;
use crate::runctx::{RunContext, lock};
use crate::order_reference::{self, Stream as ReferenceStream};
use crate::suggestion::HintFilter;

pub(crate) const TEXT_CAP: usize = 32_000;

pub fn supports_vision(provider: &str, model: &str) -> bool {
    match provider {
        "deepseek" => matches!(model, "deepseek-flash" | "deepseek-v4-flash" | "deepseek-v4-flash-vision-exp"),
        "anthropic" => matches!(model, "claude-fable-5-1" | "claude-fable-5-2" | "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5" | "claude-sonnet-5" | "claude-opus-5" | "claude-sonnet-4-5" | "claude-sonnet-4-5-20250929" | "claude-haiku-4-5" | "claude-haiku-4-5-20251001"),
        _ => false,
    }
}

pub fn contains_image(context: &TranscriptContext) -> bool {
    context.messages.iter().any(|message| match message {
        Message::User(user) => matches!(&user.content, UserContent::Blocks(blocks) if blocks.iter().any(|block| matches!(block, UserBlock::Image(_)))),
        Message::ToolResult(result) => result.content.iter().any(|block| matches!(block, UserBlock::Image(_))),
        _ => false,
    })
}

fn attach_run_image(ctx: &RunContext, context: &mut TranscriptContext) -> Result<(), ()> {
    let ids = lock(&ctx.context_media).clone();
    if ids.is_empty() {
        return if ctx.media_id.is_some() { Err(()) } else { Ok(()) };
    }
    if ids.len() > 4 || ctx.media_id.as_ref().is_some_and(|id| !ids.contains(id)) { return Err(()); }
    let mut images = Vec::new();
    for id in ids {
        let metadata = ctx.store.call("kael_media_for_run", json!({"p_run_id": ctx.run_id, "p_media_id": id})).map_err(|_| ())?;
        let path = metadata["path"].as_str().ok_or(())?;
        let hash = metadata["content_hash"].as_str().ok_or(())?;
        let size = metadata["byte_size"].as_u64().ok_or(())?;
        if metadata["id"].as_str() != Some(id.as_str()) { return Err(()); }
        let bytes = ctx.backend.get_kael_media(&ctx.actor.user_id, &id, path, size, hash).map_err(|_| ())?;
        images.push(serde_json::from_value(json!({"type": "text", "text": format!("Image attachment reference: {id}")})).map_err(|_| ())?);
        images.push(serde_json::from_value(json!({"type": "image", "data": STANDARD.encode(bytes), "mimeType": "image/png"})).map_err(|_| ())?);
    }
    let user = context.messages.iter_mut().rev().find_map(|message| match message { Message::User(user) => Some(user), _ => None }).ok_or(())?;
    let user = Arc::make_mut(user);
    let mut blocks = match &user.content {
        UserContent::Text(text) if text.is_empty() => Vec::new(),
        UserContent::Text(text) => vec![serde_json::from_value(json!({"type": "text", "text": text})).map_err(|_| ())?],
        UserContent::Blocks(blocks) => blocks.clone(),
    };
    blocks.extend(images);
    user.content = UserContent::Blocks(blocks);
    Ok(())
}

fn vision_model(mut model: Model) -> Option<Model> {
    let official_endpoint = match model.provider.as_str() {
        "deepseek" => model.api == "openai-completions" && model.base_url.trim_end_matches('/') == "https://api.deepseek.com",
        "anthropic" => model.api == "anthropic-messages" && model.base_url.trim_end_matches('/') == "https://api.anthropic.com",
        _ => false,
    };
    if !supports_vision(&model.provider, &model.id) || !official_endpoint {
        return None;
    }
    if !model.input.iter().any(|kind| kind == "image") {
        model.input.push("image".to_owned());
    }
    if let Some(compat) = model.compat.as_mut().and_then(Value::as_object_mut) {
        compat.remove("allowedFallbackModels");
    }
    Some(model)
}

pub fn build_providers(config: &Config) -> Providers {
    let mut providers = Providers::builtin();
    let mut custom = Vec::new();
    if let Some(deepseek) = &config.deepseek {
        let mut model = Model::new("deepseek", &deepseek.model, "openai-completions", 128_000, 8192, config.deepseek_thinking);
        model.base_url = deepseek.base_url.clone().unwrap_or_else(|| "https://api.deepseek.com".to_owned());
        custom.push(model);
    }
    if let Some(anthropic) = &config.anthropic {
        let mut model = providers
            .models()
            .iter()
            .find(|known| known.provider == "anthropic" && known.id == anthropic.model)
            .cloned()
            .unwrap_or_else(|| Model::new("anthropic", &anthropic.model, "anthropic-messages", 200_000, 8192, false));
        if let Some(base) = &anthropic.base_url {
            model.base_url = base.clone();
        } else if model.base_url.is_empty() {
            model.base_url = "https://api.anthropic.com".to_owned();
        }
        if !config.anthropic_fallback_models.is_empty() {
            let allowed: Vec<Value> = config.anthropic_fallback_models.iter().map(|id| json!({"model": id})).collect();
            let mut compat = model.compat.take().and_then(|existing| existing.as_object().cloned()).unwrap_or_default();
            compat.insert("allowedFallbackModels".into(), Value::Array(allowed));
            model.compat = Some(Value::Object(compat));
        }
        custom.push(model);
    }
    providers.add_models(custom);
    let deepseek_key = config.deepseek.as_ref().map(|provider| provider.api_key.clone());
    let anthropic_key = config.anthropic.as_ref().map(|provider| provider.api_key.clone());
    providers.set_auth(Arc::new(move |model: &Model| {
        let key = match model.provider.as_str() {
            "deepseek" => deepseek_key.clone(),
            "anthropic" => anthropic_key.clone(),
            _ => None,
        };
        key.map(|api_key| Auth { api_key: Some(api_key), ..Auth::default() })
            .ok_or_else(|| format!("no credential configured for provider {}", model.provider))
    }));
    providers
}

pub fn primary_ref(config: &Config) -> Option<(String, String)> {
    let first = config.route.first()?;
    let model = match first.as_str() {
        "deepseek" => config.deepseek.as_ref()?.model.clone(),
        "anthropic" => config.anthropic.as_ref()?.model.clone(),
        _ => return None,
    };
    Some((first.clone(), model))
}

fn fallback_ref(config: &Config) -> Option<(String, String)> {
    let second = config.route.get(1)?;
    let model = match second.as_str() {
        "anthropic" => config.anthropic.as_ref()?.model.clone(),
        _ => return None,
    };
    Some((second.clone(), model))
}

fn can_fall_back(message: &str) -> bool {
    let lowered = message.to_lowercase();
    ["429", "500", "502", "503", "504", "529", "overloaded", "rate limit", "timed out", "timeout", "connection", "network"]
        .iter()
        .any(|marker| lowered.contains(marker))
}

pub struct RunModels {
    inner: Arc<dyn Models + Send + Sync>,
    fallback: Option<(String, String)>,
    ctx: Arc<RunContext>,
}

impl RunModels {
    pub fn new(inner: Arc<dyn Models + Send + Sync>, config: &Config, ctx: Arc<RunContext>) -> Self {
        Self { inner, fallback: fallback_ref(config), ctx }
    }
}

fn publish_text(ctx: &RunContext, delta: &str, separated: &mut bool) {
    if ctx.overflow.load(Ordering::SeqCst) || ctx.hold_text.load(Ordering::SeqCst) {
        return;
    }
    let mut emitted = ctx.text_chars.load(Ordering::SeqCst);
    if !*separated {
        *separated = true;
        if emitted > 0 {
            ctx.emit(json!({"type": "message_delta", "text": "\n\n"}));
            emitted += 2;
        }
    }
    let remaining = TEXT_CAP.saturating_sub(emitted);
    let kept: String = delta.chars().take(remaining).collect();
    if kept.chars().count() < delta.chars().count() {
        ctx.overflow.store(true, Ordering::SeqCst);
    }
    emitted += kept.chars().count();
    ctx.text_chars.store(emitted, Ordering::SeqCst);
    if !kept.is_empty() {
        ctx.emit(json!({"type": "message_delta", "text": kept}));
    }
}

fn publish_visible(ctx: &RunContext, stream: &mut ReferenceStream, visible: &str, last: bool, separated: &mut bool) {
    let reads = lock(&ctx.executed).clone();
    let observed = order_reference::verified(&ctx.actor.mode, reads.values().filter(|entry| entry.outcome == "succeeded").map(|entry| &entry.content));
    let mut safe = stream.push(visible, &observed);
    if last {
        safe.push_str(&stream.finish(&observed));
    }
    if !safe.is_empty() {
        publish_text(ctx, &safe, separated);
    }
}

fn account_tokens(ctx: &RunContext, message: &AssistantMessage) {
    let value = serde_json::to_value(message).unwrap_or(Value::Null);
    ctx.input_tokens.fetch_add(value["usage"]["input"].as_u64().unwrap_or(0) as usize, Ordering::SeqCst);
    ctx.output_tokens.fetch_add(value["usage"]["output"].as_u64().unwrap_or(0) as usize, Ordering::SeqCst);
}

fn account_usage(ctx: &RunContext, message: &AssistantMessage) {
    account_tokens(ctx, message);
    *lock(&ctx.served) = Some((message.provider.clone(), message.model.clone()));
}

fn start_model_attempt(
    providers: &dyn Models, ctx: &RunContext, model: &Model, context: TranscriptContext,
    mut options: SimpleStreamOptions, purpose: &str,
) -> (AssistantMessageEventStream, Option<String>) {
    let Some(pilot) = &ctx.config.native_pilot else {
        return (providers.stream_simple(model, context, options), None);
    };
    let official = matches!((model.provider.as_str(), model.id.as_str(), model.api.as_str(), model.base_url.as_str()),
        ("deepseek", "deepseek-flash", "openai-completions", "https://api.deepseek.com")
        | ("anthropic", "claude-haiku-5-5", "anthropic-messages", "https://api.anthropic.com"));
    if !official || options.base_url.is_some() || options.api_key.is_some() || options.headers.is_some() || options.deferred {
        return (error_stream(model, "unsupported campaign model options".to_owned()), None);
    }
    if options.signal.as_ref().is_some_and(CancelToken::is_cancelled) {
        return (error_stream(model, "cancelled".to_owned()), None);
    }
    options.max_retries = Some(0);
    let max_output = options.max_tokens.unwrap_or(4096).clamp(1, 4096);
    options.max_tokens = Some(max_output);
    let attempt = crate::util::random_uuid();
    let reserved = ctx.store.call("kael_native_model_attempt", json!({
        "p_pilot": pilot, "p_run_id": ctx.run_id, "p_attempt": attempt, "p_action": "reserve",
        "p_model": model.id, "p_purpose": purpose, "p_max_output": max_output, "p_vision": contains_image(&context),
    }));
    if !matches!(reserved, Ok(Value::Bool(true))) {
        ctx.budget_hit.store(true, Ordering::SeqCst);
        return (error_stream(model, "campaign model reservation denied".to_owned()), None);
    }
    (providers.stream_simple(model, context, options), Some(attempt))
}

fn settle_model_attempt(ctx: &RunContext, attempt: Option<&str>, message: &AssistantMessage) {
    let (Some(pilot), Some(attempt)) = (&ctx.config.native_pilot, attempt) else { return };
    let usage = &message.usage;
    let Some(input) = usage.input.checked_add(usage.cache_read).and_then(|value| value.checked_add(usage.cache_write)) else { return };
    let settled = ctx.store.call("kael_native_model_attempt", json!({
        "p_pilot": pilot, "p_run_id": ctx.run_id, "p_attempt": attempt, "p_action": "settle",
        "p_served_model": message.model, "p_input": input, "p_output": usage.output,
    }));
    if !matches!(settled, Ok(Value::Bool(true))) {
        eprintln!("{}", json!({"event":"kael_campaign_reservation_retained","run_id":ctx.run_id,"attempt_id":attempt}));
    }
}

pub fn judge_scope(
    providers: &dyn Models, ctx: &RunContext, instructions: &str, input: Value, with_image: bool, cancel: &CancelToken,
) -> Option<String> {
    let calls = ctx.model_calls.fetch_add(1, Ordering::SeqCst) + 1;
    if calls > ctx.config.limits.max_model_calls {
        ctx.budget_hit.store(true, Ordering::SeqCst);
        return None;
    }
    let model = if with_image {
        let model = ctx.config.anthropic.as_ref()?;
        providers.get_model("anthropic", &model.model).and_then(vision_model)?
    } else {
        let (provider, model) = primary_ref(&ctx.config)?;
        providers.get_model(&provider, &model)?
    };
    let mut context = TranscriptContext { messages: vec![
        serde_json::from_value(json!({"role": "system", "content": instructions, "timestamp": 0})).ok()?,
        serde_json::from_value(json!({"role": "user", "content": input.to_string(), "timestamp": 0})).ok()?,
    ] };
    if with_image {
        attach_run_image(ctx, &mut context).ok()?;
    }
    let options = SimpleStreamOptions {
        signal: Some(cancel.clone()), max_tokens: Some(24), timeout_ms: Some(10_000), max_retries: Some(0),
        temperature: Some(0.0), ..Default::default()
    };
    let (stream, attempt) = start_model_attempt(providers, ctx, &model, context, options, "review");
    while let Some(event) = stream.next_event() {
        match event {
            AssistantMessageEvent::Done { reason, message } => {
                settle_model_attempt(ctx, attempt.as_deref(), &message);
                account_tokens(ctx, &message);
                if reason != DoneReason::Stop { return None; }
                eprintln!("{}", json!({"event":"kael_scope_model","run_id":ctx.run_id,"provider":message.provider,"model":message.model}));
                return match message.content.as_slice() {
                    [AssistantBlock::Text(text)] => Some(text.text.trim().to_owned()),
                    _ => None,
                };
            }
            AssistantMessageEvent::Error { error, .. } => { account_tokens(ctx, &error); return None; }
            _ => {}
        }
    }
    None
}

impl Models for RunModels {
    fn get_model(&self, provider: &str, id: &str) -> Option<Model> {
        self.inner.get_model(provider, id)
    }

    fn stream_simple(&self, model: &Model, mut context: TranscriptContext, mut options: SimpleStreamOptions) -> AssistantMessageEventStream {
        let calls = self.ctx.model_calls.fetch_add(1, Ordering::SeqCst) + 1;
        if calls > self.ctx.config.limits.max_model_calls.saturating_sub(u32::from(self.ctx.config.sovereignty_enabled)) {
            self.ctx.budget_hit.store(true, Ordering::SeqCst);
            return error_stream(model, "model call budget exhausted".to_owned());
        }
        if attach_run_image(&self.ctx, &mut context).is_err() {
            return error_stream(model, "the attached image is unavailable or unauthorized".to_owned());
        }
        let has_image = contains_image(&context);
        if has_image && (options.base_url.is_some() || options.api_key.is_some()) {
            return error_stream(model, "image input requires the configured provider endpoint and credentials".to_owned());
        }
        let requested = if has_image {
            vision_model(model.clone()).or_else(|| {
                let (provider, id) = self.fallback.as_ref()?;
                self.inner.get_model(provider, id).and_then(vision_model)
            })
        } else {
            Some(model.clone())
        };
        let Some(requested) = requested else {
            return error_stream(model, "no configured model supports image input".to_owned());
        };
        if self.ctx.config.sovereignty_enabled { options.max_retries = Some(0); }
        let out = AssistantMessageEventStream::new();
        if let Some(signal) = &options.signal {
            out.bind_cancel(signal);
        }
        let inner = Arc::clone(&self.inner);
        let ctx = Arc::clone(&self.ctx);
        let fallback = self.fallback.clone();
        let model = requested;
        let sink = out.clone();
        thread::spawn(move || {
            let (mut stream, mut attempt) = start_model_attempt(&*inner, &ctx, &model, context.clone(), options.clone(), "generation");
            let mut started = false;
            let mut separated = false;
            let mut hint = HintFilter::default();
            let mut references = ReferenceStream::default();
            let mut switched = has_image && fallback.as_ref().is_some_and(|(provider, id)| *provider == model.provider && *id == model.id);
            while let Some(mut event) = stream.next_event() {
                match &event {
                    AssistantMessageEvent::TextDelta { delta, .. } => {
                        started = true;
                        publish_visible(&ctx, &mut references, &hint.push(delta), false, &mut separated);
                    }
                    AssistantMessageEvent::ToolcallStart { .. } => started = true,
                    AssistantMessageEvent::Done { message, .. } => {
                        settle_model_attempt(&ctx, attempt.as_deref(), message);
                        account_usage(&ctx, message);
                    }
                    AssistantMessageEvent::Error { error, .. } => {
                        let message = error.error_message.clone().unwrap_or_default();
                        let next = fallback.as_ref().filter(|_| !started && !switched && can_fall_back(&message));
                        if let Some((provider, id)) = next
                            && let Some(alternative) = inner.get_model(provider, id).and_then(|candidate| if has_image { vision_model(candidate) } else { Some(candidate) })
                        {
                            let allowed = !ctx.config.sovereignty_enabled || ctx.model_calls.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |count| {
                                (count < ctx.config.limits.max_model_calls.saturating_sub(1)).then_some(count + 1)
                            }).is_ok();
                            if allowed {
                                switched = true;
                                let mut unreasoned = options.clone();
                                unreasoned.reasoning = None;
                                (stream, attempt) = start_model_attempt(&*inner, &ctx, &alternative, context.clone(), unreasoned, "fallback");
                                continue;
                            }
                        }
                        account_usage(&ctx, error);
                    }
                    _ => {}
                }
                if has_image && let AssistantMessageEvent::Error { error, .. } = &mut event {
                    let raw = error.error_message.as_deref().unwrap_or_default().to_lowercase();
                    let denied = ["401", "403", "402", "400", "credential", "unauthorized", "billing"].iter().any(|part| raw.contains(part));
                    error.error_message = Some(if denied { "provider credential or request error" } else { "provider error" }.to_owned());
                    error.diagnostics = None;
                }
                let terminal = matches!(event, AssistantMessageEvent::Done { .. } | AssistantMessageEvent::Error { .. });
                if terminal {
                    publish_visible(&ctx, &mut references, &hint.finish(), true, &mut separated);
                }
                sink.push(event);
                if terminal {
                    break;
                }
            }
            publish_visible(&ctx, &mut references, &hint.finish(), true, &mut separated);
            sink.end(None);
        });
        out
    }

    fn fetch_deferred(&self, model: &Model, handle: &DeferredHandle, signal: &CancelToken) -> Result<AssistantMessage, ModelsError> {
        if self.ctx.config.native_pilot.is_some() { return Err(ModelsError("deferred campaign requests are disabled".into())); }
        self.inner.fetch_deferred(model, handle, signal)
    }

    fn cancel_deferred(&self, model: &Model, handle: &DeferredHandle, signal: &CancelToken) -> Result<(), ModelsError> {
        if self.ctx.config.native_pilot.is_some() { return Err(ModelsError("deferred campaign requests are disabled".into())); }
        self.inner.cancel_deferred(model, handle, signal)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize};
    use std::sync::{Arc, Mutex};
    use std::thread;

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use pi_durable::ai::event_stream::AssistantMessageEventStream;
    use pi_durable::ai::models::{Models, ModelsError};
    use pi_durable::ai::stream::error_stream;
    use pi_durable::ai::transform::transform_messages;
    use pi_durable::ai::types::{AssistantMessage, DeferredHandle, Message, Model, SimpleStreamOptions, TranscriptContext};
    use pi_durable::cancel::CancelToken;
    use serde_json::json;
    use sha2::{Digest, Sha256};

    use super::{RunModels, contains_image, supports_vision, vision_model};
    use crate::backend::Backend;
    use crate::config::Config;
    use crate::events::EventLog;
    use crate::policy::Actor;
    use crate::runctx::RunContext;
    use crate::store::Store;

    struct CapturingModels(Arc<Mutex<Option<(String, TranscriptContext)>>>);

    impl Models for CapturingModels {
        fn get_model(&self, provider: &str, id: &str) -> Option<Model> {
            let mut model = Model::new(provider, id, "anthropic-messages", 1000, 100, false);
            model.base_url = "https://api.anthropic.com".to_owned();
            Some(model)
        }
        fn stream_simple(&self, model: &Model, context: TranscriptContext, _: SimpleStreamOptions) -> AssistantMessageEventStream {
            *self.0.lock().expect("capture") = Some((model.id.clone(), context));
            error_stream(model, "fixture finished".to_owned())
        }
        fn fetch_deferred(&self, _: &Model, _: &DeferredHandle, _: &CancelToken) -> Result<AssistantMessage, ModelsError> {
            Err(ModelsError("not used".into()))
        }
        fn cancel_deferred(&self, _: &Model, _: &DeferredHandle, _: &CancelToken) -> Result<(), ModelsError> {
            Err(ModelsError("not used".into()))
        }
    }

    #[test]
    fn vision_capability_requires_a_known_model() {
        assert!(supports_vision("deepseek", "deepseek-flash"));
        assert!(supports_vision("anthropic", "claude-sonnet-5-5"));
        assert!(!supports_vision("deepseek", "deepseek-v4-pro"));
        assert!(!supports_vision("anthropic", "claude-unknown"));
        assert!(!supports_vision("other", "deepseek-flash"));
    }

    #[test]
    fn image_models_are_marked_for_serialization_and_disable_unchecked_server_fallback() {
        let mut model = Model::new("deepseek", "deepseek-flash", "openai-completions", 1000, 100, false);
        model.base_url = "https://api.deepseek.com".to_owned();
        model.compat = Some(json!({"allowedFallbackModels": [{"model": "deepseek-v4-pro"}], "other": true}));
        let model = vision_model(model).expect("known vision model");
        assert!(model.input.contains(&"image".to_owned()));
        assert!(model.compat.as_ref().expect("compat").get("allowedFallbackModels").is_none());
        assert_eq!(model.compat.expect("compat")["other"], true);
        assert!(vision_model(Model::new("deepseek", "deepseek-v4-pro", "openai-completions", 1000, 100, false)).is_none());
        let mut proxy = Model::new("anthropic", "claude-opus-5-5", "anthropic-messages", 1000, 100, false);
        proxy.base_url = "https://api.deepseek.com/anthropic".to_owned();
        assert!(vision_model(proxy).is_none());
    }

    #[test]
    fn detects_image_blocks_in_user_and_tool_messages() {
        let user: Message = serde_json::from_value(json!({"role": "user", "content": [
            {"type": "text", "text": "Hello"}, {"type": "image", "data": "AA==", "mimeType": "image/png"}
        ], "timestamp": 1})).expect("user message");
        let text: Message = serde_json::from_value(json!({"role": "user", "content": "Hello", "timestamp": 1})).expect("text message");
        let tool: Message = serde_json::from_value(json!({"role": "toolResult", "toolCallId": "1", "toolName": "test", "content": [
            {"type": "image", "data": "AA==", "mimeType": "image/png"}
        ], "isError": false, "timestamp": 1})).expect("tool message");
        assert!(contains_image(&TranscriptContext { messages: vec![user] }));
        assert!(contains_image(&TranscriptContext { messages: vec![tool] }));
        assert!(!contains_image(&TranscriptContext { messages: vec![text] }));
    }

    #[test]
    fn vision_model_preserves_image_through_provider_transformation() {
        let user: Message = serde_json::from_value(json!({"role": "user", "content": [
            {"type": "text", "text": "Describe this"}, {"type": "image", "data": "AA==", "mimeType": "image/png"}
        ], "timestamp": 1})).expect("user message");
        let mut model = Model::new("deepseek", "deepseek-flash", "openai-completions", 1000, 100, false);
        model.base_url = "https://api.deepseek.com".to_owned();
        let transformed = transform_messages(&[user], &vision_model(model).expect("vision model"), None);
        assert!(contains_image(&TranscriptContext { messages: transformed }));
    }

    #[test]
    fn run_image_is_loaded_and_routed_to_vision_fallback() {
        let owner = "00000000-0000-4000-8000-000000000001";
        let media = "00000000-0000-4000-8000-000000000002";
        let run = "00000000-0000-4000-8000-000000000003";
        let bytes = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=").expect("PNG fixture");
        let hash = format!("{:x}", Sha256::digest(&bytes));
        let listener = TcpListener::bind("127.0.0.1:0").expect("listener");
        let address = listener.local_addr().expect("address");
        let data = bytes.clone();
        let server = thread::spawn(move || {
            for index in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut reader = BufReader::new(stream.try_clone().expect("clone"));
                let mut first = String::new();
                reader.read_line(&mut first).expect("request line");
                let mut length = 0usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).expect("header");
                    if line == "\r\n" || line.is_empty() { break; }
                    if let Some((name, value)) = line.split_once(':') && name.eq_ignore_ascii_case("content-length") {
                        length = value.trim().parse().expect("length");
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).expect("body");
                let response = if index == 0 {
                    assert!(first.contains("/rest/v1/rpc/kael_media_for_run"));
                    json!({"id": media, "path": format!("{owner}/{media}.png"), "content_hash": hash, "byte_size": data.len()}).to_string().into_bytes()
                } else {
                    assert!(first.contains("/storage/v1/object/authenticated/kael-media/"));
                    data.clone()
                };
                write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", response.len()).expect("response headers");
                stream.write_all(&response).expect("response body");
            }
        });
        let values = HashMap::from([
            ("SUPABASE_URL", format!("http://{address}")), ("SUPABASE_ANON_KEY", "test-anon".into()),
            ("SUPABASE_SERVICE_ROLE_KEY", "test-service".into()), ("KAEL_DURABLE_DATA_DIR", "/tmp/kael-test".into()),
            ("KAEL_DURABLE_ALLOW_TEMP", "1".into()), ("DEEPSEEK_API_KEY", "test-key".into()),
            ("KAEL_DEEPSEEK_MODEL", "deepseek-v4-pro".into()), ("ANTHROPIC_API_KEY", "test-key".into()),
            ("KAEL_ANTHROPIC_MODEL", "claude-sonnet-5-5".into()),
        ]);
        let config = Arc::new(Config::from_env(|key| values.get(key).cloned()).expect("config"));
        let backend = Backend::new(&config);
        let ctx = Arc::new(RunContext {
            config: Arc::clone(&config), backend: backend.clone(), store: Store::new(backend, owner, None),
            catalog: Vec::new(), offered: Vec::new(), actor: Actor { user_id: owner.into(), capabilities: HashSet::new(), mode: "client".into() },
            run_id: run.into(), conversation_id: owner.into(), media_id: Some(media.into()), context_media: Mutex::new(vec![media.into()]), log: Arc::new(EventLog::memory(run, Vec::new())),
            token: Mutex::new(None), tasks: Mutex::new(HashMap::new()), tasks_loaded: AtomicBool::new(false), scope: Mutex::new(None), latest_text: Mutex::new(String::new()), research_started: AtomicBool::new(false), hold_text: AtomicBool::new(false),
            executed: Mutex::new(HashMap::new()), tool_calls: AtomicU32::new(0), model_calls: AtomicU32::new(0), text_chars: AtomicUsize::new(0),
            overflow: AtomicBool::new(false), budget_hit: AtomicBool::new(false), lease_lost: AtomicBool::new(false), input_tokens: AtomicUsize::new(0),
            output_tokens: AtomicUsize::new(0), served: Mutex::new(None), web_sources: Mutex::default(),
        });
        let captured = Arc::new(Mutex::new(None));
        let inner: Arc<dyn Models + Send + Sync> = Arc::new(CapturingModels(Arc::clone(&captured)));
        let models = RunModels::new(inner, &config, ctx);
        let mut primary = Model::new("deepseek", "deepseek-v4-pro", "openai-completions", 1000, 100, false);
        primary.base_url = "https://api.deepseek.com".into();
        let user: Message = serde_json::from_value(json!({"role": "user", "content": "What do you see?", "timestamp": 1})).expect("message");
        let stream = models.stream_simple(&primary, TranscriptContext { messages: vec![user] }, SimpleStreamOptions::default());
        while stream.next_event().is_some() {}
        server.join().expect("server");
        let captured = captured.lock().expect("capture");
        let (model, context) = captured.as_ref().expect("model was called");
        assert_eq!(model, "claude-sonnet-5-5");
        assert!(contains_image(context));
        let value = serde_json::to_value(&context.messages).expect("serialize context");
        assert_eq!(value[0]["content"][2]["data"], STANDARD.encode(bytes));
    }
}
