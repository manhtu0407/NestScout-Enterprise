use std::sync::OnceLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

#[cfg(any(target_arch = "wasm32", test))]
use crate::job_measure::without_subjects;
#[cfg(any(target_arch = "wasm32", test))]
use crate::market_evidence::normalize;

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
    changed: Regex,
    alone: Regex,
    there: Regex,
    follows: Regex,
    lingers: Regex,
    weakened: Regex,
}

fn grammar() -> &'static Grammar {
    static GRAMMAR: OnceLock<Grammar> = OnceLock::new();
    GRAMMAR.get_or_init(|| {
        let never = "(?:tuyệt đối không|không|khong|khôg|khum|ko|kg|khg|kh|k|hông|hong|hổng|hem|hok|hk|chẳng|chang|chả|đâu (?:có|bị|thấy)|làm gì có)";
        let polite = "(?:dạ|da|vâng|vang|ạ|a|à|á|ah|e|em|anh|chị|chi|bạn|ban|ơi|oi|nha|nhé|nhe|nhen|hen|shop|ad|kael|mình|minh|tôi|toi|tui|cô|co|chú|bác|bac|cháu|thợ|tho|b|ad|á)";
        let link = "(?:hề|he|có|co|bị|bi|thấy|thay|nghe|ngửi|ngui|phát hiện|chỗ nào|cho nao|mùi|mui|gì|gi|j|dấu hiệu|dau hieu|hiện tượng|hien tuong|triệu chứng|trieu chung)";
        let tail = "(?:gì|gi|j|đâu|dau|nào|nao|hết|het|cả|ca|trơn|trọi|bao giờ|bao gio)";
        let sign = concat!("(?:nóng(?: ran| lên)?|nong|khét(?: lẹt)?|khet|cháy(?: (?:đen|xém|sém|khét))?|chay(?: (?:den|xem|khet))?|(?:tóe|toé|toe|tia|xẹt|xet|nẹt|net|ra|đánh|bén|ben|phát|phat)(?: tia)? (?:lửa|lua)|lửa|lua",
            "|xẹt(?: điện)?|nẹt|(?:giật|giựt)(?: (?:điện|tê tay|tê))?|(?:giat|giut)(?: (?:dien|te tay))?|tê(?: (?:tay|tê|rần|chân))?|te(?: tay)|(?:rò|rỉ|hở|chạm|chập|nhiễm)(?: rỉ)? (?:điện|gas|ga|mạch)|(?:ro|ri|ho|cham|chap|nhiem)(?: ri)? (?:dien|gas|ga|mach)",
            "|(?:(?:dính|vô|vào|ngấm|thấm|tạt|ướt|đọng) )?(?:nước mưa|nước|mưa)|(?:(?:dinh|vo|vao|ngam|tham|tat|uot|dong) )?(?:nuoc mua|nuoc)|ướt|uot|ẩm(?: ướt)?|am uot|khói|khoi|gas|ga|nổ(?: lốp bốp| lẹt đẹt)?|xém|sém|rơi|rớt|lạ|bất thường|bat thuong|vấn đề|van de|sao)");
        let or = format!(r"hay\s+(?:{link}\s+)?(?:khét|khet|nóng|nong|tê tay|te tay|ẩm|ướt|uot|cháy|rò điện)\s+(?:gì|gi|đâu|dau|nào|nao)|hay\s+(?:khói|khoi|tia lửa|tia lua|(?:khét|khet|nóng|nong|ẩm|ướt|uot)\s*$)");
        let joined = format!(r"(?:\s+(?:{or}|(?:(?:(?:hay|hoặc|hoac|và|va|cũng|cung)\s+)?{never}\s+(?:{link}\s+)*|(?:hoặc|hoac)\s+(?:(?:mùi|mui)\s+)?){sign})\b)");
        let word = |body: &str| Regex::new(&format!(r"(?i)\b{body}\b")).expect("a way of saying no");
        let loose = |body: &str| Regex::new(&format!(r"(?i)(?:^|\s){body}(?:\s|$)")).expect("a guess");
        let start = |body: &str| Regex::new(&format!(r"(?i)^{body}\b")).expect("a way of saying no");
        Grammar {
            clause: Regex::new(r"[^,.;:!?\n]+|[,.;:!?\n]+").expect("parts of a sentence"),
            denial: word(&format!("(?:{never}|chưa|chua|có đâu)")),
            question: word(r"(?:có|co|được|duoc|đc|dc)"),
            hedge: loose(r"(?:chắc (?:là|không|ko|hông|cũng)|chac (?:la|khong|ko|hong|cung)|hình như|hinh nhu|có lẽ|co le|hên xui|hen xui|nghĩ|nghi|đoán|doan|nếu|neu|lúc|luc|khi|đôi|thỉnh|thinh|hồi|hoi truoc|trước|truoc|hôm|hom|giờ|gio|(?:ban|cả|ca|mấy|may|mỗi|moi) (?:ngày|ngay)|đêm|dem|bữa|sao|phải|phai|tưởng|tuong|ai|sợ|so|(?:tay|mở|mo|bật|bat|nước|nuoc|xài|xai|dùng|dung|tắm|tam)(?:\s+\p{L}+)*\s+(?:thì|thi)|mang|đeo|dép|dep|khóa|khoá|khoa|cúp|cup|tắt|tat|ngắt|ngat|rút|rut|(?:chắc|chac|ở|từ|biết|biet|tự nhiên|tu nhien)\s*$)"),
            idle: start(&format!(r"{never}\s+(?:cần|can|gấp|gap|vội|voi|(?:xài|xai|dùng|dung)\s+(?:được|duoc|đc|dc))")),
            sign: start(&format!(r"(?:{never}|(?:chưa|chua)\s+(?:có|co|thấy|thay|bị|bi|nghe|hề|he))(?:\s+{link})*\s+{sign}\b{joined}*(?:\s+{tail}\b)*")),
            several: start(&format!(r"{never}(?:\s+{link})*\s+{sign}\b(?:{joined}|\s+(?:{link}\s+)*{sign}\b)+\s+(?:gì|gi|đâu|dau|nào|nao)\b(?:\s+{tail}\b)*")),
            signs: word(sign),
            bare: Regex::new(&format!(r"(?i)^(?:{never}|(?:chưa|chua)\s+(?:có|co|thấy|thay|bị|bi|nghe|bao giờ|bao gio)|(?:có|co) đâu)(?:\s+(?:{link}|{tail}|{polite}|luôn|luon|cái|cai|vụ|vu|mấy|may|các|cac|chuyện|đó|do|này|nay|vậy|vay|đặc biệt|dac biet|nguy hiểm|nguy hiem|như vậy)\b)*(?:\s*$|\s+(?P<rest>giá|gia|chỉ|mà|ma|vẫn|van|nhưng|nhung)\b)")).expect("a bare no"),
            changed: Regex::new(r"(?i)\b(?:ơi|oi|em|anh|chị|ạ|bạn)\s+(?:có|co)\s*$").expect("a no that turns into a yes"),
            alone: Regex::new(r"(?i)^\s*(?:(?:dạ|da|vâng|vang|à|ờ|em|e|anh|chị|mình|minh|tôi|tui|hoàn toàn|hoan toan|mà|ma|nhưng|nhung)\b\s*)*$").expect("nothing said before the no"),
            there: Regex::new(r"(?i)^\s*(?:(?:dạ|da|em|e|mình|minh)\s+)*(?:nó|no|(?:chỗ|cho|cái|cai|ổ|o)\s+(?:đó|do|này|nay))\s*$").expect("the place that was asked about"),
            follows: Regex::new(&format!(r"(?i)^\s*(?:$|(?:{never}|{polite}|luôn(?: á| nha| ạ)?\s*$|mà|ma|nhưng|nhung|và|va|với|cũng|cung|chỉ|vẫn|van|hay|hoặc|hoac|thay|sửa|sua|lắp|lap|gắn|đổi|doi|làm|giá|gia|xin|báo|hỏi|cần|can|muốn|muon|cho|nên|nen|vì|do|tại|nó|hư|(?:(?:bị|bi) )?(?:lỏng|long|rơ|cũ|hư))(?:\s|$))")).expect("what may come after a whole denial"),
            lingers: Regex::new(r"(?i)\b(?:bị|bi|có|co)(?:\s+(?:nha|nhé|nhe|đó|do|đấy|á|a|à|ạ|hoài|hoai|miết|miet|liền|lien|luôn|luon|rồi|roi|thôi|thoi|hết|het|chứ|chu|nữa|nua|lại|lai|em|anh|chị|chi|shop|hôm|hom|hồi|bữa|qua|trước|truoc|(?:[0-9]+|một|mot|hai|mấy|may|vài|vai)\s+(?:lần|lan|bữa|bua|hôm|hom)))*\s*(?:[,.;:!?\n]|$)|\b(?:mới|moi|cũng|cung|vẫn|van) (?:vậy|vay)\b|\bhơi hơi\b|\bhoi hoi thoi\b|\b(?:lâu lâu|lau lau|đôi khi|doi khi|đôi lúc|doi luc|thỉnh thoảng|thinh thoang|thi thoảng|thi thoang|(?:giờ|gio|nay|mới|moi|đã|da|tự|tu) (?:hết|het)|(?:hết|het) (?:rồi|roi)|(?:mới|moi|kia) (?:bị|bi)|(?:bị|bi) (?:rồi|roi|thôi|thoi|hôm|hom|hồi)|nhẹ thôi|nhe thoi|(?:ngoại |ngoai )?(?:trừ|tru) (?:lúc|luc|khi|ra|phi|cái|cai|chỗ|cho|hồi|những|nhung)|(?:chắc|chac) (?:vậy|vay)|(?:để|de) (?:em |mình |minh )?(?:xem|coi|kiểm tra|kiem tra)|ít thôi|it thoi)\b").expect("a sign that still comes and goes"),
            weakened: Regex::new(r"(?i)^\s*(?:ban (?:ngày|ngay|đêm|dem|trưa|trua)|(?:vì|vi|do|tại|tai|nhờ|nho)\s.*\b(?:tắt|tat|khóa|khoá|khoa|cúp|cup|ngắt|ngat|rút|rut|đóng|dong)|hay (?:là )?sao|cho (?:lắm|lam|mấy|may)|mà (?:sao|thì))\b").expect("a denial taken back at once"),
        }
    })
}

