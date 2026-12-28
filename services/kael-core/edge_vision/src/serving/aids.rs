use std::cell::Cell;

use serde_json::{Value, json};

use super::host::{Signal, elapsed, log, mono};
use super::provider::Provider;
use super::search::{self, Mode, QUERY_EMBEDDING_TIMEOUT_MS, embed_query, search};
use super::store::ServerRpc;
use crate::agent::evaluate;

pub const TECHNICAL_WAIT_MS: f64 = 10_000.0;

#[derive(Clone)]
pub struct Ledger {
    pub rpc: ServerRpc,
    pub actor: String,
    pub run: String,
    pub pilot: Option<String>,
}

impl Ledger {
    pub async fn read(&self, operation: &str, mut fields: Value, signal: Signal) -> Option<Value> {
        fields["p_actor"] = json!(self.actor);
        fields["p_run_id"] = json!(self.run);
        let response = self.rpc.call(operation, fields, signal).await.ok()?;
        if !response.ok() { return None; }
        response.json(signal).await.ok()
    }
}

pub struct Research {
    pub ledger: Ledger,
    pub config: search::Config,
    pub searches: Cell<u32>,
}

impl Research {
    async fn charge(&self, action: &str, mut fields: Value) -> bool {
        fields["p_action"] = json!(action);
        if let Some(pilot) = &self.ledger.pilot { fields["p_pilot"] = json!(pilot); }
        let operation = if self.ledger.pilot.is_some() { "kael_pilot_search" } else { "kael_account_search" };
        self.ledger.read(operation, fields, Signal::after(5000.0)).await.is_some_and(|charged| charged == true)
    }

    pub async fn previous(&self, case: &str, units: &Value, signal: Signal) -> Option<Vec<Value>> {
        let rows = self.ledger.read("kael_prior_market_research", json!({"p_case": case, "p_units": units}), signal.within(5000.0)).await?;
        if let Value::Array(rows) = rows { Some(rows) } else { None }
    }

    pub async fn search(&self, queries: &[String], signal: Signal) -> Option<Value> {
        let action = if self.searches.get() == 0 { "reserve" } else { "follow" };
        if signal.aborted() || !self.charge(action, json!({})).await {
            log(json!({"event": "kael_research_search", "run_id": self.ledger.run, "action": action, "outcome": "refused", "attempt": self.searches.get() + 1}));
            return None;
        }
        self.searches.set(self.searches.get() + 1);
        let result = search(&self.config, queries, signal, Mode::Market, &[]).await;
        let id = result["requestId"].as_str();
        let outcome = if result["status"] != "ok" { result["reason"].as_str().unwrap_or("network") } else if id.is_some() { "ok" } else { "invalid_response" };
        log(json!({"event": "kael_research_search", "run_id": self.ledger.run, "action": action, "outcome": outcome, "attempt": self.searches.get()}));
        let settled = self.charge("complete", json!({"p_outcome": outcome, "p_provider_request_id": id})).await;
        id.filter(|_| settled && outcome == "ok").map(|id| json!({"search_id": id, "results": result["results"]}))
    }

    pub async fn record(&self, evidence: &Value) -> bool {
        self.charge("record", json!({"p_evidence": evidence})).await
    }
}

pub struct Technical {
    pub ledger: Ledger,
    pub config: search::Config,
}

impl Technical {
    async fn charge(&self, official: bool, action: &str, mut fields: Value) -> bool {
        fields["p_action"] = json!(action);
        fields["p_round"] = json!(if official { 2 } else { 1 });
        fields["p_pilot"] = json!(self.ledger.pilot);
        self.ledger.read("kael_technical_search", fields, Signal::after(3000.0)).await.is_some_and(|charged| charged == true)
    }

    pub async fn search(&self, queries: &[String], domains: &[String], official: bool, signal: Signal) -> Option<Vec<Value>> {
        if signal.aborted() || !self.charge(official, "reserve", json!({})).await { return None; }
        let result = search(&self.config, queries, signal, if official { Mode::Official } else { Mode::Technical }, domains).await;
        let rows = result["results"].as_array().filter(|_| result["status"] == "ok");
        let outcome = if rows.is_some() { "ok" } else { result["reason"].as_str().unwrap_or("network") };
        log(json!({"event": "kael_technical_search", "run_id": self.ledger.run, "round": if official { 2 } else { 1 }, "queries": queries.len(), "outcome": outcome, "results": rows.map_or(0, Vec::len)}));
        self.charge(official, "complete", json!({"p_outcome": outcome, "p_provider_request_id": rows.and(result["requestId"].as_str())})).await;
        rows.cloned()
    }
}

pub struct Memory {
    pub ledger: Ledger,
    pub config: Option<search::Config>,
}

impl Memory {
    pub async fn recall(&self, text: &str, signal: Signal) -> Option<Value> {
        let query = evaluate(&json!({"operation": "memory_query", "text": text}))?.as_str().filter(|query| !query.is_empty())?.to_owned();
        let started = mono();
        let release = self.ledger.read("kael_memory_open", json!({}), signal.within(2000.0)).await.filter(Value::is_object)?;
        let model = release["model"].as_str().unwrap_or_default();
        let vector = match &self.config {
            Some(config) if release["embed"] == true => embed_query(&config.api_key, model, &query, signal, QUERY_EMBEDDING_TIMEOUT_MS).await,
            _ => None,
        };
        let embedded = elapsed(started);
        let result = self.ledger.read("kael_memory_search", json!({"p_release": release["release"], "p_model": model, "p_query": query,
            "p_embedding": vector.as_ref().map(|vector| json!(vector).to_string())}), signal.within(2000.0)).await.filter(|result| !result.is_null());
        let recalled = result.and_then(|result| evaluate(&json!({"operation": "memory_recall", "result": result}))).filter(Value::is_object);
        let count = |value: &Value| value.as_array().map_or(0, Vec::len);
        let found = recalled.as_ref().unwrap_or(&Value::Null);
        log(json!({"event": "kael_memory_recall", "run_id": self.ledger.run, "release": release["release"], "embedded": u8::from(vector.is_some()), "embed_ms": embedded,
            "total_ms": elapsed(started), "sources": count(&found["response"]["items"]), "examples": count(&found["examples"]), "enough": u8::from(found["enough"] == true)}));
        recalled
    }
}

pub struct Sovereign {
    pub review: Provider,
    pub rescue: Option<Provider>,
    pub research: Option<Research>,
    pub technical: Option<Technical>,
    pub memory: Option<Memory>,
    pub commercial: Option<Ledger>,
}
