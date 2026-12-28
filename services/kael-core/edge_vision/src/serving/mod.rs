mod aids;
mod anthropic;
mod approval;
mod call;
mod community;
mod config;
mod context;
mod corpus;
mod deepseek;
mod entry;
mod executor;
mod gateway;
mod host;
mod lookup;
mod market;
mod media;
mod model;
mod pilot;
mod provider;
mod reply;
mod runtime;
mod search;
mod sse;
mod store;
mod text;
mod tools;
mod workflow;

use std::cell::RefCell;

use serde_json::{Value, json};

use entry::environment;
use config::Limits;
use gateway::{Inbound, Options};
use host::{Clock, Settled, Task};
use media::{Inference, Vision};

thread_local! {
    static INBOX: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTBOX: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn step() -> usize {
    let text = host::drive().to_string().into_bytes();
    OUTBOX.with_borrow_mut(|outbox| {
        outbox.fill(0);
        *outbox = text;
        outbox.len()
    })
}

fn vision(value: &Value) -> Option<Vision> {
    let text = |value: &Value| value.as_str().map(str::to_owned);
    let inference = &value["inference"];
    value.is_object().then(|| Vision { user: text(&value["user"]), inference: inference.is_object().then(|| Inference {
        session: text(&inference["session"]), signing_key: inference["signingKey"].as_str().and_then(self::text::unhex), checked_at: inference["checkedAt"].as_u64().unwrap_or(0),
        domain: inference["domain"] == true, photos: inference["photos"] == true, review_pilot: text(&inference["reviewPilot"]), authorized: inference["authorized"] == true,
    }) })
}

fn root(input: Value) -> Option<Task<'static, ()>> {
    let env = environment(&input["env"]);
    let request = &input["request"];
    let request = Inbound { method: request["method"].as_str().unwrap_or("GET").to_owned(), url: request["url"].as_str().unwrap_or("/").to_owned(), headers: request["headers"].clone() };
    Some(match input["entry"].as_str()? {
        "edge" => Box::pin(async move { if let Some(reply) = entry::edge(env, request).await { reply.send(); } }),
        "gateway" => {
            let settings = &input["options"];
            let options = Options { env, text_only: settings["textOnly"] == true, canary_only: settings["canaryOnly"] == true, vision: vision(&settings["vision"]),
                limits: settings["limits"].is_object().then(|| Limits::read(&settings["limits"])) };
            Box::pin(async move { if let Some(reply) = gateway::handle(options, &request).await { reply.send(); } })
        }
        "call" => Box::pin(async move {
            let name = input["name"].as_str().unwrap_or_default();
            let answer = call::run(name, &input["input"]).await;
            reply::Reply::json(if answer.is_some() { 200 } else { 404 }, &answer.unwrap_or(Value::Null)).send();
        }),
        "names" => Box::pin(async { reply::Reply::json(200, &json!(entry::names())).send(); }),
        _ => return None,
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_buffer(size: usize) -> *mut u8 {
    INBOX.with_borrow_mut(|inbox| {
        inbox.fill(0);
        inbox.clear();
        inbox.resize(size, 0);
        inbox.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_output() -> *const u8 {
    OUTBOX.with_borrow(|outbox| outbox.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_open(mono: f64, wall: f64) -> usize {
    let bytes = INBOX.take();
    let Ok(input) = serde_json::from_slice::<Value>(&bytes) else { return 0 };
    let seed = input["seed"].as_str().unwrap_or_default().as_bytes().to_vec();
    let Some(task) = root(input) else { return 0 };
    host::open(seed, Clock { mono, wall, busy: 0.0 }, task);
    step()
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_settle(id: u32, kind: u32, status: u32, head: usize, mono: f64, wall: f64, busy: f64) -> usize {
    let mut bytes = INBOX.take();
    let body = bytes.split_off(head.min(bytes.len()));
    host::tick(Clock { mono, wall, busy });
    host::settle(id, Settled { kind, status: u16::try_from(status).unwrap_or(0), head: serde_json::from_slice(&bytes).unwrap_or_default(), body });
    step()
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_wake(mono: f64, wall: f64, busy: f64) -> usize {
    host::tick(Clock { mono, wall, busy });
    step()
}

#[unsafe(no_mangle)]
pub extern "C" fn kael_serve_cancel(mono: f64, wall: f64, busy: f64) -> usize {
    host::tick(Clock { mono, wall, busy });
    host::cancel();
    step()
}
