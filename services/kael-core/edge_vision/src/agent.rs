use serde_json::{Value, json};

use crate::domain_contract::{OUTLET_HAZARD_REPLY, Scope, active_outlet_hazard};
use crate::knowledge::{Retrieval, knowledge_queries, parse_retrieval, tool_result};
use crate::market_evidence::{acknowledgement_only, answers_open_draft, counter_arguments, draft_matches, faucet_refinement, market_public, prepare_offer_artifact, proposal, quote_arguments, recovery_notice, recovery_offer, recovery_resumable, recovery_route, render_market_summary, render_offer, research_artifact, research_case, research_intent, scope_for, unsupported_claim, verified_amounts};
use crate::memory;
use crate::policy::{Class, find_tool, registry, validate_arguments};
use crate::order_reference;
use crate::photo_evidence;
use crate::photo_step;
use crate::util::fingerprint;

pub(crate) fn evaluate(input: &Value) -> Option<Value> {
    match input["operation"].as_str()? {
        "order_reference_instruction" => Some(json!(order_reference::INSTRUCTION)),
        "order_reference_codes" => Some(json!(order_reference::verified(input["mode"].as_str()?, input["reads"].as_array()?))),
        "order_reference_reply" => {
            let evidence = order_reference::verified(input["mode"].as_str()?, input["reads"].as_array()?);
            let current = order_reference::current(evidence, &input["current"]);
            Some(json!(order_reference::redact(input["text"].as_str()?, &current)))
        }
        "order_reference_event" => {
            let mut event = input["event"].clone();
            order_reference::redact_payload(&mut event);
            Some(event)
        }
        "admit" => {
            let latest = input["latest"].as_str()?;
            if active_outlet_hazard(latest) {
                return Some(json!({"scope":"hazard","reply":OUTLET_HAZARD_REPLY,"tools":[]}));
            }
            let scope = parse_verdict(input["verdict"].as_str()?)?;
            let tools: Vec<_> = input["tools"].as_array()?.iter().filter_map(|tool| {
                let id = tool["id"].as_str()?;
                scope.admits(id, tool["read_only"].as_bool()?).then_some(id)
            }).collect();
            Some(json!({"scope":scope.label(),"reply":scope.response(),"tools":tools}))
        }
        "admission_draft" => {
            let conversation = input["conversation"].as_str()?;
            let drafts = active_drafts(input, conversation);
            let [task] = drafts.as_slice() else { return None; };
            let draft = &task["artifact"]["draft"];
            Some(json!({
                "service": draft["service_id"], "description": draft["description"].as_str()?.chars().take(360).collect::<String>(),
                "missing":draft["missing"],
            }))
        }
        "knowledge" => Some(match parse_retrieval(&input["response"]) {
            Retrieval::Found { status, items } => tool_result(status, &items),
            Retrieval::Unavailable(reason) => json!({"kind":"unavailable","error":reason}),
        }),
        "knowledge_queries" => Some(json!(knowledge_queries(input["query"].as_str()?))),
        "memory_query" => Some(json!(memory::query(input["text"].as_str()?)?)),
        "memory_recall" => memory::recall(&input["result"]),
        "market_case" => {
            let (case_id, title) = research_case(input["latest"].as_str()?)?;
            Some(json!({"case_id":case_id,"query":title}))
        }
        "market_retry" => {
            let conversation = input["conversation"].as_str()?;
            let latest = input["latest"].as_str()?;
            let drafts = active_drafts(input, conversation);
            if drafts.is_empty() {
                let units = faucet_refinement(latest)?;
                let (case, query) = research_case(latest)?;
                return Some(json!({"args":{"case_id":case,"units":units,"scope_confirmed":true},
                    "case_id":case,"query":query,"already_refined":false,"read_only":true}));
            }
            let [task] = drafts.as_slice() else { return None; };
            let ready = &task["artifact"]["diagnostic_readiness"];
            let case = ready["case_id"].as_str()?;
            if !draft_matches(task, conversation, case) || ready["scope_ready"] != true
                || ready["draft_fingerprint"] != fingerprint(&task["artifact"]["draft"])
                || ready["market_evidence_persisted"] != true || ready["comparable_market_evidence"] == true {
                return None;
            }
            let scope = scope_for(case)?;
            let args = json!({"task_id":task["id"],"case_id":case,"units":ready["units"],"scope_confirmed":true});
            let safe_case = json!({"source_id":case,"source_kind":"synthetic_case","citation_ref":ready["knowledge_ref"]});
            research_intent(&args, latest, std::iter::once(&safe_case), Some(task), conversation).ok()?;
            Some(json!({"args":args,"case_id":case,"query":scope.title,"already_refined":ready["refined_research"] == true}))
        }
        "market_intent" | "market_evidence" => {
            let conversation = input["conversation"].as_str()?;
            let intent = research_intent(&input["args"], input["latest"].as_str()?, input["items"].as_array()?.iter(), input.get("task"), conversation)
                .and_then(|intent| match photo_evidence::hazard_near(&input["tasks"], conversation, intent.service()) {
                    Some(reason) if input["args"]["task_id"].is_null() => Err(reason),
                    _ => Ok(intent),
                });
            let intent = match intent {
                Ok(intent) => intent,
                Err(reason) => return Some(json!({"kind":"insufficient","reason":reason,"binding":false})),
            };
            let task = &input["task"];
            let ready = &task["artifact"]["diagnostic_readiness"];
            let draft_refinement = ready["scope_ready"] == true && ready["case_id"] == intent.case
                && ready["draft_fingerprint"] == fingerprint(&task["artifact"]["draft"])
                && ready["market_evidence_persisted"] == true && ready["comparable_market_evidence"] != true;
            if input["operation"] == "market_intent" && draft_refinement && ready["refined_research"] == true {
                return Some(json!({"kind":"insufficient","reason":"bounded_research_completed","binding":false}));
            }
            let refined = draft_refinement || (task.is_null()
                && faucet_refinement(input["latest"].as_str()?) == Some(intent.units));
            let empty = json!([]);
            let Some((query, strategy)) = intent.next_query(refined, input.get("previous").unwrap_or(&empty)) else {
                return Some(json!({"kind":"insufficient","reason":"bounded_research_completed","binding":false}));
            };
            if input["operation"] == "market_intent" {
                return Some(json!({"kind":"research_plan","query":query,"strategy":strategy,"knowledge_ref":intent.knowledge_ref,
                    "case_id":intent.case,"scope":intent.scope.title,"units":intent.units}));
            }
            let now = input["now_ms"].as_i64()?;
            let mut evidence = proposal(intent.scope, intent.case, &intent.knowledge_ref, intent.units, &input["response"], now, intent.variant);
            evidence["query"] = json!(query);
            evidence["strategy"] = json!(strategy);
            evidence["refined_research"] = json!(refined);
            Some(evidence)
        }
        "diagnostic" => research_artifact(&input["task"], &input["evidence"], input["run_id"].as_str()?, input["persisted"] == true),
        "revise_draft" => Some(crate::market_evidence::revise_draft_artifact(&input["artifact"], &input["draft"])),
        "submission_price_summary" => Some(json!(crate::market_evidence::submission_price_summary(&input["artifact"]))),
        "market_public" => Some(market_public(&input["evidence"])),
        "verified_amounts" => Some(json!(verified_amounts(&input["evidence"], &input["offer"]))),
        "market_has_disjoint_prices" => Some(json!(input["evidence"]["kind"] == "market_estimate"
            && input["evidence"]["observed_bands"].as_array().is_some_and(|bands| bands.len() > 1))),
        "market_summary" => Some(json!(render_market_summary(&input["evidence"])?)),
        "offer_summary" => Some(json!(render_offer(&input["evidence"], &input["offer"])?)),
        "answers_open_draft" => Some(json!(answers_open_draft(&input["tasks"], input["conversation"].as_str()?, input["latest"].as_str()?))),
        "acknowledgement_only" => Some(json!(acknowledgement_only(input["latest"].as_str()?))),
        "recovery_notice" => Some(json!(recovery_notice(input["status"].as_str()?))),
        "recovery_route" => Some(recovery_route(&input["tasks"], input["conversation"].as_str()?, input["latest"].as_str()?)),
        "recovery_offer" => recovery_offer(&input["evidence"], input["task_id"].as_str()?),
        "recovery_resumable" => Some(json!(recovery_resumable(&input["task"]))),
        "unsupported_claim" => Some(json!(unsupported_claim(input["text"].as_str()?, &input["facts"]))),
        "recovery_outcome" => {
            let transport = input["http_status"].as_u64().map(crate::market_evidence::recovery_http_status);
            Some(crate::market_evidence::recovery_outcome(input["action"].as_str()?, input["status"].as_str().or(transport).unwrap_or("")))
        },
        "commercial_tools" => Some(contracts(commerce, "knowledge")),
        "photo_tools" => Some(contracts(photo, "kael_task")),
        "photo_guidance" => Some(json!(photo_step::GUIDANCE)),
        "photo_step" => Some(photo_step::step(&input["artifact"])),
        "photo_submission" => photo_evidence::submission(&input["artifact"]),
        "photo_answer" => Some(photo_step::answered(&input["task"], input["conversation"].as_str()?, input["run_id"].as_str()?,
            &input["media_ids"], input["reading"].as_str(), input["withheld"] == true)),
        "photo_pending" => photo_step::pending(&input["tasks"], input["conversation"].as_str()?, input["task_id"].as_str()).map(|id| json!(id)),
        "photo_action" => {
            let (task, conversation, run_id) = (&input["task"], input["conversation"].as_str()?, input["run_id"].as_str()?);
            let result = match input["action"].as_str()? {
                "ask" => photo_step::ask(task, conversation, run_id, input["latest"].as_str().unwrap_or_default()),
                "skip" => photo_step::declined(task, conversation, run_id),
                "drop_note" => photo_step::corrected(task, conversation),
                "remove" => photo_step::removed(task, conversation),
                _ => return None,
            };
            Some(result.unwrap_or_else(|reason| json!({"error":reason})))
        }
        "commercial_args" => {
            let id = input["id"].as_str()?;
            Some(json!((commerce(id) || photo(id)) && find_tool(&registry(), id).is_some_and(|tool| validate_arguments(tool, &input["args"]))))
        }
        "prepare_price" => Some(match prepare_offer_artifact(&input["task"], &input["evidence"], &input["args"],
            input["conversation"].as_str()?, input["run_id"].as_str()?) {
            Ok(artifact) => json!({"artifact":artifact}),
            Err(reason) => json!({"error":reason}),
        }),
        "issue_price" => quote_arguments(&input["task"], &input["task"]["artifact"]["price_offer"], input["request"].as_str()?),
        "evaluate_counter" => counter_arguments(&input["task"], &input["counter"], &input["args"]),
        "fingerprint" => Some(json!(fingerprint(&input["value"]))),
        _ => None,
    }
}

