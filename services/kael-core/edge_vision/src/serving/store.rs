use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use super::host::{Body, Halt, Request, Response, Signal, fetch, join};
use super::model::ProviderError;
use super::text::{encode, units};

#[derive(Clone, Debug)]
pub enum Fault {
    Store { operation: String, status: u16 },
    Halt(Halt),
    Provider(ProviderError),
    Broken(&'static str),
}

impl From<Halt> for Fault {
    fn from(halt: Halt) -> Self { Self::Halt(halt) }
}

impl From<ProviderError> for Fault {
    fn from(error: ProviderError) -> Self { Self::Provider(error) }
}

impl Fault {
    pub fn describe(&self) -> String {
        match self {
            Self::Store { operation, status } => format!("{operation}:{status}"),
            Self::Halt(halt) => halt.name().to_owned(),
            Self::Provider(error) => error.kind.to_owned(),
            Self::Broken(reason) => (*reason).to_owned(),
        }
    }

    pub fn passing(&self) -> bool {
        matches!(self, Self::Halt(_) | Self::Store { status: 500.., .. })
    }
}

async fn parsed(operation: &str, response: Response, signal: Signal) -> Result<Value, Fault> {
    if !response.ok() { return Err(Fault::Store { operation: operation.to_owned(), status: response.status }); }
    Ok(response.json(signal).await?)
}

#[derive(Clone)]
pub struct Rest {
    pub url: String,
    pub key: String,
    pub token: String,
}

impl Rest {
    async fn send(&self, path: &str, body: Option<Value>, signal: Signal) -> Result<Response, Halt> {
        fetch(Request {
            url: format!("{}/rest/v1/{path}", self.url), method: if body.is_some() { "POST" } else { "GET" }, strict: false,
            headers: vec![("apikey", self.key.clone()), ("authorization", format!("Bearer {}", self.token)), ("content-type", "application/json".to_owned())],
            body: body.map_or(Body::None, |body| Body::Text(body.to_string())),
        }, signal).await
    }

    pub async fn get(&self, path: &str, signal: Signal) -> Result<Response, Halt> {
        self.send(path, None, signal).await
    }

    pub async fn post(&self, path: &str, body: Value, signal: Signal) -> Result<Response, Halt> {
        self.send(path, Some(body), signal).await
    }

    pub async fn rpc(&self, name: &str, body: Value, signal: Signal) -> Result<Value, Fault> {
        parsed(name, self.post(&format!("rpc/{name}"), body, signal).await?, signal).await
    }
}

pub const SERVER_OPERATIONS: [&str; 15] = ["kael_start_run", "kael_finish_run", "kael_save_task", "kael_record_tool",
    "kael_request_approval", "kael_consume_approval", "kael_complete_approval", "kael_reject_approval", "kael_conclude_effect",
    "kael_media_reserve", "kael_photo_reserve", "kael_media_uploaded", "kael_edge_start_media_run", "kael_media_for_run", "kael_vision_authorize"];
const LEASED_OPERATIONS: [&str; 16] = ["kael_edge_start_leased_run", "kael_native_model_attempt", "kael_pilot_search", "kael_prior_market_research", "kael_durable_release",
    "kael_issue_evidence_quote", "kael_pricing_recovery", "kael_edge_start_account_run", "kael_account_model_attempt", "kael_account_search",
    "kael_edge_start_photos_run", "kael_vision_authorize_photos", "kael_vision_close_photos", "kael_memory_open", "kael_memory_search", "kael_technical_search"];

#[derive(Clone)]
pub struct ServerRpc {
    pub url: String,
    pub key: String,
    pub lease: Option<String>,
}

pub fn service_headers(key: &str) -> Vec<(&'static str, String)> {
    let mut headers = vec![("apikey", key.to_owned())];
    if !key.starts_with("sb_secret_") { headers.push(("authorization", format!("Bearer {key}"))); }
    headers.push(("content-type", "application/json".to_owned()));
    headers
}

impl ServerRpc {
    pub async fn call(&self, operation: &str, body: Value, signal: Signal) -> Result<Response, Fault> {
        let allowed = ["kael_runtime_ready", "kael_claim_provider_probe"].contains(&operation) || SERVER_OPERATIONS.contains(&operation)
            || (self.lease.is_some() && LEASED_OPERATIONS.contains(&operation));
        if !allowed { return Err(Fault::Store { operation: operation.to_owned(), status: 403 }); }
        let mut headers = service_headers(&self.key);
        if let Some(lease) = &self.lease { headers.push(("x-kael-lease", lease.clone())); }
        Ok(fetch(Request { url: format!("{}/rest/v1/rpc/{operation}", self.url), method: "POST", strict: true, headers, body: Body::Text(body.to_string()) }, signal).await?)
    }

