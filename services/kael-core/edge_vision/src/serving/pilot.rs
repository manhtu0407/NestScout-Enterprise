use std::cell::Cell;
use std::rc::Rc;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use super::host::{Body, Request, Signal, fetch, uuid};
use super::model::{ModelRequest, ModelTurn, ProviderError};
use super::store::{ServerRpc, service_headers};
use super::{anthropic, deepseek};

pub const INPUT_BOUND: usize = 60_000;
const METER_TIMEOUT_MS: f64 = 5000.0;

pub struct Meter {
    pub rpc: ServerRpc,
    pub actor: String,
    pub run: String,
    pub pilot: Option<String>,
    pub quota_exhausted: Rc<Cell<bool>>,
}

impl Meter {
    fn base(&self, attempt: &str) -> (&'static str, Value) {
        let mut body = json!({"p_actor": self.actor});
        if let Some(pilot) = &self.pilot { body["p_pilot"] = json!(pilot); }
        body["p_run_id"] = json!(self.run);
        body["p_attempt"] = json!(attempt);
        (if self.pilot.is_some() { "kael_native_model_attempt" } else { "kael_account_model_attempt" }, body)
    }

    async fn reserve(&self, provider: &'static str, model: &str, purpose: &str, request: &ModelRequest, input_bound: usize) -> Result<Option<String>, ProviderError> {
        let mut last = false;
        loop {
            let attempt = uuid();
            let (operation, mut body) = self.base(&attempt);
            body["p_action"] = json!("reserve");
            body["p_model"] = json!(model);
            body["p_purpose"] = json!(purpose);
            if self.pilot.is_none() { body["p_input_bound"] = json!(input_bound); }
            body["p_max_output"] = json!(request.max_output_tokens);
            let signal = Signal::after(METER_TIMEOUT_MS);
            let status = match self.rpc.call(operation, body, signal).await {
                Ok(response) if response.ok() => response.json(signal).await.ok(),
                Ok(response) if response.status < 500 => return Ok(None),
                _ => None,
            };
            if let Some(status) = status {
                if status == "quota_exhausted" { self.quota_exhausted.set(true); }
                return Ok((status == true || status == "reserved").then_some(attempt));
            }
            if std::mem::replace(&mut last, true) || request.signal.aborted() {
                return Err(ProviderError::new(provider, "network", "The reservation service could not be reached.", false));
            }
        }
    }

    async fn settle(&self, attempt: &str, turn: &ModelTurn) -> Result<(), ProviderError> {
        let (operation, mut body) = self.base(attempt);
        body["p_action"] = json!("settle");
        body["p_served_model"] = json!(turn.model);
        body["p_input"] = json!(turn.usage.input);
        body["p_output"] = json!(turn.usage.output);
        if self.rpc.call(operation, body.clone(), Signal::after(METER_TIMEOUT_MS)).await.is_ok_and(|response| response.status < 500) { return Ok(()); }
        self.rpc.call(operation, body, Signal::after(METER_TIMEOUT_MS)).await.map(|_| ())
            .map_err(|_| ProviderError::new(turn.provider, "network", "The settlement service could not be reached.", !turn.text.is_empty()))
    }
}

pub async fn campaign(config: &deepseek::Config, review: bool, meter: &Meter, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
    if request.signal.aborted() { return Err(ProviderError::new("deepseek", "cancelled", "The turn was cancelled.", false)); }
    let options = deepseek::Config { thinking: !review && config.thinking, ..config.verified() };
    let input_bound = deepseek::request_body(&options, request).to_string().len();
    if request.max_output_tokens > 4096 || input_bound > INPUT_BOUND {
        return Err(ProviderError::new("deepseek", "budget", "The campaign request exceeded its input or output limit.", false));
    }
    let Some(attempt) = meter.reserve("deepseek", &options.model, if review { "review" } else { "generation" }, request, input_bound).await? else {
        return Err(ProviderError::new("deepseek", "budget", "The campaign reservation was refused.", false));
    };
    let turn = deepseek::complete(&options, request, on_text).await?;
    meter.settle(&attempt, &turn).await?;
    Ok(turn)
}

