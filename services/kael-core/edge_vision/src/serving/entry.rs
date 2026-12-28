use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use super::config::{self, Config, Environment, edge_environment};
use super::gateway::{CANARY, Inbound, Options, handle};
use super::host::{Body, Request, Signal, ask, fetch, inbound, join, log, wall_ms};
use super::media::{Inference, Vision};
use super::reply::{Reply, reason};
use super::search::{Mode, search};
use super::store::service_headers;
use super::text::{bearer, hex_digest, hmac, parse, same, unhex, units, uuid_text, valid_uuid};
use super::{community, deepseek};
use crate::util::parse_user_instant_ms;

const LOOSE: [&str; 17] = ["KAEL_EDGE_VISION_CANARY_DEPLOYMENT", "KAEL_EDGE_VISION_CANARY_USER", "KAEL_EDGE_VISION_CANARY_SESSION", "KAEL_EDGE_VISION_CANARY_SIGNING_KEY", "KAEL_EDGE_VISION_PRICE_CHECKED_AT",
    "KAEL_MEDIA_CLEANUP_SIGNING_KEY", "KAEL_SYNC_TEST_RUN", "KAEL_SYNC_EXPIRES_AT", "KAEL_SYNC_EDGE_PILOT_ID", "KAEL_SYNC_VISION_REVIEW_PILOT_ID", "KAEL_SYNC_VISION_ACTOR",
    "KAEL_SYNC_TEXT_ONLY", "KAEL_SYNC_PAID_EXECUTION", "SUPABASE_URL", "DENO_DEPLOYMENT_ID", "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_SECRET_KEYS"];
const SYNC_EFFECTS: &str = "service_request_submit,service_quote_decision,worker_offer_decision";

pub fn names() -> Vec<&'static str> {
    let mut names: Vec<&str> = LOOSE.iter().chain(config::settings()).copied().collect();
    names.sort_unstable();
    names.dedup();
    names
}

fn path(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let path = rest.find('/').map_or("/", |at| &rest[at..]);
    path.split(['?', '#']).next().unwrap_or("/")
}

fn slug(path: &str) -> Option<(&str, bool)> {
    let rest = path.strip_prefix("/functions/v1/").or_else(|| path.strip_prefix('/'))?;
    let (slug, tail) = rest.split_once('/').map_or((rest, None), |(slug, tail)| (slug, Some(tail)));
    Some((slug, tail.is_none_or(str::is_empty)))
}

fn official(config: Option<&Config>) -> Vision {
    Vision { user: config.and_then(|config| config.vision_actor.clone()), inference: Some(Inference { domain: true, photos: true, authorized: true, ..Inference::default() }) }
}

fn canary_vision(raw: &Environment) -> Option<Vision> {
    let get = |name: &str| raw.get(name).map(String::as_str);
    let user = get("KAEL_EDGE_VISION_CANARY_USER").filter(|id| valid_uuid(id))?;
    let session = get("KAEL_EDGE_VISION_CANARY_SESSION").filter(|id| valid_uuid(id))?;
    let key = get("KAEL_EDGE_VISION_CANARY_SIGNING_KEY").filter(|key| hex_digest(key)).and_then(unhex)?;
    let checked_at = get("KAEL_EDGE_VISION_PRICE_CHECKED_AT").filter(|at| at.len() <= 12 && at.bytes().all(|byte| byte.is_ascii_digit()))?.parse().ok().filter(|at| *at > 0)?;
    let deployment = get("DENO_DEPLOYMENT_ID").filter(|id| !id.is_empty())?;
    (get("KAEL_EDGE_VISION_CANARY_DEPLOYMENT") == Some(deployment)).then(|| Vision { user: Some(user.to_lowercase()),
        inference: Some(Inference { session: Some(session.to_lowercase()), signing_key: Some(key), checked_at, ..Inference::default() }) })
}

struct Sync<'a> {
    raw: &'a Environment,
}

