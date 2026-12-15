use std::io::Read;
use std::time::{Duration, Instant};

use pi_durable::ai::http::{Request, send};
use pi_durable::cancel::CancelToken;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::config::Config;
use crate::util::valid_uuid;

pub enum Verification {
    User(String),
    Rejected,
    Unavailable,
}

#[derive(Clone)]
pub struct Backend {
    url: String,
    anon_key: String,
    service_key: String,
}

#[derive(Debug, Clone)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}

impl Reply {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lease {
    pub holder: String,
    pub epoch: i64,
}

impl Lease {
    pub fn header(&self) -> String {
        format!("{}:{}", self.holder, self.epoch)
    }
}

const SLOW_CALL: Duration = Duration::from_secs(1);

fn valid_media_path(id: &str, path: &str) -> bool {
    let Some((owner, file)) = path.split_once('/') else { return false };
    valid_uuid(owner) && valid_uuid(id) && file == format!("{id}.png")
}

impl Backend {
    pub fn new(config: &Config) -> Self {
        Self {
            url: config.supabase_url.clone(),
            anon_key: config.anon_key.clone(),
            service_key: config.service_key.clone(),
        }
    }

    fn execute(target: &str, request: Request, cancel: Option<&CancelToken>) -> Result<Reply, String> {
        let started = Instant::now();
        let outcome = Self::exchange(request, cancel);
        let milliseconds = started.elapsed().as_millis();
        match &outcome {
            Err(error) => eprintln!("{}", json!({"event": "kael_backend_call", "target": target, "outcome": "error", "ms": milliseconds, "error": error})),
            Ok(reply) if milliseconds >= SLOW_CALL.as_millis() || reply.status >= 500 => {
                eprintln!("{}", json!({"event": "kael_backend_call", "target": target, "outcome": reply.status, "ms": milliseconds}));
            }
            Ok(_) => {}
        }
        outcome
    }

    fn exchange(request: Request, cancel: Option<&CancelToken>) -> Result<Reply, String> {
        let response = send(&request, cancel).map_err(|error| format!("transport: {error:?}"))?;
        let status = response.status;
        let text = response.text().map_err(|error| format!("body: {error:?}"))?;
        let body = if text.trim().is_empty() {
            Value::Null
        } else {
            serde_json::from_str(&text).unwrap_or(Value::String(text))
        };
        Ok(Reply { status, body })
    }

    pub fn verify_user(&self, token: &str) -> Verification {
        let request = Request::new("GET", format!("{}/auth/v1/user", self.url))
            .header("apikey", self.anon_key.clone())
            .header("authorization", format!("Bearer {token}"))
            .timeout(Some(Duration::from_secs(5)));
        let Ok(reply) = Self::execute("auth/v1/user", request, None) else { return Verification::Unavailable };
        if !reply.ok() {
            return if (400..500).contains(&reply.status) && reply.status != 429 { Verification::Rejected } else { Verification::Unavailable };
        }
        match reply.body["id"].as_str() {
            Some(id) if valid_uuid(id) && reply.body["is_anonymous"] != Value::Bool(true) => Verification::User(id.to_ascii_lowercase()),
            _ => Verification::Rejected,
        }
    }

    pub fn user(
        &self,
        token: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        timeout: Duration,
        cancel: Option<&CancelToken>,
    ) -> Result<Reply, String> {
        let mut request = Request::new(method, format!("{}/rest/v1/{path}", self.url))
            .header("apikey", self.anon_key.clone())
            .header("authorization", format!("Bearer {token}"))
            .timeout(Some(timeout));
        if let Some(body) = body {
            request = request.json(body);
        }
        Self::execute(path.split('?').next().unwrap_or(path), request, cancel)
    }

    pub fn service_rpc(&self, name: &str, body: &Value, lease: Option<&Lease>) -> Result<Reply, String> {
        let mut request = Request::new("POST", format!("{}/rest/v1/rpc/{name}", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(10)))
            .json(body);
        if !self.service_key.starts_with("sb_secret_") {
            request = request.header("authorization", format!("Bearer {}", self.service_key));
        }
        if let Some(lease) = lease {
            request = request.header("x-kael-lease", lease.header());
        }
        Self::execute(&format!("rpc/{name}"), request, None)
    }

    pub fn service_get(&self, path: &str) -> Result<Reply, String> {
        let mut request = Request::new("GET", format!("{}/rest/v1/{path}", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(10)));
        if !self.service_key.starts_with("sb_secret_") {
            request = request.header("authorization", format!("Bearer {}", self.service_key));
        }
        Self::execute(path.split('?').next().unwrap_or(path), request, None)
    }

    pub fn market_research(&self, actor: &str, pilot: &str, run: &str, query: &str, lease: &Lease) -> Result<Reply, String> {
        if self.url != crate::config::CANARY_SUPABASE_URL || self.service_key.starts_with("sb_secret_") {
            return Err("Canary search transport requires a Canary service-role JWT".to_owned());
        }
        let request = Request::new("POST", format!("{}/functions/v1/kael", self.url))
            .header("authorization", format!("Bearer {}", self.service_key))
            .header("apikey", self.service_key.clone())
            .header("x-kael-operation", "durable-research")
            .header("x-kael-lease", lease.header())
            .timeout(Some(Duration::from_secs(29)))
            .json(&json!({"actor": actor, "pilot": pilot, "run": run, "query": query}));
        Self::execute("kael/durable-research", request, None)
    }

