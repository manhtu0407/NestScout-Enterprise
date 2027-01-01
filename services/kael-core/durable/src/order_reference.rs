use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

pub(crate) const INSTRUCTION: &str = "Mã đơn is the one public reference of an order. It is issued the moment a request is sent and the job that follows keeps it, so a request without a Worker already has it. Read customer_requests or worker_jobs in this turn before stating a reference. Copy the exact order_reference of the matching request or job only. Do not use history, user text, request IDs, quote IDs, or invitation IDs as evidence, and never give an order any other code.";

static CANONICAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\ANS(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}\z").expect("order reference format")
});
const OTHER: &str = r"\p{Pd}−_.,/·";
const INVISIBLE: &str = r"\p{Cf}\u{34F}\u{FE00}-\u{FE0F}";
const EXTRA: &str = r"*+()\[\]{}<>~=;&!?\\";
const SHAPE_TEMPLATE: &str = r"[N\u{FF2E}\u{39D}][S\u{FF33}\u{405}](?:[\s@OTHER@@EXTRA@:|#]{0,3}@UNIT@{4}){2}[\s@OTHER@@EXTRA@:|#]{0,3}@UNIT@{4,}";
const UNIT: &str = r"(?:[A-Z0-9\u{FF21}-\u{FF3A}\u{FF10}-\u{FF19}][@INVISIBLE@]*)";
const PARTIAL_TEMPLATE: &str = r"|\bNS\s{0,3}[\p{Pd}−_]\s{0,3}[A-Z0-9]+(?:\s{0,3}[@OTHER@]\s{0,3}[A-Z0-9]+){0,2}|\b(?P<bare>[A-Z0-9]{4}(?:[\s@OTHER@]{1,3}[A-Z0-9]{4}){2})\b";
fn expand(template: &str) -> String {
    template.replace("@UNIT@", UNIT).replace("@OTHER@", &format!("{OTHER}{INVISIBLE}")).replace("@INVISIBLE@", INVISIBLE).replace("@EXTRA@", EXTRA)
}
static CANDIDATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!("(?i){}{}", expand(SHAPE_TEMPLATE), expand(PARTIAL_TEMPLATE))).expect("order reference candidate")
});
static FULL: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r"(?i)\A{}\z", expand(SHAPE_TEMPLATE))).expect("full order reference"));
static DASHED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\A(?:\p{Pd}|[−_])").expect("dash after prefix"));
static URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b(?:[a-z][a-z0-9+.\-]*://|www\.)[^\s<>()\[\]"'`]+"#).expect("url span")
});
const ALPHABET: &str = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

#[cfg(target_arch = "wasm32")]
pub(crate) fn status_reference(message: &str) -> Option<&str> {
    let code = message.trim().strip_prefix("Kael ơi, kiểm tra giúp mình đơn ")?.strip_suffix(". Bước tiếp theo là gì?")?;
    CANONICAL.is_match(code).then_some(code)
}

pub(crate) fn verified<'a>(mode: &str, projections: impl IntoIterator<Item = &'a Value>) -> Vec<&'a str> {
    let (field, id) = match mode {
        "client" => ("requests", "request_id"),
        "worker" => ("jobs", "job_id"),
        _ => return Vec::new(),
    };
    projections.into_iter().flat_map(|projection| projection[field].as_array().into_iter().flatten())
        .filter_map(|row| {
            let reference = row["order_reference"].as_str()?;
            (row[id].is_string() && CANONICAL.is_match(reference)).then_some(reference)
        }).collect()
}

pub(crate) fn lookup(tool: &str, args: &Value, resource: &str) -> Option<String> {
    let (table, id) = match tool {
        "service_request_submit" | "service_request_cancel" => ("service_requests?select=order_reference", resource),
        "service_aftercare_open" => ("service_jobs?select=order_reference", args["job_id"].as_str()?),
        "service_dispute_open" => ("service_submissions?select=order:service_jobs(order_reference)", args["submission_id"].as_str()?),
        _ => return None,
    };
    (!id.is_empty()).then(|| format!("{table}&id=eq.{id}"))
}

pub(crate) fn noted(rows: &Value) -> String {
    let row = &rows[0];
    row["order_reference"].as_str().or_else(|| row["order"]["order_reference"].as_str()).filter(|reference| CANONICAL.is_match(reference))
        .map_or_else(String::new, |reference| format!(" (mã đơn {reference})"))
}

