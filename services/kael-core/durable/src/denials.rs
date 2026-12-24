use std::sync::OnceLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

#[cfg(any(target_arch = "wasm32", test))]
use crate::job_measure::{plain_electrical_swap, without_subjects};

struct Grammar {
    clause: Regex,
    denial: Regex,
    question: Regex,
    hedge: Regex,
    idle: Regex,
    sign: Regex,
    several: Regex,
    signs: Regex,
    bare: Regex,
    light: Regex,
    changed: Regex,
    weakened: Regex,
    weakened_after_all: Regex,
}

fn grammar() -> &'static Grammar {
    static GRAMMAR: OnceLock<Grammar> = OnceLock::new();
    GRAMMAR.get_or_init(|| {
        let never = "(?:không|khong|ko|kg|khg|k|hông|hong|hổng|hem|hok|chẳng|chang|chả)";
        let polite = "(?:dạ|da|vâng|vang|ạ|a|à|á|ah|e|em|anh|chị|chi|bạn|ban|ơi|oi|nha|nhé|nhe|nhen|hen|shop|ad|kael|mình|minh|tôi|toi|tui|cô|co|chú|bác|bac|thợ|tho)";
        let link = "(?:hề|he|có|co|bị|bi|thấy|thay|nghe|ngửi|ngui|phát hiện|chỗ nào|cho nao|mùi|mui|gì|gi|j|dấu hiệu|dau hieu|hiện tượng|hien tuong|triệu chứng|trieu chung)";
        let tail = "(?:gì|gi|j|đâu|dau|nào|nao|hết|het|cả|ca|trơn|trọi)";
        let sign = concat!("(?:nóng(?: ran| lên)?|nong|khét(?: lẹt)?|khet|cháy(?: (?:đen|xém|sém|khét))?|chay(?: (?:den|xem|khet))?|(?:tóe|toé|toe|tia|xẹt|xet|nẹt|net|ra|đánh|bén|ben|phát|phat)(?: tia)? (?:lửa|lua)|lửa|lua",
            "|xẹt(?: điện)?|nẹt|(?:giật|giựt)(?: (?:điện|tê tay|tê))?|(?:giat|giut)(?: (?:dien|te tay))?|tê(?: (?:tay|tê|rần|chân))?|te(?: tay)|(?:rò|rỉ|hở|chạm|chập|nhiễm)(?: rỉ)? (?:điện|gas|ga|mạch)|(?:ro|ri|ho|cham|chap|nhiem)(?: ri)? (?:dien|gas|ga|mach)",
            "|(?:(?:dính|vô|vào|ngấm|thấm|tạt|ướt|đọng) )?(?:nước mưa|nước|mưa)|(?:(?:dinh|vo|vao|ngam|tham|tat|uot|dong) )?(?:nuoc mua|nuoc)|ướt|uot|ẩm(?: ướt)?|am uot|khói|khoi|gas|ga|nổ(?: lốp bốp| lẹt đẹt)?|xém|sém|rơi|rớt|lạ|bất thường|bat thuong|vấn đề|van de|sao)");
        let joined = format!(r"(?:\s+(?:(?:hay|hoặc|hoac|và|va|cũng|cung)\s+(?:{never}\s+)?|{never}\s+)(?:{link}\s+)*{sign}\b)");
        let word = |body: &str| Regex::new(&format!(r"(?i)\b{body}\b")).expect("a way of saying no");
        let loose = |body: &str| Regex::new(&format!(r"(?i)(?:^|\s){body}(?:\s|$)")).expect("a guess");
        let start = |body: &str| Regex::new(&format!(r"(?i)^{body}\b")).expect("a way of saying no");
        Grammar {
            clause: Regex::new(r"[^,.;:!?\n]+|[,.;:!?\n]+").expect("parts of a sentence"),
            denial: word(&format!("(?:{never}|chưa|chua)")),
            question: word(r"(?:có|co|được|duoc|đc|dc)"),
            hedge: loose(r"(?:chắc (?:là|không|ko|hông|cũng)|chac (?:la|khong|ko|hong|cung)|hình như|hinh nhu|có lẽ|co le|hên xui|hen xui|nghĩ|nghi|đoán|doan|nếu|neu|lúc|luc|khi|đôi|thỉnh|thinh|hồi|hoi truoc|trước|truoc|hôm qua|hom qua|bữa|phải|phai|tưởng|tuong|ai|sợ|so|(?:chắc|chac)\s*$)"),
            idle: start(&format!(r"{never}\s+(?:cần|can|gấp|gap|vội|voi|(?:xài|xai|dùng|dung)\s+(?:được|duoc|đc|dc))")),
            sign: start(&format!(r"(?:{never}|(?:chưa|chua)\s+(?:có|co|thấy|thay|bị|bi|nghe|hề|he))(?:\s+{link})*\s+{sign}\b{joined}*(?P<all>(?:\s+{tail}\b)*)")),
            several: start(&format!(r"{never}(?:\s+{link})*\s+{sign}\b(?:{joined}|\s+(?:{link}\s+)*{sign}\b)+(?P<all>(?:\s+{tail}\b)+)")),
            signs: word(sign),
            bare: Regex::new(&format!(r"(?i)^(?:{never}|(?:chưa|chua)\s+(?:có|co|thấy|thay|bị|bi|nghe))(?:\s+(?:{link}|{tail}|{polite}|cái|cai|vụ|vu|mấy|may|chuyện|đó|do|này|nay)\b)*(?:\s*$|\s+(?P<rest>giá|gia|chỉ|mà|ma|vẫn|van|nhưng|nhung)\b)")).expect("a bare no"),
            light: Regex::new(&format!(r"(?i)^\s*(?:(?:{polite}|hoàn toàn|hoan toan|thì|thi|nó|no|chỗ|cho|cái|cai|đó|do|này|nay|mà|ma|nhưng|rồi|roi)\b\s*)*$")).expect("nothing said before the no"),
            changed: Regex::new(r"(?i)\b(?:ơi|oi|em|anh|chị|ạ|bạn)\s+(?:có|co)\s*$").expect("a no that turns into a yes"),
            weakened: Regex::new(r"(?i)^\s+(?:lắm|lam|nhiều|nhieu|mấy|may|bằng|bang|như|nhu|hơn|hon|hẳn|han|nữa|nua|lúc|luc|khi|luôn|luon|thường|thuong|liên|lien|suốt|suot|quá|qua|rồi|roi|cho|bao|đáng|dang|đều|deu|nếu|neu|tới|toi|đến|den|trừ|tru|ngoài|ngoai|chỉ khi)\b").expect("a denial that says only partly"),
            weakened_after_all: Regex::new(r"(?i)^\s+(?:lắm|lam|nhiều|nhieu|mấy|may|bằng|bang|như|nhu|hơn|hon|hẳn|han|nữa|nua|lúc|luc|khi|đáng|dang|nếu|neu|trừ|tru|ngoài|ngoai)\b").expect("a denial that leaves something out"),
        }
    })
}