struct Reply {
    rest: String,
    signs: usize,
    about: Vec<String>,
    denied: bool,
}

fn heard(text: &str) -> Reply {
    let grammar = grammar();
    let text: String = text.nfc().collect::<String>().split(' ').filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
    let mut reply = Reply { rest: String::with_capacity(text.len()), signs: 0, about: Vec::new(), denied: false };
    for clause in grammar.clause.find_iter(&text) {
        let clause = clause.as_str();
        let Some(first) = grammar.denial.find(clause) else { reply.rest.push_str(clause); continue; };
        let before = &clause[..first.start()];
        if grammar.hedge.is_match(before) || grammar.question.is_match(before) { reply.rest.push_str(clause); continue; }
        let mut from = 0;
        let mut said = 0;
        while let Some(no) = grammar.denial.find_at(clause, from) {
            let after = &clause[no.start()..];
            if let Some(idle) = grammar.idle.find(after) { let to = no.start() + idle.end(); reply.rest.push_str(&clause[from..to]); from = to; continue; }
            let denied = grammar.several.captures(after).or_else(|| grammar.sign.captures(after)).filter(|found| {
                let rest = &after[found[0].len()..];
                grammar.follows.is_match(rest) && !grammar.weakened.is_match(rest)
            });
            if let Some(found) = denied {
                reply.rest.push_str(&clause[from..no.start()]);
                said += grammar.signs.find_iter(&found[0]).filter(|sign| !matches!(sign.as_str().to_lowercase().as_str(), "sao" | "lạ" | "vấn đề" | "van de" | "bất thường" | "bat thuong")).count();
                reply.denied = true;
                from = no.start() + found[0].len();
                continue;
            }
            let bare = grammar.bare.captures(after).filter(|found| (grammar.alone.is_match(before) || grammar.there.is_match(before) && found[0].split(' ').nth(1).is_some_and(|word| matches!(word.to_lowercase().as_str(), "có" | "co" | "bị" | "bi" | "thấy" | "sao" | "hề"))) && !grammar.changed.is_match(&found[0]));
            if let Some(found) = bare {
                reply.rest.push_str(&clause[from..no.start()]);
                reply.denied = true;
                from = no.start() + found.name("rest").map_or(found[0].len(), |rest| rest.start());
                continue;
            }
            break;
        }
        if said > 0 { reply.about.push(clause.to_owned()); }
        reply.signs += said;
        reply.rest.push_str(&clause[from..]);
    }
    if grammar.lingers.is_match(&reply.rest) { reply.rest = text; }
    reply
}

