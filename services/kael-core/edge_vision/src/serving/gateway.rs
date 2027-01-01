use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use super::aids::{Ledger, Memory, Research, Sovereign, Technical};
use super::approval::{self, Answer};
use super::config::{self, Config, Environment, Limits, SOVEREIGN_MODEL_CALLS, enabled, setting};
use super::host::{Body, Request, Signal, elapsed, fetch, hold, inbound, join, log, mono, publish, push, share, uuid};
use super::media::{self, MAX_PHOTOS, PhotoReader, Stages, Vision, VisionReader, VisionRun};
use super::model::{ModelRequest, ProviderError};
use super::pilot::{self, Meter};
use super::provider::Provider;
use super::reply::{CORS, Content, Headers, Reply, failure, failure_message, object, open, retryable};
use super::runtime::{self, Outcome, PhotoAnswer, Turn};
use super::store::{Fault, Rest, ServerRpc, Store};
use super::text::{bearer, hex_digest, parse, units, uuid_text, valid_uuid};
use super::tools::Actor;
use super::{deepseek, host};
use crate::agent::evaluate;
use crate::domain_contract::{OUTLET_HAZARD_REPLY, active_outlet_hazard, outlet_hazard_reply};

const MAX_BODY_UNITS: usize = 16_384;
const MAX_BODY_BYTES: usize = 65_536;
const PROBE_TTL_MS: f64 = 60_000.0;
const PROBE_TIMEOUT_MS: f64 = 8000.0;
const SETUP_TIMEOUT_MS: f64 = 10_000.0;
const DURABLE_CONNECT_MS: f64 = 15_000.0;
pub const CANARY: &str = "https://enrnsldktcgccgsqewqv.supabase.co";
const PRODUCTION: &str = "https://axpdymbusiwxfzurfclg.supabase.co";
pub const QUOTA_REPLY: &str = "Bạn đã dùng hết hạn mức 500.000 token xử lý của Kael trong tháng này. Hạn mức sẽ được làm mới lúc 00:00 ngày 1 tháng sau (giờ Việt Nam). Các bước đã ghi nhận trước đó vẫn được giữ.";

pub struct Inbound {
    pub method: String,
    pub url: String,
    pub headers: Value,
}

impl Inbound {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers[name].as_str()
    }
}

#[derive(Clone, Default)]
pub struct Options {
    pub env: Environment,
    pub text_only: bool,
    pub canary_only: bool,
    pub vision: Option<Vision>,
    pub limits: Option<Limits>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Message { text: String, media: Option<String> },
    Photos { task: String, media: Vec<String> },
    PhotosSkip { task: String },
    Approval { kind: &'static str, id: String, fingerprint: String },
}

impl Action {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Message { .. } => "message",
            Self::Photos { .. } => "photos",
            Self::PhotosSkip { .. } => "photos_skip",
            Self::Approval { kind, .. } => kind,
        }
    }

    fn user_text(&self) -> String {
        match self {
            Self::Message { text, .. } => text.clone(),
            Self::Photos { media, .. } => format!("Mình gửi {} ảnh hiện trường.", media.len()),
            Self::PhotosSkip { .. } => "Mình bỏ qua bước gửi ảnh.".to_owned(),
            Self::Approval { kind: "reconcile", .. } => "Kiểm tra lại thao tác đã xác nhận trước đó.".to_owned(),
            Self::Approval { kind: "approve", .. } => "Đồng ý thực hiện thao tác Kael đề xuất.".to_owned(),
            Self::Approval { .. } => "Không thực hiện thao tác Kael đề xuất.".to_owned(),
        }
    }
}

pub struct TurnRequest {
    pub id: String,
    pub conversation: Option<String>,
    pub mode: &'static str,
    pub action: Action,
    pub photo_requests: bool,
}

impl TurnRequest {
    pub fn to_value(&self) -> Value {
        let action = match &self.action {
            Action::Message { text, media: Some(media) } => json!({"type": "message", "text": text, "media_id": media}),
            Action::Message { text, media: None } => json!({"type": "message", "text": text}),
            Action::Photos { task, media } => json!({"type": "photos", "task_id": task, "media_ids": media}),
            Action::PhotosSkip { task } => json!({"type": "photos_skip", "task_id": task}),
            Action::Approval { kind, id, fingerprint } => json!({"type": kind, "approval_id": id, "fingerprint": fingerprint}),
        };
        let mut value = json!({"request_id": self.id, "conversation_id": self.conversation, "mode": self.mode});
        if self.photo_requests { value["photoRequests"] = json!(true); }
        value["action"] = action;
        value
    }
}

fn message(action: &Value, client: bool, max_chars: usize) -> Option<Action> {
    if ["attachment_id", "attachments", "image", "images"].iter().any(|key| action.get(*key).is_some()) { return None; }
    let text = match action.get("text") { None => "", Some(text) => text.as_str()? }.trim_matches(|letter: char| letter.is_whitespace() || letter == '\u{feff}');
    let media = match action.get("media_id") { None => None, Some(media) => Some(uuid_text(media).filter(|_| client)?.to_lowercase()) };
    if (text.is_empty() && media.is_none()) || units(text) > max_chars { return None; }
    Some(Action::Message { text: text.to_owned(), media })
}

fn photos(action: &Value, kind: &str) -> Option<Action> {
    let task = uuid_text(&action["task_id"])?.to_lowercase();
    if !action.as_object()?.keys().all(|key| key == "type" || key == "task_id" || (key == "media_ids" && kind == "photos")) { return None; }
    if kind == "photos_skip" { return Some(Action::PhotosSkip { task }); }
    let media: Option<Vec<String>> = action["media_ids"].as_array()?.iter().map(|id| uuid_text(id).map(str::to_lowercase)).collect();
    let media = media.filter(|media| (1..=MAX_PHOTOS).contains(&media.len()) && media.iter().enumerate().all(|(index, id)| !media[..index].contains(id)))?;
    Some(Action::Photos { task, media })
}

