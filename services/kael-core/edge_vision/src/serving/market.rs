use std::cell::RefCell;

use serde_json::{Value, json};

use super::aids::{Ledger, TECHNICAL_WAIT_MS};
use super::executor::{Execution, Trouble, draft_progress, id_of, merge};
use super::host::{Halt, elapsed, mono, uuid, wall_ms};
use super::runtime::{Outcome, PhotoAnswer, Session};
use super::store::Fault;
use super::text::{clip, fingerprint, text_or, units, words};
use super::tools;
use crate::domain_contract::{CLARIFY, OUTPUT_POLICY, allows_reply};

const RESEARCH_ATTEMPTS: usize = 3;
const CLAIM_TOKENS: u64 = 1100;
const UNSEARCHED: &str = "Kael chưa thực hiện lượt tìm giá mới cho yêu cầu này. Phạm vi đã lưu vẫn được giữ. Chưa có căn cứ để đề xuất một mức giá.";
pub const PRICE_SENT: &str = "Báo giá cho yêu cầu vừa gửi";
const UNPRICED_SENT: &str = "Kael chưa tự tính được giá cho việc này nên chưa có báo giá. Bạn nhắn \"báo giá\" kèm loại việc và số lượng để Kael tra lại, hoặc nhắn \"hủy yêu cầu\" nếu không muốn chờ.";
const UNCONFIRMED: &str = "Kael chưa tra xong giá cho việc này. Thông tin của bạn vẫn được giữ, chưa có báo giá hay lịch hẹn. Bạn nhắn \"tra lại giá\" sau ít phút để mình thử lại.";
const CONFIRMED_SCOPE: &str = "confirmed_market_scope";
const STALE_RECOVERY: [&str; 5] = ["fresh_evidence_required", "proposal_unavailable", "stale_evidence", "evidence_unavailable", "insufficient_comparables"];
const PRICED: [&str; 3] = ["service_request_submit", "price_estimate_preview", "price_proposal_prepare"];

struct Recovery {
    result: Value,
    outcome: &'static str,
    content: Value,
}

fn outcome_of(value: &Value) -> &'static str {
    match value.as_str() { Some("succeeded") => "succeeded", Some("denied") => "denied", Some("failed") => "failed", Some("unavailable") => "unavailable", _ => "uncertain" }
}

fn texts(value: &Value) -> Vec<String> {
    value.as_array().into_iter().flatten().map(words).collect()
}

fn list(value: &Value) -> Vec<Value> {
    value.as_array().cloned().unwrap_or_default()
}

fn insufficient(reason: &str) -> Execution {
    Execution { outcome: "unavailable", content: json!({"kind": "insufficient", "error": reason, "binding": false}), task: None }
}

fn unrepeated(error: &str) -> Execution {
    Execution { outcome: "denied", content: json!({"error": error, "notice": "Do not repeat this question. Continue with what is known."}), task: None }
}

impl Session {
    pub async fn answer_photos(&self, answer: &PhotoAnswer) -> Result<Result<String, Outcome>, Fault> {
        if self.sovereign.is_none() { return Ok(Err(self.fail("internal"))); }
        let desk = &self.desk;
        let task = desk.tasks.get(&json!(answer.task));
        let read = |reading: &Option<String>, withheld: bool| {
            let mut fields = json!({"task": task, "conversation": desk.conversation, "run_id": desk.run, "media_ids": answer.media, "reading": reading});
            if withheld { fields["withheld"] = json!(true); }
            self.rule("photo_answer", fields)
        };
        let mut result = read(&None, false);
        if let (Some(_), Some(task), Some(reader), true) = (&answer.media, &task, &answer.reader, result.as_ref().is_some_and(|result| result["artifact"].is_object())) {
            let draft = &task["artifact"]["draft"];
            let reading = reader.read(&json!({"description": text_or(&draft["description"], ""), "service_id": text_or(&draft["service_id"], "")}), self.signal).await?;
            self.stay()?;
            result = read(&reading, false);
            if let Some(written) = result.as_ref().and_then(|result| result["written"].as_str()) {
                let payload = json!({"latest": self.message(), "scope": "service", "research_state": "not_performed", "reply": written});
                let verdict = self.judge("photo_audit", OUTPUT_POLICY, &payload, 24, false, self.signal).await;
                self.stay()?;
                if !allows_reply(&verdict.unwrap_or_default()) { result = read(&reading, true); }
            }
        }
        let Some(result) = result else { return Ok(Err(self.fail("internal"))) };
        self.note("kael_photo_step", json!({"outcome": result["outcome"], "photos": answer.media.as_ref().map_or(0, Vec::len)}));
        if let Some(task) = task.filter(|_| result["artifact"].is_object()) && desk.keep(&task, result["artifact"].clone(), "photos_answered").await?.is_none() { return Ok(Err(self.fail("internal"))); }
        if !result["view"].is_null() { desk.emit(json!({"type": "photo_request", "photo_request": result["view"]})); }
        if let Some(reply) = result["reply"].as_str().filter(|reply| !reply.is_empty()) {
            self.say(reply);
            return Ok(Err(self.done().await));
        }
        *self.lead.borrow_mut() = text_or(&result["lead"], "").to_owned();
        *self.kept.borrow_mut() = text_or(&result["kept"], "").to_owned();
        if let Some(latest) = result["latest"].as_str().filter(|latest| !latest.is_empty()) { *self.message.borrow_mut() = latest.to_owned(); }
        Ok(Ok(text_or(&result["context"], "").to_owned()))
    }