struct Reply {
    rest: String,
    signs: usize,
    about: Vec<String>,
    denied: bool,
    unclear: bool,
}

fn heard(text: &str) -> Reply {
    let grammar = grammar();
    let text: String = text.nfc().collect::<String>().split(' ').filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
    let mut reply = Reply { rest: String::with_capacity(text.len()), signs: 0, about: Vec::new(), denied: false, unclear: false };
    for clause in grammar.clause.find_iter(&text) {
        let clause = clause.as_str();
        let Some(first) = grammar.denial.find(clause) else { reply.rest.push_str(clause); continue; };
        if grammar.hedge.is_match(&clause[..first.start()]) { reply.unclear = true; reply.rest.push_str(clause); continue; }
        if grammar.question.is_match(&clause[..first.start()]) { reply.rest.push_str(clause); continue; }
        let mut from = 0;
        let mut said = 0;
        while let Some(no) = grammar.denial.find_at(clause, from) {
            let after = &clause[no.start()..];
            if let Some(idle) = grammar.idle.find(after) { let to = no.start() + idle.end(); reply.rest.push_str(&clause[from..to]); from = to; continue; }
            let denied = grammar.several.captures(after).or_else(|| grammar.sign.captures(after)).filter(|found| {
                let rest = &after[found[0].len()..];
                !if found["all"].is_empty() { &grammar.weakened } else { &grammar.weakened_after_all }.is_match(rest)
            });
            if let Some(found) = denied {
                reply.rest.push_str(&clause[from..no.start()]);
                said += grammar.signs.find_iter(&found[0]).filter(|sign| !matches!(sign.as_str().to_lowercase().as_str(), "sao" | "lạ" | "vấn đề" | "van de" | "bất thường" | "bat thuong")).count();
                reply.denied = true;
                from = no.start() + found[0].len();
                continue;
            }
            let bare = grammar.bare.captures(after).filter(|found| grammar.light.is_match(&clause[from..no.start()]) && !grammar.changed.is_match(&found[0]));
            if let Some(found) = bare {
                reply.rest.push_str(&clause[from..no.start()]);
                reply.denied = true;
                from = no.start() + found.name("rest").map_or(found[0].len(), |rest| rest.start());
                continue;
            }
            reply.unclear |= !after[no.len()..].trim().is_empty() || from == 0 && no.start() == 0;
            break;
        }
        if said > 0 { reply.about.push(clause.to_owned()); }
        reply.signs += said;
        reply.rest.push_str(&clause[from..]);
    }
    reply
}

