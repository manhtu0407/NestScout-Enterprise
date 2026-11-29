use std::collections::HashSet;
use std::sync::OnceLock;
use std::sync::atomic::Ordering;

use regex::Regex;
use serde_json::{Value, json};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

use crate::runctx::{Execution, RunContext, lock, succeeded};
use crate::util::{fingerprint, iso_from_ms, now_ms, parse_iso_ms, sha256_hex};

const RULE: &str = "hcm-labor-v2";
const MAX_SOURCE_AGE_MS: i64 = 365 * 86_400_000;

struct Scope {
    query: &'static str,
    title: &'static str,
    unit: &'static str,
    markers: &'static [&'static str],
    exclusions: &'static str,
}

fn scope_for(case: &str) -> Option<Scope> {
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

fn amounts(line: &str, unit: &str) -> Option<(u64, u64)> {
    static PRICE: OnceLock<Regex> = OnceLock::new();
    let pattern = PRICE.get_or_init(|| Regex::new(r"(?:^|[ \t|:])([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{5,7})(?:[ \t]*(?:d|₫|vnd|dong)?[ \t]*(?:-|–|den)[ \t]*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{5,7}))?[ \t]*(?:vnd|vn[d]|dong|d|₫)[ \t]*/[ \t]*(may|voi)\b").expect("explicit VND amount and service unit"));
    let parse = |value: &str| value.replace(['.', ','], "").parse::<u64>().ok().filter(|value| (10_000..=10_000_000).contains(value));
    let mut candidates = pattern.captures_iter(line);
    let capture = candidates.next()?;
    if candidates.next().is_some() || capture.get(3)?.as_str() != unit { return None; }
    let low = parse(capture.get(1)?.as_str())?;
    let high = capture.get(2).map_or(Some(low), |amount| parse(amount.as_str()))?;
    (low <= high).then_some((low, high))
}

fn compare_source(scope: &Scope, row: &Value, now: i64) -> Result<(String, Value), &'static str> {
    let raw_url = row["url"].as_str().ok_or("missing_url")?;
    let url = raw_url.split(['?', '#']).next().ok_or("missing_url")?;
    let host = source_host(url).ok_or("invalid_public_url")?;
    let title = row["title"].as_str().filter(|text| !text.trim().is_empty()).ok_or("missing_title")?;
    let snippet = row["snippet"].as_str().ok_or("missing_source_text")?;
    let date = row["lastUpdated"].as_str().or_else(|| row["date"].as_str()).ok_or("undated_source")?;
    let retrieved_date = parse_iso_ms(&format!("{date}T00:00:00Z"))
        .filter(|time| iso_from_ms(*time).get(..10) == Some(date))
        .ok_or("invalid_date")?;
    if retrieved_date > now || now - retrieved_date > MAX_SOURCE_AGE_MS { return Err("stale_or_future_source"); }
    let plain_title = normalize(title);
    let plain = normalize(snippet);
    let text = format!("{plain_title} {plain}");
    if !["tp.hcm", "tp hcm", "ho chi minh", "sai gon"].iter().any(|label| text.contains(label)) {
        return Err("outside_hcm");
    }
    let normalized_scope = |line: &str| scope.markers.iter().any(|marker| line.contains(marker));
    let candidates: Vec<_> = plain.lines().filter_map(|row| {
        let exact_work = normalized_scope(row);
        let labor_only = ["tien cong", "chi tinh cong", "khong gom vat tu", "cong lap", "cong sua"]
            .iter().any(|marker| row.contains(marker));
        let excluded = ["khuyen mai", "giam gia", "uu dai", "gia tu", "tron goi", "bao gom vat tu", "mien phi"]
            .iter().any(|marker| row.contains(marker));
        if !exact_work || !labor_only || excluded { return None; }
        amounts(row, scope.unit)
    }).collect();
    let [(low, high)] = candidates.as_slice() else { return Err("labor_scope_or_unit_unproven"); };
    Ok((host, json!({"url":url,"title":title,"date":row["date"],"last_updated":row["lastUpdated"],"min_vnd":low,"max_vnd":high})))
}

