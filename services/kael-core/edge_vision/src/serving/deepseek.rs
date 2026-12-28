use std::collections::BTreeMap;

use serde_json::{Map, Value, json};

use super::host::{Body, Request, Signal, fetch};
use super::model::{Failure, ModelRequest, ModelTurn, ProviderError, Usage, classify, classify_status, usage_count};
use super::sse::Events;
use super::text::parse;

pub const ENDPOINT: &str = "https://api.deepseek.com/chat/completions";
pub const FLASH: &str = "deepseek-flash";
pub const PILOT_SERVED_MODELS: [&str; 2] = [FLASH, "DeepSeek-V4.1-Flash-1214"];

#[derive(Clone, Debug, Default)]
pub struct Config {
    pub api_key: String,
    pub model: String,
    pub thinking: bool,
    pub timeout_ms: f64,
    pub verified_models: Option<Vec<String>>,
}

impl Config {
    pub fn verified(&self) -> Self {
        Self { verified_models: Some(PILOT_SERVED_MODELS.map(str::to_owned).to_vec()), ..self.clone() }
    }
}

fn messages(system: &str, transcript: &[Value], config: &Config) -> Vec<Value> {
    let mut messages = vec![json!({"role": "system", "content": system})];
    for item in transcript {
        match item["role"].as_str() {
            Some("user") => messages.push(json!({"role": "user", "content": item["text"]})),
            Some("tool") => messages.extend(item["results"].as_array().into_iter().flatten()
                .map(|result| json!({"role": "tool", "tool_call_id": result["callId"], "content": result["content"]}))),
            _ => {
                let calls = item["toolCalls"].as_array().map(Vec::as_slice).unwrap_or_default();
                let text = item["text"].as_str().unwrap_or_default();
                let mut message = json!({"role": "assistant", "content": if text.is_empty() && !calls.is_empty() { Value::Null } else { json!(text) }});
                if !calls.is_empty() {
                    message["tool_calls"] = calls.iter().map(|call| json!({"id": call["id"], "type": "function", "function": {
                        "name": call["name"], "arguments": if call["input"].is_null() { "{}".to_owned() } else { call["input"].to_string() }}})).collect();
                }
                let state = &item["providerState"];
                if config.thinking && state["provider"] == "deepseek" && state["model"] == config.model.as_str() {
                    message["reasoning_content"] = state["data"]["reasoning"].clone();
                }
                messages.push(message);
            }
        }
    }
    messages
}

pub fn request_body(config: &Config, request: &ModelRequest) -> Value {
    let mut body = json!({
        "model": config.model, "messages": messages(&request.system, &request.transcript, config), "stream": true,
        "stream_options": {"include_usage": true}, "max_tokens": request.max_output_tokens,
        "thinking": {"type": if config.thinking { "enabled" } else { "disabled" }},
    });
    if request.steady && !config.thinking { body["temperature"] = json!(0); }
    if !request.tools.is_empty() {
        body["tools"] = request.tools.iter().map(|tool| json!({"type": "function", "function": {
            "name": tool["name"], "description": tool["description"], "parameters": tool["inputSchema"]}})).collect();
        body["tool_choice"] = json!("auto");
    }
    body
}

fn broken(message: &str, started: bool) -> Failure {
    Failure::Provider(ProviderError::new("deepseek", "incomplete", message, started))
}

fn served_model(value: &Value) -> Option<&str> {
    let rest = value.as_str().filter(|name| name.is_ascii() && name.len() > 9 && name[..9].eq_ignore_ascii_case("deepseek-"))?;
    let tail = rest[9..].as_bytes();
    (tail.len() <= 71 && tail[0].is_ascii_alphanumeric() && tail.iter().all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(byte))).then_some(rest)
}

