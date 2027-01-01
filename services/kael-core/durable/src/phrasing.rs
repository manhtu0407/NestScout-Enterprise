use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

use crate::job_measure::written;
use crate::market_evidence::normalize;

const STRAY_ENGLISH: [(&str, &str); 29] = [("and", "và"), ("or", "hoặc"), ("but", "nhưng"), ("before", "trước khi"), ("after", "sau khi"), ("at", "tại"), ("with", "với"), ("for", "cho"),
    ("from", "từ"), ("of", "của"), ("when", "khi"), ("if", "nếu"), ("then", "rồi"), ("until", "đến khi"), ("while", "trong khi"), ("because", "vì"), ("not", "không"), ("will", "sẽ"),
    ("is", "là"), ("are", "là"), ("also", "cũng"), ("only", "chỉ"), ("you", "bạn"), ("your", "của bạn"), ("the", ""), ("that", ""), ("this", ""), ("these", ""), ("those", "")];
const STRAY_TERMS: [(&str, &str, &str); 6] = [("worker", "thợ", "Thợ"), ("workers", "thợ", "Thợ"), ("staff", "nhân viên", "Nhân viên"), ("customer", "khách", "Khách"), ("request", "yêu cầu", "Yêu cầu"), ("quote", "báo giá", "Báo giá")];
const STAFF_QUOTES: [&str; 2] = ["professional_assessment_required", "unsupported_capacity_or_equipment"];

fn sentences(text: &str) -> Vec<&str> {
    let mut found = Vec::new();
    let mut start = 0;
    let mut letters = text.char_indices().peekable();
    while let Some((at, letter)) = letters.next() {
        let after = at + letter.len_utf8();
        let ends = letter == '\n' || matches!(letter, '.' | '!' | '?' | '…') && letters.peek().is_none_or(|(_, next)| next.is_whitespace());
        if ends {
            found.push(&text[start..after]);
            start = after;
        }
    }
    if start < text.len() { found.push(&text[start..]); }
    found
}

fn spoken(text: &str) -> Vec<String> {
    normalize(text).split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_owned).collect()
}

fn pairs(words: &[String]) -> HashSet<(&str, &str)> { words.windows(2).map(|pair| (pair[0].as_str(), pair[1].as_str())).collect() }

fn repeated(sentence: &str, later: &[String]) -> bool { echoed(sentence, later, 85, 45) }

fn done_by_now(sentence: &str, later: &str, known: &[String]) -> bool {
    static PROMISE: OnceLock<Regex> = OnceLock::new();
    static DONE: OnceLock<Regex> = OnceLock::new();
    let promise = PROMISE.get_or_init(|| Regex::new(r"\b(?:mình|kael|em)(?: (?:sẽ|đang|xin|cũng))* (?:ghi|thêm|cập nhật|lưu|sửa|đổi|mở|soạn|chuẩn bị)\b").expect("a step about to be taken"));
    let done = DONE.get_or_init(|| Regex::new(r"\b(?:đã|vừa) (?:ghi|thêm|cập nhật|lưu|sửa|đổi|soạn|chuẩn bị)\b|\bthẻ\b").expect("a step that is reported done"));
    promise.is_match(&written(sentence)) && done.is_match(&written(later)) && echoed(sentence, known, 60, 25)
}

fn echoed(sentence: &str, later: &[String], words: usize, order: usize) -> bool {
    let said = spoken(sentence);
    if said.is_empty() || sentence.contains("http") { return false; }
    let known: HashSet<&str> = later.iter().map(String::as_str).collect();
    let distinct: HashSet<&str> = said.iter().map(String::as_str).collect();
    if distinct.iter().any(|word| word.chars().any(|ch| ch.is_ascii_digit()) && !known.contains(word)) { return false; }
    let shared = distinct.iter().filter(|word| known.contains(**word)).count();
    let (own, theirs) = (pairs(&said), pairs(later));
    let close = own.iter().filter(|pair| theirs.contains(*pair)).count();
    shared * 100 >= distinct.len() * words && close * 100 >= own.len() * order
}

