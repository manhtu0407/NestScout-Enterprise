use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value, json};

use super::text::{atob, clip, parse};
use super::{anthropic, deepseek, host, search};

pub type Environment = BTreeMap<String, String>;

pub const EFFECTS: [&str; 13] = ["service_request_submit", "service_quote_decision", "work_submission_decision", "worker_offer_decision", "worker_job_advance", "worker_job_release",
    "service_request_redispatch", "service_request_cancel", "job_change_request", "job_change_decision", "scope_change_decision", "service_dispute_open", "service_aftercare_open"];
pub const SOVEREIGN_MODEL_CALLS: u32 = 13;
const MODEL_TIMEOUT_MS: f64 = 45_000.0;

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub model_calls: u32,
    pub tool_calls: u32,
    pub output_tokens: u64,
    pub run_deadline_ms: f64,
    pub history_messages: usize,
    pub history_chars: usize,
    pub approval_ttl_seconds: u64,
    pub input_chars: usize,
}

pub const LIMITS: Limits = Limits {
    model_calls: 6, tool_calls: 8, output_tokens: 4096, run_deadline_ms: 60_000.0, history_messages: 16, history_chars: 24_000,
    approval_ttl_seconds: 900, input_chars: 4000,
};

impl Limits {
    pub fn read(value: &Value) -> Self {
        let bound = |name: &str, usual: u64| value[name].as_u64().unwrap_or(usual);
        let small = |name: &str, usual: u32| value[name].as_u64().and_then(|count| u32::try_from(count).ok()).unwrap_or(usual);
        Self { model_calls: small("maxModelCalls", LIMITS.model_calls), tool_calls: small("maxToolCalls", LIMITS.tool_calls), output_tokens: bound("maxOutputTokens", LIMITS.output_tokens),
            run_deadline_ms: value["runDeadlineMs"].as_f64().unwrap_or(LIMITS.run_deadline_ms), history_messages: bound("historyMessages", LIMITS.history_messages as u64) as usize,
            history_chars: bound("historyChars", LIMITS.history_chars as u64) as usize, approval_ttl_seconds: bound("approvalTtlSeconds", LIMITS.approval_ttl_seconds),
            input_chars: bound("maxInputChars", LIMITS.input_chars as u64) as usize }
    }

    pub fn within(&self, other: &Self) -> Self {
        Self { model_calls: self.model_calls.min(other.model_calls), tool_calls: self.tool_calls.min(other.tool_calls), output_tokens: self.output_tokens.min(other.output_tokens),
            run_deadline_ms: self.run_deadline_ms.min(other.run_deadline_ms), history_messages: self.history_messages.min(other.history_messages), history_chars: self.history_chars.min(other.history_chars),
            approval_ttl_seconds: self.approval_ttl_seconds.min(other.approval_ttl_seconds), input_chars: self.input_chars.min(other.input_chars) }
    }
}

impl Limits {
    pub fn to_value(self) -> Value {
        json!({"maxModelCalls": self.model_calls, "maxToolCalls": self.tool_calls, "maxOutputTokens": self.output_tokens,
            "runDeadlineMs": self.run_deadline_ms as u64, "historyMessages": self.history_messages, "historyChars": self.history_chars,
            "approvalTtlSeconds": self.approval_ttl_seconds, "maxInputChars": self.input_chars})
    }
}

#[derive(Clone, Debug)]
pub struct Config {
    pub supabase_url: String,
    pub anon_key: String,
    pub service_key: String,
    pub anthropic: Option<anthropic::Config>,
    pub deepseek: Option<deepseek::Config>,
    pub route: Vec<&'static str>,
    pub perplexity: Option<search::Config>,
    pub effects: Vec<String>,
    pub knowledge: bool,
    pub estimate_preview: bool,
    pub limits: Limits,
    pub pilot_id: Option<String>,
    pub canary_text_pilot: bool,
    pub vision_actor: Option<String>,
}

