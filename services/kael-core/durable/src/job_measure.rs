use std::{collections::HashSet, sync::OnceLock};

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

#[cfg(any(target_arch = "wasm32", test))]
use crate::denials::still_said;
use crate::market_evidence::normalize;

const VERB_REACH: usize = 5;
const JOINED_REACH: usize = 14;
const NUMBER_WORDS: [&str; 10] = ["mot", "hai", "ba", "bon", "nam", "sau", "bay", "tam", "chin", "muoi"];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Sizing {
    Free,
    Horsepower,
    Seats,
    Inches,
    Area,
}

impl Sizing {
    pub(crate) fn missing(self) -> Option<&'static str> {
        match self {
            Self::Seats => Some("seat_count_required"),
            Self::Inches => Some("screen_size_required"),
            Self::Free | Self::Horsepower | Self::Area => None,
        }
    }

    pub(crate) fn headings(self) -> &'static [&'static str] {
        match self {
            Self::Free => &[],
            Self::Horsepower => &["cong suat", "loai may"],
            Self::Seats => &["so cho", "loai sofa", "loai ghe", "kich thuoc"],
            Self::Inches => &["inch", "loai tivi", "kich thuoc"],
            Self::Area => &["dien tich"],
        }
    }
}

pub(crate) const SEATS: [(u32, &str); 7] = [(1, "1 chỗ"), (2, "2 chỗ"), (3, "3 chỗ"), (4, "4 chỗ"), (5, "5 chỗ"), (6, "6 chỗ"), (7, "7 chỗ")];
pub(crate) const INCHES: [(u32, &str); 21] = [(24, "24 inch"), (32, "32 inch"), (40, "40 inch"), (42, "42 inch"), (43, "43 inch"),
    (48, "48 inch"), (49, "49 inch"), (50, "50 inch"), (55, "55 inch"), (58, "58 inch"), (60, "60 inch"), (65, "65 inch"), (70, "70 inch"),
    (75, "75 inch"), (77, "77 inch"), (82, "82 inch"), (83, "83 inch"), (85, "85 inch"), (86, "86 inch"), (98, "98 inch"), (100, "100 inch")];

fn words(text: &str) -> Vec<&str> {
    text.split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).collect()
}

fn positions(words: &[&str], phrase: &str) -> Vec<usize> {
    let phrase: Vec<&str> = phrase.split(' ').collect();
    words.windows(phrase.len()).enumerate().filter(|(_, window)| *window == phrase.as_slice()).map(|(index, _)| index).collect()
}

pub(crate) fn has_phrase(text: &str, phrase: &str) -> bool { !positions(&words(text), phrase).is_empty() }

fn joined(before: &[&str]) -> bool {
    before.iter().rev().find(|word| !(word.chars().all(|ch| ch.is_ascii_digit()) || NUMBER_WORDS.contains(word) || matches!(**word, "cai" | "chiec" | "bo")))
        .is_some_and(|word| matches!(*word, "va" | "them" | "cung"))
}

pub(crate) fn acts_on(text: &str, verbs: &[&str], objects: &[&str]) -> bool {
    text.split(['.', ';', ':', '|', '\n', '!', '?']).any(|clause| {
        let words = words(clause);
        objects.iter().flat_map(|object| positions(&words, object)).any(|object| {
            let start = object.saturating_sub(if joined(&words[..object]) { JOINED_REACH } else { VERB_REACH });
            let reach = &words[start..object];
            verbs.iter().flat_map(|verb| positions(reach, verb)).any(|verb| {
                let verb = start + verb;
                let refused = |at: usize| matches!(words[at], "khong" | "dung" | "khoi");
                !(verb > 0 && refused(verb - 1)
                    || verb > 1 && refused(verb - 2) && matches!(words[verb - 1], "can" | "muon" | "phai" | "nen" | "co" | "the"))
            })
        })
    })
}

pub(crate) fn supplied(text: &str, items: &[&str], priced_in: bool) -> bool {
    let words = words(text);
    items.iter().flat_map(|item| positions(&words, item)).any(|item| {
        let before = &words[item.saturating_sub(3)..item];
        let mentioned = before.iter().any(|word| matches!(*word, "gom" | "kem" | "tang"));
        let excluded = before.iter().any(|word| matches!(*word, "khong" | "chua"));
        mentioned && excluded != priced_in
    })
}

pub(crate) fn without_past_marker(text: &str) -> String {
    static PAST: OnceLock<Regex> = OnceLock::new();
    PAST.get_or_init(|| Regex::new(r"(?i)\bđ(?:ã|a\u{303})\b").expect("past tense marker")).replace_all(text, " ").into_owned()
}

pub(crate) fn without_names(text: &str) -> String {
    static NAMED: OnceLock<Regex> = OnceLock::new();
    NAMED.get_or_init(|| Regex::new(
        r"\b((?:ở|tại|đường|phố|số|hẻm|ngõ|quận|phường|anh|chị|cô|chú|bác)[ \t]+(?:[0-9][0-9/]*[a-zA-Z]?[ \t]+)?|nhà[ \t]+[0-9][0-9/]*[a-zA-Z]?[ \t]+)(\p{Lu}\p{Ll}+(?:[ \t]+\p{Lu}\p{Ll}+)*)\b"
    ).expect("names of people and streets")).replace_all(&text.nfc().collect::<String>(), |found: &regex::Captures| {
        let name = found[2].to_lowercase();
        let ordinary = words(&name).iter().enumerate().any(|(index, word)| (index == 0 && PLACES.contains(word)) || matches!(*word, "bị" | "vô" | "nước" | "mưa") || LOOKALIKES.contains(word));
        if ordinary { found[0].to_owned() } else { found[1].to_owned() }
    }).into_owned()
}

fn ranges(text: &str, pattern: &Regex) -> Vec<(u32, u32)> {
    let number = |value: &str| value.replace(['.', ','], "").parse::<u32>().ok();
    let mut found: Vec<(u32, u32)> = pattern.captures_iter(text).filter_map(|found| {
        let first = number(found.get(2)?.as_str())?;
        if let Some(last) = found.get(3) {
            let last = number(last.as_str())?;
            return (first <= last).then_some((first, last));
        }
        match (found.get(1).map(|marker| marker.as_str()), found.get(4).map(|marker| marker.as_str())) {
            (Some("tren" | "hon"), _) => Some((first + 1, u32::MAX)),
            (Some("tu" | "toi thieu"), _) | (_, Some("tro len")) => Some((first, u32::MAX)),
            (Some("duoi"), _) => (first > 1).then_some((1, first - 1)),
            (Some(_), _) | (_, Some(_)) => Some((1, first)),
            (None, None) => Some((first, first)),
        }
    }).collect();
    found.sort_unstable();
    found.dedup();
    found
}