fn announces_a_step(sentence: &str) -> bool {
    static STEP: OnceLock<Regex> = OnceLock::new();
    static SUBSTANCE: OnceLock<Regex> = OnceLock::new();
    let step = STEP.get_or_init(|| Regex::new(r"^[^\p{L}\p{N}]*(?:(?:vâng|dạ|ok|oke|okay|được|rồi|à|ừ)[,.! ]+)*(?:(?:bây giờ|giờ|trước tiên|đầu tiên|tiếp theo|sau đó|rồi),? )?(?:để )?(?:mình|kael|em) (?:sẽ |đang |xin |đi |cần )?(?:(?:nhờ|hỏi|báo) nestscout|xem|kiểm tra|tra|tìm|đọc lại|mở lại|rà lại|hỏi (?:thêm|giờ|ngày|lại|tiếp))\b").expect("a step that is only announced"));
    let substance = SUBSTANCE.get_or_init(|| Regex::new(r"[0-9?]|\b(?:không|chưa|khi|nếu|xong|vì|nhưng|thấy|được|ra|mới)\b").expect("more than an announcement"));
    let said = written(sentence);
    let started = step.find(&said).map(|found| found.end());
    started.is_some_and(|end| !substance.is_match(&said[end..])) && spoken(sentence).len() <= 24
}

pub(crate) fn without_steps(text: &str) -> String {
    let kept: String = sentences(text).into_iter().filter(|sentence| !announces_a_step(sentence)).collect();
    if kept.trim().is_empty() { text.to_owned() } else { kept.trim().to_owned() }
}

pub(crate) fn complete_beside_a_question(text: &str) -> bool {
    let told: String = sentences(text).into_iter().filter(|sentence| !announces_a_step(sentence)).collect();
    spoken(&told).len() >= 8
}

pub(crate) fn mentions_a_price(text: &str) -> bool {
    static PRICE: OnceLock<Regex> = OnceLock::new();
    PRICE.get_or_init(|| Regex::new(r"\b(?:giá|chi phí|tiền|phí|vnd|đồng)\b").expect("a price in the reply")).is_match(&written(text))
}

pub(crate) fn sends_a_worker_first(text: &str) -> bool {
    static FIRST: OnceLock<Regex> = OnceLock::new();
    static AFTER: OnceLock<Regex> = OnceLock::new();
    let first = FIRST.get_or_init(|| Regex::new(r"\b(?:mình|kael)\b[^.!?;]*?\b(?:gửi|chuyển|gọi|kêu|cử|điều|tìm|báo)(?: [^\s,;:]+){0,5} thợ(?: [^\s,;:]+){0,3} (?:liền|ngay|luôn|lập tức)\b").expect("a worker called before the price"));
    let after = AFTER.get_or_init(|| Regex::new(r"\b(?:chấp nhận|duyệt|đồng ý|chốt giá|sau khi|nếu|không|chưa)\b").expect("a worker called at the right step"));
    sentences(&written(text)).into_iter().any(|sentence| first.is_match(sentence) && !after.is_match(sentence))
}

pub(crate) fn said_once(earlier: &str, later: &str) -> String {
    let later = later.trim();
    if later.is_empty() { return earlier.to_owned(); }
    let known = spoken(later);
    let kept: String = sentences(earlier).into_iter().filter(|sentence| !repeated(sentence, &known) && !done_by_now(sentence, later, &known) && !announces_a_step(sentence)).collect();
    let kept = kept.trim();
    if kept.is_empty() { later.to_owned() } else { format!("{kept}\n\n{later}") }
}

