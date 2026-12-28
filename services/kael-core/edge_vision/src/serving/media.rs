use serde_json::{Value, json};

use super::anthropic;
use super::config::Config;
use super::host::{Body, Halt, Request, Response, Signal, fetch, inbound, log, mono, refresh, uuid, wall_ms};
use super::model::{ModelRequest, ModelTurn, ProviderError};
use super::provider::Provider;
use super::reply::{Reply, failure, open};
use super::store::{Fault, Rest, ServerRpc, Store, service_headers};
use super::text::{hash, hex, hex_digest, hmac, parse, safe_integer, uuid_text, valid_uuid};
use crate::domain_contract::{OUTLET_HAZARD_REPLY, OUTPUT_POLICY, REDIRECT, VISION_POLICY, active_outlet_hazard, allows_reply};
use crate::media::{DecodedDimensions, NormalizedImage, normalize_image_for_edge};
use crate::{photo_step, pricing};

pub const MAX_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_PHOTOS: usize = 3;
const MAX_RESERVATION: u64 = 333_333;

#[derive(Clone, Default)]
pub struct Inference {
    pub session: Option<String>,
    pub signing_key: Option<Vec<u8>>,
    pub checked_at: u64,
    pub domain: bool,
    pub photos: bool,
    pub review_pilot: Option<String>,
    pub authorized: bool,
}

#[derive(Clone, Default)]
pub struct Vision {
    pub user: Option<String>,
    pub inference: Option<Inference>,
}

pub fn normalized(bytes: &[u8], mime: &str) -> Option<(NormalizedImage, DecodedDimensions)> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES || !matches!(mime, "image/png" | "image/jpeg" | "image/webp") { return None; }
    normalize_image_for_edge(bytes, mime, Some(1120)).ok().filter(|(image, _)| !image.bytes.is_empty() && image.bytes.len() <= MAX_BYTES && image.width > 0 && image.height > 0)
}

fn priced(built: Option<(Vec<u8>, u64)>, now: i64, checked_at: u64) -> Option<String> {
    let (body, max_output) = built?;
    pricing::reservation(u64::try_from(now).ok()?, checked_at, 500_000, 625_000, 2_500_000, max_output).filter(|amount| (1..=MAX_RESERVATION).contains(amount))?;
    String::from_utf8(body).ok()
}

pub fn image_body(image: &[u8], body: &str, index: usize, now: i64, checked_at: u64) -> Option<String> {
    if body.is_empty() || body.len() > 128 * 1024 { return None; }
    let (png, _) = normalized(image, "image/png")?;
    let max_output = parse(body)?["max_tokens"].as_u64()?;
    priced(crate::provider::image_request(body.as_bytes(), &png.bytes, index).map(|built| (built, max_output)), now, checked_at)
}

pub fn photos_body(photos: &[Vec<u8>], request: &Value, now: i64, checked_at: u64) -> Option<String> {
    let kept: Option<Vec<Vec<u8>>> = photos.iter().map(|photo| normalized(photo, "image/png").map(|(image, _)| image.bytes)).collect();
    priced(crate::provider::photos_request(request.to_string().as_bytes(), &kept?, photo_step::INSTRUCTION, photo_step::schema()), now, checked_at)
}

fn storage_headers(key: &str) -> Vec<(&'static str, String)> {
    service_headers(key).into_iter().filter(|(name, _)| *name != "content-type").collect()
}

async fn stored(config: &Config, path: &str, signal: Signal) -> Result<Response, Halt> {
    fetch(Request { url: format!("{}/storage/v1/object/authenticated/kael-media/{path}", config.supabase_url), method: "GET", strict: true,
        headers: storage_headers(&config.service_key), body: Body::None }, signal).await
}

async fn picture(response: Response, signal: Signal) -> Result<Option<Vec<u8>>, Halt> {
    if response.header("content-length").is_some_and(|size| size.parse::<usize>().map_or(true, |size| size > MAX_BYTES)) || !response.has_body { return Ok(None); }
    Ok(response.bytes(Some(MAX_BYTES), signal).await?.filter(|bytes| !bytes.is_empty()))
}