pub(crate) fn still_said(text: &str) -> String { heard(text).rest }

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn signs_denied(text: &str) -> usize { heard(text).signs }

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn sign_clauses(text: &str) -> String { heard(text).about.join(". ") }

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn settles(text: &str, electric: bool) -> bool {
    static NORMAL: OnceLock<Regex> = OnceLock::new();
    static ADMITS: OnceLock<Regex> = OnceLock::new();
    static CHECKED: OnceLock<Regex> = OnceLock::new();
    static DRIPS: OnceLock<Regex> = OnceLock::new();
    let normal = NORMAL.get_or_init(|| Regex::new(r"(?i)\b(?:(?:chạy|xài|dùng|hoạt động|hoat dong|xai|dung) (?:bình thường|binh thuong|tốt|ngon|êm|ok)|bình thường|binh thuong|ổn(?: định)?|khô ráo(?: sạch sẽ)?|kho rao(?: sach se)?)\b").expect("nothing is wrong"));
    let admits = ADMITS.get_or_init(|| Regex::new(r"(?i)\b(?:có|co)(?:\s+(?:chứ|chu|đó|do|đấy|rồi|roi|hết|het|luôn|luon|chút|chut|xíu|xiu|một|mot|mấy|may|cái|cai|tí|ti|ạ|a|em|e|anh|chị|nha|nhé|bạn|shop))*\s*(?:[,.;:!?\n]|$)").expect("a yes"));
    let checked = CHECKED.get_or_init(|| Regex::new(r"(?i)\b(?:hoàn toàn|hoan toan|kiểm tra|kiem tra|check|(?:sờ|rờ|so|ro)(?: thử| thu)?(?: vô| vào| vo| vao)?|nó|coi thử|nhìn|thấy|ngửi|cắm(?: vô| vào)|cam (?:vo|vao)|thử|thu)\b").expect("the customer checked"));
    let drips = DRIPS.get_or_init(|| Regex::new(r"(?i)\b(?:(?:có |bị |chỉ |co |bi )*(?:nước |nuoc )?(?:rỉ|rịn|chảy|nhỏ giọt|nghẹt|nghet|ri|nho giot)(?: nước| nuoc)?(?: (?:ra|hoài|xuống|từng giọt|thôi|hoai|xuong|thoi))*)\b").expect("water where water belongs"));
    let reply = heard(text);
    if reply.unclear || admits.is_match(&reply.rest) { return false; }
    let asked = reply.rest.split([',', '.', ';', ':', '!', '?', '\n']).any(|clause| normal.is_match(clause) && grammar().denial.is_match(clause));
    if asked || !reply.denied && !normal.is_match(&reply.rest) { return false; }
    let rest = normal.replace_all(&without_subjects(&reply.rest), " ").into_owned();
    let rest = checked.replace_all(&rest, " ").into_owned();
    plain_electrical_swap(&if electric { rest } else { drips.replace_all(&rest, " ").into_owned() })
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn vague(text: &str) -> bool {
    static VAGUE: OnceLock<Regex> = OnceLock::new();
    VAGUE.get_or_init(|| Regex::new(concat!(r"(?i)^\s*(?:(?:dạ|da|à|ờ|cũng|cung|mình|minh|em|e|tôi|toi|tui|anh|chị|chi|nữa|chắc)\s+)*(?:không|khong|ko|k|hông|hong|hổng|hem|chưa|chua)\s+(?:biết|biet|rõ|ro|chắc|chac|để ý|de y|kiểm tra|kiem tra|xem|coi|thử|thu|dám|dam)",
        r"(?:\s+(?:đụng|sờ|dung|so|vô|vào|vo|vao|chắc|chac|rõ|được|duoc|đc|dc|nữa|nua|lắm|lam|luôn|luon|đâu|dau|thử|nó|no|kỹ|ky|em|anh|chị|bạn|ạ|a|nha))*\s*[.!?]*\s*$")).expect("an answer that says nothing")).is_match(&text.nfc().collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_doubt_is_settled_only_by_an_answer_that_is_understood_whole() {
        for said in ["không", "Không ạ", "k nóng k khét", "không, lỏng thôi", "ko có đâu e", "không có gì bất thường", "vẫn xài bình thường", "Không, thay 1 ổ cắm giá bao nhiêu", "không khét không tê tay", "không nóng khét gì hết", "Không nóng, không khét, tủ lạnh cắm vô chạy tốt",
            "khong nong khong khet gi het, gia bao nhieu", "mình kiểm tra rồi, không nóng không khét gì hết", "không khét, mà không xài được, thay bao nhiêu", "ổn mà", "không sao", "không có dấu hiệu nào hết", "không khét, 50k được không", "khong co van de gi", "không vẫn bình thường", "không khét, lúc nào qua thay được"] {
            assert!(settles(said, true), "{said}");
        }
        for said in ["có", "có đó", "Không có em ơi có", "thay vậy không", "không khét, không phải vậy", "không, có chứ", "nhưng có", "chưa", "không biết", "chắc không", "chắc là không khét đâu", "hình như không nóng", "lúc thì không khét", "nếu không cắm thì không khét", "hem bình thường", "hem có bình thường", "không có cái nào bình thường", "Vẫn ồn", "ồn thôi", "van on", "có bình thường không",
            "không nóng không khét, nước nhỏ vô", "không nóng không khét, mưa tạt vô", "không nóng không khét, đen thui rồi", "không nóng không khét, mà nứt lòi dây ra", "khong nong khong khet, no lua", "khong nong khong khet, cau dao cu nhay", "khong nong khong khet, bi am", "không nóng không khét, kêu rè rè",
            "không khét nhưng tê tay", "không khét lắm", "không nóng gì mấy", "không khét nữa", "không khét rồi", "không phải không khét", "không nó bị ẩm", "khong no bi am", "không em nóng", "không nóng, khét", "không nóng giật điện", "khong ro", "không dám đụng vô", "có khét không", "không bị vô nước nhiều", "hết khét rồi", "không còn khét",
            "không khét khi trời khô", "không khét trừ lúc mưa", "không nóng như hôm qua", "không ai nói không khét"] {
            assert!(!settles(said, true), "{said}");
        }
        assert!(settles("không khét không tê tay, có nước rỉ ra thôi", false) && !settles("không khét không tê tay, có nước rỉ ra thôi", true));
        assert!(!settles("không khét không giật, dây bị cháy", false) && !settles("không khét không giật, nước vô máy", false));
    }

    #[test]
    fn only_the_denied_part_of_a_message_is_set_aside() {
        for (said, rest) in [("Ổ cắm không khét, thay 1 cái", "Ổ cắm , thay 1 cái"), ("Bếp không có mùi gas gì, sửa vòi", "Bếp , sửa vòi"), ("ổ cắm không nóng hay khét gì, hư thôi", "ổ cắm , hư thôi")] { assert_eq!(still_said(said), rest); }
        for said in ["Ổ cắm không bị dính nước nhiều lắm", "Ổ cắm có sao không bị vô nước rồi", "o cam xai duoc khong bi dinh nuoc mua", "Bếp có mùi gas không", "Không biết sao nó khét", "Chắc không khét đâu", "ổ cắm không khét lắm"] { assert_eq!(still_said(said), said); }
        assert_eq!((signs_denied("không nóng không khét gì"), signs_denied("không sao"), signs_denied("ko nóng khét gì hết")), (2, 0, 2));
        assert_eq!(sign_clauses("Quạt không nóng, thay ổ cắm"), "Quạt không nóng");
    }

    #[test]
    fn a_vague_answer_is_told_apart_from_an_admission() {
        for said in ["Mình không chắc", "không biết nữa", "chưa kiểm tra", "Dạ em chưa dám đụng vô", "ko rõ"] { assert!(vague(said), "{said}"); }
        for said in ["sờ vô thấy tê tay", "bị vô nước", "không biết sao mà khét", "có", "không chắc, có mùi khét", "cháy đen rồi"] { assert!(!vague(said), "{said}"); }
    }
}
