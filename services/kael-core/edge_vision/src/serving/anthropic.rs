use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde_json::{Map, Value, json};

use super::host::{Body, Request, Signal, fetch};
use super::model::{Failure, ModelRequest, ModelTurn, ProviderError, Usage, classify, classify_status, usage_count};
use super::sse::Events;
use super::text::{clip, parse};

pub const ENDPOINT: &str = "https://api.anthropic.com/v1/messages";
pub const VERSION: &str = "2026-10-21";
pub const HAIKU: &str = "claude-haiku-5-5";
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
const FALLBACK_MODELS: [&str; 4] = ["claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"];

#[derive(Clone, Debug)]
pub struct Config {
    pub api_key: String,
    pub model: String,
    pub effort: String,
    pub timeout_ms: f64,
    pub server_fallback: bool,
    pub thinking_disabled: bool,
}

impl Config {
    pub fn haiku(&self) -> Self {
        Self { model: HAIKU.to_owned(), effort: "low".to_owned(), server_fallback: false, ..self.clone() }
    }

    fn falls_back(&self) -> bool {
        self.server_fallback && FALLBACK_MODELS.contains(&self.model.as_str())
    }
}

pub fn valid_model(model: &str) -> bool {
    model.strip_prefix("claude-").is_some_and(|rest| (1..=72).contains(&rest.len())
        && rest.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte)))
}

fn messages(transcript: &[Value], model: &str) -> Vec<Value> {
    transcript.iter().map(|item| match item["role"].as_str() {
        Some("user") => json!({"role": "user", "content": item["text"]}),
        Some("tool") => json!({"role": "user", "content": item["results"].as_array().into_iter().flatten().map(|result| json!({
            "type": "tool_result", "tool_use_id": result["callId"], "content": result["content"], "is_error": result["isError"]})).collect::<Vec<_>>()}),
        _ => {
            let state = &item["providerState"];
            if state["provider"] == "anthropic" && state["model"] == model && state["data"].is_array() {
                return json!({"role": "assistant", "content": state["data"]});
            }
            let text = item["text"].as_str().filter(|text| !text.is_empty()).map(|text| json!({"type": "text", "text": text}));
            let calls = item["toolCalls"].as_array().into_iter().flatten()
                .map(|call| json!({"type": "tool_use", "id": call["id"], "name": call["name"], "input": call["input"]}));
            json!({"role": "assistant", "content": text.into_iter().chain(calls).collect::<Vec<_>>()})
        }
    }).collect()
}

pub fn request_body(config: &Config, request: &ModelRequest) -> Value {
    let mut body = json!({
        "model": config.model, "max_tokens": request.max_output_tokens, "stream": true,
        "system": [{"type": "text", "text": request.system, "cache_control": {"type": "ephemeral"}}],
        "messages": messages(&request.transcript, &config.model),
    });
    if config.model != "claude-haiku-4-5-20251001" && config.model != "claude-haiku-4-5" { body["output_config"] = json!({"effort": config.effort}); }
    if config.thinking_disabled { body["thinking"] = json!({"type": "disabled"}); }
    if !request.tools.is_empty() {
        body["tools"] = request.tools.iter().map(|tool| json!({"name": tool["name"], "description": tool["description"],
            "input_schema": tool["inputSchema"], "eager_input_streaming": true})).collect();
    }
    if config.falls_back() { body["fallbacks"] = json!("default"); }
    body
}

fn broken(message: &str, started: bool) -> Failure {
    Failure::Provider(ProviderError::new("anthropic", "incomplete", message, started))
}

pub fn request(config: &Config, body: String) -> Request {
    let mut headers = vec![("content-type", "application/json".to_owned()), ("x-api-key", config.api_key.clone()), ("anthropic-version", VERSION.to_owned())];
    if config.falls_back() { headers.push(("anthropic-beta", FALLBACK_BETA.to_owned())); }
    Request { url: ENDPOINT.to_owned(), method: "POST", headers, body: Body::Text(body), strict: true }
}

pub async fn complete(config: &Config, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
    let signal = request.signal.within(config.timeout_ms);
    let mut started = false;
    let sent = self::request(config, request_body(config, request).to_string());
    finish(config, stream(config, sent, signal, &mut started, on_text).await, request.signal, signal, &started)
}

pub async fn complete_raw(config: &Config, body: String, request: Signal, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
    let signal = request.within(config.timeout_ms);
    let mut started = false;
    finish(config, stream(config, self::request(config, body), signal, &mut started, on_text).await, request, signal, &started)
}

fn finish(_: &Config, outcome: Result<ModelTurn, Failure>, request: Signal, signal: Signal, started: &bool) -> Result<ModelTurn, ProviderError> {
    outcome.map_err(|failure| match failure {
        Failure::Syntax => ProviderError::new("anthropic", if *started { "incomplete" } else { "server" }, "Anthropic sent malformed stream data.", *started),
        failure => classify("anthropic", failure, request, signal, *started),
    })
}