pub async fn run_media(config: &Config, rpc: &ServerRpc, actor: &str, run: &str, media: &str, path: &str, signal: Signal) -> Result<Option<Vec<u8>>, Fault> {
    let response = rpc.call("kael_media_for_run", json!({"p_actor": actor, "p_run_id": run, "p_media_id": media}), signal).await?;
    if !response.ok() { return Ok(None); }
    let row = response.json(signal).await?;
    let size = safe_integer(&row["byte_size"]).filter(|size| (1..=MAX_BYTES as i64).contains(size));
    let digest = row["content_hash"].as_str().filter(|digest| hex_digest(digest));
    let (Some(size), Some(digest)) = (size, digest) else { return Ok(None) };
    if row["id"] != media || row["path"] != path { return Ok(None); }
    let object = stored(config, path, signal).await?;
    if !object.ok() { return Ok(None); }
    let Some(mut image) = picture(object, signal).await? else { return Ok(None) };
    if image.len() as i64 == size && hash(&image) == digest { return Ok(Some(image)); }
    image.fill(0);
    Ok(None)
}

pub struct PhotoReader {
    pub config: Config,
    pub rpc: ServerRpc,
    pub actor: String,
    pub run: String,
    pub media: Vec<String>,
}

impl PhotoReader {
    async fn authorize(&self, digest: Option<&str>, signal: Signal) -> Result<Option<u64>, Fault> {
        let clock = signal.within(8000.0);
        let response = self.rpc.call("kael_vision_authorize_photos", json!({"p_actor": self.actor, "p_run_id": self.run, "p_media_ids": self.media, "p_payload_hash": digest}), clock).await?;
        if !response.ok() { return Ok(None); }
        Ok(checked(&response.json(clock).await?))
    }

    async fn attempt(&self, request: &Value, signal: Signal, photos: &mut Vec<Vec<u8>>, stage: &mut &'static str, reserved: &mut Option<String>, started: f64) -> Result<Option<String>, Fault> {
        let Some(anthropic) = &self.config.anthropic else { return Ok(None) };
        *stage = "allowance";
        let Some(checked_at) = self.authorize(None, signal).await? else { return Ok(None) };
        *stage = "media";
        for id in &self.media {
            let Some(photo) = run_media(&self.config, &self.rpc, &self.actor, &self.run, id, &format!("scene/{id}.png"), signal.within(15_000.0)).await? else { return Ok(None) };
            photos.push(photo);
        }
        *stage = "request";
        let Some(body) = photos_body(photos, request, wall_ms() / 1000, checked_at) else { return Ok(None) };
        *stage = "reservation";
        let digest = hash(body.as_bytes());
        if self.authorize(Some(&digest), signal).await?.is_none() { return Ok(None); }
        *reserved = Some(digest);
        *stage = "provider";
        let turn = anthropic::complete_raw(&anthropic.haiku(), body, signal.within(45_000.0), &mut |_| {}).await?;
        *stage = turn.stop_reason;
        log(json!({"event": "kael_model_call", "run_id": self.run, "purpose": "photo_reading", "provider": turn.provider, "model": turn.model, "input_tokens": turn.usage.input,
            "output_tokens": turn.usage.output, "latency_ms": super::host::elapsed(started), "photos": photos.len()}));
        Ok((turn.stop_reason == "end_turn" && turn.tool_calls.is_empty()).then_some(turn.text))
    }

    pub async fn read(&self, request: &Value, signal: Signal) -> Result<Option<String>, Fault> {
        let started = mono();
        let mut photos = Vec::new();
        let mut stage = "configuration";
        let mut reserved = None;
        let outcome = self.attempt(request, signal, &mut photos, &mut stage, &mut reserved, started).await;
        for photo in &mut photos { photo.fill(0); }
        log(json!({"event": "kael_photo_reading", "run_id": self.run, "stage": stage, "latency_ms": super::host::elapsed(started)}));
        if let Some(digest) = reserved {
            let body = json!({"p_actor": self.actor, "p_run_id": self.run, "p_payload_hash": digest});
            if !self.rpc.call("kael_vision_close_photos", body, Signal::after(5000.0)).await.is_ok_and(|closed| closed.ok()) {
                log(json!({"event": "kael_photo_reservation_open", "run_id": self.run}));
            }
        }
        match outcome {
            Err(fault) if signal.aborted() => Err(fault),
            outcome => Ok(outcome.unwrap_or(None)),
        }
    }
}

fn checked(result: &Value) -> Option<u64> {
    safe_integer(&result["price_checked_at"]).and_then(|at| u64::try_from(at).ok()).filter(|at| *at > 0)
}