pub fn parse_turn(raw: &str, max_chars: usize) -> Option<TurnRequest> {
    let body = parse(raw)?;
    let record = body.as_object()?;
    const MEDIA: [&str; 5] = ["attachment_id", "attachments", "image", "images", "media_id"];
    if MEDIA.iter().any(|key| record.contains_key(*key)) { return None; }
    let id = uuid_text(&body["request_id"])?.to_lowercase();
    let conversation = match record.get("conversation_id")? { Value::Null => None, id => Some(uuid_text(id)?.to_lowercase()) };
    let mode = match body["mode"].as_str() { Some("client") => "client", Some("worker") => "worker", _ => return None };
    let action = body.get("action").filter(|action| action.is_object())?;
    let features = match record.get("features") {
        None => Vec::new(),
        Some(features) => features.as_array().filter(|features| features.len() <= 8 && features.iter().all(Value::is_string))?.clone(),
    };
    let client = mode == "client";
    let photo_requests = client && features.iter().any(|feature| feature == "photo_request");
    let action = match action["type"].as_str()? {
        "message" => message(action, client, max_chars)?,
        kind @ ("photos" | "photos_skip") if photo_requests && conversation.is_some() => photos(action, kind)?,
        kind @ ("approve" | "reject" | "reconcile") if conversation.is_some() || kind == "reconcile" => {
            if MEDIA.iter().any(|key| action.get(*key).is_some()) { return None; }
            Action::Approval { kind: match kind { "approve" => "approve", "reject" => "reject", _ => "reconcile" }, id: uuid_text(&action["approval_id"])?.to_lowercase(),
                fingerprint: action["fingerprint"].as_str().filter(|digest| hex_digest(digest))?.to_owned() }
        }
        _ => return None,
    };
    Some(TurnRequest { id, conversation, mode, action, photo_requests })
}

pub enum Verdict {
    Verified(String),
    Rejected,
    Unavailable(String),
}

pub async fn verify(config: &Config, token: &str, signal: Signal) -> Verdict {
    let sent = Request { url: format!("{}/auth/v1/user", config.supabase_url), method: "GET", strict: false, body: Body::None,
        headers: vec![("apikey", config.anon_key.clone()), ("authorization", format!("Bearer {token}"))] };
    let response = match fetch(sent, signal).await { Ok(response) => response, Err(halt) => return Verdict::Unavailable(halt.name().to_owned()) };
    if !response.ok() {
        let status = response.status;
        return if status >= 500 || matches!(status, 408 | 425 | 429) { Verdict::Unavailable(format!("http_{status}")) } else { Verdict::Rejected };
    }
    match response.json(signal).await {
        Err(halt) => Verdict::Unavailable(halt.name().to_owned()),
        Ok(user) => match uuid_text(&user["id"]).filter(|_| user["is_anonymous"] != true) { Some(id) => Verdict::Verified(id.to_owned()), None => Verdict::Rejected },
    }
}

pub fn configured(config: &Config) -> Vec<Provider> {
    config.route.iter().filter_map(|id| match *id {
        "anthropic" => config.anthropic.clone().map(Provider::Anthropic),
        _ => config.deepseek.clone().map(Provider::DeepSeek),
    }).collect()
}

pub fn durable_url(raw: Option<&String>) -> Option<String> {
    static LOCAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^http://(?:localhost|127\.0\.0\.1|host\.docker\.internal)(?::[0-9]{1,5})?$").expect("local durable address"));
    static REMOTE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^https://([a-z0-9._-]+|\[[0-9a-f:.]+\])(:[0-9]{1,5})?$").expect("remote durable address"));
    let value = raw?.trim().trim_end_matches('/');
    if LOCAL.is_match(value) { return Some(value.to_owned()); }
    if !value.starts_with("https://") { return None; }
    let origin = value.to_lowercase();
    let found = REMOTE.captures(&origin)?;
    let port = found.get(2).and_then(|port| port.as_str()[1..].parse::<u16>().ok());
    if found.get(2).is_some() && port.is_none() { return None; }
    Some(match port { None | Some(443) => format!("https://{}", &found[1]), Some(port) => format!("https://{}:{port}", &found[1]) })
}

async fn proxied(url: &str, token: &str, raw: &str, scoped: bool, key: Option<&str>) -> Option<Reply> {
    let mut headers = vec![("authorization", format!("Bearer {token}")), ("content-type", "application/json".to_owned())];
    if let Some(key) = key { headers.push(("x-kael-native-gateway", key.to_owned())); }
    let sent = Request { url: format!("{url}/v1/{}", if scoped { "sovereign-turn" } else { "turn" }), method: "POST", strict: true, headers, body: Body::Text(raw.to_owned()) };
    let Ok(upstream) = fetch(sent, Signal::CLIENT.within(DURABLE_CONNECT_MS)).await else {
        log(json!({"event": "kael_durable_unreachable"}));
        return None;
    };
    if upstream.status == 421 { return None; }
    let mut reply = open(Reply::empty(upstream.status)).private();
    for name in ["content-type", "x-kael-run-id", "x-kael-runtime"] {
        if let Some(value) = upstream.header(name) { reply = reply.header(name, value); }
    }
    Some(Reply { content: Content::Upstream(upstream.hand_over()), ..reply })
}

