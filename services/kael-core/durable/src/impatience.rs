use std::sync::OnceLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

use crate::job_measure::written;
use crate::market_evidence::normalize;

const FILLERS: &str = "thoi di luon nha nhe nhen hen a ah ha hi nhi vay z the ma thi la roi day nay nua cu da vang ok oke u um uh ua oi ne anh chi em minh toi t ban shop kael ad lam giup gium dum voi xin cung no gap lien nhanh som please ok just";

#[derive(Debug, Default, PartialEq)]
pub(crate) struct Heard {
    pub enough: bool,
    pub unsure: bool,
    pub pushes: bool,
    pub told: String,
}

struct Speech {
    clause: Regex,
    declines: Regex,
    done: Regex,
    unknown: Regex,
    push: Regex,
    price: Regex,
    time: Regex,
}

fn speech() -> &'static Speech {
    static SPEECH: OnceLock<Speech> = OnceLock::new();
    SPEECH.get_or_init(|| {
        let who = "(?:can|phai|co|nen|ma|kael|ban|em|anh|chi|shop|minh|toi|t|cu|bi|them|nua|gi)";
        let never = "(?:khong|ko|k|hong|hok|khum|hem)";
        let tail = "(?: (?:han|nhieux?|nua|lam|hoai|them|vong vo|gi|chi|het|qua|toi|minh|em|anh))*";
        Speech {
            clause: Regex::new(r"(?i)[,.;:!?\n]+|\b(?:mà|nhưng|nhung|còn|ma|but)\b").expect("where a sentence turns"),
            declines: Regex::new(&format!(r"\b(?:(?:khoi|dung|bot|mien|ngung|{never} (?:can|muon|thich)) (?:{who} ){{0,3}}?hoi{tail}|thoi (?:{who} ){{0,1}}?hoi (?:nhieux?|nua|lam|hoai){tail}|{never} hoi (?:nua|them|nhieux?){tail}|hoi (?:nhieux?|lam) (?:qua|the|vay|ghe|du)|hoi hoai|sao (?:\w+ ){{0,3}}?hoi (?:nhieux?|hoai|lam)(?: (?:qua|the|vay))*|(?:no more|stop(?: asking)?|enough)(?: \w+)? (?:questions?|asking))\b")).expect("no more questions"),
            done: Regex::new(r"\b(?:(?:nhieu do|bay nhieu(?: do)?|vay|the|nhu (?:vay|the)) (?:la )?du(?: roi)?|(?:chi )?biet (?:co )?(?:vay|the|nhieu do|bay nhieu) thoi)\b").expect("that is all"),
            unknown: Regex::new(&format!(r"\b(?:(?:de |cho )?tho (?:\w+ ){{0,4}}?(?:moi|se|thi) (?:biet|ro)(?: (?:duoc|dc|chu|ma|chinh xac))*|(?:{never}|chua|chang|dau co) (?:(?:he|co|cung|thay|the|duoc|dc|de y) )?(?:biet|ro|ranh|chac)(?: (?:chan|lam|dau|gi|duoc|dc|het|sao|tai sao|bi gi))*|(?:cung )?chiu(?: (?:thoi|luon|roi|that|chet))*$|(?:no idea|not sure|(?:i )?don t know))\b")).expect("the customer does not know"),
            push: Regex::new(r"\b(?:(?:(?:keu|goi|cho|dieu|nho|gui|dat|phai|kiem|tim) (?:(?:giup|gium|dum|luon|toi|minh|em|dai|lien|ngay|them|1|mot) )*)?tho (?:(?:cua|ben|minh|cu|thi) ){0,2}?(?:toi|den|qua|ghe|xuong|len|coi|xem)(?: (?:nha|coi|xem|kiem tra|lam|sua|luon|ngay|lien|di|cho|giup|gium|dum|minh|em|toi|som|nhanh|duoc|dc|dk|khong|ko|k|hong|chua))*|(?:keu|goi|dieu|dat|tim|kiem) (?:(?:giup|gium|dum|luon|toi|minh|em) )*tho|(?:qua|ghe|toi|den) (?:(?:coi|xem|lam|sua|luon|lien) )*(?:duoc|dc|dk) (?:khong|ko|k|hong)|send (?:a|the) worker)\b").expect("bring the worker"),
            price: Regex::new(r"\b(?:(?:het|ton|mat|gia(?: ca)?|tien cong|chi phi|tong|khoang|tam|phai tra|co)(?: \w+){0,3}? (?:bao nhieu|nhieu|nhiu|bn|may)(?: (?:tien|xu|dong|cong|do))*|(?:bao nhieu|nhieu|nhiu|may|bn) (?:tien|xu)|bao nhieu|gia (?:sao|the nao|ra sao|nhu nao|cao khong|mac khong)|bao gia(?: (?:di|giup|cho|minh|luon|truoc|em|toi))*|(?:cho|xin) (?:(?:xin|minh|biet|hoi|em|toi) )*gia|how much|price)\b").expect("asking the price"),
            time: Regex::new(r"\b(?:(?:(?:luc|khoang|tam|co|truoc|sau) )?[0-9]{1,2} ?(?:h|gio|g)(?: ?(?:[0-9]{2}|ruoi))?|(?:ngay )?(?:hom nay|mai|mot|kia)|sang|trua|chieu|toi|dem|nay|thu (?:hai|ba|tu|nam|sau|bay|[2-7])|chu nhat|cuoi tuan|tuan (?:nay|sau|toi))\b").expect("when the worker should come"),
        }
    })
}

