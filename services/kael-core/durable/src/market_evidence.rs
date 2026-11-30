use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Value, json};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

use crate::util::{fingerprint, iso_from_ms, parse_iso_ms, sha256_hex};

pub(crate) const RULE: &str = "hcm-labor-v2";
const MAX_SOURCE_AGE_MS: i64 = 365 * 86_400_000;

pub(crate) struct Scope {
    pub(crate) query: &'static str,
    pub(crate) title: &'static str,
    pub(crate) unit: &'static str,
    markers: &'static [&'static str],
    exclusions: &'static str,
}

pub(crate) fn scope_for(case: &str) -> Option<Scope> {
    match case {
        "air_conditioning.indoor-water" => Some(Scope {
            query: "TP.HCM bảng giá tiền công thông tắc ống thoát nước ngưng máy lạnh nhỏ nước trong phòng đồng mỗi máy",
            title: "Kiểm tra và thông đường thoát nước ngưng của máy lạnh",
            unit: "may",
            markers: &["thong tac", "thong ong", "thong duong"],
            exclusions: "Không gồm vật tư, thay bơm, nạp gas, sửa điện hoặc làm việc ở vị trí khó tiếp cận.",
        }),
        "plumbing.tap-drip" => Some(Scope {
            query: "TP.HCM bảng giá tiền công sửa vòi nước rò rỉ thay gioăng hoặc lõi van đồng mỗi vòi không vật tư",
            title: "Sửa rò tại vòi nước, kiểm tra gioăng hoặc lõi van",
            unit: "voi",
            markers: &["sua voi", "thay gioang", "thay loi van"],
            exclusions: "Không gồm giá gioăng, lõi van, thay cả vòi hoặc sửa đường ống âm.",
        }),
        "plumbing.tap-replace" => Some(Scope {
            query: "TP.HCM bảng giá tiền công lắp thay vòi lavabo hoặc vòi bếp khách có sẵn đồng mỗi vòi không vật tư",
            title: "Thay vòi nước bằng vòi cùng chuẩn do khách chuẩn bị",
            unit: "voi",
            markers: &["thay voi", "lap voi"],
            exclusions: "Không gồm vòi mới, vật tư, thay dây cấp hoặc sửa đường ống.",
        }),
        _ => None,
    }
}

fn normalize(text: &str) -> String {
    text.nfd().filter(|ch| !is_combining_mark(*ch)).flat_map(char::to_lowercase)
        .map(|ch| if ch == 'đ' { 'd' } else { ch }).collect()
}

fn source_host(url: &str) -> Option<String> {
    static URL: OnceLock<Regex> = OnceLock::new();
    let matcher = URL.get_or_init(|| Regex::new(r"^https://([a-zA-Z0-9.-]+[.][a-zA-Z]{2,})(?:/[a-zA-Z0-9._~%/+-]*)?$").expect("public https URL"));
    let host = matcher.captures(url)?.get(1)?.as_str().to_ascii_lowercase();
    let labels: Vec<_> = host.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|part| part.is_empty() || part.starts_with('-') || part.ends_with('-')) {
        return None;
    }
    let suffix = labels[labels.len() - 2..].join(".");
    let count = if ["com.vn", "net.vn", "org.vn", "co.uk"].contains(&suffix.as_str()) { 3 } else { 2 };
    (labels.len() >= count).then(|| labels[labels.len() - count..].join("."))
}

fn service_unit(expected: &str, observed: &str) -> bool {
    observed == expected || (expected == "voi" && matches!(observed, "cai" | "chiec"))
}