fn size_pattern(unit: &str) -> Regex {
    let number = r"[0-9]{1,3}[.,][0-9]{3}|[0-9]{1,4}";
    Regex::new(&format!(r"(?x)(?:\b(duoi|tren|hon|tu|toi\x20da|toi\x20thieu)[\x20\t]*)?\b({number})(?:[\x20\t]*{unit})?
        (?:[\x20\t]*(?:-|–|—|den)[\x20\t]*({number}))?[\x20\t]*{unit}(?:[\x20\t]+(tro\x20len|tro\x20xuong)\b)?")).expect("job size pattern")
}

pub(crate) fn seat_ranges(text: &str) -> Vec<(u32, u32)> {
    static SEAT: OnceLock<Regex> = OnceLock::new();
    ranges(text, SEAT.get_or_init(|| size_pattern(r"cho\b"))).into_iter().filter(|(first, _)| *first <= 9).collect()
}

pub(crate) fn inch_ranges(text: &str) -> Vec<(u32, u32)> {
    static INCH: OnceLock<Regex> = OnceLock::new();
    ranges(text, INCH.get_or_init(|| size_pattern(r"(?:inch(?:es)?\b|in\b|[\x22”″])")))
}

pub(crate) fn area_ranges(text: &str) -> Vec<(u32, u32)> {
    static AREA: OnceLock<Regex> = OnceLock::new();
    ranges(text, AREA.get_or_init(|| size_pattern(r"(?:m2|met\x20vuong)\b"))).into_iter().filter(|(_, last)| *last >= 10).collect()
}

pub(crate) fn counted(text: &str) -> Vec<(u64, &str)> {
    static COUNT: OnceLock<Regex> = OnceLock::new();
    COUNT.get_or_init(|| Regex::new(
        r"(?x)(?:
            ([0-9]+(?:[.,]|[\x20\t]*(?:-|–|—|x|\*|den|hoac)[\x20\t]*))?\b([1-9][0-9]{0,3})
            |((?:(?:mot|hai|ba|bon|nam|sau|bay|tam|chin)[\x20\t]+(?:muoi|tram)|muoi|linh|le)[\x20\t]+)?\b(mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)
        )
        (?:[\x20\t]+(met[\x20]toi|m[\x20]dai|met[\x20]vuong|m2|o[\x20]cam|o[\x20]dien|cong[\x20]tac|ghe[\x20]sofa|sofa|ti[\x20]vi|tivi|tv|o[\x20]khoa|khoa
            |tay[\x20]nam|tay[\x20]gat|may|voi|cai|chiec|bo|met|m)|(m2))\b"
    ).expect("explicit service unit count")).captures_iter(text).filter_map(|found| {
        let unit = found.get(5).or_else(|| found.get(6))?.as_str();
        let value = match (found.get(2), found.get(4)) {
            (Some(digits), _) => digits.as_str().parse().ok()?,
            (_, Some(word)) => NUMBER_WORDS.iter().position(|known| *known == word.as_str())? as u64 + 1,
            _ => return None,
        };
        let partial = found.get(1).or_else(|| found.get(3)).is_some()
            || (found.get(4).is_some_and(|word| word.as_str() == "muoi")
                && words(&text[..found.get(0)?.start()]).last().is_some_and(|word| *word == "tram" || NUMBER_WORDS[..9].contains(word)));
        Some((if partial { 0 } else { value }, unit))
    }).collect()
}

pub(crate) fn listed_together(text: &str) -> bool {
    static LISTED: OnceLock<Regex> = OnceLock::new();
    LISTED.get_or_init(|| Regex::new(r"\b(?:va|them|cung)[ \t]+(?:[0-9]+|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)[ \t]+").expect("second counted item")).is_match(text)
}

const FAULT_WORDS: [&str; 34] = ["mùi", "nhảy", "sập", "cháy", "khói", "khét", "xẹt", "nẹt", "giật", "giựt", "tê", "chập", "chạm", "đoản", "nổ", "lửa", "ướt", "ẩm", "ngập", "nóng", "hở", "rò",
    "khet", "xet", "net", "giut", "giat", "uot", "nong", "chap", "chay", "ngap", "doan", "cham"];
const LOOKALIKES: [&str; 20] = ["đen", "âm", "nó", "tắt", "vỡ", "tróc", "dây", "dính", "phồng", "hôi", "mưa", "trơ", "bể", "lòi", "xém", "nứt", "mất", "lộ", "đánh", "tia"];
const PLACES: [&str; 22] = ["phòng", "bếp", "nhà", "ban", "sân", "hành", "cầu", "cửa", "cổng", "tầng", "lầu", "kho", "góc", "chỗ", "tường", "hầm", "vườn", "gara", "tủ", "kệ", "bàn", "giường"];
const PLAIN_ELECTRIC: &str = "ổ cắm công tắc đèn lỗ chấu đơn đôi chiều nổi mặt loại kiểu mẫu thường bình tròn vuông trắng màu nhựa hãng hiệu panasonic sino schneider lioa legrand simon uten mpe nanoco vanlock
    cũ mới sẵn mua chuẩn bị có cùng giống theo hư hỏng lỏng lờn rơ kẹt liệt xấu đẹp lâu năm dùng xài sử dụng vẫn còn tốt hơi khá vì do nên tại hiện
    thay thế đổi lắp gắn làm báo tính tra hỏi xin cho biết xem check giá tiền công phí chi nhiêu bao hết khoảng tầm tổng cộng ước lượng tham khảo giúp hộ dùm giùm với nhờ cần muốn định đang sẽ đã rồi
    luôn sớm gấp liền ngay thôi nữa vậy nha nhé nhá nghen nhỉ ạ à ơi ừ vâng dạ ok oke okie đúng được dc đc đi thì là và của cái chiếc bộ các những mấy này kia đó đấy ấy vầy sao thế nào
    ở trong ngoài trên dưới bên cạnh gần sau trước giữa đầu cuối góc chỗ nơi khu phía lối ra vào tôi tui mình em anh chị bạn cô chú bác shop kael thợ nhà gia đình ad admin người
    phòng khách ngủ bếp ăn việc tắm vệ sinh wc toilet thờ kho trọ học trẻ bé con hành lang cầu thang ban sân thượng vườn gara garage cửa cổng tầng lầu trệt hầm tường giường bàn ghế tủ kệ sofa căn chung cư
    quận phường đường hẻm ngõ số tòa toà block hcm sài gòn tp thành phố huyện q p cũng chấp nhận hôm nay mai mốt sáng trưa chiều tối tuần thứ chủ nhật ngày giờ lúc khi rảnh qua tới đến ghé bây tháng
    gọi nhắn hẹn đặt lịch xét kỹ cẩn thận nhanh chắc chắn chốt trả rẻ mắc cao thấp phải chăng hợp lý bớt đồng vnd ngàn nghìn trăm triệu hỗ trợ dịch vụ đồ vật thiết tháo bỏ tự chưa nhớ rất quá lắm từng mỗi tất cả trọn gói riêng
    tiện thể cảm cám ơn chào hello hi alo mẹ vợ chồng ông bà nội ngoại thuê quán tiệm hạt nút phím đế nắp hộp hàng giống hệt chấp cũng nhận chính phụ nhỏ lớn to
    bằng để như về vừa lại sang từ mà nhưng hoặc hay nếu thì bởi chỉ chính hãy chớ lẻ chừng độ tụi bọn cháu ace e a c b m mik mk mn bn nhiu bnhiu z v vs j r đc ạh ah uh hen hén nghe heng hả há chứ nhen
    mang mạng online shopee lazada tiki giao dọn sơn nội thất hợp trang trí điểm nít hiên mái logia loggia lô ổn thích hiện đại sạch tốn hồi bữa văn đồng bộ tông chân kiểm nhiều ít lấy treo che bấm
    một hai ba bốn tư năm sáu bảy bẩy tám chín mười tivi tv lạnh";

pub(crate) fn written(text: &str) -> String { text.nfc().flat_map(char::to_lowercase).collect() }

fn harmless_removed(text: &str) -> String {
    static HARMLESS: OnceLock<Regex> = OnceLock::new();
    let harmless = HARMLESS.get_or_init(|| Regex::new(
        r"\b(?:máy (?:hút mùi|hút ẩm|nước nóng|giặt)|phòng giặt|may (?:hut mui|hut am|nuoc nong|giat)|phong giat|báo cháy|bao chay|nước nóng|nóng lạnh|bơm nước|trời nóng|nắng nóng|chống (?:giật|cháy|ẩm|nước)|nuoc nong|nong lanh|bom nuoc|troi nong|nang nong|chong (?:giat|chay|am|nuoc))\b"
    ).expect("words that only sound like a fault"));
    harmless.replace_all(&written(text), " ").into_owned()
}

pub(crate) fn shows_electrical_fault(text: &str) -> bool {
    words(&harmless_removed(text)).iter().any(|word| FAULT_WORDS.contains(word))
}

pub(crate) fn electrical_items(text: &str) -> HashSet<&'static str> {
    let plain = normalize(text);
    [("o cam", "o cam"), ("o dien", "o cam"), ("cong tac", "cong tac"), ("cau dao", "cau dao"), ("tu dien", "tu dien"), ("day dien", "day dien"), ("quat", "quat"), ("bong den", "bong den")]
        .into_iter().filter(|(word, _)| has_phrase(&plain, word)).map(|(_, item)| item).collect()
}

