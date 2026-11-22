use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use kael_durable::backend::Backend;
use kael_durable::config::Config;
use kael_durable::util::{random_uuid, valid_uuid};
use pi_durable::ai::http::{Request, send};
use serde_json::{Value, json};

#[derive(Clone)]
pub struct Stack {
    pub gateway: String,
    pub anon: String,
    pub service: String,
    stack_id: String,
    _report: Arc<Report>,
}

impl Stack {
    pub fn from_env() -> Stack {
        let read = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} must be set to run the live-stack tests"));
        let gateway = read("KAEL_TEST_GATEWAY");
        let anon = read("KAEL_TEST_ANON");
        let service = read("KAEL_TEST_SERVICE");
        let stack_id = read("KAEL_TEST_STACK_ID");
        assert!(
            stack_id.len() == 64 && stack_id.bytes().all(|byte| byte.is_ascii_hexdigit()),
            "KAEL_TEST_STACK_ID must identify one verified local stack"
        );
        let report = Report::begin(&gateway, &service);
        Stack { gateway, anon, service, stack_id, _report: report }
    }

    pub fn environment(&self, data_dir: &Path, holder: &str, bind: SocketAddr, model_port: u16, purge_grace: u32) -> Vec<(String, String)> {
        let pairs = [
            ("SUPABASE_URL", self.gateway.clone()),
            ("SUPABASE_ANON_KEY", self.anon.clone()),
            ("SUPABASE_SERVICE_ROLE_KEY", self.service.clone()),
            ("KAEL_DURABLE_DATA_DIR", data_dir.display().to_string()),
            ("KAEL_DURABLE_ALLOW_TEMP", "1".to_owned()),
            ("KAEL_DURABLE_HOLDER", holder.to_owned()),
            ("KAEL_DURABLE_LEASE_SECONDS", "10".to_owned()),
            ("KAEL_DURABLE_BIND", bind.to_string()),
            ("KAEL_DURABLE_PURGE_GRACE_SECONDS", purge_grace.to_string()),
            ("DEEPSEEK_API_KEY", "local-mock-model-key".to_owned()),
            ("KAEL_ENABLED_EFFECTS", "service_request_submit".to_owned()),
            ("KAEL_DEEPSEEK_MODEL", "mock-1".to_owned()),
            ("KAEL_DEEPSEEK_BASE_URL", format!("http://127.0.0.1:{model_port}")),
            ("KAEL_MODEL_ROUTE", "deepseek".to_owned()),
        ];
        pairs.into_iter().map(|(name, value)| (name.to_owned(), value)).collect()
    }

    pub fn backend(&self) -> Backend {
        let environment = self.environment(Path::new("/tmp/kael-test-backend"), "test", "127.0.0.1:1".parse().expect("address"), 1, 1);
        let config = Config::from_env(|name| environment.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone())).expect("test configuration");
        Backend::new(&config)
    }

    pub fn signup(&self) -> User {
        let email = format!("kael-{}@example.test", random_uuid());
        let password = format!("Kael-{}-Aa1", random_uuid());
        let began = Instant::now();
        let created = send(
            &Request::new("POST", format!("{}/auth/v1/admin/users", self.gateway))
                .header("apikey", self.service.clone())
                .header("authorization", format!("Bearer {}", self.service))
                .timeout(Some(Duration::from_secs(10)))
                .json(&json!({"email": email, "password": password, "email_confirm": true})),
            None,
        )
        .expect("user creation transport");
        note(format!("gotrue admin create status={} in {}ms", created.status, began.elapsed().as_millis()));
        assert!(created.ok(), "user creation failed with HTTP {}", created.status);
        let began = Instant::now();
        let granted = send(
            &Request::new("POST", format!("{}/auth/v1/token?grant_type=password", self.gateway))
                .header("apikey", self.anon.clone())
                .timeout(Some(Duration::from_secs(10)))
                .json(&json!({"email": email, "password": password})),
            None,
        )
        .expect("sign-in transport");
        note(format!("gotrue password grant status={} in {}ms", granted.status, began.elapsed().as_millis()));
        assert!(granted.ok(), "sign-in failed with HTTP {}", granted.status);
        let body: Value = serde_json::from_str(&granted.text().expect("sign-in body")).expect("sign-in json");
        let token = body["access_token"].as_str().expect("sign-in returns a session").to_owned();
        let id = body["user"]["id"].as_str().expect("sign-in returns a user").to_owned();
        let user = User { id, token };
        note(format!("signed in user={}", short(&user.id)));
        let began = Instant::now();
        let consent = self
            .backend()
            .user(&user.token, "POST", "rpc/set_consent", Some(&json!({"p_purpose": "ai_sharing", "p_granted": true, "p_version": "2026-11-09"})), Duration::from_secs(10), None)
            .expect("consent transport");
        note(format!("set_consent status={} in {}ms", consent.status, began.elapsed().as_millis()));
        assert!(consent.ok(), "consent failed with HTTP {}", consent.status);
        user
    }

    pub fn rows(&self, user: &User, path: &str) -> Vec<Value> {
        let began = Instant::now();
        let reply = self.backend().user(&user.token, "GET", path, None, Duration::from_secs(10), None).expect("read transport");
        note(format!("read {} status={} rows={} in {}ms", path.split('?').next().unwrap_or(path), reply.status, reply.body.as_array().map_or(0, Vec::len), began.elapsed().as_millis()));
        assert!(reply.ok(), "read {path} failed with HTTP {}", reply.status);
        reply.body.as_array().cloned().unwrap_or_default()
    }

    pub fn rpc(&self, user: &User, name: &str, body: &Value) -> kael_durable::backend::Reply {
        let began = Instant::now();
        let reply = self.backend().user(&user.token, "POST", &format!("rpc/{name}"), Some(body), Duration::from_secs(15), None).expect("rpc transport");
        note(format!("rpc {name} status={} in {}ms", reply.status, began.elapsed().as_millis()));
        reply
    }

    pub fn submitted_request(&self, user: &User, description: &str) -> String {
        let submitted = self.rpc(user, "submit_service_request", &json!({"p_submission_key": random_uuid(), "p_description": description, "p_location": "Quận 7", "p_service_id": "electric"}));
        assert!(submitted.ok(), "submit_service_request failed with HTTP {}: {}", submitted.status, submitted.body);
        submitted.body.as_str().expect("request id").to_owned()
    }

    #[cfg(feature = "dispatch-fixture")]
    pub fn seed_prior_quote_acceptance(&self, user: &User, request_id: &str) {
        assert!(valid_uuid(request_id) && valid_uuid(&user.id), "fixture identities must be UUIDs");
        let quotes = self.rows(user, &format!("service_quotes?select=id&request_id=eq.{request_id}"));
        let quote_id = quotes.first().and_then(|row| row["id"].as_str()).expect("automatic quote");
        assert!(valid_uuid(quote_id), "fixture quote identity must be a UUID");
        let claims = json!({"sub": user.id, "role": "authenticated"});
        self.seed_local_database(&format!(
            "begin;
             set local role authenticated;
             select set_config('request.jwt.claims', '{claims}', true);
             select public.accept_service_quote('{quote_id}', 1);
             commit;"
        ));
    }

    pub fn dispatch(&self, user: &User, request_id: &str) -> Value {
        let reply = self.rpc(user, "get_dispatch_summary", &json!({"p_request_ids": [request_id]}));
        assert!(reply.ok(), "get_dispatch_summary failed with HTTP {}", reply.status);
        reply.body.as_array().and_then(|rows| rows.first()).cloned().unwrap_or(Value::Null)
    }
}

