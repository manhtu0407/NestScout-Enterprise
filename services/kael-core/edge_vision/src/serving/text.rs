use std::sync::LazyLock;

use base64::Engine;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use regex::Regex;
use serde_json::{Map, Number, Value};
use sha2::{Digest, Sha256};

pub use crate::util::{canonical_json, fingerprint, valid_uuid};

pub fn parse(raw: &str) -> Option<Value> {
    serde_json::from_str(raw).ok()
        .or_else(|| if raw.contains("\\u") { serde_json::from_str(&mend_surrogates(raw)).ok() } else { None })
        .map(whole_numbers)
}

fn whole_numbers(value: Value) -> Value {
    match value {
        Value::Number(number) => Value::Number(match number.as_f64() {
            Some(float) if number.is_f64() && float.fract() == 0.0 && float.abs() <= 9_007_199_254_740_991.0 => Number::from(float as i64),
            _ => number,
        }),
        Value::Array(items) => Value::Array(items.into_iter().map(whole_numbers).collect()),
        Value::Object(fields) => Value::Object(fields.into_iter().map(|(key, item)| (key, whole_numbers(item))).collect::<Map<_, _>>()),
        other => other,
    }
}

fn mend_surrogates(raw: &str) -> String {
    static ESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\(?:u([0-9a-fA-F]{4})(?:\\u([0-9a-fA-F]{4}))?|.)").expect("valid escape pattern"));
    let unit = |hex: &str| u16::from_str_radix(hex, 16).unwrap_or(0);
    ESCAPE.replace_all(raw, |found: &regex::Captures| {
        let Some(first) = found.get(1).map(|hex| unit(hex.as_str())) else { return found[0].to_owned() };
        let second = found.get(2).map(|hex| unit(hex.as_str()));
        let keep = |value: u16| if (0xd800..0xe000).contains(&value) { "\\ufffd".to_owned() } else { format!("\\u{value:04x}") };
        match second {
            Some(low) if (0xd800..0xdc00).contains(&first) && (0xdc00..0xe000).contains(&low) => found[0].to_owned(),
            Some(low) => keep(first) + &keep(low),
            None => keep(first),
        }
    }).into_owned()
}

pub fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

pub fn clip(text: &str, limit: usize) -> &str {
    let mut used = 0;
    for (index, letter) in text.char_indices() {
        used += letter.len_utf16();
        if used > limit { return &text[..index]; }
    }
    text
}

pub fn uuid_text(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| valid_uuid(id))
}

pub fn safe_integer(value: &Value) -> Option<i64> {
    value.as_i64().filter(|number| number.abs() <= 9_007_199_254_740_991)
}

pub fn hash(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.is_ascii() { return None; }
    (0..text.len()).step_by(2).map(|at| u8::from_str_radix(&text[at..at + 2], 16).ok()).collect()
}

pub fn hmac(key: &[u8], message: &[u8]) -> Vec<u8> {
    let mut block = [0u8; 64];
    if key.len() > 64 { block[..32].copy_from_slice(&Sha256::digest(key)); } else { block[..key.len()].copy_from_slice(key); }
    let inner = Sha256::new().chain_update(block.map(|byte| byte ^ 0x36)).chain_update(message).finalize();
    Sha256::new().chain_update(block.map(|byte| byte ^ 0x5c)).chain_update(inner).finalize().to_vec()
}

pub fn same(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len() && left.iter().zip(right).fold(0, |difference, (a, b)| difference | (a ^ b)) == 0
}

pub fn hex_digest(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn bearer(authorization: Option<&str>, extra: &str) -> Option<String> {
    let token = authorization?.strip_prefix("Bearer ")?;
    ((20..=4096).contains(&token.len()) && token.chars().all(|letter| letter.is_ascii_alphanumeric() || "._-".contains(letter) || extra.contains(letter)))
        .then(|| token.to_owned())
}

pub fn atob(text: &str) -> Option<Vec<u8>> {
    const FORGIVING: GeneralPurpose = GeneralPurpose::new(&base64::alphabet::STANDARD,
        GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent).with_decode_allow_trailing_bits(true));
    let compact: String = text.chars().filter(|letter| !letter.is_ascii_whitespace()).collect();
    FORGIVING.decode(compact).ok()
}

pub fn encode(text: &str) -> String {
    text.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) { (byte as char).to_string() } else { format!("%{byte:02X}") }).collect()
}

pub fn text_or<'a>(value: &'a Value, fallback: &'a str) -> &'a str {
    value.as_str().unwrap_or(fallback)
}

pub fn words(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "undefined".to_owned(),
        other => other.to_string(),
    }
}
