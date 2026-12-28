use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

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

pub(crate) fn today(now: i64) -> String {
    let clock = (now + OFFSET_MS).rem_euclid(DAY_MS) / 60_000;
    let ahead: Vec<String> = (1..=7).map(|days| named(now + days * DAY_MS)).collect();
    format!("Today's date: {} (Asia/Ho_Chi_Minh). It is {:02}:{:02} on {}. The next days are {}. Work out hôm nay, tối nay, mai, mốt, cuối tuần or a weekday from this list and write preferred_time with the weekday and the full date. Never record or suggest a time that has already passed; if the customer names one, say so and ask for a new time.",
        civil(now).0, clock / 60, clock % 60, named(now), ahead.join(", "))
}

pub(crate) fn passed(text: &str, now: i64) -> bool {
    static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?-u:\b)(?:([0-9]{1,2})/([0-9]{1,2})(?:/([0-9]{4}))?|([0-9]{1,2})-([0-9]{1,2})-([0-9]{4})|([0-9]{4})-([0-9]{2})-([0-9]{2}))(?-u:\b)").expect("calendar date"));
    let today = civil(now).0;
    let (year, month): (i64, i64) = (today[..4].parse().unwrap_or(0), today[5..7].parse().unwrap_or(0));
    let dates: Vec<String> = DATE.captures_iter(text).filter_map(|found| {
        let number = |index: usize| found.get(index).and_then(|part| part.as_str().parse::<i64>().ok());
        let (day, of, stated) = [(1, 2, 3), (4, 5, 6), (9, 8, 7)].into_iter().find_map(|(day, of, year)| Some((number(day)?, number(of)?, number(year))))?;
        if !(1..=31).contains(&day) || !(1..=12).contains(&of) { return None; }
        let turned = stated.is_none() && of + 6 <= month;
        Some(format!("{:04}-{of:02}-{day:02}", stated.unwrap_or(year + i64::from(turned))))
    }).collect();
    !dates.is_empty() && dates.iter().all(|date| *date < today)
}

pub(crate) fn dated(text: &str, now: i64) -> String {
    static NEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?:^|[^\p{L}])(?:(hôm nay|hom nay|(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi) nay)|((?:ngày|ngay|sáng|sang|trưa|trua|chiều|chieu|tối|toi) mai)|((?:ngày |ngay |sáng |sang |chiều |chieu |tối |toi )?(?:mốt|ngày kia|ngay kia)))(?:[^\p{L}]|$)").expect("a day near today"));
    let text = text.trim();
    if text.is_empty() || text.chars().filter(|letter| *letter == '/').count() > 0 || text.contains("20") && text.contains('-') { return text.to_owned(); }
    let Some(found) = NEAR.captures(text) else { return text.to_owned() };
    let days = (1..=3).find(|index| found.get(*index).is_some()).map_or(0, |index| index as i64 - 1);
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

    const NOW: i64 = 1_798_419_600_000;

    #[test]
    fn near_days_become_dates_and_days_behind_today_are_refused() {
        assert!(today(NOW).starts_with("Today's date: 2026-12-28 (Asia/Ho_Chi_Minh). It is 08:00 on Thứ Hai 28/12/2026."), "{}", today(NOW));
        for (said, kept) in [("9 giờ sáng mai", "9 giờ sáng mai (Thứ Ba 29/12/2026)"), ("chiều nay 3h", "chiều nay 3h (Thứ Hai 28/12/2026)"), ("mốt", "mốt (Thứ Tư 30/12/2026)"),
            ("Thứ Ba 29/12/2026, sáng mai", "Thứ Ba 29/12/2026, sáng mai"), ("cuối tuần", "cuối tuần"), ("", "")] {
            assert_eq!(dated(said, NOW), kept);
            assert!(!passed(&dated(said, NOW), NOW), "{said}");
        }
        for (said, gone) in [("Thứ Bảy 26/12/2026 9h", true), ("27-12-2026", true), ("2026-12-27", true), ("28/12", false), ("02/01", false), ("29/12/2026", false), ("26/12 hoặc 30/12", false), ("9 giờ", false)] {
            assert_eq!(passed(said, NOW), gone, "{said}");
        }
        for (said, saved, missing) in [("mai 9h", "mai 9h", json!([])), ("sáng mai", "sáng mai (Thứ Ba 29/12/2026)", json!([])), ("Thứ Bảy 26/12/2026", "", json!(["preferred_time"]))] {
            let mut draft = json!({"preferred_time": said, "missing": []});
            assert_eq!(settle(&mut draft, NOW), !missing.as_array().unwrap().is_empty(), "{said}");
            assert_eq!((&draft["preferred_time"], &draft["missing"]), (&json!(saved), &missing), "{said}");
        }
    }
}