pub async fn probe(provider: &Provider, signal: Signal) -> Value {
    let started = mono();
    let request = ModelRequest { system: "Reply with the single word ok.".to_owned(), transcript: vec![json!({"role": "user", "text": "ok"})], tools: Vec::new(), max_output_tokens: 16,
        signal: signal.within(PROBE_TIMEOUT_MS), steady: false };
    let (status, http) = match provider.complete(&request, &mut |_| {}).await { Ok(_) => ("ok", Some(200)), Err(error) => (error.kind, error.http_status) };
    json!({"status": status, "http_status": http, "latency_ms": elapsed(started)})
}

fn canary_status(http: u16, status: &str, remaining: Option<&Value>) -> Reply {
    let mut body = json!({"status": status});
    if let Some(remaining) = remaining { body["remaining"] = remaining.clone(); }
    open(Reply::json(http, &body)).private()
}

struct Gateway {
    options: Options,
    config: Config,
    durable: Option<String>,
    scoped: bool,
    intelligence: Option<&'static str>,
    edge_pilot: Option<String>,
    native: bool,
    native_key: Option<String>,
    deployment: String,
}

impl Gateway {
    fn vision(&self) -> Option<&Vision> {
        self.options.vision.as_ref()
    }

    fn inference(&self) -> Option<&media::Inference> {
        self.vision()?.inference.as_ref()
    }

    fn rest(&self, token: &str) -> Rest {
        Rest { url: self.config.supabase_url.clone(), key: self.config.anon_key.clone(), token: token.to_owned() }
    }

    fn server(&self, lease: Option<String>) -> ServerRpc {
        ServerRpc { url: self.config.supabase_url.clone(), key: self.config.service_key.clone(), lease }
    }

    fn store(&self, token: &str, actor: &str, lease: Option<String>) -> Store {
        Store { rest: self.rest(token), server: self.server(lease), actor: actor.to_owned() }
    }

    async fn upload(&self, request: &Inbound, token: &str, scene: bool) -> Reply {
        if self.options.text_only { return failure(403, "invalid_request"); }
        if scene && !self.inference().is_some_and(|inference| inference.photos) { return failure(503, "provider_unavailable"); }
        if (self.durable.is_none() && self.vision().is_none()) || (self.config.pilot_id.is_some() && self.config.vision_actor.is_none()) {
            let reason = if self.config.pilot_id.is_some() { "pilot" } else if setting(&self.options.env, "KAEL_DURABLE_URL").is_some() { "invalid_route" } else { "missing_route" };
            log(json!({"event": "kael_media_route_unavailable", "deployment": self.deployment, "reason": reason}));
            return failure(503, "provider_unavailable");
        }
        if let Some(vision) = self.vision() {
            if !hold("media", 2).await { return failure(429, "rate_limited"); }
            let signal = Signal::CLIENT.within(25_000.0);
            let known = |name: &str| request.header(name).filter(|id| valid_uuid(id));
            let mut stages = Stages::begin(json!({"deployment": self.deployment, "request_id": known("x-kael-request-id"), "gateway_request_id": known("sb-request-id")}));
            let reply = match verify(&self.config, token, signal.within(5000.0)).await {
                Verdict::Unavailable(_) => failure(if signal.aborted() { 504 } else { 503 }, "internal"),
                Verdict::Rejected => failure(401, "unauthenticated"),
                Verdict::Verified(actor) if vision.user.as_ref().is_some_and(|user| *user != actor) => failure(403, "invalid_request"),
                Verdict::Verified(actor) => media::store_upload(&request.headers, token, &actor, &self.config, scene, signal, &mut stages).await,
            };
            return stages.finish(reply);
        }
        match verify(&self.config, token, Signal::after(5000.0)).await {
            Verdict::Unavailable(_) => return failure(503, "internal"),
            Verdict::Rejected => return failure(401, "unauthenticated"),
            Verdict::Verified(_) => {}
        }
        let Some(url) = &self.durable else { return failure(503, "provider_unavailable") };
        media::proxy(url, &request.headers, token, self.gateway_key()).await
    }

    fn gateway_key(&self) -> Option<&str> {
        self.native_key.as_deref().filter(|_| self.native)
    }