fn check_lifecycle(chunk: &Value, finish: &Value, started: bool) -> Result<(), Failure> {
    let choices = chunk["choices"].as_array();
    let Some(choices) = choices.filter(|choices| chunk.get("error").is_none() && choices.len() <= 1 && (finish.is_null() || choices.is_empty())) else {
        return Err(broken("The stream violated the completion lifecycle.", started));
    };
    let Some(first) = choices.first() else { return Ok(()) };
    if !first.is_object() { return Err(broken("The stream choice was malformed.", started)); }
    match &first["finish_reason"] {
        Value::Null => Ok(()),
        reason if matches!(reason.as_str(), Some("stop" | "tool_calls" | "length" | "content_filter" | "insufficient_system_resource" | "aborted")) => Ok(()),
        _ => Err(broken("The completion reason was not recognized.", started)),
    }
}

fn check_terminal_usage(usage: &Value, choice: Option<&Value>, max_output: u64, started: bool) -> Result<(), Failure> {
    let empty = |name: &str, value: &Value| value.is_null() || value == "" || (name == "tool_calls" && value.as_array().is_some_and(Vec::is_empty))
        || (name == "role" && value == "assistant");
    if let Some(choice) = choice {
        let delta = &choice["delta"];
        let quiet = delta.is_null() || delta.as_object().is_some_and(|fields| fields.iter().all(|(name, value)| empty(name, value)));
        if choice["finish_reason"].is_null() || !quiet { return Err(broken("Usage accompanied non-terminal content.", started)); }
    }
    let count = |name: &str| super::text::safe_integer(&usage[name]).filter(|count| *count >= 0);
    let consistent = (|| {
        let (prompt, completion) = (count("prompt_tokens")?, count("completion_tokens")?);
        Some(prompt == count("prompt_cache_hit_tokens")? + count("prompt_cache_miss_tokens")? && count("total_tokens")? == prompt + completion
            && completion as u64 <= max_output && prompt <= 1_048_576)
    })();
    if consistent == Some(true) { Ok(()) } else { Err(broken("The final usage was missing or inconsistent.", started)) }
}

#[derive(Default)]
struct Call {
    id: String,
    name: String,
    args: String,
}