pub struct VisionReader {
    config: Config,
    anthropic: anthropic::Config,
    token: String,
    actor: String,
    run: String,
    media: String,
    text: String,
    inference: Inference,
    judge: Option<Provider>,
    checked_at: u64,
    image: Vec<u8>,
}

impl Drop for VisionReader {
    fn drop(&mut self) {
        self.image.fill(0);
    }
}

fn refused(message: &str) -> ProviderError {
    ProviderError::new("anthropic", "budget", message, false)
}

fn unavailable(message: &str) -> ProviderError {
    ProviderError::new("anthropic", "unavailable", message, false)
}

pub struct VisionRun<'a> {
    pub config: &'a Config,
    pub token: &'a str,
    pub actor: &'a str,
    pub run: &'a str,
    pub media: &'a str,
    pub text: &'a str,
    pub scoped: bool,
    pub signal: Signal,
}

async fn authorize(config: &Config, actor: &str, run: &str, media: &str, digest: Option<&str>) -> Result<Option<u64>, Fault> {
    let rpc = ServerRpc { url: config.supabase_url.clone(), key: config.service_key.clone(), lease: None };
    let clock = Signal::after(8000.0);
    let response = rpc.call("kael_vision_authorize", json!({"p_actor": actor, "p_run_id": run, "p_media_id": media, "p_payload_hash": digest}), clock).await?;
    if !response.ok() { return Ok(None); }
    Ok(checked(&response.json(clock).await?))
}

impl VisionReader {
    pub async fn open(run: VisionRun<'_>, inference: &Inference) -> Result<Self, Fault> {
        let config = run.config;
        let Some(anthropic) = config.anthropic.as_ref().filter(|settings| settings.model == anthropic::HAIKU) else { return Err(unavailable("Vision provider is unavailable.").into()) };
        let pilot = inference.review_pilot.clone().or_else(|| config.vision_actor.as_ref().and(config.pilot_id.clone()));
        let judge = config.deepseek.as_ref().filter(|_| run.scoped && inference.domain).map(|deepseek| match pilot {
            Some(id) => super::pilot::provider(config, id, run.actor, run.run, "", None, Box::new(|_, _| {})),
            None => Provider::DeepSeek(super::deepseek::Config { thinking: false, ..deepseek.clone() }),
        });
        if run.scoped && judge.is_none() { return Err(unavailable("Vision scope protection is unavailable.").into()); }
        let checked_at = if inference.authorized { authorize(config, run.actor, run.run, run.media, None).await? } else { Some(inference.checked_at).filter(|at| *at > 0) };
        let Some(checked_at) = checked_at else { return Err(refused("Vision allowance is unavailable.").into()) };
        let rpc = ServerRpc { url: config.supabase_url.clone(), key: config.service_key.clone(), lease: None };
        let path = format!("{}/{}.png", run.actor, run.media);
        let Some(image) = run_media(config, &rpc, run.actor, run.run, run.media, &path, run.signal.within(15_000.0)).await? else { return Err(unavailable("Vision media is unavailable.").into()) };
        let reader = Self { config: config.clone(), anthropic: anthropic.haiku(), token: run.token.to_owned(), actor: run.actor.to_owned(), run: run.run.to_owned(), media: run.media.to_owned(),
            text: run.text.to_owned(), inference: inference.clone(), judge, checked_at, image };
        if !inference.authorized && (inference.signing_key.is_none() || inference.session.is_none()) { return Err(refused("Vision reservation is unavailable.").into()); }
        Ok(reader)
    }

    async fn allowed(&self, digest: &str) -> Result<bool, ProviderError> {
        if !self.inference.authorized { return Ok(false); }
        authorize(&self.config, &self.actor, &self.run, &self.media, Some(digest)).await.map(|at| at.is_some()).map_err(|_| refused("Vision reservation was refused."))
    }

    async fn reserve(&self, digest: &str, epoch: i64, signal: Signal) -> Result<(), ProviderError> {
        let (Some(session), Some(key)) = (&self.inference.session, &self.inference.signing_key) else { return Err(refused("Vision signing key is unavailable.")) };
        let nonce = uuid();
        let mac = hex(&hmac(key, format!("kael-vision-canary-v1|{session}|{nonce}|{epoch}|{digest}").as_bytes()));
        let body = json!({"p_session": session, "p_nonce": nonce, "p_epoch": epoch, "p_payload_hash": digest, "p_mac": mac});
        let lost = |_| ProviderError::new("anthropic", "network", "The vision reservation service could not be reached.", false);
        let reserved = fetch(Request { url: format!("{}/rest/v1/rpc/kael_vision_canary_reserve", self.config.supabase_url), method: "POST", strict: true, body: Body::Text(body.to_string()),
            headers: vec![("apikey", self.config.anon_key.clone()), ("authorization", format!("Bearer {}", self.token)), ("content-type", "application/json".to_owned())] }, signal).await.map_err(lost)?;
        if !reserved.ok() || reserved.json(signal).await.map_err(lost)? != true { return Err(refused("Vision reservation was refused.")); }
        Ok(())
    }

