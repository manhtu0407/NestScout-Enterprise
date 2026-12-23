use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::knowledge::valid_item;
use crate::market_evidence::normalize;

const MAX_QUERY: usize = 1000;
const MAX_ITEMS: usize = 5;
const MAX_EXAMPLES: usize = 6;
const SAME_KIND: usize = 3;
const NAME_REACH: usize = 5;
pub(crate) const ADDRESS: &str = "[địa chỉ]";

const PLACE_MARKERS: [(&str, &str); 14] = [("đường", "duong"), ("phố", "pho"), ("hẻm", "hem"), ("ngõ", "ngo"), ("ngách", "ngach"), ("kiệt", "kiet"),
    ("chung cư", "chung cu"), ("tòa", "toa"), ("toà", "toa"), ("block", "block"), ("số nhà", "so nha"), ("địa chỉ", "dia chi"), ("mặt tiền", "mat tien"), ("cư xá", "cu xa")];
const PLACE_WORDS: [&str; 9] = ["ở", "o", "tại", "tai", "gần", "gan", "trên", "tren", "đ"];
const STREETS: [&str; 34] = ["hoang sa", "truong sa", "dien bien phu", "cach mang thang tam", "cach mang thang 8", "cmt8", "hai ba trung", "xo viet nghe tinh",
    "nam ky khoi nghia", "dong khoi", "bach dang", "3 thang 2", "ba thang hai", "30 thang 4", "pasteur", "calmette", "lac long quan", "au co", "hung vuong",
    "an duong vuong", "kinh duong vuong", "tran hung dao", "vo van kiet", "vo van tan", "ton duc thang", "pham van dong", "nguyen thi minh khai", "nguyen dinh chieu",
    "hoa binh", "thong nhat", "cong hoa", "song hanh", "xa lo ha noi", "quoc lo 13"];
const SURNAMES: [&str; 34] = ["nguyễn", "trần", "lê", "phạm", "huỳnh", "hoàng", "phan", "vũ", "võ", "đặng", "bùi", "đỗ", "hồ", "ngô", "dương", "lý", "trương",
    "đinh", "tôn", "mạc", "cao", "lương", "lâm", "phùng", "trịnh", "đào", "đoàn", "chu", "châu", "tạ", "thái", "quách", "tống", "la"];
const AREAS: [&str; 96] = ["tan son nhi", "tan son nhat", "thao dien", "hau giang", "su van hanh", "tan quy", "tan huong", "tan ky tan quy", "tan dinh", "tan thoi hiep", "tan chanh hiep", "phu tho hoa",
    "phu tho", "phu lam", "phu my hung", "phu dinh", "hiep binh chanh", "hiep binh phuoc", "hiep thanh", "linh trung", "linh dong", "linh xuan", "linh chieu", "truong tho", "binh trung", "an phu", "an khanh",
    "an loc", "an nhon", "thanh loc", "thanh xuan", "thanh my loi", "trung my tay", "hoa hung", "hoa hao", "hoa thanh", "to hien thanh", "to ngoc van", "to ky", "le van sy", "le van luong", "le van khuong", "le duc tho", "le quang dinh",
    "le hong phong", "le loi", "le lai", "le trong tan", "ly thuong kiet", "ly thai to", "ly chinh thang", "ba hat", "bau cat", "ut tich", "cu lao", "dong nai", "dong den", "dong ho", "doc lap", "go dau", "go o moi", "nhat tao", "nhieu loc",
    "ngo gia tu", "ngo tat to", "no trang long", "phan xich long", "phan dang luu", "phan van tri", "quang trung", "quoc huong", "tay thanh", "tay hoa", "tran nao", "truong chinh", "tung thien vuong", "van kiep", "vinh vien", "vuon chuoi", "vuon lai",
    "xom chieu", "xom dat", "xom cui", "ben van don", "ben nghe", "bui vien", "cao thang", "ca van thinh", "ky dong", "kha van can", "do xuan hop", "man thien", "nguyen trai", "duong ba trac", "huynh tan phat", "pham hung"];
