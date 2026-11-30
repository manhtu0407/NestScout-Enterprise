use std::sync::atomic::Ordering;

use serde_json::{Value, json};

use crate::market_evidence::{draft_matches, proposal, research_artifact, research_intent};
use crate::runctx::{Execution, RunContext, lock, succeeded};
use crate::util::{fingerprint, now_ms};

pub fn estimate(ctx: &RunContext, args: &Value, search: impl FnOnce(&str) -> Execution) -> Execution {
    let linked = args.get("task_id").and_then(|id| ctx.known_task(id));
    let intent = {
        let results = lock(&ctx.executed);
        let items = results.values().filter_map(|run| run.content["items"].as_array()).flatten();
        research_intent(args, &lock(&ctx.latest_text), items, linked.as_ref(), &ctx.conversation_id)
    };
    let Ok(intent) = intent else {
        return succeeded(json!({"kind":"insufficient","reason":intent.err(),"binding":false}), None);
    };
    if ctx.research_started.swap(true, Ordering::SeqCst) {
        return succeeded(json!({"kind":"insufficient","reason":"one_research_request_per_turn","binding":false}), None);
    }
    let response = search(intent.scope.query);
    if response.outcome != "succeeded" {
        return succeeded(json!({"kind":"unavailable","research_attempt":true,"reason":response.content["error"],"binding":false}), None);
    }
    let result = proposal(&intent.scope, intent.case, &intent.knowledge_ref, intent.units, &response.content, now_ms() as i64);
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
        let Some(artifact) = research_artifact(&task, &result, &ctx.run_id, ctx.config.research_pilot.is_some()) else {
            return succeeded(json!({"kind":"unavailable","research_attempt":true,"reason":"diagnostic_draft_missing","binding":false}), None);
        };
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

pub fn prepare_offer(ctx: &RunContext, args: &Value) -> Execution {
    let Some(task) = ctx.known_task(&args["task_id"]) else {
        return succeeded(json!({"kind":"insufficient","reason":"current_draft_required"}), None);
    };
    let artifact = &task["artifact"];
    let readiness = &artifact["diagnostic_readiness"];
    let case = readiness["case_id"].as_str().unwrap_or("");
    let market = lock(&ctx.executed).values()
        .find(|entry| entry.content["kind"] == "market_estimate"
            && entry.content["perplexity_id"] == readiness["provider_request_id"]
            && entry.content["knowledge_ref"] == readiness["knowledge_ref"])
        .map(|entry| entry.content.clone());
    let offer = market.filter(|_| draft_matches(&task, &ctx.conversation_id, case)
            && readiness["research_run_id"] == ctx.run_id
            && readiness["draft_fingerprint"] == fingerprint(&artifact["draft"])
            && readiness["market_evidence_persisted"] == true)
        .and_then(|market| crate::market_evidence::validated_offer(&market, args));
    let Some(mut offer) = offer else {
        return succeeded(json!({"kind":"insufficient","reason":"exact_price_lacks_comparable_support","binding":false}), None);
    };
    offer["draft_fingerprint"] = readiness["draft_fingerprint"].clone();
    offer["research_run_id"] = json!(ctx.run_id);
    let mut artifact = artifact.clone();
    artifact["price_offer"] = offer.clone();
    let saved = crate::tools::save_task(ctx, Some(&task), json!({
        "p_title": task["title"], "p_kind": task["kind"], "p_status": task["status"], "p_summary": task["summary"],
        "p_artifact": artifact, "p_event": "price_proposal_prepared",
    }));
    if saved.outcome != "succeeded" {
        return saved;
    }
    succeeded(offer, saved.task_id)
}

pub fn issue_offer(ctx: &RunContext, task: &Value, resource: &str) -> bool {
    let offer = &task["artifact"]["price_offer"];
    if !ctx.config.sovereignty_enabled || offer["kind"] != "kael_price_proposal" {
        return false;
    }
    let result = ctx.store.call("kael_issue_evidence_quote", json!({
        "p_run_id":ctx.run_id,"p_task_id":task["id"],"p_task_version":task["version"],"p_request_id":resource,
        "p_research_run_id":offer["research_run_id"],"p_amount_minor":offer["amount_minor"],"p_scope":offer["scope"],
    }));
    match result {
        Ok(result) => result["status"] == "proposed",
        Err(error) => {
            ctx.note_store_error(&error);
            false
        }
    }
}

pub fn read_counter(ctx: &RunContext, args: &Value) -> Execution {
    match ctx.store.call("kael_read_quote_counter", json!({"p_run_id":ctx.run_id,"p_task_id":args["task_id"]})) {
        Ok(counter) => succeeded(json!({"kind":"worker_counterproposal","counter":counter}), None),
        Err(error) => {
            ctx.note_store_error(&error);
            crate::runctx::failed("counter_lookup_unavailable", None)
        }
    }
}

pub fn evaluate_counter(ctx: &RunContext, args: &Value) -> Execution {
    let counter = lock(&ctx.executed).values()
        .filter(|entry| entry.content["kind"] == "worker_counterproposal")
        .find(|entry| entry.content["counter"]["quote_id"] == args["quote_id"])
        .map(|entry| entry.content["counter"].clone());
    let task = ctx.known_task(&args["task_id"]);
    let Some((counter, task)) = counter.zip(task).filter(|(counter, task)| {
        counter["amount_minor"] == args["amount_minor"] && task["status"] == "completed"
    }) else {
        return crate::runctx::failed("current_counter_required", None);
    };
    let ready = &task["artifact"]["diagnostic_readiness"];
    let Some(mut offer) = crate::market_evidence::validated_offer(&counter["evidence"], args) else {
        return succeeded(json!({"kind":"insufficient","reason":"counter_lacks_comparable_support","binding":false}), None);
    };
    offer["draft_fingerprint"] = ready["draft_fingerprint"].clone();
    offer["research_run_id"] = ready["research_run_id"].clone();
    offer["counter_quote_id"] = counter["quote_id"].clone();
    match ctx.store.call("kael_issue_evidence_quote", json!({
        "p_run_id":ctx.run_id,"p_task_id":task["id"],"p_task_version":task["version"],
        "p_request_id":task["artifact"]["effect_result"]["resource_id"],
        "p_research_run_id":offer["research_run_id"],"p_amount_minor":offer["amount_minor"],
        "p_scope":offer["scope"],"p_counter_offer":offer,
    })) {
        Ok(result) => succeeded(result, None),
        Err(error) => {
            ctx.note_store_error(&error);
            crate::runctx::failed("counter_evaluation_unavailable", None)
        }
    }
}

pub fn customer_summary(ctx: &RunContext) -> Option<String> {
    let results = lock(&ctx.executed);
    let estimate = &results.values().find(|entry| entry.content["research_attempt"] == true)?.content;
    let mut summary = crate::market_evidence::render_market_estimate(estimate)?;
    if let Some(offer) = results.values().find(|entry| entry.content["kind"] == "kael_price_proposal")
        && let Some(amount) = offer.content["amount_minor"].as_u64() {
        summary.push_str(&format!("\n\n**Mức Kael đề xuất:** {amount} VND cho phạm vi trên. Đây là đề xuất chưa ràng buộc. Thợ và bạn cần đồng ý cùng phạm vi và mức giá trước khi gửi lời mời."));
    }
    Some(summary)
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
}