impl Sync<'_> {
    fn get(&self, name: &str) -> Option<&str> {
        self.raw.get(name).map(String::as_str)
    }

    fn text_only(&self) -> bool {
        self.get("KAEL_SYNC_TEXT_ONLY") == Some("enabled")
    }

    fn paid(&self) -> bool {
        let known = |name: &str| self.get(name).filter(|id| valid_uuid(id));
        let pilot = known("KAEL_SYNC_EDGE_PILOT_ID");
        let review = known("KAEL_SYNC_VISION_REVIEW_PILOT_ID");
        self.get("KAEL_SYNC_PAID_EXECUTION") == Some("enabled") && pilot.is_some()
            && (self.text_only() || (review.is_some() && pilot != review && known("KAEL_SYNC_VISION_ACTOR").is_some()))
    }

    fn options(&self, env: &Environment) -> Options {
        let mut env = env.clone();
        for name in ["KAEL_DURABLE_URL", "KAEL_CANARY_NATIVE_PILOT_ID", "KAEL_NATIVE_GATEWAY_KEY", "KAEL_CANARY_TEXT_PILOT_ID", "KAEL_CANARY_EDGE_AGENT_PILOT_ID", "KAEL_CANARY_VISION_ACTOR",
            "KAEL_DEVELOPER_PILOT", "KAEL_DEVELOPER_PILOT_ID", "KAEL_WEB_SEARCH", "KAEL_ENABLED_EFFECTS"] { env.remove(name); }
        let mut set = |name: &str, value: &str| env.insert(name.to_owned(), value.to_owned());
        set("KAEL_SOVEREIGNTY", "enabled");
        set("KAEL_MODEL_ROUTE", "deepseek");
        set("KAEL_DEEPSEEK_MODEL", deepseek::FLASH);
        set("KAEL_ANTHROPIC_MODEL", super::anthropic::HAIKU);
        if let Some(pilot) = self.get("KAEL_SYNC_EDGE_PILOT_ID") { set("KAEL_CANARY_EDGE_AGENT_PILOT_ID", pilot); }
        if self.paid() {
            set("KAEL_WEB_SEARCH", "enabled");
            set("KAEL_ENABLED_EFFECTS", SYNC_EFFECTS);
        }
        let mut vision = official(None);
        vision.user = self.get("KAEL_SYNC_VISION_ACTOR").map(str::to_owned);
        if let Some(inference) = &mut vision.inference { inference.review_pilot = self.get("KAEL_SYNC_VISION_REVIEW_PILOT_ID").map(str::to_owned); }
        Options { env, text_only: self.text_only(), canary_only: false, vision: Some(vision), limits: None }
    }

    async fn serve(&self, env: &Environment, request: &Inbound, whole: bool) -> Option<Reply> {
        let reject = |status: u16| Some(Reply::empty(status).header("access-control-allow-origin", "*").private());
        let run = self.get("KAEL_SYNC_TEST_RUN").filter(|id| valid_uuid(id));
        let live = self.get("KAEL_SYNC_EXPIRES_AT").and_then(parse_user_instant_ms).is_some_and(|until| wall_ms() < until);
        let (true, true, Some(run)) = (whole && env.get("SUPABASE_URL").is_some_and(|url| url == CANARY), live, run) else { return reject(404) };
        if request.method == "OPTIONS" { return handle(self.options(env), request).await; }
        let Some(token) = bearer(request.header("authorization"), "") else { return reject(401) };
        let signal = Signal::after(5000.0);
        let sent = Request { url: format!("{CANARY}/auth/v1/user"), method: "GET", strict: true, body: Body::None,
            headers: vec![("authorization", format!("Bearer {token}")), ("apikey", env.get("SUPABASE_PUBLISHABLE_KEY").cloned().unwrap_or_default())] };
        let Ok(response) = fetch(sent, signal).await else { return reject(503) };
        if !response.ok() { return reject(401); }
        let Ok(actor) = response.json(signal).await else { return reject(503) };
        let account = &actor["app_metadata"];
        if uuid_text(&actor["id"]).is_none() || actor["is_anonymous"] != false || account["test_run"] != run || !matches!(account["test_role"].as_str(), Some("customer" | "worker")) { return reject(403); }
        if request.method == "GET" && request.header("x-kael-readiness") == Some("sync-candidate") {
            let Ok(digest) = ask("wasm_sha256", Value::Null, Signal::DETACHED).await else { return reject(503) };
            return Some(Reply::json(200, &json!({"deployment": self.get("DENO_DEPLOYMENT_ID"), "wasm_sha256": digest, "rust_agent": true, "paid_execution": self.paid(), "text_only": self.text_only()}))
                .header("access-control-allow-origin", "*").private());
        }
        if request.method != "POST" || !self.paid() || request.header("x-kael-operation") == Some("durable-research") { return reject(403); }
        handle(self.options(env), request).await
    }
}

async fn storage_call(config: &Config, path: &str, body: Value, method: &'static str) -> Result<(u16, Option<Value>), super::host::Halt> {
    let signal = Signal::after(10_000.0);
    let response = fetch(Request { url: format!("{}{path}", config.supabase_url), method, strict: true, headers: service_headers(&config.service_key), body: Body::Text(body.to_string()) }, signal).await?;
    let (status, ok) = (response.status, response.ok());
    Ok((status, if ok { Some(response.json(signal).await.unwrap_or_default()) } else { None }))
}