    async fn look(&self, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
        let signal = request.signal.within(self.anthropic.timeout_ms);
        let asked = anthropic::request_body(&self.anthropic, request);
        let index = asked["messages"].as_array().and_then(|messages| messages.iter().rposition(|message| message["role"] == "user" && message["content"] == self.text.as_str()))
            .ok_or_else(|| refused("Vision request was refused."))?;
        let epoch = wall_ms() / 1000;
        let body = image_body(&self.image, &asked.to_string(), index, epoch, self.checked_at).ok_or_else(|| refused("Vision cost cannot be bounded."))?;
        let digest = hash(body.as_bytes());
        let canary = self.config.vision_actor.is_some();
        if canary && !self.allowed(&digest).await? { return Err(refused("Vision reservation was refused.")); }
        let built = parse(&body).ok_or_else(|| refused("Vision request was refused."))?;
        let mut measured = json!({"model": built["model"], "system": built["system"], "messages": built["messages"]});
        if built.get("tools").is_some() { measured["tools"] = built["tools"].clone(); }
        let lost = |halt: Halt| ProviderError::new("anthropic", if halt == Halt::Aborted { "timeout" } else { "network" }, "Anthropic could not be reached.", false);
        let mut count = anthropic::request(&self.anthropic, measured.to_string());
        count.url.push_str("/count_tokens");
        let counted = fetch(count, signal).await.map_err(lost)?;
        if !counted.ok() { return Err(refused("Vision token count is unavailable.")); }
        if !safe_integer(&counted.json(signal).await.map_err(lost)?["input_tokens"]).is_some_and(|tokens| (1..=180_000).contains(&tokens)) {
            return Err(refused("Vision input exceeds the reserved token bound."));
        }
        if self.inference.authorized {
            if !canary && !self.allowed(&digest).await? { return Err(refused("Vision reservation was refused.")); }
        } else {
            self.reserve(&digest, epoch, signal).await?;
        }
        anthropic::complete_raw(&self.anthropic, body, request.signal, on_text).await
    }

    pub async fn complete(&self, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
        let limited = ModelRequest { max_output_tokens: request.max_output_tokens.min(2048), ..request.clone() };
        let Some(judge) = &self.judge else { return self.look(&limited, on_text).await };
        let turn = self.look(&ModelRequest { system: VISION_POLICY.to_owned(), tools: Vec::new(), transcript: vec![json!({"role": "user", "text": self.text})], ..limited }, &mut |_| {}).await?;
        let answered = |text: &str| ModelTurn { text: text.to_owned(), tool_calls: Vec::new(), stop_reason: "end_turn", provider_state: Value::Null, ..turn.clone() };
        if self.text.len() <= 16_384 && active_outlet_hazard(&self.text) {
            log(json!({"event": "kael_vision_safety_reply", "run_id": self.run, "category": "active_outlet_hazard"}));
            on_text(OUTLET_HAZARD_REPLY);
            return Ok(answered(OUTLET_HAZARD_REPLY));
        }
        let mut accepted = REDIRECT;
        if turn.stop_reason == "end_turn" && turn.tool_calls.is_empty() && !turn.text.trim().is_empty() {
            let verdict = judge.complete(&ModelRequest { system: OUTPUT_POLICY.to_owned(), transcript: vec![json!({"role": "user", "text": json!({"request": self.text, "reply": turn.text}).to_string()})],
                tools: Vec::new(), max_output_tokens: 24, steady: true, signal: request.signal.within(10_000.0) }, &mut |_| {}).await;
            match verdict {
                Ok(verdict) => {
                    let allowed = verdict.stop_reason == "end_turn" && verdict.tool_calls.is_empty() && allows(&verdict.text);
                    if allowed { accepted = &turn.text; }
                    log(json!({"event": "kael_vision_scope", "run_id": self.run, "model": verdict.model, "verdict": if allowed { "allowed" } else { "denied" },
                        "input_tokens": verdict.usage.input, "output_tokens": verdict.usage.output}));
                }
                Err(_) => log(json!({"event": "kael_vision_scope", "run_id": self.run, "model": judge.model(), "verdict": "unavailable"})),
            }
        }
        on_text(accepted);
        Ok(answered(accepted))
    }
}