fn amounts(line: &str, unit: &str, currency_column: bool) -> Option<(u64, u64)> {
    static PRICE: OnceLock<Regex> = OnceLock::new();
    let pattern = PRICE.get_or_init(|| Regex::new(
        r"(?x)(?:^|[\s|:])([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{1,8})[\x20\t]*(vnd|dong|d|₫|k|nghin|ngan)?
        (?:[\x20\t]*(?:-|–|—|den)[\x20\t]*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{1,8})[\x20\t]*(vnd|dong|d|₫|k|nghin|ngan)?)?
        [\x20\t]*(?:(?:/|moi[\x20\t]+|tren[\x20\t]+)[\x20\t]*(may|voi|cai|chiec)\b|$)"
    ).expect("explicit VND price format"));
    let mut matches = pattern.captures_iter(line);
    let found = matches.next()?;
    let source_unit = found.get(5).map(|m| m.as_str());
    if matches.next().is_some() || !source_unit.is_none_or(|source| service_unit(unit, source))
        || (!currency_column && source_unit.is_none())
        || (currency_column && found.get(0)?.as_str().trim() != line.trim()) {
        return None;
    }
    let first = found.get(2).map(|m| m.as_str());
    let last = found.get(4).map(|m| m.as_str());
    let marker = first.or(last);
    if !currency_column && marker.is_none() { return None; }
    let parse = |amount: &str, marker: Option<&str>| {
        let number = amount.replace(['.', ','], "").parse::<u64>().ok()?;
        let factor = if matches!(marker, Some("k" | "nghin" | "ngan")) {
            if amount.contains(['.', ',']) { return None; }
            1000
        } else { 1 };
        number.checked_mul(factor).filter(|value| (10_000..=10_000_000).contains(value))
    };
    let low = parse(found.get(1)?.as_str(), first.or(last))?;
    let high = found.get(3).map_or(Some(low), |n| parse(n.as_str(), last.or(first)))?;
    (low <= high).then_some((low, high))
}

fn labor_only(text: &str) -> bool {
    ["tien cong", "chi tinh cong", "khong gom vat tu", "khong bao gom vat tu",
        "khong kem vat tu", "chua gom vat tu", "cong lap", "cong sua", "don gia cong"]
        .iter().any(|marker| text.contains(marker))
}

fn incompatible_price(text: &str) -> bool {
    let text = text.replace("khong bao gom vat tu", "").replace("khong bao gom linh kien", "");
    ["khuyen mai", "giam gia", "uu dai", "gia tu", " tu ", "tron goi", "bao gom vat tu",
        "da gom vat tu", "gom ca vat tu", "bao gom linh kien", "kem linh kien", "mien phi"]
        .iter().any(|marker| text.contains(marker))
}

