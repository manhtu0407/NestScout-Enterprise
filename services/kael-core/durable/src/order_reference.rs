use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

pub(crate) const INSTRUCTION: &str = "Mã đơn is the public reference for a confirmed job. Read customer_requests or worker_jobs in this turn before stating a reference. Copy the exact order_reference of the matching confirmed job only. Do not use history, user text, request IDs, quote IDs, or invitation IDs as evidence.";

static CANONICAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\ANS(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}\z").expect("order reference format")
});
static CANDIDATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\bNS(?:[\s\p{Pd}_.,/·]{0,3}[A-Z0-9]{4}){2}[\s\p{Pd}_.,/·]{0,3}[A-Z0-9]{4,}",
        r"|\bNS\s*[\p{Pd}_]\s*[A-Z0-9]+(?:\s*[\p{Pd}_.,/·\s]\s*[A-Z0-9]+){0,2}",
        r"|\b(?P<bare>[A-Z0-9]{4}(?:[\s\p{Pd}_.,/·]{1,3}[A-Z0-9]{4}){2})\b",
    )).expect("order reference candidate")
});

pub(crate) fn verified<'a>(mode: &str, projections: impl IntoIterator<Item = &'a Value>) -> Vec<&'a str> {
    let (field, nested) = match mode {
        "client" => ("requests", true),
        "worker" => ("jobs", false),
        _ => return Vec::new(),
    };
    projections.into_iter().flat_map(|projection| projection[field].as_array().into_iter().flatten())
        .filter_map(|row| {
            let job = if nested { &row["job"] } else { row };
            let reference = job["order_reference"].as_str()?;
            (job["job_id"].is_string() && CANONICAL.is_match(reference)).then_some(reference)
        }).collect()
}

fn exempt(text: &str, start: usize, end: usize, bare: bool) -> bool {
    let token_start = text[..start].char_indices().rev().find(|(_, value)| value.is_whitespace())
        .map_or(0, |(index, value)| index + value.len_utf8());
    let token_end = text[end..].find(char::is_whitespace).map_or(text.len(), |index| end + index);
    let token = text[token_start..token_end].to_ascii_lowercase();
    if token.contains("://") || token.trim_start_matches(|value: char| !value.is_alphanumeric()).starts_with("www.") {
        return true;
    }
    if !bare {
        return false;
    }
    let candidate = &text[start..end];
    let mixed = candidate.chars().any(|value| value.is_ascii_digit()) && candidate.chars().any(|value| value.is_ascii_alphabetic());
    let attached = |joint: Option<char>, neighbour: Option<char>| {
        matches!(joint, Some('-' | '_')) && neighbour.is_some_and(char::is_alphanumeric)
    };
    let mut before = text[..start].chars().rev();
    let mut after = text[end..].chars();
    !mixed || attached(before.next(), before.next()) || attached(after.next(), after.next())
}

pub(crate) fn redact(text: &str, allowed: &[&str]) -> String {
    CANDIDATE.replace_all(text, |found: &regex::Captures<'_>| {
        let (start, end) = found.get(0).map_or((0, 0), |whole| (whole.start(), whole.end()));
        let reference = &text[start..end];
        if allowed.contains(&reference) || exempt(text, start, end, found.name("bare").is_some()) {
            reference.to_owned()
        } else {
            "…".to_owned()
        }
    }).into_owned()
}

pub(crate) fn current<'a>(observed: Vec<&'a str>, rows: &Value) -> Vec<&'a str> {
    observed.into_iter().filter(|reference| rows.as_array().into_iter().flatten()
        .any(|row| row["order_reference"].as_str() == Some(*reference))).collect()
}

pub(crate) fn redact_payload(value: &mut Value) {
    match value {
        Value::String(text) => *text = redact(text, &[]),
        Value::Array(items) => items.iter_mut().for_each(redact_payload),
        Value::Object(fields) => fields.values_mut().for_each(redact_payload),
        _ => (),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn preserves_exact_references_for_two_current_bookings_and_rejects_other_sources() {
        let first = "NS-7K4M-9Q2D-3C5F";
        let second = "NS-3456-789A-BCDE";
        let stale = "NS-2222-3333-4444";
        let fabricated = "NS-5555-6666-7777";
        let rows = json!({"requests":[{"job":{"job_id":"one","order_reference":first}},
            {"job":null,"order_reference":stale},{"job":{"job_id":"two","order_reference":second}}],
            "jobs":[{"job_id":"other-role","order_reference":stale}]});
        let evidence = verified("client", [&rows]);
        assert_eq!(evidence, [first, second]);
        let chunks = [first, "; ", "NS-5555-", "6666-7777", "; ", second, "; ", stale, "; NS-7K4M-9"];
        assert_eq!(redact(&chunks.concat(), &evidence), format!("{first}; …; {second}; …; …"));
        assert_eq!(redact(fabricated, &[]), "…");
        assert_eq!(redact(&first.to_ascii_lowercase(), &evidence), "…");
        assert_eq!(redact(&format!("{first}X"), &evidence), "…");
        assert_eq!(redact("Mã đơn NS - 5555 - 6666 - 7777.", &evidence), "Mã đơn ….");
        assert_eq!(redact("Mã đơn NS-5555 6666 7777, NS- 5555-6666-7777", &evidence), "Mã đơn …, …");
        assert_eq!(redact("NS_5555_6666_7777 NS.5555.6666.7777 ns 5555 6666 7777", &evidence), "… … …");
        assert_eq!(redact("NS ABCD EFGH JKLM; NSABCDEFGHJKLM; NS 7K4M,9Q2D,3C5F", &evidence), "…; …; …");
        assert_eq!(redact("Mã đơn—NS-5555-6666-7777, ref=NS-5555-6666-7777, NS-7K4M-9Q2D.", &evidence), "Mã đơn—…, ref=…, ….");
        assert_eq!(redact("Mã đơn 7K4M 9Q2D 3C5F hoặc 7K4M/9Q2D/3C5F.", &evidence), "Mã đơn … hoặc ….");
        assert_eq!(redact(&format!("Mã đơn {first} đã xác nhận"), &evidence), format!("Mã đơn {first} đã xác nhận"));
        let unrelated = "Máy lạnh Daikin NSX 2021, NSX: Daikin, NS: 1990, ns1.example.com, NS nhanh chóng, NS là, NSFW, \
            a1b2c3d4-7K4M-9Q2D-3C5F-0123456789ab, https://x.vn/ns-1234/gia, 1234-5678-9012, long-term-care";
        assert_eq!(redact(unrelated, &[]), unrelated);
        assert_eq!(redact("Mã\u{a0}NS-5555-6666-7777\u{a0}xong", &[]), "Mã\u{a0}…\u{a0}xong");
        assert_eq!(current(evidence, &json!([{"order_reference":second}])), [second]);
        assert!(verified("worker", [&json!({"jobs":[]})]).is_empty());
    }
}