const COUNTED: [&str; 71] = ["phut", "giay", "lan", "tuan", "do", "kg", "ki", "lit", "l", "inch", "in", "btu", "hp", "ngua", "w", "kw", "watt", "v", "volt", "a", "ampe", "cm", "mm", "m", "m3", "dong", "vnd", "usd", "k", "tr", "ty", "cu",
    "hang", "loai", "kieu", "mau", "cho", "phan", "nua", "tuoi", "gach", "vien", "mieng", "thanh", "soi", "doan", "lop", "khoi", "hop", "chai", "thung", "xe", "dua", "cap", "doi", "hom", "am", "h", "g", "sang", "chieu", "toi", "trua", "ban", "le", "size", "li", "ly", "buoc", "phan tram", "tieng"];
const CUES: [&str; 26] = ["nha", "em", "minh", "toi", "tui", "anh", "chi", "so", "o", "tai", "qua", "den", "ghe", "gan", "tren", "sang", "ve", "phong", "tho", "co", "chu", "bac", "dc", "tret", "goc", "cho"];
const STREET_MARKERS: usize = 6;
const DIVISIONS: [&str; 7] = ["quận", "quan", "phường", "huyện", "tp", "q", "p"];
const HOME_WORDS: [&str; 110] = ["o", "cam", "cong", "tac", "den", "quat", "cau", "dao", "day", "dien", "chuong", "voi", "bon", "ong", "nuoc", "sen", "lavabo", "bep", "may",
    "lanh", "dieu", "giat", "sofa", "nem", "tham", "rem", "ghe", "ke", "tu", "cua", "khoa", "son", "tranh", "gia", "tivi", "tv", "wifi", "camera", "nha", "phong",
    "tang", "lau", "can", "cai", "chiec", "bo", "tam", "canh", "m2", "met", "ngang", "dan", "ngan", "trieu", "nghin", "nguoi", "ngay", "gio", "thang", "nam",
    "bi", "dang", "da", "khong", "ko", "em", "minh", "toi", "anh", "chi", "thay", "sua", "lap", "treo", "ve", "sinh", "hu", "hong", "ro", "ri", "nghet", "chay",
    "co", "con", "muon", "nho", "giup", "va", "voi", "cho", "thoat", "nay", "thi", "ma", "het", "bao",
    "mot", "hai", "ba", "bon", "sau", "bay", "chin", "muoi", "dai", "ngan", "goi", "tua", "nem", "chan"];

struct Word {
    start: usize,
    end: usize,
    plain: String,
}

fn split(text: &str) -> Vec<Word> {
    static WORD: OnceLock<Regex> = OnceLock::new();
    WORD.get_or_init(|| Regex::new(r"[\p{L}\p{M}\p{N}]+(?:[/-][\p{L}\p{N}]+)*").expect("words with house numbers")).find_iter(text)
        .map(|found| Word { start: found.start(), end: found.end(), plain: normalize(found.as_str()) }).collect()
}

fn house_number(word: &str) -> bool {
    word.starts_with(|ch: char| ch.is_ascii_digit()) && !(word.len() > 4 && word.chars().all(|ch| ch.is_ascii_digit())) && word.chars().filter(char::is_ascii_alphabetic).count() <= 2 && word != "m2" && !word.ends_with("m2")
}

fn same(raw: &str, plain: &str, (marked, unmarked): (&str, &str)) -> bool {
    let raw = raw.to_lowercase();
    raw == marked || (raw.is_ascii() && plain == unmarked)
}