#[derive(Clone)]
pub struct User {
    pub id: String,
    pub token: String,
}

#[derive(Clone)]
pub enum Step {
    Text(&'static str),
    Tool { name: &'static str, arguments: Value },
    TextThenHang(&'static str),
    Paced(&'static str),
    Fail(u16),
    Compute(fn(&Value) -> Step),
}

impl Step {
    fn label(&self) -> &'static str {
        match self {
            Step::Text(_) => "text",
            Step::Tool { .. } => "tool",
            Step::TextThenHang(_) => "text-then-hang",
            Step::Paced(_) => "paced",
            Step::Fail(_) => "fail",
            Step::Compute(_) => "compute",
        }
    }
}

pub struct MockModel {
    pub port: u16,
    pub requests: Arc<Mutex<Vec<Value>>>,
    calls: Arc<AtomicUsize>,
}

fn chunk(delta: Value, finish: Value, usage: Option<Value>) -> String {
    let mut body = json!({"id": "mock", "object": "chat.completion.chunk", "created": 0, "model": "mock-1", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]});
    if let Some(usage) = usage {
        body["usage"] = usage;
    }
    format!("data: {body}\n\n")
}

fn read_request(stream: &TcpStream) -> Option<Value> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut length = 0usize;
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).ok()?;
        if header == "\r\n" || header.is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().ok()?;
        }
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body).ok()?;
    serde_json::from_slice(&body).ok()
}

