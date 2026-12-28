use std::cell::RefCell;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub type Task<'a, T> = Pin<Box<dyn Future<Output = T> + 'a>>;

#[derive(Default)]
struct State {
    next: u32,
    progressed: bool,
    cancelled: bool,
    mono: f64,
    wall: f64,
    busy: f64,
    wake: Option<f64>,
    seed: Vec<u8>,
    drawn: u64,
    commands: Vec<Value>,
    settled: HashMap<u32, Settled>,
    bodies: HashMap<u32, Vec<u8>>,
}

pub struct Settled {
    pub kind: u32,
    pub status: u16,
    pub head: Value,
    pub body: Vec<u8>,
}

#[derive(Clone, Copy)]
pub struct Clock {
    pub mono: f64,
    pub wall: f64,
    pub busy: f64,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
    static ROOT: RefCell<Option<Task<'static, ()>>> = const { RefCell::new(None) };
}

fn with<T>(use_state: impl FnOnce(&mut State) -> T) -> T {
    STATE.with_borrow_mut(use_state)
}

pub fn open(seed: Vec<u8>, clock: Clock, root: Task<'static, ()>) {
    ROOT.with_borrow_mut(|held| *held = None);
    with(|state| *state = State { seed, ..State::default() });
    tick(clock);
    ROOT.with_borrow_mut(|held| *held = Some(root));
}

pub fn tick(clock: Clock) {
    with(|state| {
        state.mono = clock.mono;
        state.wall = clock.wall;
        state.busy = clock.busy;
    });
}

pub fn settle(id: u32, settled: Settled) {
    with(|state| {
        for byte in state.bodies.remove(&id).iter_mut().flatten() { *byte = 0; }
        state.settled.insert(id, settled);
    });
}

pub fn cancel() {
    with(|state| state.cancelled = true);
}

pub fn drive() -> Value {
    let mut root = ROOT.with_borrow_mut(Option::take);
    let mut finished = root.is_none();
    while let Some(task) = root.as_mut() {
        with(|state| {
            state.progressed = false;
            state.wake = None;
        });
        if task.as_mut().poll(&mut Context::from_waker(Waker::noop())).is_ready() {
            root = None;
            finished = true;
        } else if !with(|state| state.progressed) {
            break;
        }
    }
    ROOT.with_borrow_mut(|held| *held = root);
    with(|state| {
        let wake = state.wake.take().filter(|_| !finished).map(|at| (at - state.mono).max(0.0));
        json!({"commands": std::mem::take(&mut state.commands), "wake": wake, "finished": finished})
    })
}

pub fn push(command: Value) {
    with(|state| state.commands.push(command));
}

pub fn log(event: Value) {
    push(json!({"op": "log", "event": event}));
}

pub fn mono() -> f64 {
    with(|state| state.mono)
}

pub fn wall_ms() -> i64 {
    with(|state| state.wall as i64)
}

pub fn busy_ms() -> f64 {
    with(|state| state.busy)
}

pub fn elapsed(since: f64) -> i64 {
    (mono() - since).round() as i64
}