    async fn probes(&self) -> Value {
        match share("providers", PROBE_TTL_MS).await {
            Ok(Some(found)) => return found,
            Ok(None) => {}
            Err(_) => return json!("claim_unavailable"),
        }
        let detached = Signal::after(PROBE_TIMEOUT_MS);
        let clock = Signal::after(4000.0);
        let granted = match self.server(None).call("kael_claim_provider_probe", json!({}), clock).await {
            Ok(response) if response.ok() => response.json(clock).await.ok().map(|granted| granted == true),
            _ => None,
        };
        let found = match granted {
            None => json!("claim_unavailable"),
            Some(false) => json!("throttled"),
            Some(true) => {
                let providers = configured(&self.config);
                let results = join(providers.iter().map(|provider| Box::pin(probe(provider, detached)) as host::Task<'_, Value>).collect()).await;
                let mut found = json!({});
                for (provider, result) in providers.iter().zip(results) {
                    log(json!({"event": "kael_provider_probe", "deployment": self.deployment, "provider": provider.id(), "status": result["status"], "http_status": result["http_status"], "latency_ms": result["latency_ms"]}));
                    found[provider.id()] = result;
                }
                found
            }
        };
        publish("providers", found.clone());
        found
    }

    async fn readiness(&self, token: &str, live: bool) -> Reply {
        match verify(&self.config, token, Signal::after(5000.0)).await {
            Verdict::Unavailable(reason) => {
                log(json!({"event": "kael_auth_unavailable", "deployment": self.deployment, "reason": reason}));
                return failure(503, "internal");
            }
            Verdict::Rejected => return failure(401, "unauthenticated"),
            Verdict::Verified(_) => {}
        }
        let clock = Signal::after(4000.0);
        let database = match self.server(None).call("kael_runtime_ready", json!({}), clock).await {
            Ok(response) if response.ok() => match response.json(clock).await { Ok(ready) => if ready == true { "verified" } else { "authorization_failed" }, Err(_) => "unavailable" },
            Ok(response) if matches!(response.status, 401 | 403) => "authorization_failed",
            _ => "unavailable",
        };
        let route = &self.config.route;
        let probe = if live && !route.is_empty() { self.probes().await } else { json!("not_run") };
        let healthy = probe.as_object().is_none_or(|probes| probes.values().any(|probe| probe["status"] == "ok"));
        let ready = database == "verified" && !route.is_empty() && healthy;
        let mut body = json!({"ready": ready, "database": database, "deployment": self.deployment});
        super::executor::merge(&mut body, &config::report(&self.options.env));
        body["models"] = route.iter().map(|provider| json!({"provider": provider, "model": if *provider == "deepseek" { self.config.deepseek.as_ref().map(|settings| &settings.model) } else { self.config.anthropic.as_ref().map(|settings| &settings.model) }})).collect();
        body["readiness_scope"] = json!(if probe.is_string() { "configuration_only" } else { "configuration_and_live_provider" });
        body["provider_probe"] = probe;
        open(Reply::json(if ready { 200 } else { 503 }, &body)).private()
    }

    async fn turn(&self, request: &Inbound, token: &str) -> Option<Reply> {
        let raw = match inbound(MAX_BODY_BYTES, Signal::CLIENT).await { Ok(Some(raw)) => String::from_utf8_lossy(&raw).into_owned(), Ok(None) => return Some(failure(413, "invalid_request")), Err(_) => return Some(failure(400, "invalid_request")) };
        if units(&raw) > MAX_BODY_UNITS { return Some(failure(413, "invalid_request")); }
        let Some(turn) = parse_turn(&raw, self.config.limits.input_chars) else { return Some(failure(400, "invalid_request")) };
        let image = matches!(turn.action, Action::Message { media: Some(_), .. });
        let photo_turn = matches!(turn.action, Action::Photos { .. } | Action::PhotosSkip { .. });
        let is_message = matches!(turn.action, Action::Message { .. });
        if self.options.text_only && image { return Some(failure(403, "invalid_request")); }
        let user = self.vision().and_then(|vision| vision.user.as_ref());
        if self.config.canary_text_pilot && image && (self.config.vision_actor.is_none() || user != self.config.vision_actor.as_ref() || !self.inference().is_some_and(|inference| inference.authorized)) {
            return Some(failure(503, "provider_unavailable"));
        }
        if self.options.canary_only && !image { return Some(failure(403, "invalid_request")); }
        let edge_image = image && self.inference().is_some();
        let canary_domain = self.scoped && !image && !self.native_selected() && !self.options.canary_only && self.intelligence.is_some() && self.inference().is_some_and(|inference| inference.domain);
        let edge_agent = canary_domain && self.config.deepseek.as_ref().is_some_and(|settings| settings.model == deepseek::FLASH)
            && (self.intelligence == Some("production") || self.edge_pilot.as_deref().is_some_and(valid_uuid));
        if image && !edge_image && (self.durable.is_none() || self.config.pilot_id.is_some() || self.vision().is_some()) { return Some(failure(503, "provider_unavailable")); }
        if let Some(url) = self.durable.as_ref().filter(|_| self.config.pilot_id.is_none() && !edge_image) {
            if let Some(reply) = proxied(url, token, &raw, self.scoped, self.gateway_key()).await { return Some(reply); }
            if image { return Some(failure(503, "provider_unavailable")); }
        }
        if self.scoped && !edge_image && !edge_agent && (!canary_domain || !is_message) { return Some(failure(503, "provider_unavailable")); }
        let actor = match verify(&self.config, token, Signal::after(5000.0)).await {
            Verdict::Verified(actor) => actor,
            Verdict::Rejected => return Some(failure(401, "unauthenticated")),
            Verdict::Unavailable(reason) => {
                log(json!({"event": "kael_auth_unavailable", "deployment": self.deployment, "request_id": turn.id, "reason": reason}));
                return Some(failure(503, "internal"));
            }
        };
        if edge_image && user.is_some_and(|user| *user != actor) { return Some(failure(403, "invalid_request")); }
        let reads_photos = edge_agent && turn.photo_requests && !self.options.text_only && !(self.config.pilot_id.is_some() && self.config.vision_actor.is_none())
            && user.is_none_or(|user| *user == actor) && self.inference().is_some_and(|inference| inference.photos);
        if photo_turn && !reads_photos { return Some(failure(503, "provider_unavailable")); }
        let local = |origin: &str| matches!(origin, "http://localhost:8085" | "http://127.0.0.1:8085");
        if !edge_agent && self.config.pilot_id.is_some() && (!is_message || (!self.config.canary_text_pilot && request.header("origin").is_some_and(|origin| !local(origin)))) {
            return Some(failure(403, "invalid_request"));
        }
        let hazard = canary_domain && matches!(&turn.action, Action::Message { text, .. } if !text.is_empty() && text.len() <= MAX_BODY_UNITS && active_outlet_hazard(text));
        if self.scoped && !edge_image && !edge_agent && !hazard { return Some(failure(503, "provider_unavailable")); }
        if !hazard && is_message && self.config.route.is_empty() {
            let mut entry = json!({"event": "kael_provider_not_ready", "request_id": turn.id});
            super::executor::merge(&mut entry, &config::report(&self.options.env));
            log(entry);
        }
        let holder = (edge_agent && !hazard).then(|| format!("edge-{}", uuid()));
        let store = self.store(token, &actor, holder.as_ref().map(|holder| format!("{holder}:1")));
        let mut setup = Signal::after(SETUP_TIMEOUT_MS);
        let mut admitted = self.admit(&store, &turn, &actor, holder.as_deref(), setup).await;
        if let (Some(_), Err(fault)) = (&holder, &admitted) && fault.passing() {
            log(json!({"event": "kael_setup_resumed", "deployment": self.deployment, "request_id": turn.id, "reason": fault.describe()}));
            setup = Signal::after(SETUP_TIMEOUT_MS);
            admitted = self.admit(&store, &turn, &actor, holder.as_deref(), setup).await;
        }
        let (capabilities, started) = match admitted {
            Ok(Some(admitted)) => admitted,
            Ok(None) => return Some(failure(401, "unauthenticated")),
            Err(fault) => {
                log(json!({"event": "kael_setup_failed", "deployment": self.deployment, "request_id": turn.id, "http_status": if let Fault::Store { status, .. } = fault { Some(status) } else { None }, "reason": fault.describe()}));
                return Some(failure(503, "internal"));
            }
        };
        match started["status"].as_str() {
            Some("started" | "replay") => {}
            Some("rate_limited") => return Some(failure(429, "rate_limited")),
            Some("busy") => return Some(failure(409, "busy")),
            Some("consent_required") => return Some(failure(403, "consent_required")),
            Some("unavailable") => return Some(failure(503, "provider_unavailable")),
            _ => return Some(failure(400, "invalid_request")),
        }
        let autonomy = store.autonomy(turn.mode, setup).await.unwrap_or_else(|fault| {
            log(json!({"event": "kael_autonomy_unavailable", "deployment": self.deployment, "request_id": turn.id, "http_status": if let Fault::Store { status, .. } = fault { Some(status) } else { None }}));
            "ask"
        });
        Run {
            gateway: self, actor: Actor { id: actor, capabilities, mode: turn.mode, automatic: autonomy == "auto" }, id: started["run_id"].as_str().unwrap_or_default().to_owned(),
            conversation: started["conversation_id"].as_str().unwrap_or_default().to_owned(), turn, started, store, holder, token: token.to_owned(), edge_agent, edge_image, reads_photos, hazard,
            began: mono(), sent: Rc::default(), quota: Rc::default(), signal: if edge_image { Signal::CLIENT.within(120_000.0) } else { Signal::CLIENT },
        }.serve().await;
        None
    }

    fn native_selected(&self) -> bool {
        let env = &self.options.env;
        env.contains_key("KAEL_CANARY_NATIVE_PILOT_ID") || env.contains_key("KAEL_NATIVE_GATEWAY_KEY") || (self.intelligence == Some("canary") && setting(env, "KAEL_DURABLE_URL").is_some())
    }

    async fn admit(&self, store: &Store, turn: &TurnRequest, actor: &str, holder: Option<&str>, setup: Signal) -> Result<Option<(Vec<&'static str>, Value)>, Fault> {
        let capabilities = store.capabilities(setup).await?;
        if !capabilities.contains(&"customer") { return Ok(None); }
        let text = turn.action.user_text();
        let production = self.intelligence == Some("production");
        let started = match (holder, &turn.action) {
            (Some(holder), Action::Photos { media, .. }) => store.server.read("kael_edge_start_photos_run", json!({"p_actor": actor, "p_pilot": self.edge_pilot.as_ref().filter(|_| !production),
                "p_request_id": turn.id, "p_conversation_id": turn.conversation, "p_user_text": text, "p_media_ids": media, "p_holder": holder}), setup).await?,
            (Some(holder), _) => {
                let mut body = json!({"p_actor": actor, "p_request_id": turn.id, "p_conversation_id": turn.conversation, "p_mode": turn.mode, "p_user_text": text, "p_holder": holder});
                if !production { body["p_pilot"] = json!(self.edge_pilot); }
                store.server.read(if production { "kael_edge_start_account_run" } else { "kael_edge_start_leased_run" }, body, setup).await?
            }
            (None, action) => {
                let media = if let Action::Message { media, .. } = action { media.as_deref().filter(|_| self.inference().is_some()) } else { None };
                store.start_run(&turn.id, &json!(turn.conversation), turn.mode, &text, media, setup).await?
            }
        };
        Ok(Some((capabilities, started)))
    }
}

struct Run<'a> {
    gateway: &'a Gateway,
    actor: Actor,
    id: String,
    conversation: String,
    turn: TurnRequest,
    started: Value,
    store: Store,
    holder: Option<String>,
    token: String,
    edge_agent: bool,
    edge_image: bool,
    reads_photos: bool,
    hazard: bool,
    began: f64,
    sent: Rc<Cell<u64>>,
    quota: Rc<Cell<bool>>,
    signal: Signal,
}

fn speaker(run: &str, sent: &Rc<Cell<u64>>) -> Rc<dyn Fn(Value)> {
    let (run, sent) = (run.to_owned(), sent.clone());
    Rc::new(move |mut event| {
        sent.set(sent.get() + 1);
        event["v"] = json!(1);
        event["run_id"] = json!(run);
        event["seq"] = json!(sent.get());
        push(json!({"op": "chunk", "text": format!("{event}\n")}));
    })
}

impl Run<'_> {
    fn finished(&self, emit: &dyn Fn(Value), outcome: &Outcome) {
        if outcome.status == "completed" { emit(json!({"type": "run_completed", "text": outcome.text})); } else {
            let code = outcome.error.unwrap_or("internal");
            emit(json!({"type": "run_failed", "code": code, "message": failure_message(code), "retryable": outcome.resumable || retryable(code)}));
        }
        push(json!({"op": "close"}));
    }