fn compare_source(scope: &Scope, row: &Value, now: i64) -> Result<(String, Value), &'static str> {
    let raw_url = row["url"].as_str().ok_or("missing_url")?;
    let url = raw_url.split(['?', '#']).next().ok_or("missing_url")?;
    let host = source_host(url).ok_or("invalid_public_url")?;
    let title = row["title"].as_str().filter(|text| !text.trim().is_empty()).ok_or("missing_title")?;
    let snippet = row["snippet"].as_str().ok_or("missing_source_text")?;
    let dates = [("last_updated", row["lastUpdated"].as_str()), ("publication", row["date"].as_str())];
    let (time, date_basis) = dates.iter().filter_map(|(basis, date)| {
        let date = (*date)?;
        if date.len() == 10 {
            parse_iso_ms(&format!("{date}T00:00:00Z")).filter(|t| iso_from_ms(*t).get(..10) == Some(date))
        } else { parse_iso_ms(date) }.map(|time| (time, *basis))
    }).filter(|(time, _)| *time <= now).max_by_key(|(time, _)| *time)
        .ok_or(if dates.iter().all(|(_, date)| date.is_none()) { "undated_source" } else { "invalid_date" })?;
    if now - time > MAX_SOURCE_AGE_MS { return Err("stale_or_future_source"); }
    let text = normalize(&format!("{title} {snippet}"));
    if !["tp.hcm", "tp hcm", "tphcm", "ho chi minh", "sai gon"].iter().any(|label| text.contains(label)) {
        return Err("outside_hcm");
    }
    let mut candidates = Vec::new();
    let mut header: Option<(usize, Option<usize>, usize, &str)> = None;
    for original in snippet.lines() {
        let line = normalize(original);
        let cells: Vec<_> = line.trim().trim_matches('|').split('|').map(str::trim).collect();
        let matched = scope.markers.iter().any(|marker| line.contains(marker));
        if cells.len() >= 2 {
            let unit_column = cells.iter().position(|column| matches!(*column, "dvt" | "don vi" | "don vi tinh"));
            let price_column = cells.iter().position(|column| labor_only(column)
                && ["vnd", "dong", "₫"].iter().any(|currency| column.contains(currency)));
            if let Some(price_column) = price_column
                && (unit_column.is_some() || [scope.unit, "cai", "chiec"].iter().any(|word| service_unit(scope.unit, word)
                    && [format!("/{word}"), format!("moi {word}")].iter().any(|unit| cells[price_column].contains(unit)))) {
                header = Some((price_column, unit_column, cells.len(), original));
                continue;
            }
            if let Some((price_column, unit_column, columns, heading)) = header
                && columns == cells.len() && matched && !incompatible_price(&line)
                && unit_column.is_none_or(|index| cells.get(index).is_some_and(|cell| service_unit(scope.unit, cell)))
                && let Some((low, high)) = cells.get(price_column).and_then(|cell| amounts(cell, scope.unit, true)) {
                candidates.push((low, high, format!("{heading}\n{original}")));
                continue;
            }
        } else {
            header = None;
        }
        if matched && labor_only(&line) && !incompatible_price(&line)
            && let Some((low, high)) = amounts(&line, scope.unit, false) {
            candidates.push((low, high, original.to_owned()));
        }
    }
    candidates.sort_unstable_by_key(|(low, high, _)| (*low, *high));
    candidates.dedup_by_key(|(low, high, _)| (*low, *high));
    let [(low, high, excerpt)] = candidates.as_slice() else { return Err("labor_scope_or_unit_unproven"); };
    if excerpt.chars().count() > 550 { return Err("source_excerpt_too_long"); }
    Ok((host, json!({"url":url,"title":title,"date":row["date"],"last_updated":row["lastUpdated"],
        "date_basis":date_basis,"excerpt":excerpt,"source_sha256":sha256_hex(snippet),"min_vnd":low,"max_vnd":high})))
}

pub(crate) fn proposal(scope: &Scope, case: &str, knowledge_ref: &str, units: u64, result: &Value, now: i64) -> Value {
    let mut hosts = HashSet::new();
    let mut source_texts = HashSet::new();
    let mut selected = Vec::new();
    let mut rejected = Vec::new();
    for row in result["results"].as_array().into_iter().flatten() {
        let excluded = match compare_source(scope, row, now) {
            Ok((host, source)) => {
                let text_digest = sha256_hex(&normalize(row["snippet"].as_str().unwrap_or("")));
                if hosts.contains(&host) {
                    "duplicate_publisher"
                } else if !source_texts.insert(text_digest) {
                    "duplicate_source_text"
                } else {
                    hosts.insert(host);
                    selected.push(source);
                    continue;
                }
            }
            Err(reason) => reason,
        };
        let public_url = row["url"].as_str().and_then(|url| url.split(['?', '#']).next()).filter(|url| source_host(url).is_some());
        rejected.push(json!({"url":public_url,"reason":excluded}));
    }
    let search_id = result["search_id"].as_str().filter(|id| {
        !id.is_empty() && id.len() <= 80 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
    });
    let evidence_complete = selected.len() >= 2 && search_id.is_some();
    let min = selected.iter().filter_map(|row| row["min_vnd"].as_u64()).min().filter(|_| evidence_complete).and_then(|amount| amount.checked_mul(units));
    let max = selected.iter().filter_map(|row| row["max_vnd"].as_u64()).max().filter(|_| evidence_complete).and_then(|amount| amount.checked_mul(units));
    json!({
        "kind": if min.is_some() && max.is_some() { "market_estimate" } else { "insufficient" },
        "research_attempt":true, "binding":false,"quote_created":false,"production_price_verified":false,
        "case_id":case,"knowledge_ref":knowledge_ref,"geography":"Ho Chi Minh City","currency":"VND","unit":scope.unit,
        "scope":scope.title,"units":units,"formula":RULE,"retrieved_at":iso_from_ms(now),"query":scope.query,
        "perplexity_id":search_id,"selected":selected,"rejected":rejected,
        "min_vnd":min,"max_vnd":max,"exclusions":scope.exclusions,
        "uncertainty":"Giá công công khai tại thời điểm tra cứu. Điều kiện thực tế cần được kiểm tra trước khi báo giá.",
    })
}