async fn clean(config: &Config, row: &Value) -> &'static str {
    let blocked = |status: u16| if (400..500).contains(&status) && !matches!(status, 408 | 429) { "operator" } else { "retry" };
    let (Some(id), Some(place)) = (uuid_text(&row["id"]), row["path"].as_str()) else { return "operator" };
    let Some((folder, file)) = place.split_once('/').filter(|(folder, file)| (*folder == "scene" || valid_uuid(folder)) && *file == format!("{id}.png")) else { return "operator" };
    let steps = async {
        let (status, removed) = storage_call(config, "/storage/v1/object/kael-media", json!({"prefixes": [place]}), "DELETE").await?;
        if removed.is_none() { return Ok(blocked(status)); }
        let (status, objects) = storage_call(config, "/storage/v1/object/list/kael-media", json!({"prefix": folder, "search": file, "limit": 1}), "POST").await?;
        let Some(objects) = objects else { return Ok(blocked(status)) };
        if objects.as_array().is_none_or(|objects| !objects.is_empty()) { return Ok("retry"); }
        let (status, done) = storage_call(config, "/rest/v1/rpc/kael_media_cleanup_done", json!({"p_id": id}), "POST").await?;
        Ok(match done { None => blocked(status), Some(done) => if done == true { "completed" } else { "retry" } })
    };
    let outcome: Result<&'static str, super::host::Halt> = steps.await;
    outcome.unwrap_or("retry")
}

async fn cleanup_run(config: &Config) -> Reply {
    let queue = storage_call(config, "/rest/v1/rpc/kael_media_cleanup_queue", json!({"p_limit": 5}), "POST").await;
    let Ok((_, Some(Value::Array(rows)))) = queue else {
        log(json!({"event": "kael_media_cleanup_queue_failed"}));
        return Reply::empty(503);
    };
    let outcomes = join(rows.iter().map(|row| Box::pin(clean(config, row)) as super::host::Task<'_, &'static str>).collect()).await;
    let count = |kind: &str| outcomes.iter().filter(|outcome| **outcome == kind).count();
    let body = json!({"completed": count("completed"), "retry": count("retry"), "operatorFailures": count("operator")});
    if !outcomes.is_empty() {
        let mut entry = json!({"event": "kael_media_cleanup"});
        super::executor::merge(&mut entry, &body);
        log(entry);
    }
    Reply::json(if count("retry") + count("operator") > 0 { 503 } else { 200 }, &body)
}

async fn cleanup(raw: &Environment, env: &Environment, config: Option<&Config>, request: &Inbound) -> Option<Reply> {
    if request.method != "POST" { return Some(Reply::empty(405)); }
    let time = request.header("x-kael-cleanup-time").unwrap_or_default();
    let mode = request.header("x-kael-cleanup-mode").unwrap_or_default();
    let signature = request.header("x-kael-cleanup-signature").filter(|signature| hex_digest(signature)).and_then(unhex);
    let key = raw.get("KAEL_MEDIA_CLEANUP_SIGNING_KEY").filter(|key| hex_digest(key)).and_then(|key| unhex(key));
    let fresh = time.len() == 10 && time.bytes().all(|byte| byte.is_ascii_digit()) && time.parse::<i64>().is_ok_and(|at| (wall_ms() - at * 1000).abs() <= 45_000);
    let (Some(config), Some(key), Some(signature)) = (config, key, signature) else { return Some(Reply::empty(403)) };
    let payload = if mode.is_empty() { format!("kael-media-cleanup:{time}") } else { format!("kael-media-cleanup:{mode}:{time}") };
    if !fresh || !matches!(mode, "" | "background") || !same(&hmac(&key, payload.as_bytes()), &signature) { return Some(Reply::empty(403)); }
    if mode.is_empty() { return Some(cleanup_run(config).await); }
    if !ask("background", Value::Null, Signal::DETACHED).await.is_ok_and(|kept| kept == true) { return Some(Reply::empty(503)); }
    Reply::empty(202).send();
    let work: Vec<super::host::Task<'_, ()>> = vec![Box::pin(async { cleanup_run(config).await; }), Box::pin(community::sweep(env, Some(config)))];
    join(work).await;
    None
}