    async fn serve(self) {
        let mut headers: Headers = CORS.iter().map(|(name, value)| (*name, (*value).to_owned())).collect();
        headers.extend([("content-type", "application/x-ndjson; charset=utf-8".to_owned()), ("cache-control", "no-store".to_owned()), ("x-kael-run-id", self.id.clone()), ("x-kael-deployment", self.gateway.deployment.clone())]);
        if self.edge_agent || self.hazard { headers.push(("x-kael-runtime", "edge-wasm".to_owned())); }
        push(json!({"op": "stream", "status": 200, "headers": object(&headers)}));
        let emit = speaker(&self.id, &self.sent);
        let replay = self.started["status"] == "replay";
        emit(json!({"type": "run_started", "conversation_id": self.conversation, "request_id": self.turn.id, "replayed": replay}));
        if replay {
            let text = self.started["assistant_text"].as_str();
            let mut outcome = Outcome::failed("incomplete_output");
            match (self.started["run_status"].as_str(), text) {
                (Some("completed"), Some(text)) if !(self.gateway.scoped && self.edge_image) && (!self.hazard || text.starts_with(OUTLET_HAZARD_REPLY)) => outcome = Outcome::said(text),
                (Some("running"), _) => outcome.error = Some("busy"),
                _ => {}
            }
            if outcome.error == Some("incomplete_output") {
                emit(json!({"type": "run_failed", "code": "incomplete_output", "message": failure_message("incomplete_output"), "retryable": false}));
                return push(json!({"op": "close"}));
            }
            return self.finished(&*emit, &outcome);
        }
        let limited = self.started["quota_exhausted"] == true;
        let mut outcome = if let (true, Action::Message { text, .. }) = (self.hazard, &self.turn.action) { Outcome::said(&outlet_hazard_reply(text)) } else if limited { Outcome::said(QUOTA_REPLY) } else {
            self.provide(emit.clone()).await.unwrap_or_else(|fault| {
                log(json!({"event": "kael_turn_failed", "run_id": self.id, "reason": fault.describe()}));
                Outcome::failed(if matches!(&fault, Fault::Provider(error) if error.kind == "budget") { "budget_exhausted" } else { "internal" })
            })
        };
        if self.quota.get() && !matches!(self.turn.action, Action::Approval { .. }) { outcome = Outcome { status: "completed", text: QUOTA_REPLY.to_owned(), complete: true, error: None, ..outcome }; }
        let mut status = if outcome.status == "completed" { "completed" } else if self.signal.aborted() { "interrupted" } else { outcome.status };
        if outcome.error == Some("budget_exhausted") && !outcome.resumable && outcome.text.is_empty() {
            outcome.text = failure_message("budget_exhausted").to_owned();
        }
        let persisted = self.store.finish_run(json!({"p_run_id": self.id, "p_status": status, "p_text": outcome.text, "p_complete": outcome.complete, "p_provider": outcome.provider, "p_model": outcome.model,
            "p_input_tokens": outcome.input, "p_output_tokens": outcome.output, "p_steps": outcome.steps, "p_error": outcome.error})).await.is_ok();
        if !persisted {
            log(json!({"event": "kael_finish_failed", "run_id": self.id}));
            if outcome.status == "completed" {
                status = "failed";
                outcome = Outcome { status, error: Some("internal"), ..outcome };
            }
        }
        if let Some(holder) = self.holder.as_ref().filter(|_| persisted)
            && self.store.server.call("kael_durable_release", json!({"p_actor": self.actor.id, "p_run_id": self.id, "p_holder": holder, "p_epoch": 1}), Signal::after(5000.0)).await.is_err() {
            log(json!({"event": "kael_edge_lease_release_failed", "run_id": self.id}));
        }
        if self.hazard || self.edge_agent {
            log(json!({"event": "kael_edge_wasm_metrics", "run_id": self.id, "wasm_sync_ms": (host::busy_ms() * 1000.0).round() / 1000.0, "wasm_linear_bytes": core::arch::wasm32::memory_size(0) * 65_536}));
        }
        log(json!({"event": "kael_run", "deployment": self.gateway.deployment, "latency_ms": elapsed(self.began), "run_id": self.id, "request_id": self.turn.id, "action": self.turn.action.kind(), "status": status,
            "persisted": u8::from(persisted), "runtime": (self.hazard || self.edge_agent).then_some("edge_wasm"), "safety": self.hazard.then_some("active_outlet_hazard"),
            "quota": (limited || self.quota.get()).then_some("monthly_tokens"), "provider": outcome.provider, "model": outcome.model, "requested_model": outcome.requested_model,
            "steps": outcome.steps, "input_tokens": outcome.input, "output_tokens": outcome.output, "error": outcome.error}));
        self.finished(&*emit, &outcome);
    }