#[cfg(any(target_arch = "wasm32", test))]
const SUBJECTS: [(&str, &str, &str, &str); 53] = [
    ("sofa", "sofa", "sofa", "sofa"), ("nệm", "nem", "nem", "sofa"), ("thảm", "tham", "tham", "sofa"), ("rèm", "rem", "rem", "sofa"),
    ("máy lạnh", "may lanh", "may lanh", "aircon"), ("điều hòa", "dieu hoa", "may lanh", "aircon"), ("điều hoà", "", "may lanh", "aircon"),
    ("cục nóng", "cuc nong", "may lanh", "aircon"), ("dàn lạnh", "dan lanh", "may lanh", "aircon"),
    ("bồn cầu", "bon cau", "bon cau", "water"), ("toilet", "toilet", "bon cau", "water"), ("bệt", "", "bon cau", "water"),
    ("vòi", "", "voi", "water"), ("vòi nước", "voi nuoc", "voi", "water"), ("vòi bếp", "voi bep", "voi", "water"), ("vòi sen", "voi sen", "voi", "water"),
    ("vòi rửa", "voi rua", "voi", "water"), ("thay vòi", "thay voi", "voi", "water"), ("sửa vòi", "sua voi", "voi", "water"),
    ("ống nước", "ong nuoc", "ong nuoc", "water"), ("ống thoát", "ong thoat", "ong nuoc", "water"), ("bồn rửa", "bon rua", "bon rua", "water"),
    ("chậu rửa", "chau rua", "bon rua", "water"), ("lavabo", "lavabo", "bon rua", "water"), ("máy bơm", "may bom", "may bom", "water"), ("bồn nước", "bon nuoc", "bon nuoc", "water"),
    ("nóng lạnh", "nong lanh", "nuoc nong", "water"), ("bình nước nóng", "binh nuoc nong", "nuoc nong", "water"), ("máy nước nóng", "may nuoc nong", "nuoc nong", "water"),
    ("gas", "gas", "gas", ""), ("bếp ga", "bep ga", "gas", ""), ("bình ga", "binh ga", "gas", ""), ("mùi ga", "mui ga", "gas", ""),
    ("bếp từ", "bep tu", "bep dien", "electric"), ("bếp điện", "bep dien", "bep dien", "electric"), ("tủ lạnh", "tu lanh", "tu lanh", "minor-repair"),
    ("máy giặt", "may giat", "may giat", "minor-repair"), ("tivi", "tivi", "tivi", "minor-repair"), ("ti vi", "ti vi", "tivi", "minor-repair"), ("tv", "tv", "tivi", "minor-repair"),
    ("khóa", "khoa", "khoa", "minor-repair"), ("khoá", "", "khoa", "minor-repair"), ("bản lề", "ban le", "ban le", "minor-repair"), ("kệ", "ke", "ke", "minor-repair"),
    ("đèn", "bong den", "bong den", "electric"), ("aptomat", "aptomat", "cau dao", "electric"), ("cb", "cb", "cau dao", "electric"),
    ("máy hút mùi", "may hut mui", "may hut mui", "electric"), ("lò vi sóng", "lo vi song", "lo vi song", "electric"), ("nồi cơm", "noi com", "noi com", "electric"),
    ("phích cắm", "phich cam", "o cam", "electric"), ("chỗ cắm", "cho cam dien", "o cam", "electric"), ("cắm sạc", "cam sac", "o cam", "electric"),
];

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn subjects(text: &str) -> HashSet<(&'static str, &'static str)> {
    static ASIDE: OnceLock<Regex> = OnceLock::new();
    static SHUT: OnceLock<Regex> = OnceLock::new();
    let shown = ASIDE.get_or_init(|| Regex::new(r"\b(?:tham (?:khao|quan)|mặc kệ|thôi kệ|kệ (?:nó|đi)|mac ke|(?:liet|thong) ke|ke (?:ben|ca|tiep|do|lai|toan|hoach))\b").expect("words that only look like an item"))
        .replace_all(&written(text), " ").into_owned();
    let shown = SHUT.get_or_init(|| Regex::new(r"\b(?:khóa|khoá|khoa) (cầu dao|aptomat|cb|van|nước|gas|ga|cau dao|nuoc)\b").expect("shutting something off")).replace_all(&shown, " $1").into_owned();
    SUBJECTS.iter().filter(|(marked, bare, _, _)| has_phrase(&shown, marked) || shown.is_ascii() && !bare.is_empty() && has_phrase(&shown, bare)).map(|(_, _, item, service)| (*item, *service))
        .chain(electrical_items(text).into_iter().map(|item| (item, "electric"))).collect()
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn without_subjects(text: &str) -> String {
    static NAMES: OnceLock<[Regex; 2]> = OnceLock::new();
    let names = NAMES.get_or_init(|| [|entry: &(&'static str, &'static str, &str, &str)| entry.0, |entry: &(&'static str, &'static str, &str, &str)| entry.1].map(|pick| {
        let mut names: Vec<&str> = SUBJECTS.iter().map(pick).filter(|name| !name.is_empty() && !matches!(*name, "gas" | "ga")).chain(["quạt", "quat", "cầu dao", "cau dao", "cầu chì", "cau chi", "ổ cắm", "o cam", "ổ điện", "o dien", "ổ ghim", "o ghim", "công tắc", "cong tac", "bóng đèn", "bong den", "đèn"]).collect();
        names.sort_by_key(|name| std::cmp::Reverse(name.len()));
        Regex::new(&format!(r"(?i)\b(?:{})\b", names.join("|"))).expect("names of items")
    }));
    names[usize::from(text.is_ascii())].replace_all(text, " ").into_owned()
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn warned(text: &str) -> bool {
    let stands = still_said(text);
    grave_sign(&stands) && at_home(&stands) || electrical_doubt(&stands, if subjects(text).iter().any(|(_, service)| *service == "electric") { "electric" } else { "none" }, true)
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn grave_sign(text: &str) -> bool {
    static GRAVE: OnceLock<Regex> = OnceLock::new();
    static HEATER: OnceLock<Regex> = OnceLock::new();
    static CALM: OnceLock<Regex> = OnceLock::new();
    static CRACKLE: OnceLock<Regex> = OnceLock::new();
    let calm = CALM.get_or_init(|| Regex::new(
        concat!(r"\b(?:giật (?:nước|xả|mình|hình|lag|cục|dây|rèm|bồn)|(?:nút|cần|dây) giật|(?:toilet|bồn cầu|bệt|xí|rèm|màn)(?: (?:nhà|em|mình|này|cứ|hay|bị|ko|không|phải)){0,2} giật (?:không|ko|hoài|mãi|xuống|lên|mới)",
        r"|(?:hút|ống|báo|thoát|ám|thuốc|nhang|hương|vết|bám) khói|khói (?:thuốc|bếp|bụi|nhang|hương)|bếp(?: ga[sz]?(?: (?:nhà|em|mình|này|tui|anh|chị)){0,2})?(?: (?:không|ko|chưa|chẳng|hổng|hông|khó|ít))? ra lửa|bep(?: gas?(?: (?:nha|em|minh|nay|tui|anh|chi)){0,2})?(?: (?:khong|ko|chua|kho|it))? ra lua",
        r"|(?:hut|ong|bao|thoat|am) khoi|khoi (?:thuoc|bep|bui)|boc khoi (?:tuong|tran|san|cua|giay|nen|ke)|bi no (?:ket|hu|chay nuoc|ri|nghet|tac)|smoke (?:detector|alarm)s?)\b")
    ).expect("words that only sound like danger"));
    let grave = GRAVE.get_or_init(|| Regex::new(concat!(
        r"\b(?:tê tay|tê tê|tê rần|tê người|tê chân|tê buốt|bị tê|thấy tê|giật|giựt|khét|khen khét|(?:tia|tóe|toé|bén|phát|bắt|phựt|xẹt|nẹt|ra|có) lửa|(?:bốc|có|ra|lên|thấy|mùi|nhả|đầy|tỏa|toả) khói|khói|(?:bốc|phát|đang|mùi) cháy|cháy (?:dây|nổ)",
        r"|(?:chạm|chập|rò|hở|nhiễm|rỉ|xẹt) điện|điện (?:rò|chạm|hở)|chập mạch|đoản mạch|(?:phát|tiếng|bị) nổ|nổ (?:bụp|đùng|lốp bốp|lẹt đẹt)",
        r"|te tay|te ran|te nguoi|dien giat|giat dien|bi giat|giat te|khet|(?:tia|toe|ben|phat|xet|net|ra|co) lua|(?:boc|co|thay|mui|len) khoi|(?:boc|phat|mui) chay|(?:cham|chap|ro|ho|nhiem|ri|xet) dien|dien (?:ro|cham)|chap mach|doan mach|(?:no|keu) (?:cai )?(?:bup|bum|dung|lop bop|let det|lep bep)|kêu (?:cái )?(?:bụp|bùm|đùng|lốp bốp|lẹt đẹt)|(?:phat|tieng|bi) no",
        r"|(?:mùi|xì|rò|rỉ|hở|thoát|nồng|hơi|mui|xi|ro|ri|ho|thoat|nong|hoi)(?: (?:rỉ|ra|khí|hơi|bếp|của|bình|nồng|như|giống|ri|khi|hoi|bep|cua|binh|nong|nhu|giong)){0,2} ga[sz]?|ga[sz]? (?:bị |đang |có |bi |dang |co )?(?:rò|xì|hở|rỉ|nồng|thoát|ro|xi|ho|ri|nong|thoat)",
        r"|(?:mùi|mui)(?: (?:như|giống|y|hôi|của|nhu|giong|hoi|cua)){0,2} (?:trứng|trung) (?:thối|ung|thoi)|gas (?:leak(?:s|ing)?|smell)|leak(?:s|ing)? gas|smell(?:s|ing)? (?:of |like )?gas|spark(?:s|ing)?|smok(?:e|es|ing|y)|burn(?:ing|t) smell|smell(?:s|ing)? burn(?:ing|t)|on fire|catch(?:es|ing)? fire|electric(?:al)? shocks?|shock(?:s|ed) me|electrocuted)\b"
    )).expect("signs that are dangerous on any job"));
    let crackle = CRACKLE.get_or_init(|| Regex::new(r"\b(?:lách tách|lach tach)\b").expect("a crackling sound"));
    let heater = HEATER.get_or_init(|| Regex::new(r"\b(?:nuoc nong|nong lanh|voi sen|voi nuoc|bon tam)(?:(?: (?:no|hay|cu|lai|dang|nay|nha|em|khong|ko|k|hong|chua|bi|co|he)){0,4} giat\b|(?:[ ,]+\p{L}+){0,8} (?:moi|hay|cu|lai|thi|la|cung|van|no|qua|truoc|tay|vo|vao) giat(?: (?:hoai|manh|nhe|(?:mot|may|vai|[0-9]) lan))?\s*(?:[,.;:!?\n]|$))").expect("a heater that shocks"));
    let text = calm.replace_all(&written(text), " ").into_owned();
    grave.is_match(&harmless_removed(&text)) || heater.is_match(&text) || uneasy(&text)
        || crackle.is_match(&text) && (has_phrase(&normalize(&text), "dien") || subjects(&text).iter().any(|(_, service)| matches!(*service, "electric" | "aircon")))
}

fn uneasy(text: &str) -> bool {
    static EXPLODED: OnceLock<Regex> = OnceLock::new();
    static AVOIDED: OnceLock<Regex> = OnceLock::new();
    static REASON: OnceLock<Regex> = OnceLock::new();
    static STARTLED: OnceLock<Regex> = OnceLock::new();
    let startled = STARTLED.get_or_init(|| Regex::new(concat!(
        r"\b(?:bấm|bam|chạm|cham|đụng|dung|sờ|cầm|cam|nắm|nam|mở|mo|vặn|van|bật|bat|cắm|giẫm|dẫm|đạp|dap|bước|buoc|rờ|vịn|vin)(?: \p{L}+){0,5} ",
        r"(?:la (?:oai|làng|toáng|toang|lên|hét|ầm)|hét (?:lên|toáng)|het (?:len|toang)|giật (?:nảy|bắn|nẩy)|giat (?:nay|ban) (?:minh|nguoi)|rụt (?:tay|chân)|rut (?:tay|chan)|(?:buông|buong) (?:tay|ra) liền)\b"
    )).expect("a person who cries out on touching something"));
    let exploded = EXPLODED.get_or_init(|| Regex::new(concat!(
        r"\b(?:aptomat|at to mat|cb|cau (?:dao|chi)|o (?:cam|dien)|(?:bong )?den|bong|tu dien|day dien|may lanh|dieu hoa|cuc (?:nong|lanh)|binh (?:ga[sz]?|nong lanh|nuoc nong)|may nuoc nong|bep(?: (?:ga[sz]?|tu|dien))?|noi com(?: dien)?|may (?:giat|bom|say)|pin|sac|quat(?: (?:tran|may|dien))?|tivi|tu lanh|lo vi song)",
        r"(?: (?:nha|em|e|minh|m|toi|tui|anh|chi|co|chu|phong|bep|khach|ngu|tam|bi|vua|moi|tu nhien|tu dung|cu|cua|bac|hom|qua|kia)){0,5} no(?: (?:xong|tu|hoi|luc|hom|toi|sang|trua|chieu|dem|cai|mot|may|lien|banh|tung|to)\b|\s*[,.;:!?\n]|\s*$)",
        r"|(?:so|lo) (?:bi )?no(?:\s*[,.;:!?\n]|\s*$| (?:lam|qua|lung|tung|lam sao)\b)"
    )).expect("an explosion typed without its accents"));
    let avoided = AVOIDED.get_or_init(|| Regex::new(concat!(
        r"\b(?:chưa|chua|không|khong|ko|kg|k|hông|hong|hổng|hỏng|hok|hem|chẳng|chang|chả|đâu|dau|hết|het) (?:(?:có|co|còn|con|ai|ai mà) ){0,2}(?:dám|dam) (?:(?:cho|để|de|lại|lai|tới|toi|ra|đi|di) (?:\p{L}+ ){0,3})?",
        r"(?:bật|bat|mở|mo|cắm|cam|ghim|đụng|dung|động|chạm|cham|sờ|so|rờ|ro|xài|xai|dùng|sử dụng|su dung|gạt|gat|gần|gan|đứng|ngồi|ngoi|nằm|nam|nấu|nau|tắm|tam|vô|vo|vào|vao|bước|buoc|ngủ|ngu|sạc|sac|chạy|chay)\b",
        r"|(?:sợ|lo|lỡ|nhỡ|kẻo) (?:(?:nó|bị|có ngày|lại|cái|trần|kệ|tủ|quạt|đèn|kính) ){0,3}(?:cháy|nổ|sập|rơi|rớt|đổ|chập|giật điện|điện giật|ngộ độc|ngạt|đè|bung)\b|(?:so|lo|lo ro) (?:(?:no|bi|co ngay|lai|cai|tran|ke|tu|quat|den|kinh) ){0,3}(?:sap|rot|chap|dien giat|giat dien|ngo doc|ngat|bung|chay no)\b"
    )).expect("a customer who keeps away from something"));
    let reason = REASON.get_or_init(|| Regex::new(concat!(
        r"\b(?:(?:tốn|ton|hao|tiền điện|tien dien|ồn|hàng xóm|hang xom|phai (?:màu|mau)|hoá đơn|hóa đơn|hoa don|bừa|xấu hổ|xau ho|quê|bạc màu|bac mau|trộm|trom|ngại|ngai|muỗi|muoi|gián|côn trùng|con trung)",
        r"|(?:sợ|so|lo|kẻo|keo|lỡ|lo|vì|vi|do|tại|tai)(?: \p{L}+){0,4} (?:trầy|tray|xước|xuoc|ố|dơ|do|bẩn|ban|lem|co rút|co rut|rách|rach|gãy|gay|hư|hu|hỏng|hong|mắc|mac|đắt|dat|lạnh|lanh|xấu|xau|quê))\b"
    )).expect("a reason that is not about danger"));
    exploded.is_match(text) || startled.is_match(text) || avoided.find_iter(text).any(|said| {
        let near = |ch: char| matches!(ch, '.' | ';' | '!' | '?' | '\n');
        let from = text[..said.start()].rfind(near).map_or(0, |at| at + 1);
        let to = text[said.end()..].find(near).map_or(text.len(), |at| said.end() + at);
        !reason.is_match(&text[from..to])
    })
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn at_home(text: &str) -> bool {
    let plain = normalize(text);
    outlet_named(&plain) || ["bep", "may", "nha", "phong", "dien", "gas", "ga", "binh", "tu", "day", "den", "quat", "cau dao", "cau chi", "aptomat", "tuong", "voi", "kitchen", "house", "home", "outlet", "heater", "stove"].iter().any(|word| has_phrase(&plain, word)) || plugged(text) || !subjects(text).is_empty()
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn plugged(text: &str) -> bool {
    static PLUGGED: OnceLock<Regex> = OnceLock::new();
    PLUGGED.get_or_init(|| Regex::new(r"\b(?:cắm|ghim|phích|phich|(?:rút|rut) (?:sạc|sac|điện|dien|(?:\p{L}+ ){1,3}ra)|cam (?:\p{L}+ ){0,3}(?:vo|vao|dien))\b").expect("something plugged into an outlet")).is_match(&written(text))
}

fn outlet_named(plain: &str) -> bool { ["o cam", "o dien", "cong tac"].iter().any(|item| has_phrase(plain, item)) }

pub(crate) fn shows_wet_or_faulty(text: &str) -> bool {
    shows_electrical_fault(text) || outlet_named(&normalize(text)) && words(&harmless_removed(text)).iter().any(|word| matches!(*word, "nước" | "nuoc" | "mưa" | "dính")) || outlet_named(&normalize(text)) && has_phrase(&written(text), "bi am")
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn electrical_doubt(text: &str, filed: &str, sent: bool) -> bool {
    let plain = normalize(text);
    let outlet = outlet_named(&plain);
    let unfiled = matches!(filed, "" | "other");
    let faulty = shows_wet_or_faulty(text);
    faulty && (outlet || filed == "electric" || unfiled && has_phrase(&plain, "dien"))
        || !sent && outlet && (unfiled || filed == "electric") && !plain_electrical_swap(text)
}

pub(crate) fn plain_electrical_swap(text: &str) -> bool {
    static KNOWN: OnceLock<(HashSet<&str>, HashSet<String>)> = OnceLock::new();
    static ORDINARY: OnceLock<Regex> = OnceLock::new();
    static UNPOWERED: OnceLock<Regex> = OnceLock::new();
    let (accented, bare) = KNOWN.get_or_init(|| {
        let accented: HashSet<&str> = PLAIN_ELECTRIC.split_whitespace().collect();
        let doubtful: HashSet<String> = FAULT_WORDS.iter().copied().chain(LOOKALIKES).map(normalize).collect();
        let bare = accented.iter().map(|word| normalize(word)).filter(|word| !doubtful.contains(word)).collect();
        (accented, bare)
    });
    let ordinary = ORDINARY.get_or_init(|| Regex::new(
        r"(?x)\b(?:gò\x20vấp|go\x20vap|thủ\x20đức|thu\x20duc|bình\x20(?:thạnh|tân|chánh)|binh\x20(?:thanh|tan|chanh)|tân\x20(?:phú|bình)|tan\x20(?:phu|binh)|phú\x20nhuận|phu\x20nhuan|nhà\x20bè|nha\x20be|hóc\x20môn|hoc\x20mon|củ\x20chi|cu\x20chi
            |(?:ổ\x20cắm|công\x20tắc)\x20điện\x20màu\x20đen|(?:ổ\x20cắm|công\x20tắc|loại|cái|chiếc)\x20màu\x20đen|(?:o\x20cam|cong\x20tac|loai|cai)\x20mau\x20den|âm\x20tường|am\x20tuong|cong\x20tac\x20den
            |(?:ổ\x20cắm|ổ|công\x20tắc|thợ|đồ|thiết\x20bị|dịch\x20vụ)\x20điện|(?:o\x20cam|o|cong\x20tac|tho|do|thiet\x20bi|dich\x20vu)\x20dien|điện\x20thoại|dien\x20thoai
            |(?:mất|mat)\x20(?:bao|khoảng|khoang|tầm|tam|nhiêu|nhiu|bn)|rơi\x20vào\x20(?:khoảng|tầm)|chuyển\x20sang\x20(?:loại|kiểu|mẫu)
            |phong\x20(?:khach|ngu|bep|an|tam|tho|tro|hoc|ve\x20sinh|kho|con|lam\x20viec)|nha\x20tro|(?:cho|xin|muon)\x20(?:(?:em|e|minh|m|anh|chi|toi)\x20)?hoi|hoi\x20(?:gia|chi\x20phi)
            |dinh\x20(?:thay|doi|lam|goi)|(?:da|moi|tu)\x20mua|mua\x20(?:san|moi|ve)|xem\x20(?:giup|gia|dum|ho|thu)|(?:den|qua|toi|nho)\x20xem|o\x20day
            |chuông\x20báo\x20cháy|máy\x20(?:hút\x20mùi|hút\x20ẩm|nước\x20nóng|giặt|lạnh|tính|bơm)|chuong\x20bao\x20chay|may\x20(?:hut\x20mui|hut\x20am|nuoc\x20nong|giat|lanh|tinh)|tủ\x20lạnh|tu\x20lanh|điều\x20hòa|điều\x20hoà|dieu\x20hoa
            |(?:không|khong|ko|k)\x20(?:cần|can|gấp|gap|vội|voi)|(?:không|ko)\x20(?:thay|làm|phải)|(?:dùng|xài)\x20(?:không|ko)\x20được|(?:không|ko)\x20(?:dùng|xài)\x20được|(?:trời|nắng)\x20nóng|nắp\x20an\x20toàn|nap\x20an\x20toan|phòng\x20giặt|phong\x20giat|(?:được|duoc|dc|đc)\x20(?:không|khong|ko|k|hông|hong)|[0-9]{1,2}(?:h|g)(?:[0-9]{2})?|[0-9]{1,3}(?:a|v|w|k|tr|cm|m))\b
            |\b(?:không|khong|ko|k|hông|hong)(?:\x20+(?:ạ|a|vậy|vay|em|bạn|ban|anh|chị|chi|shop|kael|nhỉ|nhé|nha|ta))*\x20*(?:[?!.,]|$)"
    ).expect("ordinary phrases about an outlet"));
    let unpowered = UNPOWERED.get_or_init(|| Regex::new(r"\b(?:(?:luc|khi)[ ]+co[ ]+(?:luc|khi)|luc[ ]+duoc|(?:luc|khi|he)[ ]+(?:cam|bam|bat|xai|dung|su dung)|vao[ ]+(?:la|thi)|(?:doi|nga|bay|phai|len)[ ]+mau|bi[ ]+(?:roi|hoi|mua)|roi[ ]+(?:ra|xuong))\b").expect("behaviour that hints at a fault"));
    let text: String = text.nfc().collect();
    if shows_electrical_fault(&text) || unpowered.is_match(&normalize(&text)) { return false; }
    let rest = without_names(&text).to_lowercase();
    words(&ordinary.replace_all(&rest, " ")).iter()
        .all(|word| word.chars().all(|ch| ch.is_ascii_digit()) || accented.contains(word) || (word.is_ascii() && bare.contains(*word)))
}

pub(crate) fn by_place(text: &str, counts: impl Fn(&str) -> bool) -> (String, u64) {
    static PLACED: OnceLock<Regex> = OnceLock::new();
    let placed = PLACED.get_or_init(|| Regex::new(
        r"\b([1-9]|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)[ \t]+(cai|chiec|may)(?:[ \t]+(?:lanh|dieu hoa))?[ \t]+(?:o[ \t]+)?(?:phong|nha|ben|trong|ngoai|tren|duoi|bep|ban cong|san|tang|hanh lang|cau thang|gara|gan|canh)\b"
    ).expect("items counted by place"));
    let units = placed.captures_iter(text).filter(|found| counts(&found[2])).filter_map(|found| {
        let value = &found[1];
        value.parse().ok().or_else(|| NUMBER_WORDS.iter().position(|known| *known == value).map(|index| index as u64 + 1))
    }).sum();
    (placed.replace_all(text, |found: &regex::Captures| if counts(&found[2]) { " ".to_owned() } else { found[0].to_owned() }).into_owned(), units)
}

pub(crate) fn itemised(text: &str, counts: impl Fn(&str) -> bool) -> Option<u64> {
    static OPENED: OnceLock<Regex> = OnceLock::new();
    let opened = OPENED.get_or_init(|| Regex::new(r"[(:]|\b(?:gom|trong do)\b").expect("words that open a breakdown")).find(text)?;
    let units = |part: &str| counted(part).into_iter().filter(|(_, unit)| counts(unit)).map(|(units, _)| units).collect::<Vec<u64>>();
    let (stated, parts) = (units(&text[..opened.start()]), units(&text[opened.end()..]));
    let total = *stated.first()?;
    (parts.len() > 1 && !parts.contains(&0) && stated.iter().all(|units| *units == total) && parts.iter().sum::<u64>() == total).then_some(total)
}

fn several(word: &str, unaccented: bool) -> bool {
    word.parse::<u32>().map_or_else(
        |_| matches!(word, "hai" | "ba" | "bốn" | "năm" | "sáu" | "bảy" | "bẩy" | "tám" | "chín" | "mười" | "vài" | "mấy" | "nhiều" | "các")
            || unaccented && matches!(word, "bon" | "nam" | "sau" | "bay" | "tam" | "chin" | "muoi" | "vai" | "may" | "nhieu" | "cac"),
        |count| (2..100).contains(&count))
}

fn counts_homes_or_storeys(text: &str) -> bool {
    static GLUED: OnceLock<Regex> = OnceLock::new();
    let text = written(text);
    let text = GLUED.get_or_init(|| Regex::new(r"([0-9])(tầng|tang|lầu|lau|căn|can|phòng|phong)\b").expect("count written against its unit")).replace_all(&text, "$1 $2");
    let unaccented = text.is_ascii();
    let words = words(&text);
    let at = |index: usize| words.get(index).copied().unwrap_or_default();
    let number = |word: &str| several(word, unaccented) || matches!(word, "1" | "một" | "mot");
    let storey = |word: &str| matches!(word, "tầng" | "tang" | "lầu");
    let ordinal = |index: usize| index > 0 && {
        let before = at(index - 1);
        let counted = index > 1 && number(at(index - 2));
        let dated = matches!(before, "thứ" | "thu" | "ngày" | "ngay" | "lúc" | "luc");
        let floor = at(index + 2);
        let address = matches!(floor, "trệt" | "tret") || floor.parse::<u32>().is_ok() && !matches!(at(index + 3), "m2" | "mét" | "met");
        if storey(at(index + 1)) && !dated && !address { return false; }
        ((storey(before) || matches!(before, "lau" | "căn" | "can")) && !counted)
            || matches!(before, "thứ" | "thu" | "số" | "so" | "quận" | "quan" | "q" | "phường" | "phuong" | "p" | "hẻm" | "hem" | "ngõ" | "ngo" | "đường" | "duong" | "block" | "tòa" | "toà" | "toa" | "ngày" | "ngay" | "lúc" | "luc")
    };
    let unit = |index: usize| match at(index) {
        "nhà" | "nha" => !matches!(at(index + 1), "vệ" | "ve" | "tắm" | "tam" | "bếp" | "bep" | "kho" | "xe"),
        word => storey(word) || matches!(word, "lau" | "sàn" | "san" | "căn" | "can" | "tòa" | "toà" | "toa" | "block" | "biệt" | "biet" | "villa"),
    };
    if (0..words.len()).any(|index| several(at(index), unaccented) && !ordinal(index) && unit(index + 1)) { return true; }
    let floors: HashSet<&str> = (0..words.len()).filter(|index| storey(at(*index)) && number(at(index + 1))).map(|index| at(index + 1)).collect();
    let listed = (0..words.len()).any(|index| storey(at(index)) && number(at(index + 1)) && {
        let next = index + if matches!(at(index + 2), "và" | "va" | "với" | "voi" | "đến" | "den" | "cùng" | "cung") { 3 } else { 2 };
        number(at(next)) && matches!(at(next + 1), "" | "và" | "va" | "giá" | "gia" | "nhà" | "nha" | "tổng" | "tong") || number(at(next)) && at(next + 1).ends_with("m2")
    });
    let wiping = |index: usize| matches!(at(index + 1), "kính" | "dọn" | "chùi" | "bụi" | "cửa" | "sạch" | "khô" | "quạt" | "bàn" | "kệ" | "tường" | "sàn" | "nhà" | "nền" | "bếp" | "toilet" | "kinh" | "don" | "chui" | "bui" | "cua" | "sach" | "kho" | "quat" | "ban" | "ke" | "tuong" | "bep");
    let denied = |index: usize| index > 0 && (matches!(at(index - 1), "không" | "ko" | "khong") || index > 1 && matches!(at(index - 1), "có" | "co") && matches!(at(index - 2), "không" | "ko" | "khong"));
    let ground = (0..words.len()).any(|index| matches!(at(index), "trệt" | "tret"))
        && (0..words.len()).any(|index| storey(at(index)) && !denied(index) && !matches!(at(index + 1), "trệt" | "tret")
            || at(index) == "lau" && (index > 0 && number(at(index - 1)) || unaccented && !wiping(index)));
    let all_of_them = (0..words.len()).any(|index| matches!(at(index), "cả" | "ca") && several(at(index + 1), unaccented)
        && !matches!(at(index + 2), "phòng" | "phong" | "pn" | "wc" | "toilet") && !(matches!(at(index + 2), "nhà" | "nha") && !unit(index + 2)));
    let same_rooms = (0..words.len()).any(|index| several(at(index), unaccented) && matches!(at(index + 1), "phòng" | "phong") && !matches!(at(index + 2), "ngủ" | "ngu"))
        && (0..words.len()).any(|index| matches!(at(index), "một" | "mot" | "1") && matches!(at(index + 1), "phòng" | "phong") && at(index + 2).starts_with(|ch: char| ch.is_ascii_digit()));
    let sided = |sides: [&str; 2]| (0..words.len()).any(|index| storey(at(index)) && sides.contains(&at(index + 1)));
    let upstairs = (0..words.len()).any(|index| matches!(at(index), "có" | "co") && !denied(index + 1) && (at(index + 1) == "lầu" || at(index) == "co" && at(index + 1) == "lau" && !wiping(index + 1)));
    let both_homes = (0..words.len()).any(|index| matches!(at(index), "nhà" | "nha") && matches!(at(index + 1), "má" | "mẹ" | "ngoại" | "nội" | "ma" | "me" | "ngoai" | "noi"))
        && (0..words.len()).any(|index| matches!(at(index), "nhà" | "nha") && matches!(at(index + 1), "em" | "mình" | "minh" | "tôi" | "toi" | "chị" | "chi" | "anh"));
    floors.len() > 1 || sided(["trên", "tren"]) && sided(["dưới", "duoi"]) || upstairs || both_homes || listed || ground || all_of_them || same_rooms || (0..words.len()).any(|index| matches!(at(index), "gác" | "gac" | "lửng" | "lung"))
}

pub(crate) fn per_part(text: &str) -> bool {
    static PART: OnceLock<Regex> = OnceLock::new();
    static TOTAL: OnceLock<Regex> = OnceLock::new();
    let plain = normalize(text);
    let part = PART.get_or_init(|| Regex::new(
        r"\b(?:moi|tung)[ \t]+(?:tang|phong|lau|can|san|nha)\b|\b(?:tang|phong|lau|can|san|nha)[ \t]+nao[ \t]+cung\b|\b(?:chua|khong)[ \t]+(?:tinh|ke)\b|\bcung[ \t]+(?:vay|the)\b|\b(?:con|them)[ \t]+(?:ban cong|san|hanh lang|gara|kho|vuon)\b|(?:m2|met vuong)[ \t]*(?:[x*/][ \t]*(?:[0-9]|tang|phong|lau|can|san|nha)|(?:mot|1)[ \t]+(?:tang|lau|san|can|nha)\b)"
    ).expect("area of one part"));
    let total = TOTAL.get_or_init(|| Regex::new(r"\btong(?:[ \t]+(?:cong|dien|tich|san|khoang|la|tat|ca|het))*[ \t]+[0-9][0-9.,]*(?:[ \t]*-[ \t]*[0-9]+)?[ \t]*(?:m2|met vuong)\b").expect("stated total area"));
    part.is_match(&plain) || (counts_homes_or_storeys(text) && !total.is_match(&plain))
}

const CARE: [&str; 11] = ["nem", "rem", "sofa", "salon", "may lanh", "dieu hoa", "may giat", "tu lanh", "quat", "ga giuong", "tham trai san"];
const MARKED_CARE: [&str; 4] = ["đệm", "thảm", "gối", "chăn"];
const FIXTURES: [&str; 33] = ["ke sach", "ke tivi", "gia sach", "tu bep", "tu giay", "tu quan ao", "buc tranh", "khung tranh", "guong", "ban le", "bong den", "den led", "den tran",
    "cau dao", "aptomat", "attomat", "cb", "o cam", "cong tac", "o khoa", "canh cua", "cua so", "ban ghe", "ban an", "giuong", "loa", "camera", "bon cau", "lavabo",
    "binh nong lanh", "may nuoc nong", "may hut mui", "day dien"];
const MARKED_FIXTURES: [&str; 8] = ["kệ", "tủ", "đèn", "ghế", "chậu", "vòi", "chuông", "chìa"];

fn items_in(text: &str) -> Vec<&'static str> {
    let (written, plain) = (written(text), normalize(text));
    CARE.iter().chain(&FIXTURES).filter(|item| has_phrase(&plain, item))
        .chain(MARKED_CARE.iter().chain(&MARKED_FIXTURES).filter(|item| has_phrase(&written, item))).copied().collect()
}

pub(crate) fn moves_to_another_item(before: &[&str], after: &str) -> bool {
    let known: Vec<&str> = before.iter().flat_map(|text| items_in(text)).collect();
    let named = items_in(after);
    !known.is_empty() && !named.is_empty() && !named.iter().any(|item| known.contains(item))
}

struct Extras {
    located: Regex,
    joined: Regex,
}

impl Extras {
    fn new(items: &[&str], beside: &str, link: &str, verb: &str, count: &str) -> Self {
        let item = items.join("|");
        Self {
            located: Regex::new(&format!(r"\b(?:{beside})\s+{count}(?:{item})\b(?:\s*(?:,|\b(?:{link})\b)\s*{count}(?:{item})\b)*")).expect("place beside household items"),
            joined: Regex::new(&format!(
                r"(?:\b(?:{link})\s+(?:(?:{verb})\s+)?|\+\s*|[,&/;.]\s*(?:{verb})\s+){count}({item})\b|[,&/;]\s*{count}({item})(?:\s*(?:[,&/;.]|\b(?:{link})\b|$)|(?:\s+\w+){{0,2}}\s+(?:gia|giá|bao nhieu|bao nhiêu)\b)"
            )).expect("another job in the request"),
        }
    }

    fn plain(items: &[&str]) -> Self {
        Self::new(items, "gan|canh|sau|duoi|tren|cho|ben", "va|them|cung|kem", r"(?:giat|ve sinh|hut bui|treo|lap|gan|thay|sua|khoan)(?:\s+(?:luon|them|giup))?",
            r"(?:(?:[0-9]+|mot|hai|ba|bon|nam)\s+)?(?:(?:cai|chiec|bo|tam|cay)\s+)?")
    }

    fn marked(items: &[&str]) -> Self {
        Self::new(items, "gần|cạnh|kế|sau|dưới|trên|cho|bên", "và|thêm|cùng|kèm|với", r"(?:giặt|vệ sinh|hút bụi|treo|lắp|gắn|thay|sửa|khoan)(?:\s+(?:luôn|thêm|giúp))?",
            r"(?:(?:[0-9]+|một|hai|ba|bốn|năm)\s+)?(?:(?:cái|chiếc|bộ|tấm|cây)\s+)?")
    }

    fn found(&self, text: &str, own: &[&str]) -> bool {
        self.joined.captures_iter(&self.located.replace_all(text, " ")).filter_map(|found| found.get(1).or_else(|| found.get(2)))
            .any(|item| !own.iter().any(|own| own.split(' ').collect::<Vec<_>>().starts_with(&words(item.as_str()))))
    }
}

pub(crate) fn names_another_job(text: &str, own: &[&str], whole_home: bool) -> bool {
    static HOME: OnceLock<[Extras; 2]> = OnceLock::new();
    static ITEM: OnceLock<[Extras; 2]> = OnceLock::new();
    let [unmarked, marked] = if whole_home {
        HOME.get_or_init(|| [Extras::plain(&CARE), Extras::marked(&MARKED_CARE)])
    } else {
        ITEM.get_or_init(|| [Extras::plain(&[&CARE[..], &FIXTURES[..]].concat()), Extras::marked(&[&MARKED_CARE[..], &MARKED_FIXTURES[..]].concat())])
    };
    let written = written(text);
    let plain = normalize(&written.replace(" với ", " và "));
    unmarked.found(&plain, own) || marked.found(&written, own) || second_action(&plain, own, whole_home)
}

const MANNER: [&str; 50] = ["a", "ah", "anh", "ban", "bn", "khac", "nhieu", "nhiu", "bnhiu", "cac", "can", "chac", "cho", "chu", "co", "cu", "duoc", "em", "gap", "gia", "het", "khong", "khung", "ky", "lai", "len", "minh", "moi", "nao", "nay",
    "ngay", "nhanh", "nhe", "nhu", "no", "nua", "o", "sao", "sap", "som", "tai", "theo", "that", "thu", "toi", "trong", "tu", "vao", "xong", "bao"];

fn second_action(plain: &str, own: &[&str], whole_home: bool) -> bool {
    static HOME: OnceLock<Regex> = OnceLock::new();
    static ITEM: OnceLock<Regex> = OnceLock::new();
    let action = |cell: &'static OnceLock<Regex>, verbs: &str| cell.get_or_init(|| Regex::new(&format!(
        r"(?:\b(?:va|them|cung|kem|roi|xong|san|tien)\s+|[,;.+&]\s*(?:(?:nhan tien|tien the|san|nho|can)\s+)?)(?:{verbs})\s+(?:(?:luon|them|giup|dum|ho|lai|ca)\s+)*(?:(?:[0-9]+|mot|hai|ba|bon|nam)\s+)?(?:(?:cai|chiec|bo|tam|cay|buc|dan)\s+)?([a-z]+(?:\s+[a-z]+)?)"
    )).expect("second action in the request"));
    let found = if whole_home { action(&HOME, "giat|diet|phun|lap|treo|son lai|sua lai|chong tham") } else { action(&ITEM, "giat|son|lap|gan|treo|sua|thay|diet|thao|han|ham|cat") };
    found.captures_iter(plain).any(|found| {
        let object = words(found.get(1).map_or("", |object| object.as_str()));
        object.first().is_some_and(|word| !MANNER.contains(word))
            && !own.iter().any(|own| object.starts_with(&own.split(' ').take(2).collect::<Vec<_>>()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_keep_only_numbers_that_are_written_whole() {
        for (text, expected) in [
            ("thay 2 o cam", vec![(2, "o cam")]), ("thay hai cai o cam", vec![(2, "cai")]), ("nha 60m2", vec![(60, "m2")]), ("nha 60 met vuong", vec![(60, "met vuong")]),
            ("muoi may lanh", vec![(10, "may")]), ("sau muoi met vuong", vec![(0, "met vuong")]), ("muoi hai voi", vec![(0, "voi")]),
            ("mot tram muoi m2", vec![(0, "m2")]), ("45,5 m2", vec![(0, "m2")]), ("2-3 voi", vec![(0, "voi")]), ("2 den 3 voi", vec![(0, "voi")]),
            ("thu nam 2 may lanh", vec![(2, "may")]), ("tu 2 voi den 3 voi", vec![(2, "voi"), (3, "voi")]), ("sofa 3 cho", vec![]),
        ] {
            assert_eq!(counted(text), expected, "{text}");
        }
    }

    #[test]
    fn sizes_cover_open_and_closed_ranges() {
        assert_eq!(area_ranges("duoi 100m2"), vec![(1, 99)]);
        assert_eq!(area_ranges("tu 100 m2 den 200 m2"), vec![(100, 200)]);
        assert_eq!(area_ranges("tren 1.000 m2"), vec![(1001, u32::MAX)]);
        assert_eq!(area_ranges("15.000d/1m2"), vec![]);
        assert_eq!(inch_ranges("65 inch tro len"), vec![(65, u32::MAX)]);
        assert_eq!(inch_ranges("43\" - 55\""), vec![(43, 55)]);
        assert_eq!(seat_ranges("sofa 2-3 cho, hen ngay 24/12 cho em"), vec![(2, 3)]);
    }

    #[test]
    fn a_verb_reaches_only_the_things_it_acts_on() {
        for (text, expected) in [
            ("thay giup minh 2 cai o cam", true), ("thay cong tac va 1 o cam", true), ("thay cong tac o phong khach tang tret va 2 cai o cam", true),
            ("thay den tran phong khach tang hai canh o cam", false), ("khong thay o cam", false), ("khong can thay o cam", false),
            ("thay voi. o cam van tot", false), ("lam tu dien", false),
        ] {
            assert_eq!(acts_on(text, &["thay"], &["o cam", "o dien"]), expected, "{text}");
        }
        assert!(supplied("chua bao gom khung treo", &["khung"], false) && !supplied("chua bao gom khung treo", &["khung"], true));
        assert!(supplied("da bao gom khung treo", &["khung"], true) && !supplied("treo tivi len khung", &["khung"], true));
        assert_eq!(without_past_marker("sofa đã cũ, sofa da, ĐÃ giặt").matches("sofa da").count(), 1);
    }
}
