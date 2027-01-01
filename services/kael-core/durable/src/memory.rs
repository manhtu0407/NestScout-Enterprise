use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::knowledge::valid_item;
use crate::market_evidence::normalize;

const MAX_QUERY: usize = 1000;
const MAX_ITEMS: usize = 5;
const KEPT_CASES: usize = 2;
const MAX_EXAMPLES: usize = 6;
const SAME_KIND: usize = 3;
const NAME_REACH: usize = 5;
pub(crate) const ADDRESS: &str = "[địa chỉ]";

const PLACE_MARKERS: [(&str, &str); 14] = [("đường", "duong"), ("phố", "pho"), ("hẻm", "hem"), ("ngõ", "ngo"), ("ngách", "ngach"), ("kiệt", "kiet"),
    ("chung cư", "chung cu"), ("tòa", "toa"), ("toà", "toa"), ("block", "block"), ("số nhà", "so nha"), ("địa chỉ", "dia chi"), ("mặt tiền", "mat tien"), ("cư xá", "cu xa")];
const PLACE_WORDS: [&str; 9] = ["ở", "o", "tại", "tai", "gần", "gan", "trên", "tren", "đ"];
const STREETS: &str = "3 thang 2, 30 thang 4, an binh, an duong vuong, an khanh, an loc, an nhon, an phu, au co, ba dinh, ba gia, ba hat, ba hom, ba huyen thanh quan, ba thang hai, ba trieu, ba van, bach dang, bau bang,
    bau cat, ben binh dong, ben chuong duong, ben nghe, ben van don, binh gia, binh loi, binh long, binh phu, binh quoi, binh thoi, binh tien, binh trung, bui dinh tuy, bui huu nghia, bui minh truc,
    bui thi xuan, bui vien, ca van thinh, cach mang thang 8, cach mang thang tam, calmette, cao dat, cao lo, cao thang, cay keo, cay tram, chien thang, chu manh trinh, chu van an, cmt8, co bac, co giang,
    cong hoa, cong quynh, cu lao, cuu long, da nam, dang dung, dang tat, dang thuy tram, dang van bi, dang van ngu, dao duy anh, dao duy tu, de tham, dien bien phu, dinh bo linh, dinh tien hoang,
    do phap thuan, do xuan hop, doan van bo, doc lap, dong den, dong ho, dong khoi, dong nai, duong ba trac, duong dinh hoi, duong quang ham, duong tu giang, go dau, go o moi, hai ba trung, ham nghi,
    han hai nguyen, han thuyen, hau giang, hiep binh, hiep binh chanh, hiep binh phuoc, hiep thanh, ho ba kien, ho dac di, ho hao hon, ho tung mau, ho van hue, hoa binh, hoa hao, hoa hung, hoa lan,
    hoa mai, hoa su, hoa thanh, hoang dieu, hoang hoa tham, hoang sa, hoang van thu, hoang viet, hong bang, hong ha, hung phu, hung vuong, huynh dinh hai, huynh man dat, huynh tan phat, huynh van banh,
    kha van can, khanh hoi, kinh duong vuong, ky dong, lac long quan, lam van ben, lanh binh thang, le dai hanh, le duc tho, le hong phong, le lai, le loi, le quang dinh, le thanh ton, le trong tan,
    le van khuong, le van luong, le van sy, le van viet, linh chieu, linh dong, linh trung, linh xuan, luy ban bich, ly chinh thang, ly thai to, ly thuong kiet, ly tu trong, mac dinh chi, man thien,
    minh phung, nam cao, nam ky khoi nghia, ngo gia tu, ngo quyen, ngo tat to, ngo thoi nhiem, nguyen anh thu, nguyen binh khiem, nguyen canh chan, nguyen cong tru, nguyen cu trinh, nguyen dinh chieu,
    nguyen duy trinh, nguyen gia tri, nguyen huu canh, nguyen huu tho, nguyen khoai, nguyen kiem, nguyen oanh, nguyen son, nguyen thai binh, nguyen thai son, nguyen thi dinh, nguyen thi minh khai,
    nguyen thi thap, nguyen thong, nguyen trai, nguyen tri phuong, nguyen trong tuyen, nguyen van cu, nguyen van dau, nguyen van linh, nguyen van qua, nguyen xi, nhat tao, nhieu loc, no trang long,
    ong ich khiem, pasteur, pham hung, pham ngoc thach, pham phu thu, pham the hien, pham van chieu, pham van dong, pham viet chanh, phan chu trinh, phan dang luu, phan dinh phung, phan huy ich,
    phan van hon, phan van tri, phan xich long, pho co dieu, pho quang, phu dinh, phu lam, phu my hung, phu tho, phu tho hoa, quang trung, quoc huong, quoc lo 13, song hanh, su van hanh, suong nguyet anh, ta quang buu,
    ta uyen, tan chanh hiep, tan dinh, tan hoa dong, tan huong, tan ky tan quy, tan quy, tan son, tan son nhat, tan son nhi, tan thoi hiep, tay hoa, tay thanh, thach lam, thang long, thanh cong, thanh loc,
    thanh my loi, thanh thai, thanh xuan, thao dien, thich quang duc, thong nhat, to hien thanh, to ky, to ngoc van, ton dan, ton duc thang, ton that thuyet, tran binh trong, tran hung dao, tran huy lieu,
    tran nao, tran quang dieu, tran quang khai, tran quoc thao, tran van dang, tran van kieu, tran xuan soan, trung my tay, truong chinh, truong dinh, truong phuoc phan, truong sa, truong son, truong tho,
    truong vinh ky, tu xuong, tung thien vuong, ung van khiem, ut tich, van cao, van kiep, vinh khanh, vinh vien, vo oanh, vo thanh trang, vo thi sau, vo van kiet, vo van ngan, vo van tan, vu tung,
    vuon chuoi, vuon lai, xa lo ha noi, xo viet nghe tinh, xom chieu, xom cui, xom dat, yen the";
