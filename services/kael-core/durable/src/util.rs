use std::fs::File;
use std::io::Read;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use sha2::{Digest, Sha256};

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_millis() as u64)
}

pub fn open_price_basis(basis: &Value) -> bool {
    matches!(basis.as_str(), Some("kael_evidence" | "staff_quote"))
}

pub fn valid_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

pub fn random_uuid() -> String {
    let mut bytes = [0u8; 16];
    File::open("/dev/urandom")
        .and_then(|mut source| source.read_exact(&mut bytes))
        .expect("operating system randomness is available");
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

pub fn sha256_hex(input: &str) -> String {
    Sha256::digest(input.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Array(items) => format!("[{}]", items.iter().map(canonical_json).collect::<Vec<_>>().join(",")),
        Value::Object(fields) => {
            let mut keys: Vec<&String> = fields.keys().collect();
            keys.sort();
            let body: Vec<String> = keys
                .into_iter()
                .map(|key| format!("{}:{}", Value::String(key.clone()), canonical_json(&fields[key])))
                .collect();
            format!("{{{}}}", body.join(","))
        }
        other => other.to_string(),
    }
}

pub fn fingerprint(value: &Value) -> String {
    sha256_hex(&canonical_json(value))
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year.rem_euclid(400);
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn vietnam_date(now: u64) -> String {
    let (year, month, day) = civil_from_days(((now / 1000) as i64 + 7 * 3600).div_euclid(86_400));
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn vietnam_time(iso: &str) -> String {
    match parse_iso_ms(iso) {
        Some(ms) => {
            let local = ms / 1000 + 7 * 3600;
            let (year, month, day) = civil_from_days(local.div_euclid(86_400));
            let seconds = local.rem_euclid(86_400);
            format!("{:02}:{:02} {day:02}/{month:02}/{year:04}", seconds / 3600, seconds % 3600 / 60)
        }
        None => "Không rõ".to_owned(),
    }
}

pub fn iso_from_ms(ms: i64) -> String {
    let seconds = ms.div_euclid(1000);
    let (year, month, day) = civil_from_days(seconds.div_euclid(86_400));
    let clock = seconds.rem_euclid(86_400);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        clock / 3600,
        clock % 3600 / 60,
        clock % 60,
        ms.rem_euclid(1000)
    )
}

pub fn parse_iso_ms(raw: &str) -> Option<i64> {
    let (date, rest) = raw.split_once(['T', ' '])?;
    let mut date_parts = date.split('-');
    let year: i64 = date_parts.next()?.parse().ok()?;
    let month: i64 = date_parts.next()?.parse().ok()?;
    let day: i64 = date_parts.next()?.parse().ok()?;
    let split = rest.find(['Z', '+', '-']).unwrap_or(rest.len());
    let (clock, zone) = rest.split_at(split);
    let mut clock_parts = clock.split(':');
    let hour: i64 = clock_parts.next()?.parse().ok()?;
    let minute: i64 = clock_parts.next()?.parse().ok()?;
    let seconds_raw = clock_parts.next().unwrap_or("0");
    let (whole, fraction) = seconds_raw.split_once('.').unwrap_or((seconds_raw, ""));
    let second: i64 = whole.parse().ok()?;
    let millis: i64 = format!("{:0<3}", fraction).get(0..3)?.parse().ok()?;
    let offset = match zone {
        "" | "Z" => 0,
        zone => {
            let sign = if zone.starts_with('-') { -1 } else { 1 };
            let digits = zone[1..].replace(':', "");
            let hours: i64 = digits.get(0..2)?.parse().ok()?;
            let minutes: i64 = digits.get(2..4).unwrap_or("00").parse().ok()?;
            if !(0..=23).contains(&hours) || !(0..=59).contains(&minutes) {
                return None;
            }
            sign * (hours * 3600 + minutes * 60)
        }
    };
    if !(1970..=9999).contains(&year)
        || !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=59).contains(&second)
    {
        return None;
    }
    let days = days_from_civil(year, month, day);
    if civil_from_days(days) != (year, month as u32, day as u32) {
        return None;
    }
    Some(((days * 86_400 + hour * 3600 + minute * 60 + second - offset) * 1000) + millis)
}

pub fn parse_user_instant_ms(raw: &str) -> Option<i64> {
    let bytes = raw.as_bytes();
    let digits = |from: usize, count: usize| bytes.get(from..from + count).is_some_and(|run| run.iter().all(u8::is_ascii_digit));
    let byte_is = |at: usize, expected: u8| bytes.get(at) == Some(&expected);
    let well_shaped_head = digits(0, 4)
        && byte_is(4, b'-')
        && digits(5, 2)
        && byte_is(7, b'-')
        && digits(8, 2)
        && byte_is(10, b'T')
        && digits(11, 2)
        && byte_is(13, b':')
        && digits(14, 2);
    if !well_shaped_head {
        return None;
    }
    let mut at = 16;
    if byte_is(at, b':') {
        if !digits(at + 1, 2) {
            return None;
        }
        at += 3;
        if byte_is(at, b'.') {
            let fraction_start = at + 1;
            let mut end = fraction_start;
            while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                end += 1;
            }
            if end == fraction_start {
                return None;
            }
            at = end;
        }
    }
    let zone = raw.get(at..)?;
    let zone_ok = match zone.as_bytes() {
        [b'Z'] => true,
        [b'+' | b'-', rest @ ..] => match rest {
            [h1, h2] => h1.is_ascii_digit() && h2.is_ascii_digit(),
            [h1, h2, m1, m2] => [h1, h2, m1, m2].iter().all(|digit| digit.is_ascii_digit()),
            [h1, h2, b':', m1, m2] => [h1, h2, m1, m2].iter().all(|digit| digit.is_ascii_digit()),
            _ => false,
        },
        _ => false,
    };
    if !zone_ok {
        return None;
    }
    parse_iso_ms(raw)
}