impl Config {
    pub fn allows(&self, effect: &str) -> bool {
        self.effects.iter().any(|enabled| enabled == effect)
    }

    pub fn to_value(&self) -> Value {
        let mut value = json!({
            "supabaseUrl": self.supabase_url, "supabaseAnonKey": self.anon_key, "supabaseServiceKey": self.service_key,
            "anthropic": self.anthropic.as_ref().map(|config| json!({"apiKey": config.api_key, "model": config.model, "effort": config.effort,
                "timeoutMs": config.timeout_ms as u64, "serverFallback": config.server_fallback})),
            "deepseek": self.deepseek.as_ref().map(|config| json!({"apiKey": config.api_key, "model": config.model, "thinking": config.thinking,
                "timeoutMs": config.timeout_ms as u64})),
            "route": self.route,
            "perplexity": self.perplexity.as_ref().map(|config| json!({"apiKey": config.api_key, "maxResults": config.max_results, "timeoutMs": config.timeout_ms as u64})),
            "enabledEffects": self.effects, "knowledgeEnabled": self.knowledge, "localEstimatePreview": self.estimate_preview, "limits": self.limits.to_value(),
        });
        if let Some(id) = &self.pilot_id { value["developerPilotId"] = json!(id); }
        if self.canary_text_pilot { value["canaryTextPilot"] = json!(true); }
        if let Some(actor) = &self.vision_actor { value["canaryVisionActor"] = json!(actor); }
        value
    }
}

macro_rules! pattern {
    ($name:ident, $source:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($source).expect("valid configuration pattern"));
    };
}