fn serve_model(mut stream: TcpStream, step: Option<&Step>) {
    let usage = json!({"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18});
    if let Some(Step::Fail(status)) = step {
        let _ = write!(stream, "HTTP/1.1 {status} Error\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}");
        return;
    }
    let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncache-control: no-store\r\nconnection: close\r\n\r\n";
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    let mut frames: Vec<String> = Vec::new();
    frames.push(chunk(json!({"role": "assistant", "content": ""}), Value::Null, None));
    match step {
        Some(Step::Tool { name, arguments }) => {
            frames.push(chunk(
                json!({"tool_calls": [{"index": 0, "id": "call_mock_1", "type": "function", "function": {"name": name, "arguments": arguments.to_string()}}]}),
                Value::Null,
                None,
            ));
            frames.push(chunk(json!({}), json!("tool_calls"), Some(usage)));
        }
        Some(Step::TextThenHang(text)) => {
            frames.push(chunk(json!({"content": text}), Value::Null, None));
            for frame in frames {
                if stream.write_all(frame.as_bytes()).is_err() || stream.flush().is_err() {
                    return;
                }
            }
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(600) {
                thread::sleep(Duration::from_millis(250));
                if stream.write_all(b": keep\n\n").is_err() {
                    return;
                }
            }
            return;
        }
        Some(Step::Paced(text)) => {
            for part in text.split_inclusive(' ') {
                frames.push(chunk(json!({"content": part}), Value::Null, None));
            }
            frames.push(chunk(json!({}), json!("stop"), Some(usage)));
            frames.push("data: [DONE]

".to_owned());
            for frame in frames {
                if stream.write_all(frame.as_bytes()).is_err() || stream.flush().is_err() {
                    return;
                }
                thread::sleep(Duration::from_millis(400));
            }
            return;
        }
        Some(Step::Text(text)) => {
            for part in text.split_inclusive(' ') {
                frames.push(chunk(json!({"content": part}), Value::Null, None));
            }
            frames.push(chunk(json!({}), json!("stop"), Some(usage)));
        }
        _ => {
            frames.push(chunk(json!({"content": "Xin chào, tôi là Kael."}), Value::Null, None));
            frames.push(chunk(json!({}), json!("stop"), Some(usage)));
        }
    }
    frames.push("data: [DONE]\n\n".to_owned());
    for frame in frames {
        if stream.write_all(frame.as_bytes()).is_err() || stream.flush().is_err() {
            return;
        }
        thread::sleep(Duration::from_millis(15));
    }
}

impl MockModel {
    pub fn start(script: Vec<Step>) -> MockModel {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock model");
        let port = listener.local_addr().expect("mock address").port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let calls = Arc::new(AtomicUsize::new(0));
        let script = Arc::new(script);
        let seen = Arc::clone(&requests);
        let counted = Arc::clone(&calls);
        thread::spawn(move || {
            for incoming in listener.incoming().flatten() {
                let index = counted.fetch_add(1, Ordering::SeqCst);
                let script = Arc::clone(&script);
                let seen = Arc::clone(&seen);
                thread::spawn(move || {
                    let body = read_request(&incoming);
                    let step = script.get(index).map(|step| match (step, &body) {
                        (Step::Compute(build), Some(request)) => build(request),
                        (other, _) => other.clone(),
                    });
                    note(format!("model call #{index} served={} messages={}", step.as_ref().map_or("fallback", Step::label), body.as_ref().and_then(|request| request["messages"].as_array()).map_or(0, Vec::len)));
                    if let Some(body) = body {
                        seen.lock().expect("requests").push(body);
                    }
                    serve_model(incoming, step.as_ref());
                });
            }
        });
        MockModel { port, requests, calls }
    }

    pub fn call_count(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

pub struct Service {
    pub child: Child,
    pub addr: SocketAddr,
    pub log: PathBuf,
}

pub fn free_addr() -> SocketAddr {
    TcpListener::bind("127.0.0.1:0").expect("free port").local_addr().expect("free address")
}

impl Service {
    pub fn spawn(stack: &Stack, data_dir: &Path, holder: &str, model_port: u16, purge_grace: u32) -> Service {
        Service::spawn_with(stack, data_dir, holder, model_port, purge_grace, &[])
    }

    pub fn spawn_with(stack: &Stack, data_dir: &Path, holder: &str, model_port: u16, purge_grace: u32, extra: &[(&str, &str)]) -> Service {
        let addr = free_addr();
        let log = data_dir.join(format!("{holder}.log"));
        let sink = File::create(&log).expect("service log");
        let child = Command::new(env!("CARGO_BIN_EXE_kael-durable"))
            .envs(stack.environment(data_dir, holder, addr, model_port, purge_grace))
            .envs(extra.iter().copied())
            .stdout(Stdio::null())
            .stderr(Stdio::from(sink))
            .spawn()
            .expect("spawn kael-durable");
        let service = Service { child, addr, log: log.clone() };
        locked(&SERVICE_LOGS).push((holder.to_owned(), log));
        let spawned = Instant::now();
        service.wait_healthy();
        note(format!("service {holder} pid={} healthy after {}ms", service.child.id(), spawned.elapsed().as_millis()));
        service
    }

    fn wait_healthy(&self) {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(20) {
            if let Ok(mut reply) = raw(self.addr, "GET", "/health", None, None)
                && reply.status == 200
                && reply.next_event().is_some()
            {
                return;
            }
            thread::sleep(Duration::from_millis(200));
        }
        panic!("kael-durable did not become healthy; log:\n{}", std::fs::read_to_string(&self.log).unwrap_or_default());
    }

    pub fn signal(&self, name: &str) {
        note(format!("signal {name} to pid={}", self.child.id()));
        let status = Command::new("kill").arg(format!("-{name}")).arg(self.child.id().to_string()).status().expect("run kill");
        assert!(status.success(), "kill -{name} failed");
    }

    pub fn kill(&mut self) {
        note(format!("kill pid={}", self.child.id()));
        self.child.kill().expect("kill kael-durable");
        self.child.wait().expect("reap kael-durable");
    }

    pub fn turn(&self, user: &User, body: &Value) -> Reply {
        let began = Instant::now();
        let reply = retrying_unavailable(|| raw(self.addr, "POST", "/v1/turn", Some(&user.token), Some(&body.to_string())).expect("turn transport"));
        let request = body["request_id"].as_str().unwrap_or("-");
        let action = body["action"]["type"].as_str().unwrap_or("-");
        if let Some(run) = reply.header("x-kael-run-id") {
            track_run(run);
        }
        note(format!("turn {action} request={} status={} run={} headers after {}ms", short(request), reply.status, reply.header("x-kael-run-id").map_or("-", short), began.elapsed().as_millis()));
        reply
    }

    pub fn events(&self, user: &User, run_id: &str, after: u64) -> Reply {
        let began = Instant::now();
        let reply = retrying_unavailable(|| raw(self.addr, "GET", &format!("/v1/runs/{run_id}/events?after={after}"), Some(&user.token), None).expect("events transport"));
        track_run(run_id);
        note(format!("events run={} after={after} status={} headers after {}ms", short(run_id), reply.status, began.elapsed().as_millis()));
        reply
    }
}

fn retrying_unavailable(mut attempt: impl FnMut() -> Reply) -> Reply {
    let mut reply = attempt();
    for _ in 0..3 {
        if reply.status != 503 {
            break;
        }
        thread::sleep(Duration::from_secs(2));
        reply = attempt();
    }
    reply
}

impl Drop for Service {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct Gateway {
    pub url: String,
    armed: Arc<AtomicBool>,
    held: Arc<AtomicBool>,
}

struct Forwarded {
    method: String,
    path: String,
    head: Vec<u8>,
    body: Vec<u8>,
}

fn read_forwarded(client: &TcpStream, upstream_authority: &str) -> Option<Forwarded> {
    let mut reader = BufReader::new(client.try_clone().ok()?);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    let mut parts = first.split_whitespace();
    let (method, path) = (parts.next()?.to_owned(), parts.next()?.to_owned());
    let mut head = format!("{method} {path} HTTP/1.1\r\n").into_bytes();
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        if line == "\r\n" {
            break;
        }
        let (name, value) = line.split_once(':')?;
        match name.trim().to_ascii_lowercase().as_str() {
            "connection" | "host" => {}
            "content-length" => {
                length = value.trim().parse().ok()?;
                head.extend_from_slice(line.as_bytes());
            }
            _ => head.extend_from_slice(line.as_bytes()),
        }
    }
    head.extend_from_slice(format!("host: {upstream_authority}\r\nconnection: close\r\n\r\n").as_bytes());
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body).ok()?;
    Some(Forwarded { method, path, head, body })
}

impl Gateway {
    pub fn start(upstream: &str, hold_when: fn(&str, &str, &str) -> bool) -> Gateway {
        let authority = upstream.trim_start_matches("http://").split('/').next().unwrap_or_default().to_owned();
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind gateway");
        let url = format!("http://{}", listener.local_addr().expect("gateway address"));
        let armed = Arc::new(AtomicBool::new(false));
        let held = Arc::new(AtomicBool::new(false));
        let (armed_in, held_in) = (Arc::clone(&armed), Arc::clone(&held));
        thread::spawn(move || {
            for client in listener.incoming().flatten() {
                let (authority, armed, held) = (authority.clone(), Arc::clone(&armed_in), Arc::clone(&held_in));
                thread::spawn(move || {
                    let Some(request) = read_forwarded(&client, &authority) else { return };
                    let Ok(mut upstream) = TcpStream::connect(&authority) else { return };
                    if upstream.write_all(&request.head).is_err() || upstream.write_all(&request.body).is_err() {
                        return;
                    }
                    let body = String::from_utf8_lossy(&request.body);
                    if armed.load(Ordering::SeqCst) && hold_when(&request.method, &request.path, &body) && armed.swap(false, Ordering::SeqCst) {
                        let mut discarded = Vec::new();
                        let _ = upstream.read_to_end(&mut discarded);
                        held.store(true, Ordering::SeqCst);
                        thread::sleep(Duration::from_secs(600));
                        return;
                    }
                    let mut client = client;
                    let _ = std::io::copy(&mut upstream, &mut client);
                });
            }
        });
        Gateway { url, armed, held }
    }

    pub fn arm(&self) {
        self.held.store(false, Ordering::SeqCst);
        self.armed.store(true, Ordering::SeqCst);
    }

    pub fn wait_held(&self, limit: Duration) -> bool {
        let started = Instant::now();
        while started.elapsed() < limit {
            if self.held.load(Ordering::SeqCst) {
                return true;
            }
            thread::sleep(Duration::from_millis(100));
        }
        false
    }
}

impl Stack {
    pub fn through(&self, gateway: &Gateway) -> Stack {
        Stack { gateway: gateway.url.clone(), ..self.clone() }
    }
}

pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    reader: BufReader<TcpStream>,
}

impl Reply {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str())
    }

    pub fn next_event(&mut self) -> Option<Value> {
        loop {
            let mut line = String::new();
            let read = self.reader.read_line(&mut line).ok()?;
            if read == 0 {
                return None;
            }
            if line.trim().is_empty() {
                continue;
            }
            return serde_json::from_str(line.trim()).ok();
        }
    }

    pub fn until(&mut self, limit: Duration, mut done: impl FnMut(&Value) -> bool) -> Vec<Value> {
        let started = Instant::now();
        let mut seen = Vec::new();
        let mut ended = "limit";
        while started.elapsed() < limit {
            let Some(event) = self.next_event() else {
                ended = "stream closed or unreadable";
                break;
            };
            let stop = done(&event);
            seen.push(event);
            if stop {
                ended = "condition met";
                break;
            }
        }
        note(format!("stream read {} events [{}] ended by {ended} after {}ms", seen.len(), types(&seen).join(","), started.elapsed().as_millis()));
        seen
    }

    pub fn drain(&mut self, limit: Duration) -> Vec<Value> {
        self.until(limit, |_| false)
    }
}

pub fn raw(addr: SocketAddr, method: &str, path: &str, token: Option<&str>, body: Option<&str>) -> std::io::Result<Reply> {
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
    stream.set_read_timeout(Some(Duration::from_secs(90)))?;
    let mut head = format!("{method} {path} HTTP/1.1\r\nhost: {addr}\r\nconnection: close\r\n");
    if let Some(token) = token {
        head.push_str(&format!("authorization: Bearer {token}\r\n"));
    }
    let payload = body.unwrap_or("");
    if body.is_some() {
        head.push_str(&format!("content-type: application/json\r\ncontent-length: {}\r\n", payload.len()));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(payload.as_bytes())?;
    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line)?;
    let status = status_line.split_whitespace().nth(1).and_then(|raw| raw.parse().ok()).unwrap_or(0);
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_owned()));
        }
    }
    Ok(Reply { status, headers, reader })
}

