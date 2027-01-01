use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

#[cfg(any(target_arch = "wasm32", test))]
use crate::util::{parse_iso_ms, parse_user_instant_ms};
use crate::util::vietnam_date;

const DAY_MS: i64 = 86_400_000;
const OFFSET_MS: i64 = 25_200_000;
const WEEKDAYS: [&str; 7] = ["Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư"];

fn civil(now: i64) -> (String, i64) {
    (vietnam_date(now.max(0) as u64), (now + OFFSET_MS).div_euclid(DAY_MS))
}

fn named(now: i64) -> String {
    let (date, day) = civil(now);
    let parts: Vec<&str> = date.split('-').rev().collect();
    format!("{} {}", WEEKDAYS[day.rem_euclid(7) as usize], parts.join("/"))
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn request_limit(requests: &[(Option<i64>, bool)], now: i64) -> Option<&'static str> {
    let midnight = now - (now + OFFSET_MS).rem_euclid(DAY_MS);
    if requests.iter().filter(|(_, open)| *open).count() >= 5 { return Some("open_request_limit"); }
    (requests.iter().filter(|(sent, _)| sent.is_some_and(|sent| sent >= midnight)).count() >= 10).then_some("daily_request_limit")
}

pub(crate) fn today(now: i64) -> String {
    let clock = (now + OFFSET_MS).rem_euclid(DAY_MS) / 60_000;
    let ahead: Vec<String> = (1..=7).map(|days| named(now + days * DAY_MS)).collect();
    format!("Today's date: {} (Asia/Ho_Chi_Minh). It is {:02}:{:02} on {}. The next days are {}. Work out hôm nay, tối nay, mai, mốt, cuối tuần or a weekday from this list and write preferred_time with the weekday and the full date. Never record or suggest a time that has already passed; if the customer names one, say so and ask for a new time.",
        civil(now).0, clock / 60, clock % 60, named(now), ahead.join(", "))
}

static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
    r"(?-u:\b)(?:([0-9]{1,2})/([0-9]{1,2})(?:/([0-9]{4}))?|([0-9]{1,2})-([0-9]{1,2})-([0-9]{4})|([0-9]{4})-([0-9]{2})-([0-9]{2}))(?-u:\b)").expect("calendar date"));

fn dates(text: &str, now: i64) -> Vec<String> {
    let today = civil(now).0;
    let (year, month): (i64, i64) = (today[..4].parse().unwrap_or(0), today[5..7].parse().unwrap_or(0));
    DATE.captures_iter(text).filter_map(|found| {
        let number = |index: usize| found.get(index).and_then(|part| part.as_str().parse::<i64>().ok());
        let (day, of, stated) = [(1, 2, 3), (4, 5, 6), (9, 8, 7)].into_iter().find_map(|(day, of, year)| Some((number(day)?, number(of)?, number(year))))?;
        if !(1..=31).contains(&day) || !(1..=12).contains(&of) { return None; }
        let turned = stated.is_none() && of + 6 <= month;
        Some(format!("{:04}-{of:02}-{day:02}", stated.unwrap_or(year + i64::from(turned))))
    }).collect()
}