pattern!(REMOTE_API, r"^https://[^\s/?#@\\]+/?$");
pattern!(LOCAL_API, r"^http://(?:127\.0\.0\.1|localhost|\[::1\]|host\.docker\.internal|host\.supabase\.internal)(?::[0-9]+)?/?$");
pattern!(PILOT_API, r"^http://(?:127\.0\.0\.1|localhost|host\.docker\.internal|host\.supabase\.internal)(?::[0-9]+)?/?$");
pattern!(LOOPBACK, r"^https?://(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?/?$");
pattern!(CREDENTIAL, r"^[\x21-\x7e]+$");
pattern!(DEEPSEEK_MODEL, r"^deepseek-[a-zA-Z0-9._-]{1,70}$");
pattern!(ACTOR, r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
pattern!(KEY_BODY, r"^[A-Za-z0-9_-]+$");

const LOCAL_SETTINGS: [&str; 10] = ["SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "KAEL_KNOWLEDGE", "KAEL_ESTIMATE_PREVIEW",
    "KAEL_DEVELOPER_PILOT", "KAEL_DEVELOPER_PILOT_ID", "KAEL_PILOT_GENERATION", "KAEL_PILOT_WORKER_ID", "KAEL_DURABLE_URL", "KAEL_SOVEREIGNTY"];
const HOSTED_SETTINGS: [&str; 22] = ["KAEL_KNOWLEDGE", "KAEL_ESTIMATE_PREVIEW", "KAEL_DURABLE_URL", "KAEL_SOVEREIGNTY",
    "KAEL_CANARY_TEXT_PILOT_ID", "KAEL_CANARY_VISION_ACTOR", "KAEL_CANARY_NATIVE_PILOT_ID", "KAEL_NATIVE_GATEWAY_KEY",
    "KAEL_CANARY_EDGE_AGENT_PILOT_ID", "KAEL_COMMUNITY_MODERATION_URL", "KAEL_COMMUNITY_MODERATION_GATEWAY_KEY",
    "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "PERPLEXITY_API_KEY", "KAEL_MODEL_ROUTE", "KAEL_DEEPSEEK_MODEL", "KAEL_DEEPSEEK_THINKING",
    "KAEL_ANTHROPIC_MODEL", "KAEL_ANTHROPIC_EFFORT", "KAEL_ANTHROPIC_SERVER_FALLBACK", "KAEL_WEB_SEARCH", "KAEL_ENABLED_EFFECTS"];

pub fn settings() -> impl Iterator<Item = &'static &'static str> {
    LOCAL_SETTINGS.iter().chain(HOSTED_SETTINGS.iter())
}

fn valid_url(url: &str) -> bool {
    REMOTE_API.is_match(url) || LOCAL_API.is_match(url)
}

fn managed_key(raw: Option<&String>, prefix: &str) -> Option<String> {
    let keys = parse(raw?)?;
    let key = keys["default"].as_str()?;
    KEY_BODY.is_match(key.strip_prefix(prefix)?).then(|| key.to_owned())
}

pub fn edge_environment(raw: &Environment) -> Environment {
    let mut environment = Environment::new();
    let url = raw.get("SUPABASE_URL").map(|url| url.trim().to_owned());
    let deployment = raw.get("DENO_DEPLOYMENT_ID").map(|id| id.trim()).filter(|id| !id.is_empty());
    let hosted = url.as_deref().is_some_and(|url| valid_url(url) && url.starts_with("https:")) && deployment.is_some();
    if let Some(url) = url { environment.insert("SUPABASE_URL".to_owned(), url); }
    if let (true, Some(deployment)) = (hosted, deployment) {
        if let Some(key) = managed_key(raw.get("SUPABASE_PUBLISHABLE_KEYS"), "sb_publishable_") { environment.insert("SUPABASE_PUBLISHABLE_KEY".to_owned(), key); }
        if let Some(key) = managed_key(raw.get("SUPABASE_SECRET_KEYS"), "sb_secret_") { environment.insert("SUPABASE_SECRET_KEY".to_owned(), key); }
        environment.insert("KAEL_DEPLOYMENT".to_owned(), clip(deployment, 64).to_owned());
    }
    let settings: &[&str] = if hosted { &HOSTED_SETTINGS } else { &LOCAL_SETTINGS };
    for name in settings {
        if let Some(value) = raw.get(*name).filter(|value| **value != format!("env(NESTSCOUT_LOCAL_{name})")) {
            environment.insert((*name).to_owned(), value.clone());
        }
    }
    environment
}

pub fn setting<'a>(env: &'a Environment, name: &str) -> Option<&'a str> {
    env.get(name).map(|value| value.trim()).filter(|value| !value.is_empty())
}

pub fn enabled(env: &Environment, name: &str) -> bool {
    setting(env, name) == Some("enabled")
}

fn legacy_service_jwt(raw: &str) -> bool {
    let parts: Vec<&str> = raw.split('.').collect();
    if parts.len() != 3 || !parts.iter().all(|part| KEY_BODY.is_match(part)) { return false; }
    let claims = atob(&parts[1].replace('-', "+").replace('_', "/")).and_then(|bytes| parse(&String::from_utf8_lossy(&bytes)));
    claims.is_some_and(|claims| claims["role"] == "service_role"
        && claims.get("exp").is_none_or(|exp| exp.as_f64().is_some_and(|exp| exp > host::wall_ms() as f64 / 1000.0)))
}

fn provider_status(key: Option<&str>, model: Option<&str>, valid: impl Fn(&str) -> bool) -> &'static str {
    match (key, model) {
        (None, _) => "credential_missing",
        (Some(key), _) if !CREDENTIAL.is_match(key) => "credential_invalid",
        (_, None) => "model_missing",
        (_, Some(model)) => if valid(model) { "configured" } else { "model_invalid" },
    }
}

fn route_of(env: &Environment) -> Option<Vec<&'static str>> {
    let Some(raw) = env.get("KAEL_MODEL_ROUTE") else { return Some(vec!["deepseek", "anthropic"]) };
    let requested: Option<Vec<&'static str>> = raw.split(',').map(|item| ["anthropic", "deepseek"].into_iter().find(|id| *id == item.trim())).collect();
    requested.filter(|route| route[0] == "deepseek" && route.iter().filter(|id| **id == "deepseek").count() == 1 && route.len() <= 2)
}