pub(crate) fn validated_offer(market: &Value, args: &Value) -> Option<Value> {
    if market["kind"] != "market_estimate" || args["standard_scope_confirmed"] != true {
        return None;
    }
    let rationale = args["rationale"].as_str()?.trim();
    let units = market["units"].as_u64().filter(|units| (1..=10).contains(units))?;
    let amount = args["amount_minor"].as_u64().filter(|amount| (10_000..=100_000_000).contains(amount))?;
    let urls: HashSet<_> = args["comparable_urls"].as_array()?.iter().map(Value::as_str).collect::<Option<_>>()?;
    if !(35..=500).contains(&rationale.chars().count()) || !(2..=5).contains(&urls.len()) {
        return None;
    }
    let mut publishers = HashSet::new();
    let mut supported = Vec::new();
    for source in market["selected"].as_array()? {
        let url = source["url"].as_str()?;
        let low = source["min_vnd"].as_u64()?.checked_mul(units)?;
        let high = source["max_vnd"].as_u64()?.checked_mul(units)?;
        if urls.contains(url) && (low..=high).contains(&amount) && publishers.insert(source_host(url)?) {
            supported.push(url);
        }
    }
    if supported.len() != urls.len() {
        return None;
    }
    Some(json!({"kind":"kael_price_proposal","algorithm":"comparable-labor-v1","binding":false,
        "amount_minor":amount,"scope":market["scope"],"rationale":rationale,"comparable_urls":supported}))
}

pub(crate) fn request_matches_quantity(scope: &Scope, latest_text: &str, units: u64) -> bool {
    static PRICE_REQUEST: OnceLock<Regex> = OnceLock::new();
    static QUANTITY: OnceLock<Regex> = OnceLock::new();
    let request = normalize(latest_text);
    let price_requested = PRICE_REQUEST.get_or_init(|| Regex::new(r"\b(gia|chi phi|tien cong|bao nhieu|uoc tinh)\b").expect("pricing request words")).is_match(&request);
    let confirmed_units: HashSet<u64> = QUANTITY.get_or_init(|| Regex::new(r"\b([1-9]|10|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)[ \t]+(may|voi)\b").expect("explicit unit count")).captures_iter(&request)
        .filter(|found| found.get(2).is_some_and(|value| value.as_str() == scope.unit))
        .filter_map(|found| {
            let value = found.get(1)?.as_str();
            let words = ["mot", "hai", "ba", "bon", "nam", "sau", "bay", "tam", "chin", "muoi"];
            value.parse::<u64>().ok().or_else(|| words.iter().position(|word| *word == value).map(|index| index as u64 + 1))
        }).collect();
    price_requested && confirmed_units.len() == 1 && confirmed_units.contains(&units)
}

pub(crate) fn draft_matches(task: &Value, conversation: &str, case: &str) -> bool {
    let draft = &task["artifact"]["draft"];
    let service = match case.split_once('.') {
        Some(("air_conditioning", _)) => "aircon",
        Some(("plumbing", _)) => "water",
        _ => return false,
    };
    task["conversation_id"] == conversation && task["kind"] == "service_request"
        && matches!(task["status"].as_str(), Some("running" | "waiting_for_input"))
        && draft["service_id"] == service
        && draft["description"].as_str().is_some_and(|description| !description.trim().is_empty())
        && draft["missing"].as_array().is_some_and(Vec::is_empty)
}

pub(crate) struct ResearchIntent<'a> {
    pub case: &'a str,
    pub scope: Scope,
    pub units: u64,
    pub knowledge_ref: String,
}

