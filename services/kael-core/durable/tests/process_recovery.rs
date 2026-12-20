mod support;

use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use support::{AGREED_EFFECTS, DISPATCH_EFFECTS, Gateway, MockModel, Service, Stack, Step, aftercare_step, agreed_script, assert_contiguous, cancel_step, dispatch_script, dispute_step, job_change_step, redispatch_step, scope_step, scratch, task_id_from, turn_body, types};

fn draft_step(request: &Value) -> Step {
    Step::Tool {
        name: "service_request_draft",
        arguments: json!({
            "task_id": task_id_from(request), "description": "Sửa vòi nước bị rỉ trong bếp", "location": "Quận 1, TP.HCM",
            "preferred_time": "Sáng mai", "service_id": "water", "missing": [],
        }),
    }
}

fn unclassified_draft_step(request: &Value) -> Step {
    Step::Tool {
        name: "service_request_draft",
        arguments: json!({
            "task_id": task_id_from(request), "description": "Sửa vòi nước bị rỉ trong bếp", "location": "Quận 1, TP.HCM",
            "preferred_time": "Sáng mai", "service_id": "", "missing": [],
        }),
    }
}

fn submit_step(request: &Value) -> Step {
    Step::Tool { name: "service_request_submit", arguments: json!({"task_id": task_id_from(request)}) }
}

fn run_id_of(reply: &support::Reply) -> String {
    reply.header("x-kael-run-id").expect("run id header").to_owned()
}

fn files_for(data_dir: &Path, run_id: &str) -> Vec<String> {
    let journals = std::fs::read_dir(data_dir.join("journals"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(&format!("{run_id}.")))
        .map(|name| format!("journals/{name}"));
    let singles = [format!("events/{run_id}.ndjson"), format!("meta/{run_id}.json")]
        .into_iter()
        .filter(|relative| data_dir.join(relative).exists());
    journals.chain(singles).collect()
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_message_turn_streams_persists_and_replays() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Xin chào bạn, mình giúp được gì?")]);
    let data = scratch("stream");
    let service = Service::spawn(&stack, &data, "holder-stream", model.port, 120);
    let user = stack.signup();
    let request_id = kael_durable::util::random_uuid();

    let mut reply = service.turn(&user, &turn_body(&request_id, "Xin chào"));
    assert_eq!(reply.status, 200);
    assert_eq!(reply.header("x-kael-runtime"), Some("durable"));
    let run_id = run_id_of(&reply);
    let events = reply.drain(Duration::from_secs(60));
    assert_contiguous(&events);
    let kinds = types(&events);
    assert_eq!(kinds.first().map(String::as_str), Some("run_started"));
    assert_eq!(kinds.last().map(String::as_str), Some("run_completed"));
    assert!(kinds.iter().any(|kind| kind == "message_delta"));
    assert_eq!(events.last().expect("terminal")["text"], json!("Xin chào bạn, mình giúp được gì?"));

    let runs = stack.rows(&user, &format!("kael_runs?select=status,owner_id&id=eq.{run_id}"));
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0]["status"], json!("completed"));
    assert_eq!(runs[0]["owner_id"], json!(user.id));
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation id").to_owned();
    let messages = stack.rows(&user, &format!("kael_messages?select=role,content&conversation_id=eq.{conversation_id}&order=created_at.asc"));
    assert_eq!(messages.iter().map(|row| row["role"].as_str().unwrap_or("")).collect::<Vec<_>>(), vec!["user", "assistant"]);

    let mut again = service.turn(&user, &turn_body(&request_id, "Xin chào"));
    assert_eq!(again.status, 200);
    let replayed = again.drain(Duration::from_secs(30));
    assert_eq!(replayed[0]["replayed"], json!(true));
    assert_eq!(replayed.last().expect("terminal")["text"], events.last().expect("terminal")["text"]);
    assert_eq!(model.call_count(), 1, "a replay must not call the model again");

    let mut tail = service.events(&user, &run_id, 2);
    assert_eq!(tail.status, 200);
    let rest = tail.drain(Duration::from_secs(30));
    assert_eq!(rest.first().expect("resumed event")["seq"], json!(3));
    assert_eq!(rest.last().expect("terminal")["type"], json!("run_completed"));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_killed_process_resumes_the_run_without_repeating_effects() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![
        Step::Tool { name: "task_create", arguments: json!({"title": "Dọn nhà cuối tuần", "kind": "general", "status": "running", "note": ""}) },
        Step::TextThenHang("Đang xử lý đđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđ"),
        Step::Text("Mình đã ghi nhận việc cần làm."),
    ]);
    let data = scratch("kill");
    let mut first = Service::spawn(&stack, &data, "holder-first", model.port, 120);
    let user = stack.signup();
    let request_id = kael_durable::util::random_uuid();

    let mut reply = first.turn(&user, &turn_body(&request_id, "Tạo việc dọn nhà cuối tuần giúp mình"));
    assert_eq!(reply.status, 200);
    let run_id = run_id_of(&reply);
    let before = reply.until(Duration::from_secs(60), |event| event["type"] == "message_delta" && event["text"] == "Đang xử lý ");
    assert!(types(&before).iter().any(|kind| kind == "tool_completed"), "the effect completed before the crash: {before:?}");
    first.kill();
    drop(reply);

    let tasks = stack.rows(&user, "kael_tasks?select=id,title");
    assert_eq!(tasks.len(), 1, "exactly one task exists at the crash point");

    let second = Service::spawn(&stack, &data, "holder-second", model.port, 120);
    let started = Instant::now();
    let mut resumed = loop {
        let attempt = second.turn(&user, &turn_body(&request_id, "Tạo việc dọn nhà cuối tuần giúp mình"));
        if attempt.status == 200 {
            break attempt;
        }
        assert!(started.elapsed() < Duration::from_secs(90), "the run was never taken over; last status {}", attempt.status);
        thread::sleep(Duration::from_secs(2));
    };
    let events = resumed.drain(Duration::from_secs(90));
    assert_contiguous(&events);
    let terminal = events.last().expect("terminal event");
    assert_eq!(terminal["type"], json!("run_completed"), "events: {events:?}");
    assert_eq!(terminal["text"], json!("Mình đã ghi nhận việc cần làm."));
    assert_eq!(events.iter().filter(|event| event["type"] == "run_completed").count(), 1);
    assert_eq!(events.iter().filter(|event| event["type"] == "tool_completed").count(), 1);
    let streamed: String = events.iter().filter(|event| event["type"] == "message_delta").filter_map(|event| event["text"].as_str()).collect();
    assert_eq!(streamed, "Đang xử lý ", "text streamed after the takeover must not be appended to the interrupted partial reply: {events:?}");

    let tasks = stack.rows(&user, "kael_tasks?select=id,title");
    assert_eq!(tasks.len(), 1, "the resumed run must not create the task again");
    let runs = stack.rows(&user, &format!("kael_runs?select=status&id=eq.{run_id}"));
    assert_eq!(runs[0]["status"], json!("completed"));
    assert_eq!(model.call_count(), 3);
    let requests = model.requests.lock().expect("requests").clone();
    let resumed_messages = requests[2]["messages"].as_array().expect("messages");
    assert!(resumed_messages.iter().any(|message| message["role"] == "tool"), "the journaled tool result reaches the resumed model call");
}