fn exempt(text: &str, start: usize, end: usize, bare: bool) -> bool {
    if !bare {
        return !FULL.is_match(&text[start..end]) && URL.find_iter(text).any(|url| url.start() <= start && start < url.end());
    }
    let groups: Vec<&str> = text[start..end].split(|value: char| !value.is_ascii_alphanumeric())
        .filter(|group| !group.is_empty()).collect();
    let coded = groups.iter().all(|group| group.chars().all(|value| ALPHABET.contains(value.to_ascii_uppercase())))
        && groups.iter().any(|group| group.chars().any(|value| value.is_ascii_digit()))
        && groups.iter().any(|group| group.chars().filter(char::is_ascii_alphabetic).count() > 1);
    let attached = |joint: Option<char>, neighbour: Option<char>| {
        matches!(joint, Some('-' | '_')) && neighbour.is_some_and(char::is_alphanumeric)
    };
    let mut before = text[..start].chars().rev();
    let mut after = text[end..].chars();
    !coded || attached(before.next(), before.next()) || attached(after.next(), after.next())
}

fn ordinary_word_tail(tail: &str) -> bool {
    let groups: Vec<&str> = tail.split(|value: char| !value.is_ascii_alphanumeric()).filter(|group| !group.is_empty()).collect();
    let digits = groups.iter().all(|group| group.chars().all(|value| value.is_ascii_digit()));
    let years = digits && groups.iter().all(|group| group.len() == 4 && group.parse::<u16>().is_ok_and(|year| (1900..=2100).contains(&year)));
    let coded = groups.iter().all(|group| group.chars().all(|value| ALPHABET.contains(value.to_ascii_uppercase())))
        && groups.iter().any(|group| group.chars().any(|value| value.is_ascii_digit()))
        && groups.iter().any(|group| group.chars().filter(char::is_ascii_alphabetic).count() > 1);
    !coded && (years || !digits)
}

pub(crate) fn redact(text: &str, allowed: &[&str]) -> String {
    CANDIDATE.replace_all(text, |found: &regex::Captures<'_>| {
        let (start, end) = found.get(0).map_or((0, 0), |whole| (whole.start(), whole.end()));
        let reference = &text[start..end];
        let rest = reference.char_indices().nth(2).map_or("", |(index, _)| &reference[index..]);
        let inside_word = found.name("bare").is_none() && !reference.starts_with("NS") && !DASHED.is_match(rest) && ordinary_word_tail(rest)
            && (text[..start].chars().next_back().is_some_and(|value| value.is_ascii_alphanumeric())
                || URL.find_iter(text).any(|url| url.start() <= start && start < url.end()));
        if allowed.contains(&reference) || inside_word || exempt(text, start, end, found.name("bare").is_some()) {
            reference.to_owned()
        } else {
            "…".to_owned()
        }
    }).into_owned()
}

const STREAM_HOLD_CHARS: usize = 48;

#[derive(Default)]
pub(crate) struct Stream {
    pending: String,
}

impl Stream {
    pub(crate) fn push(&mut self, delta: &str, allowed: &[&str]) -> String {
        self.pending.push_str(delta);
        let total = self.pending.chars().count();
        let mut cut = self.pending.char_indices().nth(total.saturating_sub(STREAM_HOLD_CHARS)).map_or(0, |(index, _)| index);
        loop {
            let settled = cut;
            while let Some(previous) = self.pending[..cut].chars().next_back().filter(|value| value.is_alphanumeric() || matches!(value, '-' | '_')) {
                cut -= previous.len_utf8();
            }
            for found in CANDIDATE.find_iter(&self.pending) {
                let guard = self.pending[found.end()..].char_indices().nth(2).map_or(self.pending.len(), |(index, _)| found.end() + index);
                if found.start() < cut && cut <= guard {
                    cut = found.start();
                }
            }
            for url in URL.find_iter(&self.pending) {
                if url.start() < cut && cut <= url.end() {
                    cut = url.start();
                }
            }
            if cut == settled {
                break;
            }
        }
        let ready: String = self.pending.drain(..cut).collect();
        redact(&ready, allowed)
    }

    pub(crate) fn finish(&mut self, allowed: &[&str]) -> String {
        redact(&std::mem::take(&mut self.pending), allowed)
    }
}

pub(crate) fn current<'a>(observed: Vec<&'a str>, rows: &Value) -> Vec<&'a str> {
    observed.into_iter().filter(|reference| rows.as_array().into_iter().flatten()
        .any(|row| row["order_reference"].as_str() == Some(*reference))).collect()
}

pub(crate) fn stored(raw: &str, verified: Option<&str>) -> String {
    verified.map_or_else(|| redact(raw, &[]), str::to_owned)
}

