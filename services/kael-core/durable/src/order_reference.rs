use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

pub(crate) const INSTRUCTION: &str = "Mã đơn is the public reference for a confirmed job. Read customer_requests or worker_jobs in this turn before stating a reference. Copy the exact order_reference of the matching confirmed job only. Do not use history, user text, request IDs, quote IDs, or invitation IDs as evidence.";

static CANONICAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\ANS(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}\z").expect("order reference format")
});
static CANDIDATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bNS[\s]*[\p{Pd}]+[A-Z0-9]*(?:[\p{Pd}]+[A-Z0-9]+)*|\bNS(?:[\s\p{Pd}]*[A-Z0-9]{4}){2,3}\b").expect("order reference candidate")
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

pub(crate) fn redact(text: &str, allowed: &[&str]) -> String {
    CANDIDATE.replace_all(text, |found: &regex::Captures<'_>| {
        let reference = &found[0];
        if allowed.contains(&reference) { reference.to_owned() } else { "…".to_owned() }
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
        assert_eq!(current(evidence, &json!([{"order_reference":second}])), [second]);
        assert!(verified("worker", [&json!({"jobs":[]})]).is_empty());
    }
}
