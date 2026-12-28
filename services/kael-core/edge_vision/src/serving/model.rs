use serde_json::{Value, json};

use super::host::{Halt, Signal, sleep};
use super::text::safe_integer;

#[derive(Clone, Debug)]
pub struct ProviderError {
    pub provider: &'static str,
    pub kind: &'static str,
    pub message: String,
    pub output_started: bool,
    pub http_status: Option<u16>,
}

impl ProviderError {
    pub fn new(provider: &'static str, kind: &'static str, message: &str, output_started: bool) -> Self {
        Self { provider, kind, message: message.to_owned(), output_started, http_status: None }
    }
}

#[derive(Clone)]
pub struct ModelRequest {
    pub system: String,
    pub transcript: Vec<Value>,
    pub tools: Vec<Value>,
    pub max_output_tokens: u64,
    pub signal: Signal,
    pub steady: bool,
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cached: u64,
}

#[derive(Clone, Debug)]
pub struct ModelTurn {
    pub provider: &'static str,
    pub model: String,
    pub requested_model: String,
    pub http_status: Option<u16>,
    pub text: String,
    pub tool_calls: Vec<Value>,
    pub stop_reason: &'static str,
    pub usage: Usage,
    pub provider_state: Value,
}

impl ModelTurn {
    pub fn to_value(&self) -> Value {
        let mut turn = json!({
            "provider": self.provider, "model": self.model, "requestedModel": self.requested_model, "text": self.text,
            "toolCalls": self.tool_calls, "stopReason": self.stop_reason,
            "usage": {"inputTokens": self.usage.input, "outputTokens": self.usage.output, "cachedInputTokens": self.usage.cached},
            "providerState": self.provider_state,
        });
        if let Some(status) = self.http_status { turn["httpStatus"] = json!(status); }
        turn
    }
}

pub fn classify_status(status: u16) -> &'static str {
    match status {
        401 | 403 => "auth",
        402 => "billing",
        404 | 410 => "unavailable",
        408 => "timeout",
        429 => "rate_limit",
        529 | 503 => "overloaded",
        500.. => "server",
        _ => "bad_request",
    }
}

pub enum Failure {
    Syntax,
    Halt,
    Provider(ProviderError),
}

impl From<Halt> for Failure {
    fn from(_: Halt) -> Self { Self::Halt }
}

impl From<ProviderError> for Failure {
    fn from(error: ProviderError) -> Self { Self::Provider(error) }
}

impl From<super::sse::Fault> for Failure {
    fn from(fault: super::sse::Fault) -> Self {
        match fault {
            super::sse::Fault::Syntax => Self::Syntax,
            super::sse::Fault::Halt(_) => Self::Halt,
        }
    }
}

pub fn classify(provider: &'static str, failure: Failure, request: Signal, attempt: Signal, started: bool) -> ProviderError {
    if request.aborted() { return ProviderError::new(provider, "cancelled", "The run was cancelled.", started); }
    if attempt.aborted() { return ProviderError::new(provider, "timeout", "The provider timed out.", started); }
    match failure {
        Failure::Provider(error) => ProviderError { output_started: error.output_started || started, ..error },
        _ => ProviderError::new(provider, if started { "incomplete" } else { "network" }, "The provider connection failed.", started),
    }
}

pub fn can_fall_back(error: &ProviderError) -> bool {
    !error.output_started && matches!(error.kind, "rate_limit" | "overloaded" | "server" | "network" | "timeout" | "auth" | "billing" | "unavailable")
}

pub fn retryable(kind: &str) -> bool {
    matches!(kind, "overloaded" | "server" | "network")
}

const RETRY_DELAY_MS: f64 = 250.0;

pub struct Setback<'a> {
    pub failure: &'a ProviderError,
    pub requested_model: &'a str,
    pub fallback: bool,
}

pub async fn complete_with_fallback(providers: &[super::provider::Provider], request: &ModelRequest, on_text: &mut dyn FnMut(&str),
    on_failure: &mut dyn FnMut(Setback), retries: u32) -> Result<ModelTurn, ProviderError> {
    let missing = || ProviderError::new("anthropic", "unavailable", "No model provider is configured.", false);
    for (index, provider) in providers.iter().enumerate() {
        let mut attempt = 0;
        loop {
            let mut started = false;
            let result = provider.complete(request, &mut |delta| {
                started = true;
                on_text(delta);
            }).await;
            let failure = match result {
                Ok(turn) => return Ok(turn),
                Err(error) => classify(provider.id(), Failure::Provider(error), request.signal, request.signal, started),
            };
            let retry = attempt < retries && !failure.output_started && !request.signal.aborted() && retryable(failure.kind);
            let fallback = !retry && index + 1 < providers.len() && can_fall_back(&failure);
            on_failure(Setback { failure: &failure, requested_model: provider.model(), fallback });
            if retry {
                attempt += 1;
                sleep(RETRY_DELAY_MS * f64::from(attempt), request.signal).await;
                continue;
            }
            if !fallback { return Err(failure); }
            break;
        }
    }
    Err(missing())
}

pub fn usage_count(value: &Value) -> Option<u64> {
    safe_integer(value).filter(|count| (0..=2_147_483_647).contains(count)).map(|count| count as u64)
}