    fn sovereign(&self) -> Result<Option<(Sovereign, Provider)>, Fault> {
        let config = &self.gateway.config;
        let production = self.gateway.intelligence == Some("production");
        if !self.edge_agent { return Ok(None); }
        let (Some(deepseek), Some(_)) = (&config.deepseek, evaluate(&json!({"operation": "order_reference_instruction"}))) else { return Err(Fault::Broken("agent_core_unavailable")) };
        let pilot = self.gateway.edge_pilot.clone().filter(|_| !production);
        let meter = Rc::new(Meter { rpc: self.store.server.clone(), actor: self.actor.id.clone(), run: self.id.clone(), pilot: pilot.clone(), quota_exhausted: self.quota.clone() });
        let ledger = Ledger { rpc: self.store.server.clone(), actor: self.actor.id.clone(), run: self.id.clone(), pilot };
        let quotes = !production || self.started["account_quotes_enabled"] == true;
        Ok(Some((Sovereign {
            review: Provider::Campaign { config: deepseek.clone(), review: true, meter: meter.clone() },
            rescue: config.anthropic.clone().map(|config| Provider::Rescue { config, meter: meter.clone() }),
            research: config.perplexity.clone().map(|config| Research { ledger: ledger.clone(), config, searches: Cell::new(0) }),
            technical: config.perplexity.clone().map(|config| Technical { ledger: ledger.clone(), config }),
            memory: config.knowledge.then(|| Memory { ledger: ledger.clone(), config: config.perplexity.clone() }),
            commercial: (self.holder.is_some() && quotes).then_some(ledger),
        }, Provider::Campaign { config: deepseek.clone(), review: false, meter })))
    }