fn address_spans(text: &str) -> Vec<(usize, usize)> {
    let words = split(text);
    let raw = |index: usize| &text[words[index].start..words[index].end];
    let adjoining = |index: usize| index + 1 < words.len() && !text[words[index].end..words[index + 1].start].contains(['.', ',', ';', '?', '!', '\n', ':', '(', ')']);
    let run = |from: usize, limit: usize, keep: &dyn Fn(usize) -> bool| {
        let mut end = from;
        while end < words.len() && end - from < limit && keep(end) && (end == from || adjoining(end - 1)) { end += 1; }
        end
    };
    let known = |from: usize| STREETS.iter().chain(&AREAS).filter_map(|street| {
        let parts: Vec<&str> = street.split(' ').collect();
        (from + parts.len() <= words.len() && parts.iter().enumerate().all(|(offset, part)| words[from + offset].plain == *part)).then_some(from + parts.len())
    }).max();
    let capitalised = |index: usize| raw(index).starts_with(char::is_uppercase);
    let marker_at = |index: usize| PLACE_MARKERS.iter().enumerate().find_map(|(kind, (marked, unmarked))| {
        let marks: Vec<&str> = marked.split(' ').collect();
        let plains: Vec<&str> = unmarked.split(' ').collect();
        (index + marks.len() <= words.len() && marks.iter().zip(&plains).enumerate()
            .all(|(offset, (mark, plain))| same(raw(index + offset), &words[index + offset].plain, (mark, plain)))).then_some((index + marks.len(), kind < STREET_MARKERS))
    });
    let division = |index: usize| {
        let word = raw(index).to_lowercase();
        DIVISIONS.contains(&word.as_str()) || word.strip_prefix(['q', 'p']).is_some_and(|number| !number.is_empty() && number.chars().all(|ch| ch.is_ascii_digit()))
    };
    let ordinary = |index: usize| words[index].plain.ends_with("m2") || HOME_WORDS.contains(&words[index].plain.as_str()) || division(index);
    let named = |from: usize, sure: bool| -> usize {
        if from >= words.len() { return from; }
        if let Some(end) = known(from) { return end; }
        if ordinary(from) || marker_at(from).is_some() { return from; }
        if capitalised(from) { return run(from, NAME_REACH, &|index| capitalised(index) && !house_number(&words[index].plain)); }
        let lowered = raw(from).to_lowercase();
        let surname = SURNAMES.iter().any(|name| *name == lowered || (lowered.is_ascii() && normalize(name) == lowered));
        if !surname && !sure { return from; }
        let end = run(from, if surname { 4 } else { 2 }, &|index| !ordinary(index) && !house_number(&words[index].plain));
        if sure || end > from + 1 { end } else { from }
    };
    let unmarked = |number: usize| -> usize {
        let from = number + 1;
        let counted = |index: usize| ordinary(index) || COUNTED.contains(&words[index].plain.as_str());
        if from >= words.len() || !adjoining(number) || counted(from) { return from; }
        let end = (from + 1..words.len().min(from + 5)).take_while(|index| adjoining(index - 1)).find(|index| division(*index))
            .unwrap_or_else(|| run(from, 4, &|index| !counted(index) && !house_number(&words[index].plain)));
        let cued = number == 0 || !adjoining(number - 1) || CUES.contains(&words[number - 1].plain.as_str());
        let placed = end < words.len() && division(end);
        let long = words[number].plain.chars().filter(char::is_ascii_digit).count() >= 2;
        if end > from + 1 && (placed || cued && long) || end == from + 1 && placed && cued && long { end } else { from }
    };
    let mut hidden: Vec<(usize, usize)> = Vec::new();
    let mut index = 0;
    while index < words.len() {
        let marker = marker_at(index);
        let on_street = marker.is_some_and(|(_, street)| street);
        let marker = marker.map(|(end, _)| end);
        let ordered = marker.filter(|at| on_street && at + 1 < words.len() && words[*at].plain == "so" && house_number(&words[at + 1].plain)).map(|at| at + 1);
        let start = ordered.or(marker).or_else(|| PLACE_WORDS.contains(&raw(index).to_lowercase().as_str()).then_some(index + 1)).unwrap_or(index);
        let measured = start + 1 < words.len() && marker.is_none() && COUNTED.contains(&words[start + 1].plain.as_str()) && known(start + 1).is_none();
        let numbered = if start < words.len() && house_number(&words[start].plain) && !measured && known(start).is_none() { start + 1 } else { start };
        let has_number = numbered > start;
        if start == index && !has_number { index += 1; continue; }
        let street = PLACE_MARKERS.iter().take(STREET_MARKERS).any(|marker| numbered < words.len() && same(raw(numbered), &words[numbered].plain, *marker));
        let from = if has_number && street { numbered + 1 } else { numbered };
        let located = marker.is_some() || street;
        let end = if has_number && !adjoining(start) { from } else if marker.is_some() || has_number || known(from).is_some() || (from < words.len() && capitalised(from) && start > index) {
            named(from, located)
        } else { from };
        let end = if end == from && has_number && !located { unmarked(start) } else { end };
        let slashed = has_number && words[start].plain.contains('/');
        if end > from || slashed || (located && has_number) {
            let last = end.max(numbered);
            let bare = words[last - 1].end - words[start].start < 5 && !slashed;
            hidden.push((words[if on_street || bare { index } else { start }].start, words[last - 1].end));
            index = last;
        } else { index = marker.unwrap_or(index + 1); }
    }
    hidden
}

