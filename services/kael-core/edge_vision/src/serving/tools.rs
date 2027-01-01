use std::sync::LazyLock;

use serde_json::{Value, json};

use super::config::Config;
use super::text::units;
use crate::policy::{Class, Tool, registry, validate_arguments};

#[derive(Clone, Debug)]
pub struct Actor {
    pub id: String,
    pub capabilities: Vec<&'static str>,
    pub mode: &'static str,
    pub automatic: bool,
}

impl Actor {
    pub fn can(&self, capability: &str) -> bool {
        self.capabilities.contains(&capability)
    }

    pub fn is_customer(&self) -> bool {
        self.mode == "client"
    }
}

pub enum Decision {
    Execute(Tool),
    Approval(Tool),
    Deny(&'static str, Option<Tool>),
}

impl Decision {
    pub fn tool(&self) -> Option<&Tool> {
        match self {
            Self::Execute(tool) | Self::Approval(tool) => Some(tool),
            Self::Deny(_, tool) => tool.as_ref(),
        }
    }
}

const SERVED: [&str; 24] = ["task_create", "task_update", "service_request_draft", "service_request_submit", "ask_user_choice", "service_quote_decision",
    "service_request_redispatch", "service_request_cancel", "work_submission_decision", "worker_offer_decision", "worker_job_advance", "worker_job_release", "job_change_request",
    "job_change_decision", "scope_change_decision", "service_dispute_open", "service_aftercare_open", "customer_requests", "worker_jobs", "worker_earnings",
    "worker_job_status", "web_search", "knowledge_search", "price_estimate_preview"];
const COMMERCIAL: [&str; 3] = ["price_proposal_prepare", "pricing_recovery_start", "pricing_recovery_issue"];
const PHOTOS: &str = "service_request_photos";

static ALL: LazyLock<Vec<Tool>> = LazyLock::new(registry);
static SERVING: LazyLock<Vec<Tool>> = LazyLock::new(|| SERVED.iter().filter_map(|id| crate::policy::find_tool(&ALL, id)).cloned().map(|tool| {
    let description = match tool.id {
        "worker_offer_decision" => "Ask the worker to accept or decline one open offer returned by worker_jobs using explicit confirmation. Acceptance is unavailable unless the backend returns an explicit verified production price; local_fixture, missing, malformed or unverified pricing must be declined. Acceptance can reserve a temporary Worker hold pending Customer deposit, NOT an assigned job. An offer whose basis is booking_hold is already held and must not be accepted again.",
        "customer_requests" => "Read the signed-in customer's own recent requests, each with its public order reference from the moment it was sent, including versioned quotes, Worker holds pending deposit, assigned jobs, and pending submissions. A booking_hold does not prove any payment or assignment.",
        "worker_jobs" => "Read the signed-in worker's own open offers and assigned jobs with the ids, versions, stages, and public order references when available.",
        "knowledge_search" => "Retrieve approved Vietnamese public sources, product facts and provisional synthetic service cases, with checked web evidence when those do not answer a home-service question. Not needed for ordinary conversation. Does not read live business state. Write the query as three to eight Vietnamese words naming the affected appliance or fixture and its main symptom or service, for example máy lạnh nhỏ nước dàn lạnh. Leave out narrative, questions and English words. Unapproved policies have no official answer; cite returned evidence and label synthetic hypotheses.",
        "price_estimate_preview" => "Read-only experimental estimate from one retrieved synthetic case ID. Numeric display is disabled except explicitly configured loopback evaluation. scope_confirmed means user supplied bounded scope, never authorization. No quote, worker correction, payment or workflow mutation.",
        _ => tool.description,
    };
    let mut tool = Tool { description, ..tool };
    if tool.id == "price_estimate_preview" {
        if let Some(properties) = tool.schema["properties"].as_object_mut() { properties.shift_remove("task_id"); }
    }
    tool
}).collect());

pub fn serving() -> &'static [Tool] {
    &SERVING
}

pub fn commercial() -> impl Iterator<Item = &'static Tool> {
    COMMERCIAL.iter().filter_map(|id| crate::policy::find_tool(&ALL, id))
}

pub fn photos() -> impl Iterator<Item = &'static Tool> {
    crate::policy::find_tool(&ALL, PHOTOS).into_iter()
}

pub fn is_commercial(id: &str) -> bool {
    COMMERCIAL.contains(&id)
}