async fn stream(config: &Config, sent: Request, signal: Signal, started: &mut bool, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, Failure> {
    let response = fetch(sent, signal).await?;
    if !response.ok() {
        let mut error = ProviderError::new("anthropic", classify_status(response.status), &format!("Anthropic responded with HTTP {}.", response.status), false);
        error.http_status = Some(response.status);
        return Err(error.into());
    }
    if !response.has_body { return Err(broken("The provider did not return a stream body.", false)); }
    let mut blocks: BTreeMap<i64, Value> = BTreeMap::new();
    let mut open: BTreeSet<i64> = BTreeSet::new();
    let mut partial: HashMap<i64, String> = HashMap::new();
    let mut invalid: BTreeSet<i64> = BTreeSet::new();
    let (mut opened, mut finished, mut terminal_usage) = (false, false, false);
    let mut text = String::new();
    let mut stop_reason = "other";
    let mut usage = Usage::default();
    let mut served: Option<String> = None;
    let mut events = Events::new(response, signal);
    while let Some(message) = events.next().await? {
        let data = parse(&message).ok_or(Failure::Syntax)?;
        let index = data["index"].as_i64().unwrap_or(-1);
        if finished { return Err(broken("Data followed message_stop.", *started)); }
        match data["type"].as_str() {
            Some("message_start") => {
                if opened { return Err(broken("Duplicate message_start.", *started)); }
                opened = true;
                served = data["message"]["model"].as_str().filter(|model| valid_model(model)).map(str::to_owned);
                let reported = &data["message"]["usage"];
                let optional = |name: &str| if reported.get(name).is_some() { usage_count(&reported[name]) } else { Some(0) };
                let (Some(input), Some(cached), Some(created)) = (usage_count(&reported["input_tokens"]), optional("cache_read_input_tokens"), optional("cache_creation_input_tokens")) else {
                    return Err(broken("The input usage was malformed.", *started));
                };
                usage.input = input + created + cached;
                usage.cached = cached;
            }
            Some("content_block_start") => {
                if !opened || stop_reason != "other" || !(0..=100).contains(&index) || blocks.contains_key(&index) {
                    return Err(broken("Unexpected content block.", *started));
                }
                open.insert(index);
                let mut block = data["content_block"].clone();
                if block["type"] == "tool_use" {
                    partial.insert(index, String::new());
                    block["input"] = Value::Object(Map::new());
                }
                blocks.insert(index, block);
            }
            Some("content_block_delta") => {
                let delta = &data["delta"];
                let Some(block) = blocks.get_mut(&index).filter(|_| open.contains(&index)) else { return Err(broken("Unexpected content delta.", *started)) };
                let mut append = |field: &str, more: &str| block[field] = json!(format!("{}{more}", block[field].as_str().unwrap_or_default()));
                match (delta["type"].as_str(), delta["text"].as_str(), delta["partial_json"].as_str(), delta["thinking"].as_str(), delta["signature"].as_str()) {
                    (Some("text_delta"), Some(more), ..) => {
                        append("text", more);
                        text.push_str(more);
                        *started = true;
                        on_text(more);
                    }
                    (Some("input_json_delta"), _, Some(more), ..) => partial.entry(index).or_default().push_str(more),
                    (Some("thinking_delta"), _, _, Some(more), _) => append("thinking", more),
                    (Some("signature_delta"), _, _, _, Some(signature)) => block["signature"] = json!(signature),
                    _ => {}
                }
            }
            Some("content_block_stop") => {
                if !open.remove(&index) { return Err(broken("Unexpected content stop.", *started)); }
                if let Some(block) = blocks.get_mut(&index).filter(|block| block["type"] == "tool_use") {
                    let raw = partial.get(&index).map(String::as_str).unwrap_or_default();
                    if !raw.is_empty() {
                        match parse(raw) {
                            Some(input) => block["input"] = input,
                            None => {
                                block["input"] = json!({"invalid_json": clip(raw, 2000)});
                                invalid.insert(index);
                            }
                        }
                    }
                }
            }
            Some("message_delta") => {
                if let Some(reason) = data["delta"].get("stop_reason") {
                    stop_reason = match reason.as_str() {
                        Some("end_turn" | "stop_sequence") => "end_turn",
                        Some("tool_use") => "tool_use",
                        Some("max_tokens") => "max_tokens",
                        Some("refusal") => "refusal",
                        _ => "other",
                    };
                }
                if let Some(output) = usage_count(&data["usage"]["output_tokens"]) {
                    usage.output = output;
                    terminal_usage = true;
                }
            }
            Some("message_stop") => finished = true,
            Some("error") => {
                let kind = if *started { "incomplete" } else if data["error"]["type"] == "overloaded_error" { "overloaded" } else { "server" };
                return Err(ProviderError::new("anthropic", kind, "Anthropic reported a stream error.", *started).into());
            }
            _ => {}
        }
    }
    let called = blocks.values().any(|block| block["type"] == "tool_use");
    if !finished || !opened || !terminal_usage || stop_reason == "other" || !open.is_empty() || ((stop_reason == "tool_use") != called && stop_reason != "max_tokens") {
        return Err(broken("The Anthropic stream ended before completion.", *started));
    }
    let tool_calls = blocks.iter().filter(|(_, block)| block["type"] == "tool_use").map(|(index, block)| json!({
        "id": block["id"], "name": block["name"], "input": if invalid.contains(index) { Value::Null } else { block["input"].clone() }})).collect();
    let model = served.unwrap_or_else(|| config.model.clone());
    Ok(ModelTurn {
        provider: "anthropic", model: model.clone(), requested_model: config.model.clone(), http_status: None, text, tool_calls, stop_reason, usage,
        provider_state: json!({"provider": "anthropic", "model": model, "data": blocks.into_values().collect::<Vec<_>>()}),
    })
}