pub fn scratch(label: &str) -> PathBuf {
    let path = PathBuf::from(format!("/tmp/kael-it-{label}-{}", random_uuid()));
    std::fs::create_dir_all(&path).expect("scratch directory");
    path
}

pub fn types(events: &[Value]) -> Vec<String> {
    events.iter().map(|event| event["type"].as_str().unwrap_or("?").to_owned()).collect()
}

pub fn assert_contiguous(events: &[Value]) {
    for (index, event) in events.iter().enumerate() {
        assert_eq!(event["seq"].as_u64(), Some(index as u64 + 1), "event sequence must be contiguous: {events:?}");
        assert_eq!(event["v"], json!(1));
    }
}

static TRACE: Mutex<Vec<String>> = Mutex::new(Vec::new());
static SERVICE_LOGS: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());
static TRACKED_RUNS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static CLOCK: OnceLock<Instant> = OnceLock::new();

fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn note(text: String) {
    let at = CLOCK.get_or_init(Instant::now).elapsed().as_millis();
    locked(&TRACE).push(format!("+{at}ms {text}"));
}

pub fn short(id: &str) -> &str {
    id.get(..8).unwrap_or(id)
}

pub fn track_run(run_id: &str) {
    let mut runs = locked(&TRACKED_RUNS);
    if !runs.iter().any(|known| known == run_id) {
        runs.push(run_id.to_owned());
    }
}