pub fn uuid() -> String {
    with(|state| {
        state.drawn += 1;
        let mut bytes = Sha256::new().chain_update(&state.seed).chain_update(state.drawn.to_be_bytes()).finalize();
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        let hex: String = bytes[..16].iter().map(|byte| format!("{byte:02x}")).collect();
        format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Signal {
    linked: bool,
    deadline: f64,
}

impl Signal {
    pub const CLIENT: Self = Self { linked: true, deadline: f64::INFINITY };
    pub const DETACHED: Self = Self { linked: false, deadline: f64::INFINITY };

    pub fn after(ms: f64) -> Self {
        Self { linked: false, deadline: mono() + ms }
    }

    pub fn within(self, ms: f64) -> Self {
        Self { deadline: self.deadline.min(mono() + ms), ..self }
    }

    pub fn aborted(self) -> bool {
        with(|state| (self.linked && state.cancelled) || state.mono >= self.deadline)
    }

    fn wait(self) {
        if self.deadline.is_finite() {
            with(|state| state.wake = Some(state.wake.map_or(self.deadline, |at| at.min(self.deadline))));
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Halt {
    Aborted,
    Failed(String),
}

impl Halt {
    pub fn name(&self) -> &str {
        match self {
            Self::Aborted => "TimeoutError",
            Self::Failed(name) => name,
        }
    }
}

struct Op {
    id: u32,
    signal: Signal,
    done: bool,
}

impl Op {
    fn issue(signal: Signal, command: impl FnOnce(u32) -> Value) -> Self {
        let id = with(|state| {
            state.next += 1;
            state.next
        });
        push(command(id));
        Self { id, signal, done: false }
    }
}

impl Future for Op {
    type Output = Result<Settled, Halt>;

    fn poll(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Self::Output> {
        let settled = with(|state| {
            let settled = state.settled.remove(&self.id);
            state.progressed |= settled.is_some();
            settled
        });
        if let Some(settled) = settled {
            self.done = true;
            return Poll::Ready(if settled.kind == 1 {
                Err(Halt::Failed(settled.head["name"].as_str().unwrap_or("unknown").to_owned()))
            } else {
                Ok(settled)
            });
        }
        if self.signal.aborted() {
            with(|state| state.progressed = true);
            return Poll::Ready(Err(Halt::Aborted));
        }
        self.signal.wait();
        Poll::Pending
    }
}

impl Drop for Op {
    fn drop(&mut self) {
        if !self.done {
            with(|state| {
                state.settled.remove(&self.id);
                for byte in state.bodies.remove(&self.id).iter_mut().flatten() { *byte = 0; }
                state.commands.push(json!({"op": "drop", "id": self.id}));
            });
        }
    }
}

pub enum Body {
    None,
    Text(String),
    Bytes(Vec<u8>),
}

pub struct Request {
    pub url: String,
    pub method: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: Body,
    pub strict: bool,
}

pub struct Response {
    id: u32,
    pub status: u16,
    headers: Value,
    pub has_body: bool,
    open: bool,
}

pub async fn fetch(request: Request, signal: Signal) -> Result<Response, Halt> {
    if signal.aborted() { return Err(Halt::Aborted); }
    let headers: serde_json::Map<String, Value> = request.headers.into_iter().map(|(name, value)| (name.to_owned(), json!(value))).collect();
    let op = Op::issue(signal, |id| {
        let (text, bytes) = match request.body {
            Body::None => (false, None),
            Body::Text(text) => (true, Some(text.into_bytes())),
            Body::Bytes(bytes) => (false, Some(bytes)),
        };
        let place = bytes.map(|bytes| {
            let place = json!([bytes.as_ptr() as usize, bytes.len()]);
            with(|state| state.bodies.insert(id, bytes));
            place
        });
        json!({"op": "fetch", "id": id, "url": request.url, "method": request.method, "headers": headers, "body": place, "text": text, "strict": request.strict})
    });
    let id = op.id;
    let settled = op.await?;
    Ok(Response { id, status: settled.status, headers: settled.head["headers"].clone(), has_body: settled.head["body"] == true, open: true })
}

impl Response {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers[name].as_str()
    }

    pub async fn chunk(&mut self, signal: Signal) -> Result<Option<Vec<u8>>, Halt> {
        if !self.has_body || !self.open { return Ok(None); }
        if signal.aborted() { return Err(Halt::Aborted); }
        let settled = Op::issue(signal, |id| json!({"op": "read", "id": id, "from": self.id})).await?;
        if settled.kind == 2 {
            self.open = false;
            return Ok(None);
        }
        Ok(Some(settled.body))
    }

    pub async fn bytes(mut self, limit: Option<usize>, signal: Signal) -> Result<Option<Vec<u8>>, Halt> {
        if signal.aborted() { return Err(Halt::Aborted); }
        let settled = Op::issue(signal, |id| json!({"op": "collect", "id": id, "from": self.id, "limit": limit})).await?;
        self.open = false;
        Ok((settled.kind == 0).then_some(settled.body))
    }

    pub async fn text(self, signal: Signal) -> Result<String, Halt> {
        Ok(String::from_utf8_lossy(&self.bytes(None, signal).await?.unwrap_or_default()).into_owned())
    }

    pub async fn json(self, signal: Signal) -> Result<Value, Halt> {
        super::text::parse(&self.text(signal).await?).ok_or_else(|| Halt::Failed("SyntaxError".to_owned()))
    }

    pub fn hand_over(mut self) -> u32 {
        self.open = false;
        self.id
    }
}

impl Drop for Response {
    fn drop(&mut self) {
        if self.open { push(json!({"op": "drop", "id": self.id})); }
    }
}

pub async fn inbound(limit: usize, signal: Signal) -> Result<Option<Vec<u8>>, Halt> {
    if signal.aborted() { return Err(Halt::Aborted); }
    let settled = Op::issue(signal, |id| json!({"op": "inbound", "id": id, "limit": limit})).await?;
    Ok((settled.kind == 0).then_some(settled.body))
}

pub async fn share(key: &str, ttl: f64) -> Result<Option<Value>, Halt> {
    let settled = Op::issue(Signal::DETACHED, |id| json!({"op": "share", "id": id, "key": key, "ttl": ttl})).await?;
    Ok(if settled.kind == 2 { None } else { Some(settled.head) })
}

pub fn publish(key: &str, value: Value) {
    push(json!({"op": "publish", "key": key, "value": value}));
}

pub async fn hold(name: &str, limit: u32) -> bool {
    Op::issue(Signal::DETACHED, |id| json!({"op": "hold", "id": id, "name": name, "limit": limit})).await.is_ok_and(|settled| settled.kind == 0)
}

pub async fn ask(name: &str, detail: Value, signal: Signal) -> Result<Value, Halt> {
    let settled = Op::issue(signal, |id| json!({"op": "ask", "id": id, "name": name, "detail": detail})).await?;
    Ok(settled.head)
}

pub async fn sleep(ms: f64, signal: Signal) {
    let until = Signal::after(ms);
    std::future::poll_fn(|_| {
        if until.aborted() || signal.aborted() {
            with(|state| state.progressed = true);
            return Poll::Ready(());
        }
        until.wait();
        signal.wait();
        Poll::Pending
    }).await;
}

pub async fn refresh() {
    sleep(0.0, Signal::DETACHED).await;
}

pub async fn join<T>(mut tasks: Vec<Task<'_, T>>) -> Vec<T> {
    let mut done: Vec<Option<T>> = tasks.iter().map(|_| None).collect();
    std::future::poll_fn(move |context| {
        for (task, slot) in tasks.iter_mut().zip(done.iter_mut()) {
            if slot.is_none() && let Poll::Ready(value) = task.as_mut().poll(context) {
                *slot = Some(value);
            }
        }
        if done.iter().all(Option::is_some) { Poll::Ready(done.drain(..).flatten().collect()) } else { Poll::Pending }
    }).await
}