    pub fn delete_kael_media(&self, id: &str, path: &str) -> Result<(), u16> {
        if !valid_media_path(id, path) {
            return Err(400);
        }
        let mut request = Request::new("DELETE", format!("{}/storage/v1/object/kael-media", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(30)))
            .json(&json!({"prefixes": [path]}));
        if !self.service_key.starts_with("sb_secret_") {
            request = request.header("authorization", format!("Bearer {}", self.service_key));
        }
        let response = send(&request, None).map_err(|_| 0u16)?;
        if !response.ok() {
            return Err(response.status);
        }
        let (owner, file) = path.split_once('/').ok_or(400u16)?;
        let mut check = Request::new("POST", format!("{}/storage/v1/object/list/kael-media", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(10)))
            .json(&json!({"prefix": owner, "search": file, "limit": 1}));
        if !self.service_key.starts_with("sb_secret_") {
            check = check.header("authorization", format!("Bearer {}", self.service_key));
        }
        let absent = Self::execute("kael_media_cleanup_verify", check, None).map_err(|_| 0u16)?;
        if !absent.ok() {
            return Err(absent.status);
        }
        if absent.body.as_array().is_some_and(Vec::is_empty) { Ok(()) } else { Err(409) }
    }

    pub fn put_kael_media(&self, owner: &str, id: &str, path: &str, bytes: &[u8]) -> Result<(), u16> {
        if !valid_uuid(owner) || !valid_media_path(id, path) || path != format!("{owner}/{id}.png")
            || bytes.is_empty() || bytes.len() > 5 * 1024 * 1024 {
            return Err(400);
        }
        let mut request = Request::new("POST", format!("{}/storage/v1/object/kael-media/{path}", self.url))
            .header("apikey", self.service_key.clone())
            .header("content-type", "image/png")
            .header("cache-control", "max-age=0")
            .header("x-upsert", "false")
            .timeout(Some(Duration::from_secs(30)));
        if !self.service_key.starts_with("sb_secret_") {
            request = request.header("authorization", format!("Bearer {}", self.service_key));
        }
        request.body = bytes.to_vec();
        let response = send(&request, None).map_err(|_| 0u16)?;
        if response.ok() {
            return Ok(());
        }
        if response.status != 409 && response.status != 400 {
            return Err(response.status);
        }
        let mut check = Request::new("GET", format!("{}/storage/v1/object/authenticated/kael-media/{path}", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(30)));
        if !self.service_key.starts_with("sb_secret_") {
            check = check.header("authorization", format!("Bearer {}", self.service_key));
        }
        let existing = send(&check, None).map_err(|_| 0u16)?;
        if !existing.ok() {
            return Err(existing.status);
        }
        let mut read = Vec::new();
        existing.into_body().take((5 * 1024 * 1024 + 1) as u64).read_to_end(&mut read).map_err(|_| 0u16)?;
        if read == bytes { Ok(()) } else { Err(409) }
    }

    pub fn get_kael_media(&self, owner: &str, id: &str, path: &str, size: u64, hash: &str) -> Result<Vec<u8>, u16> {
        if !valid_uuid(owner) || !valid_media_path(id, path) || path != format!("{owner}/{id}.png")
            || size == 0 || size > 5 * 1024 * 1024 || hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return Err(400);
        }
        let mut request = Request::new("GET", format!("{}/storage/v1/object/authenticated/kael-media/{path}", self.url))
            .header("apikey", self.service_key.clone())
            .timeout(Some(Duration::from_secs(30)));
        if !self.service_key.starts_with("sb_secret_") {
            request = request.header("authorization", format!("Bearer {}", self.service_key));
        }
        let response = send(&request, None).map_err(|_| 0u16)?;
        if !response.ok() { return Err(response.status); }
        let mut bytes = Vec::new();
        response.into_body().take(size + 1).read_to_end(&mut bytes).map_err(|_| 0u16)?;
        if bytes.len() as u64 != size || format!("{:x}", Sha256::digest(&bytes)) != hash {
            return Err(409);
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::valid_media_path;

    #[test]
    fn media_cleanup_accepts_only_the_reserved_object_shape() {
        let owner = "00000000-0000-4000-8000-000000000001";
        let media = "00000000-0000-4000-8000-000000000002";
        assert!(valid_media_path(media, &format!("{owner}/{media}.png")));
        assert!(!valid_media_path(media, &format!("{owner}/../{media}.png")));
        assert!(!valid_media_path(media, &format!("{owner}/00000000-0000-4000-8000-000000000003.png")));
        assert!(!valid_media_path(media, &format!("{owner}/{media}.jpg")));
        assert!(!valid_media_path("not-a-uuid", &format!("{owner}/not-a-uuid.png")));
    }
}