    async fn check_source(&self, question: &str, plan: &Value, queries: &[String], official: bool, found: &RefCell<Option<Value>>, pages_read: &RefCell<usize>, clock: super::host::Signal) -> Result<(), Fault> {
        let Some(technical) = self.sovereign.as_ref().and_then(|sovereign| sovereign.technical.as_ref()) else { return Ok(()) };
        let Some(results) = technical.search(queries, &texts(&plan[if official { "official_domains" } else { "domains" }]), official, clock).await else { return Ok(()) };
        if clock.aborted() { return Err(Fault::Halt(Halt::Aborted)); }
        let pages = list(&self.rule("web_sources", json!({"results": self.of_this_job(&json!(results), question), "official": official})).unwrap_or_default());
        *pages_read.borrow_mut() += pages.len();
        let shown: Vec<Value> = pages.iter().map(|page| json!({"source": page["source"], "title": page["title"], "text": page["text"]})).collect();
        let verdict = self.judge("source_check", text_or(&plan["extract"], ""), &json!({"question": question, "pages": shown}), CLAIM_TOKENS, false, clock).await?;
        let known = found.borrow().as_ref().map(|found| found["claims"].clone()).unwrap_or(json!([]));
        if let Some(claims) = self.rule("web_claims", json!({"verdict": verdict, "pages": pages, "known": known})) { *found.borrow_mut() = Some(claims); }
        Ok(())
    }

    fn stopped(&self, result: Result<(), Fault>, late: bool) -> Result<(), Fault> {
        let Err(fault) = result else { return Ok(()) };
        self.stay()?;
        self.note("kael_web_check_stopped", json!({"reason": if late { "time" } else if let Fault::Provider(error) = &fault { error.kind } else { "error" }}));
        Ok(())
    }

    async fn check_web(&self, question: &str, plan: &Value) -> Result<Vec<Value>, Fault> {
        let started = mono();
        let clock = self.signal.within(TECHNICAL_WAIT_MS);
        let (found, pages) = (RefCell::new(None), RefCell::new(0));
        let first = self.check_source(question, plan, &texts(&plan["queries"]), false, &found, &pages, clock).await;
        self.stopped(first, clock.aborted())?;
        let further = found.borrow().as_ref().filter(|found| found["enough"] != true).map(|found| texts(&found["foreign_queries"])).filter(|queries| !queries.is_empty());
        if let Some(queries) = further {
            let second = self.check_source(question, plan, &queries, true, &found, &pages, clock).await;
            self.stopped(second, clock.aborted())?;
        }
        let mut claims = found.borrow().as_ref().map(|found| found["claims"].clone()).unwrap_or(json!([]));
        let pairs = self.rule("web_pairs", json!({"claims": claims}));
        if let Some(pairs) = &pairs {
            let checked = self.judge("translation_check", text_or(&plan["translate"], ""), &json!({"pairs": pairs}), 100, false, clock).await;
            let verdict = checked.as_ref().ok().cloned();
            self.stopped(checked.map(|_| ()), clock.aborted())?;
            claims = self.rule("web_faithful", json!({"claims": claims, "verdict": verdict})).unwrap_or(json!([]));
        }
        let claims = list(&claims);
        self.note("kael_web_check", json!({"pages": *pages.borrow(), "claims": claims.len(), "translated": pairs.as_ref().and_then(Value::as_array).map_or(0, Vec::len), "latency_ms": elapsed(started)}));
        Ok(claims)
    }

    fn of_this_job(&self, rows: &Value, question: &str) -> Value {
        self.rule("job_sources", json!({"rows": rows, "query": question, "tasks": self.desk.tasks.all(), "conversation": self.desk.conversation, "reading": self.reading(), "latest": self.message()})).unwrap_or_else(|| rows.clone())
    }

    async fn with_web(&self, query: &Value, mut content: Value) -> Result<Value, Fault> {
        if content["items"].is_array() { content["items"] = self.of_this_job(&content["items"], &words(query)); }
        let items = list(&content["items"]);
        self.items.borrow_mut().extend(items.iter().cloned());
        let open = self.claims.borrow().is_none() && self.sovereign.as_ref().is_some_and(|sovereign| sovereign.technical.is_some());
        let Some(plan) = open.then(|| self.rule("web_plan", json!({"query": query, "reading": self.reading(), "items": items}))).flatten() else { return Ok(content) };
        *self.claims.borrow_mut() = Some(Vec::new());
        let claims = self.check_web(&words(query), &plan).await?;
        if let Some(evidence) = self.rule("web_evidence", json!({"claims": claims})) { merge(&mut content, &evidence); }
        *self.claims.borrow_mut() = Some(claims);
        Ok(content)
    }

    pub async fn look_up(&self, args: &Value, source: Option<&str>) -> Result<Execution, Fault> {
        let focus = if source.is_some() { Value::Null } else { self.focus.borrow().clone() };
        let case = source.or(focus["case_id"].as_str());
        let asked = &args["query"];
        let queries: Vec<Value> = match (case, asked.as_str()) {
            (Some(_), _) | (_, None) => vec![if focus["query"].is_string() { focus["query"].clone() } else { asked.clone() }],
            (None, Some(query)) => match self.rule("knowledge_queries", json!({"query": query})) { Some(Value::Array(queries)) => queries, _ => vec![json!(query)] },
        };
        if let (None, Some(query)) = (case, asked.as_str()) && let Some(recalled) = self.recall(query).await? { return Ok(Execution::ok(self.with_web(asked, recalled["response"].clone()).await?, None)); }
        let mut result = None;
        for query in queries {
            let response = self.desk.store.rest.post("rpc/kael_knowledge_search", json!({"p_query": query, "p_limit": if case.is_some() { 1 } else { 5 }, "p_source_id": case}), self.signal).await?;
            if !response.ok() { return Ok(Execution::unavailable("retrieval_unavailable")); }
            result = self.rule("knowledge", json!({"response": response.json(self.signal).await?}));
            if result.as_ref().is_none_or(|result| !result["error"].is_null() || result["status"] == "matched") { break; }
        }
        Ok(match result.filter(|result| result["error"].is_null()) {
            Some(result) if case.is_some() => Execution::ok(result, None),
            Some(result) => Execution::ok(self.with_web(asked, result).await?, None),
            None => Execution::unavailable("invalid_retrieval_response"),
        })
    }