pub(crate) fn research_intent<'a, 'b>(
    args: &'a Value, latest: &str, items: impl Iterator<Item = &'b Value>,
    task: Option<&Value>, conversation: &str,
) -> Result<ResearchIntent<'a>, &'static str> {
    let case = args["case_id"].as_str().unwrap_or_default();
    let units = args["units"].as_u64().filter(|units| (1..=10).contains(units));
    let (scope, units) = scope_for(case).zip(units).filter(|_| args["scope_confirmed"] == true)
        .ok_or("bounded_scope_or_quantity_required")?;
    if !request_matches_quantity(&scope, latest, units) && !task.is_some_and(|task| {
        let draft = &task["artifact"]["draft"];
        let readiness = &task["artifact"]["diagnostic_readiness"];
        let latest = normalize(latest);
        let current_price_request = ["tra gia", "tinh gia", "bao gia", "uoc tinh", "tien cong"]
            .iter().any(|phrase| latest.contains(phrase));
        current_price_request && !["doi sang", "them ", "bot ", "thay doi", "sua lai", "khong tra", "khong can", "hai ", "ba ", "bon ", "nam ", "sau ", "bay ", "tam ", "chin ", "muoi ", "mot "].iter().any(|phrase| latest.contains(phrase))
            && !latest.chars().any(|ch| ch.is_ascii_digit())
            && draft_matches(task, conversation, case)
            && readiness["scope_ready"] == true && readiness["units"] == units
            && readiness["case_id"] == case && readiness["draft_fingerprint"] == fingerprint(draft)
    }) {
        return Err("explicit_current_price_request_and_quantity_required");
    }
    let refs: HashSet<_> = items.filter(|item| item["source_id"] == case && item["source_kind"] == "synthetic_case")
        .filter_map(|item| item["citation_ref"].as_str()).collect();
    let [knowledge_ref] = refs.into_iter().collect::<Vec<_>>()[..] else {
        return Err("retrieve_relevant_case_first");
    };
    if let Some(id) = args.get("task_id")
        && !task.is_some_and(|task| task["id"] == *id && draft_matches(task, conversation, case)) {
        return Err("current_matching_service_draft_required");
    }
    Ok(ResearchIntent { case, scope, units, knowledge_ref: knowledge_ref.to_owned() })
}

pub(crate) fn research_artifact(task: &Value, evidence: &Value, run_id: &str, persisted: bool) -> Option<Value> {
    let mut artifact = task["artifact"].clone();
    artifact.as_object_mut()?.remove("price_offer");
    artifact["diagnostic_readiness"] = json!({
        "case_id": evidence["case_id"], "knowledge_ref": evidence["knowledge_ref"], "scope": evidence["scope"], "units": evidence["units"],
        "draft_fingerprint": fingerprint(&artifact["draft"]), "research_run_id": run_id, "price_rule": RULE,
        "provider_request_id": evidence["perplexity_id"], "min_vnd": evidence["min_vnd"], "max_vnd": evidence["max_vnd"],
        "uncertainty": evidence["uncertainty"], "exclusions": evidence["exclusions"], "market_evidence_persisted": persisted,
        "scope_ready":true, "market_estimate_ready":persisted && evidence["kind"] == "market_estimate",
        "refined_research":evidence["refined_research"],
        "comparable_market_evidence": evidence["kind"] == "market_estimate", "binding": false,
    });
    Some(artifact)
}

pub(crate) fn prepare_offer_artifact(task: &Value, evidence: &Value, args: &Value, conversation: &str, run_id: &str) -> Option<Value> {
    let mut artifact = task["artifact"].clone();
    let ready = &artifact["diagnostic_readiness"];
    let case = ready["case_id"].as_str()?;
    if !draft_matches(task, conversation, case) || task["id"] != args["task_id"]
        || ready["research_run_id"] != run_id || ready["market_evidence_persisted"] != true
        || ready["draft_fingerprint"] != fingerprint(&artifact["draft"])
        || ready["provider_request_id"] != evidence["perplexity_id"] || ready["knowledge_ref"] != evidence["knowledge_ref"] {
        return None;
    }
    let mut offer = validated_offer(evidence, args)?;
    offer["draft_fingerprint"] = ready["draft_fingerprint"].clone();
    offer["research_run_id"] = json!(run_id);
    artifact["price_offer"] = offer;
    Some(artifact)
}

