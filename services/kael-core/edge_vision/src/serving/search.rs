use std::sync::LazyLock;

use regex::{Captures, Regex};
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

use super::host::{Body, Request, Signal, fetch};
use super::text::{atob, clip, text_or, units};

pub const ENDPOINT: &str = "https://api.perplexity.ai/search";
pub const EMBEDDING_ENDPOINT: &str = "https://api.perplexity.ai/v1/embeddings";
pub const EMBEDDING_MODELS: [&str; 2] = ["pplx-embed-v2-context-0.6b", "pplx-embed-v2-context-9b"];
const EMBEDDING_SIZE: usize = 1024;
pub const QUERY_EMBEDDING_TIMEOUT_MS: f64 = 1500.0;
const SNIPPET_LIMIT: usize = 600;
const LONG_SNIPPET_LIMIT: usize = 10_000;

#[derive(Clone, Debug)]
pub struct Config {
    pub api_key: String,
    pub max_results: usize,
    pub timeout_ms: f64,
}

macro_rules! pattern {
    ($name:ident, $source:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($source).expect("valid search pattern"));
    };
}

pattern!(PERCENT, r"(?i)(?:%[0-9a-f]{2})+");
pattern!(ENTITY, r"(?i)&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));");
pattern!(AT, r"(?i)\s*(?:\[|\()\s*at\s*(?:\]|\))\s*");
pattern!(DOT, r"(?i)\s*(?:\[|\()\s*dot\s*(?:\]|\))\s*");
pattern!(HIDDEN, r"[\x{ad}\x{61c}\x{180e}\x{200b}-\x{200f}\x{202a}-\x{202e}\x{2060}-\x{206f}\x{feff}\x{fffd}]");
pattern!(EMAIL, r"(?i)[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})");
pattern!(TOKEN, r"[A-Za-z0-9+/_-]{16,}={0,2}");
pattern!(REQUEST_ID, r"^[a-zA-Z0-9_-]{1,80}$");

static SENSITIVE: LazyLock<Vec<Regex>> = LazyLock::new(|| [
    r"(?:^|[^0-9])(?:\+?84|0)(?:[\s().-]*[0-9]){9,10}(?:$|[^0-9])",
    r"(?i)(?:password|passcode|one[- ]time code|otp|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*\S+",
    r"(?i)(?:eyj[a-z0-9_-]{5,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{5,}|(?:sk-(?:ant|proj)-|pplx-|sb_secret_)[a-z0-9_-]{8,}|sk-[a-z0-9]{32,}|(?:gh[pousr]_|github_pat_)[a-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Z0-9_-]{35}|xox[baprs]-[a-z0-9-]{10,}|npm_[a-z0-9]{20,})",
    r"(?i)PII_CANARY_NEVER_EXPORT_[A-Z0-9_-]+",
    r"(?i)(?-u:\b)[0-9]{1,4}\s+(?:[\p{L}\p{N}.-]+\s+){1,4}(?:đường|duong|phố|pho|street|st\.?|road|rd\.?)(?-u:\b)",
    r"(?i)(?-u:\b)[0-9]{1,4}\s+\p{L}[\p{L}'’ -]{1,40},\s*(?:quận|phường|district|ward)(?-u:\b)",
].into_iter().map(|source| Regex::new(source).expect("valid sensitive pattern")).collect());

fn normalize(query: &str) -> String {
    let mut normalized: String = query.nfkc().collect();
    for _ in 0..5 {
        normalized = PERCENT.replace_all(&normalized, |found: &Captures| {
            let bytes: Vec<u8> = found[0].split('%').skip(1).filter_map(|hex| u8::from_str_radix(hex, 16).ok()).collect();
            String::from_utf8_lossy(&bytes).nfkc().collect::<String>()
        }).into_owned();
    }
    normalized = ENTITY.replace_all(&normalized, |found: &Captures| {
        let point = match (found.get(1), found.get(2)) {
            (Some(hex), _) => u32::from_str_radix(hex.as_str(), 16),
            (_, Some(decimal)) => decimal.as_str().parse(),
            _ => return found[0].to_owned(),
        };
        match point {
            Ok(point) if point <= 0x10_ffff => char::from_u32(point).unwrap_or('\u{fffd}').nfkc().collect(),
            _ => found[0].to_owned(),
        }
    }).into_owned();
    DOT.replace_all(&AT.replace_all(&normalized, "@"), ".").into_owned()
}