pub(crate) fn passed(text: &str, now: i64) -> bool {
    let (dates, today) = (dates(text, now), civil(now).0);
    !dates.is_empty() && dates.iter().all(|date| *date < today)
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn moment(text: &str, now: i64) -> Option<i64> {
    static CLOCK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?-u:\b)([0-9]{1,2})(?:(?::|\s*(?:giờ|gio|h)\s*)([0-9]{2})(?-u:\b)|\s*(?:giờ|gio|h)(\s*(?:rưỡi|ruoi))?)").expect("clock time"));
    static LOOSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?:^|[^\p{L}])(?:từ|sau|trước|truoc|hoặc|hoac)(?:$|[^\p{L}])|[0-9]\s*(?:-|–|~|đến|den|tới|hay)\s*[0-9]").expect("open ended time"));
    static PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[^\p{L}])(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)").expect("part of day"));
    let mut days = dates(text, now);
    days.dedup();
    let [day] = days.as_slice() else { return None };
    let clock = DATE.replace_all(text, ",").to_lowercase();
    if LOOSE.is_match(&clock) { return None; }
    let mut times = CLOCK.captures_iter(&clock).filter(|found| !clock[found.get(0).map_or(0, |whole| whole.end())..].starts_with(char::is_alphanumeric));
    let (Some(found), None) = (times.next(), times.next()) else { return None };
    let mut parts: Vec<&str> = PART.captures_iter(&clock).filter_map(|part| part.get(1)).map(|part| match part.as_str() { "sang" => "sáng", "trua" => "trưa", "chieu" => "chiều", "toi" => "tối", said => said }).collect();
    parts.dedup();
    let hour: i64 = found[1].parse().ok()?;
    let minute: i64 = found.get(2).map_or(Some(if found.get(3).is_some() { 30 } else { 0 }), |minute| minute.as_str().parse().ok())?;
    let hour = match (parts.as_slice(), hour) {
        ([], 6..=23) | (["sáng"], 5..=11) | (["trưa"], 10..=13) | (["chiều"], 12..=18) | (["tối"], 17..=23) => hour,
        (["trưa"], 1..=2) | (["chiều"], 1..=6) | (["tối"], 5..=11) => hour + 12,
        _ => return None,
    };
    parse_iso_ms(&format!("{day}T{hour:02}:{minute:02}:00+07:00"))
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn instant(raw: &str, now: i64) -> Option<i64> {
    static JOINED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([0-9])T([0-9])").expect("date joined to a clock time"));
    parse_user_instant_ms(raw.trim()).or_else(|| moment(&dated(&JOINED.replace(raw.trim(), "$1 $2"), now), now)).filter(|at| *at > now)
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn cause(reason: &str) -> String {
    static EXACT: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)[0-9]\s*(?:h|giờ|:[0-9]{2}|/[0-9])|(?:^|[^\p{L}])(?:chủ nhật|thứ (?:hai|ba|tư|năm|sáu|bảy))(?:[^\p{L}]|$)").expect("an exact day or hour in the reason"));
    static NEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(^|[^\p{L}])(?:(?:(?:ngày|sáng|trưa|chiều|tối|đêm)\s+)?(?:mai|mốt)|(?:hôm|sáng|trưa|chiều|tối|đêm)\s+nay)(?:\s+|([^\p{L}])|$)").expect("a day word in the reason"));
    let kept: String = reason.split_inclusive(['.', '!', '?', '\n']).filter(|sentence| !EXACT.is_match(sentence)).collect();
    let kept = NEAR.replace_all(&kept, "$1$2").replace(" ,", ",").replace(" .", ".");
    let mut letters = kept.trim_matches(|ch: char| ch.is_whitespace() || ch == ',').chars();
    letters.next().map(|first| first.to_uppercase().chain(letters).collect()).unwrap_or_default()
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn meant(message: &str, now: i64) -> String {
    static NEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?-u:\b)(?:(?:(?:ngày|sáng|trưa|chiều|tối|đêm) )?(mai|mốt)|(?:hôm|sáng|trưa|chiều|tối|đêm) nay)(?:[^\p{L}]|$)").expect("a day word in the message"));
    let mut said: Vec<(&str, i64)> = NEAR.captures_iter(message).filter_map(|found| {
        let days = match found.get(1).map(|word| word.as_str()) { None => 0, Some("mai") => 1, Some(_) => 2 };
        found.get(0).map(|whole| (whole.as_str().trim_end_matches(|ch: char| !ch.is_alphabetic()), days))
    }).collect();
    said.dedup();
    if said.is_empty() { return String::new(); }
    let days: Vec<String> = said.iter().map(|(word, days)| format!("\"{word}\" is {}", named(now + days * DAY_MS))).collect();
    format!(" In the latest message {}.", days.join(", "))
}