    async fn diagnose(&self, task: &Value, evidence: &Value, persisted: bool, event: &str) -> Result<Result<Option<Value>, &'static str>, Fault> {
        let Some(artifact) = self.rule("diagnostic", json!({"task": task, "evidence": evidence, "run_id": self.desk.run, "persisted": persisted})) else { return Ok(Err("diagnostic_artifact_unavailable")) };
        let (prior, scope) = (&task["artifact"]["diagnostic_readiness"], &artifact["diagnostic_readiness"]);
        let known = prior["scope_ready"] == true && ["case_id", "units", "draft_fingerprint", "knowledge_ref"].iter().all(|name| prior[*name] == scope[*name]);
        if known && event == "diagnostic_scope_confirmed" { return Ok(Ok(None)); }
        Ok(match self.desk.keep(task, artifact, event).await? { Some(task) => Ok(Some(task)), None => Err("diagnostic_draft_changed") })
    }

    pub async fn estimate_market(&self, args: &Value) -> Result<Execution, Fault> {
        let Some(research) = self.sovereign.as_ref().and_then(|sovereign| sovereign.research.as_ref()).filter(|_| !self.researched.get()) else { return Ok(insufficient("research_unavailable_or_already_attempted")) };
        let desk = &self.desk;
        let items: Vec<Value> = self.executed.borrow().iter().flat_map(|(_, execution)| list(&execution.content["items"])).collect();
        let mut task = desk.tasks.get(&args["task_id"]);
        let mut fields = json!({"args": args, "latest": self.message(), "items": items, "task": task, "conversation": desk.conversation, "tasks": desk.tasks.all(), "reading": self.reading()});
        let mut initial = self.rule("market_intent", fields.clone());
        if initial.as_ref().is_some_and(|plan| plan["reason"] == "bounded_research_completed") && let Some(case) = args["case_id"].as_str()
            && research.previous(case, &args["units"], self.signal).await.is_some_and(|rows| rows.is_empty()) {
            fields["renewed"] = json!(true);
            initial = self.rule("market_intent", fields.clone());
        }
        if task.is_some() && initial.as_ref().is_some_and(|plan| plan["reason"] == "current_matching_service_draft_required") {
            let mut standalone = fields.clone();
            if let Some(args) = standalone["args"].as_object_mut() { args.remove("task_id"); }
            standalone["task"] = Value::Null;
            let plan = self.rule("market_intent", standalone.clone());
            let ready = plan.as_ref().is_some_and(|plan| plan["kind"] == "research_plan");
            let reason = plan.as_ref().map(|plan| words(&plan["reason"])).unwrap_or_default();
            if ready {
                task = None;
                fields = standalone;
            }
            if ready || reason.ends_with("_requires_inspection") || reason.ends_with("_answer_required") { initial = plan; }
        }
        let mut previous = Vec::new();
        if let Some(plan) = initial.as_ref().filter(|plan| plan["kind"] == "research_plan" && plan["units"].is_number()) && let Some(case) = plan["case_id"].as_str() {
            match research.previous(case, &plan["units"], self.signal).await { Some(rows) => previous = rows, None => return Ok(insufficient("prior_research_unavailable")) }
        }
        let first = if previous.is_empty() { initial } else {
            fields["previous"] = json!(previous);
            self.rule("market_intent", fields.clone())
        };
        let Some(first) = first.clone().filter(|plan| plan["kind"] == "research_plan" && plan["query"].is_string()) else {
            let refusal = first.unwrap_or(json!({"kind": "insufficient", "binding": false}));
            self.note("kael_market_intent", json!({"reason": refusal["reason"].as_str().unwrap_or("invalid")}));
            *self.refusal.borrow_mut() = Some(refusal.clone());
            let mut told = refusal;
            told["price_lookup"] = json!("not_run");
            told["guidance"] = json!("No price was looked up for this job, so never say that you searched or that a search found nothing. A Worker never sets or quotes the price. NestScout adds the reason and the next step below your reply: answer in at most two short sentences without repeating them, and still ask any question this result requires.");
            return Ok(Execution::ok(told, None));
        };
        task = task.filter(|task| task["status"] != "waiting_for_approval");
        if let Some(current) = &task {
            match self.diagnose(current, &first, false, "diagnostic_scope_confirmed").await? { Ok(Some(saved)) => task = Some(saved), Ok(None) => {} Err(reason) => return Ok(insufficient(reason)) }
        }
        let (mut attempts, mut pooled, mut seen) = (Vec::<Value>::new(), Vec::<Value>::new(), Vec::<String>::new());
        let mut plan = first.clone();
        let (mut evidence, mut answered) = (None, false);
        let mut ended = "attempt_limit".to_owned();
        for attempt in 1..=RESEARCH_ATTEMPTS {
            let history: Vec<Value> = attempts.iter().rev().chain(&previous).cloned().collect();
            fields["previous"] = json!(history);
            if attempt > 1 {
                let next = self.rule("market_intent", fields.clone()).unwrap_or_default();
                if next["kind"] != "research_plan" || !next["query"].is_string() {
                    ended = next["reason"].as_str().unwrap_or("strategy_exhausted").to_owned();
                    break;
                }
                plan = next;
            }
            self.researched.set(true);
            let queries = if plan["queries"].is_array() { texts(&plan["queries"]) } else { vec![words(&plan["query"])] };
            let Some(searched) = research.search(&queries, self.signal).await else {
                ended = if attempt == 1 { "search_unavailable" } else { "follow_up_unavailable" }.to_owned();
                break;
            };
            for row in list(&searched["results"]) {
                let key = text_or(&row["url"], "").split(['?', '#']).next().unwrap_or_default().to_owned();
                if key.is_empty() || !seen.contains(&key) {
                    seen.push(key);
                    pooled.push(row);
                }
            }
            answered = true;
            fields["response"] = json!({"search_id": searched["search_id"], "results": pooled});
            fields["now_ms"] = json!(wall_ms());
            evidence = self.rule("market_evidence", fields.clone());
            let Some(found) = &evidence else {
                ended = "evidence_invalid".to_owned();
                break;
            };
            let mut reasons: Vec<String> = Vec::new();
            for item in list(&found["rejected"]) { let reason = words(&item["reason"]); if !reasons.contains(&reason) { reasons.push(reason); } }
            let selected = list(&found["selected"]).len();
            attempts.push(json!({"query": found["query"], "queries": plan["queries"], "kind": found["kind"], "selected_count": selected, "reasons": reasons, "strategy": words(&plan["strategy"])}));
            self.note("kael_research_attempt", json!({"attempt": attempt, "strategy": words(&plan["strategy"]), "kind": words(&found["kind"]), "selected": selected, "rejected": list(&found["rejected"]).len(),
                "reasons": reasons.join(","), "deficiencies": texts(&found["deficiencies"]).join(",")}));
            if found["kind"] == "market_estimate" {
                ended = "sufficient".to_owned();
                break;
            }
        }
        if let Some(found) = &mut evidence { found["research_trail"] = attempts.iter().map(|attempt| json!({"strategy": attempt["strategy"], "kind": attempt["kind"], "selected": attempt["selected_count"]})).collect(); }
        self.note("kael_research_termination", json!({"reason": ended, "attempts": attempts.len()}));
        let recorded = match evidence { Some(found) if research.record(&found).await => Some(found), _ => None };
        if let Some(current) = &task && let Err(reason) = self.diagnose(current, recorded.as_ref().unwrap_or(&first), recorded.is_some(), "diagnostic_research_recorded").await? { return Ok(insufficient(reason)); }
        let Some(found) = recorded else { return Ok(insufficient(if answered { "market_evidence_not_persisted" } else { "research_unavailable" })) };
        let Some(published) = self.rule("market_public", json!({"evidence": found})) else { return Ok(insufficient("market_evidence_unavailable")) };
        *self.estimate.borrow_mut() = Some(published.clone());
        self.note("kael_market_estimate", json!({"kind": words(&found["kind"]), "provider_id": words(&found["perplexity_id"]), "knowledge_ref": words(&found["knowledge_ref"])}));
        Ok(Execution::ok(published, task.as_ref().and_then(id_of)))
    }

    async fn read_recovery(&self, commercial: &Ledger, task: &Value, action: &str) -> Recovery {
        let mut result = Value::Null;
        let mut http = Value::Null;
        if self.signal.aborted() { result = json!({"status": "interrupted"}); } else {
            let fields = json!({"p_actor": commercial.actor, "p_run_id": commercial.run, "p_action": action, "p_task_id": task["id"], "p_expected_version": task["version"]});
            if let Ok(response) = commercial.rpc.call("kael_pricing_recovery", fields, self.signal).await {
                if response.ok() { result = response.json(self.signal).await.unwrap_or_default(); } else { http = json!(response.status); }
            }
        }
        let saved = result["task"]["id"].is_string();
        let unproven = match (action, result["status"].as_str()) {
            ("start", Some("ready")) => !saved,
            ("issue", Some("proposed")) => !saved || !result["quote_id"].is_string(),
            ("evidence", Some("ready")) => result["evidence"].is_null() || !result["research_run_id"].is_string(),
            _ => false,
        };
        let status = if unproven { Value::Null } else { result["status"].clone() };
        let classified = self.rule("recovery_outcome", json!({"action": action, "status": status, "http_status": http}))
            .unwrap_or(json!({"outcome": "uncertain", "content": {"status": "recovery_write_unconfirmed", "error": "recovery_write_unconfirmed", "retryable": true}}));
        Recovery { result, outcome: outcome_of(&classified["outcome"]), content: classified["content"].clone() }
    }

    async fn recovery(&self, commercial: &Ledger, task: &Value, action: &str) -> Execution {
        let Recovery { result, outcome, mut content } = self.read_recovery(commercial, task, action).await;
        let saved = &result["task"];
        if outcome == "succeeded" && saved["id"].is_string() { self.desk.remember(saved); }
        let id = id_of(saved).or_else(|| id_of(task));
        content["task_id"] = json!(id);
        if saved["artifact"]["pricing_recovery"]["attempt_version"].is_number() { content["attempt_version"] = saved["artifact"]["pricing_recovery"]["attempt_version"].clone(); }
        content["booking_created"] = json!(false);
        Execution { outcome, content, task: id }
    }

    async fn reopen_price(&self, commercial: &Ledger, task: &Value) -> Execution {
        let mut route = self.rule("recovery_route", json!({"tasks": [task], "conversation": task["conversation_id"], "latest": PRICE_SENT})).unwrap_or_default();
        if route["route"] != "recovery" {
            let mut refused = Execution::denied(text_or(&route["reason"], "unavailable"), id_of(task));
            refused.content["tell_the_customer"] = json!(self.line("recovery_refusal", json!({"evidence": route})));
            return refused;
        }
        let started = if route["already_started"] == true { Execution::ok(json!({"status": "ready"}), id_of(task)) } else { self.recovery(commercial, task, "start").await };
        if started.succeeded() {
            route["task_id"] = json!(started.task);
            route["already_started"] = json!(true);
            self.repricing.replace(Some(route));
        }
        started
    }

    pub async fn price_again(&self, route: &Value) -> Result<Option<Outcome>, Fault> {
        *self.message.borrow_mut() = PRICE_SENT.to_owned();
        self.reading.replace(Value::Null);
        self.recover_price(route).await
    }

    pub async fn trade(&self, tool: &str, args: &Value) -> Result<Execution, Fault> {
        let desk = &self.desk;
        let Some(commercial) = self.sovereign.as_ref().and_then(|sovereign| sovereign.commercial.as_ref()) else { return Ok(Execution::denied("unknown_commercial_tool", None)) };
        if !self.holds("commercial_args", json!({"id": tool, "args": args})) { return Ok(Execution::denied("invalid_commercial_arguments", None)); }
        let Some(task) = desk.tasks.get(&args["task_id"]).filter(|task| tool == "pricing_recovery_start" || task["conversation_id"] == desk.conversation) else { return Ok(Execution::denied("current_service_task_required", None)) };
        match tool {
            "pricing_recovery_start" => return Ok(self.reopen_price(commercial, &task).await),
            "pricing_recovery_issue" => return Ok(self.recovery(commercial, &task, "issue").await),
            "price_proposal_prepare" => {}
            _ => return Ok(Execution::denied("unknown_commercial_tool", None)),
        }
        let id = id_of(&task);
        let recovering = !task["artifact"]["pricing_recovery"].is_null();
        if recovering && !desk.config.allows("service_quote_decision") { return Ok(Execution::denied("effect_disabled", None)); }
        let mut held = Value::Null;
        if recovering && self.estimate().is_none() {
            let read = self.read_recovery(commercial, &task, "evidence").await;
            if read.outcome != "succeeded" { return Ok(Execution { outcome: read.outcome, content: read.content, task: id }); }
            held = read.result;
        }
        let evidence = if held["evidence"].is_null() { json!(self.estimate()) } else { held["evidence"].clone() };
        let prepared = self.rule("prepare_price", json!({"task": task, "args": args, "evidence": evidence, "conversation": desk.conversation,
            "run_id": held["research_run_id"].as_str().unwrap_or(&desk.run)})).unwrap_or_default();
        let artifact = &prepared["artifact"];
        if !artifact["price_offer"].is_object() { return Ok(Execution::denied(prepared["error"].as_str().unwrap_or("pricing_validation_unavailable"), id)); }
        let Some(saved) = desk.keep(&task, artifact.clone(), "price_proposal_prepared").await? else { return Ok(Execution::denied("pricing_task_version_conflict", None)) };
        if !held["evidence"].is_null() { *self.estimate.borrow_mut() = self.rule("market_public", json!({"evidence": held["evidence"]})); }
        *self.priced.borrow_mut() = id_of(&saved);
        *self.proposal.borrow_mut() = Value::Null;
        let offer = || self.offer().unwrap_or_else(|| artifact["price_offer"].clone());
        if artifact["pricing_recovery"].is_null() { return Ok(Execution::ok(offer(), id)); }
        let issued = self.recovery(commercial, &saved, "issue").await;
        *self.proposal.borrow_mut() = issued.content["status"].clone();
        let mut content = offer();
        merge(&mut content, &issued.content);
        content["proposal_saved"] = json!(true);
        Ok(Execution { content, ..issued })
    }

    pub async fn show_photos(&self, args: &Value) -> Result<Execution, Fault> {
        let desk = &self.desk;
        let Some(task) = desk.tasks.get(&args["task_id"]).filter(|_| self.sovereign.is_some()) else { return Ok(Execution::denied("unknown_task", None)) };
        let id = id_of(&task);
        let asking = args["action"] == "ask";
        if asking && self.question.get() { return Ok(Execution::denied("one_question_at_a_time", id)); }
        let result = self.rule("photo_action", json!({"action": args["action"], "task": task, "conversation": desk.conversation, "run_id": desk.run, "latest": self.message()})).unwrap_or_default();
        if !result["artifact"].is_object() { return Ok(Execution::denied(result["error"].as_str().unwrap_or("photo_step_unavailable"), id)); }
        if result["changed"] == true && desk.keep(&task, result["artifact"].clone(), &format!("photos_{}", words(&args["action"]))).await?.is_none() { return Ok(Execution::denied("task_changed_elsewhere", id)); }
        desk.emit(json!({"type": "photo_request", "photo_request": result["view"]}));
        if !asking { return Ok(Execution::ok(json!({"status": "photo_step_updated"}), id)); }
        *self.photos.borrow_mut() = Some(result["reply"].as_str().unwrap_or(CLARIFY).to_owned());
        Ok(Execution::ok(json!({"status": "photo_box_shown", "notice": "The photo box is on screen. End this reply now with one short sentence and wait for the customer."}), id))
    }

    fn orders_read(&self) -> Option<Vec<Value>> {
        let orders: Vec<Vec<Value>> = self.succeeded_reads().iter().filter_map(|content| content["requests"].as_array().cloned()).collect();
        (!orders.is_empty()).then(|| orders.concat())
    }

    pub async fn replaced(&self, args: &Value) -> Result<Result<Option<Value>, Execution>, Fault> {
        let (desk, requests) = (&self.desk, args["kind"] == "service_request");
        let latest = json!({"latest": self.message()});
        let named = self.rule("replaced_orders", json!({"kind": args["kind"], "job": args["title"], "orders": self.orders_read(), "tasks": desk.tasks.all(), "conversation": desk.conversation, "latest": self.message()})).unwrap_or_default();
        let standing = match desk.standing(named.as_array().map_or(&[], Vec::as_slice)).await {
            Ok(standing) => standing,
            Err(Trouble::Stopped(fault)) => return Err(fault),
            Err(Trouble::Backend(status)) => return Ok(Err(Execution::failed(&format!("backend_http_{status}"), None))),
        };
        let refused = |error: &str, notice: &str, orders: &[&Value]| Ok(Err(Execution { outcome: "denied", task: None, content: json!({"error": error, "notice": notice, "orders": orders}) }));
        let (open, taken): (Vec<&Value>, Vec<&Value>) = standing.iter().filter(|order| order["replaceable"] == true || order["state"] == "assigned" && order["job_stage"] != "completed").partition(|order| order["replaceable"] == true);
        if let Some(order) = open.first() {
            if !desk.config.allows("service_request_cancel") { return refused("sent_order_changes_in_app", "Nothing was saved. A sent order cannot be changed here, and a second order for the same job must not be opened beside it. Tell the customer to open Yêu cầu của tôi, choose that order, tap Hủy yêu cầu, then tell you, and you will prepare it again with the change.", &open); }
            if !requests { return refused("send_it_again_instead", "Nothing was saved. No worker has taken this order yet, so it is changed by sending it again. Now call task_create with kind service_request and the same job as its title, then service_request_draft with the whole corrected request, then service_request_submit. That one card replaces the old order.", &open); }
            if open.len() > 1 { return refused("which_order_changes", "Nothing was saved. More than one open order is for this job. Ask in one short question which one changes, naming each by its time or address.", &open); }
            return Ok(Ok(Some((*order).clone())));
        }
        if requests && !taken.is_empty() && self.holds("changes_a_sent_order", latest) { return refused("worker_already_took_it", "Nothing was saved. A worker already took this order, so its time changes only with their agreement: read customer_requests, use a workflow_action task and call job_change_request. Any other detail cannot be passed on to that worker, so say so plainly.", &taken); }
        Ok(if requests { self.sent_already(&args["title"], false).map_or(Ok(None), Err) } else { Ok(None) })
    }

    fn sent_already(&self, job: &Value, drafted: bool) -> Option<Execution> {
        self.holds("sent_already", json!({"job": job, "orders": self.orders_read(), "latest": self.message(), "reading": self.reading(), "said": self.written(), "drafted": drafted})).then(|| Execution { outcome: "denied", task: None, content: json!({"error": "order_already_sent",
            "notice": "This is about an order already sent, so nothing was saved and no job question is needed. Read customer_requests if this reply has not, answer from it and take the next step that order allows. Never say an order is missing before that read. When the customer asks to cancel it and can_cancel is true, use a workflow_action task and call service_request_cancel. When they wait for a worker or ask for one again and its dispatch shows can_retry true, use a workflow_action task and call service_request_redispatch with the returned request_id and rounds. When they change its day, time, address or details and no worker has taken it, call task_create with kind service_request and the same job, then service_request_draft and service_request_submit: that card replaces the old order. Each of these opens the confirmation card by itself, so never ask first. Only when the customer also wants a different job that is not in that order, call this tool again naming only that new job."}) })
    }

    pub async fn ask(&self, args: &Value) -> Result<Execution, Fault> {
        let desk = &self.desk;
        if self.sovereign.is_none() || self.question.get() { return Ok(unrepeated("one_question_at_a_time")); }
        let drafted = self.rule("own_draft", json!({"tasks": desk.tasks.all(), "conversation": desk.conversation, "reading": self.reading(), "latest": self.message()})).is_some_and(|task| task.is_object());
        if let Some(refused) = self.sent_already(&args["job"], drafted) { return Ok(refused); }
        let asked = self.rule("understanding_ask", json!({"args": args, "tasks": desk.tasks.all(), "conversation": desk.conversation, "run_id": desk.run, "reading": self.reading(), "latest": self.message(), "parted": self.parted.get()})).unwrap_or_default();
        if asked["error"] == "different_jobs_in_one_line" {
            self.parted.set(true);
            return Ok(Execution { outcome: "denied", content: json!({"error": "different_jobs_in_one_line", "notice": "This line names different kinds of work. If the user wants each of them done, first save one draft for each with task_create and service_request_draft, with the address and time already given, then ask about one of them. If it is really one job, call this tool again as it is."}), task: None });
        }
        if asked["error"] == "quantity_already_given" {
            return Ok(Execution { outcome: "denied", content: json!({"error": "quantity_already_given", "notice": "The customer already supplied this quantity; a thing named once without a number, such as cái gương and cái tủ, is one of each. Write it in the draft and ask only for missing essentials. Staff quote other jobs. Only research a price for an eligible category on an explicit estimate request."}), task: None });
        }
        if asked["error"] == "coverage_changes_nothing" {
            return Ok(Execution { outcome: "denied", content: json!({"error": "coverage_changes_nothing", "notice": "NestScout has no price list for this cleaning job, so how much of the home the area covers changes nothing. Never ask about it. Save what is known with service_request_draft, say staff will quote it after the request is sent, and ask only for an address or a day and time that is still missing."}), task: None });
        }
        if asked["error"] == "customer_wants_no_more_questions" {
            return Ok(Execution { outcome: "denied", content: json!({"error": "customer_wants_no_more_questions", "notice": "The customer said they want no more questions about the job. Never ask one again. Save what is known with service_request_draft, ask only for an address or a day and time that is still missing, both in one short sentence, and say the worker will check the rest on site."}), task: None });
        }
        let mut asked = asked;
        if asked["artifact"]["draft"].is_object() { crate::calendar::settle(&mut asked["artifact"]["draft"], wall_ms()); }
        if asked["error"].is_string() || !asked["artifact"].is_object() { return Ok(unrepeated(asked["error"].as_str().unwrap_or("question_unavailable"))); }
        let task = desk.tasks.get(&asked["task_id"]);
        let (title, status, summary) = match &task {
            Some(task) => {
                let (status, summary) = draft_progress(task, &asked["artifact"]);
                (task["title"].clone(), if status == "waiting_for_approval" { "waiting_for_input".to_owned() } else { status }, summary)
            }
            None => (asked["title"].clone(), "waiting_for_input".to_owned(), "Kael đang hỏi thêm để hiểu đúng việc".to_owned()),
        };
        let Ok(saved) = desk.save(task.as_ref(), title, json!("service_request"), &status, &summary, asked["artifact"].clone(), "question_asked").await? else { return Ok(unrepeated("task_changed_elsewhere")) };
        desk.emit(json!({"type": "question", "question": {"id": uuid(), "prompt": asked["prompt"], "options": asked["options"], "date": false}}));
        self.question.set(true);
        *self.asked.borrow_mut() = asked["prompt"].as_str().map(str::to_owned);
        let draft = &asked["artifact"]["draft"];
        Ok(Execution::ok(json!({"status": "shown_to_user", "task_id": saved["id"], "question": asked["prompt"], "price_route": self.line("submission_price_summary", json!({"artifact": asked["artifact"]})), "saved": {"location": text_or(&draft["location"], ""), "preferred_time": text_or(&draft["preferred_time"], "")},
            "notice": "The question is on screen right below your reply, so never call it the question above. End this reply now with at most one short sentence and wait for the answer. Say an address or a time is recorded only when it is under saved; when the customer gave one that is missing there, save it now with service_request_draft and this task_id, without asking for it again."}), id_of(&saved)))
    }

    pub async fn first_things_first(&self, tool: &str, args: &Value) -> Result<Option<Execution>, Fault> {
        let desk = &self.desk;
        if tool == "ask_user_choice" && self.question.get() { return Ok(Some(Execution::denied("one_question_at_a_time", None))); }
        if tool == "ask_user_choice" && self.sovereign.is_some() && desk.actor.is_customer() && let Some(mut given) = self.rule("already_given", json!({"tasks": desk.tasks.all(), "conversation": desk.conversation, "reading": self.reading(), "latest": self.message(), "args": args})) {
            let task = given["task_id"].as_str().map(str::to_owned);
            given["error"] = json!("already_given");
            given["notice"] = json!(format!("{} When missing is empty, call service_request_submit with this task_id now. Otherwise ask only for what is under missing.", if given["field"] == "home" {
                "The customer already gave the home address under value for another job in this conversation. Call ask_user_choice again now without a topic, ask in one short question whether this job is at that same address, and offer the two options \"Vẫn ở\" followed by that address and \"Chỗ khác\". Never mention this refusal."
            } else if given["field"] == "unknown" {
                "The customer already said they do not know this, so never ask for it again or mention this refusal. Keep it on the draft as not known and tell them the Worker checks it on site."
            } else { "The customer already gave this and the draft holds it under value, so never ask for it again or mention this refusal." }));
            return Ok(Some(Execution { outcome: "denied", content: given, task }));
        }
        if tool == "task_create" && args["kind"] == "general" && self.sovereign.is_some() && desk.actor.is_customer() && self.reading()["service"].is_string() {
            return Ok(Some(Execution { outcome: "denied", content: json!({"error": "no_task_needed", "notice": "A question about a household problem needs no task of its own. Answer it now in this reply. If one more fact is needed, call ask_user_choice, which saves the job by itself. Never mention this to the user."}), task: None }));
        }
        let guarded = PRICED.contains(&tool) || (tool == "service_request_photos" && args["action"] == "ask");
        if self.sovereign.is_some() && guarded && !self.reading().is_null() && !self.question.get()
            && self.rule("understanding_next", json!({"tasks": desk.tasks.all(), "conversation": desk.conversation, "reading": self.reading(), "latest": self.message()})).is_some_and(|next| next == "danger") {
            self.refusal.borrow_mut().get_or_insert(json!({"kind": "insufficient", "reason": "danger_answer_required", "binding": false}));
            return Ok(Some(Execution { outcome: "denied", content: json!({"error": "danger_question_comes_first", "notice": "Call ask_user_choice with topic danger first."}), task: None }));
        }
        if !self.guided { return Ok(None); }
        if tool == "ask_user_choice" { return Ok(self.photos.borrow().is_some().then(|| Execution::denied("photo_box_is_open", None))); }
        if !PRICED.contains(&tool) { return Ok(None); }
        let Some(task) = self.line("photo_pending", json!({"tasks": desk.tasks.all(), "conversation": desk.conversation, "task_id": args["task_id"]})) else { return Ok(None) };
        let asked = self.show_photos(&json!({"task_id": task, "action": "ask"})).await?;
        let mut content = json!({"error": "photo_step_comes_first"});
        merge(&mut content, &asked.content);
        Ok(Some(Execution { outcome: "denied", content, task: Some(task) }))
    }

    async fn log_step(&self, tool: &str, args: &Value, execution: &Execution) -> Result<(), Fault> {
        let key = fingerprint(&json!({"tool": tool, "args": args}));
        self.record(clip(&format!("recovery-{tool}"), 128), tool, tools::find(tool).map_or("unknown", |tool| tool.side_effect), &key, execution).await
    }

    async fn conclude(&self, route: &Value, status: &str, text: Option<String>) -> Outcome {
        self.note("kael_recovery_conclusion", json!({"status": status, "task_id": text_or(&route["task_id"], "")}));
        self.say(&text.or_else(|| self.line("recovery_notice", json!({"status": status}))).unwrap_or_else(|| CLARIFY.to_owned()));
        self.done().await
    }

    fn priced_line(&self, evidence: &Value, offer: Option<Value>) -> Option<String> {
        let summary = self.line("market_summary", json!({"evidence": evidence}))?;
        Some(format!("{summary}\n\n{}", self.line("offer_summary", json!({"evidence": evidence, "offer": offer?}))?))
    }

    pub async fn recover_price(&self, route: &Value) -> Result<Option<Outcome>, Fault> {
        let desk = &self.desk;
        let commercial = self.sovereign.as_ref().and_then(|sovereign| sovereign.commercial.as_ref());
        let (Some(commercial), Some(source)) = (commercial, desk.tasks.get(&route["task_id"])) else { return Ok(Some(self.conclude(route, "unavailable", None).await)) };
        let mut recovery = source;
        if route["already_started"] != true {
            let started = self.recovery(commercial, &recovery, "start").await;
            self.log_step("pricing_recovery_start", &json!({"task_id": recovery["id"]}), &started).await?;
            self.note("kael_recovery_start", json!({"outcome": started.outcome, "status": text_or(&started.content["status"], "")}));
            match desk.tasks.get(&json!(started.task)).filter(|_| started.succeeded()) {
                Some(task) => recovery = task,
                None if matches!(started.content["status"].as_str(), Some("quoted" | "unavailable")) => return Ok(None),
                None => return Ok(Some(self.conclude(route, started.content["status"].as_str().unwrap_or("unavailable"), None).await)),
            }
        }
        if self.holds("recovery_resumable", json!({"task": recovery})) {
            let held = self.read_recovery(commercial, &recovery, "evidence").await.result;
            if held["status"] == "ready" && !held["evidence"].is_null() {
                let issued = self.recovery(commercial, &recovery, "issue").await;
                self.log_step("pricing_recovery_issue", &json!({"task_id": recovery["id"]}), &issued).await?;
                let status = issued.content["status"].as_str().unwrap_or(issued.outcome).to_owned();
                self.note("kael_recovery_resume", json!({"status": status}));
                if !STALE_RECOVERY.contains(&status.as_str()) {
                    let offer = desk.tasks.get(&recovery["id"]).map(|task| task["artifact"]["price_offer"].clone()).filter(|offer| status == "proposed" && offer.is_object()).map(|mut offer| {
                        offer["pricing_recovery_status"] = json!(status);
                        offer
                    });
                    let text = self.rule("market_public", json!({"evidence": held["evidence"]})).and_then(|estimate| self.priced_line(&estimate, offer));
                    return Ok(Some(self.conclude(route, &status, text).await));
                }
            }
        }
        let case = text_or(&route["case_id"], "").to_owned();
        let args = json!({"task_id": recovery["id"], "case_id": case, "units": route["units"], "scope_confirmed": true});
        let scope = self.look_up(&json!({"query": route["scope"]}), Some(&case)).await?;
        self.executed.borrow_mut().push((CONFIRMED_SCOPE.to_owned(), scope));
        let researched = self.estimate_market(&args).await?;
        self.log_step("price_estimate_preview", &args, &researched).await?;
        let Some(found) = self.estimate() else {
            let reason = researched.content["reason"].as_str().unwrap_or("unavailable");
            return Ok(Some(self.conclude(route, reason, self.line("recovery_refusal", json!({"evidence": researched.content}))).await));
        };
        if found["kind"] != "market_estimate" {
            let text = self.line("single_source", json!({"evidence": found})).map(|single| format!("{single}\n\n{}", self.line("recovery_notice", json!({"status": "insufficient"})).unwrap_or_default()));
            return Ok(Some(self.conclude(route, "insufficient", text).await));
        }
        let Some(offer) = self.rule("recovery_offer", json!({"evidence": found, "task_id": recovery["id"]})) else { return Ok(Some(self.conclude(route, "insufficient", None).await)) };
        let prepared = self.trade("price_proposal_prepare", &offer).await?;
        self.log_step("price_proposal_prepare", &offer, &prepared).await?;
        let status = prepared.content["status"].as_str().unwrap_or(prepared.outcome).to_owned();
        Ok(Some(self.conclude(route, &status, self.priced_line(&found, self.offer())).await))
    }

    pub async fn price_sent(&self, sent: &Value) -> Result<Outcome, Fault> {
        let desk = &self.desk;
        for task in &desk.store.load_context(&desk.conversation, desk.actor.mode, 1, self.signal).await?.tasks { desk.tasks.put(task); }
        *self.message.borrow_mut() = PRICE_SENT.to_owned();
        let route = self.rule("recovery_route", json!({"tasks": [sent], "conversation": desk.conversation, "latest": PRICE_SENT})).unwrap_or_default();
        self.note("kael_price_sent", json!({"route": text_or(&route["route"], "invalid"), "reason": text_or(&route["reason"], "")}));
        if route["route"] != "recovery" {
            let mut route = route;
            route["just_sent"] = json!(true);
            self.say(self.line("recovery_refusal", json!({"evidence": route})).as_deref().unwrap_or(UNPRICED_SENT));
            return Ok(self.done().await);
        }
        let step = |kind: &str, outcome: Option<&str>| desk.emit(json!({"type": kind, "call_id": "price-sent", "tool": "price_estimate_preview", "label": "Đang tra giá cho yêu cầu vừa gửi", "outcome": outcome}));
        step("tool_started", None);
        let priced = match self.recover_price(&route).await {
            Ok(Some(outcome)) => Ok(outcome),
            Ok(None) => Ok(self.conclude(&route, "quoted", None).await),
            Err(fault) => Err(fault),
        };
        step("tool_completed", Some(if self.estimate().is_some() { "succeeded" } else { "unavailable" }));
        priced
    }

    pub async fn refine_price(&self, retry: &Value) -> Result<Result<(String, bool), Outcome>, Fault> {
        let scope = self.look_up(&json!({"query": retry["query"]}), retry["case_id"].as_str()).await?;
        self.executed.borrow_mut().push((CONFIRMED_SCOPE.to_owned(), scope));
        let result = self.estimate_market(&retry["args"]).await?;
        let summary = self.line("market_summary", json!({"evidence": result.content}));
        self.note("kael_market_refinement", json!({"provider_attempt": u8::from(self.researched.get()), "outcome": result.outcome}));
        let estimated = self.estimate().is_some();
        let trading = self.sovereign.as_ref().is_some_and(|sovereign| sovereign.commercial.is_some());
        match summary.filter(|text| units(text) > 0) {
            Some(_) if retry["read_only"] == true && estimated => Ok(Ok((result.content.to_string(), true))),
            Some(summary) if result.content["kind"] == "market_estimate" && result.task.is_some() && trading => Ok(Ok((summary, false))),
            summary => {
                self.say(&summary.filter(|_| result.succeeded() && (estimated || result.content["reason"].is_string())).unwrap_or_else(|| if self.researched.get() { UNCONFIRMED } else { UNSEARCHED }.to_owned()));
                Ok(Err(self.done().await))
            }
        }
    }
}