    pub async fn read(&self, operation: &str, body: Value, signal: Signal) -> Result<Value, Fault> {
        parsed(operation, self.call(operation, body, signal).await?, signal).await
    }
}

#[derive(Clone, Debug)]
pub struct Message {
    pub seq: Option<i64>,
    pub role: String,
    pub content: String,
    pub status: String,
}

impl Message {
    pub fn read(row: &Value) -> Self {
        let text = |name: &str| row[name].as_str().unwrap_or_default().to_owned();
        Self { seq: row["seq"].as_i64(), role: text("role"), content: text("content"), status: text("status") }
    }

    pub fn from_user(&self) -> bool {
        self.role == "user"
    }
}

#[derive(Clone, Debug, Default)]
pub struct Personal {
    pub summary: Value,
    pub preferences: Vec<Value>,
    pub memory_change: Option<&'static str>,
}

pub struct Conversation {
    pub history: Vec<Message>,
    pub tasks: Vec<Value>,
}

struct Correction {
    preference: &'static str,
    value: &'static str,
    previous: Option<&'static str>,
}

fn memory_correction(text: &str) -> Option<Correction> {
    let lowered = text.trim().to_lowercase();
    let cleaned = lowered.strip_suffix(['.', '!']).unwrap_or(&lowered);
    let lookup = |phrase: &str| Some(match phrase {
        "tiếng việt" => ("language", "vi"),
        "tiếng anh" => ("language", "en"),
        "ngắn gọn" => ("detail", "brief"),
        "chi tiết" => ("detail", "detailed"),
        "đoạn văn" => ("format", "paragraphs"),
        "từng bước" => ("format", "steps"),
        _ => return None,
    });
    if let Some(phrase) = cleaned.strip_prefix("ghi nhớ: ").filter(|phrase| !phrase.is_empty()) {
        return lookup(phrase).map(|(preference, value)| Correction { preference, value, previous: None });
    }
    let (wrong, right) = cleaned.strip_prefix("không phải ")?.rsplit_once(", là ")?;
    let ((before, previous), (preference, value)) = (lookup(wrong)?, lookup(right)?);
    (before == preference).then_some(Correction { preference, value, previous: Some(previous) })
}

fn relevant_preference(preference: &str, query: &str) -> bool {
    static STRUCTURED: LazyLock<Regex> = LazyLock::new(|| Regex::new(
        r"(?i)(?-u:\b)(plan|compare|how|steps|instructions|recipe)(?-u:\b)|cách|hướng dẫn|so sánh|kế hoạch|các bước").expect("valid preference pattern"));
    preference != "format" || STRUCTURED.is_match(query)
}

pub fn select_history(history: &[Message], max_chars: usize) -> Vec<Message> {
    let mut start = history.len();
    let mut used = 0;
    for (index, message) in history.iter().enumerate().rev() {
        used += units(&message.content) + 96;
        if used > max_chars && start < history.len() { break; }
        start = index;
    }
    history[start..].iter().skip_while(|message| !message.from_user()).cloned().collect()
}

#[derive(Clone)]
pub struct Store {
    pub rest: Rest,
    pub server: ServerRpc,
    pub actor: String,
}

pub struct TaskSave<'a> {
    pub task: Option<&'a Value>,
    pub conversation: &'a str,
    pub run: &'a str,
    pub title: Value,
    pub kind: Value,
    pub status: Value,
    pub summary: Value,
    pub artifact: Value,
    pub event: String,
}