pub(crate) fn quote_arguments(task: &Value, offer: &Value, request: &str) -> Option<Value> {
    let artifact = &task["artifact"];
    if task["status"] != "completed" || task["kind"] != "service_request"
        || artifact["effect_result"]["status"] != "succeeded"
        || artifact["effect_result"]["resource_kind"] != "service_request"
        || artifact["effect_result"]["resource_id"] != request || offer["kind"] != "kael_price_proposal"
        || artifact["diagnostic_readiness"]["draft_fingerprint"] != fingerprint(&artifact["draft"]) {
        return None;
    }
    Some(json!({
        "p_task_id":task["id"],"p_task_version":task["version"],"p_request_id":request,
        "p_research_run_id":offer["research_run_id"],"p_amount_minor":offer["amount_minor"],"p_scope":offer["scope"],
    }))
}

pub(crate) fn counter_arguments(task: &Value, counter: &Value, args: &Value) -> Option<Value> {
    if counter["quote_id"] != args["quote_id"] || counter["amount_minor"] != args["amount_minor"]
        || task["id"] != args["task_id"] {
        return None;
    }
    let ready = &task["artifact"]["diagnostic_readiness"];
    let mut offer = validated_offer(&counter["evidence"], args)?;
    offer["draft_fingerprint"] = ready["draft_fingerprint"].clone();
    offer["research_run_id"] = ready["research_run_id"].clone();
    offer["counter_quote_id"] = counter["quote_id"].clone();
    let mut body = quote_arguments(task, &offer, task["artifact"]["effect_result"]["resource_id"].as_str()?)?;
    body["p_counter_offer"] = offer;
    Some(body)
}