async fn research(env: &Environment, config: Option<&Config>, request: &Inbound) -> Reply {
    static LEASE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-zA-Z0-9._-]{1,80}:[1-9][0-9]{0,18}$").expect("lease"));
    static SERVICE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^Bearer ([A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})$").expect("service role"));
    let pilot = match env.get("KAEL_CANARY_NATIVE_PILOT_ID") { Some(id) => Some(id.trim().to_owned()), None => config.filter(|config| config.canary_text_pilot).and_then(|config| config.pilot_id.clone()) };
    let provider = config::read_perplexity(env);
    let (Some(provider), Some(pilot), Some(config)) = (provider, pilot.filter(|id| valid_uuid(id)), config.filter(|config| config.supabase_url == CANARY)) else { return reason(404, "not_configured") };
    let authorization = request.header("authorization").unwrap_or_default();
    let role = SERVICE.captures(authorization).map(|found| found[1].to_owned()).filter(|role| role.len() <= 4096);
    let Some(role) = role.filter(|_| request.method == "POST") else { return reason(403, "forbidden") };
    let Some(lease) = request.header("x-kael-lease").filter(|lease| LEASE.is_match(lease)) else { return reason(403, "lease") };
    let raw = inbound(8192, Signal::CLIENT).await.ok().flatten().unwrap_or_default();
    let raw = String::from_utf8_lossy(&raw);
    let body = if units(&raw) <= 1500 { parse(&raw) } else { None }.unwrap_or_default();
    let query = body["query"].as_str().filter(|query| (2..=300).contains(&units(query)));
    let (Some(actor), Some(run), Some(query), true) = (uuid_text(&body["actor"]), uuid_text(&body["run"]), query, body["pilot"] == pilot.as_str()) else { return reason(400, "invalid_request") };
    let charge = async |action: &str, outcome: Option<&str>, id: Option<&str>| {
        let mut fields = json!({"p_actor": actor, "p_pilot": pilot, "p_run_id": run, "p_action": action});
        if let Some(outcome) = outcome {
            fields["p_outcome"] = json!(outcome);
            fields["p_provider_request_id"] = json!(id);
        }
        let signal = Signal::after(5000.0);
        let sent = Request { url: format!("{}/rest/v1/rpc/kael_pilot_search", config.supabase_url), method: "POST", strict: true, body: Body::Text(fields.to_string()),
            headers: vec![("apikey", role.clone()), ("authorization", authorization.to_owned()), ("content-type", "application/json".to_owned()), ("x-kael-lease", lease.to_owned())] };
        match fetch(sent, signal).await { Ok(response) if response.ok() => response.json(signal).await.is_ok_and(|charged| charged == true), _ => false }
    };
    if !charge("reserve", None, None).await { return reason(403, "budget_or_lease"); }
    let result = search(&provider, &[query.to_owned()], Signal::CLIENT, Mode::Market, &[]).await;
    let id = result["requestId"].as_str();
    let outcome = if result["status"] != "ok" { result["reason"].as_str().unwrap_or("network") } else if id.is_some() { "ok" } else { "invalid_response" };
    if !charge("complete", Some(outcome), id).await { return reason(503, "accounting"); }
    match id.filter(|_| outcome == "ok") { Some(id) => Reply::json(200, &json!({"search_id": id, "results": result["results"]})).private(), None => reason(502, outcome) }
}

pub async fn edge(raw: Environment, request: Inbound) -> Option<Reply> {
    let env = edge_environment(&raw);
    let config = config::read(&env);
    let config = config.as_ref();
    let Some((slug, whole)) = slug(path(&request.url)) else { return Some(Reply::empty(404)) };
    match slug {
        "kael-sync-candidate" => Sync { raw: &raw }.serve(&env, &request, whole).await,
        "kael-media-cleanup" if whole => cleanup(&raw, &env, config, &request).await,
        "kael-vision-canary" => {
            let reply = handle(Options { env, canary_only: true, vision: canary_vision(&raw), ..Options::default() }, &request).await?;
            Some(match raw.get("DENO_DEPLOYMENT_ID").filter(|id| !id.is_empty()) { Some(id) => reply.header("x-kael-deployment", id.clone()), None => reply })
        }
        "kael" => match request.header("x-kael-operation") {
            Some("durable-research") => Some(research(&env, config, &request).await),
            Some("community-moderate") => Some(community::moderate(&env, config, &request).await),
            _ => {
                let vision = official(config);
                let mut env = env.clone();
                env.insert("KAEL_MODEL_ROUTE".to_owned(), "deepseek".to_owned());
                env.insert("KAEL_DEEPSEEK_MODEL".to_owned(), deepseek::FLASH.to_owned());
                handle(Options { env, vision: Some(vision), ..Options::default() }, &request).await
            }
        },
        _ => Some(Reply::empty(404)),
    }
}

pub fn environment(raw: &Value) -> Environment {
    raw.as_object().into_iter().flatten().filter_map(|(name, value)| value.as_str().map(|value| (name.clone(), value.to_owned()))).collect()
}