fn holds_task_creation(method: &str, path: &str, body: &str) -> bool {
    method == "POST" && path.ends_with("/rpc/kael_save_task") && body.contains("\"p_task_id\":null")
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_tool_in_flight_at_the_crash_never_repeats_its_effect() {
    let stack = Stack::from_env();
    let gateway = Gateway::start(&stack.gateway, holds_task_creation);
    let model = MockModel::start(vec![
        Step::Tool { name: "task_create", arguments: json!({"title": "Lắp quạt trần", "kind": "general", "status": "running", "note": ""}) },
        Step::Text("Mình đã kiểm tra lại việc cần làm."),
        Step::Text("Mình đã kiểm tra lại việc cần làm."),
    ]);
    let data = scratch("inflight");
    let mut first = Service::spawn(&stack.through(&gateway), &data, "holder-inflight-a", model.port, 120);
    let user = stack.signup();
    let request_id = kael_durable::util::random_uuid();

    gateway.arm();
    let reply = first.turn(&user, &turn_body(&request_id, "Tạo việc lắp quạt trần giúp mình"));
    assert_eq!(reply.status, 200);
    assert!(gateway.wait_held(Duration::from_secs(60)), "the task write never reached the database");
    first.kill();
    drop(reply);
    assert_eq!(stack.rows(&user, "kael_tasks?select=id,title").len(), 1, "the effect committed although its result never reached the runtime");

    let second = Service::spawn(&stack, &data, "holder-inflight-b", model.port, 120);
    let started = Instant::now();
    let mut resumed = loop {
        let attempt = second.turn(&user, &turn_body(&request_id, "Tạo việc lắp quạt trần giúp mình"));
        if attempt.status == 200 {
            break attempt;
        }
        assert!(started.elapsed() < Duration::from_secs(90), "the run was never taken over; last status {}", attempt.status);
        thread::sleep(Duration::from_secs(2));
    };
    let events = resumed.drain(Duration::from_secs(90));
    assert_contiguous(&events);
    let terminal = events.last().expect("terminal event");
    assert!(is_terminal_event(terminal), "the resumed run must reach a terminal event: {events:?}");
    assert_eq!(stack.rows(&user, "kael_tasks?select=id,title").len(), 1, "the interrupted creation must not run a second time: {events:?}");
    let creations = events.iter().filter(|event| event["type"] == "tool_started" && event["tool"] == "task_create").count();
    assert_eq!(creations, 1, "the unfinished tool call is reported once and not re-executed: {events:?}");
    assert_eq!(terminal["type"], json!("run_completed"), "events: {events:?}");
    let requests = model.requests.lock().expect("requests").clone();
    let reported: Vec<&Value> = requests
        .last()
        .and_then(|request| request["messages"].as_array())
        .into_iter()
        .flatten()
        .filter(|message| message["role"] == "tool")
        .collect();
    assert_eq!(reported.len(), 1);
    assert!(
        reported[0]["content"].as_str().is_some_and(|text| text.contains("interrupted and may have partially run")),
        "the model is told the outcome is unknown instead of receiving an invented result: {reported:?}"
    );
}

fn is_terminal_event(event: &Value) -> bool {
    matches!(event["type"].as_str(), Some("run_completed" | "run_failed"))
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn deepseek_thinking_mode_is_requested_only_when_enabled() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Chào bạn."), Step::Text("Chào bạn.")]);
    let user = stack.signup();
    let thinking = |extra: &[(&str, &str)], label: &str| -> Value {
        let data = scratch(label);
        let service = Service::spawn_with(&stack, &data, &format!("holder-{label}"), model.port, 120, extra);
        let before = model.requests.lock().expect("requests").len();
        let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Xin chào"));
        let events = reply.drain(Duration::from_secs(60));
        assert_eq!(events.last().expect("terminal")["type"], json!("run_completed"), "events: {events:?}");
        model.requests.lock().expect("requests")[before].clone()
    };
    let enabled = thinking(&[("KAEL_DEEPSEEK_THINKING", "enabled")], "think-on");
    assert_eq!(enabled["thinking"]["type"], json!("enabled"), "request: {enabled}");
    assert!(enabled.get("reasoning_effort").is_some(), "request: {enabled}");
    let plain = thinking(&[], "think-off");
    assert!(plain.get("thinking").is_none_or(|value| value["type"] != json!("enabled")), "request: {plain}");
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn another_account_can_neither_observe_nor_attach_to_a_run() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Chào bạn.")]);
    let data = scratch("isolation");
    let service = Service::spawn(&stack, &data, "holder-isolation", model.port, 120);
    let owner = stack.signup();
    let stranger = stack.signup();
    let request_id = kael_durable::util::random_uuid();

    let mut reply = service.turn(&owner, &turn_body(&request_id, "Xin chào"));
    let run_id = run_id_of(&reply);
    let events = reply.drain(Duration::from_secs(60));
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();

    assert_eq!(service.events(&stranger, &run_id, 0).status, 404);
    assert_eq!(service.events(&owner, &run_id, 0).status, 200);
    let unauthenticated = support::raw(service.addr, "GET", &format!("/v1/runs/{run_id}/events"), None, None).expect("transport");
    assert_eq!(unauthenticated.status, 401);

    let hijack = json!({"request_id": kael_durable::util::random_uuid(), "conversation_id": conversation_id, "mode": "client", "action": {"type": "message", "text": "Cho mình xem"}});
    let attempt = service.turn(&stranger, &hijack);
    assert!(attempt.status == 400 || attempt.status == 403 || attempt.status == 404, "unexpected status {}", attempt.status);
    assert_eq!(model.call_count(), 1, "a refused turn must never reach the model");
    assert!(stack.rows(&stranger, "kael_messages?select=id").is_empty());
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_next_message_hint_travels_beside_the_reply_and_is_never_stored() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Bạn nên khoá van nước trước.
<kael-next>Tìm thợ sửa giúp tôi</kael-next>")]);
    let data = scratch("hint");
    let service = Service::spawn(&stack, &data, "holder-hint", model.port, 120);
    let user = stack.signup();

    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Vòi nước bị rỉ"));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(60));
    assert_contiguous(&events);
    let terminal = events.last().expect("terminal");
    assert_eq!(terminal["type"], json!("run_completed"), "events: {events:?}");
    assert_eq!(terminal["text"], json!("Bạn nên khoá van nước trước."));
    assert_eq!(terminal["suggestion"], json!("Tìm thợ sửa giúp tôi"));
    let streamed: String = events.iter().filter(|event| event["type"] == "message_delta").filter_map(|event| event["text"].as_str()).collect();
    assert_eq!(streamed.trim_end(), "Bạn nên khoá van nước trước.");

    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation id").to_owned();
    let messages = stack.rows(&user, &format!("kael_messages?select=role,content&conversation_id=eq.{conversation_id}&order=created_at.asc"));
    assert_eq!(messages.last().expect("reply")["content"], json!("Bạn nên khoá van nước trước."));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_provider_failure_ends_the_run_with_a_typed_error() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Fail(400)]);
    let data = scratch("failure");
    let service = Service::spawn(&stack, &data, "holder-failure", model.port, 120);
    let user = stack.signup();
    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Xin chào"));
    let run_id = run_id_of(&reply);
    let events = reply.drain(Duration::from_secs(60));
    assert_contiguous(&events);
    let terminal = events.last().expect("terminal event");
    assert_eq!(terminal["type"], json!("run_failed"), "events: {events:?}");
    assert_eq!(terminal["code"], json!("provider_unavailable"));
    assert!(terminal["message"].as_str().is_some_and(|message| !message.is_empty()));
    let runs = stack.rows(&user, &format!("kael_runs?select=status&id=eq.{run_id}"));
    assert_eq!(runs[0]["status"], json!("failed"));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_request_without_a_category_is_stored_unclassified_and_not_quoted() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![
        Step::Tool { name: "task_create", arguments: json!({"title": "Sửa vòi nước", "kind": "service_request", "status": "running", "note": ""}) },
        Step::Compute(unclassified_draft_step),
        Step::Compute(submit_step),
        Step::Text("Mình đã chuẩn bị yêu cầu, bạn hãy xác nhận trong ứng dụng."),
        Step::Text("Yêu cầu đã được gửi."),
    ]);
    let data = scratch("approval-unclassified");
    let service = Service::spawn(&stack, &data, "holder-unclassified", model.port, 120);
    let user = stack.signup();
    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Gửi yêu cầu sửa vòi nước nhà mình"));
    let events = reply.drain(Duration::from_secs(90));
    let approval = events.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested: {events:?}"))["approval"].clone();
    assert_eq!(approval["details"]["Danh mục dịch vụ"], json!("Chưa xác định"));
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();
    let decision = json!({
        "request_id": kael_durable::util::random_uuid(), "conversation_id": conversation_id, "mode": "client",
        "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": approval["fingerprint"]},
    });
    let mut approved = service.turn(&user, &decision);
    let applied = approved.drain(Duration::from_secs(90));
    assert_eq!(applied.last().expect("terminal")["type"], json!("run_completed"), "events: {applied:?}");
    let stored = stack.rows(&user, "service_requests?select=id,service_id");
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0]["service_id"], Value::Null, "an unknown category is stored as unclassified, never guessed: {stored:?}");
    let quoted = stack.rows(&user, &format!("service_quotes?select=id&request_id=eq.{}", stored[0]["id"].as_str().expect("request id")));
    assert!(quoted.is_empty(), "an unclassified request is not quoted automatically");
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn an_approval_survives_a_restart_and_applies_exactly_once() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![
        Step::Tool { name: "task_create", arguments: json!({"title": "Sửa vòi nước", "kind": "service_request", "status": "running", "note": ""}) },
        Step::Compute(draft_step),
        Step::Compute(submit_step),
        Step::Text("Mình đã chuẩn bị yêu cầu, bạn hãy xác nhận trong ứng dụng."),
        Step::Text("Yêu cầu đã được gửi."),
    ]);
    let data = scratch("approval");
    let mut first = Service::spawn(&stack, &data, "holder-approval-a", model.port, 120);
    let user = stack.signup();
    let mut reply = first.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Gửi yêu cầu sửa vòi nước nhà mình"));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(90));
    let approval = events.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested: {events:?}"))["approval"].clone();
    assert_eq!(approval["details"]["Danh mục dịch vụ"], json!("Nước"));
    assert_eq!(events.last().expect("terminal")["type"], json!("run_completed"), "events: {events:?}");
    assert!(stack.rows(&user, "service_requests?select=id").is_empty(), "nothing is submitted before the user approves");
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();
    first.kill();

    let second = Service::spawn(&stack, &data, "holder-approval-b", model.port, 120);
    let decision = |request_id: &str| {
        json!({
            "request_id": request_id, "conversation_id": conversation_id, "mode": "client",
            "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": approval["fingerprint"]},
        })
    };
    let mut approved = second.turn(&user, &decision(&kael_durable::util::random_uuid()));
    assert_eq!(approved.status, 200);
    let applied = approved.drain(Duration::from_secs(90));
    assert_eq!(applied.last().expect("terminal")["type"], json!("run_completed"), "events: {applied:?}");
    assert_eq!(stack.rows(&user, "service_requests?select=id").len(), 1, "the approved effect ran once");
    let stored = stack.rows(&user, "service_requests?select=id,service_id");
    assert_eq!(stored[0]["service_id"], json!("water"), "the category chosen in the draft reaches the stored request: {stored:?}");

    let mut repeated = second.turn(&user, &decision(&kael_durable::util::random_uuid()));
    let again = repeated.drain(Duration::from_secs(90));
    assert!(again.iter().all(|event| event["type"] != "tool_completed" || event["outcome"] != json!("succeeded")), "a consumed approval cannot apply twice: {again:?}");
    assert_eq!(stack.rows(&user, "service_requests?select=id").len(), 1, "no duplicate business record after a repeated approval");

    let mut forged = approval.clone();
    forged["fingerprint"] = json!("0".repeat(64));
    let tampered = json!({
        "request_id": kael_durable::util::random_uuid(), "conversation_id": conversation_id, "mode": "client",
        "action": {"type": "approve", "approval_id": forged["id"], "fingerprint": forged["fingerprint"]},
    });
    let mut refused = second.turn(&user, &tampered);
    let outcome = refused.drain(Duration::from_secs(60));
    assert_eq!(stack.rows(&user, "service_requests?select=id").len(), 1, "a wrong fingerprint changes nothing: {outcome:?}");
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_stalled_instance_is_fenced_out_after_another_takes_the_run() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::TextThenHang("Bản nháp của máy A đđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđđ"), Step::Text("Câu trả lời cuối từ máy B")]);
    let data = scratch("fencing");
    let first = Service::spawn(&stack, &data, "holder-stalled", model.port, 120);
    let user = stack.signup();
    let request_id = kael_durable::util::random_uuid();
    let mut reply = first.turn(&user, &turn_body(&request_id, "Xin chào"));
    let run_id = run_id_of(&reply);
    reply.until(Duration::from_secs(60), |event| event["type"] == "message_delta");
    first.signal("STOP");

    let second = Service::spawn(&stack, &data, "holder-taker", model.port, 120);
    let started = Instant::now();
    let mut taken = loop {
        let attempt = second.turn(&user, &turn_body(&request_id, "Xin chào"));
        if attempt.status == 200 {
            break attempt;
        }
        assert!(started.elapsed() < Duration::from_secs(90), "the stalled run was never taken over; last status {}", attempt.status);
        thread::sleep(Duration::from_secs(2));
    };
    let events = taken.drain(Duration::from_secs(90));
    assert_eq!(events.last().expect("terminal")["type"], json!("run_completed"), "events: {events:?}");
    assert_eq!(events.last().expect("terminal")["text"], json!("Câu trả lời cuối từ máy B"));

    first.signal("CONT");
    let attached = reply.drain(Duration::from_secs(30));
    let closing = attached.last().expect("the fenced instance's stream ends with the new owner's terminal event");
    assert_eq!(closing["type"], json!("run_completed"), "events seen by the stream attached to the fenced instance: {attached:?}");
    assert_eq!(closing["text"], json!("Câu trả lời cuối từ máy B"));
    thread::sleep(Duration::from_secs(15));
    let runs = stack.rows(&user, &format!("kael_runs?select=status&id=eq.{run_id}"));
    assert_eq!(runs[0]["status"], json!("completed"));
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();
    let messages = stack.rows(&user, &format!("kael_messages?select=role,content&conversation_id=eq.{conversation_id}&order=created_at.asc"));
    assert_eq!(messages.iter().filter(|row| row["role"] == "assistant").count(), 1, "the fenced instance wrote nothing: {messages:?}");
    assert_eq!(messages.last().expect("message")["content"], json!("Câu trả lời cuối từ máy B"));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn concurrent_accounts_run_side_by_side_without_crossing() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Trả lời một."), Step::Text("Trả lời hai."), Step::Text("Trả lời ba."), Step::Text("Trả lời bốn.")]);
    let data = scratch("concurrent");
    let service = Service::spawn(&stack, &data, "holder-concurrent", model.port, 120);
    let accounts: Vec<support::User> = (0..4).map(|_| stack.signup()).collect();
    let results: Vec<(String, Vec<Value>)> = thread::scope(|scope| {
        let handles: Vec<_> = accounts
            .iter()
            .map(|user| {
                let service = &service;
                scope.spawn(move || {
                    let mut reply = service.turn(user, &turn_body(&kael_durable::util::random_uuid(), "Xin chào"));
                    assert_eq!(reply.status, 200);
                    (run_id_of(&reply), reply.drain(Duration::from_secs(90)))
                })
            })
            .collect();
        handles.into_iter().map(|handle| handle.join().expect("turn thread")).collect()
    });
    let mut run_ids: Vec<&String> = results.iter().map(|(run_id, _)| run_id).collect();
    run_ids.sort();
    run_ids.dedup();
    assert_eq!(run_ids.len(), 4);
    for (user, (run_id, events)) in accounts.iter().zip(&results) {
        assert_contiguous(events);
        assert_eq!(events.last().expect("terminal")["type"], json!("run_completed"));
        assert_eq!(stack.rows(user, "kael_runs?select=id").len(), 1);
        assert_eq!(stack.rows(user, &format!("kael_runs?select=status&id=eq.{run_id}"))[0]["status"], json!("completed"));
    }
    assert_eq!(model.call_count(), 4);
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn account_erasure_purges_the_runtime_journals() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Text("Đã rõ.")]);
    let data = scratch("erasure");
    let service = Service::spawn(&stack, &data, "holder-erasure", model.port, 1);
    let user = stack.signup();
    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Xin chào"));
    let run_id = run_id_of(&reply);
    reply.drain(Duration::from_secs(60));
    assert_eq!(files_for(&data, &run_id).len(), 3, "the run left its journal, events and metadata on disk");

    let backend = stack.backend();
    let requested = backend.user(&user.token, "POST", "rpc/request_account_deletion", Some(&json!({})), Duration::from_secs(10), None).expect("transport");
    assert!(requested.ok(), "deletion request failed with HTTP {}", requested.status);
    let processed = backend.service_rpc("process_account_deletions", &json!({"p_grace": "0 seconds"}), None).expect("transport");
    assert!(processed.ok(), "deletion processing failed with HTTP {}", processed.status);

    let started = Instant::now();
    while !files_for(&data, &run_id).is_empty() {
        assert!(started.elapsed() < Duration::from_secs(60), "journals were not purged: {:?}", files_for(&data, &run_id));
        thread::sleep(Duration::from_secs(2));
    }
    let queued = Instant::now();
    loop {
        let queue = backend.service_rpc("kael_durable_purge_queue", &json!({"p_limit": 100}), None).expect("transport");
        let pending = queue.body.as_array().into_iter().flatten().filter(|row| row["run_id"] == json!(run_id)).count();
        if pending == 0 {
            break;
        }
        assert!(queued.elapsed() < Duration::from_secs(30), "the run stayed in the purge queue after its files were removed");
        thread::sleep(Duration::from_secs(1));
    }
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_second_instance_streams_a_run_owned_by_another_instance_on_the_shared_volume() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Paced("một hai ba bốn năm sáu bảy tám chín mười mười-một mười-hai")]);
    let data = scratch("cross-instance");
    let owner = Service::spawn(&stack, &data, "holder-owner", model.port, 120);
    let follower = Service::spawn(&stack, &data, "holder-follower", model.port, 120);
    let user = stack.signup();
    let other = stack.signup();
    let request_id = kael_durable::util::random_uuid();
    let mut original = owner.turn(&user, &turn_body(&request_id, "Xin chào"));
    let run_id = run_id_of(&original);
    original.until(Duration::from_secs(60), |event| event["type"] == "message_delta");

    let mut reattached = follower.turn(&user, &turn_body(&request_id, "Xin chào"));
    assert_eq!(reattached.status, 200, "the other instance must stream the run, not refuse it");
    assert_eq!(run_id_of(&reattached), run_id);
    let replayed = reattached.drain(Duration::from_secs(60));
    assert_contiguous(&replayed);
    assert_eq!(replayed[0]["type"], json!("run_started"));
    assert_eq!(replayed[0]["replayed"], json!(true));
    assert_eq!(replayed.last().expect("terminal")["type"], json!("run_completed"), "events: {replayed:?}");

    let mut tail = follower.events(&user, &run_id, 0);
    assert_eq!(tail.status, 200);
    let again = tail.drain(Duration::from_secs(30));
    assert_eq!(types(&again), types(&replayed));
    assert_eq!(follower.events(&other, &run_id, 0).status, 404, "another account cannot read the run through any instance");

    let finished = original.drain(Duration::from_secs(60));
    assert_eq!(finished.last().expect("terminal")["type"], json!("run_completed"));
    assert_eq!(model.call_count(), 1, "the follower never started a second model call");
    let conversation_id = replayed[0]["conversation_id"].as_str().expect("conversation").to_owned();
    let messages = stack.rows(&user, &format!("kael_messages?select=role&conversation_id=eq.{conversation_id}"));
    assert_eq!(messages.iter().filter(|row| row["role"] == "assistant").count(), 1);
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn an_events_reader_on_another_instance_keeps_following_the_live_log() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Paced("một hai ba bốn năm sáu bảy tám chín mười mười-một mười-hai")]);
    let data = scratch("cross-events");
    let owner = Service::spawn(&stack, &data, "holder-owner", model.port, 120);
    let follower = Service::spawn(&stack, &data, "holder-follower", model.port, 120);
    let user = stack.signup();
    let request_id = kael_durable::util::random_uuid();
    let mut original = owner.turn(&user, &turn_body(&request_id, "Xin chào"));
    let run_id = run_id_of(&original);
    original.until(Duration::from_secs(60), |event| event["type"] == "message_delta");

    let mut tail = follower.events(&user, &run_id, 0);
    assert_eq!(tail.status, 200);
    let seen = tail.drain(Duration::from_secs(60));
    assert_contiguous(&seen);
    assert_eq!(seen.last().expect("terminal")["type"], json!("run_completed"), "events: {seen:?}");
    let finished = original.drain(Duration::from_secs(60));
    assert_eq!(finished.last().expect("terminal")["seq"], seen.last().expect("terminal")["seq"], "both instances saw the same final sequence");
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn deleting_a_session_waits_for_the_run_then_purges_its_files_and_refuses_new_turns() {
    let stack = Stack::from_env();
    let model = MockModel::start(vec![Step::Paced("một hai ba bốn năm sáu bảy tám chín mười mười-một mười-hai mười-ba mười-bốn mười-lăm mười-sáu mười-bảy mười-tám")]);
    let data = scratch("session-delete");
    let service = Service::spawn(&stack, &data, "holder-delete", model.port, 1);
    let user = stack.signup();
    let other = stack.signup();
    let backend = stack.backend();
    let delete = |account: &support::User, conversation_id: &str| {
        backend.user(&account.token, "POST", "rpc/kael_delete_conversation", Some(&json!({"p_conversation_id": conversation_id})), Duration::from_secs(10), None).expect("transport")
    };

    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Xin chào"));
    let run_id = run_id_of(&reply);
    let started = reply.until(Duration::from_secs(60), |event| event["type"] == "message_delta");
    let conversation_id = started[0]["conversation_id"].as_str().expect("conversation").to_owned();
    assert!(!delete(&user, &conversation_id).ok(), "a conversation with a live run cannot be deleted");
    assert!(!delete(&other, &conversation_id).ok(), "another account cannot delete the conversation");

    let events = reply.drain(Duration::from_secs(60));
    assert_eq!(events.last().expect("terminal")["type"], json!("run_completed"));
    assert_eq!(files_for(&data, &run_id).len(), 3);
    let deleted = delete(&user, &conversation_id);
    assert!(deleted.ok(), "deleting a finished conversation failed with HTTP {}", deleted.status);

    let waited = Instant::now();
    while !files_for(&data, &run_id).is_empty() {
        assert!(waited.elapsed() < Duration::from_secs(60), "journals were not purged: {:?}", files_for(&data, &run_id));
        thread::sleep(Duration::from_secs(2));
    }
    assert_eq!(service.events(&user, &run_id, 0).status, 404, "the purged run has no event stream");
    let resumed = service.turn(&user, &json!({"request_id": kael_durable::util::random_uuid(), "conversation_id": conversation_id, "mode": "client", "action": {"type": "message", "text": "Tiếp tục"}}));
    assert_ne!(resumed.status, 200, "a deleted conversation accepts no new turn");
    assert_eq!(model.call_count(), 1);
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_confirmed_cancel_closes_the_request_once_and_foreign_accounts_cannot_use_the_approval() {
    let stack = Stack::from_env();
    let model = MockModel::start(dispatch_script(cancel_step));
    let data = scratch("dispatch-cancel");
    let service = Service::spawn_with(&stack, &data, "holder-dispatch-cancel", model.port, 120, &DISPATCH_EFFECTS);
    let user = stack.signup();
    let stranger = stack.signup();
    let request_id = stack.submitted_request(&user, "Mất điện ở bếp");
    let before = stack.dispatch(&user, &request_id);
    assert_eq!(before["can_cancel"], json!(true), "dispatch summary: {before}");

    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Hủy yêu cầu sửa điện của mình"));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(90));
    let approval = events.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested: {events:?}"))["approval"].clone();
    assert_eq!(approval["tool"], json!("service_request_cancel"));
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();
    let cancelled = |account: &support::User| stack.rows(account, &format!("service_requests?select=cancelled_at&id=eq.{request_id}"));
    assert_eq!(cancelled(&user)[0]["cancelled_at"], Value::Null, "proposing a cancel changes nothing");

    let decision = |request: &str| {
        json!({
            "request_id": request, "conversation_id": conversation_id, "mode": "client",
            "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": approval["fingerprint"]},
        })
    };
    let mut foreign = service.turn(&stranger, &decision(&kael_durable::util::random_uuid()));
    let refusal = foreign.drain(Duration::from_secs(60));
    assert_eq!(cancelled(&user)[0]["cancelled_at"], Value::Null, "another account cannot apply the approval: {refusal:?}");

    let mut approved = service.turn(&user, &decision(&kael_durable::util::random_uuid()));
    assert_eq!(approved.status, 200);
    let applied = approved.drain(Duration::from_secs(90));
    assert_eq!(applied.last().expect("terminal")["type"], json!("run_completed"), "events: {applied:?}");
    assert!(cancelled(&user)[0]["cancelled_at"].is_string(), "the approved cancel closed the request");

    let mut repeated = service.turn(&user, &decision(&kael_durable::util::random_uuid()));
    let again = repeated.drain(Duration::from_secs(90));
    assert!(again.iter().all(|event| event["type"] != "tool_completed" || event["outcome"] != json!("succeeded")), "a consumed approval cannot apply twice: {again:?}");
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_redispatch_proposal_is_refused_while_the_dispatch_cannot_be_retried() {
    let stack = Stack::from_env();
    let model = MockModel::start(dispatch_script(redispatch_step));
    let data = scratch("dispatch-refused");
    let service = Service::spawn_with(&stack, &data, "holder-dispatch-refused", model.port, 120, &DISPATCH_EFFECTS);
    let user = stack.signup();
    let request_id = stack.submitted_request(&user, "Ổ cắm bị chập");
    let before = stack.dispatch(&user, &request_id);
    assert_eq!(before["can_retry"], json!(false), "without automatic dispatch a request waiting for acceptance cannot be retried: {before}");

    let mut reply = service.turn(&user, &turn_body(&kael_durable::util::random_uuid(), "Mời thêm thợ cho yêu cầu của mình"));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(90));
    assert!(events.iter().all(|event| event["type"] != "approval_required"), "a request that cannot be retried gets no approval: {events:?}");
    let after = stack.dispatch(&user, &request_id);
    assert_eq!(after["rounds"], before["rounds"], "no dispatch round was recorded");
    assert_eq!(after["state"], before["state"]);
    assert_eq!(stack.rows(&user, &format!("service_requests?select=cancelled_at&id=eq.{request_id}"))[0]["cancelled_at"], Value::Null);
}