fn sensitive_pattern(query: &str) -> bool {
    SENSITIVE.iter().any(|pattern| pattern.is_match(query)) || EMAIL.captures_iter(query).any(|found| {
        let domain = found[1].to_lowercase();
        domain != "example.test" && !domain.ends_with(".example.test")
    })
}

pub fn sensitive(query: &str, depth: u32) -> bool {
    let normalized = normalize(query);
    let visible = HIDDEN.replace_all(&normalized, "").into_owned();
    let variants = [query, normalized.as_str(), visible.as_str()];
    variants.iter().any(|variant| {
        if ((*variant != query || *variant == normalized) && PERCENT.is_match(variant)) || sensitive_pattern(variant) { return true; }
        TOKEN.find_iter(variant).any(|token| {
            let token = token.as_str();
            if token.trim_end_matches('=').len() % 4 == 1 || (token.contains('=') && token.len() % 4 != 0) { return false; }
            atob(&token.replace('-', "+").replace('_', "/")).and_then(|bytes| String::from_utf8(bytes).ok())
                .is_some_and(|decoded| depth >= 4 || sensitive(&decoded, depth + 1))
        })
    })
}

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    General,
    Market,
    Technical,
    Official,
}

fn failed(reason: &str) -> Value {
    json!({"status": "failed", "reason": reason})
}

fn optional(value: &Value) -> Value {
    value.as_str().filter(|text| !text.is_empty()).map_or(Value::Null, |text| json!(clip(text, 40)))
}

pub async fn search(config: &Config, queries: &[String], signal: Signal, mode: Mode, domains: &[String]) -> Value {
    let limit = if queries.len() > 1 { (queries.len() * 4).min(20) } else { config.max_results };
    if queries.is_empty() || queries.len() > 5 || queries.iter().any(|query| sensitive(query, 0)) { return failed("sensitive_query"); }
    let mut body = json!({"query": if queries.len() == 1 { json!(queries[0]) } else { json!(queries) }, "max_results": limit});
    match mode {
        Mode::General => body["max_tokens_per_page"] = json!(512),
        Mode::Market | Mode::Technical => {
            body["max_tokens_per_page"] = json!(if mode == Mode::Market { 1024 } else { 768 });
            body["country"] = json!("VN");
            body["search_language_filter"] = json!(["vi"]);
        }
        Mode::Official => {
            body["max_tokens_per_page"] = json!(768);
            body["search_language_filter"] = json!(["en"]);
        }
    }
    if !domains.is_empty() { body["search_domain_filter"] = json!(domains); }
    let clock = signal.within(config.timeout_ms);
    let Ok(response) = fetch(Request {
        url: ENDPOINT.to_owned(), method: "POST", strict: true, body: Body::Text(body.to_string()),
        headers: vec![("content-type", "application/json".to_owned()), ("authorization", format!("Bearer {}", config.api_key))],
    }, clock).await else { return failed("network") };
    if !response.ok() {
        return failed(match response.status { 401 | 403 => "auth", 429 => "rate_limit", _ => "server" });
    }
    let Ok(payload) = response.json(clock).await else { return failed("invalid_response") };
    let Some(rows) = payload["results"].as_array() else { return failed("invalid_response") };
    let results: Vec<Value> = rows.iter().take(limit).filter_map(|row| result(row, mode != Mode::General)).collect();
    let mut outcome = json!({"status": "ok"});
    if let Some(id) = payload["id"].as_str().filter(|id| REQUEST_ID.is_match(id)) { outcome["requestId"] = json!(id); }
    outcome["results"] = json!(results);
    outcome
}