pub async fn rescue(config: &anthropic::Config, meter: &Meter, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
    if request.signal.aborted() { return Err(ProviderError::new("anthropic", "cancelled", "The turn was cancelled.", false)); }
    let options = anthropic::Config { thinking_disabled: true, ..config.haiku() };
    let input_bound = anthropic::request_body(&options, request).to_string().len();
    let refused = || ProviderError::new("anthropic", "budget", "The rescue reservation was refused.", false);
    if request.max_output_tokens > 4096 || input_bound > INPUT_BOUND { return Err(refused()); }
    let attempt = meter.reserve("anthropic", &options.model, "fallback", request, input_bound).await?.ok_or_else(refused)?;
    let turn = anthropic::complete(&options, request, on_text).await?;
    meter.settle(&attempt, &turn).await?;
    Ok(turn)
}

pub fn route(text: &str) -> (bool, &'static str) {
    static PRECISE: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)suy nghĩ kỹ|phân tích kỹ|so sánh.*(?:rủi ro|phương án)|think carefully|reason carefully").expect("valid route pattern"));
    let thinking = PRECISE.is_match(text);
    (thinking, if thinking { "explicit_precision_request" } else { "default_low_cost_flash" })
}

pub struct Pilot {
    pub id: String,
    pub url: String,
    pub service_key: String,
    pub model: deepseek::Config,
    pub actor: String,
    pub run: String,
    pub generation: Option<String>,
    pub on_failure: Box<dyn Fn(&str, Option<u16>)>,
}

pub fn provider(config: &super::config::Config, id: String, actor: &str, run: &str, text: &str, generation: Option<String>, on_failure: Box<dyn Fn(&str, Option<u16>)>) -> super::provider::Provider {
    let model = config.deepseek.as_ref().map(|settings| deepseek::Config { thinking: route(text).0, ..settings.verified() }).unwrap_or_default();
    super::provider::Provider::Pilot(Rc::new(Pilot { id, url: config.supabase_url.clone(), service_key: config.service_key.clone(), model, actor: actor.to_owned(), run: run.to_owned(), generation, on_failure }))
}

fn unverified(started: bool) -> ProviderError {
    ProviderError::new("deepseek", "budget", "The durable budget could not be verified.", started)
}

impl Pilot {
    async fn charge(&self, call: &str, action: &str, model: &str, usage: (u64, u64, u64)) -> Result<bool, ProviderError> {
        let mut headers = service_headers(&self.service_key);
        if let Some(generation) = &self.generation { headers.push(("x-kael-pilot-generation", generation.clone())); }
        let body = json!({"p_pilot": self.id, "p_actor": self.actor, "p_run": self.run, "p_call": call, "p_action": action,
            "p_thinking": self.model.thinking, "p_model": model, "p_input": usage.0, "p_cached": usage.1, "p_output": usage.2});
        let signal = Signal::after(METER_TIMEOUT_MS);
        let response = fetch(Request { url: format!("{}/rest/v1/rpc/kael_pilot_charge", self.url), method: "POST", strict: true, headers, body: Body::Text(body.to_string()) }, signal)
            .await.map_err(|_| unverified(false))?;
        if !response.ok() { return Err(unverified(false)); }
        response.json(signal).await.ok().and_then(|result| result["ok"].as_bool()).ok_or_else(|| unverified(false))
    }

    pub async fn complete(&self, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
        let budget = |message: &str, started: bool| ProviderError::new("deepseek", "budget", message, started);
        if request.signal.aborted() { return Err(ProviderError::new("deepseek", "cancelled", "The run was cancelled.", false)); }
        if request.max_output_tokens > 4096 || deepseek::request_body(&self.model, request).to_string().len() > INPUT_BOUND {
            return Err(budget("The pilot request exceeded its input or output limit.", false));
        }
        let call = uuid();
        let reserved = self.charge(&call, "reserve", &self.model.model, (0, 0, 0)).await
            .and_then(|ok| if ok { Ok(()) } else { Err(budget("The pilot budget or authorization did not permit this call.", false)) });
        if let Err(error) = reserved {
            (self.on_failure)("budget", None);
            return Err(error);
        }
        let mut started = false;
        let outcome = async {
            let turn = deepseek::complete(&self.model, request, &mut |delta| {
                started = true;
                on_text(delta);
            }).await.inspect_err(|error| (self.on_failure)(error.kind, error.http_status))?;
            if self.charge(&call, "settle", &turn.model, (turn.usage.input, turn.usage.cached, turn.usage.output)).await? { Ok(turn) } else {
                Err(budget("The provider usage could not be reconciled.", !turn.text.is_empty()))
            }
        }.await;
        let Err(error) = outcome else { return outcome };
        if self.charge(&call, "uncertain", &self.model.model, (0, 0, 0)).await.is_err() {
            return Err(budget("The reservation remains held; further paid calls are blocked.", started));
        }
        Err(error)
    }
}