fn hide_addresses(text: &str) -> String {
    let mut shown = String::with_capacity(text.len());
    let mut from = 0;
    for (start, end) in address_spans(text) {
        shown.push_str(&text[from..start]);
        shown.push_str(ADDRESS);
        from = end;
    }
    shown.push_str(&text[from..]);
    shown
}

fn each_text(value: &Value, visit: &mut dyn FnMut(&str)) {
    match value {
        Value::String(text) => visit(text),
        Value::Array(items) => items.iter().for_each(|item| each_text(item, visit)),
        Value::Object(fields) => fields.values().for_each(|item| each_text(item, visit)),
        _ => {}
    }
}

fn rewritten(value: &Value, change: &dyn Fn(&str) -> String) -> Value {
    match value {
        Value::String(text) => json!(change(text)),
        Value::Array(items) => items.iter().map(|item| rewritten(item, change)).collect(),
        Value::Object(fields) => Value::Object(fields.iter().map(|(name, item)| (name.clone(), rewritten(item, change))).collect()),
        other => other.clone(),
    }
}

pub(crate) fn shield(spoken: &Value, content: &Value, known: &Value) -> Value {
    static ISLAND_STREETS: OnceLock<Regex> = OnceLock::new();
    let islands = ISLAND_STREETS.get_or_init(|| Regex::new(r"(?i)\b(?:hoàng|hoang|trường|truong)\s+sa\b").expect("streets named after the islands"));
    let mut hidden: Vec<String> = known.as_array().into_iter().flatten().filter_map(|text| text.as_str().map(str::to_owned)).collect();
    let mut keep = |text: &str| if !hidden.iter().any(|known| known == text) { hidden.push(text.to_owned()); };
    each_text(spoken, &mut |text| {
        let text: String = text.nfc().collect();
        for (start, end) in address_spans(&text) { keep(&text[start..end]); }
    });
    each_text(content, &mut |text| {
        let text: String = text.nfc().collect();
        for street in islands.find_iter(&text) { keep(street.as_str()); }
    });
    let mut longest: Vec<&str> = hidden.iter().map(String::as_str).filter(|text| !text.is_empty()).collect();
    longest.sort_by_key(|text| std::cmp::Reverse(text.len()));
    let copies = longest.iter().map(|text| regex::escape(text)).collect::<Vec<_>>().join("|");
    let covered = Regex::new(&format!(r"\[địa chỉ [0-9]+\]|\b(?:{copies})\b")).ok().filter(|_| !longest.is_empty());
    let content = rewritten(content, &|text| {
        let text: String = text.nfc().collect();
        covered.as_ref().map_or(text.clone(), |covered| covered.replace_all(&text, |found: &regex::Captures<'_>| {
            hidden.iter().position(|known| known == &found[0]).map_or_else(|| found[0].to_owned(), |index| format!("[địa chỉ {}]", index + 1))
        }).into_owned())
    });
    json!({"content": content, "hidden": hidden})
}

pub(crate) fn restore(content: &Value, hidden: &Value) -> Value {
    static TOKEN: OnceLock<Regex> = OnceLock::new();
    let token = TOKEN.get_or_init(|| Regex::new(r"(?i)\[(?:địa chỉ|dia chi)(?: ?(\d{1,3}))?\]").expect("address tokens"));
    let hidden: Vec<&str> = hidden.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    rewritten(content, &|text| token.replace_all(&text.nfc().collect::<String>(), |found: &regex::Captures<'_>| {
        let original = match found.get(1).and_then(|number| number.as_str().parse::<usize>().ok()) {
            Some(number) => number.checked_sub(1).and_then(|index| hidden.get(index)).copied(),
            None => (hidden.len() == 1).then(|| hidden[0]),
        };
        original.unwrap_or(&found[0]).to_owned()
    }).into_owned())
}