fn result(row: &Value, long: bool) -> Option<Value> {
    let url = clip(text_or(&row["url"], ""), 500);
    if !url.starts_with("https://") && !url.starts_with("http://") { return None; }
    let raw = clip(text_or(&row["snippet"], ""), if long { LONG_SNIPPET_LIMIT + 1 } else { SNIPPET_LIMIT });
    let mut snippet = raw.to_owned();
    let mut truncated = false;
    if long {
        snippet.retain(|letter| !matches!(letter, '\0'..='\x08' | '\x0b' | '\x0c' | '\x0e'..='\x1f'));
        truncated = snippet.len() > LONG_SNIPPET_LIMIT || units(raw) > LONG_SNIPPET_LIMIT;
        if truncated {
            let edge = (0..=LONG_SNIPPET_LIMIT).rev().find(|at| snippet.is_char_boundary(*at)).unwrap_or(0);
            snippet.truncate(edge);
            snippet.truncate(snippet.rfind('\n').unwrap_or(0));
        }
    }
    let mut item = json!({"title": clip(text_or(&row["title"], ""), 200), "url": url, "snippet": snippet, "date": optional(&row["date"]), "lastUpdated": optional(&row["last_updated"])});
    if truncated { item["snippetTruncated"] = json!(true); }
    Some(item)
}

fn signed_bytes(value: &Value) -> Option<Vec<i8>> {
    let encoded = value.as_str().filter(|text| text.len() <= EMBEDDING_SIZE * 2)?;
    let vector: Vec<i8> = atob(encoded)?.into_iter().map(|byte| byte as i8).collect();
    (vector.len() == EMBEDDING_SIZE && vector.iter().any(|value| *value != 0)).then_some(vector)
}

async fn embeddings(api_key: &str, mut body: Value, signal: Signal) -> Option<Vec<Value>> {
    body["encoding_format"] = json!("base64_int8");
    body["dimensions"] = json!(EMBEDDING_SIZE);
    let response = fetch(Request {
        url: EMBEDDING_ENDPOINT.to_owned(), method: "POST", strict: true, body: Body::Text(body.to_string()),
        headers: vec![("content-type", "application/json".to_owned()), ("authorization", format!("Bearer {api_key}"))],
    }, signal).await.ok()?;
    if !response.ok() { return None; }
    let payload = response.json(signal).await.ok()?;
    if payload["model"] != body["model"] { return None; }
    payload["data"].as_array().cloned()
}

pub async fn embed_query(api_key: &str, model: &str, query: &str, signal: Signal, timeout_ms: f64) -> Option<Vec<i8>> {
    if !EMBEDDING_MODELS.contains(&model) || sensitive(query, 0) { return None; }
    let rows = embeddings(api_key, json!({"model": model, "input_type": "query", "input": query}), signal.within(timeout_ms)).await?;
    if rows.len() == 1 { signed_bytes(&rows[0]["embedding"]) } else { None }
}

pub async fn embed_documents(api_key: &str, model: &str, documents: &Value) -> Option<Vec<Vec<Vec<i8>>>> {
    let expected = documents.as_array()?;
    let rows = embeddings(api_key, json!({"model": model, "input_type": "document", "input": documents}), Signal::after(60_000.0)).await?;
    if rows.len() != expected.len() { return None; }
    rows.iter().zip(expected).map(|(row, document)| {
        let parts: Option<Vec<Vec<i8>>> = row["data"].as_array()?.iter().map(|part| signed_bytes(&part["embedding"])).collect();
        parts.filter(|parts| Some(parts.len()) == document.as_array().map(Vec::len))
    }).collect()
}