pub fn read_perplexity(env: &Environment) -> Option<search::Config> {
    let api_key = setting(env, "PERPLEXITY_API_KEY")?;
    (enabled(env, "KAEL_WEB_SEARCH") && CREDENTIAL.is_match(api_key)).then(|| search::Config { api_key: api_key.to_owned(), max_results: 5, timeout_ms: 15_000.0 })
}

pub fn read(env: &Environment) -> Option<Config> {
    let supabase_url = setting(env, "SUPABASE_URL").filter(|url| valid_url(url))?;
    let managed = setting(env, "SUPABASE_PUBLISHABLE_KEY").is_some() || setting(env, "SUPABASE_SECRET_KEY").is_some();
    let anon_key = setting(env, if managed { "SUPABASE_PUBLISHABLE_KEY" } else { "SUPABASE_ANON_KEY" })?;
    let service_key = if managed { setting(env, "SUPABASE_SECRET_KEY") } else { None }
        .or_else(|| setting(env, "SUPABASE_SERVICE_ROLE_KEY").filter(|key| legacy_service_jwt(key)))?;

    let anthropic_key = setting(env, "ANTHROPIC_API_KEY");
    let anthropic_model = setting(env, "KAEL_ANTHROPIC_MODEL");
    let anthropic = (provider_status(anthropic_key, anthropic_model, anthropic::valid_model) == "configured").then(|| anthropic::Config {
        api_key: anthropic_key.unwrap_or_default().to_owned(),
        model: anthropic_model.unwrap_or_default().to_owned(),
        effort: setting(env, "KAEL_ANTHROPIC_EFFORT").filter(|effort| ["low", "high"].contains(effort)).unwrap_or("medium").to_owned(),
        timeout_ms: MODEL_TIMEOUT_MS,
        server_fallback: enabled(env, "KAEL_ANTHROPIC_SERVER_FALLBACK"),
        thinking_disabled: false,
    });

    let deepseek_key = setting(env, "DEEPSEEK_API_KEY");
    let local_pilot = setting(env, "KAEL_DEVELOPER_PILOT");
    let canary_text_pilot = env.contains_key("KAEL_CANARY_TEXT_PILOT_ID");
    let pilot = local_pilot.is_some() || canary_text_pilot;
    let pilot_id = setting(env, if canary_text_pilot { "KAEL_CANARY_TEXT_PILOT_ID" } else { "KAEL_DEVELOPER_PILOT_ID" });
    let vision_actor = setting(env, "KAEL_CANARY_VISION_ACTOR");
    let deepseek_model = setting(env, "KAEL_DEEPSEEK_MODEL").unwrap_or(deepseek::FLASH);
    if pilot && (!pilot_id.is_some_and(|id| ACTOR.is_match(id)) || deepseek_model != deepseek::FLASH) { return None; }
    if canary_text_pilot && (local_pilot.is_some() || !managed || setting(env, "KAEL_DEPLOYMENT").is_none()
        || supabase_url.trim_end_matches('/') != "https://enrnsldktcgccgsqewqv.supabase.co") { return None; }
    if local_pilot.is_some_and(|mode| mode != "local_8085" || !PILOT_API.is_match(supabase_url)) { return None; }
    if env.contains_key("KAEL_CANARY_VISION_ACTOR") && (!canary_text_pilot || !vision_actor.is_some_and(|actor| ACTOR.is_match(actor))
        || !enabled(env, "KAEL_SOVEREIGNTY") || anthropic.as_ref().is_none_or(|config| config.model != anthropic::HAIKU)) { return None; }
    let deepseek = (provider_status(deepseek_key, Some(deepseek_model), |model| DEEPSEEK_MODEL.is_match(model)) == "configured").then(|| deepseek::Config {
        api_key: deepseek_key.unwrap_or_default().to_owned(), model: deepseek_model.to_owned(),
        thinking: enabled(env, "KAEL_DEEPSEEK_THINKING"), timeout_ms: MODEL_TIMEOUT_MS, verified_models: None,
    });

    let mut route = Vec::new();
    if let Some(order) = route_of(env) {
        if deepseek.is_some() { route.push("deepseek"); }
        if !pilot && anthropic.is_some() && order.contains(&"anthropic") { route.push("anthropic"); }
    }
    if pilot { route = if deepseek.is_some() { vec!["deepseek"] } else { Vec::new() }; }

    let mut effects: Vec<String> = Vec::new();
    if !pilot {
        for effect in setting(env, "KAEL_ENABLED_EFFECTS").unwrap_or_default().split(',').map(str::trim).filter(|id| EFFECTS.contains(id)) {
            if !effects.iter().any(|known| known == effect) { effects.push(effect.to_owned()); }
        }
    }
    let knowledge = setting(env, "KAEL_KNOWLEDGE") != Some("disabled");
    Some(Config {
        supabase_url: supabase_url.trim_end_matches('/').to_owned(), anon_key: anon_key.to_owned(), service_key: service_key.to_owned(),
        anthropic: anthropic.filter(|_| !pilot || vision_actor.is_some()), deepseek, route,
        perplexity: if pilot { None } else { read_perplexity(env) }, effects, knowledge,
        estimate_preview: !pilot && knowledge && LOOPBACK.is_match(supabase_url) && setting(env, "KAEL_ESTIMATE_PREVIEW") == Some("local_only"),
        limits: if pilot { Limits { model_calls: 3, ..LIMITS } } else { LIMITS },
        pilot_id: pilot_id.filter(|_| pilot).map(str::to_owned), canary_text_pilot, vision_actor: vision_actor.map(str::to_owned),
    })
}