pub async fn complete(config: &Config, request: &ModelRequest, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, ProviderError> {
    let signal = request.signal.within(config.timeout_ms);
    let mut started = false;
    match stream(config, request, signal, &mut started, on_text).await {
        Ok(turn) => Ok(turn),
        Err(Failure::Syntax) => Err(ProviderError::new("deepseek", "incomplete", "DeepSeek sent malformed stream data.", started)),
        Err(failure) => Err(classify("deepseek", failure, request.signal, signal, started)),
    }
}

async fn stream(config: &Config, request: &ModelRequest, signal: Signal, started: &mut bool, on_text: &mut dyn FnMut(&str)) -> Result<ModelTurn, Failure> {
    let response = fetch(Request {
        url: ENDPOINT.to_owned(), method: "POST", strict: true,
        headers: vec![("content-type", "application/json".to_owned()), ("authorization", format!("Bearer {}", config.api_key))],
        body: Body::Text(request_body(config, request).to_string()),
    }, signal).await?;
    if !response.ok() {
        let mut error = ProviderError::new("deepseek", classify_status(response.status), &format!("DeepSeek responded with HTTP {}.", response.status), false);
        error.http_status = Some(response.status);
        return Err(error.into());
    }
    if !response.has_body { return Err(broken("The provider did not return a stream body.", false)); }
    let verified = config.verified_models.as_deref();
    let event_stream = response.header("content-type").is_some_and(|kind| kind.split(';').next().is_some_and(|kind| kind.eq_ignore_ascii_case("text/event-stream")));
    if verified.is_some() && !event_stream { return Err(broken("The provider did not return an SSE stream.", false)); }
    let status = response.status;
    let (mut text, mut reasoning) = (String::new(), String::new());
    let mut finish = Value::Null;
    let mut usage: Option<Usage> = None;
    let mut served: Option<String> = None;
    let mut calls: BTreeMap<i64, Call> = BTreeMap::new();
    let mut terminated = false;
    let mut events = Events::new(response, signal);
    while let Some(data) = events.next().await? {
        if data == "[DONE]" {
            terminated = true;
            break;
        }
        let chunk = parse(&data).ok_or(Failure::Syntax)?;
        check_lifecycle(&chunk, &finish, *started)?;
        let reported = served_model(&chunk["model"]);
        if verified.is_some() && chunk.get("model").is_some() && reported.is_none() { return Err(broken("The served model identity was malformed.", *started)); }
        if let Some(reported) = reported {
            if served.as_deref().is_some_and(|known| known != reported) { return Err(broken("The served model changed within the stream.", *started)); }
            served = Some(reported.to_owned());
        }
        if verified.is_some_and(|allowed| served.as_ref().is_none_or(|model| !allowed.contains(model))) {
            return Err(broken("The served model identity was not authorized.", *started));
        }
        let choice = chunk["choices"].get(0);
        if usage.is_some() && choice.is_some() { return Err(broken("Content followed the final usage.", *started)); }
        let reported = &chunk["usage"];
        if !reported.is_null() {
            let (input, output) = (usage_count(&reported["prompt_tokens"]), usage_count(&reported["completion_tokens"]));
            let cached = if reported.get("prompt_cache_hit_tokens").is_some() { usage_count(&reported["prompt_cache_hit_tokens"]) } else { Some(0) };
            let counted = match (usage, input, output, cached) {
                (None, Some(input), Some(output), Some(cached)) if cached <= input => Usage { input, output, cached },
                _ => return Err(broken("The final usage was malformed.", *started)),
            };
            if verified.is_some() { check_terminal_usage(reported, choice, request.max_output_tokens, *started)?; }
            if finish.is_null() && choice.is_none_or(|choice| choice["finish_reason"].is_null()) {
                return Err(broken("Usage arrived before the terminal choice.", *started));
            }
            usage = Some(counted);
        }
        let Some(choice) = choice else { continue };
        let delta = &choice["delta"];
        if let Some(thought) = delta["reasoning_content"].as_str() { reasoning.push_str(thought); }
        if let Some(content) = delta["content"].as_str().filter(|content| !content.is_empty()) {
            text.push_str(content);
            *started = true;
            on_text(content);
        }
        for part in delta["tool_calls"].as_array().into_iter().flatten() {
            let current = calls.entry(part["index"].as_i64().unwrap_or(0)).or_default();
            if let Some(id) = part["id"].as_str() { current.id = id.to_owned(); }
            if let Some(name) = part["function"]["name"].as_str() { current.name = name.to_owned(); }
            if let Some(args) = part["function"]["arguments"].as_str() { current.args.push_str(args); }
        }
        if !choice["finish_reason"].is_null() { finish = choice["finish_reason"].clone(); }
    }
    drop(events);
    if finish.is_null() || !terminated { return Err(broken("The DeepSeek stream ended before completion.", *started)); }
    let Some(usage) = usage else { return Err(broken("The final usage was unavailable.", *started)) };
    if (verified.is_some() || finish != "length") && (finish == "tool_calls") == calls.is_empty() {
        return Err(broken("The tool completion reason did not match the stream.", *started));
    }
    if finish == "insufficient_system_resource" || finish == "aborted" {
        let kind = if *started { "incomplete" } else { "overloaded" };
        return Err(ProviderError::new("deepseek", kind, "DeepSeek stopped before completing the response.", *started).into());
    }
    let tool_calls = calls.into_values().map(|call| {
        let input = if call.args.is_empty() { Value::Object(Map::new()) } else { parse(&call.args).unwrap_or(Value::Null) };
        json!({"id": call.id, "name": call.name, "input": input})
    }).collect();
    Ok(ModelTurn {
        provider: "deepseek", model: served.unwrap_or_else(|| config.model.clone()), requested_model: config.model.clone(), http_status: Some(status), text, tool_calls,
        stop_reason: match finish.as_str() {
            Some("stop") => "end_turn",
            Some("tool_calls") => "tool_use",
            Some("length") => "max_tokens",
            Some("content_filter") => "content_filter",
            _ => "other",
        },
        usage, provider_state: json!({"provider": "deepseek", "model": config.model, "data": {"reasoning": reasoning}}),
    })
}