pub struct Report {
    gateway: String,
    service: String,
}

impl Report {
    fn begin(gateway: &str, service: &str) -> Arc<Report> {
        locked(&TRACE).clear();
        locked(&SERVICE_LOGS).clear();
        locked(&TRACKED_RUNS).clear();
        Arc::new(Report { gateway: gateway.to_owned(), service: service.to_owned() })
    }

    fn authorized(&self, request: Request) -> Request {
        let request = request.header("apikey", self.service.clone()).timeout(Some(Duration::from_secs(10)));
        if self.service.starts_with("sb_secret_") { request } else { request.header("authorization", format!("Bearer {}", self.service)) }
    }

    fn database_rows(&self, runs: &[String]) {
        if runs.is_empty() {
            return;
        }
        let list = runs.join(",");
        let request = self.authorized(Request::new("GET", format!("{}/rest/v1/kael_runs?id=in.({list})&select=id,status,error_code,started_at,finished_at", self.gateway)));
        match send(&request, None) {
            Ok(reply) => {
                let status = reply.status;
                eprintln!("kael_runs: HTTP {status} {}", reply.text().unwrap_or_default());
            }
            Err(error) => eprintln!("kael_runs: unreadable ({error:?})"),
        }
        let known = self.authorized(Request::new("POST", format!("{}/rest/v1/rpc/kael_durable_known", self.gateway)).json(&json!({"p_run_ids": runs})));
        match send(&known, None) {
            Ok(reply) => {
                let status = reply.status;
                eprintln!("kael_durable_known: HTTP {status} {}", reply.text().unwrap_or_default());
            }
            Err(error) => eprintln!("kael_durable_known: unreadable ({error:?})"),
        }
    }
}

