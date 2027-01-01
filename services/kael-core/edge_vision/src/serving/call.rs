use std::cell::Cell;
use std::rc::Rc;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

use super::config::{self, Config, Limits};
use super::entry::environment;
use super::executor::{Desk, Tasks, Trouble};
use super::host::{Body, Request, Signal, fetch, push};
use super::model::{ModelRequest, ProviderError, complete_with_fallback};
use super::pilot::{self, Meter, Pilot};
use super::provider::Provider;
use super::search::{self, Mode};
use super::sse::Events;
use super::store::{Message, Personal, Rest, ServerRpc, Store};
use super::tools::{self, Actor, Decision};
use super::{anthropic, context, corpus, deepseek, gateway, lookup, media, workflow};
use crate::domain_contract::{CLARIFY, OUTLET_HAZARD_REPLY, OUTPUT_POLICY, REDIRECT, REVIEW_WITHHELD, SERVING_POLICY, VISION_POLICY, active_outlet_hazard, allows_reply};
use crate::media::DecodedDimensions;
use crate::tasks::{can_transition, check_model_transition};
use crate::util::{canonical_json, fingerprint, parse_user_instant_ms};

const STATUSES: [&str; 8] = ["pending", "running", "waiting_for_input", "waiting_for_approval", "paused", "completed", "failed", "cancelled"];

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn owned(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn list(value: &Value) -> Vec<String> {
    value.as_array().into_iter().flatten().map(text).collect()
}

fn rows(value: &Value) -> Vec<Value> {
    value.as_array().cloned().unwrap_or_default()
}

fn count(value: &Value) -> Option<u32> {
    value.as_u64().and_then(|count| u32::try_from(count).ok())
}

fn anthropic_config(value: &Value) -> anthropic::Config {
    anthropic::Config { api_key: text(&value["apiKey"]), model: text(&value["model"]), effort: value["effort"].as_str().unwrap_or("medium").to_owned(),
        timeout_ms: value["timeoutMs"].as_f64().unwrap_or(45_000.0), server_fallback: value["serverFallback"] == true, thinking_disabled: value["thinkingDisabled"] == true }
}

fn deepseek_config(value: &Value) -> deepseek::Config {
    deepseek::Config { api_key: text(&value["apiKey"]), model: text(&value["model"]), thinking: value["thinking"] == true, timeout_ms: value["timeoutMs"].as_f64().unwrap_or(45_000.0),
        verified_models: value["verifiedModels"].is_array().then(|| list(&value["verifiedModels"])) }
}

fn search_config(value: &Value) -> search::Config {
    search::Config { api_key: text(&value["apiKey"]), max_results: value["maxResults"].as_u64().unwrap_or(5) as usize, timeout_ms: value["timeoutMs"].as_f64().unwrap_or(8000.0) }
}

fn meter(value: &Value, quota: &Rc<Cell<bool>>) -> Rc<Meter> {
    Rc::new(Meter { rpc: server(value), actor: text(&value["actor"]), run: text(&value["run"]), pilot: owned(&value["pilot"]), quota_exhausted: quota.clone() })
}

fn server(value: &Value) -> ServerRpc {
    ServerRpc { url: text(&value["url"]), key: text(&value["key"]), lease: owned(&value["lease"]) }
}

fn rest(value: &Value) -> Rest {
    Rest { url: text(&value["url"]), key: text(&value["key"]), token: text(&value["token"]) }
}

fn provider(value: &Value, quota: &Rc<Cell<bool>>, notices: &Rc<dyn Fn(Value)>) -> Option<Provider> {
    let settings = &value["config"];
    Some(match value["kind"].as_str()? {
        "deepseek" => Provider::DeepSeek(deepseek_config(settings)),
        "anthropic" => Provider::Anthropic(anthropic_config(settings)),
        "campaign" => Provider::Campaign { config: deepseek_config(settings), review: value["review"] == true, meter: meter(&value["meter"], quota) },
        "rescue" => Provider::Rescue { config: anthropic_config(settings), meter: meter(&value["meter"], quota) },
        "pilot" => {
            let (ledger, notices) = (&value["meter"], notices.clone());
            Provider::Pilot(Rc::new(Pilot { id: text(&ledger["pilot"]), url: text(&ledger["url"]), service_key: text(&ledger["key"]), model: deepseek_config(settings),
                actor: text(&ledger["actor"]), run: text(&ledger["run"]), generation: owned(&ledger["generation"]),
                on_failure: Box::new(move |kind, status| notices(json!({"kind": kind, "httpStatus": status}))) }))
        }
        _ => return None,
    })
}

fn model_request(value: &Value) -> ModelRequest {
    let signal = value["timeoutMs"].as_f64().map_or(Signal::CLIENT, |ms| Signal::CLIENT.within(ms));
    ModelRequest { system: text(&value["system"]), transcript: rows(&value["transcript"]), tools: rows(&value["tools"]), max_output_tokens: value["maxOutputTokens"].as_u64().unwrap_or(4096), signal, steady: value["steady"] == true }
}

fn actor(value: &Value) -> Actor {
    Actor { id: text(&value["id"]), capabilities: ["customer", "worker"].into_iter().filter(|name| value["capabilities"].as_array().is_some_and(|known| known.iter().any(|known| known == name))).collect(),
        mode: if value["mode"] == "worker" { "worker" } else { "client" }, automatic: value["automatic"] == true }
}

fn configuration(value: &Value) -> Option<Config> {
    let part = |name: &str| Some(&value[name]).filter(|part| part.is_object());
    value.is_object().then(|| Config { supabase_url: text(&value["supabaseUrl"]), anon_key: text(&value["supabaseAnonKey"]), service_key: text(&value["supabaseServiceKey"]),
        anthropic: part("anthropic").map(anthropic_config), deepseek: part("deepseek").map(deepseek_config), perplexity: part("perplexity").map(search_config),
        route: ["anthropic", "deepseek"].into_iter().filter(|id| value["route"].as_array().is_some_and(|route| route.iter().any(|known| known == id))).collect(),
        effects: list(&value["enabledEffects"]), knowledge: value["knowledgeEnabled"] == true, estimate_preview: value["localEstimatePreview"] == true, limits: Limits::read(&value["limits"]),
        pilot_id: owned(&value["developerPilotId"]), canary_text_pilot: value["canaryTextPilot"] == true, vision_actor: owned(&value["canaryVisionActor"]) })
}

fn failure(error: &ProviderError) -> Value {
    gateway::provider_error(error)
}

async fn complete(input: &Value) -> Value {
    let quota = Rc::new(Cell::new(false));
    let notices: Rc<std::cell::RefCell<Vec<Value>>> = Rc::default();
    let kept = notices.clone();
    let note: Rc<dyn Fn(Value)> = Rc::new(move |notice| kept.borrow_mut().push(notice));
    let providers: Vec<Provider> = input["providers"].as_array().into_iter().flatten().filter_map(|value| provider(value, &quota, &note)).collect();
    let request = model_request(&input["request"]);
    let mut on_text = |delta: &str| push(json!({"op": "chunk", "text": delta}));
    let result = match providers.as_slice() {
        [only] if input["fallback"] != true => only.complete(&request, &mut on_text).await,
        many => complete_with_fallback(many, &request, &mut on_text, &mut |setback| {
            note(json!({"provider": setback.failure.provider, "kind": setback.failure.kind, "outputStarted": setback.failure.output_started, "requestedModel": setback.requested_model, "fallback": setback.fallback}));
        }, count(&input["retries"]).unwrap_or(0)).await,
    };
    let mut answer = match result { Ok(turn) => json!({"turn": turn.to_value()}), Err(error) => json!({"error": failure(&error)}) };
    answer["notices"] = Value::Array(notices.take());
    answer["quotaExhausted"] = json!(quota.get());
    answer
}

async fn events(input: &Value) -> Value {
    let sent = Request { url: text(&input["url"]), method: "GET", strict: true, headers: Vec::new(), body: Body::None };
    let Ok(response) = fetch(sent, Signal::CLIENT).await else { return json!({"error": "network"}) };
    let mut stream = Events::new(response, Signal::CLIENT);
    let mut found = Vec::new();
    loop {
        match stream.next().await {
            Ok(Some(event)) => found.push(event),
            Ok(None) => return json!({"events": found}),
            Err(_) => return json!({"events": found, "error": "stream"}),
        }
    }
}

async fn searched(input: &Value) -> Value {
    let mode = match input["mode"].as_str() { Some("market") => Mode::Market, Some("technical") => Mode::Technical, Some("official") => Mode::Official, _ => Mode::General };
    search::search(&search_config(&input["config"]), &list(&input["queries"]), Signal::CLIENT, mode, &list(&input["domains"])).await
}

async fn planned(input: &Value) -> Value {
    let Some(config) = configuration(&input["config"]) else { return json!({"trouble": "configuration"}) };
    let actor = actor(&input["actor"]);
    let store = Store { rest: rest(&input["rest"]), server: ServerRpc { url: config.supabase_url.clone(), key: config.service_key.clone(), lease: None }, actor: actor.id.clone() };
    let desk = Desk { actor, config, store, run: text(&input["run"]), conversation: text(&input["conversation"]), tasks: Tasks::new(&rows(&input["tasks"])), signal: Signal::CLIENT,
        references: false, guided: false, screened: false, bookings: Default::default(), out: Rc::new(|_| {}) };
    match workflow::plan(&desk, input["tool"].as_str().unwrap_or_default(), &input["task"], &input["args"]).await {
        Ok(Ok(plan)) => json!({"summary": plan.summary, "details": plan.details, "args": plan.args}),
        Ok(Err(reason)) => json!({"refused": reason}),
        Err(Trouble::Backend(status)) => json!({"trouble": status}),
        Err(Trouble::Stopped(fault)) => json!({"trouble": fault.describe()}),
    }
}

async fn performed(input: &Value) -> Value {
    match workflow::perform(input["approval"].as_str().unwrap_or_default(), &input["granted"], &rest(&input["rest"]), Signal::CLIENT).await {
        workflow::Effect::Succeeded(resource) => json!({"status": "succeeded", "resource": resource}),
        workflow::Effect::Failed(reason) => json!({"status": "failed", "reason": reason}),
        workflow::Effect::Uncertain(reason) => json!({"status": "uncertain", "reason": reason}),
        workflow::Effect::NotApplied(reason) => json!({"status": "not_applied", "reason": reason}),
    }
}

fn judged(input: &Value) -> Option<Value> {
    let (actor, config) = (actor(&input["actor"]), configuration(&input["config"])?);
    let offered: Vec<_> = if input["offered"].is_array() { list(&input["offered"]).iter().filter_map(|id| tools::find(id).cloned()).collect() } else { tools::select(&actor, &config) };
    let decision = tools::evaluate(input["name"].as_str()?, &input["input"], &offered, &actor, &config, count(&input["used"]).unwrap_or(0));
    let kind = match &decision { Decision::Execute(_) => "execute", Decision::Approval(_) => "approval", Decision::Deny(reason, _) => return Some(json!({"kind": "deny", "reason": reason})) };
    Some(json!({"kind": kind, "tool": decision.tool().map(|tool| tool.id)}))
}

fn personal(value: &Value) -> Option<Personal> {
    value.is_object().then(|| Personal { summary: value["summary"].clone(), preferences: rows(&value["preferences"]), memory_change: None })
}

fn prompt(input: &Value) -> Option<Value> {
    let (actor, config) = (actor(&input["actor"]), configuration(&input["config"])?);
    let (offered, personal) = (tools::select(&actor, &config), personal(&input["personal"]));
    Some(json!(context::Prompt { actor: &actor, offered: &offered, tasks: &rows(&input["tasks"]), conversation: input["conversation"].as_str().unwrap_or_default(),
        today: input["today"].as_str().unwrap_or_default(), personal: personal.as_ref(), message: input["message"].as_str().unwrap_or_default(), sovereign: input["sovereign"] == true,
        image: input["image"] == true, photo_step: input["photoStep"] == true }.system()))
}

fn transcript(input: &Value) -> Value {
    let history: Vec<Message> = input["history"].as_array().into_iter().flatten().map(Message::read).collect();
    json!(context::transcript(&history, input["maxChars"].as_u64().unwrap_or(24_000) as usize, personal(&input["personal"]).as_ref(), input["sovereign"] == true))
}

fn checked(result: Result<(), String>) -> Value {
    result.map_or_else(|reason| json!({"error": reason}), |()| json!({"valid": true}))
}

fn knowledge(name: &str, input: &Value) -> Option<Value> {
    let sources = || if input["sources"].is_array() { rows(&input["sources"]) } else { corpus::sources().to_vec() };
    let found = |result: Result<Vec<Value>, String>| result.map_or_else(|reason| json!({"error": reason}), Value::Array);
    Some(match name {
        "cases" => json!(corpus::cases()),
        "sources" => json!(corpus::sources()),
        "history" => json!(corpus::history()),
        "snapshot" => found(corpus::snapshot(&sources())),
        "seed" => found(corpus::seed()),
        "registry" => corpus::registry().unwrap_or_else(|reason| json!({"error": reason})),
        "normalize" => json!(corpus::normalize(input["text"].as_str()?)),
        "terms" => json!(corpus::terms(input["text"].as_str()?)),
        "validate_cases" => checked(corpus::validate_cases(input["cases"].as_array()?)),
        "validate_sources" => checked(corpus::validate_sources(input["sources"].as_array()?)),
        "tool_result" => lookup::tool_result(&lookup::from_value(&input["result"])),
        "evidence" => lookup::priced(Some(&input["item"]), input["enabled"] == true).unwrap_or_default(),
        "preview" => lookup::preview(Some(&input["item"]).filter(|item| item.is_object()), input["confirmed"] == true, input["enabled"] == true, input.get("scope")),
        "observe" => lookup::observe(),
        _ => return None,
    })
}

fn bytes(value: &Value) -> Option<Vec<u8>> {
    STANDARD.decode(value.as_str()?).ok()
}

fn image(input: &Value) -> Option<Value> {
    let (image, DecodedDimensions(width, height)) = media::normalized(&bytes(&input["image"])?, input["mime"].as_str()?)?;
    Some(json!({"image": STANDARD.encode(&image.bytes), "width": image.width, "height": image.height, "decoded": [width, height]}))
}

pub async fn run(name: &str, input: &Value) -> Option<Value> {
    if let Some(name) = name.strip_prefix("knowledge.").filter(|name| *name != "retrieve") { return knowledge(name, input); }
    Some(match name {
        "canonical_json" => json!(canonical_json(&input["value"])),
        "fingerprint" => json!(fingerprint(&input["value"])),
        "agent" => crate::agent::evaluate(input).unwrap_or_default(),
        "domain.texts" => json!({"vision": VISION_POLICY, "audit": OUTPUT_POLICY, "redirect": REDIRECT, "hazard": OUTLET_HAZARD_REPLY, "admission": crate::reading::POLICY,
            "serving": SERVING_POLICY, "clarify": CLARIFY, "withheld": REVIEW_WITHHELD}),
        "domain.allows_reply" => json!(allows_reply(input["verdict"].as_str()?)),
        "domain.outlet_hazard" => json!(active_outlet_hazard(input["text"].as_str()?)),
        "image.normalize" => image(input).unwrap_or_default(),
        "image.request" => json!(media::image_body(&bytes(&input["image"])?, input["body"].as_str()?, count(&input["message"])? as usize, input["now"].as_i64()?, input["checkedAt"].as_u64()?)),
        "image.photos" => json!(media::photos_body(&input["photos"].as_array()?.iter().map(bytes).collect::<Option<Vec<_>>>()?, &input["draft"], input["now"].as_i64()?, input["checkedAt"].as_u64()?)),
        "contract" => json!({
            "anthropic": {"endpoint": anthropic::ENDPOINT, "version": anthropic::VERSION}, "deepseek": {"endpoint": deepseek::ENDPOINT, "servedModels": deepseek::PILOT_SERVED_MODELS},
            "perplexity": {"search": search::ENDPOINT, "embeddings": search::EMBEDDING_ENDPOINT, "embeddingModels": search::EMBEDDING_MODELS}, "effects": config::EFFECTS,
            "limits": config::LIMITS.to_value(), "sovereignModelCalls": config::SOVEREIGN_MODEL_CALLS, "serverOperations": super::store::SERVER_OPERATIONS, "quotaReply": gateway::QUOTA_REPLY,
            "transitions": STATUSES.iter().map(|from| ((*from).to_owned(), json!(STATUSES.iter().filter(|to| *to != from && can_transition(from, to)).collect::<Vec<_>>()))).collect::<serde_json::Map<_, _>>(),
        }),
        "config.read" => config::read(&environment(&input["env"])).map(|config| config.to_value()).unwrap_or_default(),
        "config.report" => config::report(&environment(&input["env"])),
        "config.edge" => json!(config::edge_environment(&environment(&input["env"]))),
        "tools.registry" => json!(tools::serving().iter().map(tools::contract).collect::<Vec<_>>()),
        "tools.valid" => json!(tools::valid(tools::find(input["name"].as_str()?)?, &input["input"])),
        "tools.select" => json!(tools::select(&actor(&input["actor"]), &configuration(&input["config"])?).iter().map(|tool| tool.id).collect::<Vec<_>>()),
        "tools.confirmable" => json!(tools::confirmable(&actor(&input["actor"]), &configuration(&input["config"])?)),
        "tools.evaluate" => judged(input)?,
        "tasks.check" => check_model_transition(&input["task"], input["to"].as_str()?).map_or_else(|reason| json!(reason), |()| Value::Null),
        "turn.parse" => gateway::parse_turn(input["raw"].as_str()?, input["maxChars"].as_u64()? as usize).map(|turn| turn.to_value()).unwrap_or_default(),
        "context.system" => prompt(input)?,
        "context.transcript" => transcript(input),
        "request.anthropic" => anthropic::request_body(&anthropic_config(&input["config"]), &model_request(&input["request"])),
        "request.deepseek" => deepseek::request_body(&deepseek_config(&input["config"]), &model_request(&input["request"])),
        "pilot.route" => { let (thinking, reason) = pilot::route(input["text"].as_str()?); json!({"thinking": thinking, "reason": reason}) }
        "workflow.verified_pricing" => json!(workflow::verified_pricing(&input["basis"], &input["verified"])),
        "workflow.instant" => json!(parse_user_instant_ms(input["text"].as_str()?)),
        "workflow.plan" => planned(input).await,
        "workflow.perform" => performed(input).await,
        "model.complete" => complete(input).await,
        "model.probe" => { let quota = Rc::default(); let quiet: Rc<dyn Fn(Value)> = Rc::new(|_| {}); gateway::probe(&provider(&input["provider"], &quota, &quiet)?, Signal::CLIENT).await }
        "sse.read" => events(input).await,
        "search" => searched(input).await,
        "embed.query" => json!(search::embed_query(input["apiKey"].as_str()?, input["model"].as_str()?, input["query"].as_str()?, Signal::CLIENT, input["timeoutMs"].as_f64().unwrap_or(search::QUERY_EMBEDDING_TIMEOUT_MS)).await),
        "embed.documents" => json!(search::embed_documents(input["apiKey"].as_str()?, input["model"].as_str()?, &input["documents"]).await),
        "knowledge.retrieve" => match lookup::retrieve(&rest(&input["rest"]), input["query"].as_str()?, input["source"].as_str(), Signal::CLIENT).await { Ok(found) => found.to_value(), Err(fault) => json!({"error": fault.describe()}) },
        "store.call" => match server(&input["server"]).read(input["operation"].as_str()?, input["body"].clone(), Signal::CLIENT).await { Ok(value) => json!({"value": value}), Err(fault) => json!({"error": fault.describe()}) },
        _ => return None,
    })
}
