use serde_json::{Value, json};

use crate::community_screen::{rules_only_verdict, verdict_request};
use crate::domain_contract::{Scope, active_outlet_hazard, hazard_reply, outlet_hazard_reply, unanswered};
use crate::source_check;
use crate::knowledge::{Retrieval, knowledge_queries, parse_retrieval, tool_result};
use crate::market_evidence::{acknowledgement_only, answers_open_draft, completed_args, draft_matches, faucet_refinement, market_public, prepare_offer_artifact, price_wanted_again, priced_intent, proposal, question_below, quote_arguments, recovery_notice, recovery_offer, recovery_refusal, recovery_resumable, recovery_route, render_market_summary, render_single_source, render_offer, research_artifact, research_case, research_intent, scope_for, unsupported_claim, absent_control, without_absent_control, verified_amounts};
use crate::memory;
use crate::policy::{Class, find_tool, registry, validate_arguments};
use crate::order_reference;
use crate::photo_evidence;
use crate::photo_step;
use crate::reading;
use crate::understanding;
use crate::vietnam;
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
            let reads = input["reads"].as_array().map_or(&[][..], Vec::as_slice);
            order_reference::redact_payload(&mut event, &order_reference::verified(input["mode"].as_str().unwrap_or_default(), reads));
            Some(event)
        }
        "admit" => {
            let latest = input["latest"].as_str()?;
            if active_outlet_hazard(latest) {
                return Some(json!({"scope":"hazard","reply":outlet_hazard_reply(latest),"tools":[],"reading":reading::accept("service", latest)}));
            }
            if let Some(reply) = vietnam::asked(latest).filter(|_| reading::accept("deny", latest).is_some_and(|read| read["danger"] == "none")).and_then(vietnam::reply) {
                return Some(json!({"scope":"vietnam","reply":reply,"tools":[],"reading":null}));
            }
            let read = reading::accept(input["verdict"].as_str()?, latest)?;
            let read = understanding::remembered(&read, &input["tasks"], input["conversation"].as_str().unwrap_or_default(), &input["previous"], latest);
            if let Some(reply) = read["fact"].as_str().and_then(vietnam::reply) {
                return Some(json!({"scope":"vietnam","reply":reply,"tools":[],"reading":null}));
            }
            let scope = if read["danger"] == "active" && input["mode"] != "worker" { Scope::Hazard } else { Scope::parse(read["scope"].as_str()?)? };
            let follows = scope == Scope::Clarify && (input["mode"] == "worker" || input["previous"].as_array().is_some_and(|earlier| !earlier.is_empty()));
            let scope = if follows { Scope::Service } else { scope };
            let tools: Vec<_> = input["tools"].as_array()?.iter().filter_map(|tool| {
                let id = tool["id"].as_str()?;
                scope.admits(id, tool["read_only"].as_bool()?).then_some(id)
            }).collect();
            let card_open = input["tasks"].as_array().into_iter().flatten().any(|task| task["conversation_id"] == input["conversation"] && task["kind"] == "service_request" && task["status"] == "waiting_for_approval" && task["card"] != "closed");
            Some(json!({"scope":scope.label(),"reply":if scope == Scope::Hazard { Some(hazard_reply(latest, card_open)) } else { scope.response().map(str::to_owned) },"tools":tools,"reading":read,"follows":follows}))
        }
        "admission_draft" => {
            let conversation = input["conversation"].as_str()?;
            let drafts = active_drafts(input, conversation);
            let [task] = drafts.as_slice() else { return None; };
            let draft = &task["artifact"]["draft"];
            Some(json!({
                "service": draft["service_id"], "description": draft["description"].as_str()?.chars().take(360).collect::<String>(),
                "missing":draft["missing"], "open_question": understanding::waiting(&task["artifact"]).map(|asked| json!({"topic":asked["topic"],"answers":asked["options"]})),
            }))
        }
        "community_verdict" => {
            let (kind, id) = (input["kind"].as_str()?, input["id"].as_str()?);
            let (decision, decided_by) = rules_only_verdict(kind, input["body"].as_str()?, input["media"].as_u64()? as usize);
            Some(verdict_request(kind, id, &decision, decided_by, None, 0))
        }
        "knowledge" => Some(match parse_retrieval(&input["response"]) {
            Retrieval::Found { status, items } => tool_result(status, &items),
            Retrieval::Unavailable(reason) => json!({"kind":"unavailable","error":reason}),
        }),
        "knowledge_queries" => Some(json!(knowledge_queries(input["query"].as_str()?))),
        "shield" => Some(memory::shield(&input["spoken"], &input["content"], &input["hidden"])),
        "restore" => Some(memory::restore(&input["content"], &input["hidden"])),
        "unanswered" => Some(json!(unanswered(!active_drafts(input, input["conversation"].as_str()?).is_empty(), input["reading"]["danger"] != "none", input["english"] == true))),
        "memory_query" => Some(json!(memory::query(input["text"].as_str()?)?)),
        "memory_recall" => memory::recall(&input["result"]),
        "web_plan" => source_check::plan(input["query"].as_str()?, &input["reading"], &input["items"]),
        "web_sources" => Some(json!(source_check::sources(&input["results"], input["official"] == true))),
        "web_claims" => source_check::accept(input["verdict"].as_str()?, input["pages"].as_array()?, &input["known"]),
        "web_pairs" => source_check::foreign_pairs(&input["claims"]),
        "web_faithful" => Some(source_check::faithful(&input["claims"], input["verdict"].as_str())),
        "web_evidence" => Some(source_check::evidence(&input["claims"])),
        "web_footer" => source_check::footer(&input["claims"], &input["items"], input["reply"].as_str()?, &input["reading"], input["english"] == true),
        "market_case" => {
            let (case_id, title) = research_case(input["latest"].as_str()?, understanding::understood(input, input["conversation"].as_str().unwrap_or_default()).cleared)?;
            Some(json!({"case_id":case_id,"query":title}))
        }
        "market_retry" => {
            let conversation = input["conversation"].as_str()?;
            let latest = input["latest"].as_str()?;
            let drafts = active_drafts(input, conversation);
            if drafts.is_empty() {
                let units = faucet_refinement(latest)?;
                let (case, query) = research_case(latest, false)?;
                return Some(json!({"args":{"case_id":case,"units":units,"scope_confirmed":true},
                    "case_id":case,"query":query,"read_only":true}));
            }
            let [task] = drafts.as_slice() else { return None; };
            if !price_wanted_again(latest) { return None; }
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
            let intent = research_intent(&args, latest, std::iter::once(&safe_case), Some(task), conversation).ok()?;
            if understanding::refusal(&json!({"task":task,"tasks":input["tasks"],"reading":input["reading"],"latest":latest}), conversation, intent.scope).is_some() { return None; }
            Some(json!({"args":args,"case_id":case,"query":scope.title}))
        }
        "market_intent" | "market_evidence" => {
            let conversation = input["conversation"].as_str()?;
            let understood = understanding::understood(input, conversation);
            let args = completed_args(&input["args"], input["latest"].as_str()?, input.get("task"), &understood);
            let intent = priced_intent(&args, input["latest"].as_str()?, input["items"].as_array()?.iter(), input.get("task"), conversation, &understood)
                .and_then(|intent| match photo_evidence::hazard_near(&input["tasks"], conversation, intent.service()) {
                    Some(reason) if input["args"]["task_id"].is_null() => Err(reason),
                    _ => understanding::refusal(input, conversation, intent.scope).map_or(Ok(intent), Err),
                }).map_err(|reason| understanding::explained(reason, input, conversation));
            let intent = match intent {
                Ok(intent) => intent,
                Err(reason) => return Some(json!({"kind":"insufficient","reason":reason,"binding":false})),
            };
            let task = &input["task"];
            let ready = &task["artifact"]["diagnostic_readiness"];
            let draft_refinement = ready["scope_ready"] == true && ready["case_id"] == intent.case
                && ready["draft_fingerprint"] == fingerprint(&task["artifact"]["draft"])
                && ready["market_evidence_persisted"] == true && ready["comparable_market_evidence"] != true;
            if input["operation"] == "market_intent" && draft_refinement && ready["refined_research"] == true && input["renewed"] != true {
                return Some(json!({"kind":"insufficient","reason":"bounded_research_completed","binding":false}));
            }
            let refined = draft_refinement || (task.is_null()
                && faucet_refinement(input["latest"].as_str()?) == Some(intent.units));
            let empty = json!([]);
            let Some((queries, strategy)) = intent.query_batch(refined, input.get("previous").unwrap_or(&empty)) else {
                return Some(json!({"kind":"insufficient","reason":"bounded_research_completed","binding":false}));
            };
            if input["operation"] == "market_intent" {
                return Some(json!({"kind":"research_plan","query":queries[0],"queries":queries,"strategy":strategy,"knowledge_ref":intent.knowledge_ref,
                    "case_id":intent.case,"scope":intent.scope.title,"units":intent.units}));
            }
            let now = input["now_ms"].as_i64()?;
            let mut evidence = proposal(intent.scope, intent.case, &intent.knowledge_ref, intent.units, &input["response"], now, intent.variant);
            evidence["query"] = json!(queries[0]);
            evidence["strategy"] = json!(strategy);
            evidence["refined_research"] = json!(refined);
            Some(evidence)
        }
        "diagnostic" => research_artifact(&input["task"], &input["evidence"], input["run_id"].as_str()?, input["persisted"] == true),
        "revise_draft" => Some(understanding::beside_the_old(understanding::redrafted(&crate::market_evidence::revise_draft_artifact(&input["artifact"], &input["draft"]),
            &input["tasks"], input["conversation"].as_str().unwrap_or_default(), &input["reading"], input["latest"].as_str().unwrap_or_default()), input["latest"].as_str().unwrap_or_default())),
        "understanding_answered" => Some(json!(understanding::answers_question(&input["tasks"], input["conversation"].as_str()?, input["latest"].as_str()?))),
        "understanding_note" => {
            let task = understanding::focus(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str()?)?;
            let mut noted = understanding::noted(task, &input["reading"], input["latest"].as_str()?, input["run_id"].as_str()?)?;
            noted["task_id"] = task["id"].clone();
            Some(noted)
        }
        "understanding_aside" => understanding::put_off(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str()?),
        "understanding_back" => understanding::returned(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str()?),
        "understanding_guidance" => {
            let artifact = understanding::meant(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str().unwrap_or_default())
                .map_or(Value::Null, |task| task["artifact"].clone());
            let artifact = understanding::seeded(&artifact, &input["reading"], input["latest"].as_str().unwrap_or_default());
            let home = understanding::home_guidance(&input["tasks"], input["conversation"].as_str()?, &artifact);
            Some(json!(format!("{}{home}", understanding::guidance(&artifact, &input["reading"], input["latest"].as_str().unwrap_or_default()))))
        }
        "understanding_next" => {
            let task = understanding::meant(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str().unwrap_or_default())?;
            understanding::next(&task["artifact"], &input["reading"]).map(|topic| json!(topic))
        }
        "already_given" => understanding::already_given(input, input["conversation"].as_str()?),
        "price_before_visit" => Some(json!(understanding::price_before_visit(input, input["conversation"].as_str()?))),
        "own_records" => Some(json!(understanding::own_records(input["latest"].as_str()?, input["mode"].as_str()?))),
        "next_step" => Some(json!(understanding::next_step(&input["tasks"], input["conversation"].as_str()?, input["mode"].as_str()?, input["english"] == true))),
        "understanding_ask" => Some(understanding::ask(input, input["conversation"].as_str()?, input["run_id"].as_str()?)
            .unwrap_or_else(|reason| json!({"error":reason}))),
        "submission_price_summary" => Some(json!(crate::market_evidence::sending_price_summary(&input["artifact"]))),
        "market_public" => Some(market_public(&input["evidence"])),
        "verified_amounts" => Some(json!(verified_amounts(&input["evidence"], &input["offer"]))),
        "market_has_disjoint_prices" => Some(json!(input["evidence"]["kind"] == "market_estimate"
            && input["evidence"]["observed_bands"].as_array().is_some_and(|bands| bands.len() > 1))),
        "market_summary" => Some(json!(render_market_summary(&input["evidence"])?)),
        "market_summary_after" => Some(json!(crate::phrasing::price_line(&render_market_summary(&input["evidence"])?, input["evidence"]["reason"].as_str().unwrap_or_default(), input["reply"].as_str()?)?)),
        "own_draft" => Some(understanding::meant(&input["tasks"], input["conversation"].as_str()?, &input["reading"], input["latest"].as_str().unwrap_or_default())?.clone()),
        "without_steps" => Some(json!(crate::phrasing::without_steps(input["text"].as_str()?))),
        "complete_beside_a_question" => Some(json!(crate::phrasing::complete_beside_a_question(input["text"].as_str()?) && !understanding::unsaved(&input["artifact"], input["latest"].as_str()?))),
        "request_beside" => Some(json!(understanding::request_beside(input, input["conversation"].as_str()?)?)),
        "arrival_beside" => Some(json!(understanding::arrival_beside(input)?)),
        "sent_already" => Some(json!(understanding::sent_already(input))),
        "replaced_orders" => Some(json!(understanding::replaced_orders(input))),
        "changes_a_sent_order" => Some(json!(understanding::changes_a_sent_order(input["latest"].as_str()?))),
        "carried_over" => Some(understanding::carried_over(&input["artifact"], &input["tasks"], &input["order"])),
        "denies_an_order" => Some(json!(crate::phrasing::denies_an_order(input["text"].as_str()?))),
        "price_beside" => Some(json!(understanding::price_beside(input, input["conversation"].as_str()?)?)),
        "job_sources" => Some(json!(source_check::of_this_job(&input["rows"], &understanding::job_words(input, input["conversation"].as_str().unwrap_or_default())))),
        "said_once" => Some(json!(crate::phrasing::said_once(input["earlier"].as_str()?, input["later"].as_str()?))),
        "customer_terms" => Some(json!(crate::customer_terms::asked_about(input["latest"].as_str()?)?)),
        "all_customer_terms" => Some(json!(crate::customer_terms::all())),
        "without_denied_policy" => Some(json!(crate::customer_terms::without_denied_policy(input["text"].as_str()?))),
        "customer_terms_guidance" => Some(json!(crate::customer_terms::guidance(input["latest"].as_str()?)?)),
        "open_draft" => Some(understanding::redrafted(&crate::market_evidence::revise_draft_artifact(&json!({"effect_required": true}), &understanding::first_draft(input["title"].as_str()?, &input["reading"])),
            &input["tasks"], input["conversation"].as_str().unwrap_or_default(), &input["reading"], input["latest"].as_str().unwrap_or_default())),
        "single_source" => Some(json!(render_single_source(&input["evidence"])?)),
        "offer_summary" => Some(json!(render_offer(&input["evidence"], &input["offer"])?)),
        "answers_open_draft" => Some(json!(answers_open_draft(&input["tasks"], input["conversation"].as_str()?, input["latest"].as_str()?))),
        "acknowledgement_only" => Some(json!(acknowledgement_only(input["latest"].as_str()?))),
        "recovery_refusal" => Some(json!(recovery_refusal(&input["evidence"])?)),
        "recovery_notice" => Some(json!(recovery_notice(input["status"].as_str()?))),
        "recovery_route" => Some(recovery_route(&input["tasks"], input["conversation"].as_str()?, input["latest"].as_str()?)),
        "recovery_offer" => recovery_offer(&input["evidence"], input["task_id"].as_str()?),
        "recovery_resumable" => Some(json!(recovery_resumable(&input["task"]))),
        "unsupported_claim" => Some(json!(unsupported_claim(input["text"].as_str()?, &input["facts"]))),
        "absent_control" => absent_control(input["text"].as_str()?, &input["facts"]).map(|kind| json!(kind)),
        "question_below" => Some(json!(question_below(input["text"].as_str()?))),
        "in_vietnamese" => Some(json!(crate::phrasing::in_vietnamese(input["text"].as_str()?))),
        "without_third_person" => Some(json!(crate::phrasing::without_third_person(input["text"].as_str()?, input["known"].as_str()?))),
        "beside_the_question" => Some(json!(crate::phrasing::beside_the_question(input["text"].as_str()?, input["question"].as_str()?))),
        "without_absent_control" => Some(json!(without_absent_control(input["text"].as_str()?, &input["facts"]))),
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
        "fingerprint" => Some(json!(fingerprint(&input["value"]))),
        _ => None,
    }
}

fn active_drafts<'a>(input: &'a Value, conversation: &str) -> Vec<&'a Value> {
    input["tasks"].as_array().into_iter().flatten().filter(|task| task["conversation_id"] == conversation
        && task["kind"] == "service_request"
        && matches!(task["status"].as_str(), Some("running" | "waiting_for_input"))).collect()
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
    matches!(id, "price_proposal_prepare" | "pricing_recovery_start" | "pricing_recovery_issue")
}