pub fn money(minor: &Value) -> String {
    let amount = minor.as_i64().unwrap_or(0);
    let digits = amount.abs().to_string();
    let mut grouped = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(digit);
    }
    format!("{}{grouped} ₫", if amount < 0 { "-" } else { "" })
}

pub fn clip(value: &Value, limit: usize) -> String {
    value.as_str().map(|text| text.chars().take(limit).collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_valid_zoned_instant_is_parsed_to_the_same_millisecond() {
        assert_eq!(parse_iso_ms("2030-01-02T09:00:00+07:00"), parse_iso_ms("2030-01-02T02:00:00Z"));
        assert_eq!(parse_iso_ms("2030-01-02T09:00+07"), parse_iso_ms("2030-01-02T02:00:00Z"));
        assert_eq!(parse_iso_ms("2030-01-02T02:00:00.250Z").map(|ms| ms % 1000), Some(250));
        assert_eq!(parse_iso_ms("2028-02-29T00:00:00Z").map(iso_from_ms).as_deref(), Some("2028-02-29T00:00:00.000Z"));
    }

    #[test]
    fn a_user_instant_must_have_exactly_the_shape_the_typescript_runtime_accepts() {
        for raw in [
            "2030-01-02T09:00:00+07:00",
            "2030-01-02T09:00+07",
            "2030-01-02T09:00:00.250Z",
            "2030-01-02T09:00:00+0700",
            "2030-01-02T02:00Z",
        ] {
            assert!(parse_user_instant_ms(raw).is_some(), "{raw} must be accepted");
        }
        for raw in [
            "2030-01-02T09:00:00Z+05:00",
            "2030-01-02T09:00:00+07:00Z",
            "2030-01-02T09:00:00+07:0",
            "2030-01-02T09:00:00+7:00",
            "2030-1-2T9:5Z",
            "2030-01-02T09:00:00.Z",
            "2030-01-02T09:00:00",
            "2030-01-02 09:00:00Z",
            "2030-01-02t09:00:00z",
            "2030-01-02T09:00:00:00Z",
            "2030-01-02T09:00:00Zjunk",
            "２０３０-01-02T09:00:00Z",
            "",
        ] {
            assert_eq!(parse_user_instant_ms(raw), None, "{raw} must be refused");
        }
    }

    #[test]
    fn an_impossible_or_overflowing_instant_is_rejected_instead_of_normalised() {
        for raw in [
            "2030-13-01T09:00:00Z",
            "2030-00-10T09:00:00Z",
            "2030-01-40T09:00:00Z",
            "2030-02-30T09:00:00Z",
            "2029-02-29T09:00:00Z",
            "2030-04-31T09:00:00Z",
            "2030-01-02T24:00:00Z",
            "2030-01-02T09:60:00Z",
            "2030-01-02T09:00:60Z",
            "2030-01-02T09:00:00+24:00",
            "2030-01-02T09:00:00+07:60",
            "2030-01-02T99:00:00Z",
            "2030-01-02T09:61:00Z",
            "2030-01-02T09:00:61Z",
            "2030-01-02T09:00:00+99:00",
            "2030-01-02T09:00:00+07:75",
            "999999999999-01-01T00:00:00Z",
            "1969-12-31T23:00:00Z",
            "10000-01-01T00:00:00Z",
        ] {
            assert_eq!(parse_iso_ms(raw), None, "{raw} must not be accepted");
        }
    }
}