impl Store {
    async fn internal(&self, operation: &str, mut body: Value, signal: Signal) -> Result<Value, Fault> {
        body["p_actor"] = json!(self.actor);
        self.server.read(operation, body, signal).await
    }

    pub async fn capabilities(&self, signal: Signal) -> Result<Vec<&'static str>, Fault> {
        let result = self.rest.rpc("kael_actor_capabilities", json!({}), signal).await?;
        Ok(["customer", "worker"].into_iter().filter(|name| result[*name] == true).collect())
    }

    pub async fn autonomy(&self, mode: &str, signal: Signal) -> Result<&'static str, Fault> {
        let role = if mode == "worker" { "worker" } else { "customer" };
        let response = self.rest.get(&format!("kael_autonomy?select=mode&role=eq.{role}"), signal).await?;
        let rows = parsed("kael_autonomy", response, signal).await?;
        Ok(if rows[0]["mode"] == "auto" { "auto" } else { "ask" })
    }

    pub async fn start_run(&self, request: &str, conversation: &Value, mode: &str, text: &str, media: Option<&str>, signal: Signal) -> Result<Value, Fault> {
        let mut body = json!({"p_request_id": request, "p_conversation_id": conversation, "p_mode": mode, "p_user_text": text});
        if let Some(media) = media { body["p_media_id"] = json!(media); }
        self.internal(if media.is_some() { "kael_edge_start_media_run" } else { "kael_start_run" }, body, signal).await
    }

    pub async fn finish_run(&self, body: Value) -> Result<(), Fault> {
        if self.internal("kael_finish_run", body, Signal::DETACHED).await? == true { Ok(()) } else {
            Err(Fault::Store { operation: "kael_finish_run".to_owned(), status: 409 })
        }
    }

    pub async fn load_context(&self, conversation: &str, mode: &str, limit: usize, signal: Signal) -> Result<Conversation, Fault> {
        let path = format!("kael_messages?select=seq,role,content,status&conversation_id=eq.{}&order=seq.desc&limit={limit}", encode(conversation));
        let rows = parsed("kael_messages", self.rest.get(&path, signal).await?, signal).await?;
        let tasks = self.rest.rpc("kael_context_tasks", json!({"p_conversation_id": conversation, "p_mode": mode}), signal).await?;
        let rows = rows.as_array().ok_or(Fault::Broken("history_malformed"))?;
        let mut tasks = tasks.as_array().cloned().ok_or(Fault::Broken("tasks_malformed"))?;
        self.mark_cards(&mut tasks, conversation, mode, signal).await;
        Ok(Conversation { history: rows.iter().rev().map(Message::read).collect(), tasks })
    }

    async fn mark_cards(&self, tasks: &mut [Value], conversation: &str, mode: &str, signal: Signal) {
        let waiting = |task: &&mut Value| task["status"] == "waiting_for_approval";
        if !tasks.iter_mut().any(|task| waiting(&task)) { return; }
        let Ok(shown) = self.rest.rpc("kael_open_conversation", json!({"p_conversation_id": conversation, "p_mode": mode}), signal).await else { return };
        let Some(cards) = shown["approvals"].as_array() else { return };
        for task in tasks.iter_mut().filter(waiting) {
            let open = cards.iter().any(|card| card["task_id"] == task["id"] && card["kind"] == "confirm");
            task["card"] = json!(if open { "on_screen" } else { "closed" });
        }
    }

    pub async fn load_personal(&self, conversation: &str, mode: &str, history: &[Message], max_chars: usize, signal: Signal,
        on_failure: &dyn Fn(&str)) -> Result<Personal, Fault> {
        let before = select_history(history, max_chars).first().and_then(|message| message.seq).unwrap_or(1);
        let query = history.last().filter(|message| message.from_user()).map(|message| message.content.as_str()).unwrap_or_default();
        let correction = memory_correction(query);
        let correction = correction.as_ref();
        let summary = async move {
            if before <= 1 { return Ok((Value::Null, None)); }
            let body = json!({"p_conversation_id": conversation, "p_mode": mode, "p_before_seq": before});
            Ok((self.rest.rpc("kael_context_summary", body, signal).await.unwrap_or_else(|_| {
                on_failure("summary");
                Value::Null
            }), None))
        };
        let preferences = async move {
            let mut change = correction.map(|_| "not_saved");
            if let Some(correction) = correction {
                let mut body = json!({"p_mode": mode, "p_action": if correction.previous.is_some() { "correct" } else { "remember" },
                    "p_preference": correction.preference, "p_value": correction.value});
                if let Some(previous) = correction.previous { body["p_previous"] = json!(previous); }
                match self.rest.rpc("kael_manage_memory", body, signal).await {
                    Ok(saved) => if saved == true { change = Some("saved"); },
                    Err(_) => on_failure("preference_update"),
                }
            }
            let path = format!("kael_memory_preferences?select=preference,value,updated_at,source&mode=eq.{mode}&order=preference");
            let read = async { parsed("kael_memory_preferences", self.rest.get(&path, signal).await?, signal).await };
            match read.await {
                Ok(rows) => Ok((rows, change)),
                Err(fault) => {
                    on_failure("preferences");
                    Err(fault)
                }
            }
        };
        let mut parts: Vec<Result<(Value, Option<&'static str>), Fault>> = join(vec![Box::pin(summary), Box::pin(preferences)]).await;
        let (rows, memory_change) = parts.pop().ok_or(Fault::Broken("preferences_missing"))??;
        let (summary, _) = parts.pop().ok_or(Fault::Broken("summary_missing"))??;
        let kept = summary["version"] == 1 && summary["items"].as_array().is_some_and(|items| !items.is_empty());
        Ok(Personal {
            summary: if kept { summary } else { Value::Null },
            preferences: rows.as_array().into_iter().flatten().filter(|row| relevant_preference(row["preference"].as_str().unwrap_or_default(), query)).cloned().collect(),
            memory_change,
        })
    }

    pub async fn save_task(&self, save: TaskSave<'_>) -> Result<Value, Fault> {
        let task = save.task.unwrap_or(&Value::Null);
        self.internal("kael_save_task", json!({
            "p_task_id": task["id"], "p_conversation_id": save.conversation, "p_run_id": save.run,
            "p_expected_version": if save.task.is_some() { task["version"].clone() } else { json!(0) },
            "p_title": save.title, "p_kind": save.kind, "p_status": save.status, "p_summary": save.summary, "p_artifact": save.artifact, "p_event": save.event,
        }), Signal::DETACHED).await
    }

    pub async fn record_tool(&self, run: &str, call: &str, task: &Value, tool: &str, side_effect: &str, outcome: &str, fingerprint: &str, error: Option<&str>) -> Result<(), Fault> {
        self.internal("kael_record_tool", json!({"p_run_id": run, "p_call_id": call, "p_task_id": task, "p_tool": tool, "p_side_effect": side_effect,
            "p_outcome": outcome, "p_fingerprint": fingerprint, "p_error": error}), Signal::DETACHED).await.map(|_| ())
    }

    pub async fn request_approval(&self, body: Value) -> Result<Value, Fault> {
        self.internal("kael_request_approval", body, Signal::DETACHED).await
    }

    pub async fn approval(&self, operation: &str, run: &str, approval: &str, mut fields: Value) -> Result<Value, Fault> {
        fields["p_run_id"] = json!(run);
        fields["p_approval_id"] = json!(approval);
        self.internal(operation, fields, Signal::DETACHED).await
    }
}