pub fn report(env: &Environment) -> Value {
    let config = read(env);
    let model = setting(env, "KAEL_DEEPSEEK_MODEL").unwrap_or(deepseek::FLASH);
    let mut report = Map::new();
    let mut note = |name: &str, status: String| { report.insert(name.to_owned(), json!(status)); };
    note("gateway", if config.is_some() { "configured" } else {
        "requires SUPABASE_URL and managed Supabase API keys or SUPABASE_ANON_KEY and a legacy SUPABASE_SERVICE_ROLE_KEY JWT" }.to_owned());
    note("anthropic", provider_status(setting(env, "ANTHROPIC_API_KEY"), setting(env, "KAEL_ANTHROPIC_MODEL"), anthropic::valid_model).to_owned());
    note("deepseek", provider_status(setting(env, "DEEPSEEK_API_KEY"), Some(model), |model| DEEPSEEK_MODEL.is_match(model)).to_owned());
    note("route", match config.as_ref().map(|config| config.route.join(",")).filter(|route| !route.is_empty()) {
        Some(route) => route,
        None => if route_of(env).is_none() { "invalid_route" } else { "route_unavailable" }.to_owned(),
    });
    note("web_search", if config.as_ref().is_some_and(|config| config.perplexity.is_some()) { "configured" } else {
        "requires PERPLEXITY_API_KEY and KAEL_WEB_SEARCH=enabled" }.to_owned());
    note("effects", config.as_ref().map(|config| config.effects.join(",")).filter(|effects| !effects.is_empty()).unwrap_or_else(|| "none".to_owned()));
    note("knowledge", if config.as_ref().is_some_and(|config| config.knowledge) { "lexical" } else { "disabled" }.to_owned());
    note("estimate_preview", if config.as_ref().is_some_and(|config| config.estimate_preview) { "local_synthetic_preview" } else { "disabled" }.to_owned());
    Value::Object(report)
}