fn active_drafts<'a>(input: &'a Value, conversation: &str) -> Vec<&'a Value> {
    input["tasks"].as_array().into_iter().flatten().filter(|task| task["conversation_id"] == conversation
        && task["kind"] == "service_request"
        && matches!(task["status"].as_str(), Some("running" | "waiting_for_input"))).collect()
}

fn parse_verdict(raw: &str) -> Option<Scope> {
    if let Some(verdict) = Scope::parse(raw) {
        return Some(verdict);
    }
    let value = raw.trim();
    let value = value.strip_prefix("```json\n")
        .and_then(|contents| contents.strip_suffix("\n```")).unwrap_or(value);
    let envelope: Value = serde_json::from_str(value).ok()?;
    let fields = envelope.as_object()?;
    (fields.len() == 1).then_some(())?;
    Scope::parse(fields.get("scope")?.as_str()?)
}

fn photo(id: &str) -> bool { id == "service_request_photos" }

fn contracts(owned: fn(&str) -> bool, resource: &str) -> Value {
    Value::Array(registry().into_iter().filter(|tool| owned(tool.id)).map(|tool| json!({
        "id":tool.id,"description":tool.description,"inputSchema":tool.schema,"sideEffect":tool.side_effect,
        "executionClass":if tool.class == Class::Read { "authorized_read" } else { "internal_prepare" },
        "resource":resource,"requires":tool.requires,"modes":tool.modes,"effect":tool.effect,"needsWebSearch":tool.needs_web,
        "label":tool.label,"timeoutMs":8000,"retry":"none",
    })).collect())
}

fn commerce(id: &str) -> bool {
    matches!(id, "price_proposal_prepare" | "price_counter_read" | "price_counter_evaluate" | "pricing_recovery_start" | "pricing_recovery_issue")
}