fn plain(clause: &str, accented: bool) -> String {
    clause.split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).map(|word| {
        let bare = normalize(word);
        let wrong = accented && match bare.as_str() {
            "hoi" => !matches!(word, "hỏi" | "hoi"),
            "nhieu" => !matches!(word, "nhiêu" | "nhieu"),
            "biet" => !matches!(word, "biết" | "biet"),
            "ranh" => !matches!(word, "rành" | "ranh"),
            "tho" => !matches!(word, "thợ" | "tho"),
            "gia" => !matches!(word, "giá" | "gia"),
            "chac" => !matches!(word, "chắc" | "chac"),
            _ => false,
        };
        if wrong { format!("{bare}x") } else { bare }
    }).collect::<Vec<_>>().join(" ")
}

fn declined(clause: &str) -> bool {
    speech().declines.find_iter(clause).any(|found| {
        let next = clause[found.end()..].split_whitespace().next().unwrap_or_default();
        !matches!(next, "gia" | "tho" | "tien" | "y" | "hang" | "duong" | "mua")
    })
}

fn weighed(clause: &str, accented: bool, heard: &mut Heard) -> bool {
    let rules = speech();
    let said = plain(clause, accented);
    let (declines, pushes) = (declined(&said), rules.push.is_match(&said));
    let (unsure, price) = (rules.unknown.is_match(&said), rules.price.is_match(&said));
    let mut rest = said.clone();
    for rule in [&rules.declines, &rules.done, &rules.unknown, &rules.price, &rules.push] {
        rest = rule.replace_all(&rest, " ").split_whitespace().collect::<Vec<_>>().join(" ");
    }
    if pushes { rest = rules.time.replace_all(&rest, " ").into_owned(); }
    let left = rest.split_whitespace().filter(|word| !FILLERS.split(' ').any(|filler| filler == *word)).count();
    let informs = left >= if declines || pushes { 3 } else if price { 2 } else { 1 };
    heard.enough |= declines || !informs && rules.done.is_match(&said);
    heard.unsure |= unsure;
    heard.pushes |= pushes;
    informs
}

pub(crate) fn heard(latest: &str) -> Heard {
    let text: String = latest.nfc().collect();
    let accented = !text.is_ascii();
    let mut found = Heard::default();
    let mut parts: Vec<(usize, usize)> = Vec::new();
    let mut start = 0;
    for gap in speech().clause.find_iter(&text) {
        parts.push((start, gap.start()));
        start = gap.end();
    }
    parts.push((start, text.len()));
    let kept: Vec<(usize, usize, bool)> = parts.into_iter().filter(|(from, to)| !text[*from..*to].trim().is_empty())
        .map(|(from, to)| (from, to, weighed(&written(&text[from..to]), accented, &mut found))).collect();
    if kept.iter().all(|(_, _, informs)| *informs) {
        found.told = text.trim().to_owned();
        return found;
    }
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut open = false;
    for (from, to, informs) in kept {
        match runs.last_mut().filter(|_| open && informs) {
            Some(run) => run.1 = to,
            None if informs => runs.push((from, to)),
            None => {}
        }
        open = informs;
    }
    found.told = runs.into_iter().map(|(from, to)| text[from..to].trim()).collect::<Vec<_>>().join(", ");
    found
}