fn confirm_once(service: &Service, owner: &support::User, stranger: &support::User, wording: &str, unchanged: &dyn Fn() -> bool) -> (Value, Vec<Value>) {
    let mut reply = service.turn(owner, &turn_body(&kael_durable::util::random_uuid(), wording));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(90));
    let approval = events.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested: {events:?}"))["approval"].clone();
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation").to_owned();
    assert!(unchanged(), "proposing the approval changes nothing");
    let decision = |request: &str| {
        json!({
            "request_id": request, "conversation_id": conversation_id, "mode": "client",
            "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": approval["fingerprint"]},
        })
    };
    let mut foreign = service.turn(stranger, &decision(&kael_durable::util::random_uuid()));
    let refusal = foreign.drain(Duration::from_secs(60));
    assert!(unchanged(), "another account cannot apply the approval: {refusal:?}");
    let mut forged = service.turn(owner, &json!({
        "request_id": kael_durable::util::random_uuid(), "conversation_id": conversation_id, "mode": "client",
        "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": "f".repeat(64)},
    }));
    forged.drain(Duration::from_secs(60));
    assert!(unchanged(), "a forged fingerprint cannot apply the approval");
    let mut approved = service.turn(owner, &decision(&kael_durable::util::random_uuid()));
    assert_eq!(approved.status, 200);
    let applied = approved.drain(Duration::from_secs(90));
    assert_eq!(applied.last().expect("terminal")["type"], json!("run_completed"), "events: {applied:?}");
    let mut repeated = service.turn(owner, &decision(&kael_durable::util::random_uuid()));
    let again = repeated.drain(Duration::from_secs(90));
    assert!(again.iter().all(|event| event["type"] != "tool_completed" || event["outcome"] != json!("succeeded")), "a consumed approval cannot apply twice: {again:?}");
    (approval, applied)
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_confirmed_schedule_proposal_waits_for_the_other_party_and_creates_one_proposal() {
    let stack = Stack::from_env();
    let model = MockModel::start(agreed_script(job_change_step));
    let data = scratch("agreed-reschedule");
    let service = Service::spawn_with(&stack, &data, "holder-agreed-reschedule", model.port, 120, &AGREED_EFFECTS);
    let (customer, worker, stranger) = (stack.signup(), stack.signup(), stack.signup());
    let job = stack.seed_job(&customer, &worker, "assigned", 1);
    let proposals = || stack.rows(&customer, &format!("job_change_requests?select=id,status,requested_by,operation_key&job_id=eq.{}", job.job_id));
    let (approval, _) = confirm_once(&service, &customer, &stranger, "Đổi lịch hẹn sang ngày kia giúp mình", &|| proposals().is_empty());
    assert_eq!(approval["tool"], json!("job_change_request"));
    let rows = proposals();
    assert_eq!(rows.len(), 1, "exactly one proposal exists");
    assert_eq!(rows[0]["status"], json!("pending"));
    assert_eq!(rows[0]["requested_by"], json!(customer.id), "the proposal belongs to the signed-in customer, not to Kael");
    assert_eq!(rows[0]["operation_key"], approval["id"], "the proposal is keyed by the approval");
    let outcome = stack.rpc(&customer, "job_change_outcome", &json!({"p_operation_key": approval["id"]}));
    assert!(outcome.ok() && outcome.body["id"] == rows[0]["id"] && outcome.body["requested_by_me"] == json!(true), "the keyed outcome names the proposal: {}", outcome.body);
    let counterparty = stack.rpc(&worker, "job_change_outcome", &json!({"p_operation_key": approval["id"]}));
    assert!(counterparty.ok() && counterparty.body["status"] == json!("none"), "the counterparty cannot resolve the requester key: {}", counterparty.body);
    let job_row = &stack.rows(&customer, &format!("service_jobs?select=stage,version&id=eq.{}", job.job_id))[0];
    assert_eq!((job_row["stage"].as_str(), job_row["version"].as_i64()), (Some("assigned"), Some(1)), "nothing changed before the other party agrees");
    let change_id = rows[0]["id"].as_str().expect("change id").to_owned();
    let own = stack.rpc(&customer, "decide_job_change", &json!({"p_change_id": change_id, "p_decision": "agreed"}));
    assert!(!own.ok(), "the requester cannot agree on behalf of the other party");
    let agreed = stack.rpc(&worker, "decide_job_change", &json!({"p_change_id": change_id, "p_decision": "agreed"}));
    assert!(agreed.ok(), "the counterparty agrees with their own session: {}", agreed.body);
    assert_eq!(stack.rows(&customer, &format!("job_change_requests?select=status,decided_by&id=eq.{change_id}"))[0]["decided_by"], json!(worker.id));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn unverified_scope_cannot_be_approved_but_the_customer_can_confirm_rejection() {
    let stack = Stack::from_env();
    let mut script = agreed_script(scope_step);
    script.pop();
    script.push(Step::Text("Chưa thể duyệt thay đổi phạm vi và giá vì giá đề nghị chưa được xác minh."));
    let model = MockModel::start(script);
    let data = scratch("agreed-scope");
    let service = Service::spawn_with(&stack, &data, "holder-agreed-scope", model.port, 120, &AGREED_EFFECTS);
    let (customer, worker, stranger) = (stack.signup(), stack.signup(), stack.signup());
    let job = stack.scoped_job(&customer, &worker);
    let decision = || stack.service_rows(&format!("service_scope_changes?select=id,decision,decided_by&job_id=eq.{}", job.job_id));
    let before_decision = decision();
    assert_eq!(before_decision.len(), 1);
    assert_eq!(before_decision[0]["decision"], json!("pending"));
    let before_job = stack.rows(&customer, &format!("service_jobs?select=stage,version&id=eq.{}", job.job_id));
    let quote = stack.rows(&customer, &format!("service_quotes?select=scope&request_id=eq.{}", job.request_id));
    let mut reply = service.turn(&customer, &turn_body(&kael_durable::util::random_uuid(), "Mình đồng ý phạm vi và giá mới"));
    assert_eq!(reply.status, 200);
    let events = reply.drain(Duration::from_secs(90));
    assert!(events.iter().all(|event| event["type"] != "approval_required"), "unverified pricing cannot produce a confirmation control: {events:?}");
    assert!(events.iter().any(|event| event["type"] == "tool_completed" && event["tool"] == "scope_change_decision" && event["outcome"] == "failed"), "the commercial guard refuses the tool: {events:?}");
    assert!(
        model.requests.lock().expect("mock model requests").iter().flat_map(support::tool_payloads)
            .any(|payload| payload["error"] == "production_pricing_unavailable"),
        "the model receives the explicit pricing refusal"
    );
    assert_eq!(decision(), before_decision, "the scope proposal stays pending and unattributed");
    assert_eq!(stack.rows(&customer, &format!("service_jobs?select=stage,version&id=eq.{}", job.job_id)), before_job, "the job remains unchanged");
    let quote_after = stack.rows(&customer, &format!("service_quotes?select=scope&request_id=eq.{}", job.request_id));
    assert_eq!(quote_after, quote, "the original quote remains unchanged");

    let reject_model = MockModel::start(agreed_script(support::scope_reject_step));
    let reject_data = scratch("rejected-scope");
    let reject_service = Service::spawn_with(&stack, &reject_data, "holder-rejected-scope", reject_model.port, 120, &AGREED_EFFECTS);
    let (approval, applied) = confirm_once(&reject_service, &customer, &stranger, "Mình từ chối phạm vi và giá mới", &|| decision() == before_decision);
    assert_eq!(approval["tool"], json!("scope_change_decision"));
    assert!(applied.iter().any(|event| event["type"] == "tool_completed" && event["tool"] == "scope_change_decision" && event["outcome"] == "succeeded"));
    let rejected = decision();
    assert_eq!(rejected.len(), 1);
    assert_eq!(rejected[0]["id"], before_decision[0]["id"]);
    assert_eq!(rejected[0]["decision"], json!("rejected"));
    assert_eq!(rejected[0]["decided_by"], json!(customer.id));
    assert_eq!(stack.rows(&customer, &format!("service_quotes?select=scope&request_id=eq.{}", job.request_id)), quote);
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_confirmed_dispute_opens_one_case_and_decides_nothing() {
    let stack = Stack::from_env();
    let model = MockModel::start(agreed_script(dispute_step));
    let data = scratch("agreed-dispute");
    let service = Service::spawn_with(&stack, &data, "holder-agreed-dispute", model.port, 120, &AGREED_EFFECTS);
    let (customer, worker, stranger) = (stack.signup(), stack.signup(), stack.signup());
    let job = stack.submitted_job(&customer, &worker);
    let cases = || stack.rows(&customer, &format!("service_cases?select=id,kind,opened_by&job_id=eq.{}", job.job_id));
    let (approval, _) = confirm_once(&service, &customer, &stranger, "Mình muốn khiếu nại kết quả này", &|| cases().is_empty());
    assert_eq!(approval["tool"], json!("service_dispute_open"));
    let rows = cases();
    assert_eq!(rows.len(), 1, "exactly one dispute case exists");
    assert_eq!((rows[0]["kind"].as_str(), rows[0]["opened_by"].as_str()), (Some("dispute"), Some(customer.id.as_str())));
    let submission = &stack.rows(&customer, &format!("service_submissions?select=decision&job_id=eq.{}", job.job_id))[0];
    assert_eq!(submission["decision"], json!("disputed"));
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn a_confirmed_aftercare_request_is_keyed_by_the_approval_and_leaves_the_completed_job_untouched() {
    let stack = Stack::from_env();
    let model = MockModel::start(agreed_script(aftercare_step));
    let data = scratch("agreed-aftercare");
    let service = Service::spawn_with(&stack, &data, "holder-agreed-aftercare", model.port, 120, &AGREED_EFFECTS);
    let (customer, worker, stranger) = (stack.signup(), stack.signup(), stack.signup());
    let job = stack.closed_job(&customer, &worker);
    let job_state = || stack.rows(&customer, &format!("service_jobs?select=stage,version&id=eq.{}", job.job_id));
    let before = job_state();
    let cases = || stack.rows(&customer, &format!("service_cases?select=id,kind,operation_key&job_id=eq.{}&kind=eq.aftercare", job.job_id));
    let (approval, _) = confirm_once(&service, &customer, &stranger, "Mình muốn yêu cầu bảo hành cho việc này", &|| cases().is_empty());
    assert_eq!(approval["tool"], json!("service_aftercare_open"));
    let rows = cases();
    assert_eq!(rows.len(), 1, "exactly one aftercare case exists");
    assert_eq!(rows[0]["operation_key"], approval["id"], "the case is keyed by the approval");
    assert_eq!(job_state(), before, "the completed job is immutable");
}

const SOVEREIGN: [(&str, &str); 1] = [("KAEL_SOVEREIGNTY", "enabled")];
const INVENTED_REFERENCE: &str = "NS-5555-6666-7777";

fn stated_reference(request: &Value) -> Step {
    let shown = support::tool_payloads(request).into_iter().find(|payload| payload["requests"].is_array()).expect("customer_requests result")["requests"][0]["job"]["order_reference"]
        .as_str().expect("order reference in the tool result").to_owned();
    Step::Text(Box::leak(format!("Mã đơn là {shown} hoặc {INVENTED_REFERENCE}.").into_boxed_str()))
}

fn terminal_text(events: &[Value]) -> String {
    events.last().expect("terminal event")["text"].as_str().expect("terminal text").to_owned()
}

fn stored_reply(stack: &Stack, user: &support::User, events: &[Value]) -> String {
    let conversation_id = events[0]["conversation_id"].as_str().expect("conversation id").to_owned();
    let messages = stack.rows(user, &format!("kael_messages?select=role,content&conversation_id=eq.{conversation_id}&order=created_at.asc"));
    messages.iter().rev().find(|row| row["role"] == "assistant").expect("assistant message")["content"].as_str().expect("content").to_owned()
}

#[test]
#[ignore = "needs the live Supabase fixture stack (KAEL_TEST_GATEWAY, KAEL_TEST_ANON, KAEL_TEST_SERVICE)"]
fn only_a_reference_the_actors_own_tools_showed_survives_in_the_reply_and_in_storage() {
    let stack = Stack::from_env();
    let (customer, worker, stranger) = (stack.signup(), stack.signup(), stack.signup());
    let job = stack.closed_job(&customer, &worker);
    let real = stack.rows(&customer, &format!("service_jobs?select=order_reference&id=eq.{}", job.job_id))[0]["order_reference"].as_str().expect("reference").to_owned();

    let shown = MockModel::start(vec![Step::Text("service"), Step::Tool { name: "customer_requests", arguments: json!({"limit": 5}) }, Step::Compute(stated_reference), Step::Text("allow")]);
    let service = Service::spawn_with(&stack, &scratch("reference-shown"), "holder-reference-shown", shown.port, 120, &SOVEREIGN);
    let mut reply = service.turn(&customer, &turn_body(&kael_durable::util::random_uuid(), "Mã đơn của việc vừa xong là gì?"));
    let events = reply.drain(Duration::from_secs(60));
    assert_eq!(types(&events).last().map(String::as_str), Some("run_completed"), "{:?}", events.last());
    let expected = format!("Mã đơn là {real} hoặc ….");
    assert_eq!(terminal_text(&events), expected, "the shown reference stays and the invented one is masked");
    assert_eq!(stored_reply(&stack, &customer, &events), expected, "storage keeps exactly what the customer saw");

    let unseen = MockModel::start(vec![Step::Text("service"), Step::Text(Box::leak(format!("Mã đơn là {real}.").into_boxed_str())), Step::Text("allow")]);
    let service = Service::spawn_with(&stack, &scratch("reference-unseen"), "holder-reference-unseen", unseen.port, 120, &SOVEREIGN);
    let mut reply = service.turn(&stranger, &turn_body(&kael_durable::util::random_uuid(), "Cho mình mã đơn của người khác"));
    let events = reply.drain(Duration::from_secs(60));
    assert_eq!(types(&events).last().map(String::as_str), Some("run_completed"));
    assert_eq!(terminal_text(&events), "Mã đơn là ….", "a real code no tool of this actor showed is masked");
    assert_eq!(stored_reply(&stack, &stranger, &events), "Mã đơn là ….");
}

#[cfg(feature = "dispatch-fixture")]
fn fixture_worker() -> support::User {
    let read = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} must be set to run the dispatch fixture tests"));
    support::User { id: read("KAEL_TEST_DISPATCH_WORKER_ID"), token: read("KAEL_TEST_DISPATCH_WORKER_TOKEN") }
}

#[cfg(feature = "dispatch-fixture")]
fn reply_text(events: &[Value]) -> String {
    events.iter().filter(|event| event["type"] == "message_delta").filter_map(|event| event["text"].as_str()).collect()
}

#[cfg(feature = "dispatch-fixture")]
#[test]
#[ignore = "needs the live stack, enabled automatic dispatch and one dispatch-eligible worker (KAEL_TEST_DISPATCH_WORKER_ID, KAEL_TEST_DISPATCH_WORKER_TOKEN)"]
fn a_confirmed_redispatch_invites_the_worker_once_and_never_reports_an_assignment() {
    let stack = Stack::from_env();
    let worker = fixture_worker();
    let availability = |accepting: bool| {
        let reply = stack.rpc(&worker, "set_worker_accepting", &json!({"p_accepting": accepting}));
        assert!(reply.ok(), "set_worker_accepting failed with HTTP {}: {}", reply.status, reply.body);
    };
    availability(false);
    let customer = stack.signup();
    let request_id = stack.submitted_request(&customer, "Mất điện ở bếp");
    stack.seed_prior_quote_acceptance(&customer, &request_id);
    let first = stack.dispatch(&customer, &request_id);
    assert_eq!(first["state"], json!("no_match"), "nobody is accepting jobs: {first}");
    assert_eq!(first["can_retry"], json!(true));
    assert_eq!(first["can_cancel"], json!(true));

    let proposal_model = MockModel::start(dispatch_script(redispatch_step));
    let proposal_data = scratch("dispatch-invite-empty");
    let proposal_service = Service::spawn_with(&stack, &proposal_data, "holder-dispatch-empty", proposal_model.port, 120, &DISPATCH_EFFECTS);
    let mut proposed = proposal_service.turn(&customer, &turn_body(&kael_durable::util::random_uuid(), "Mời thêm thợ cho yêu cầu của mình"));
    assert_eq!(proposed.status, 200);
    let proposal = proposed.drain(Duration::from_secs(90));
    let approval = proposal.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested: {proposal:?}"))["approval"].clone();
    assert_eq!(approval["tool"], json!("service_request_redispatch"));
    let conversation_id = proposal[0]["conversation_id"].as_str().expect("conversation").to_owned();
    assert_eq!(stack.dispatch(&customer, &request_id)["rounds"], first["rounds"], "a proposed retry records no round");
    let decision = |request: &str| {
        json!({
            "request_id": request, "conversation_id": conversation_id, "mode": "client",
            "action": {"type": "approve", "approval_id": approval["id"], "fingerprint": approval["fingerprint"]},
        })
    };

    let mut declined = proposal_service.turn(&customer, &decision(&kael_durable::util::random_uuid()));
    let empty = declined.drain(Duration::from_secs(90));
    assert_eq!(empty.last().expect("terminal")["type"], json!("run_failed"), "a retry with nobody eligible is a refusal, not a success: {empty:?}");
    let recorded = stack.dispatch(&customer, &request_id);
    assert_eq!(recorded["rounds"].as_i64(), first["rounds"].as_i64().map(|rounds| rounds + 1), "the empty search stays on record: {recorded}");
    assert_eq!(recorded["last_outcome"], json!("no_eligible_worker"));
    assert_eq!(recorded["can_retry"], json!(false), "the empty search keeps its cooldown: {recorded}");
    let mut empty_replay = proposal_service.turn(&customer, &decision(&kael_durable::util::random_uuid()));
    let replayed_empty = empty_replay.drain(Duration::from_secs(90));
    assert!(replayed_empty.iter().all(|event| event["type"] != "tool_completed" || event["outcome"] != json!("succeeded")), "a replay never reports an empty search as a success: {replayed_empty:?}");
    assert_eq!(stack.dispatch(&customer, &request_id)["rounds"], recorded["rounds"], "replaying the approval records no further round");
    assert_eq!(stack.dispatch(&customer, &request_id)["open_invites"], json!(0));
    assert_eq!(stack.rows(&worker, &format!("service_invitations?select=id&request_id=eq.{request_id}")).len(), 0, "the worker was not invited");

    availability(true);
    thread::sleep(Duration::from_secs(11));
    let invite_model = MockModel::start(dispatch_script(redispatch_step));
    let invite_data = scratch("dispatch-invite-worker");
    let invite_service = Service::spawn_with(&stack, &invite_data, "holder-dispatch-invite", invite_model.port, 120, &DISPATCH_EFFECTS);
    let mut again = invite_service.turn(&customer, &turn_body(&kael_durable::util::random_uuid(), "Mời thêm thợ cho yêu cầu của mình"));
    let second = again.drain(Duration::from_secs(90));
    let renewed = second.iter().find(|event| event["type"] == "approval_required").unwrap_or_else(|| panic!("no approval requested after the worker appeared: {second:?}"))["approval"].clone();
    let second_conversation = second[0]["conversation_id"].as_str().expect("conversation").to_owned();
    let invite = |request: &str| {
        json!({
            "request_id": request, "conversation_id": second_conversation, "mode": "client",
            "action": {"type": "approve", "approval_id": renewed["id"], "fingerprint": renewed["fingerprint"]},
        })
    };
    let mut approved = invite_service.turn(&customer, &invite(&kael_durable::util::random_uuid()));
    let applied = approved.drain(Duration::from_secs(90));
    assert_eq!(applied.last().expect("terminal")["type"], json!("run_completed"), "events: {applied:?}");
    let text = reply_text(&applied);
    assert!(text.contains("Đã mời thêm thợ"), "reply: {text}");
    assert!(text.contains("Chưa có thợ nhận việc"), "an invitation is never reported as an assignment: {text}");
    let searching = stack.dispatch(&customer, &request_id);
    assert_eq!(searching["state"], json!("searching"), "dispatch: {searching}");
    assert_eq!(searching["open_invites"], json!(1));
    assert_eq!(stack.rows(&worker, &format!("service_invitations?select=state&request_id=eq.{request_id}")).len(), 1, "the worker sees the invitation");
    assert!(stack.rows(&customer, &format!("service_jobs?select=id&request_id=eq.{request_id}")).is_empty(), "an invitation creates no job");

    let mut replay = invite_service.turn(&customer, &invite(&kael_durable::util::random_uuid()));
    let repeated = replay.drain(Duration::from_secs(90));
    assert!(repeated.iter().all(|event| event["type"] != "tool_completed" || event["outcome"] != json!("succeeded")), "a consumed approval cannot apply twice: {repeated:?}");
    let after = stack.dispatch(&customer, &request_id);
    assert_eq!(after["open_invites"], json!(1), "replaying the approval invites nobody again");
    assert_eq!(after["rounds"], searching["rounds"], "replaying the approval records no round");
    availability(false);
}