pub(crate) fn redact_payload(value: &mut Value, allowed: &[&str]) {
    match value {
        Value::String(text) => *text = redact(text, allowed),
        Value::Array(items) => items.iter_mut().for_each(|item| redact_payload(item, allowed)),
        Value::Object(fields) => fields.values_mut().for_each(|field| redact_payload(field, allowed)),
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
        let rows = json!({"requests":[{"request_id":"one","order_reference":first,"job":null},
            {"order_reference":stale},{"request_id":"three","job":{"job_id":"three","order_reference":stale}},{"request_id":"two","order_reference":second,"job":{"job_id":"two"}}],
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
        assert_eq!(redact("Mã đơn [NS-5555-6666-7777](https://nestscout.vn/don), NS-5555-6666-7777,https://x.vn", &evidence),
            "Mã đơn […](https://nestscout.vn/don), …,https://x.vn");
        assert_eq!(redact("NS-5555\u{200b}-6666-\u{200d}7777 NS\u{2060}-5555-6666-7777", &evidence), "… …");
        assert_eq!(redact(&format!("_NS-5555-6666-7777_ 1NS-5555-6666-7777 đơnNS-5555-6666-7777 _{first}_"), &evidence), format!("_…_ 1… đơn… _{first}_"));
        assert_eq!(redact("NS\u{ad}5555\u{ad}6666\u{ad}7777 NS\u{2062}5555\u{2062}6666\u{2062}7777 NS\u{fe0f}5555\u{34f}6666\u{180e}7777", &evidence), "… … …");
        assert_eq!(redact("https://nestscout.vn/don/7K4M-9Q2D-3C5G và https://nestscout.vn/don/ns-1234/gia", &[]), "https://nestscout.vn/don/… và https://nestscout.vn/don/ns-1234/gia");
        assert_eq!(redact("**NS**-5555-6666-7777 NS (5555-6666-7777) NS+5555+6666+7777 NS5555\u{200b}66\u{200b}66\u{200b}7777 \u{ff2e}\u{ff33}\u{ff0d}\u{ff15}\u{ff15}\u{ff15}\u{ff15}\u{ff0d}6666-7777 N\u{405}-5555-6666-7777 đơnns-5555-6666-7777", &evidence),
            "**… …) … … … … đơn…");
        let ordinary = "Seasons 2023 2024 2025, unconstitutionally, https://x.vn/plans/2024-2025-2026, https://x.vn/a?q=ns8f3k2j1h4g5d6s9a";
        assert_eq!(redact(ordinary, &[]), ordinary);
        let glued = "Conditions: 7K4M-9Q2D-3C5F | Options 7K4M 9Q2D 3C5F | plans 7K4M-9Q2D-3C5G xong | đơnns 5555 6666 7777 | đơnns:5555:6666:7777 | đơnns.7k4m.9q2d.3c5g | xemNs 5555 6666 7777 | abcns\u{200b}5555 6666 7777 | https://x.vn/?ref=ns5555-6666-7777 | https://x.vn/don/ns.5555.6666.7777";
        let hidden = redact(glued, &[]);
        for leaked in ["7K4M", "9Q2D", "3C5F", "3C5G", "5555", "6666", "7777", "7k4m"] {
            assert!(!hidden.contains(leaked), "{leaked} in {hidden}");
        }
        assert_eq!(redact("NS:5555:6666:7777 NS−5555−6666−7777 NS-5555 là", &evidence), "… … … là");
        assert_eq!(redact(&format!("https://nestscout.vn/don/NS-5555-6666-7777?ref=NS-5555-6666-7777 và https://nestscout.vn/don/{first}"), &evidence),
            format!("https://nestscout.vn/don/…?ref=… và https://nestscout.vn/don/{first}"));
        assert_eq!(redact(&format!("Mã đơn {first} đã xác nhận"), &evidence), format!("Mã đơn {first} đã xác nhận"));
        let unrelated = "Máy lạnh Daikin NSX 2021, NSX: Daikin, NS: 1990, ns1.example.com, NS nhanh chóng, NS là, NSFW, \
            a1b2c3d4-7K4M-9Q2D-3C5F-0123456789ab, https://x.vn/ns-1234/gia, 1234-5678-9012, long-term-care, \
            Giá khoảng 150k, 200k, 250k hoặc 300k 350k 400k, lúc 8h00, 9h30, 2h00 hay 2h45 3h45 4h45";
        assert_eq!(redact(unrelated, &[]), unrelated);
        assert_eq!(redact("Mã\u{a0}NS-5555-6666-7777\u{a0}xong", &[]), "Mã\u{a0}…\u{a0}xong");
        let mut stream = Stream::default();
        let pieces = ["Mã đơn của bạn là N", "S-5555-66", "66-7777 và ", first, " cùng NS-77", "77-8888", "-9999 xong ", &"đ".repeat(60), " NS-"];
        let mut shown = String::new();
        for piece in pieces {
            let visible = stream.push(piece, &[first]);
            assert!(!visible.contains("5555") && !visible.contains("7777") && !visible.contains("8888"), "{visible}");
            shown.push_str(&visible);
        }
        shown.push_str(&stream.finish(&[first]));
        assert_eq!(shown, format!("Mã đơn của bạn là … và {first} cùng … xong {} NS-", "đ".repeat(60)));
        let filler = "lorem ipsum dolor sit amet consectetur ".repeat(3);
        for sample in ["Reference 7K4M-9Q2D-3C5F xong", "SKU-ABCD-2345-EFGH xong", "mã 7K4M 9Q2D 3C5F hoặc NS-5555-6666-7777.", "NS   -5555  -6666 -7777 xong", "link https://x.vn/a/b?q=ns8f3k2j1h4g5d6s9a&r=NS-5555-6666-7777 và https://x.vn/plans/2024-2025-2026 xong"] {
            let text = format!("{filler}{sample} {filler}");
            let characters: Vec<char> = text.chars().collect();
            for size in 1..9 {
                let mut stream = Stream::default();
                let mut streamed = String::new();
                for part in characters.chunks(size) {
                    streamed.push_str(&stream.push(&part.iter().collect::<String>(), &[]));
                }
                streamed.push_str(&stream.finish(&[]));
                assert_eq!(streamed, redact(&text, &[]), "{sample} in chunks of {size}");
            }
        }
        assert_eq!(current(evidence, &json!([{"order_reference":second}])), [second]);
        assert!(verified("worker", [&json!({"jobs":[]})]).is_empty());
    }

    #[test]
    fn a_sent_order_is_named_by_its_reference_and_never_by_an_id() {
        let id = "95100000-0000-4000-8000-000000000001";
        let args = json!({"job_id": id, "submission_id": id});
        assert_eq!(lookup("service_request_submit", &args, id), Some(format!("service_requests?select=order_reference&id=eq.{id}")));
        assert_eq!(lookup("service_aftercare_open", &args, "case"), Some(format!("service_jobs?select=order_reference&id=eq.{id}")));
        assert_eq!(lookup("service_dispute_open", &args, "case"), Some(format!("service_submissions?select=order:service_jobs(order_reference)&id=eq.{id}")));
        assert_eq!(lookup("service_quote_decision", &args, id), None);
        assert_eq!(lookup("service_request_submit", &args, ""), None);
        assert_eq!(lookup("service_request_cancel", &args, id), lookup("service_request_submit", &args, id));
        assert_eq!(noted(&json!([{"order_reference":"NS-7K4M-9Q2D-3C5F"}])), " (mã đơn NS-7K4M-9Q2D-3C5F)");
        assert_eq!(noted(&json!([{"order":{"order_reference":"NS-7K4M-9Q2D-3C5F"}}])), " (mã đơn NS-7K4M-9Q2D-3C5F)");
        assert_eq!(noted(&json!([{"order_reference":id}])), "");
        assert_eq!(noted(&Value::Null), "");
    }

    #[test]
    fn the_stored_reply_keeps_only_what_a_completed_run_showed() {
        let real = "NS-7K4M-9Q2D-3C5F";
        let invented = "NS-5555-6666-7777";
        let raw = format!("Mã đơn {real} hoặc {invented}.");
        let shown = format!("Mã đơn {real} hoặc ….");
        assert_eq!(stored(&raw, Some(&shown)), shown);
        assert_eq!(stored(&raw, None), "Mã đơn … hoặc ….");
    }

    #[test]
    fn a_failed_reverification_read_leaves_no_reference_allowed() {
        let real = "NS-7K4M-9Q2D-3C5F";
        let invented = "NS-5555-6666-7777";
        let reply = format!("Mã đơn của bạn là {real}, hoặc dùng tạm {invented}.");
        let rows = json!({"requests":[{"request_id":"one","order_reference":real}]});
        let observed = verified("client", [&rows]);
        assert_eq!(observed, [real]);
        for failed_read in [Value::Null, json!({"code":"PGRST301","message":"JWT expired"}), json!([]), json!([{"order_reference":invented}])] {
            let allowed = current(observed.clone(), &failed_read);
            assert!(allowed.is_empty(), "{failed_read}");
            let persisted = redact(&reply, &allowed);
            assert_eq!(persisted, "Mã đơn của bạn là …, hoặc dùng tạm ….");
        }
        let healthy = current(observed.clone(), &json!([{"order_reference":real}]));
        assert_eq!(redact(&reply, &healthy), format!("Mã đơn của bạn là {real}, hoặc dùng tạm …."));
    }
}