pub fn find(id: &str) -> Option<&'static Tool> {
    crate::policy::find_tool(&SERVING, id)
}

pub fn is_knowledge(id: &str) -> bool {
    matches!(id, "knowledge_search" | "price_estimate_preview") || is_commercial(id)
}

pub fn is_read(tool: &Tool) -> bool {
    tool.class == Class::Read
}

pub fn definition(tool: &Tool) -> Value {
    json!({"name": tool.id, "description": tool.description, "inputSchema": tool.schema})
}

pub fn contract(tool: &Tool) -> Value {
    json!({
        "id": tool.id, "description": tool.description, "inputSchema": tool.schema, "sideEffect": tool.side_effect,
        "executionClass": match tool.class { Class::Prepare => "internal_prepare", Class::Read => "authorized_read", Class::Confirm => "explicit_confirmation" },
        "resource": resource(tool.id), "requires": tool.requires, "modes": tool.modes, "effect": tool.effect, "needsWebSearch": tool.needs_web,
        "timeoutMs": if tool.id == "web_search" { 15_000 } else { 8000 }, "retry": if tool.class == Class::Confirm { "same_submission_key" } else { "none" }, "label": tool.label,
    })
}

fn resource(id: &str) -> &'static str {
    match id {
        "task_create" | "task_update" | "service_request_draft" | "ask_user_choice" | PHOTOS => "kael_task",
        "service_quote_decision" => "service_quote",
        "work_submission_decision" | "service_dispute_open" => "service_submission",
        "worker_offer_decision" => "worker_offer",
        "worker_job_advance" | "worker_job_release" | "worker_jobs" | "worker_job_status" => "worker_job",
        "worker_earnings" => "worker_earnings",
        "job_change_request" | "job_change_decision" => "job_change",
        "scope_change_decision" => "scope_change",
        "service_aftercare_open" => "service_case",
        "web_search" => "public_web",
        id if is_knowledge(id) => "knowledge",
        _ => "service_request",
    }
}

fn permitted(tool: &Tool, actor: &Actor, config: &Config) -> Option<&'static str> {
    if is_knowledge(tool.id) && !config.knowledge { return Some("not_offered"); }
    if !tool.modes.contains(&actor.mode) { return Some("not_offered"); }
    if tool.requires.is_some_and(|required| !actor.can(required)) { return Some("forbidden"); }
    if tool.needs_web && config.perplexity.is_none() { return Some("not_offered"); }
    if tool.effect.is_some_and(|effect| !config.allows(effect)) { return Some("effect_disabled"); }
    None
}

pub fn select(actor: &Actor, config: &Config) -> Vec<Tool> {
    SERVING.iter().filter(|tool| permitted(tool, actor, config).is_none()).cloned().collect()
}

pub fn confirmable(actor: &Actor, config: &Config) -> Vec<&'static str> {
    SERVING.iter().filter(|tool| tool.class == Class::Confirm && permitted(tool, actor, config).is_none()).map(|tool| tool.id).collect()
}

fn long_enough(tool: &Tool, input: &Value) -> bool {
    input.as_object().into_iter().flatten().all(|(key, value)| match (value.as_str(), tool.schema["properties"][key]["minLength"].as_u64()) {
        (Some(text), Some(least)) => units(text.trim()) as u64 >= least,
        _ => true,
    })
}

pub fn valid(tool: &Tool, input: &Value) -> bool {
    validate_arguments(tool, input) && long_enough(tool, input)
}

pub fn evaluate(name: &str, input: &Value, offered: &[Tool], actor: &Actor, config: &Config, used: u32) -> Decision {
    let Some(tool) = crate::policy::find_tool(offered, name).or_else(|| find(name)).cloned() else { return Decision::Deny("unknown_tool", None) };
    let reason = if !offered.iter().any(|candidate| candidate.id == tool.id) { Some("not_offered") }
        else if let Some(reason) = permitted(&tool, actor, config) { Some(reason) }
        else if used >= config.limits.tool_calls { Some("tool_budget") }
        else if !valid(&tool, input) { Some("invalid_arguments") }
        else { None };
    match reason {
        Some(reason) => Decision::Deny(reason, Some(tool)),
        None if tool.class == Class::Confirm => Decision::Approval(tool),
        None => Decision::Execute(tool),
    }
}