const SURNAMES: [&str; 34] = ["nguyễn", "trần", "lê", "phạm", "huỳnh", "hoàng", "phan", "vũ", "võ", "đặng", "bùi", "đỗ", "hồ", "ngô", "dương", "lý", "trương",
    "đinh", "tôn", "mạc", "cao", "lương", "lâm", "phùng", "trịnh", "đào", "đoàn", "chu", "châu", "tạ", "thái", "quách", "tống", "la"];
const COUNTED: &str = "phút giây lần tuần độ kg kí lít l inch in btu hp ngựa w kw watt v volt a ampe cm mm m m3 mét met đồng vnd usd k tr tỷ tỉ củ cũ hàng loại kiểu mẫu chỗ phần nửa tuổi gạch viên miếng thanh sợi đoạn lớp khối hộp chai thùng xe đứa cặp đôi
    hôm am h g sáng chiều tối trưa bàn lẻ size li ly bước tiếng bóng chậu cây cục tờ con ốc vít quả trái lon bao bức dãy ô khung thợ bé thanh bậc mái lỗ bản vết vị samsung lg sony tcl casper panasonic daikin toshiba sharp electrolux aqua midea gree mitsubishi hitachi";
const SIZED: [&str; 9] = ["tivi", "tv", "lanh", "giat", "inch", "samsung", "lg", "sony", "model"];
const DISTRICTS: [&str; 14] = ["phu nhuan", "binh thanh", "go vap", "tan binh", "tan phu", "binh tan", "thu duc", "binh chanh", "nha be", "hoc mon", "cu chi", "can gio", "sai gon", "ho chi minh"];
const CUES: [&str; 26] = ["nha", "em", "minh", "toi", "tui", "anh", "chi", "so", "o", "tai", "qua", "den", "ghe", "gan", "tren", "sang", "ve", "phong", "tho", "co", "chu", "bac", "dc", "tret", "goc", "cho"];
const STREET_MARKERS: usize = 6;
const DIVISIONS: [&str; 7] = ["quận", "quan", "phường", "huyện", "tp", "q", "p"];
const HOME_WORDS: &str = "ổ ở cắm công tắc đèn quạt cầu dao dây điện chuông vòi bồn ống nước sen lavabo bếp máy lạnh điều giặt sofa nệm thảm rèm ghế kệ tủ cửa khóa khoá sơn tranh giá tivi tv wifi camera nhà phòng tầng lầu căn cái chiếc bộ tấm cánh m2 mét ngang dàn giàn
    ngàn triệu nghìn người ngày giờ tháng năm bị đang đã không ko em mình tôi anh chị thay sửa lắp treo vệ sinh hư hỏng rò rỉ nghẹt chảy có còn muốn nhờ giúp và với cho thoát này thì mà hết bao một hai ba bốn sáu bảy tám chín mười dài ngắn gối tựa chân kính bóng gỗ nhôm";