    async fn provide(&self, emit: Rc<dyn Fn(Value)>) -> Result<Outcome, Fault> {
        let gateway = self.gateway;
        let mut config = gateway.config.clone();
        let sovereign = self.sovereign()?;
        if let Action::Approval { kind, id, fingerprint } = &self.turn.action {
            let (mut outcome, unpriced, advanced) = {
                let answer = Answer { approval: id, fingerprint, decision: kind, actor: &self.actor, config: &config, store: &self.store, run: &self.id, conversation: &self.conversation,
                    emit: emit.clone(), signal: self.signal, commercial: sovereign.as_ref().and_then(|(sovereign, _)| sovereign.commercial.as_ref()), unpriced: RefCell::default(), advanced: RefCell::default() };
                (approval::resolve(&answer).await?, answer.unpriced.take(), answer.advanced.take())
            };
            let after = |sovereign| Turn { actor: self.actor.clone(), config: config.clone(), store: self.store.clone(), sovereign, references: false, photo_step: false, answer: None, image: false,
                scoped_image: false, providers: Vec::new(), run: self.id.clone(), conversation: self.conversation.clone(), signal: self.signal, emit: emit.clone() };
            if let Some(done) = advanced { outcome.text.push_str(&runtime::advance(after(None), &done).await); }
            let (Some(sent), Some((sovereign, _))) = (unpriced, sovereign) else { return Ok(outcome) };
            let priced = runtime::price(after(Some(sovereign)), &sent).await;
            return Ok(match priced { Some(priced) => Outcome { text: format!("{}\n\n{}", outcome.text, priced.text), ..priced }, None => outcome });
        }
        let mut providers = Vec::new();
        if let (true, Action::Message { text, media: Some(media) }, Some(inference)) = (self.edge_image, &self.turn.action, gateway.inference()) {
            let reader = VisionReader::open(VisionRun { config: &config, token: &self.token, actor: &self.actor.id, run: &self.id, media, text, scoped: gateway.scoped, signal: self.signal }, inference).await?;
            providers.push(Provider::Vision(Rc::new(reader)));
            config.effects.clear();
            config.perplexity = None;
            config.limits.model_calls = config.limits.model_calls.min(if gateway.scoped { 1 } else { 3 });
            config.limits.output_tokens = config.limits.output_tokens.min(2048);
        }
        let answer = match &self.turn.action {
            Action::PhotosSkip { task } => Some(PhotoAnswer { task: task.clone(), media: None, reader: None }),
            Action::Photos { task, media } => Some(PhotoAnswer { task: task.clone(), media: Some(media.clone()), reader: Some(PhotoReader {
                config: config.clone(), rpc: self.store.server.clone(), actor: self.actor.id.clone(), run: self.id.clone(), media: media.clone() }) }),
            _ => None,
        };
        let sovereign = sovereign.map(|(sovereign, generation)| {
            providers.push(generation);
            config.limits.model_calls = SOVEREIGN_MODEL_CALLS;
            sovereign
        });
        if providers.is_empty() {
            if let Some(id) = config.pilot_id.clone().filter(|_| config.deepseek.is_some()) {
                let run = self.id.clone();
                let generation = pilot_generation(&gateway.options.env);
                providers.push(pilot::provider(&config, id, &self.actor.id, &self.id, &self.turn.action.user_text(), generation, Box::new(move |kind, http| {
                    log(json!({"event": "kael_pilot_provider_failure", "run_id": run, "kind": kind, "http_status": http}));
                })));
            } else if config.pilot_id.is_none() { providers = configured(&config); }
        }
        let references = gateway.inference().is_some_and(|inference| inference.domain);
        Ok(runtime::run(Turn { actor: self.actor.clone(), config, store: self.store.clone(), sovereign, references, photo_step: self.reads_photos, answer, image: self.edge_image,
            scoped_image: self.edge_image && gateway.scoped, providers, run: self.id.clone(), conversation: self.conversation.clone(), signal: self.signal, emit: emit.clone() }).await)
    }
}

fn pilot_generation(env: &Environment) -> Option<String> {
    static GENERATION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})$").expect("pilot generation"));
    env.get("KAEL_PILOT_GENERATION").filter(|value| GENERATION.is_match(value)).cloned()
}