pub(crate) fn render_market_estimate(estimate: &Value) -> Option<String> {
    if estimate["kind"] != "market_estimate" {
        return Some("Kael chưa có đủ nguồn giá công phù hợp ở TP.HCM để đưa mức ước tính. Bạn có thể xác nhận phạm vi với thợ trước khi nhận báo giá.".to_owned());
    }
    let min = estimate["min_vnd"].as_u64()?;
    let max = estimate["max_vnd"].as_u64()?;
    let scope = estimate["scope"].as_str()?;
    let units = estimate["units"].as_u64()?;
    let excluded = estimate["exclusions"].as_str()?;
    let uncertainty = estimate["uncertainty"].as_str()?;
    let urls: Vec<_> = estimate["selected"].as_array()?.iter().filter_map(|row| row["url"].as_str()).collect();
    Some(format!("**Ước tính tiền công tại TP.HCM:** {min}–{max} VND cho {units} hạng mục. {scope}. {excluded}\n\n{uncertainty} Đây là mức tham khảo. Nguồn: {}.", urls.join(" · ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn specific_offer_requires_comparables_that_support_the_exact_total() {
        let market = json!({
            "kind":"market_estimate","units":2,"scope":"Standard tap repair",
            "min_vnd":200000,"max_vnd":500000,
            "selected":[
                {"url":"https://first.example.vn/taps","min_vnd":100000,"max_vnd":200000},
                {"url":"https://second.vn/prices","min_vnd":140000,"max_vnd":250000},
            ],
        });
        let mut args = json!({
            "amount_minor":330000,"standard_scope_confirmed":true,
            "rationale":"Both comparable labor listings cover the two tap repairs at this total. Replacement parts are excluded.",
            "comparable_urls":["https://first.example.vn/taps","https://second.vn/prices"],
        });
        let offer = validated_offer(&market, &args).unwrap();
        assert_eq!(offer["amount_minor"], 330000);
        assert_eq!(offer["binding"], false);
        for unsupported in [200000, 500000] {
            args["amount_minor"] = json!(unsupported);
            assert!(validated_offer(&market, &args).is_none());
        }
        args["amount_minor"] = json!(330000);
        args["standard_scope_confirmed"] = json!(false);
        assert!(validated_offer(&market, &args).is_none());
    }

    #[test]
    fn explicit_table_header_binds_currency_unit_and_labor_to_the_price_cell() {
        let scope = scope_for("plumbing.tap-replace").unwrap();
        let now = parse_iso_ms("2026-11-28T03:00:00Z").unwrap();
        let mut row = json!({"url":"https://labor.example.vn/table","title":"Bảng giá TPHCM","date":"2026-11-20T02:10:05Z",
            "snippet":"Hạng mục | Tiền công (VNĐ/vòi) | Ghi chú\nThay vòi | 150–200k | Không gồm vật tư"});
        let (_, item) = compare_source(&scope, &row, now).unwrap();
        assert_eq!(item["min_vnd"], 150_000);
        assert_eq!(item["max_vnd"], 200_000);
        assert_eq!(item["date_basis"], "publication");
        assert!(item["excerpt"].as_str().unwrap().contains("150–200k"));
        row["snippet"] = json!("Hạng mục | ĐVT | Tiền công (VNĐ)\nThay vòi | Chiếc | 150–200k");
        assert_eq!(compare_source(&scope, &row, now).unwrap().1["min_vnd"], 150_000);
        row["snippet"] = json!("Hạng mục | ĐVT | Tiền công (VNĐ)\nThay vòi | Lần | 150–200k");
        assert!(compare_source(&scope, &row, now).is_err());
        row["snippet"] = json!("Hạng mục | Giá (VNĐ) | Ghi chú\nThay vòi | 150–200k | Tổng chi phí");
        assert!(compare_source(&scope, &row, now).is_err());
        row["snippet"] = json!("Tiền công thay vòi từ 150k/vòi");
        assert!(compare_source(&scope, &row, now).is_err());
    }

    #[test]
    fn scoped_price_requires_two_fresh_independent_sources_and_multiplies_units() {
        let scope = scope_for("plumbing.tap-replace").unwrap();
        let source = |url: &str, text: &str, date: &str| json!({
            "url":url,"title":"Tiền công tại TP.HCM","lastUpdated":date,"snippet":text
        });
        let first = source("https://a.example.vn/bang-gia", "Tiền công thay vòi: 110.000 đ/vòi", "2026-11-20");
        let second = source("https://b.example.vn/voi", "Tiền công thay vòi: 130.000 đ/vòi", "2026-11-20");
        let independent = source("https://other.vn/gia", "Tiền công thay vòi: 175.000–200.000 đ/vòi", "2026-11-20");
        let expired = source("https://old.vn/gia", "Tiền công thay vòi: 150.000 đ/vòi", "2024-10-01");
        let fixture = source("https://sale.vn/gia", "Khuyến mãi thay vòi trọn gói: 90.000 đ/vòi", "2026-11-20");
        let now = parse_iso_ms("2026-11-28T03:00:00Z").unwrap();
        let knowledge_ref = "kael:plumbing.tap-replace@1#test";
        let search_id = "be216b53-a2d7-48ab-bac4-0145370f5810";
        let insufficient = proposal(&scope, "plumbing.tap-replace", knowledge_ref, 2,
            &json!({"search_id":search_id,"results":[first,second,expired,fixture]}), now);
        assert!(insufficient["min_vnd"].is_null(), "{insufficient}");
        let missing_request_id = proposal(&scope, "plumbing.tap-replace", knowledge_ref, 2,
            &json!({"results":[first,independent]}), now);
        assert!(missing_request_id["min_vnd"].is_null(), "{missing_request_id}");
        let invalid_date = source("https://date.vn/gia", "Tiền công thay vòi: 150.000 đ/vòi", "2026-11-20trailing");
        let actual = proposal(&scope, "plumbing.tap-replace", knowledge_ref, 2,
            &json!({"search_id":search_id,"results":[first,independent,expired,fixture,invalid_date]}), now);
        assert_eq!(actual["min_vnd"], 220_000, "{actual}");
        assert_eq!(actual["max_vnd"], 400_000);
        assert_eq!(actual["knowledge_ref"], knowledge_ref);
        assert_eq!(actual["perplexity_id"], search_id);
        assert_eq!(actual["rejected"][2]["reason"], "invalid_date");
        assert_eq!(actual["production_price_verified"], false);
        assert_eq!(actual["binding"], false);
        assert_eq!(actual["quote_created"], false);
    }
}