impl Drop for Report {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            return;
        }
        eprintln!("---- live-test diagnostics (ids, statuses and timings only) ----");
        for line in locked(&TRACE).iter() {
            eprintln!("{line}");
        }
        for (holder, path) in locked(&SERVICE_LOGS).iter() {
            let text = std::fs::read_to_string(path).unwrap_or_default();
            let lines: Vec<&str> = text.lines().filter(|line| !line.contains("eyJ") && !line.contains("Bearer")).collect();
            eprintln!("-- service {holder}: last {} of {} log lines", lines.len().min(60), lines.len());
            for line in &lines[lines.len().saturating_sub(60)..] {
                eprintln!("{line}");
            }
        }
        self.database_rows(&locked(&TRACKED_RUNS));
        eprintln!("---- end diagnostics ----");
    }
}

pub fn turn_body(request_id: &str, text: &str) -> Value {
    json!({"request_id": request_id, "conversation_id": null, "mode": "client", "action": {"type": "message", "text": text}})
}

pub fn task_id_from(request: &Value) -> String {
    let messages = request["messages"].as_array().expect("messages");
    let tool = messages.iter().rev().find(|message| message["role"] == "tool").expect("tool result");
    let content = tool["content"].as_str().expect("tool content");
    let at = content.find("\"id\":\"").expect("task id in tool result") + 6;
    content[at..at + 36].to_owned()
}