const LEADING_NAMES: [&str; 10] = ["ba", "hai", "nam", "sau", "bay", "tam", "co", "an", "dan", "gia"];
const MIDDLE_NAMES: &str = "văn thị thùy thuỳ duy công hữu đức minh ngọc quang đình xuân tri trí thế";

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

struct Known {
    marked: HashSet<&'static str>,
    bare: HashSet<String>,
}

impl Known {
    fn of(list: &'static str) -> Self { Known { marked: list.split_whitespace().collect(), bare: list.split_whitespace().map(normalize).collect() } }

    fn has(&self, raw: &str, plain: &str, unaccented: bool) -> bool { self.marked.contains(raw.to_lowercase().as_str()) || unaccented && self.bare.contains(plain) }
}

fn same(raw: &str, plain: &str, (marked, unmarked): (&str, &str)) -> bool {
    let raw = raw.to_lowercase();
    raw == marked || (raw.is_ascii() && plain == unmarked)
}

fn address_spans(text: &str) -> Vec<(usize, usize)> {
    static HOME: OnceLock<Known> = OnceLock::new();
    static COUNTS: OnceLock<Known> = OnceLock::new();
    static MIDDLES: OnceLock<Known> = OnceLock::new();
    static STREET_NAMES: OnceLock<HashMap<&str, Vec<Vec<&str>>>> = OnceLock::new();
    let (home, counts, middles) = (HOME.get_or_init(|| Known::of(HOME_WORDS)), COUNTS.get_or_init(|| Known::of(COUNTED)), MIDDLES.get_or_init(|| Known::of(MIDDLE_NAMES)));
    let words = split(text);
    let raw = |index: usize| &text[words[index].start..words[index].end];
    let adjoining = |index: usize| index + 1 < words.len() && !text[words[index].end..words[index + 1].start].contains(['.', ',', ';', '?', '!', '\n', ':', '(', ')']);
    let run = |from: usize, limit: usize, keep: &dyn Fn(usize) -> bool| {
        let mut end = from;
        while end < words.len() && end - from < limit && keep(end) && (end == from || adjoining(end - 1)) { end += 1; }
        end
    };
    let streets = STREET_NAMES.get_or_init(|| STREETS.split(',').fold(HashMap::new(), |mut names: HashMap<&str, Vec<Vec<&str>>>, street| {
        let parts: Vec<&str> = street.split_whitespace().collect();
        names.entry(parts[0]).or_default().push(parts);
        names
    }));
    let known = |from: usize| streets.get(words.get(from)?.plain.as_str())?.iter().filter(|parts| from + parts.len() <= words.len()
        && parts.iter().enumerate().all(|(offset, part)| words[from + offset].plain == *part)).map(|parts| from + parts.len()).max();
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
    let unaccented = text.is_ascii();
    let place_name = |index: usize| capitalised(index) && index + 1 < words.len() && adjoining(index) && capitalised(index + 1) && !unaccented && LEADING_NAMES.contains(&raw(index).to_lowercase().as_str());
    let surname = |index: usize| { let lowered = raw(index).to_lowercase(); SURNAMES.iter().any(|name| *name == lowered || lowered.is_ascii() && normalize(name) == lowered) };
    let full_name = |index: usize| surname(index) && index + 2 < words.len() && adjoining(index) && middles.has(raw(index + 1), &words[index + 1].plain, raw(index + 1).is_ascii());
    let ordinary = |index: usize| words[index].plain.ends_with("m2") || home.has(raw(index), &words[index].plain, raw(index).is_ascii()) && !place_name(index) && !full_name(index) || division(index);
    let counted = |index: usize| counts.has(raw(index), &words[index].plain, unaccented);
    let district = |index: usize| division(index) || DISTRICTS.iter().any(|name| name.split(' ').enumerate().all(|(offset, part)| index + offset < words.len() && words[index + offset].plain == part));
    let unit = |index: usize| -> Option<usize> {
        let from = index + if words[index].plain == "can" && index + 1 < words.len() && words[index + 1].plain == "ho" { 2 } else { 1 };
        let code = words.get(from).filter(|_| matches!(words[index].plain.as_str(), "can" | "phong") && adjoining(index))?.plain.as_str();
        let digits = code.chars().filter(char::is_ascii_digit).count();
        let letters = code.chars().filter(char::is_ascii_alphabetic).count();
        let next = adjoining(from).then_some(from + 1);
        (letters <= 2 && !code.ends_with('m') && !code.ends_with("m2") && (digits >= 3 && digits <= 6 || letters > 0 && digits > 0 && code.starts_with(|ch: char| ch.is_ascii_alphabetic()))
            && !next.is_some_and(|next| counted(next) || words[next].plain == "m2")).then_some(from)
    };
    let named = |from: usize, sure: bool| -> usize {
        if from >= words.len() { return from; }
        if let Some(end) = known(from) { return end; }
        if ordinary(from) || marker_at(from).is_some() { return from; }
        if full_name(from) { return run(from, 4, &|index| index < from + 3 || !ordinary(index) && !house_number(&words[index].plain)); }
        if capitalised(from) { return run(from, NAME_REACH, &|index| capitalised(index) && !house_number(&words[index].plain)); }
        let surname = surname(from);
        if !surname && !sure { return from; }
        let end = run(from, if surname { 4 } else { 2 }, &|index| !ordinary(index) && !house_number(&words[index].plain));
        if sure || end > from + 1 { end } else { from }
    };
    let unmarked = |number: usize| -> usize {
        let from = number + 1;
        let counted = |index: usize| ordinary(index) || counted(index);
        if number > 0 && adjoining(number - 1) && SIZED.contains(&words[number - 1].plain.as_str()) { return from; }
        if from >= words.len() || !adjoining(number) || counted(from) { return from; }
        let end = (from + 1..words.len().min(from + 5)).take_while(|index| adjoining(index - 1)).find(|index| district(*index))
            .unwrap_or_else(|| run(from, 4, &|index| !counted(index) && !house_number(&words[index].plain)));
        let cued = number == 0 || !adjoining(number - 1) || CUES.contains(&words[number - 1].plain.as_str());
        let placed = end < words.len() && district(end);
        let long = words[number].plain.chars().filter(char::is_ascii_digit).count() >= 2;
        if end > from + 1 && (placed || cued && long) || end == from + 1 && placed && cued && long { end } else { from }
    };
    let figure = |index: usize| {
        let word = words[index].plain.as_str();
        let mut parts = word.split('/');
        let day = parts.next().and_then(|part| part.parse::<u8>().ok());
        let month = parts.next().and_then(|part| part.parse::<u8>().ok());
        let year = parts.next();
        let weekday = index >= 2 && matches!((words[index - 2].plain.as_str(), words[index - 1].plain.as_str()),
            ("thu", "hai" | "ba" | "tu" | "nam" | "sau" | "bay" | "2" | "3" | "4" | "5" | "6" | "7") | ("chu", "nhat"));
        let hour = index > 0 && words[index - 1].plain.split_once('h').is_some_and(|(hour, minutes)| {
            hour.parse::<u8>().is_ok_and(|hour| hour < 24) && (minutes.is_empty() || minutes.parse::<u8>().is_ok_and(|minutes| minutes < 60))
        });
        let dated = matches!(day, Some(1..=31)) && matches!(month, Some(1..=12)) && parts.next().is_none()
            && year.is_none_or(|year| year.len() == 4 && year.parse::<u16>().is_ok_and(|year| (1900..=2199).contains(&year)))
            && index > 0 && (weekday || hour || matches!(raw(index - 1).to_lowercase().as_str(), "ngày" | "ngay" | "hôm" | "sáng" | "trưa" | "chiều" | "tối" | "mai" | "lúc"));
        let next = adjoining(index).then_some(index + 1);
        let placed = index > 0 && adjoining(index - 1) && matches!(raw(index - 1).to_lowercase().as_str(), "số" | "so") || !dated && next.and_then(marker_at).is_some_and(|(end, _)| end < words.len() && !ordinary(end));
        !placed && (word == "24/7" || dated || ["1/2", "1/3", "2/3", "1/4", "3/4"].contains(&word)) && !next.is_some_and(|next| capitalised(next) || known(next).is_some())
    };
    let after_name = |end: usize| {
        let listed = end < words.len() && text[words[end - 1].end..words[end].start].trim() == ",";
        let at = if end + 1 < words.len() && (listed || adjoining(end - 1)) && matches!(raw(end).to_lowercase().as_str(), "số" | "so") { end + 1 } else { end };
        let followed = |index: usize| adjoining(index) && !words[index].plain.contains('/') && !division(index + 1) && (counted(index + 1) && !(words[index + 1].plain == "tho" && words[index].plain.len() >= 2) || words[index].plain.len() < 2 && ordinary(index + 1));
        if at < words.len() && (at > end || adjoining(at - 1)) && house_number(&words[at].plain) && !followed(at) { at + 1 } else { end }
    };
    let mut hidden: Vec<(usize, usize)> = Vec::new();
    let mut index = 0;
    while index < words.len() {
        if let Some(code) = unit(index) {
            let end = if adjoining(code) && code + 1 < words.len() && capitalised(code + 1) { named(code + 1, false) } else { code + 1 };
            hidden.push((words[code].start, words[end - 1].end));
            index = end;
            continue;
        }
        if let Some(name) = known(index).filter(|name| (*name > index + 1 || words[index].plain == "cmt8") && after_name(*name) > *name) {
            let end = after_name(name);
            hidden.push((words[index].start, words[end - 1].end));
            index = end;
            continue;
        }
        let marker = marker_at(index);
        let on_street = marker.is_some_and(|(_, street)| street);
        let marker = marker.map(|(end, _)| end);
        let ordered = marker.filter(|at| on_street && at + 1 < words.len() && words[*at].plain == "so" && house_number(&words[at + 1].plain)).map(|at| at + 1);
        let start = ordered.or(marker).or_else(|| PLACE_WORDS.contains(&raw(index).to_lowercase().as_str()).then_some(index + 1)).unwrap_or(index);
        let measured = start + 1 < words.len() && marker.is_none() && counted(start + 1) && (known(start + 1).is_none() || words[start].plain.len() < 2 && !capitalised(start + 1) && known(start + 1) == Some(start + 3));
        let numbered = if start < words.len() && house_number(&words[start].plain) && !measured && !(start == index && figure(start)) && known(start).is_none() { start + 1 } else { start };
        let has_number = numbered > start;
        if start == index && !has_number { index += 1; continue; }
        let street = known(numbered).is_none() && PLACE_MARKERS.iter().take(STREET_MARKERS).any(|marker| numbered < words.len() && same(raw(numbered), &words[numbered].plain, *marker));
        let from = if has_number && street { numbered + 1 } else { numbered };
        let located = marker.is_some() || street;
        let end = if has_number && !adjoining(start) { from } else if marker.is_some() || has_number || known(from).is_some() || (from < words.len() && capitalised(from) && start > index) {
            named(from, located)
        } else { from };
        let end = if end == from && has_number && !located { unmarked(start) } else { end };
        let end = if end == from && has_number && !located && from + 1 < words.len() && adjoining(start) && matches!(raw(from).to_lowercase().as_str(), "ở" | "o") { known(from + 1).unwrap_or(end) } else { end };
        let end = if has_number && street && from + 1 < words.len() && words[from].plain == "so" && house_number(&words[from + 1].plain) { from + 2 } else { end };
        let end = if end == from && has_number && street && from < words.len() && house_number(&words[from].plain) { from + 1 } else { end };
        let end = if end > from && !has_number { after_name(end) } else { end };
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

pub(crate) fn stated_address(text: &str) -> Option<String> {
    static APART: OnceLock<Regex> = OnceLock::new();
    static ELSEWHERE: OnceLock<Regex> = OnceLock::new();
    static LEAD: OnceLock<Regex> = OnceLock::new();
    let spans = address_spans(text);
    let (mut start, end) = (spans.first()?.0, spans.last()?.1);
    let apart = APART.get_or_init(|| Regex::new(r"(?i)[.;!?\n]|\b(?:qua|tới|toi|đến|den|sang|về|ve|và|va|với|voi|hoặc|hoac|hay|ra)\b").expect("two places in one message"));
    if spans.windows(2).any(|pair| pair[1].0 - pair[0].1 > 40 || apart.is_match(&text[pair[0].1..pair[1].0])) { return None; }
    let opened = text[..start].rfind(['.', ';', '!', '?', '\n']).map_or(0, |at| at + 1);
    let closed = text[end..].find(['.', ';', '!', '?', '\n']).map_or(text.len(), |at| end + at);
    let elsewhere = ELSEWHERE.get_or_init(|| Regex::new(r"(?i)\b(?:không phải|khong phai|đừng|cũ|hồi trước|hoi truoc|lần trước|lan truoc|hôm trước|hom truoc|bữa trước|hả|phải không|phai khong|ở đâu|o dau|chi nhánh|chi nhanh|văn phòng|van phong|bên bạn|ben ban)\b").expect("a place that is not the visit"));
    if elsewhere.is_match(&text[opened..closed]) { return None; }
    let lead = LEAD.get_or_init(|| Regex::new(r"(?i)(?:\b(?:chung cư|chung cu|căn hộ|can ho|căn|can|phòng|phong|số nhà|so nha|số|tòa|toà|block|đường|hẻm|ngõ|ngách|kiệt)\s+)+$").expect("the words that open an address"));
    start = lead.find(&text[..start]).map_or(start, |found| found.start());
    let words: Vec<Word> = split(&text[end..]);
    let rest = &text[end..];
    let (mut taken, mut at) = (0, 0);
    let joined = |from: usize, to: usize| rest[from..to].chars().all(|ch| ch.is_whitespace() || matches!(ch, ',' | '.' | '-'));
    let district = |at: usize| DISTRICTS.iter().map(|name| name.split(' ').collect::<Vec<_>>()).find(|name| at + name.len() <= words.len() && name.iter().zip(&words[at..]).all(|(part, word)| word.plain == *part)).map(|name| name.len());
    while at < words.len() && joined(taken, words[at].start) {
        let plain = words[at].plain.as_str();
        let numbered = plain.strip_prefix(['q', 'p']).is_some_and(|number| !number.is_empty() && number.chars().all(|ch| ch.is_ascii_digit()));
        let division = if plain == "thanh" && words.get(at + 1).is_some_and(|word| word.plain == "pho") { 2 } else { usize::from(DIVISIONS.iter().any(|name| normalize(name) == plain)) };
        let reach = if numbered { 1 } else if let Some(length) = district(at) { length } else if division > 0 && at + division < words.len() && joined(words[at + division - 1].end, words[at + division].start) { division + district(at + division).unwrap_or(1) } else { break };
        at += reach;
        taken = words[at - 1].end;
    }
    let address = text[start..end + taken].trim();
    let named = split(address).iter().filter(|word| word.plain.chars().all(|ch| ch.is_ascii_alphabetic())).count();
    (named >= 2 && address.chars().any(|ch| ch.is_ascii_digit()) && address.chars().count() <= 200 && !address.chars().any(char::is_control)).then(|| address.to_owned())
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
    let cases = found.iter().filter(|(_, sourced, _)| !sourced).count().min(KEPT_CASES);
    let mut room = MAX_ITEMS - cases;
    let kept: Vec<(bool, Value)> = found.into_iter().filter(|(_, sourced, _)| !sourced || { let fits = room > 0; room = room.saturating_sub(1); fits }).map(|(_, sourced, item)| (sourced, item)).take(MAX_ITEMS).collect();
    let enough = kept.iter().any(|(sourced, _)| *sourced);
    let items: Vec<Value> = kept.into_iter().map(|(_, item)| item).collect();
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
    fn the_address_of_a_visit_is_read_whole_and_a_doubtful_place_is_left_out() {
        for (text, address) in [
            ("mai 9h sáng qua bắn giùm mình cái kệ bếp với treo cái rèm phòng khách nha, 2 việc luôn. nhà 88 Trần Hưng Đạo q5, tổng nhiêu tiền vậy", "88 Trần Hưng Đạo q5"),
            ("12 Lê Lợi quận 1, sáng mai 8h. mà thợ tới coi rồi mình không sửa nữa thì có mất tiền không", "12 Lê Lợi quận 1"),
            ("nhà mình ở hẻm 45/3 Lê Văn Sỹ, phường 12, quận Phú Nhuận nha, thay 2 ổ cắm", "hẻm 45/3 Lê Văn Sỹ, phường 12, quận Phú Nhuận"),
            ("qua 56 thảo điền, tp thủ đức sửa máy lạnh", "56 thảo điền, tp thủ đức"),
            ("nha em o 34 dang van bi, thay voi", "34 dang van bi"),
            ("Địa chỉ 18 Đường số 7, Quận 7, TP.HCM. Mình muốn thợ đến lúc 9 giờ sáng thứ Bảy 02/01/2027. Bạn mở thẻ để mình kiểm tra lại trước khi gửi nhé.", "18 Đường số 7, Quận 7, TP.HCM"),
            ("Địa chỉ 18 Đường số 7. 9h 02/01/2027 nhé", "18 Đường số 7"),
            ("Chủ nhật 03/01, ở 12/3 Lê Lợi quận 1", "12/3 Lê Lợi quận 1"),
        ] {
            assert_eq!(stated_address(text).as_deref(), Some(address), "{text}");
        }
        for text in ["chuyển đồ từ 12 Lê Lợi qua 88 Trần Hưng Đạo", "thay 2 ổ cắm phòng 3", "sửa máy lạnh ở quận 7", "NestScout ở 12 Lê Lợi hả?", "không phải 12 Lê Lợi đâu nha", "giặt sofa 3 chỗ giá 500k", "lần trước làm ở 12 Lê Lợi rồi đó"] {
            assert_eq!(stated_address(text), None, "{text}");
        }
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
            ("Nhà em ở 34 Đặng Văn Bi, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("Nhà em ở 34 Bà Hom, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("Nhà em ở 34 Cô Giang, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("Nhà em ở 34 Thành Thái, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("Nhà em ở 34 Ba Vân, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("nha em o 34 dang van bi, thay voi", "nha em o [địa chỉ], thay voi"),
            ("nha em o 34 pho co dieu, thay voi", "nha em o [địa chỉ], thay voi"),
            ("Nhà em ở 34 Nam Thắng Lợi, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("nhà em ở 34 đặng văn sơn, thay vòi", "nhà em ở [địa chỉ], thay vòi"),
            ("nha em o 34 dang van son, thay voi", "nha em o [địa chỉ], thay voi"),
            ("nhà em ở 34 điền hải, thay vòi", "nhà em ở [địa chỉ], thay vòi"),
            ("nhà em ở 34 bông sao, thay vòi", "nhà em ở [địa chỉ], thay vòi"),
            ("em 7 kênh tẻ phú nhuận, thay vòi", "em [địa chỉ] phú nhuận, thay vòi"),
            ("nhà em 34 cây keo thay vòi", "nhà em [địa chỉ] thay vòi"),
            ("12 hoa lan phú nhuận, thay vòi", "[địa chỉ] phú nhuận, thay vòi"),
            ("Em ở căn 1205 chung cư Sunrise City", "Em ở căn [địa chỉ] chung cư [địa chỉ]"),
            ("căn hộ A12-05 Vinhomes, sửa vòi", "căn hộ [địa chỉ], sửa vòi"),
            ("số nhà 12, block b nha", "[địa chỉ], [địa chỉ] nha"),
            ("đường Lê Văn Sỹ số 45, thay vòi", "[địa chỉ], thay vòi"),
            ("Nhà em ở 35 đường số 7, thay vòi", "Nhà em ở [địa chỉ], thay vòi"),
            ("Nguyễn Trãi 12, thay vòi", "[địa chỉ], thay vòi"),
            ("35 đường 7 phường Tân Kiểng, thay vòi", "[địa chỉ] phường Tân Kiểng, thay vòi"),
            ("em ở Lê Văn Sỹ 45/7, thay vòi", "em ở [địa chỉ], thay vòi"),
            ("le van sy 45/7 q3, thay voi", "[địa chỉ] q3, thay voi"),
            ("Nguyễn Trãi 12 q5, thay vòi", "[địa chỉ] q5, thay vòi"),
            ("Lê Văn Sỹ 45/7 nhà em bị nghẹt", "[địa chỉ] nhà em bị nghẹt"),
            ("số nhà 1/2, thay vòi", "số nhà [địa chỉ], thay vòi"),
            ("nha em hem 1/2, thay voi", "nha em [địa chỉ], thay voi"),
            ("Nhà ở 24/7 Nguyễn Trãi", "Nhà ở [địa chỉ]"), ("em ở số 24/7", "em ở số [địa chỉ]"), ("nhà 24/7 hẻm Bà Tô", "nhà [địa chỉ]"), ("ngày 25/12 đường Lê Lợi", "ngày 25/12 [địa chỉ]"), ("Âu Cơ 88 thợ qua giùm", "[địa chỉ] thợ qua giùm"),
            ("em ở 3/4 ấp 2 xã Tân Kiên", "em ở [địa chỉ] ấp 2 xã Tân Kiên"),
            ("Trần Hưng Đạo 120 thay vòi", "[địa chỉ] thay vòi"),
            ("CMT8 220, thay vòi", "[địa chỉ], thay vòi"),
            ("Ở Lê Văn Sỹ số 45, thay vòi", "Ở [địa chỉ], thay vòi"),
            ("đường Phan Văn Hớn, số 220, thay vòi", "[địa chỉ], thay vòi"),
            ("nha 5 phan van hon, thay voi", "nha [địa chỉ], thay voi"),
            ("le van sy so 45, thay voi", "[địa chỉ], thay voi"),
            ("88 phan van hon q12, thay voi", "[địa chỉ] q12, thay voi"),
            ("nhà 220 ở phan văn hớn thay vòi", "nhà [địa chỉ] thay vòi"),
            ("nhà em 1/2 Lê Văn Sỹ, thay vòi", "nhà em [địa chỉ], thay vòi"),
            ("sáng 25/12 Lê Lợi nha, thay vòi", "sáng [địa chỉ] nha, thay vòi"),
            ("Gọi em 0909 123 456 hoặc tu.an@gmail.com nha", "Gọi em [liên hệ] hoặc [liên hệ] nha"),
        ] {
            assert_eq!(query(text).as_deref(), Some(shown), "{text}");
        }
    }

    #[test]
    fn job_details_survive_the_address_mask() {
        for text in ["9 giờ sáng thứ Bảy 02/01/2027", "thứ 7 02/01", "ngày 2/1/2027", "ngày 25/12 thợ qua được không", "tối 25/12 nha", "Thợ có làm 24/7 không", "lau 1/2 căn thôi", "thay 1/2 đường ống nước", "Tường có 16 vết nứt", "Giặt ghế cho 25 vị khách", "Thi công 2 cái, thành công 3 cái", "Đường ống nước bị nghẹt", "duong ong nuoc bi nghet", "Đường dây điện nóng", "Thay 2 Ổ Cắm phòng khách", "Giặt 1 bộ sofa 3 chỗ, 2 nệm 1m6",
            "Tổng vệ sinh nhà 60 m2, 2 tầng", "Máy lạnh báo lỗi E5", "Hoàng Sa là của nước nào", "Tủ trên bếp bị sệ, thay 2 bản lề", "Nhà ở tầng 12, cửa kính bị kẹt",
            "Tổng vệ sinh căn hộ chung cư 60m2 một tầng", "Giặt 4 vỏ gối tựa sofa", "giat 4 vo goi tua sofa", "Cửa kính nứt một đường dài", "Daikin 12000 BTU không mát", "Máy lạnh Panasonic 9000 BTU", "Thay giúp cho 12 bóng downlight", "Em có 30 chậu cây cần dọn", "Bơm 2 cây keo quanh bồn rửa", "Ve sinh 12 Dan Lanh May Lanh", "tivi 65 coocaa treo quận 7", "tivi 55 samsung treo tường quận 7", "Thay 2 Cửa Kính phòng tắm", "Dọn căn 120 mét vuông", "Sơn phòng 20 m2", "Mã máy 45678 Samsung không lạnh", "Nhà em 45 mét vuông một tầng", "em cần gấp trong 30 phút nữa",
            "Tủ cao 2 m, 15 bản lề bị gỉ", "nhà 12 năm chưa sơn", "tới 12 giờ trưa thợ mới qua", "Có 20 phần trăm gạch bị bong", "Máy bơm 1 HP kêu to", "Rò gas thì gọi 114. Nấu xong nhớ khóa van bình"] {
            assert_eq!(query(text).as_deref(), Some(text));
        }
        assert_eq!(hide_addresses("thứ Bảy 02/01/2027, hẻm 12/3 Lê Lợi"), format!("thứ Bảy 02/01/2027, {ADDRESS}"));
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
        let pages = |cases: usize| { let mut rows: Vec<Value> = (1..=6).map(|at| row(&format!("fact.f{at}"), "product_fact", json!(0.9), 0.9, Value::Null)).collect();
            rows.extend((1..=cases).map(|at| row(&format!("case.c{at}"), "synthetic_case", json!(0.6), 0.6, Value::Null))); order(&result(rows)) };
        assert_eq!(pages(3), ["fact.f1", "fact.f2", "fact.f3", "case.c1", "case.c2"]);
        assert_eq!((pages(1).len(), pages(1)[4].as_str(), pages(0)[4].as_str()), (5, "case.c1", "fact.f5"));
        let mut cases: Vec<Value> = (1..=6).map(|at| row(&format!("case.c{at}"), "synthetic_case", json!(0.95), 0.9, Value::Null)).collect();
        cases.push(row("fact.f1", "product_fact", json!(0.95), 0.9, Value::Null));
        assert_eq!(order(&result(cases)), ["fact.f1", "case.c1", "case.c2", "case.c3", "case.c4"]);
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