pub(crate) fn unknowns(text: &str) -> Vec<String> {
    let text: String = text.nfc().collect();
    let accented = !text.is_ascii();
    speech().clause.split(&text).map(|clause| plain(&written(clause), accented)).filter(|clause| speech().unknown.is_match(clause)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_customer_who_wants_no_more_questions_is_heard() {
        for latest in [
            "thôi khỏi hỏi nhiều, kêu thợ tới luôn đi, mà hết nhiêu tiền vậy", "thoi khoi hoi nhieu, keu tho toi luon di", "đừng hỏi nữa", "dung hoi nua", "không cần hỏi thêm đâu",
            "sao hỏi hoài vậy", "sao cậu hỏi nhiều quá vậy", "hỏi nhiều quá à", "ko muốn bị hỏi nữa", "mình không muốn trả lời, khỏi hỏi", "nhiêu đó đủ rồi", "biết vậy thôi", "no more questions please",
        ] {
            assert!(heard(latest).enough, "{latest}");
            assert!(!heard(latest).told.contains("hỏi"), "{latest}");
        }
        for latest in [
            "máy không hôi nữa", "khong hoi mui gi", "cho mình hỏi máy lạnh chảy nước", "thôi cho hỏi giá vệ sinh máy lạnh", "không cần hỏi giá", "đừng hỏi giá thợ", "cho hỏi thêm", "mình muốn hỏi nhiều thứ",
            "2 cái là đủ rồi", "bỏ qua câu này", "không biết nữa",
        ] {
            assert!(!heard(latest).enough, "{latest}");
        }
    }

    #[test]
    fn a_push_is_told_apart_from_a_fact() {
        for latest in ["kêu thợ tới luôn đi", "goi tho qua lien giup minh", "cho thợ qua luôn nha", "đặt thợ giùm mình đi", "thợ qua được không", "kêu thợ tới chiều mai lúc 3h đi", "tho toi xem di"] {
            let heard = heard(latest);
            assert_eq!((heard.pushes, heard.told.as_str()), (true, ""), "{latest}");
        }
        for (latest, told) in [
            ("chìa vô nửa chừng là cứng, kêu thợ qua giùm mình", "chìa vô nửa chừng là cứng"),
            ("mình cũng chịu, thợ qua coi mới biết. nhà 45 Nguyễn Văn Cừ quận 5, 3h chiều mai qua dc ko", "nhà 45 Nguyễn Văn Cừ quận 5"),
            ("nó rung, kêu ầm ầm, còn hết bao nhiêu tiền", "nó rung, kêu ầm ầm"),
            ("sáng nay", "sáng nay"), ("chìa còn cắm vào được", "chìa còn cắm vào được"), ("Rò nhiều", "Rò nhiều"), ("không", "không"),
        ] {
            assert_eq!(heard(latest).told, told, "{latest}");
        }
    }

    #[test]
    fn not_knowing_is_told_apart_from_loose_and_busy() {
        for latest in ["mình cũng chịu", "không biết nữa", "ko rõ lắm", "khong chac nua", "thợ coi mới biết", "mình không rành", "hổng biết sao luôn"] {
            let heard = heard(latest);
            assert_eq!((heard.unsure, heard.told.as_str()), (true, ""), "{latest}");
        }
        for latest in ["mai mình không rảnh", "máy không đặc biệt gì", "nó không chịu chạy", "gắn hồi trước"] {
            assert!(!heard(latest).unsure, "{latest}");
            assert_eq!(heard(latest).told, latest, "{latest}");
        }
    }
}