pub fn allows(verdict: &str) -> bool {
    (1..=32).contains(&verdict.len()) && allows_reply(verdict)
}

pub struct Upload {
    request: String,
    conversation: Option<String>,
    mime: String,
    bytes: Vec<u8>,
}

pub async fn upload(headers: &Value, signal: Signal) -> Result<Upload, Reply> {
    let header = |name: &str| headers[name].as_str();
    let request = header("x-kael-request-id").filter(|id| valid_uuid(id));
    let conversation = header("x-kael-conversation-id").filter(|id| !id.is_empty());
    let mime = header("content-type").filter(|mime| matches!(*mime, "image/jpeg" | "image/png" | "image/webp"));
    let (Some(request), Some(mime)) = (request, mime) else { return Err(failure(400, "invalid_request")) };
    if conversation.is_some_and(|id| !valid_uuid(id)) || header("x-kael-mode") != Some("client") { return Err(failure(400, "invalid_request")); }
    if header("content-length").is_some_and(|size| size.parse::<usize>().map_or(true, |size| size > MAX_BYTES)) { return Err(failure(413, "invalid_request")); }
    let bytes = inbound(MAX_BYTES, signal).await.map_err(|_| if signal.aborted() { failure(504, "internal") } else { failure(400, "invalid_request") })?;
    let Some(bytes) = bytes.filter(|bytes| !bytes.is_empty()) else { return Err(failure(413, "invalid_request")) };
    Ok(Upload { request: request.to_lowercase(), conversation: conversation.map(str::to_lowercase), mime: mime.to_owned(), bytes })
}

pub async fn proxy(url: &str, headers: &Value, token: &str, gateway_key: Option<&str>) -> Reply {
    let input = match upload(headers, Signal::CLIENT).await { Ok(input) => input, Err(reply) => return reply };
    let mut headers = vec![("authorization", format!("Bearer {token}")), ("content-type", input.mime), ("x-kael-request-id", input.request), ("x-kael-mode", "client".to_owned())];
    if let Some(conversation) = input.conversation { headers.push(("x-kael-conversation-id", conversation)); }
    if let Some(key) = gateway_key { headers.push(("x-kael-native-gateway", key.to_owned())); }
    let sent = Request { url: format!("{url}/v1/media"), method: "POST", headers, body: Body::Bytes(input.bytes), strict: true };
    match fetch(sent, Signal::CLIENT.within(90_000.0)).await {
        Ok(response) => {
            let status = response.status;
            open(Reply { status, headers: vec![("content-type", "application/json".to_owned())], content: super::reply::Content::Upstream(response.hand_over()) }).private()
        }
        Err(_) => failure(503, "internal"),
    }
}

pub struct Stages {
    context: Value,
    pub phase: String,
    started: f64,
    last: f64,
    timings: Vec<String>,
}

impl Stages {
    pub fn begin(context: Value) -> Self {
        let stages = Self { context, phase: "authentication".to_owned(), started: mono(), last: mono(), timings: Vec::new() };
        stages.report("kael_edge_media_started", json!({"phase": stages.phase}));
        stages
    }

    fn report(&self, event: &str, details: Value) {
        let mut entry = json!({"event": event});
        super::executor::merge(&mut entry, &self.context);
        super::executor::merge(&mut entry, &details);
        log(entry);
    }

    async fn next(&mut self, next: &str, details: Value) {
        refresh().await;
        let time = mono();
        let duration = (time - self.last).round() as i64;
        self.timings.push(format!("media_{};dur={duration}", self.phase));
        let mut entry = json!({"phase": self.phase, "next": next, "duration_ms": duration});
        super::executor::merge(&mut entry, &details);
        self.report("kael_edge_media_stage", entry);
        self.phase = next.to_owned();
        self.last = time;
    }

    pub fn finish(mut self, reply: Reply) -> Reply {
        let (phase_ms, total_ms) = ((mono() - self.last).round() as i64, (mono() - self.started).round() as i64);
        self.timings.push(format!("media_{};dur={phase_ms}", self.phase));
        self.timings.push(format!("media_total;dur={total_ms}"));
        self.report("kael_edge_media_finished", json!({"phase": self.phase, "status": reply.status, "phase_ms": phase_ms, "total_ms": total_ms}));
        reply.header("server-timing", self.timings.join(", "))
    }
}