pub(crate) fn masked(text: &str) -> String {
    static CONTACTS: OnceLock<Regex> = OnceLock::new();
    let text: String = text.nfc().filter(|ch| !matches!(*ch, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')).collect();
    let text = CONTACTS.get_or_init(|| Regex::new(
        r"(?i)[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|https?://\S+|(?:\+?84|\b0)(?:[ .()-]*\d){8,10}\b|\b\d(?:[ .-]?\d){8,}\b"
    ).expect("contact details")).replace_all(&text, "[liên hệ]");
    hide_addresses(&text)
}

pub(crate) fn query(text: &str) -> Option<String> {
    let text = masked(text).split_whitespace().collect::<Vec<_>>().join(" ");
    let text: String = text.chars().take(MAX_QUERY).collect();
    text.chars().any(char::is_alphanumeric).then_some(text)
}

fn part(value: &Value) -> Option<f64> { value.as_f64().filter(|value| value.is_finite()).map(|value| value.clamp(0.0, 1.0)) }

pub(crate) fn trust(kind: &str) -> f64 {
    match kind {
        "government_rule" | "product_fact" => 1.0,
        "vietnamese_article" => 0.8,
        _ => 0.2,
    }
}

fn sourced(item: &Value) -> bool { item["source_kind"].as_str().is_some_and(|kind| trust(kind) >= 0.8) }

fn ranked(result: &Value) -> Option<Vec<(f64, bool, Value)>> {
    let weight = |name: &str| part(&result["weights"][name]);
    let (meaning_weight, keyword_weight) = (weight("meaning")?, weight("keyword")?);
    let (trust_weight, freshness_weight, minimum) = (weight("trust")?, weight("freshness")?, weight("minimum")?);
    let mut found: Vec<(f64, bool, Value)> = Vec::new();
    for row in result["items"].as_array()? {
        let signals = &row["signals"];
        let named = signals["named"] == true;
        let words = part(&signals["coverage"])?.max(part(&signals["spelling"])? * 0.85).max(if named { 0.9 } else { 0.0 });
        let words = words * part(&signals["marked"]).map_or(1.0, |marked| 0.5 + 0.5 * marked);
        let (about, reach) = part(&signals["meaning"]).map_or((words, 1.0),
            |meaning| ((meaning * meaning_weight + words * keyword_weight) / (meaning_weight + keyword_weight).max(f64::EPSILON), meaning_weight + keyword_weight));
        if about < minimum { continue; }
        let years = signals["age_days"].as_f64()?.max(0.0) / 365.0;
        let kind = row["item"]["source_kind"].as_str()?;
        let score = about * reach + trust(kind) * trust_weight + (1.0 - years / 5.0).clamp(0.0, 1.0) * freshness_weight;
        let mut item = row["item"].clone();
        item["retrieval_method"] = json!("hybrid");
        item["relevance_score"] = json!((score * 10_000.0).round() / 10_000.0);
        if !valid_item(&item) { return None; }
        found.push((score, sourced(&item), item));
    }
    found.sort_by(|left, right| right.0.total_cmp(&left.0).then_with(|| left.2["source_id"].as_str().cmp(&right.2["source_id"].as_str())));
    Some(found)
}

fn examples(result: &Value) -> Vec<Value> {
    let kind = |reading: &Value| format!("{}|{}|{}", reading["service"], reading["danger"], reading["price"]);
    let mut kept: Vec<(String, Value)> = Vec::new();
    for row in result["examples"].as_array().into_iter().flatten() {
        let (Some(message), true) = (row["message"].as_str(), row["reading"].is_object()) else { continue };
        let same = kind(&row["reading"]);
        if kept.iter().filter(|(other, _)| *other == same).count() >= SAME_KIND { continue; }
        kept.push((same, json!({"message": message, "reading": row["reading"]})));
        if kept.len() == MAX_EXAMPLES { break; }
    }
    kept.into_iter().map(|(_, example)| example).collect()
}

pub(crate) fn recall(result: &Value) -> Option<Value> {
    let found = ranked(result)?;
    let enough = found.iter().take(MAX_ITEMS).any(|(_, sourced, _)| *sourced);
    let items: Vec<Value> = found.into_iter().take(MAX_ITEMS).map(|(_, _, item)| item).collect();
    let status = if items.is_empty() { "no_reliable_match" } else { "matched" };
    Some(json!({"response": {"status": status, "items": items, "method": "hybrid"}, "enough": enough, "examples": examples(result)}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, kind: &str) -> Value {
        let hash = "a".repeat(64);
        let mut item = json!({"source_id": id, "source_revision": 1, "source_kind": kind, "title": id, "excerpt": id, "locale": "vi-VN", "content_hash": hash,
            "corpus_version": "test", "citation_ref": format!("kael:{id}@1#{hash}"), "valid_as_of": "2026-11-04T00:00:00Z", "case_data": null,
            "provenance": "repository_contract", "trust_tier": "repository_verified", "source_uri": "repo:test"});
        if kind == "synthetic_case" {
            item["provenance"] = json!("synthetic_seed");
            item["trust_tier"] = json!("provisional");
            item["source_uri"] = Value::Null;
            item["case_data"] = json!({"case_id": id, "revision": 1, "price_prior": null, "questions": [], "safety_tags": ["routine_caution"], "safe_response": ""});
        }
        item
    }

    fn row(id: &str, kind: &str, meaning: Value, coverage: f64, marked: Value) -> Value {
        json!({"item": item(id, kind), "signals": {"meaning": meaning, "coverage": coverage, "spelling": 0.0, "marked": marked, "named": false, "age_days": 30}})
    }

    fn result(items: Vec<Value>) -> Value {
        json!({"items": items, "examples": [], "weights": {"meaning": 0.6, "keyword": 0.25, "trust": 0.1, "freshness": 0.05, "minimum": 0.45}})
    }

    fn order(result: &Value) -> Vec<String> {
        recall(result).expect("recall")["response"]["items"].as_array().expect("items").iter().map(|item| item["source_id"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn contact_details_and_addresses_are_hidden_before_a_message_is_embedded() {
        for (text, shown) in [
            ("Nhà em 245/12 Hoàng Sa, máy lạnh không mát", "Nhà em [địa chỉ], máy lạnh không mát"),
            ("em ở đường hoàng sa nha, ổ điện xẹt xẹt", "em ở [địa chỉ] nha, ổ điện xẹt xẹt"),
            ("nha minh so 12 duong truong sa, thay 2 o cam", "nha minh so [địa chỉ], thay 2 o cam"),
            ("Thợ qua 15 Điện Biên Phủ sửa điện giúp", "Thợ qua [địa chỉ] sửa điện giúp"),
            ("hẻm 45/3 nguyễn trãi quận 1 nghẹt bồn cầu", "[địa chỉ] quận 1 nghẹt bồn cầu"),
            ("Chung cư Sunrise City, thay vòi sen", "Chung cư [địa chỉ], thay vòi sen"),
            ("Em ở chung cư đường Điện Biên Phủ, bồn rửa chậm", "Em ở chung cư [địa chỉ], bồn rửa chậm"),
            ("doi 1 may lanh tu duong Truong Sa qua duong Hoang Sa", "doi 1 may lanh tu [địa chỉ] qua [địa chỉ]"),
            ("nhà em 56 tân sơn nhì bị nghẹt bồn cầu", "nhà em [địa chỉ] bị nghẹt bồn cầu"),
            ("15 sư vạn hạnh q10, thay ổ cắm", "[địa chỉ] q10, thay ổ cắm"),
            ("99 hậu giang thay ổ cắm", "[địa chỉ] thay ổ cắm"),
            ("qua 56 thảo điền sửa máy lạnh", "qua [địa chỉ] sửa máy lạnh"),
            ("em o 128 ky hoa, may lanh chay nuoc", "em o [địa chỉ], may lanh chay nuoc"),
            ("sửa giúp 7 lạc hồng quận 11 nha", "sửa giúp [địa chỉ] quận 11 nha"),
            ("Đường số 10 quận 7, thay vòi", "[địa chỉ] quận 7, thay vòi"),
            ("qua 90 charner q1 sửa đèn", "qua [địa chỉ] q1 sửa đèn"),
            ("số nhà 12, block b nha", "[địa chỉ], [địa chỉ] nha"),
            ("Gọi em 0909 123 456 hoặc tu.an@gmail.com nha", "Gọi em [liên hệ] hoặc [liên hệ] nha"),
        ] {
            assert_eq!(query(text).as_deref(), Some(shown), "{text}");
        }
    }

    #[test]
    fn job_details_survive_the_address_mask() {
        for text in ["Đường ống nước bị nghẹt", "duong ong nuoc bi nghet", "Đường dây điện nóng", "Thay 2 Ổ Cắm phòng khách", "Giặt 1 bộ sofa 3 chỗ, 2 nệm 1m6",
            "Tổng vệ sinh nhà 60 m2, 2 tầng", "Máy lạnh báo lỗi E5", "Hoàng Sa là của nước nào", "Tủ trên bếp bị sệ, thay 2 bản lề", "Nhà ở tầng 12, cửa kính bị kẹt",
            "Tổng vệ sinh căn hộ chung cư 60m2 một tầng", "Giặt 4 vỏ gối tựa sofa", "giat 4 vo goi tua sofa", "Cửa kính nứt một đường dài", "Daikin 12000 BTU không mát", "Máy lạnh Panasonic 9000 BTU", "Mã máy 45678 Samsung không lạnh", "Nhà em 45 mét vuông một tầng", "em cần gấp trong 30 phút nữa",
            "Tủ cao 2 m, 15 bản lề bị gỉ", "nhà 12 năm chưa sơn", "tới 12 giờ trưa thợ mới qua", "Có 20 phần trăm gạch bị bong", "Máy bơm 1 HP kêu to", "Rò gas thì gọi 114. Nấu xong nhớ khóa van bình"] {
            assert_eq!(query(text).as_deref(), Some(text));
        }
        assert_eq!(query(" \u{200b}?! "), None);
        assert_eq!(query(&"máy ".repeat(600)).map(|text| text.chars().count()), Some(MAX_QUERY));
    }

    #[test]
    fn meaning_outranks_shared_words_and_an_approved_source_outranks_a_synthetic_case() {
        let found = result(vec![row("wash.sofa", "synthetic_case", json!(0.2), 1.0, Value::Null), row("electric.spark", "synthetic_case", json!(0.9), 0.3, Value::Null)]);
        assert_eq!(order(&found), ["electric.spark"]);
        let found = result(vec![row("case.spark", "synthetic_case", json!(0.82), 0.5, Value::Null), row("fact.spark", "product_fact", json!(0.8), 0.5, Value::Null)]);
        assert_eq!(order(&found), ["fact.spark", "case.spark"]);
        assert_eq!(recall(&found).unwrap()["enough"], true);
        assert_eq!(recall(&result(vec![row("case.spark", "synthetic_case", json!(0.95), 1.0, Value::Null)])).unwrap()["enough"], false);
        assert_eq!(recall(&found).unwrap()["response"]["items"][0]["retrieval_method"], "hybrid");
    }

    #[test]
    fn a_shielded_request_hides_every_copy_of_an_address_and_gets_it_back_word_for_word() {
        let spoken = json!([{"role": "user", "text": "Nhà em ở 245/12 đường Hoàng Sa, ổ cắm lỏng"}, {"role": "user", "text": "à nhầm, số 7 Trường Sa mới đúng"}]);
        let content = json!({"system": "Draft location: 245/12 đường Hoàng Sa, Quận 1.", "transcript": [spoken[0], spoken[1], {"role": "tool", "content": "{\"location\":\"hẻm TRUONG SA\"}"}], "count": 2});
        let hidden = shield(&spoken, &content, &Value::Null);
        let text = hidden["content"].to_string();
        assert!(!normalize(&text).contains("hoang sa") && !normalize(&text).contains("truong sa"), "{text}");
        assert!(text.contains("ổ cắm lỏng") && text.contains("Quận 1") && text.contains("Draft location: [địa chỉ 1]"), "{text}");
        assert_eq!(restore(&hidden["content"], &hidden["hidden"]), content);
        let again = shield(&json!("sang nhà 9 Pasteur"), &json!("nhà 9 Pasteur, trước là 245/12 đường Hoàng Sa"), &hidden["hidden"]);
        assert!(again["content"].as_str().unwrap().contains("[địa chỉ 1]") && !again["content"].as_str().unwrap().contains("Pasteur"));
        assert_eq!(restore(&json!({"location": "[Địa chỉ 1], Quận 1", "other": "[địa chỉ 99]"}), &hidden["hidden"]), json!({"location": "245/12 đường Hoàng Sa, Quận 1", "other": "[địa chỉ 99]"}));
        assert_eq!(shield(&Value::Null, &json!("237 Trường Sa"), &json!(["7 Trường Sa", "237 Trường Sa"]))["content"], "[địa chỉ 2]");
        assert_eq!(restore(&json!("[địa chỉ]"), &json!(["7 Trường Sa"])), json!("7 Trường Sa"));
        assert_eq!(restore(&json!("[địa chỉ]"), &json!(["7 Trường Sa", "9 Pasteur"])), json!("[địa chỉ]"));
    }

    #[test]
    fn a_bare_house_number_never_changes_prices_dates_or_counts() {
        for (spoken, content) in [
            ("số nhà 12, thay ổ cắm", "Giá 120.000đ, ngày 12/11, mã 312, thay 12 cái. Ghi: số nhà 12."),
            ("block b nha", "Bạn bấm nút b, block b, bếp."),
            ("Đường số 10", "Giảm 10%, 10 cái, đường số 10, Đường số 10."),
            ("nhà 7 Trường Sa, trước là 237 Trường Sa", "237 Trường Sa rồi 7 Trường Sa, [địa chỉ 1]"),
        ] {
            let hidden = shield(&json!(spoken), &json!(content), &Value::Null);
            let shown = hidden["content"].as_str().unwrap();
            assert!(!shown.contains("[địa chỉ ["), "{shown}");
            for kept in ["120.000đ", "12/11", "312", "12 cái", "nút b", "bếp", "10%", "10 cái"] { assert_eq!(shown.contains(kept), content.contains(kept), "{shown}"); }
            assert!(hidden["hidden"].as_array().unwrap().iter().all(|text| text.as_str().unwrap().chars().count() > 4 && !shown.split(['[', ']']).any(|part| part == text)), "{hidden}");
            if !content.contains('[') { assert_eq!(restore(&hidden["content"], &hidden["hidden"]), content); }
        }
    }

    #[test]
    fn only_whole_copies_are_covered_and_the_longest_one_wins() {
        for (known, content, shown) in [
            (json!(["số nhà 1"]), "số nhà 1, số nhà 12", "[địa chỉ 1], số nhà 12"),
            (json!(["địa chỉ 1"]), "[địa chỉ 1] là địa chỉ 1", "[địa chỉ 1] là [địa chỉ 1]"),
            (json!(["12 Lê Lợi", "12 Lê Lợi Nối Dài"]), "12 Lê Lợi Nối Dài", "[địa chỉ 2]"),
        ] {
            assert_eq!(shield(&Value::Null, &json!(content), &known)["content"], shown);
        }
    }

    #[test]
    fn trust_alone_never_makes_an_unrelated_source_relevant() {
        let found = result(vec![row("fact.other", "product_fact", json!(0.4), 0.0, Value::Null)]);
        let recalled = recall(&found).unwrap();
        assert_eq!((&recalled["response"]["status"], &recalled["enough"]), (&json!("no_reliable_match"), &json!(false)));
    }

    #[test]
    fn words_carry_the_search_without_an_embedding_and_accents_still_count() {
        let found = result(vec![row("wash.sofa", "synthetic_case", Value::Null, 0.8, json!(0.0)), row("electric.shock", "synthetic_case", Value::Null, 0.8, json!(1.0))]);
        assert_eq!(order(&found), ["electric.shock"]);
    }

    #[test]
    fn a_malformed_memory_result_is_refused_whole() {
        let mut broken = row("fact.spark", "product_fact", json!(0.9), 0.5, Value::Null);
        broken["item"]["content_hash"] = json!("changed");
        assert_eq!(recall(&result(vec![broken])), None);
        let mut unweighted = result(vec![]);
        unweighted["weights"]["meaning"] = Value::Null;
        assert_eq!(recall(&unweighted), None);
    }

    #[test]
    fn at_most_six_varied_examples_reach_the_model() {
        let example = |index: usize, service: &str| json!({"id": index, "message": format!("câu {index}"), "reading": {"service": service, "danger": "none", "price": "now"}, "closeness": 0.9});
        let mut found = result(vec![]);
        found["examples"] = Value::Array((0..5).map(|index| example(index, "water")).chain((5..14).map(|index| example(index, ["sofa", "electric", "aircon"][index % 3]))).collect());
        let recalled = recall(&found).unwrap();
        let messages: Vec<&str> = recalled["examples"].as_array().unwrap().iter().map(|example| example["message"].as_str().unwrap()).collect();
        assert_eq!(messages, ["câu 0", "câu 1", "câu 2", "câu 5", "câu 6", "câu 7"]);
    }
}
