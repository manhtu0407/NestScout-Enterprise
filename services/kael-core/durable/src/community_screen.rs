use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

const STICKERS: [&str; 37] = [
    "hello", "happy", "laugh", "wink", "love", "send-heart", "shy", "wow", "surprised", "thinking", "question", "sleepy", "sad", "cry", "angry", "sorry", "nervous", "dizzy", "cool", "calm", "idea", "done", "no", "celebrate", "music", "wait", "notify", "secure", "gift", "rating", "quote", "payment", "plumbing", "electric", "cleaning", "aircon", "photo",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    Phone,
    Platform,
    Link,
    Email,
    OffPlatform,
    LongNumber,
    Repetition,
}

impl Rule {
    pub fn name(self) -> &'static str {
        match self {
            Rule::Phone => "phone",
            Rule::Platform => "platform",
            Rule::Link => "link",
            Rule::Email => "email",
            Rule::OffPlatform => "off_platform",
            Rule::LongNumber => "long_number",
            Rule::Repetition => "repetition",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Decision {
    Publish,
    Reject { reason: &'static str, labels: Vec<String> },
    Hold { reason: &'static str, labels: Vec<String> },
}

const TLDS: [&str; 18] = [
    "com", "vn", "net", "org", "io", "me", "link", "info", "xyz", "biz", "edu", "gov", "app", "page", "online", "site", "ly", "gl",
];
const PLATFORMS: [&str; 10] = ["zalo", "facebook", "fb", "messenger", "telegram", "tele", "whatsapp", "viber", "instagram", "wechat"];
const TOKEN_PHRASES: [&str; 3] = ["ib", "inbox", "stk"];
const OFFPLATFORM_PHRASES: [&str; 12] = [
    "nhan rieng",
    "lien he rieng",
    "lien lac rieng",
    "ket ban",
    "chuyen khoan truc tiep",
    "chuyen khoan rieng",
    "chuyen tien truc tiep",
    "ck truc tiep",
    "ngoai app",
    "ngoai ung dung",
    "ngoai nen tang",
    "so tai khoan",
];

fn fold(text: &str) -> String {
    let lowered: String = text.nfkc().collect::<String>().to_lowercase();
    let stripped: String = lowered
        .nfd()
        .filter(|c| !matches!(*c, '\u{0300}'..='\u{036f}' | '\u{200b}'..='\u{200d}' | '\u{feff}' | '\u{00ad}'))
        .map(|c| if c == 'đ' { 'd' } else { c })
        .collect();
    stripped.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn spelled_digit(token: &str) -> Option<char> {
    match token {
        "khong" | "linh" => Some('0'),
        "mot" => Some('1'),
        "hai" => Some('2'),
        "ba" => Some('3'),
        "bon" => Some('4'),
        "nam" | "lam" => Some('5'),
        "sau" => Some('6'),
        "bay" => Some('7'),
        "tam" => Some('8'),
        "chin" => Some('9'),
        _ => None,
    }
}

fn digit_runs(folded: &str) -> Vec<String> {
    let mut runs = Vec::new();
    let mut digits = String::new();
    let mut gap = 0usize;
    for c in folded.chars() {
        if c.is_ascii_digit() {
            digits.push(c);
            gap = 0;
        } else if matches!(c, ' ' | '.' | '-' | '(' | ')' | '+') && !digits.is_empty() {
            gap += 1;
            if gap > 2 {
                runs.push(std::mem::take(&mut digits));
                gap = 0;
            }
        } else if !digits.is_empty() {
            runs.push(std::mem::take(&mut digits));
            gap = 0;
        }
    }
    if !digits.is_empty() {
        runs.push(digits);
    }
    runs
}

fn phone_shaped(digits: &str) -> bool {
    (digits.starts_with('0') && (9..=11).contains(&digits.len())) || (digits.starts_with("84") && (10..=12).contains(&digits.len()))
}

fn spelled_phone(tokens: &[&str]) -> bool {
    let mut run = 0usize;
    for token in tokens {
        if spelled_digit(token).is_some() {
            run += 1;
            if run >= 9 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

fn has_link(word: &str) -> bool {
    if word.starts_with("http") || word.starts_with("www.") || word.contains("t.me/") {
        return true;
    }
    let host = word.split('/').next().unwrap_or_default();
    host.rsplit_once('.')
        .is_some_and(|(stem, tld)| !stem.is_empty() && TLDS.contains(&tld.trim_matches(|c: char| !c.is_ascii_alphabetic())))
}

pub(crate) fn repeated_run(folded: &str) -> bool {
    let mut previous = None;
    let mut run = 0usize;
    for c in folded.chars() {
        if Some(c) == previous && !c.is_whitespace() {
            run += 1;
            if run >= 8 {
                return true;
            }
        } else {
            previous = Some(c);
            run = 1;
        }
    }
    false
}

pub fn rule_hits(text: &str) -> Vec<Rule> {
    let folded = fold(text);
    let words: Vec<&str> = folded.split_whitespace().collect();
    let tokens: Vec<&str> = folded.split(|c: char| !c.is_alphanumeric()).filter(|token| !token.is_empty()).collect();
    let mut hits = Vec::new();

    let runs = digit_runs(&folded);
    if runs.iter().any(|run| phone_shaped(run)) || spelled_phone(&tokens) {
        hits.push(Rule::Phone);
    } else if runs.iter().any(|run| run.len() >= 9) {
        hits.push(Rule::LongNumber);
    }
    if tokens.iter().any(|token| PLATFORMS.contains(token)) {
        hits.push(Rule::Platform);
    }
    if words.iter().any(|word| has_link(word)) {
        hits.push(Rule::Link);
    }
    if words
        .iter()
        .any(|word| word.contains('@') && word.rsplit_once('@').is_some_and(|(_, host)| host.contains('.')))
    {
        hits.push(Rule::Email);
    }
    let padded = format!(" {folded} ");
    if tokens.iter().any(|token| TOKEN_PHRASES.contains(token)) || OFFPLATFORM_PHRASES.iter().any(|phrase| padded.contains(&format!(" {phrase} "))) {
        hits.push(Rule::OffPlatform);
    }
    if repeated_run(&folded) {
        hits.push(Rule::Repetition);
    }
    hits
}

pub fn pre_decision(rules: &[Rule]) -> Option<Decision> {
    let names = |selected: &[Rule]| selected.iter().map(|rule| rule.name().to_owned()).collect::<Vec<_>>();
    let hard: Vec<Rule> = rules
        .iter()
        .copied()
        .filter(|rule| matches!(rule, Rule::Phone | Rule::Platform | Rule::Link | Rule::Email | Rule::OffPlatform))
        .collect();
    if !hard.is_empty() {
        return Some(Decision::Reject {
            reason: "contact_or_offplatform",
            labels: names(&hard),
        });
    }
    if rules.contains(&Rule::Repetition) {
        return Some(Decision::Reject {
            reason: "ad_spam",
            labels: names(&[Rule::Repetition]),
        });
    }
    if rules.contains(&Rule::LongNumber) {
        return Some(Decision::Hold {
            reason: "contact_or_offplatform",
            labels: names(&[Rule::LongNumber]),
        });
    }
    None
}

pub fn rules_only_decision(media: usize) -> Decision {
    if media > 0 {
        Decision::Hold {
            reason: "media_review",
            labels: Vec::new(),
        }
    } else {
        Decision::Publish
    }
}

pub fn screened_text(body: &str) -> &str {
    let (text, token) = body.rsplit_once('\n').unwrap_or(("", body));
    let known = token
        .strip_prefix("[kael:")
        .and_then(|rest| rest.strip_suffix(']'))
        .is_some_and(|id| STICKERS.contains(&id));
    if known { text.trim() } else { body }
}

pub fn text_to_screen<'a>(kind: &str, body: &'a str) -> &'a str {
    let text = screened_text(body);
    if text.is_empty() && kind != "comment" { body } else { text }
}

pub fn rule_verdict(kind: &str, body: &str, media: usize) -> Option<Decision> {
    let text = text_to_screen(kind, body);
    if text.is_empty() && media == 0 { Some(Decision::Publish) } else { pre_decision(&rule_hits(text)) }
}

pub fn rules_only_verdict(kind: &str, body: &str, media: usize) -> (Decision, &'static str) {
    if let Some(decision) = rule_verdict(kind, body, media) {
        return (decision, "rule");
    }
    let decision = rules_only_decision(media);
    let decided_by = if matches!(decision, Decision::Hold { .. }) { "system" } else { "rule" };
    (decision, decided_by)
}

pub fn verdict_request(kind: &str, id: &str, decision: &Decision, decided_by: &str, model: Option<&str>, latency_ms: i64) -> Value {
    let (name, reason, labels) = match decision {
        Decision::Publish => ("publish", Value::Null, &[][..]),
        Decision::Reject { reason, labels } => ("reject", json!(reason), labels.as_slice()),
        Decision::Hold { reason, labels } => ("held", json!(reason), labels.as_slice()),
    };
    let decision_key = format!("moderation:{kind}:{id}:{name}:{}", reason.as_str().unwrap_or("publish"));
    json!({
        "p_kind": kind,
        "p_target": id,
        "p_verdict": name,
        "p_reason_code": reason,
        "p_labels": {"labels": labels},
        "p_model_id": model,
        "p_latency_ms": latency_ms,
        "p_cost_micros": 0,
        "p_decided_by": decided_by,
        "p_decision_key": decision_key,
    })
}