pub fn tool_payloads(request: &Value) -> Vec<Value> {
    request["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|message| message["role"] == "tool")
        .filter_map(|message| message["content"].as_str().and_then(|content| serde_json::from_str(content).ok()))
        .collect()
}

pub fn listed_dispatch(request: &Value) -> (String, Value) {
    let listing = tool_payloads(request).into_iter().find(|payload| payload["requests"].is_array()).expect("customer_requests result");
    let first = &listing["requests"][0];
    (first["request_id"].as_str().expect("request id").to_owned(), first["dispatch"].clone())
}

pub fn dispatch_action(request: &Value, name: &'static str) -> Step {
    let (request_id, dispatch) = listed_dispatch(request);
    let mut arguments = json!({"task_id": task_id_from(request), "request_id": request_id});
    if name == "service_request_redispatch" {
        arguments["rounds"] = dispatch["rounds"].clone();
    }
    Step::Tool { name, arguments }
}

pub fn redispatch_step(request: &Value) -> Step {
    dispatch_action(request, "service_request_redispatch")
}

pub fn cancel_step(request: &Value) -> Step {
    dispatch_action(request, "service_request_cancel")
}

pub fn dispatch_script(action: fn(&Value) -> Step) -> Vec<Step> {
    vec![
        Step::Tool { name: "customer_requests", arguments: json!({"limit": 5}) },
        Step::Tool { name: "task_create", arguments: json!({"title": "Xử lý yêu cầu chưa có thợ", "kind": "workflow_action", "status": "running", "note": ""}) },
        Step::Compute(action),
        Step::Text("Mời bạn xác nhận trong ứng dụng."),
    ]
}

pub const DISPATCH_EFFECTS: [(&str, &str); 1] = [("KAEL_ENABLED_EFFECTS", "service_request_redispatch,service_request_cancel")];

pub const AGREED_EFFECTS: [(&str, &str); 1] = [("KAEL_ENABLED_EFFECTS", "job_change_request,job_change_decision,scope_change_decision,service_dispute_open,service_aftercare_open")];

pub struct SeededJob {
    pub request_id: String,
    pub job_id: String,
}

impl Stack {
    fn service_insert(&self, table: &str, row: &Value) {
        let reply = send(
            &Request::new("POST", format!("{}/rest/v1/{table}", self.gateway))
                .header("apikey", self.service.clone())
                .header("authorization", format!("Bearer {}", self.service))
                .timeout(Some(Duration::from_secs(10)))
                .json(row),
            None,
        )
        .expect("fixture transport");
        assert!(reply.ok(), "fixture insert into {table} failed with HTTP {}", reply.status);
    }

    fn seed_local_database(&self, sql: &str) {
        let stack_filter = format!("label=com.supabase.stack={}", self.stack_id);
        let inventory = Command::new("docker")
            .args([
                "ps",
                "--filter",
                stack_filter.as_str(),
                "--filter",
                "label=com.supabase.service=database",
                "--format",
                "{{.ID}}",
            ])
            .output()
            .expect("inspect the verified local database container");
        assert!(
            inventory.status.success(),
            "could not inspect the verified local database container"
        );
        let containers = String::from_utf8(inventory.stdout).expect("container ids are UTF-8");
        let containers = containers.lines().map(str::trim).filter(|line| !line.is_empty()).collect::<Vec<_>>();
        assert_eq!(
            containers.len(),
            1,
            "the verified local stack must own exactly one database container"
        );
        let container = containers[0];
        assert!(
            container.len() >= 12 && container.bytes().all(|byte| byte.is_ascii_hexdigit()),
            "database container id is malformed"
        );
        let mut child = Command::new("docker")
            .args(["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("start local fixture SQL");
        child.stdin.take().expect("fixture SQL stdin").write_all(sql.as_bytes()).expect("write local fixture SQL");
        let output = child.wait_with_output().expect("finish local fixture SQL");
        assert!(
            output.status.success(),
            "local database fixture failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    pub fn service_rows(&self, path: &str) -> Vec<Value> {
        let reply = self.backend().user(&self.service, "GET", path, None, Duration::from_secs(10), None).expect("fixture read transport");
        assert!(reply.ok(), "fixture read {path} failed with HTTP {}", reply.status);
        reply.body.as_array().cloned().unwrap_or_default()
    }

    pub fn seed_job(&self, customer: &User, worker: &User, stage: &str, version: u32) -> SeededJob {
        let (request_id, quote_id, invitation_id, job_id) = (random_uuid(), random_uuid(), random_uuid(), random_uuid());
        let later = kael_durable::util::iso_from_ms((kael_durable::util::now_ms() + 86_400_000) as i64);
        for id in [&request_id, &quote_id, &invitation_id, &job_id, &customer.id, &worker.id] {
            assert!(valid_uuid(id), "fixture identity must be a UUID");
        }
        assert!(
            matches!(
                stage,
                "assigned" | "en_route" | "arrived" | "working" | "paused" | "submitted" | "completed"
            ),
            "fixture job stage must be recognized"
        );
        let sql = format!(
            "begin;
            insert into public.service_requests (id, owner_id, submission_key, description, location)
              values ('{request_id}', '{owner_id}', '{submission_key}', 'Việc thử nghiệm đổi thỏa thuận', 'Quận 7');
            insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by, basis)
              values ('{quote_id}', '{request_id}', 1, 'Phạm vi gốc', 100000, 'VND', '{later}', clock_timestamp(), '{owner_id}', 'local_fixture');
            insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
              values ('{invitation_id}', '{request_id}', '{quote_id}', '{worker_id}', '{later}', 'accepted');
            insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
              values ('{job_id}', '{request_id}', '{quote_id}', '{invitation_id}', '{worker_id}', '{stage}', {version});
            commit;",
            owner_id = customer.id,
            worker_id = worker.id,
            submission_key = random_uuid(),
        );
        self.seed_local_database(&sql);
        SeededJob { request_id, job_id }
    }

    pub fn submitted_job(&self, customer: &User, worker: &User) -> SeededJob {
        let job = self.seed_job(customer, worker, "submitted", 2);
        self.service_insert("service_submissions", &json!({"job_id": job.job_id, "submitted_by": worker.id, "submission_key": random_uuid(), "submitted_from_version": 1, "evidence": "Đã xong phần việc"}));
        job
    }

    pub fn closed_job(&self, customer: &User, worker: &User) -> SeededJob {
        let job = self.seed_job(customer, worker, "completed", 3);
        let decided = kael_durable::util::iso_from_ms(kael_durable::util::now_ms() as i64);
        self.service_insert("service_submissions", &json!({
            "job_id": job.job_id, "submitted_by": worker.id, "submission_key": random_uuid(), "submitted_from_version": 1, "evidence": "Đã xong phần việc",
            "decision": "accepted", "decided_by": customer.id, "decided_at": decided, "decided_from_version": 2,
        }));
        job
    }

    pub fn scoped_job(&self, customer: &User, worker: &User) -> SeededJob {
        let job = self.seed_job(customer, worker, "working", 2);
        self.seed_local_database(&format!(
            "insert into public.service_scope_changes (job_id, proposed_by, proposal_key, proposed_from_version, sequence,
                 old_scope, old_amount_minor, new_scope, new_amount_minor, currency, rationale, basis)
               select j.id, j.worker_id, '{proposal_key}', 1, 1, q.scope, q.amount_minor,
                 'Phạm vi mới', 150000, 'VND', 'Phát sinh vật tư', 'local_fixture'
               from public.service_jobs j join public.service_quotes q on q.id = j.quote_id
               where j.id = '{job_id}';",
            proposal_key = random_uuid(),
            job_id = job.job_id
        ));
        job
    }
}

fn listed_request(request: &Value) -> Value {
    let listing = tool_payloads(request).into_iter().find(|payload| payload["requests"].is_array()).expect("customer_requests result");
    listing["requests"][0].clone()
}

pub fn job_change_step(request: &Value) -> Step {
    let job = listed_request(request)["job"].clone();
    let proposed = kael_durable::util::iso_from_ms((kael_durable::util::now_ms() + 36 * 3_600_000) as i64);
    Step::Tool {
        name: "job_change_request",
        arguments: json!({"task_id": task_id_from(request), "job_id": job["job_id"], "job_version": job["version"], "kind": "reschedule", "proposed_for": proposed, "reason": "Khách bận đột xuất"}),
    }
}

pub fn scope_step(request: &Value) -> Step {
    scope_decision_step(request, "approved")
}

pub fn scope_reject_step(request: &Value) -> Step {
    scope_decision_step(request, "rejected")
}

fn scope_decision_step(request: &Value, decision: &str) -> Step {
    let row = listed_request(request);
    Step::Tool {
        name: "scope_change_decision",
        arguments: json!({"task_id": task_id_from(request), "proposal_id": row["scope_proposal"]["proposal_id"], "job_version": row["job"]["version"], "sequence": row["scope_proposal"]["sequence"], "decision": decision}),
    }
}

pub fn dispute_step(request: &Value) -> Step {
    let row = listed_request(request);
    Step::Tool {
        name: "service_dispute_open",
        arguments: json!({"task_id": task_id_from(request), "submission_id": row["pending_submission"]["submission_id"], "job_version": row["job"]["version"], "reason": "Máy vẫn chưa hoạt động"}),
    }
}

pub fn aftercare_step(request: &Value) -> Step {
    let job = listed_request(request)["job"].clone();
    Step::Tool {
        name: "service_aftercare_open",
        arguments: json!({"task_id": task_id_from(request), "job_id": job["job_id"], "job_version": job["version"], "reason": "Lỗi tái phát sau nghiệm thu"}),
    }
}

pub fn agreed_script(action: fn(&Value) -> Step) -> Vec<Step> {
    vec![
        Step::Tool { name: "customer_requests", arguments: json!({"limit": 5}) },
        Step::Tool { name: "task_create", arguments: json!({"title": "Thay đổi thỏa thuận công việc", "kind": "workflow_action", "status": "running", "note": ""}) },
        Step::Compute(action),
        Step::Text("Mời bạn xác nhận trong ứng dụng."),
    ]
}