pub(crate) fn still_said(text: &str) -> String { heard(text).rest }

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn signs_denied(text: &str) -> usize { heard(text).signs }

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn sign_clauses(text: &str) -> String { heard(text).about.join(". ") }

#[cfg(any(target_arch = "wasm32", test))]
struct Harmless {
    normal: Regex,
    singled: Regex,
    phrases: Regex,
    drips: Regex,
    wonders: Regex,
    prices: Regex,
    words: Regex,
}

#[cfg(any(target_arch = "wasm32", test))]
fn harmless() -> &'static Harmless {
    static HARMLESS: OnceLock<Harmless> = OnceLock::new();
    HARMLESS.get_or_init(|| {
        let phrases = [
            r"(?:hết|het)\s+(?:bao nhiêu|bao nhieu|nhiêu|nhieu|nhiu|bn)",
            r"tham khảo|tham khao|(?:báo|bao|hỏi|hoi|xin|biết|biet)\s+(?:giá|gia)|(?:giá|gia)\s+(?:đi|di|khoảng|khoang|tầm|tam)|tiền công|tien cong|tổng cộng|tong cong",
            r"(?:bao nhiêu|bao nhieu|nhiêu|nhiu)\s+(?:vậy|vay|thế|nhỉ|ta)|chi phí|chi phi|(?:khoảng|khoang|tầm|tam)\s+(?:bao nhiêu|bao nhieu|nhiêu|nhiu)|(?:cảm|cám|cam) (?:ơn|on)|thanks",
            r"(?:ở|o)\s+(?:quận|quan|q|phường|phuong|p)\s?[0-9]{1,2}|(?:thay|làm|lam)\s+(?:mới|giúp|gium|giùm|đi|di)|(?:xài|xai|dùng|dung)\s+(?:cũng\s+)?(?:lâu|lau)\s+(?:(?:năm|nam|ngày|ngay)(?:\s+(?:rồi|roi))?|rồi|roi)",
            r"(?:sao|chi)\s+(?:vậy|vay|thế)",
            r"(?:giá|gia)\s+(?:sao|cả|ca|thế nào|the nao)",
            r"(?:lúc|luc|khi)\s+(?:nào|nao)",
            r"(?:(?:tại|do|vì|nó|bị|bi|hơi|hoi|là|la)\s+)*(?:rơ|lỏng(?: lẻo)?|long(?: leo)?|lung lay|cũ|hỏng|hư|không chặt|khong chat)(?:\s+(?:chân|chan|ra|quá|qua|rồi|roi|xíu|xiu))*",
            r"(?:không|khong|ko|k|hông|hong|hổng)\s+(?:(?:cần|can)(?: (?:gấp|gap))?|gấp|gap|vội|voi|(?:xài|xai|dùng|dung)(?: (?:được|duoc|đc|dc)(?: (?:nữa|nua))?)?)",
            r"(?:khóa|khoá|khoa)\s+(?:cầu dao|cau dao)(?:\s+(?:rồi|roi))?\s+(?:sửa|sua|thay|giá|gia)",
            r"(?:kiểm tra|kiem tra|check|coi|xem)(?:\s+(?:thử|thu|kỹ|ky|lại|lai|hết|het))*\s+(?:rồi|roi)",
            r"(?:sờ|rờ|so|ro|ngửi|ngui|nhìn|nhin|coi)(?:\s+(?:thử|thu|vô|vào|vo|vao))+|(?:cắm|ghim)\s+(?:vô|vào)|cam\s+(?:vo|vao)|hoàn toàn|hoan toan",
            r"(?:được|duoc|đc|dc)\s+(?:không|khong|ko|k|hông|hong)",
            r"(?:cái|cai|loại|loai|bộ|bo)\s+(?:mới|moi)|(?:ổ|o|cái|cai)\s+(?:này|nay|đó|do)",
            r"(?:sáng|trưa|chiều|chieu|tối|mai)(?:\s+(?:nay|mai))?\s+(?:qua|tới|thay|sửa|làm)|(?:qua|tới)\s+(?:thay|sửa|làm|liền|ngay|coi|xem)",
            r"[0-9]{1,3}(?:[.,][0-9]{3})*(?:\s?(?:k|tr|triệu|trieu|ngàn|nghìn))?",
        ].join("|");
        let words = "ok|oke|cắm|dạ|da|vâng|vang|ạ|a|à|á|ah|e|em|anh|chị|chi|bạn|ban|b|ơi|oi|nha|nhé|nhe|nhen|hen|shop|ad|kael|mình|minh|m|tôi|tui|cô|chú|bác|bac|cháu|thợ|tho|thay|sửa|sua|lắp|lap|gắn|đổi|doi|làm|giá|gia|bao|nhiêu|nhieu|nhiu|bn|tiền|tien|cái|cai|ổ|chiếc|bộ|một|mot|hai|ba|bốn|chỗ|cho|đó|do|này|nay|nó|mà|ma|nhưng|nhung|và|va|với|voi|thì|thi|là|vẫn|van|cũng|cung|chỉ|thôi|thoi|giùm|gium|dùm|dum|giúp|giup|cần|can|muốn|muon|nên|nen|rồi|roi|mọi thứ|moi thu|đi|di|hỏi|hoi|được|duoc|dc|đc";
        Harmless {
            normal: Regex::new(r"(?i)\b(?:(?:chạy|xài|dùng|hoạt động|hoat dong|xai|dung) (?:bình thường|binh thuong|tốt|ngon|êm|ok|bt)|(?:vẫn|van) (?:ok|bt)|(?:bình thường|binh thuong)(?: (?:hết|het))?|bt|ổn(?: định)?|an toàn|an toan|khô ráo(?: sạch sẽ)?|kho rao(?: sach se)?)\b").expect("nothing is wrong"),
            singled: Regex::new(r"(?i)\b(?:(?:cắm|ghim|cam) (?:vô|vào|vo|vao)(?: (?:thôi|thoi))?\s*(?:[,.;:!?\n]|$)|do (?:nhieu )?(?:roi|do)\b|(?:hai|ba|mấy) cái này\b|(?:chỉ|chi|mỗi|moi)\s+(?:(?:có|co|mỗi|moi|ở|o)\s+)*(?:cái|cai|chỗ|ổ|một|mot|hai|ba|(?:o|chỗ|cho) (?:nay|do))\b|(?:lúc|luc)\s+(?:nào|nao)\s+(?:cũng|cung)\b|(?:[0-9]+|một|hai|ba)\s+ổ\s+(?:này|đó)\b|(?:chỉ|chi|mỗi)\s+[0-9]+\s|(?:[0-9]+|một|mot|hai|ba)\s+(?:chỗ|cho)\b|(?:vẫn|van|nhưng|nhung|cũng|cung)(?:\s+(?:là|mà|la|ma))*\s*(?:[,.;:!?\n]|$)|(?:cái|cai|chỗ|cho|ổ)(?:\s+(?:này|nay|đó|do|kia))?\s+(?:thôi|thoi)\b)|\b(?:van|moi)\s+thay\s*(?:[,.;:!?\n]|$)").expect("one place that has it, or a sign seen again"),
            phrases: Regex::new(&format!(r"(?i)\b(?:{phrases})\b")).expect("things that say nothing about a danger"),
            drips: Regex::new(r"(?i)\b(?:có |co |bị |bi |chỉ |chi )*(?:(?:nước|nuoc) (?:rỉ|rịn|chảy|nhỏ giọt|ri|chay|nho giot)|(?:rỉ|rịn|chảy|ri|chay) (?:nước|nuoc)|nhỏ giọt|nho giot|nghẹt|nghet)(?: (?:ra|hoài|xuống|từng giọt|thôi|hoai|xuong|thoi))*\b").expect("water where water belongs"),
            wonders: Regex::new(r"(?i)\b(?:không|khong|ko|k|hông|hong|chưa)(?:\s+[^\s,.;:!?]+){1,2}\s+(?:(?:không|khong|ko|k|hông|hong|hok|hen|hén|hé|heng)(?:\s+(?:em|e|anh|a|chị|chi|bạn|ban|shop|ta|vậy|vay))*|a\s+(?:em|anh|chi|ban|shop))\s*(?:[,.;:!?\n]|$)|\b(?:à|hả|hở|nhỉ|chứ)(?:\s+(?:em|e|anh|chị|bạn|shop|ta))*\s*(?:[,.;:!?\n]|$)|(?:^|[,.;])\s*(?:mà |nhưng |chỉ )?(?:cái|cai|chỗ|cho|ổ|o)\s+(?:này|nay|đó|do)(?:\s+(?:thì|thi))?\s*(?:[,.;:!?\n]|$)").expect("asked to be reassured, or pointed at one place"),
            prices: Regex::new(r"(?i)\b(?:giá|gia|nhiêu|nhieu|nhiu|bn|tiền|tien|(?:được|duoc|đc|dc) (?:không|khong|ko|k|hông)|(?:lúc|luc|khi) (?:nào|nao))\b").expect("asked about the work"),
            words: Regex::new(&format!(r"(?i)^(?:(?:{words})(?:\s+|$))*$")).expect("words that say nothing"),
        }
    })
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn settles(text: &str, electric: bool) -> bool {
    let harmless = harmless();
    let reply = heard(text);
    let asked = text.split_inclusive('?').filter_map(|part| part.strip_suffix('?')).any(|part| !harmless.prices.is_match(part.rsplit([',', '.', ';', '!', '\n']).next().unwrap_or_default()));
    if asked || harmless.wonders.is_match(text) || harmless.singled.is_match(&reply.rest) || !reply.denied && !harmless.normal.is_match(&reply.rest) { return false; }
    let rest = harmless.normal.replace_all(&reply.rest, " ").into_owned();
    let rest = if electric { rest } else { harmless.drips.replace_all(&rest, " ").into_owned() };
    let rest = without_subjects(&harmless.phrases.replace_all(&rest, " "));
    let words = rest.split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
    harmless.words.is_match(&words)
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn beside_shut_water(text: &str) -> Option<String> {
    static SAFE: OnceLock<Regex> = OnceLock::new();
    let safe = SAFE.get_or_init(|| {
        let lead = "(?:da|minh|em|e|toi|tui|anh|chi|co|vua|moi|thi|va|ma|con|roi|nha|may|cac|cai|cho|gan do)";
        let close = "(?: (?:roi|xong|luon|het|nha|nhe|a|ban|em|shop))*";
        let shut = format!("(?:khoa|tat|dong|van) (?:cai )?(?:van|nuoc)(?: (?:nuoc|tong|duoi bon|lai|chat|ngoai))*{close}|van(?: (?:nuoc|tong))?(?: (?:da|minh|duoc))* (?:khoa|tat|dong)(?: (?:lai|chat))*{close}");
        let dry = format!("(?:o dien|o cam|day dien|cau dao|tu dien)(?: (?:do|gan do|ke ben|ben canh|duoi bon|thi|van|deu|con|cung))*(?: kho(?: rao)?(?: sach se)?| (?:khong|ko|k|hong|hem|hok)(?: (?:bi|co|he))? (?:uot|dinh nuoc|vo nuoc|sao)(?: gi)?| binh thuong| an toan){close}");
        Regex::new(&format!("^(?:(?:{lead} )*(?:{shut}|{dry})(?: |$))+$")).expect("water shut off and dry sockets")
    });
    let plain = |clause: &str| normalize(clause).split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
    let (aside, kept): (Vec<&str>, Vec<&str>) = text.split_inclusive([',', '.', ';', '!', '\n']).partition(|clause| safe.is_match(&plain(clause)));
    (!aside.is_empty()).then(|| kept.concat())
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
        for said in ["không", "Không ạ", "k nóng k khét", "không, lỏng thôi", "đâu có", "đâu có khét", "có đâu", "không có luôn á", "vẫn ok", "không, an toàn", "Nó không có gì", "chỗ đó không có gì hết", "không, khi nào qua thay được?", "không, bao nhiêu vậy", "không, chi phí khoảng bao nhiêu", "không, cảm ơn shop", "không sao ạ", "khong sao a", "không khét, thay được không em", "không, em ở quận 7", "không, làm đi em", "không, mình muốn thay mới", "không, bị rơ thôi", "không, xài lâu năm rồi", "không khét hay nóng", "khong khet gi het, cho em tham khao gia di", "không, báo giá giùm em", "không nóng không khét chỉ bị lỏng", "ko có đâu e", "không có gì bất thường", "vẫn xài bình thường", "Không, thay 1 ổ cắm giá bao nhiêu", "không khét không tê tay", "không nóng khét gì hết", "Không nóng, không khét, tủ lạnh cắm vô chạy tốt",
            "khong nong khong khet gi het, gia bao nhieu", "mình kiểm tra rồi, không nóng không khét gì hết", "không khét, mà không xài được, thay bao nhiêu", "ổn mà", "không sao", "không có dấu hiệu nào hết", "không khét, 50k được không", "khong co van de gi", "không vẫn bình thường", "không khét, lúc nào qua thay được"] {
            assert!(settles(said, true), "{said}");
        }
        for said in ["Cái này không, cái kia bị", "Ổ dưới không, ổ trên bị", "không, lâu lâu mới bị", "không, đôi khi thôi", "lúc bình thường, lúc bị", "không, cắm vô mới bị", "không nóng, hơi hơi thôi", "không, bị ít thôi", "không, mới bị hôm qua", "không, giờ hết rồi", "Không, để em kiểm tra lại đã", "không, chắc vậy", "Mai qua không em?", "Không sao à em?", "không sao hông em", "Không giật không em", "khong nguy hiem a em", "khong, nhe thoi", "không sao hen em", "Không sao à", "Không khét à?", "An toàn à em?", "khong sao a em?", "Không sao hả em", "Cái đó không em", "Cái này thì không", "không, chỗ này", "không nóng, chỉ cắm vô thôi", "khong khet, do nhieu roi", "Không, hai cái này", "cái này không, cái đó thì", "không khét nhưng cũng", "không nóng, xài lâu", "không khét vì khóa bình rồi", "thay cái mới không em", "An toàn không em?", "Bình thường không em?", "200k không em?", "Cái này không?", "An toàn hả em?", "khong, toi thoi", "khong, toi qua thoi", "khong khet, ma la lam", "không, qua rồi", "không, chỉ 2 chỗ", "không, chỉ hai ổ", "khong, chi o nay", "không, lúc nào cũng", "không, nhưng vẫn là", "không, nhưng nó vẫn", "không khét, tắt cầu dao rồi", "không khét vì cúp điện rồi", "không, chỉ cái này thôi", "không, một chỗ thôi", "không có, mà vẫn thấy", "khong, cai kia bi",
            "không khét và bị tê tay", "không giật và có mùi khét", "không nóng hay bị giật tê tay", "không khét thì phải", "không khét hay sao đó", "không khét sao được", "không khét ban ngày", "giờ không khét", "không khét cả ngày, tối mới bị", "không khét ướt hết", "khong khet, bi ro", "Từ đâu có mùi khét", "không khét cho lắm",
            "có", "có đó", "không khét, chỉ gas", "khong co, ma van thay", "binh thuong, van thay", "khong, co", "khong co, co chu", "Không có em ơi có", "thay vậy không", "không khét, không phải vậy", "không, có chứ", "nhưng có", "chưa", "không biết", "chắc không", "chắc là không khét đâu", "hình như không nóng", "lúc thì không khét", "nếu không cắm thì không khét", "hem bình thường", "hem có bình thường", "không có cái nào bình thường", "Vẫn ồn", "ồn thôi", "van on", "có bình thường không",
            "không nóng không khét, nước nhỏ vô", "không nóng không khét, mưa tạt vô", "không nóng không khét, đen thui rồi", "không nóng không khét, mà nứt lòi dây ra", "khong nong khong khet, no lua", "khong nong khong khet, cau dao cu nhay", "khong nong khong khet, bi am", "không nóng không khét, kêu rè rè",
            "không khét nhưng tê tay", "không khét lắm", "không nóng gì mấy", "không khét nữa", "không khét rồi", "không phải không khét", "không nó bị ẩm", "khong no bi am", "không em nóng", "không nóng, khét", "không nóng giật điện", "khong ro", "không dám đụng vô", "có khét không", "không bị vô nước nhiều", "hết khét rồi", "không còn khét",
            "không khét khi trời khô", "không khét trừ lúc mưa", "không nóng như hôm qua", "không ai nói không khét"] {
            assert!(!settles(said, true), "{said}");
        }
        assert!(settles("không khét không tê tay, có nước rỉ ra thôi", false) && !settles("không khét không tê tay, có nước rỉ ra thôi", true));
        for said in ["Không khét, phích cắm chảy ra", "không khét, bị chảy nhựa", "không, bị rỉ thôi", "không khét, nghe gas", "không khét, gas ra ít thôi", "không, mở van mới bị"] { assert!(!settles(said, false), "{said}"); }
        assert!(!settles("không khét không giật, dây bị cháy", false) && !settles("không khét không giật, nước vô máy", false));
    }

    #[test]
    fn water_shut_off_and_a_dry_socket_are_set_aside_only_as_whole_clauses() {
        for (said, rest) in [("hông có, mình khóa van rồi, ổ điện khô ráo", "hông có,"), ("không có gì hết, khóa nước tổng rồi mà ổ cắm vẫn khô", "không có gì hết,"), ("Van tổng khóa rồi, ổ điện không bị ướt nha. Không khét", " Không khét")] {
            assert_eq!(beside_shut_water(said).as_deref(), Some(rest), "{said}");
        }
        for said in ["không khét vì khóa van rồi", "không, khóa van gas rồi", "không, ổ điện khô nhưng rè rè", "không, ổ điện bị ướt", "không, chưa khóa van", "không"] { assert_eq!(beside_shut_water(said), None, "{said}"); }
    }

    #[test]
    fn only_the_denied_part_of_a_message_is_set_aside() {
        for (said, rest) in [("Ổ cắm không khét, thay 1 cái", "Ổ cắm , thay 1 cái"), ("Bếp không có mùi gas gì, sửa vòi", "Bếp , sửa vòi"), ("ổ cắm không nóng hay khét gì, hư thôi", "ổ cắm , hư thôi"), ("Bếp không ra lửa và có mùi gas", "Bếp  và có mùi gas"), ("vòi không có nước và bị giật điện", "vòi  và bị giật điện"), ("may khong nong hay bi giat", "may  hay bi giat"), ("Bếp không có mùi gas, vòi bị rỉ nước, có 1 cái", "Bếp , vòi bị rỉ nước, có 1 cái"), ("Ổ cắm thì không khét", "Ổ cắm thì "), ("Ổ cắm không nóng bị lỏng chân", "Ổ cắm  bị lỏng chân"), ("Ổ cắm xài lâu ngày không khét", "Ổ cắm xài lâu ngày "), ("Máy không nóng hoặc có mùi khét", "Máy  hoặc có mùi khét"), ("Bếp không ra lửa hay có mùi gas", "Bếp  hay có mùi gas"), ("ổ cắm không khét cũng bị tê tay", "ổ cắm  cũng bị tê tay")] { assert_eq!(still_said(said), rest); }
        for said in ["Ổ cắm không bị dính nước nhiều lắm", "Ổ cắm có sao không bị vô nước rồi", "o cam xai duoc khong bi dinh nuoc mua", "Bếp có mùi gas không", "Không biết sao nó khét", "Chắc không khét đâu", "ổ cắm không khét lắm", "Ổ cắm không khét thì phải", "Ổ cắm không khét ban ngày", "Ổ cắm này không khét, cái kia bị", "Ổ cắm không nóng, lâu lâu mới bị", "Ổ cắm không khét, hơi hơi thôi", "Ổ cắm này không khét, cái kia thì có", "Ổ cắm không khét, hôm qua có, thay 1 cái", "Ổ cắm không khét, giờ hết rồi", "Ổ cắm không khét, hết rồi", "Bếp không có mùi gas, trừ lúc nấu", "voi sen khong giat, tru luc bat binh", "Vòi sen mang dép thì không giật", "Khóa van rồi không có mùi gas", "Tự nhiên đâu có mùi gas", "Vòi sen không giật, hôm qua bị 1 lần", "Vòi sen không giật, vợ em tắm thì có nha", "bep khong co mui gas, hom qua co nha", "Ổ cắm không nóng, tối mới vậy", "Bếp không có mùi gas vì khóa bình rồi", "Vòi sen mở nước lạnh thì không giật", "Vòi sen tay khô thì không giật", "Ổ cắm không khét, mới bị hôm qua", "Ổ cắm không khét, để em xem lại", "Vòi sen đi dép không giật"] { assert_eq!(still_said(said), said); }
        assert_eq!((signs_denied("không nóng không khét gì"), signs_denied("không sao"), signs_denied("ko nóng khét gì hết")), (2, 0, 2));
        assert_eq!(sign_clauses("Quạt không nóng, thay ổ cắm"), "Quạt không nóng");
    }

    #[test]
    fn a_vague_answer_is_told_apart_from_an_admission() {
        for said in ["Mình không chắc", "không biết nữa", "chưa kiểm tra", "Dạ em chưa dám đụng vô", "ko rõ"] { assert!(vague(said), "{said}"); }
        for said in ["sờ vô thấy tê tay", "bị vô nước", "không biết sao mà khét", "có", "không chắc, có mùi khét", "cháy đen rồi"] { assert!(!vague(said), "{said}"); }
    }
}