fn weekday(text: &str, now: i64) -> Option<i64> {
    static BARE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^mai(?:[^\p{L}]|$)").expect("tomorrow on its own"));
    static NAMED: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?:^|[^\p{L}])(?:(?:thứ|thu) ?(hai|ba|tư|tu|năm|nam|sáu|sau|bảy|bay|[2-7])|(chủ nhật|chu nhat|cn))(?:[^\p{L}\p{N}]|$)").expect("a day of the week"));
    static LATER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)(?:tuần|tuan) (?:sau|tới|toi)").expect("the week after"));
    if BARE.is_match(text) { return Some(1); }
    let mut said = NAMED.captures_iter(text).filter_map(|found| Some(match found.get(1).map(|day| day.as_str().to_lowercase()) {
        None => { found.get(2)?; 6 }
        Some(day) => match day.as_str() { "hai" | "2" => 0, "ba" | "3" => 1, "tư" | "tu" | "4" => 2, "năm" | "nam" | "5" => 3, "sáu" | "sau" | "6" => 4, _ => 5 },
    }));
    let (Some(day), None) = (said.next(), said.next()) else { return None };
    let today = (civil(now).1 + 3).rem_euclid(7);
    let ahead: i64 = (day - today).rem_euclid(7);
    if LATER.is_match(text) { return Some(7 - today + day); }
    (ahead > 0).then_some(ahead)
}

pub(crate) fn dated(text: &str, now: i64) -> String {
    static NEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?:^|[^\p{L}])(?:(hôm nay|hom nay|(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi) nay)|((?:ngày|ngay|sáng|sang|trưa|trua|chiều|chieu|tối|toi) mai)|((?:ngày |ngay |sáng |sang |chiều |chieu |tối |toi )?(?:mốt|ngày kia|ngay kia)))(?:[^\p{L}]|$)").expect("a day near today"));
    static AWAY: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?-u:\b)([0-9]{1,2})(?:\s*(?:-|–|đến|den|tới|toi)\s*([0-9]{1,2}))?\s*(?:(giờ|gio|tiếng|tieng|h)|phút|phut|p)\s+(?:nữa|nua)(?:[^\p{L}]|$)").expect("a time counted from now"));
    let text = text.trim();
    if text.is_empty() || text.chars().filter(|letter| *letter == '/').count() > 0 || text.contains("20") && text.contains('-') { return text.to_owned(); }
    if let Some(found) = AWAY.captures(text) {
        let at = |index: usize| found.get(index).and_then(|part| part.as_str().parse::<i64>().ok()).map(|count| now + count * if found.get(3).is_some() { 3_600_000 } else { 60_000 });
        let clock = |at: i64| { let minutes = (at + OFFSET_MS).rem_euclid(DAY_MS) / 60_000; format!("{:02}:{:02}", minutes / 60, minutes % 60) };
        let (Some(first), last) = (at(1), at(2)) else { return text.to_owned() };
        return format!("{text} ({}{} {})", last.map_or_else(String::new, |_| format!("{}–", clock(first))), clock(last.unwrap_or(first)), named(last.unwrap_or(first)));
    }
    let near = NEAR.captures(text).map(|found| (1..=3).find(|index| found.get(*index).is_some()).map_or(0, |index| index as i64 - 1));
    let Some(days) = near.or_else(|| weekday(text, now)) else { return text.to_owned() };
    format!("{text} ({})", named(now + days * DAY_MS))
}

pub(crate) const PASSED: &str = "The day or time given has already passed in Vietnam, so it was not saved. Tell the customer that in one short sentence and ask for a new day with ask_user_choice and allow_date true.";