fn proposal(scope: &Scope, case: &str, knowledge_ref: &str, units: u64, result: &Value, now: i64) -> Value {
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

fn draft_matches(task: &Value, conversation: &str, case: &str) -> bool {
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

pub(crate) fn propose_quote(ctx: &RunContext, task: &Value) -> bool {
    let readiness = &task["artifact"]["diagnostic_readiness"];
    let effect = &task["artifact"]["effect_result"];
    if ctx.config.research_pilot.is_none() || task["status"] != "completed"
        || task["kind"] != "service_request" || task["conversation_id"] != ctx.conversation_id
        || effect["status"] != "succeeded" || effect["resource_kind"] != "service_request"
        || !effect["resource_id"].is_string() || !readiness["research_run_id"].is_string()
        || readiness["market_evidence_persisted"] != true || readiness["comparable_market_evidence"] != true
        || readiness["price_rule"] != RULE
        || readiness["draft_fingerprint"] != fingerprint(&task["artifact"]["draft"])
        || readiness["proposal_amount_minor"].as_u64().is_none()
    {
        return false;
    }
    match ctx.store.call("kael_write_market_quote", json!({
        "p_run_id": ctx.run_id, "p_task_id": task["id"], "p_task_version": task["version"],
        "p_request_id": effect["resource_id"], "p_research_run_id": readiness["research_run_id"],
        "p_amount_minor": readiness["proposal_amount_minor"], "p_scope": readiness["scope"],
    })) {
        Ok(result) => result["status"] == "proposed" && result["quote_id"].is_string()
            && result["version"].as_u64().is_some_and(|version| version > 0),
        Err(error) => {
            ctx.note_store_error(&error);
            false
        }
    }
}

pub fn estimate(ctx: &RunContext, args: &Value, search: impl FnOnce(&str) -> Execution) -> Execution {
    let case = args["case_id"].as_str().unwrap_or("");
    let units = args["units"].as_u64().filter(|units| (1..=10).contains(units));
    let Some((scope, units)) = scope_for(case).zip(units).filter(|_| args["scope_confirmed"] == true) else {
        return succeeded(json!({"kind":"insufficient","reason":"bounded_scope_or_quantity_required","binding":false}), None);
    };
    static PRICE_REQUEST: OnceLock<Regex> = OnceLock::new();
    static QUANTITY: OnceLock<Regex> = OnceLock::new();
    let request = normalize(&lock(&ctx.latest_text));
    let price_requested = PRICE_REQUEST.get_or_init(|| Regex::new(r"\b(gia|chi phi|tien cong|bao nhieu|uoc tinh)\b").expect("pricing request words")).is_match(&request);
    let confirmed_units: HashSet<u64> = QUANTITY.get_or_init(|| Regex::new(r"\b([1-9]|10|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)[ \t]+(may|voi)\b").expect("explicit unit count")).captures_iter(&request)
        .filter(|found| found.get(2).is_some_and(|value| value.as_str() == scope.unit))
        .filter_map(|found| {
            let value = found.get(1)?.as_str();
            let words = ["mot", "hai", "ba", "bon", "nam", "sau", "bay", "tam", "chin", "muoi"];
            value.parse::<u64>().ok().or_else(|| words.iter().position(|word| *word == value).map(|index| index as u64 + 1))
        }).collect();
    if !price_requested || confirmed_units.len() != 1 || !confirmed_units.contains(&units) {
        return succeeded(json!({"kind":"insufficient","reason":"explicit_current_price_request_and_quantity_required","binding":false}), None);
    }
    let knowledge_refs: HashSet<String> = lock(&ctx.executed).values()
        .filter_map(|run| run.content["items"].as_array())
        .flatten()
        .filter(|item| item["source_id"] == case && item["source_kind"] == "synthetic_case")
        .filter_map(|item| item["citation_ref"].as_str().map(str::to_owned))
        .collect();
    let mut knowledge_refs = knowledge_refs.into_iter();
    let (Some(knowledge_ref), None) = (knowledge_refs.next(), knowledge_refs.next()) else {
        return succeeded(json!({"kind":"insufficient","reason":"retrieve_relevant_case_first","binding":false}), None);
    };
    let linked = if let Some(id) = args.get("task_id") {
        let Some(task) = ctx.known_task(id).filter(|task| draft_matches(task, &ctx.conversation_id, case)) else {
            return succeeded(json!({"kind":"insufficient","reason":"current_matching_service_draft_required","binding":false}), None);
        };
        Some(task)
    } else {
        None
    };
    if ctx.research_started.swap(true, Ordering::SeqCst) {
        return succeeded(json!({"kind":"insufficient","reason":"one_research_request_per_turn","binding":false}), None);
    }
    let response = search(scope.query);
    if response.outcome != "succeeded" {
        return succeeded(json!({"kind":"unavailable","research_attempt":true,"reason":response.content["error"],"binding":false}), None);
    }
    let result = proposal(&scope, case, &knowledge_ref, units, &response.content, now_ms() as i64);
    if let Some(pilot) = ctx.config.research_pilot.as_deref() {
        let saved = ctx.store.call("kael_pilot_search", json!({
            "p_pilot": pilot, "p_run_id": ctx.run_id, "p_action": "record", "p_evidence": result,
        }));
        if !matches!(saved, Ok(Value::Bool(true))) {
            if let Err(error) = &saved { ctx.note_store_error(error); }
            return succeeded(json!({"kind":"unavailable","research_attempt":true,"reason":"market_evidence_not_persisted","binding":false}), None);
        }
    }
    if let Some(task) = linked {
        let mut artifact = task["artifact"].clone();
        artifact["diagnostic_readiness"] = json!({
            "case_id": case, "knowledge_ref": knowledge_ref, "scope": scope.title, "units": units,
            "draft_fingerprint": fingerprint(&artifact["draft"]), "research_run_id": ctx.run_id,
            "price_rule": RULE, "provider_request_id": result["perplexity_id"],
            "proposal_amount_minor": result["min_vnd"],
            "market_evidence_persisted": ctx.config.research_pilot.is_some(),
            "comparable_market_evidence": result["kind"] == "market_estimate", "binding": false,
        });
        let updated = crate::tools::save_task(ctx, Some(&task), json!({
            "p_title": task["title"], "p_kind": task["kind"], "p_status": task["status"], "p_summary": task["summary"],
            "p_artifact": artifact, "p_event": "diagnostic_research_recorded",
        }));
        if updated.outcome != "succeeded" {
            return succeeded(json!({"kind":"unavailable","research_attempt":true,"reason":"diagnostic_draft_changed","binding":false}), None);
        }
    }
    eprintln!("{}", json!({"event":"kael_market_estimate","run_id":ctx.run_id,"evidence":result}));
    succeeded(result, None)
}

pub fn customer_summary(ctx: &RunContext) -> Option<String> {
    let results = lock(&ctx.executed);
    let estimate = &results.values().find(|entry| entry.content["research_attempt"] == true)?.content;
    if estimate["kind"] != "market_estimate" {
        return Some("Kael chưa có đủ nguồn giá công phù hợp ở TP.HCM để đưa mức ước tính. Bạn có thể xác nhận phạm vi với thợ trước khi nhận báo giá.".to_owned());
    }
    let min = estimate["min_vnd"].as_u64()?;
    let max = estimate["max_vnd"].as_u64()?;
    let scope = estimate["scope"].as_str()?;
    let units = estimate["units"].as_u64()?;
    let excluded = estimate["exclusions"].as_str()?;
    let public_urls: Vec<_> = estimate["selected"].as_array()?.iter().filter_map(|row| row["url"].as_str()).collect();
    Some(format!("**Ước tính tiền công tại TP.HCM:** {min}–{max} VND cho {units} hạng mục. {scope}. {excluded}\n\nMức tham khảo từ nguồn công khai, chưa phải báo giá. Nguồn: {}.", public_urls.join(" · ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_readiness_only_attaches_to_a_current_matching_complete_draft() {
        let mut task = json!({
            "conversation_id":"conversation-a","kind":"service_request","status":"running",
            "artifact":{"draft":{"description":"One leaking kitchen tap","service_id":"water","missing":[]}}
        });
        assert!(draft_matches(&task, "conversation-a", "plumbing.tap-drip"));
        assert!(!draft_matches(&task, "conversation-b", "plumbing.tap-drip"));
        assert!(!draft_matches(&task, "conversation-a", "air_conditioning.indoor-water"));
        task["artifact"]["draft"]["missing"] = json!(["scope"]);
        assert!(!draft_matches(&task, "conversation-a", "plumbing.tap-drip"));
        task["artifact"]["draft"]["missing"] = json!([]);
        task["status"] = json!("waiting_for_approval");
        assert!(!draft_matches(&task, "conversation-a", "plumbing.tap-drip"));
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
    }
}