pub(crate) fn in_vietnamese(text: &str) -> String {
    static WORD: OnceLock<Regex> = OnceLock::new();
    static MARKED: OnceLock<Regex> = OnceLock::new();
    static SPACES: OnceLock<Regex> = OnceLock::new();
    let word = WORD.get_or_init(|| Regex::new(r"[\p{L}\p{M}\p{N}]+").expect("a word"));
    let marked = MARKED.get_or_init(|| Regex::new(r#"`[^`]*`|"[^"]*"|“[^”]*”|\]\([^)]*\)|\S*(?:://|@|\.com|\.vn)\S*"#).expect("text that is kept as written"));
    let spaces = SPACES.get_or_init(|| Regex::new(r" +([.,;:!?])| {2,}").expect("the gap a removed word leaves"));
    let accented = |said: &str| !said.is_ascii();
    sentences(text).into_iter().map(|sentence| {
        let kept: Vec<_> = marked.find_iter(sentence).map(|found| found.range()).collect();
        let said: Vec<_> = word.find_iter(sentence).collect();
        let term = |at: usize| STRAY_TERMS.iter().find(|(english, _, _)| said[at].as_str().eq_ignore_ascii_case(english)).map(|(_, inside, first)| if at == 0 { *first } else { *inside });
        let stray = |at: usize| term(at).or_else(|| STRAY_ENGLISH.iter().find(|(english, _)| *english == said[at].as_str()).map(|(_, meant)| *meant)).filter(|_| !kept.iter().any(|range| range.contains(&said[at].start())));
        if said.iter().filter(|found| accented(found.as_str())).count() * 3 < said.len() || !(0..said.len()).any(|at| stray(at).is_some()) { return sentence.to_owned(); }
        let named = |at: Option<usize>| at.and_then(|at| said.get(at)).is_some_and(|found| found.as_str().is_ascii() && found.as_str().starts_with(|ch: char| ch.is_ascii_uppercase()));
        let plain = |at: Option<usize>| at.and_then(|at| said.get(at)).is_none_or(|found| found.as_str().is_ascii());
        let mut written = String::new();
        let mut from = 0;
        for at in 0..said.len() {
            let (before, after) = (at.checked_sub(1), Some(at + 1));
            let title = term(at).is_none() && (named(before) || named(after)) && plain(before) && plain(after);
            let Some(meant) = stray(at).filter(|_| !title) else { continue; };
            written.push_str(&sentence[from..said[at].start()]);
            written.push_str(meant);
            from = said[at].end();
        }
        if from == 0 { return sentence.to_owned(); }
        written.push_str(&sentence[from..]);
        spaces.replace_all(&written, |gap: &regex::Captures| gap.get(1).map_or(" ".to_owned(), |mark| mark.as_str().to_owned())).into_owned()
    }).collect()
}

fn clauses(sentence: &str) -> Vec<&str> {
    let mut found = Vec::new();
    let mut start = 0;
    let mut letters = sentence.char_indices().peekable();
    while let Some((at, letter)) = letters.next() {
        let after = at + letter.len_utf8();
        if matches!(letter, '—' | '–') || matches!(letter, ',' | ';' | ':') && letters.peek().is_some_and(|(_, next)| next.is_whitespace()) {
            found.push(&sentence[start..after]);
            start = after;
        }
    }
    if start < sentence.len() { found.push(&sentence[start..]); }
    found
}

pub(crate) fn beside_the_question(text: &str, question: &str) -> String {
    static POINTS: OnceLock<Regex> = OnceLock::new();
    static LEADS: OnceLock<Regex> = OnceLock::new();
    let points = POINTS.get_or_init(|| Regex::new(r"\b(?:chọn|trả lời|cho (?:mình|kael|em) biết|bấm)\b.*\b(?:dưới|dưới đây)\b").expect("a clause that points at the question below"));
    let leads = LEADS.get_or_init(|| Regex::new(r"^[^\p{L}\p{N}]*(?:để|khi|nếu|trước khi|muốn|giờ|còn|và|rồi|nhưng|thì|sau đó)\b").expect("a clause that needs the one after it"));
    let asked = spoken(question);
    let asks = |clause: &str| {
        let said = spoken(clause);
        points.is_match(&written(clause)) || said.len() <= asked.len() + 8 && repeated(question, &said)
    };
    let mut said = sentences(text.trim_end());
    if said.len() > 1 && said.last().is_some_and(|last| last.ends_with('?') && spoken(last).len() <= 10) { said.pop(); }
    let kept: String = said.into_iter().filter_map(|sentence| {
        let parts = clauses(sentence);
        let left: Vec<&str> = parts.iter().copied().filter(|clause| !asks(clause)).collect();
        if left.len() == parts.len() { return Some(sentence.to_owned()); }
        let rest = left.concat();
        let bare = spoken(&rest);
        if bare.iter().any(|word| word.chars().any(|ch| ch.is_ascii_digit())) && leads.is_match(&written(&rest)) { return Some(sentence.to_owned()); }
        if bare.len() < 4 || leads.is_match(&written(&rest)) { return sentence.ends_with('\n').then(|| "\n".to_owned()); }
        Some(format!("{}.", rest.trim_end_matches(|ch: char| !ch.is_alphanumeric() && !matches!(ch, ')' | '"' | '”' | '*'))))
    }).collect();
    let kept = kept.trim().split('\n').fold(String::new(), |mut joined, line| {
        if !(line.trim().is_empty() && joined.ends_with("\n\n")) { joined.push_str(line); joined.push('\n'); }
        joined
    });
    let kept = kept.trim();
    if kept.is_empty() { text.to_owned() } else { kept.to_owned() }
}

pub(crate) fn without_third_person(text: &str, known: &str) -> String {
    static OWNER: OnceLock<Regex> = OnceLock::new();
    let owner = OWNER.get_or_init(|| Regex::new(r"(?i) (?:(?:của|nhà) (?:vị )?khách(?: hàng)?)( sạn| mời)?\b").expect("the customer named as somebody else"));
    let known = written(known);
    owner.replace_all(&text.nfc().collect::<String>(), |found: &regex::Captures| {
        if found.get(1).is_some() || known.contains(written(&found[0]).trim()) { found[0].to_owned() } else { String::new() }
    }).into_owned()
}

pub(crate) fn promises_a_free_slot(text: &str) -> bool {
    static WORKER: OnceLock<Regex> = OnceLock::new();
    static SLOT: OnceLock<Regex> = OnceLock::new();
    static OPEN: OnceLock<Regex> = OnceLock::new();
    let worker = WORKER.get_or_init(|| Regex::new(r"\bthợ((?: [^\s,;:]+){0,5}?) (?:rảnh|trống lịch|còn trống|còn lịch|có lịch trống|kín lịch|hết lịch)|\bworkers? (?:is|are) (?:free|available)\b").expect("a worker said to be free"));
    let slot = SLOT.get_or_init(|| Regex::new(r"\b(?:thứ (?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật|cuối tuần|ngày|hôm|sáng|trưa|chiều|tối|lịch|khung giờ|giờ|slot|[0-9]{1,2}/[0-9]{1,2}|[0-9]{1,2}h)\b(?:[ ,/][^\s;:]+){0,8}? (?:còn (?:chỗ|trống|slot|lịch|giờ)|(?:đã )?(?:kín|full|hết) (?:chỗ|lịch|slot)|(?:giờ|lịch|chỗ|slot) (?:vẫn|đang) còn(?:[,;.!]| (?:nhé|nha|ạ|đó)\b|$))|\bcòn (?:slot|lịch trống|khung giờ trống|chỗ trống|giờ trống)\b|\b(?:slots?|times?) (?:is|are) (?:still )?(?:free|open|available)\b").expect("a day said to be free"));
    let open = OPEN.get_or_init(|| Regex::new(r"\b(?:không|chưa|nếu|khi|sẽ|hay|hoặc là|not|if|when|whether)\b").expect("not said as a fact"));
    sentences(&written(text)).into_iter().filter(|sentence| !sentence.trim_end().ends_with('?') && !open.is_match(sentence)).any(|sentence| {
        slot.is_match(sentence) || worker.captures_iter(sentence).any(|found| !["bạn", "anh", "chị", "khách", "nhà"].iter().any(|word| found.get(1).is_some_and(|gap| gap.as_str().split(' ').any(|said| said == *word))))
    })
}

pub(crate) fn denies_an_order(text: &str) -> bool {
    static ABSENT: OnceLock<Regex> = OnceLock::new();
    static OPEN: OnceLock<Regex> = OnceLock::new();
    let absent = ABSENT.get_or_init(|| Regex::new(r"\b(?:chưa|không|chẳng) (?:hề |đang )?(?:có|thấy|tìm thấy|tìm ra|tìm được|ghi nhận)(?: (?:có|bất kỳ|bất kì|một|cái))* (?:đơn|yêu cầu)((?: [^\s,;:]+){0,8}?) (?:nào|đã gửi|như vậy|như thế|này|đó|trong)\b|\b(?:don't|do not|can't|cannot|couldn't|could not) (?:see|find|have) (?:any |an |a |your )?(?:\w+ ){0,3}(?:orders?|requests?)\b").expect("an order said to be missing"));
    let open = OPEN.get_or_init(|| Regex::new(r"\b(?:nếu|khi|if|when|whether)\b").expect("not said as a fact"));
    sentences(&written(text)).into_iter().filter(|sentence| !sentence.trim_end().ends_with('?') && !open.is_match(sentence))
        .any(|sentence| absent.captures_iter(sentence).any(|found| !["giá", "vị", "giản"].iter().any(|word| found.get(1).is_some_and(|gap| gap.as_str().trim_start().starts_with(word)))))
}

pub(crate) fn price_line(summary: &str, reason: &str, reply: &str) -> Option<String> {
    static REFUSED: OnceLock<Regex> = OnceLock::new();
    static FEW: OnceLock<Regex> = OnceLock::new();
    let few = FEW.get_or_init(|| Regex::new(r"\b(?:chua|khong)(?: \w+){0,3} du(?: \w+){0,2} nguon\b").expect("too few price sources"));
    let parts = sentences(summary);
    if parts.first().is_some_and(|first| few.is_match(&spoken(first).join(" "))) && sentences(reply).into_iter().any(|sentence| few.is_match(&spoken(sentence).join(" "))) {
        if spoken(reply).join(" ").contains("tra lai gia") { return None; }
        return Some(parts.into_iter().skip(1).collect::<String>().trim().to_owned()).filter(|rest| !rest.is_empty());
    }
    if !STAFF_QUOTES.contains(&reason) { return Some(summary.to_owned()); }
    let refused = REFUSED.get_or_init(|| Regex::new(r"\b(?:chua|khong)(?: \w+){0,3} (?:gia|bang gia|bao gia|tra gia)\b").expect("no price yet"));
    let said: Vec<String> = sentences(reply).into_iter().map(|sentence| spoken(sentence).join(" ")).collect();
    if !said.iter().any(|sentence| refused.is_match(sentence)) { return Some(summary.to_owned()); }
    if said.iter().any(|sentence| sentence.contains("nhan vien") && sentence.contains("gia")) { return None; }
    Some(sentences(summary).into_iter().skip(1).collect::<String>().trim().to_owned()).filter(|rest| !rest.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIRST: &str = "Mình ghi nhận 1 khóa cửa chính bị kẹt. Thợ sẽ xem trực tiếp mới xác nhận được nguyên nhân, và giá thì chưa có ngay — bạn gửi yêu cầu trước, sau đó mình tra giá cho bạn, bạn duyệt giá thì mới bắt đầu tìm thợ.\n\nĐể gửi được yêu cầu, mình cần thêm địa chỉ nhà bạn (càng cụ thể càng tốt).";
    const AGAIN: &str = "Mình đã ghi nhận 1 khóa cửa chính bị kẹt cần thợ. Thợ sẽ xem trực tiếp mới xác nhận được nguyên nhân, còn giá thì chưa có ngay: bạn gửi yêu cầu trước, mình tra giá sau, bạn duyệt giá rồi mới bắt đầu tìm thợ.\n\nBạn chọn giúp mình thời gian thợ tới ở ngay dưới nhé, và nhắn thêm địa chỉ nhà càng cụ thể càng tốt để mình hoàn tất yêu cầu.";

    #[test]
    fn a_thought_the_same_reply_says_again_is_kept_once() {
        assert_eq!(said_once(FIRST, AGAIN), AGAIN);
        assert_eq!(said_once(FIRST, "  "), FIRST);
        let other = "Mình đã hủy yêu cầu sửa khóa.";
        assert_eq!(said_once(other, "Mình đã gửi yêu cầu sửa máy giặt."), format!("{other}\n\nMình đã gửi yêu cầu sửa máy giặt."));
        assert_eq!(said_once("Máy lạnh 1 đã có giá 350.000 VND. Mình soạn yêu cầu nhé.", "Máy lạnh đã có giá. Mình soạn yêu cầu nhé."), "Máy lạnh 1 đã có giá 350.000 VND.\n\nMáy lạnh đã có giá. Mình soạn yêu cầu nhé.");
        assert_eq!(said_once("Xem thêm tại https://a.vn/khoa-ket.", "Bạn xem thêm tại https://a.vn/khoa-ket nhé."), "Xem thêm tại https://a.vn/khoa-ket.\n\nBạn xem thêm tại https://a.vn/khoa-ket nhé.");
    }

    #[test]
    fn an_english_word_left_in_a_vietnamese_sentence_is_said_in_vietnamese() {
        for (written, said) in [
            ("Đừng cắm lại nhé; thợ sẽ kiểm tra an toàn at that ổ and dây dẫn before sửa.", "Đừng cắm lại nhé; thợ sẽ kiểm tra an toàn tại ổ và dây dẫn trước khi sửa."),
            ("Bạn chấp nhận giá trước.\nWorker sẽ đến sau, còn staff NestScout báo giá.", "Bạn chấp nhận giá trước.\nThợ sẽ đến sau, còn nhân viên NestScout báo giá."),
            ("Giờ này do Worker xác nhận with bạn.", "Giờ này do thợ xác nhận với bạn."),
        ] { assert_eq!(in_vietnamese(written), said); }
        for kept in ["Bạn mở mục Báo giá rồi bấm \"Accept and pay\" nhé.", "Máy khoan Black and Decker nhà bạn vẫn sửa được.", "Open Báo giá and accept the price before you send it.",
            "Điều hòa inverter, wifi, sofa và laptop đều có thợ.", "Xem thêm tại https://nestscout.com/before-and-after nhé bạn.", "Mình in hóa đơn, can nước đo to nhỏ gì cũng ghi được."] {
            assert_eq!(in_vietnamese(kept), kept);
        }
    }

    #[test]
    fn the_question_on_screen_is_not_asked_again_in_the_reply_above_it() {
        let question = "Bạn muốn thợ điện đến lúc nào?";
        let text = "Mình đã lưu yêu cầu sửa ổ cắm bếp tại 8 Nguyễn Trãi, quận 1, ghi rõ tình trạng mùi khét.\n\nĐể tạo yêu cầu, mình còn cần biết bạn muốn thợ đến lúc nào.\nMình chỉ còn thiếu thời gian bạn muốn thợ đến — bạn chọn giúp mình ở các lựa chọn ngay dưới nhé.";
        assert_eq!(beside_the_question(text, question), "Mình đã lưu yêu cầu sửa ổ cắm bếp tại 8 Nguyễn Trãi, quận 1, ghi rõ tình trạng mùi khét.\n\nMình chỉ còn thiếu thời gian bạn muốn thợ đến.");
        assert_eq!(beside_the_question("Mình đã ghi địa chỉ 8 Nguyễn Trãi, quận 1 vào yêu cầu, bạn trả lời câu hỏi ngay dưới đây giúp mình nhé.", question), "Mình đã ghi địa chỉ 8 Nguyễn Trãi, quận 1 vào yêu cầu.");
        let place = "Chỗ tháo tủ bếp có phải ở 27 Phạm Văn Chiêu, Gò Vấp không?";
        assert_eq!(beside_the_question("Mình đã soạn sẵn yêu cầu tháo tủ bếp.\n\nYêu cầu này làm ở đâu?", place), "Mình đã soạn sẵn yêu cầu tháo tủ bếp.");
        assert_eq!(beside_the_question("Yêu cầu này làm ở đâu?", place), "Yêu cầu này làm ở đâu?");
        let heading = "Thợ làm gãy tủ thì ai đền?\nThợ chịu trách nhiệm về việc mình làm.";
        assert_eq!(beside_the_question(heading, place), heading);
        for kept in ["Gửi xong, nhân viên NestScout sẽ báo giá; bạn chấp nhận giá rồi NestScout mới tìm thợ.", "Bạn chọn giúp mình ở bên dưới nhé.", "Thợ sẽ xác nhận giờ đến sau khi bạn chấp nhận giá.", "Ổ này nằm dưới gầm bếp, đừng chạm vào."] {
            assert_eq!(beside_the_question(kept, question), kept, "{kept}");
        }
    }

    #[test]
    fn the_customer_is_not_named_as_somebody_else_on_their_own_screen() {
        for (title, said, shown) in [("Chó con nhà khách chui vào gầm tủ bếp", "con chó con nhà em chui vô gầm tủ bếp", "Chó con chui vào gầm tủ bếp"), ("Sửa cửa nhà của khách hàng bị kẹt", "cửa nhà em kẹt", "Sửa cửa nhà bị kẹt"),
            ("Dọn nhà khách 10 phòng", "dọn cái nhà khách 10 phòng", "Dọn nhà khách 10 phòng"), ("Sơn phòng khách", "sơn phòng khách", "Sơn phòng khách"), ("Giặt rèm của khách sạn", "giặt rèm", "Giặt rèm của khách sạn")] {
            assert_eq!(without_third_person(title, said), shown);
        }
    }

    #[test]
    fn a_step_that_is_only_announced_leaves_the_reply_and_a_thought_beside_it_stays() {
        let answer = "Yêu cầu sửa khóa đã sẵn sàng, bạn trượt thẻ để gửi.";
        assert_eq!(said_once("Mình sẽ nhờ NestScout tìm giá cho đúng yêu cầu này.", answer), answer);
        let saved = "Mình đã cập nhật yêu cầu sửa ống nước, kèm ghi chú bạn đã khóa van và ổ điện khô ráo.\n\nThẻ xác nhận gửi đang hiện trên màn hình, bạn kéo thẻ để gửi nhé.";
        assert_eq!(said_once("Được rồi, mình ghi thêm vào yêu cầu là bạn đã khóa van nước và chỗ ổ điện vẫn khô ráo. Yêu cầu đã đủ thông tin, giờ mình mở thẻ để bạn xác nhận gửi nhé.", saved), saved);
        assert_eq!(said_once("Mình ghi thêm là nhà có chó dữ, thợ gọi trước khi vào.", saved), format!("Mình ghi thêm là nhà có chó dữ, thợ gọi trước khi vào.\n\n{saved}"));
        assert_eq!(said_once("Dạ, để mình kiểm tra lại yêu cầu của bạn nhé.\n\nMáy giặt không xả nước thường do lưới lọc bị kẹt.", answer), format!("Máy giặt không xả nước thường do lưới lọc bị kẹt.\n\n{answer}"));
        for kept in ["Mình sẽ không gửi gì khi bạn chưa đồng ý.", "Mình kiểm tra rồi, bản nháp chưa có địa chỉ.", "Mình tra giá luôn nhé?", "Mình tìm được giá công từ 150.000 VND."] {
            assert_eq!(said_once(kept, answer), format!("{kept}\n\n{answer}"));
        }
        assert_eq!(without_steps("Bạn cho mình địa chỉ nhà nhé. Sau đó mình hỏi giờ bạn muốn thợ tới."), "Bạn cho mình địa chỉ nhà nhé.");
        assert_eq!(without_steps("Để mình xem thêm nhé."), "Để mình xem thêm nhé.");
        assert!(complete_beside_a_question("Ngăn đá còn đông thì chưa chắc hư ga. Để mình hỏi thêm một ý."));
        assert!(!complete_beside_a_question("Để mình hỏi thêm một ý về tủ lạnh nhà bạn nhé."));
    }

    #[test]
    fn a_worker_is_never_called_before_the_price_is_accepted() {
        for text in ["Sau đó mình xem giá và mở phiếu gửi thợ liền.", "Mình gửi yêu cầu này cho thợ ngay nhé.", "Kael tìm thợ gần bạn ngay bây giờ."] { assert!(sends_a_worker_first(text), "{text}"); }
        for text in ["Bạn chấp nhận giá rồi NestScout tìm thợ ngay.", "Mình chưa gửi cho thợ nào ngay lúc này.", "Bạn rút phích cắm rồi gọi thợ ngay.", "Mình gửi yêu cầu đi, bạn duyệt giá xong là có thợ ngay."] { assert!(!sends_a_worker_first(text), "{text}"); }
    }

    #[test]
    fn a_free_day_or_worker_is_never_stated_as_a_fact() {
        for text in [
            "Về cuối tuần thì Thứ Bảy 02/01 hoặc Chủ Nhật 03/01 đều còn chỗ để ghi vào yêu cầu.", "Sáng mai vẫn còn trống nhé.", "Thợ bên mình đang rảnh chiều nay.", "Chiều thứ 7 đã kín lịch rồi.",
            "Còn slot 9h sáng mai cho bạn.", "Được bạn nhé, chiều Chủ Nhật 03/01/2027 giờ vẫn còn, mình đã ghi nhận.", "Workers are available this weekend.",
        ] {
            assert!(promises_a_free_slot(text), "{text}");
        }
        for text in [
            "Bạn rảnh lúc nào thì nhắn mình giờ đó nhé.", "Mình ghi sáng Chủ Nhật 03/01, thợ xác nhận sau khi bạn chấp nhận giá.", "Mình chưa biết thợ nào còn trống lịch cuối tuần.", "Yêu cầu ngày 02/01 vẫn còn chờ bạn xác nhận.",
            "Yêu cầu hẹn sáng mai lúc 9 giờ vẫn còn chờ báo giá.", "Bạn muốn thợ tới khi còn trống buổi sáng hay buổi chiều?", "Để thợ biết lúc nào bạn rảnh, bạn nhắn giờ giúp mình.", "Phòng ngủ còn trống nên dễ sơn.",
        ] {
            assert!(!promises_a_free_slot(text), "{text}");
        }
    }

    #[test]
    fn an_order_said_to_be_missing_is_recognised_as_a_claim() {
        for text in ["Mình chưa thấy đơn tổng vệ sinh nào trong các yêu cầu đã gửi của bạn.", "Bạn không có yêu cầu nào đang chờ.", "Kael không tìm thấy đơn đó.", "I can't find that order."] { assert!(denies_an_order(text), "{text}"); }
        for text in ["Nhân viên chưa có báo giá cho yêu cầu này.", "Nếu bạn chưa có yêu cầu nào thì mình tạo mới.", "Loại việc này chưa có đơn giá nào trong bảng.", "Bạn không có đơn nào khác đúng không?"] { assert!(!denies_an_order(text), "{text}"); }
    }

    #[test]
    fn a_price_refusal_already_in_the_reply_is_not_said_again() {
        let summary = "Hạng mục này cần xem điều kiện thực tế nên Kael chưa báo giá được. Bạn có thể gửi yêu cầu kèm vài ảnh và mô tả ngắn để nhân viên NestScout báo giá; bạn chấp nhận giá trong mục Báo giá rồi NestScout mới tìm thợ.";
        let rest = "Bạn có thể gửi yêu cầu kèm vài ảnh và mô tả ngắn để nhân viên NestScout báo giá; bạn chấp nhận giá trong mục Báo giá rồi NestScout mới tìm thợ.";
        let reason = "professional_assessment_required";
        assert_eq!(price_line(summary, reason, "Mình chưa có giá cho việc sơn lại tường phòng ngủ 15m² bị bong tróc nên chưa thể báo giá ngay.\n\nBạn cho mình biết địa chỉ nhà để mình soạn yêu cầu này nhé."), Some(rest.into()));
        assert_eq!(price_line(summary, reason, "Việc này mình chưa có bảng giá, nhân viên NestScout sẽ xem và báo giá sau khi bạn gửi."), None);
        assert_eq!(price_line(summary, reason, "Bạn cho mình địa chỉ nhé."), Some(summary.into()));
        assert_eq!(price_line(summary, "danger_requires_inspection", "Mình chưa có giá, nhân viên sẽ báo giá."), Some(summary.into()));
        let few = "Kael chưa có đủ nguồn giá công phù hợp ở TP.HCM để đưa mức ước tính. Bạn nhắn \"tra lại giá\" để Kael tìm thêm nguồn khác.";
        let (retry, short) = ("Bạn nhắn \"tra lại giá\" để Kael tìm thêm nguồn khác.", "insufficient_independent_scope_comparables");
        assert_eq!(price_line(few, short, "Mình đã tìm giá thị trường cho tiền công treo tivi nhưng chưa đủ nguồn so sánh cùng phạm vi để đưa ra con số."), Some(retry.into()));
        assert_eq!(price_line(few, short, "Mình chưa tìm được đủ nguồn giá. Bạn nhắn tra lại giá khi cần nhé."), None);
        assert_eq!(price_line(few, short, "Bạn cho mình địa chỉ nhé."), Some(few.into()));
        let single = "**Giá công bố từ một nguồn:** 150.000 VND. Kael chưa có đủ nguồn để báo giá.";
        assert_eq!(price_line(single, short, "Mình chưa đủ nguồn để báo giá."), Some(single.into()));
    }
}