pub(crate) fn settle(draft: &mut Value, now: i64) -> bool {
    let Some(said) = draft["preferred_time"].as_str().map(str::trim).filter(|said| !said.is_empty()) else { return false; };
    let dated = dated(said, now);
    let gone = passed(&dated, now);
    draft["preferred_time"] = json!(if gone { String::new() } else { dated });
    if gone && let Some(missing) = draft["missing"].as_array_mut().filter(|missing| !missing.iter().any(|field| field == "preferred_time")) { missing.push(json!("preferred_time")); }
    gone
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::vietnam_time;

    const NOW: i64 = 1_798_419_600_000;

    #[test]
    fn a_sixth_open_request_or_an_eleventh_of_the_vietnamese_day_is_known_before_a_card_is_shown() {
        let (midnight, earlier) = (NOW - 8 * 3_600_000, NOW - 8 * 3_600_000 - 1);
        assert_eq!(request_limit(&[(Some(earlier), true); 4], NOW), None);
        assert_eq!(request_limit(&[(Some(earlier), true); 5], NOW), Some("open_request_limit"));
        assert_eq!(request_limit(&[(Some(midnight), false); 9], NOW), None);
        assert_eq!(request_limit(&[(Some(midnight), false); 10], NOW), Some("daily_request_limit"));
        assert_eq!(request_limit(&[(Some(earlier), false); 40], NOW), None);
    }

    #[test]
    fn near_days_become_dates_and_days_behind_today_are_refused() {
        assert!(today(NOW).starts_with("Today's date: 2026-12-28 (Asia/Ho_Chi_Minh). It is 08:00 on Thứ Hai 28/12/2026."), "{}", today(NOW));
        for (said, kept) in [("9 giờ sáng mai", "9 giờ sáng mai (Thứ Ba 29/12/2026)"), ("chiều nay 3h", "chiều nay 3h (Thứ Hai 28/12/2026)"), ("mốt", "mốt (Thứ Tư 30/12/2026)"),
            ("Thứ Ba 29/12/2026, sáng mai", "Thứ Ba 29/12/2026, sáng mai"), ("cuối tuần", "cuối tuần"), ("", ""), ("mai 9h sáng", "mai 9h sáng (Thứ Ba 29/12/2026)"),
            ("9h sáng thứ 4", "9h sáng thứ 4 (Thứ Tư 30/12/2026)"), ("sau 17 giờ thứ bảy", "sau 17 giờ thứ bảy (Thứ Bảy 02/01/2027)"), ("chiều chủ nhật", "chiều chủ nhật (Chủ Nhật 03/01/2027)"),
            ("thứ ba tuần sau", "thứ ba tuần sau (Thứ Ba 05/01/2027)"), ("sáng thứ 2", "sáng thứ 2"), ("thứ 4 hoặc thứ 5", "thứ 4 hoặc thứ 5"),
            ("Trong khoảng 1-2 giờ nữa", "Trong khoảng 1-2 giờ nữa (09:00–10:00 Thứ Hai 28/12/2026)"), ("30 phút nữa", "30 phút nữa (08:30 Thứ Hai 28/12/2026)"), ("càng sớm càng tốt, hôm nay", "càng sớm càng tốt, hôm nay (Thứ Hai 28/12/2026)")] {
            assert_eq!(dated(said, NOW), kept);
            assert!(!passed(&dated(said, NOW), NOW), "{said}");
        }
        for (said, gone) in [("Thứ Bảy 26/12/2026 9h", true), ("27-12-2026", true), ("2026-12-27", true), ("28/12", false), ("02/01", false), ("29/12/2026", false), ("26/12 hoặc 30/12", false), ("9 giờ", false)] {
            assert_eq!(passed(said, NOW), gone, "{said}");
        }
        for (said, saved, missing) in [("mai 9h", "mai 9h (Thứ Ba 29/12/2026)", json!([])), ("sáng mai", "sáng mai (Thứ Ba 29/12/2026)", json!([])), ("Thứ Bảy 26/12/2026", "", json!(["preferred_time"]))] {
            let mut draft = json!({"preferred_time": said, "missing": []});
            assert_eq!(settle(&mut draft, NOW), !missing.as_array().unwrap().is_empty(), "{said}");
            assert_eq!((&draft["preferred_time"], &draft["missing"]), (&json!(saved), &missing), "{said}");
        }
    }

    #[test]
    fn a_proposed_time_is_read_however_it_is_written_and_day_words_get_their_date() {
        for raw in ["2026-12-29T18:00:00+07:00", "2026-12-29T18:00", "2026-12-29 18:00", "18:00 Thứ Ba 29/12/2026", "18:00 29/12/2026", "6h tối mai"] {
            assert_eq!(instant(raw, NOW).map(|at| vietnam_time(&crate::util::iso_from_ms(at))).as_deref(), Some("18:00 29/12/2026"), "{raw}");
        }
        for raw in ["2026-12-28T07:00:00+07:00", "07:00 28/12/2026", "tối mai", "sớm nhất có thể", ""] {
            assert_eq!(instant(raw, NOW), None, "{raw}");
        }
        assert_eq!(meant("t làm đc nhưng phải 6h tối mai mới tới đc nha", NOW), " In the latest message \"tối mai\" is Thứ Ba 29/12/2026.");
        assert_eq!(meant("chiều nay kẹt, mốt đc ko", NOW), " In the latest message \"chiều nay\" is Thứ Hai 28/12/2026, \"mốt\" is Thứ Tư 30/12/2026.");
        assert_eq!(meant("chị Mai dặn ngày 30/12", NOW), "");
    }

    #[test]
    fn the_reason_sent_to_the_other_side_keeps_the_cause_and_drops_days_and_hours() {
        assert_eq!(cause("Tôi có việc trước đó nên tới được lúc 17:30 hôm nay, khách dời sớm giúp tôi được không?"), "");
        assert_eq!(cause("Nhà có việc gấp. Xin dời sang 9 giờ sáng Thứ Tư 30/12."), "Nhà có việc gấp.");
        assert_eq!(cause("Con mình ốm, mong bạn thông cảm."), "Con mình ốm, mong bạn thông cảm.");
        assert_eq!(cause("Mai tôi kẹt việc khác."), "Tôi kẹt việc khác.");
        assert_eq!(cause("tôi bận chiều mai, mong anh thông cảm"), "Tôi bận, mong anh thông cảm");
    }

    #[test]
    fn only_one_stated_day_and_hour_becomes_the_visit_time() {
        for (said, visit) in [("Thứ Tư 30/12/2026, 09:00", "09:00 30/12/2026"), ("9 giờ sáng mai (Thứ Ba 29/12/2026)", "09:00 29/12/2026"), ("chiều nay 3h (Thứ Hai 28/12/2026)", "15:00 28/12/2026"),
            ("Thứ Tư 30/12/2026 - 9h30", "09:30 30/12/2026"), ("8 giờ rưỡi sáng Thứ Bảy 02/01", "08:30 02/01/2027"), ("7h tối 29/12/2026", "19:00 29/12/2026"), ("14h30 ngày 30/12/2026", "14:30 30/12/2026"),
            ("Trưa 30/12/2026 lúc 1h", "13:00 30/12/2026"), ("tầm 9h 30/12", "09:00 30/12/2026")] {
            assert_eq!(moment(said, NOW).map(|at| vietnam_time(&crate::util::iso_from_ms(at))).as_deref(), Some(visit), "{said}");
        }
        for said in ["Sáng Thứ Bảy 02/01/2027", "mai 9h", "9h hoặc 10h ngày 30/12/2026", "Thứ Tư 30/12/2026, 9-11h", "30/12/2026 từ 9h", "sau 17h ngày 30/12/2026", "3h ngày 30/12/2026",
            "sáng hoặc chiều 30/12/2026 9h", "30/12/2026 hay 31/12/2026 9h", "31/02/2027 9h", "25h 30/12/2026", "3 hôm nữa 30/12/2026", ""] {
            assert_eq!(moment(said, NOW), None, "{said}");
        }
    }
}