async fn canary_readiness(options: &Options, config: Option<&Config>, request: &Inbound) -> Reply {
    let Some(inference) = options.vision.as_ref().and_then(|vision| vision.inference.as_ref()) else { return canary_status(503, "disabled", None) };
    let unavailable = || canary_status(503, "backend_unavailable", None);
    let Some(config) = config.filter(|config| config.anthropic.as_ref().is_some_and(|settings| settings.model == super::anthropic::HAIKU)) else { return unavailable() };
    let Some(token) = bearer(request.header("authorization"), "~+/=") else { return canary_status(401, "sign_in_required", None) };
    let signal = Signal::CLIENT.within(8000.0);
    let actor = match verify(config, &token, signal.within(5000.0)).await {
        Verdict::Verified(actor) => actor,
        Verdict::Rejected => return canary_status(401, "sign_in_required", None),
        Verdict::Unavailable(_) => return unavailable(),
    };
    if options.vision.as_ref().and_then(|vision| vision.user.as_ref()) != Some(&actor) { return canary_status(403, "account_mismatch", None); }
    let rest = Rest { url: config.supabase_url.clone(), key: config.anon_key.clone(), token };
    let store = Store { rest: rest.clone(), server: ServerRpc { url: config.supabase_url.clone(), key: config.service_key.clone(), lease: None }, actor };
    match store.capabilities(signal).await { Ok(found) if found.contains(&"customer") => {} Ok(_) => return canary_status(403, "customer_required", None), Err(_) => return unavailable() }
    let Ok(consent) = rest.get("consent_events?select=granted&purpose=eq.ai_sharing&order=id.desc&limit=1", signal).await else { return unavailable() };
    if !consent.ok() { return unavailable(); }
    let Ok(Value::Array(entries)) = consent.json(signal).await else { return unavailable() };
    if entries.first().is_none_or(|entry| entry["granted"] != true) { return canary_status(403, "consent_required", None); }
    let digest = super::text::hash(inference.signing_key.as_deref().unwrap_or_default());
    let Ok(reservation) = host::ask("canary_reservation", json!({"session": inference.session, "fingerprint": digest}), Signal::DETACHED).await else { return unavailable() };
    match reservation["status"].as_str() {
        Some("expired") => canary_status(410, "reservation_expired", None),
        Some("disabled") => canary_status(503, "disabled", None),
        Some("active") if reservation["remaining"] == 0 => canary_status(429, "budget_exhausted", None),
        Some("active") => canary_status(200, "ready", Some(&reservation["remaining"])),
        _ => unavailable(),
    }
}

pub async fn handle(options: Options, request: &Inbound) -> Option<Reply> {
    if request.method == "OPTIONS" { return Some(open(Reply::empty(204))); }
    let mut config = config::read(&options.env);
    if let (Some(config), Some(limits)) = (&mut config, &options.limits) { config.limits = config.limits.within(limits); }
    let env = &options.env;
    let readiness = request.header("x-kael-readiness").filter(|_| request.method == "GET");
    if options.canary_only {
        if readiness == Some("vision-canary") { return Some(canary_readiness(&options, config.as_ref(), request).await); }
        if options.vision.as_ref().is_none_or(|vision| vision.inference.is_none()) { return Some(failure(503, "provider_unavailable")); }
        if request.method != "POST" { return Some(failure(403, "invalid_request")); }
    }
    if request.method == "GET" && env.get("KAEL_DEVELOPER_PILOT").is_some_and(|value| !value.is_empty()) && request.header("x-kael-pilot-probe") == Some("1") {
        let Some((config, pilot)) = config.as_ref().and_then(|config| config.pilot_id.as_ref().map(|pilot| (config, pilot))) else { return Some(open(Reply::json(503, &json!({"status": "EDGE_INVALID_CONFIG"})))) };
        let worker = env.get("KAEL_PILOT_WORKER_ID").filter(|id| id.len() == 36 && id.bytes().all(|byte| byte == b'-' || byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)));
        return Some(Reply::json(200, &json!({"pilot_id": pilot, "generation": pilot_generation(env), "worker_id": worker, "credential_loaded": config.deepseek.is_some(), "model": deepseek::FLASH})).private());
    }
    let ready = matches!(readiness, Some("1" | "providers"));
    if request.method != "POST" && !ready { return Some(open(Reply::json(405, &json!({"error": {"code": "invalid_request", "message": "Method not allowed."}})))); }
    let deployment = setting(env, "KAEL_DEPLOYMENT").unwrap_or("unknown").to_owned();
    let Some(config) = config else {
        let mut entry = json!({"event": "kael_misconfigured", "deployment": deployment});
        super::executor::merge(&mut entry, &config::report(env));
        log(entry);
        return Some(failure(503, "provider_unavailable"));
    };
    let intelligence = match config.supabase_url.as_str() { CANARY => Some("canary"), PRODUCTION => Some("production"), _ => None };
    let durable = durable_url(env.get("KAEL_DURABLE_URL"));
    let scoped = enabled(env, "KAEL_SOVEREIGNTY");
    let native_key = env.get("KAEL_NATIVE_GATEWAY_KEY").map(|key| key.trim().to_owned());
    let native = setting(env, "KAEL_CANARY_NATIVE_PILOT_ID").is_some_and(valid_uuid) && native_key.as_deref().is_some_and(hex_digest)
        && durable.as_ref().is_some_and(|url| url.starts_with("https://")) && intelligence == Some("canary") && scoped && config.pilot_id.is_none();
    let edge_pilot = env.get("KAEL_CANARY_EDGE_AGENT_PILOT_ID").map(|id| id.trim().to_owned());
    let gateway = Gateway { config, durable, scoped, intelligence, edge_pilot, native, native_key, deployment, options };
    if gateway.native_selected() && !native { return Some(failure(503, "provider_unavailable")); }
    if (gateway.config.canary_text_pilot || gateway.native_selected() || gateway.edge_pilot.is_some()) && readiness == Some("providers") { return Some(failure(403, "invalid_request")); }
    let Some(token) = bearer(request.header("authorization"), "~+/=") else { return Some(failure(401, "unauthenticated")) };
    if ready { return Some(gateway.readiness(&token, readiness == Some("providers")).await); }
    match request.header("x-kael-operation") {
        Some(operation @ ("media-upload" | "photo-upload")) => Some(gateway.upload(request, &token, operation == "photo-upload").await),
        _ => gateway.turn(request, &token).await,
    }
}

pub fn provider_error(error: &ProviderError) -> Value {
    json!({"provider": error.provider, "kind": error.kind, "message": error.message, "outputStarted": error.output_started, "httpStatus": error.http_status})
}