pub async fn store_upload(headers: &Value, token: &str, actor: &str, config: &Config, scene: bool, signal: Signal, stages: &mut Stages) -> Reply {
    stages.next("body", json!({})).await;
    let mut input = match upload(headers, signal).await { Ok(input) => input, Err(reply) => return reply };
    if scene && input.conversation.is_none() { return failure(400, "invalid_request"); }
    let reply = keep(&input, token, actor, config, scene, signal, stages).await.unwrap_or_else(|_| failure(if signal.aborted() { 504 } else { 503 }, "internal"));
    input.bytes.fill(0);
    reply
}

async fn keep(input: &Upload, token: &str, actor: &str, config: &Config, scene: bool, signal: Signal, stages: &mut Stages) -> Result<Reply, Fault> {
    let lost = || Fault::Broken("media_unavailable");
    let server = ServerRpc { url: config.supabase_url.clone(), key: config.service_key.clone(), lease: None };
    let rest = Rest { url: config.supabase_url.clone(), key: config.anon_key.clone(), token: token.to_owned() };
    stages.next("capabilities", json!({"bytes": input.bytes.len(), "mime": input.mime})).await;
    if !(Store { rest, server: server.clone(), actor: actor.to_owned() }).capabilities(signal).await?.contains(&"customer") { return Ok(failure(401, "unauthenticated")); }
    stages.next("wasm_initialization", json!({})).await;
    stages.next("normalization", json!({})).await;
    let made = normalized(&input.bytes, &input.mime);
    if let Some((_, DecodedDimensions(width, height))) = &made { stages.next("normalized_copy", json!({"decoded_width": width, "decoded_height": height})).await; }
    if signal.aborted() { return Err(lost()); }
    let Some((image, _)) = made else { return Ok(failure(400, "invalid_request")) };
    stages.next("hash", json!({"normalized_bytes": image.bytes.len(), "width": image.width, "height": image.height})).await;
    let digest = hash(&image.bytes);
    stages.next("reservation", json!({})).await;
    let mut fields = json!({"p_actor": actor, "p_request_id": input.request, "p_conversation_id": input.conversation, "p_content_hash": digest, "p_byte_size": image.bytes.len()});
    if !scene { fields["p_mode"] = json!("client"); }
    let reservation = server.call(if scene { "kael_photo_reserve" } else { "kael_media_reserve" }, fields, signal).await?;
    if !reservation.ok() { return Err(lost()); }
    let item = reservation.json(signal).await?;
    match item["status"].as_str() {
        Some("consent_required") => return Ok(failure(403, "consent_required")),
        Some("quota") => return Ok(failure(429, "rate_limited")),
        Some("reserved" | "uploaded" | "attached") => {}
        _ => return Ok(failure(400, "invalid_request")),
    }
    let id = uuid_text(&item["id"]).ok_or_else(lost)?;
    let path = format!("{}/{id}.png", if scene { "scene" } else { actor });
    if item["path"] != path.as_str() { return Err(lost()); }
    if item["status"] != "attached" {
        stages.next("storage", json!({})).await;
        let mut headers = storage_headers(&config.service_key);
        headers.extend([("content-type", "image/png".to_owned()), ("cache-control", "max-age=0".to_owned()), ("x-upsert", "false".to_owned())]);
        let uploaded = fetch(Request { url: format!("{}/storage/v1/object/kael-media/{path}", config.supabase_url), method: "POST", strict: true, headers, body: Body::Bytes(image.bytes.clone()) }, signal).await?;
        if !uploaded.ok() {
            if !matches!(uploaded.status, 400 | 409) { return Err(lost()); }
            let existing = stored(config, &path, signal).await?;
            if !existing.ok() || picture(existing, signal).await?.is_none_or(|bytes| bytes != image.bytes) { return Err(lost()); }
        }
        stages.next("upload_confirmation", json!({})).await;
        let marked = server.call("kael_media_uploaded", json!({"p_actor": actor, "p_id": id}), signal).await?;
        if !marked.ok() || marked.json(signal).await? != true { return Err(lost()); }
    }
    Ok(open(Reply::json(200, &json!({"id": id, "width": image.width, "height": image.height}))).private())
}
