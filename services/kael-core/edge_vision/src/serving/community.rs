use serde_json::{Value, json};

use super::config::{Config, Environment, setting};
use super::gateway::{Inbound, Verdict, verify};
use super::host::{Body, Request, Signal, fetch, inbound, join, log};
use super::reply::{Content, Reply, reason};
use super::store::{Fault, service_headers};
use super::text::{bearer, encode, parse, uuid_text};
use crate::agent::evaluate;

const BODY_LIMIT: usize = 4096;

struct Screener<'a>(&'a Config);

impl Screener<'_> {
    async fn call(&self, path: &str, body: Option<Value>) -> Result<Value, Fault> {
        let signal = Signal::after(8000.0);
        let response = fetch(Request { url: format!("{}/rest/v1/{path}", self.0.supabase_url), method: if body.is_some() { "POST" } else { "GET" }, strict: true,
            headers: service_headers(&self.0.service_key), body: body.map_or(Body::None, |body| Body::Text(body.to_string())) }, signal).await?;
        if !response.ok() { return Err(Fault::Store { operation: "community".to_owned(), status: response.status }); }
        let text = response.text(signal).await?;
        if text.is_empty() { return Ok(Value::Null); }
        parse(&text).ok_or(Fault::Broken("community_malformed"))
    }

    async fn load(&self, kind: &str, id: &str) -> Result<Option<Value>, Fault> {
        let table = if kind == "post" { "community_posts" } else { "community_comments" };
        Ok(self.call(&format!("{table}?id=eq.{}&select=author_id,body,status", encode(id)), None).await?.get(0).cloned())
    }

    async fn screen(&self, kind: &str, id: &str, author: Option<&str>) -> Result<Option<Value>, Fault> {
        let Some(item) = self.load(kind, id).await?.filter(|item| author.is_none_or(|author| item["author_id"] == author)) else { return Ok(None) };
        if item["status"] != "pending" { return Ok(Some(if item["status"] == "removed" { json!("held") } else { item["status"].clone() })); }
        let media = if kind == "post" { self.call(&format!("community_post_media?post_id=eq.{}&select=id", encode(id)), None).await?.as_array().map_or(0, Vec::len) } else { 0 };
        let verdict = evaluate(&json!({"operation": "community_verdict", "kind": kind, "id": id, "body": item["body"], "media": media})).filter(Value::is_object).ok_or(Fault::Broken("community_rules"))?;
        self.call("rpc/community_apply_verdict", Some(verdict)).await?;
        Ok(self.load(kind, id).await?.map(|item| item["status"].clone()))
    }
}

pub async fn request(config: Option<&Config>, request: &Inbound) -> Reply {
    if request.method != "POST" { return reason(405, "invalid_request").private(); }
    let Some(token) = bearer(request.header("authorization"), "") else { return reason(401, "unauthenticated").private() };
    let raw = inbound(BODY_LIMIT, Signal::CLIENT).await.ok().flatten().unwrap_or_default();
    let raw = String::from_utf8_lossy(&raw);
    let body = if super::text::units(&raw) <= 512 { parse(&raw) } else { None }.unwrap_or_default();
    let (Some(kind @ ("post" | "comment")), Some(id)) = (body["kind"].as_str(), uuid_text(&body["id"])) else { return reason(400, "invalid_request").private() };
    let Some(config) = config else { return reason(503, "provider_unavailable").private() };
    let author = match verify(config, &token, Signal::CLIENT.within(5000.0)).await {
        Verdict::Verified(author) => author,
        Verdict::Rejected => return reason(401, "unauthenticated").private(),
        Verdict::Unavailable(_) => return reason(503, "internal").private(),
    };
    match Screener(config).screen(kind, &id.to_lowercase(), Some(&author)).await {
        Ok(Some(status)) => Reply::json(200, &json!({"status": status})).private(),
        Ok(None) => reason(404, "invalid_request").private(),
        Err(fault) => {
            log(json!({"event": "community_moderation_failed", "kind": kind, "reason": fault.describe()}));
            reason(503, "internal").private()
        }
    }
}

pub async fn sweep(env: &Environment, config: Option<&Config>) {
    if setting(env, "KAEL_COMMUNITY_MODERATION_URL").is_some() { return; }
    let Some(config) = config else { return log(json!({"event": "community_sweep_failed"})) };
    let screener = Screener(config);
    let Ok(Value::Array(rows)) = screener.call("rpc/community_pending_for_moderation", Some(json!({"p_limit": 10}))).await else { return log(json!({"event": "community_sweep_failed"})) };
    let outcomes = join(rows.iter().map(|row| Box::pin(async {
        let kind = if row["kind"] == "comment" { "comment" } else { "post" };
        let Some(id) = uuid_text(&row["id"]) else { return false };
        screener.screen(kind, id, None).await.is_ok()
    }) as super::host::Task<'_, bool>).collect()).await;
    let failed = outcomes.iter().filter(|settled| !**settled).count();
    if !rows.is_empty() { log(json!({"event": "community_sweep", "settled": rows.len() - failed, "failed": failed})); }
}

pub async fn moderate(env: &Environment, config: Option<&Config>, incoming: &Inbound) -> Reply {
    let Some(address) = setting(env, "KAEL_COMMUNITY_MODERATION_URL").map(|url| url.trim_end_matches('/')) else { return request(config, incoming).await };
    if !address.starts_with("https://") { return reason(503, "provider_unavailable").private(); }
    if incoming.method != "POST" { return reason(405, "invalid_request").private(); }
    let Some(token) = bearer(incoming.header("authorization"), "") else { return reason(401, "unauthenticated").private() };
    let raw = inbound(BODY_LIMIT, Signal::CLIENT).await.ok().flatten().unwrap_or_default();
    let raw = String::from_utf8_lossy(&raw).into_owned();
    if raw.is_empty() || super::text::units(&raw) > 512 { return reason(400, "invalid_request").private(); }
    let mut headers = vec![("authorization", format!("Bearer {token}")), ("content-type", "application/json".to_owned())];
    if let Some(key) = env.get("KAEL_COMMUNITY_MODERATION_GATEWAY_KEY").filter(|key| !key.is_empty()) { headers.push(("x-kael-native-gateway", key.clone())); }
    let sent = Request { url: format!("{address}/v1/community/moderate"), method: "POST", headers, body: Body::Text(raw), strict: true };
    match fetch(sent, Signal::after(20_000.0)).await {
        Ok(response) => Reply { status: response.status, headers: vec![("content-type", "application/json".to_owned())], content: Content::Upstream(response.hand_over()) }.private(),
        Err(_) => reason(503, "provider_unavailable").private(),
    }
}
