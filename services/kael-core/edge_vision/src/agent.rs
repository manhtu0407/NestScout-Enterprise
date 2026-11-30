use serde_json::{Value, json};

use crate::domain_contract::{OUTLET_HAZARD_REPLY, Scope, active_outlet_hazard};
use crate::knowledge::{Retrieval, parse_retrieval, tool_result};
use crate::market_evidence::{counter_arguments, prepare_offer_artifact, proposal, quote_arguments, render_market_estimate, research_artifact, research_intent};
use crate::policy::{Class, find_tool, registry, validate_arguments};
use crate::util::fingerprint;

pub(crate) fn evaluate(input: &Value) -> Option<Value> {
    match input["operation"].as_str()? {
        "admit" => {
            let latest = input["latest"].as_str()?;
            if active_outlet_hazard(latest) {
                return Some(json!({"scope":"hazard","reply":OUTLET_HAZARD_REPLY,"tools":[]}));
            }
            let scope = Scope::parse(input["verdict"].as_str()?)?;
            let tools: Vec<_> = input["tools"].as_array()?.iter().filter_map(|tool| {
                let id = tool["id"].as_str()?;
                scope.admits(id, tool["read_only"].as_bool()?).then_some(id)
            }).collect();
            Some(json!({"scope":scope.label(),"reply":scope.response(),"tools":tools}))
        }
        "knowledge" => Some(match parse_retrieval(&input["response"]) {
            Retrieval::Found { status, items } => tool_result(status, &items),
            Retrieval::Unavailable(reason) => json!({"kind":"unavailable","error":reason}),
        }),
        "market_intent" | "market_evidence" => {
            let intent = research_intent(&input["args"], input["latest"].as_str()?,
                input["items"].as_array()?.iter(), input.get("task"), input["conversation"].as_str()?);
            let intent = match intent {
                Ok(intent) => intent,
                Err(reason) => return Some(json!({"kind":"insufficient","reason":reason,"binding":false})),
            };
            if input["operation"] == "market_intent" {
                return Some(json!({"kind":"research_plan","query":intent.scope.query,"knowledge_ref":intent.knowledge_ref}));
            }
            let now = input["now_ms"].as_i64()?;
            Some(proposal(&intent.scope, intent.case, &intent.knowledge_ref, intent.units, &input["response"], now))
        }
        "diagnostic" => research_artifact(&input["task"], &input["evidence"], input["run_id"].as_str()?, true),
        "market_summary" => Some(json!(render_market_estimate(&input["evidence"])?)),
        "commercial_tools" => Some(Value::Array(registry().into_iter().filter(|tool| commerce(tool.id)).map(|tool| json!({
            "id":tool.id,"description":tool.description,"inputSchema":tool.schema,"sideEffect":tool.side_effect,
            "executionClass":if tool.class == Class::Read { "authorized_read" } else { "internal_prepare" },
            "resource":"knowledge","requires":tool.requires,"modes":tool.modes,"effect":tool.effect,"needsWebSearch":tool.needs_web,
            "label":tool.label,"timeoutMs":8000,"retry":"none",
        })).collect())),
        "commercial_args" => {
            let id = input["id"].as_str()?;
            Some(json!(commerce(id) && find_tool(&registry(), id).is_some_and(|tool| validate_arguments(tool, &input["args"]))))
        }
        "prepare_price" => prepare_offer_artifact(&input["task"], &input["evidence"], &input["args"],
            input["conversation"].as_str()?, input["run_id"].as_str()?),
        "issue_price" => quote_arguments(&input["task"], &input["task"]["artifact"]["price_offer"], input["request"].as_str()?),
        "evaluate_counter" => counter_arguments(&input["task"], &input["counter"], &input["args"]),
        "fingerprint" => Some(json!(fingerprint(&input["value"]))),
        _ => None,
    }
}

fn commerce(id: &str) -> bool {
    matches!(id, "price_proposal_prepare" | "price_counter_read" | "price_counter_evaluate")
}
