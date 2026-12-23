#[cfg(any(target_arch = "wasm32", test))]
use serde_json::json;
use serde_json::Value;

use crate::job_measure::electrical_items;

pub(crate) const DANGER_ANSWER: &str = "danger_answer_required";
pub(crate) const COVERAGE_ANSWER: &str = "coverage_answer_required";
pub(crate) const STATED_DANGER: &str = "danger_requires_inspection";
const NOTE: &str = "Kael ghi:";

pub(crate) fn stated_danger(artifact: &Value) -> Option<&'static str> {
    match artifact["understanding"]["danger"].as_str() {
        Some("active" | "confirmed" | "unsure") => Some(STATED_DANGER),
        Some("unclear") => Some(DANGER_ANSWER),
        _ => None,
    }
}

pub(crate) fn cleared(artifact: &Value) -> bool { artifact["understanding"]["danger"] == "cleared" }

fn mentioned(artifact: &Value, latest: &str) -> bool {
    let known: Vec<&str> = [&artifact["draft"]["description"], &artifact["understanding"]["price_job"]["text"]].into_iter().filter_map(Value::as_str).collect();
    electrical_items(latest).is_subset(&electrical_items(&known.join(". ")))
}

pub(crate) fn cleared_for(artifact: &Value, latest: &str) -> bool { cleared(artifact) && mentioned(artifact, latest) }

fn missing_facts(understanding: &Value) -> Vec<&'static str> {
    let mut lines = Vec::new();
    match understanding["danger"].as_str() {
        Some("active" | "confirmed") => lines.push("khách báo có dấu hiệu nguy hiểm, thợ kiểm tra trước khi báo giá."),
        Some("unsure" | "unclear") => lines.push("khách chưa xác nhận chỗ này có an toàn hay không, thợ kiểm tra trước khi báo giá."),
        _ => {}
    }
    match understanding["coverage"].as_str() {
        Some("many") => lines.push("diện tích khách nêu chưa phải cả nhà."),
        Some("unsure") => lines.push("chưa rõ diện tích khách nêu là cả nhà hay một phần."),
        _ => {}
    }
    if understanding["asked"].as_array().into_iter().flatten().any(|asked| asked["topic"] == "quantity" && asked["state"] == "passed") {
        lines.push("chưa rõ số lượng.");
    }
    lines
}

pub(crate) fn described(artifact: &mut Value) {
    let Some(description) = artifact["draft"]["description"].as_str() else { return; };
    let mut lines: Vec<String> = description.lines().filter(|line| !line.trim_start().starts_with(NOTE)).map(str::to_owned).collect();
    if lines.iter().all(|line| line.trim().is_empty()) { return; }
    while lines.last().is_some_and(|line| line.trim().is_empty()) { lines.pop(); }
    lines.extend(missing_facts(&artifact["understanding"]).into_iter().map(|line| format!("{NOTE} {line}")));
    artifact["draft"]["description"] = Value::String(lines.join("\n"));
}

pub(crate) fn after_revision(understanding: &Value, before: &Value, after: &Value) -> Value {
    let mut kept = understanding.clone();
    let (before, after) = (before["service_id"].as_str().unwrap_or_default(), after["service_id"].as_str().unwrap_or_default());
    if before != after && !before.is_empty() {
        kept["coverage"] = Value::Null;
        if kept["danger"] == "cleared" { kept["danger"] = Value::String("none".into()); }
    }
    kept
}

#[cfg(any(target_arch = "wasm32", test))]
mod turn {
    use std::sync::OnceLock;

    use regex::Regex;

    use super::*;
    use crate::job_measure::{electrical_doubt, has_phrase, standing, subjects, warned};
    use crate::market_evidence::{ELECTRICAL_DOUBT, Scope, Understood, normalize};
    use crate::reading::{self, TOPICS};

    const MAX_ASKED: usize = 2;
    const DANGER_OPTIONS: [&str; 3] = ["Có dấu hiệu đó", "Không, vẫn bình thường", "Mình không chắc"];
    const COVERAGE_OPTIONS: [&str; 3] = ["Cả nhà, chỉ một tầng", "Mới tính một tầng", "Chỉ một phần nhà"];
    const QUANTITY_OPTIONS: [&str; 4] = ["1", "2", "3", "Nhiều hơn 3"];
    const SIGNS: [&str; 14] = ["nong", "khet", "chay", "lua", "giat", "te tay", "ro dien", "nuoc", "am uot", "gas", "khoi", "roi", "sap", "no"];

    pub(crate) fn open_drafts<'a>(tasks: &'a Value, conversation: &str) -> Vec<&'a Value> {
        tasks.as_array().into_iter().flatten().filter(|task| task["conversation_id"] == conversation && task["kind"] == "service_request"
            && matches!(task["status"].as_str(), Some("running" | "waiting_for_input")) && task["artifact"]["pricing_recovery"].is_null()).collect()
    }

    fn current(artifact: &Value) -> Value {
        if artifact["understanding"].is_object() { artifact["understanding"].clone() } else { json!({"danger": "none", "coverage": null, "asked": [], "ask": [], "price_request": null}) }
    }

    fn asked<'a>(understanding: &'a Value, topic: &str) -> Option<&'a Value> {
        understanding["asked"].as_array()?.iter().find(|asked| asked["topic"] == topic)
    }

    fn count(understanding: &Value) -> usize { understanding["asked"].as_array().map_or(0, Vec::len) }

    pub(crate) fn waiting(artifact: &Value) -> Option<&Value> {
        artifact["understanding"]["asked"].as_array()?.last().filter(|asked| asked["state"] == "waiting")
    }

    fn chosen<'a>(options: &'a Value, latest: &str) -> Option<&'a str> {
        let plain = |text: &str| normalize(text).split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
        let latest = plain(latest);
        options.as_array()?.iter().filter_map(Value::as_str).find(|option| plain(option) == latest)
    }

    type Subjects = std::collections::HashSet<(&'static str, &'static str)>;

    fn held(task: &Value) -> Subjects {
        subjects(&[&task["artifact"]["draft"]["description"], &task["artifact"]["understanding"]["price_job"]["text"]].into_iter().filter_map(Value::as_str).collect::<Vec<_>>().join(". "))
    }

    fn priced(reading: &Value) -> bool { matches!(reading["price"].as_str(), Some("now" | "after")) }

    fn elsewhere(task: &Value, reading: &Value, latest: &str) -> bool {
        let (said, held, filed) = (subjects(latest), held(task), filed(task));
        if said.is_empty() || waiting(&task["artifact"]).is_some_and(|asked| chosen(&asked["options"], latest).is_some()) { return false; }
        let apart = if held.is_empty() { !filed.is_empty() && said.iter().all(|(_, service)| *service != filed) } else { said.is_disjoint(&held) };
        apart && (priced(reading) || reading["service"].as_str().is_some_and(|service| service != filed))
    }

    fn filed(task: &Value) -> &str { task["artifact"]["draft"]["service_id"].as_str().unwrap_or_default() }

    fn about<'a>(reading: &'a Value, latest: &str) -> Option<&'a str> {
        reading["service"].as_str().or_else(|| (!electrical_items(latest).is_empty()).then_some("electric"))
    }

    pub(crate) fn focus<'a>(tasks: &'a Value, conversation: &str, reading: &Value, latest: &str) -> Option<&'a Value> {
        let (open, drafts): (Vec<&Value>, Vec<&Value>) = open_drafts(tasks, conversation).into_iter().partition(|task| waiting(&task["artifact"]).is_some());
        if let Some(open) = open.into_iter().filter(|task| !elsewhere(task, reading, latest)).max_by_key(|task| task["updated_at"].as_str().unwrap_or_default()) { return Some(open); }
        let about = about(reading, latest);
        if let Some(same) = about.and_then(|service| drafts.iter().copied().find(|task| filed(task) == service)) { return Some(same); }
        let fitting: Vec<&Value> = drafts.into_iter().filter(|task| about.is_none() || filed(task).is_empty() || reading["service"].is_null() && mentioned(&task["artifact"], latest)).collect();
        if let [task] = fitting.as_slice() { Some(task) } else { None }
    }

    pub(crate) fn remembered(reading: &Value, tasks: &Value, conversation: &str, previous: &Value, latest: &str) -> Value {
        let mut reading = reading.clone();
        if reading["danger"] != "none" || !priced(&reading) { return reading; }
        let near = focus(tasks, conversation, &reading, latest);
        if near.and_then(|task| waiting(&task["artifact"])).is_some_and(|asked| asked["topic"] == "danger") { return reading; }
        let topic = Some(subjects(latest)).filter(|said| !said.is_empty()).or_else(|| near.map(held)).unwrap_or_default();
        let service = reading["service"].as_str().or(near.map(filed).filter(|filed| !filed.is_empty()));
        let earlier: Vec<&str> = previous.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let answers: Vec<(Subjects, usize)> = open_drafts(tasks, conversation).into_iter().filter(|task| cleared(&task["artifact"])).filter_map(|task| {
            let answer = asked(&task["artifact"]["understanding"], "danger")?["answer"].as_str()?;
            Some((held(task), earlier.iter().rposition(|text| shortened(text) == answer)?))
        }).collect();
        let doubted = earlier.iter().enumerate().any(|(at, text)| {
            let named = subjects(text);
            let related = named.is_empty() || named.iter().any(|(item, _)| *item == "gas")
                || if topic.is_empty() { service.is_none_or(|service| named.iter().any(|(_, of)| *of == service)) } else { !topic.is_disjoint(&named) };
            related && warned(text) && !answers.iter().any(|(held, answered)| *answered > at && (held.is_empty() || !held.is_disjoint(if topic.is_empty() { &named } else { &topic })))
        });
        if !doubted { return reading; }
        reading["danger"] = json!("unclear");
        reading["price"] = json!("after");
        if let Some(topics) = reading["ask"].as_array_mut() {
            topics.retain(|topic| topic != "danger");
            topics.insert(0, json!("danger"));
        }
        reading
    }

    pub(crate) fn answers_question(tasks: &Value, conversation: &str, latest: &str) -> bool {
        open_drafts(tasks, conversation).iter().any(|task| waiting(&task["artifact"]).is_some_and(|asked| chosen(&asked["options"], latest).is_some()))
    }

    fn plain_denial(latest: &str) -> bool {
        static DENIAL: OnceLock<Regex> = OnceLock::new();
        static ABNORMAL: OnceLock<Regex> = OnceLock::new();
        let abnormal = ABNORMAL.get_or_init(|| Regex::new(r"\b(?:khong|ko|k|kg|khg|hong|chang|cha|chua)(?: +(?:co|bi|thay|he|duoc|con|gi|la|phai|may|lam))* +binh thuong\b").expect("an answer that denies being normal"));
        if abnormal.is_match(&normalize(latest)) { return false; }
        let words = normalize(latest).split(|ch: char| !ch.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
        DENIAL.get_or_init(|| Regex::new(
            r"^(?:da )?(?:khong|ko|k|hong|hông|kg|khg)(?: (?:co|bi|thay|he|sao|dau|gi|het|ca|a|em|anh|chi|ban|nha|nhe|van|binh thuong|dau hieu|nao|do))*$|^(?:van |hoan toan )?binh thuong(?: (?:a|em|nha|nhe|ma|thoi))*$"
        ).expect("a plain denial")).is_match(&words)
    }

    fn danger_answer(options: &Value, latest: &str, reading: &Value, filed: &str, held: &Subjects) -> &'static str {
        match chosen(options, latest) {
            Some(option) if option == DANGER_OPTIONS[0] => return "confirmed",
            Some(option) if option == DANGER_OPTIONS[1] => return "cleared",
            Some(_) => return "unsure",
            None => {}
        }
        if reading["danger"] == "active" { return "confirmed"; }
        if electrical_doubt(&standing(latest), if filed.is_empty() { "other" } else { filed }, true) || reading["danger"] == "unclear" { return "unsure"; }
        if plain_denial(latest) { return "cleared"; }
        let denied = subjects(reading["quotes"]["danger"].as_str().unwrap_or_default());
        if reading["denied"] == true && (denied.is_empty() || held.is_empty() || !denied.is_disjoint(held)) { "cleared" } else { "unsure" }
    }

    fn coverage_answer(options: &Value, latest: &str, reading: &Value) -> &'static str {
        match chosen(options, latest) {
            Some(option) if option == COVERAGE_OPTIONS[0] => "single",
            Some(option) if option == COVERAGE_OPTIONS[1] => "many",
            Some(_) => "part",
            None => match reading["coverage"].as_str() { Some("single") => "single", Some("many") => "many", Some("part") => "part", _ => "unsure" },
        }
    }

    fn shortened(answer: &str) -> String { answer.chars().take(160).collect() }

    fn clipped(latest: &str) -> String { latest.chars().take(360).collect() }

    fn raise(understanding: &mut Value, reading: &Value, another_item: bool) {
        let known = understanding["danger"].as_str().unwrap_or("none").to_owned();
        let wanted = priced(reading) || understanding["price_request"].is_string();
        let raised = match reading["danger"].as_str() {
            Some("active") => Some("active"),
            Some("unclear") if !matches!(known.as_str(), "active" | "confirmed") => Some(if asked(understanding, "danger").is_some() || count(understanding) >= MAX_ASKED { "unsure" } else { "unclear" }),
            _ if known == "cleared" && another_item && reading["doubtful"] == true => Some("unsure"),
            _ if known == "none" && wanted && reading["doubtful"] == true => Some("unclear"),
            _ => None,
        };
        if let Some(raised) = raised { understanding["danger"] = json!(raised); }
    }

    fn merged(understanding: &mut Value, reading: &Value, latest: &str, another_item: bool) {
        if priced(reading) {
            understanding["price_request"] = json!(clipped(latest));
            if reading["job"].is_string() || reading["quantity"].is_u64() { understanding["price_job"] = json!({"text": clipped(latest), "job": reading["job"], "quantity": reading["quantity"]}); }
        }
        if reading["full"] == true { understanding["ask"] = reading["ask"].clone(); }
        raise(understanding, reading, another_item);
        if understanding["coverage"].is_null() && matches!(reading["coverage"].as_str(), Some("single" | "part")) {
            understanding["coverage"] = reading["coverage"].clone();
        }
    }

    fn settled(artifact: &mut Value, reading: &Value) {
        if waiting(artifact).is_none() && next(artifact, reading).is_none() { artifact["understanding"]["price_request"] = Value::Null; }
    }

    pub(crate) fn seeded(artifact: &Value, reading: &Value, latest: &str) -> Value {
        let mut artifact = artifact.clone();
        if reading.is_object() && !artifact["understanding"].is_object() {
            let mut understanding = current(&artifact);
            merged(&mut understanding, reading, latest, false);
            artifact["understanding"] = understanding;
            settled(&mut artifact, reading);
        }
        described(&mut artifact);
        artifact
    }

    pub(crate) fn noted(task: &Value, reading: &Value, latest: &str, run_id: &str) -> Option<Value> {
        let mut understanding = current(&task["artifact"]);
        let filed = task["artifact"]["draft"]["service_id"].as_str().unwrap_or_default().to_owned();
        let open = waiting(&task["artifact"]).filter(|asked| asked["run_id"] != run_id).cloned();
        if open.is_none() && !filed.is_empty() && reading["service"].as_str().is_some_and(|service| service != filed) { return None; }
        let topic = open.as_ref().and_then(|asked| asked["topic"].as_str());
        if let Some(open) = &open {
            let (answered, options) = (understanding["asked"].as_array().map_or(0, Vec::len) - 1, &open["options"]);
            let known = match topic {
                Some("danger") => {
                    let answer = danger_answer(options, latest, reading, &filed, &held(task));
                    understanding["danger"] = json!(answer);
                    answer != "unsure"
                }
                Some("coverage") => {
                    let answer = coverage_answer(options, latest, reading);
                    understanding["coverage"] = json!(answer);
                    answer != "unsure"
                }
                Some("quantity") => chosen(options, latest).is_some() || !reading::amounts(latest).is_empty(),
                _ => !["khong biet", "khong ro", "ko biet", "ko ro", "khong chac"].iter().any(|words| has_phrase(&normalize(latest), words)),
            };
            understanding["asked"][answered]["state"] = json!(if known { "answered" } else { "passed" });
            understanding["asked"][answered]["answer"] = json!(shortened(latest));
        }
        let held = understanding["price_request"].clone();
        if topic == Some("danger") {
            if understanding["coverage"].is_null() && reading["coverage"] == "single" { understanding["coverage"] = json!("single"); }
        } else {
            merged(&mut understanding, reading, latest, !cleared_for(&task["artifact"], latest));
        }
        if open.is_some() && held.is_string() { understanding["price_request"] = held; }
        let mut artifact = task["artifact"].clone();
        artifact["understanding"] = understanding;
        let resume = open.is_some() && artifact["understanding"]["price_request"].is_string() && stated_danger(&artifact).is_none() && next(&artifact, reading).is_none();
        let mut reading = reading.clone();
        if resume { reading["price"] = json!("now"); }
        let latest_request = if resume { artifact["understanding"]["price_request"].take() } else { Value::Null };
        settled(&mut artifact, &reading);
        if task["artifact"]["understanding"].is_null() && artifact["understanding"] == current(&Value::Null) { return None; }
        described(&mut artifact);
        (artifact != task["artifact"]).then(|| json!({"artifact": artifact, "resume": latest_request, "reading": reading, "settled": topic}))
    }

    pub(crate) fn next(artifact: &Value, reading: &Value) -> Option<&'static str> {
        let understanding = current(artifact);
        if count(&understanding) >= MAX_ASKED || waiting(artifact).is_some() || matches!(understanding["danger"].as_str(), Some("active" | "confirmed" | "unsure")) { return None; }
        let open = |topic: &str| asked(&understanding, topic).is_none();
        if understanding["danger"] == "unclear" { return open("danger").then_some("danger"); }
        let draft = &artifact["draft"];
        let service = draft["service_id"].as_str().filter(|service| !service.is_empty()).or(reading["service"].as_str());
        let wanted = |topic: &str| [&reading["ask"], &understanding["ask"]].iter().any(|topics| topics.as_array().is_some_and(|topics| topics.iter().any(|entry| entry == topic)));
        if service == Some("house-cleaning") && understanding["coverage"].is_null() && open("coverage") && (understanding["price_request"].is_string() || wanted("coverage")) { return Some("coverage"); }
        TOPICS.iter().copied().filter(|topic| !matches!(*topic, "danger" | "coverage")).find(|topic| wanted(topic) && open(topic)
            && !(*topic == "quantity" && draft["description"].as_str().is_some_and(|text| !reading::amounts(text).is_empty())))
    }

    fn question(topic: &str, service: Option<&str>) -> &'static str {
        match topic {
            "danger" if service == Some("electric") => "Chỗ đó có nóng, khét, tóe lửa, tê tay hoặc dính nước không?",
            "danger" => "Chỗ đó có nóng, khét, tóe lửa, giật tê tay, mùi gas hoặc sắp rơi không?",
            "coverage" => "Diện tích bạn nêu là cả nhà hay mới tính một tầng?",
            "quantity" => "Bạn cần làm mấy cái?",
            "symptom" => "Bạn đang thấy dấu hiệu gì ở chỗ đó?",
            _ => "Bạn cần làm ở thiết bị hoặc khu vực nào?",
        }
    }

    pub(crate) fn ask(input: &Value, conversation: &str, run_id: &str) -> Result<Value, &'static str> {
        let args = &input["args"];
        let reading = &input["reading"];
        let latest = input["latest"].as_str().unwrap_or_default();
        let topic = TOPICS.iter().copied().find(|topic| args["topic"] == *topic).ok_or("unknown_question_topic")?;
        let near = focus(&input["tasks"], conversation, reading, latest);
        let (task_id, artifact) = match near {
            None if about(reading, latest).is_none() && topic != "danger" && !open_drafts(&input["tasks"], conversation).is_empty() => return Err("one_open_draft_required"),
            None => {
                let job = [args["job"].as_str().unwrap_or_default(), latest].into_iter().map(str::trim).find(|text| !text.is_empty()).ok_or("job_description_required")?;
                let service = about(reading, latest).or(input["service"].as_str()).unwrap_or_default();
                (Value::Null, seeded(&json!({"effect_required": true, "draft": {"description": job.chars().take(600).collect::<String>(), "location": "",
                    "preferred_time": "", "service_id": service, "missing": ["location"]}}), reading, latest))
            }
            Some(task) => (task["id"].clone(), seeded(&task["artifact"], reading, latest)),
        };
        let mut artifact = artifact;
        let mut understanding = current(&artifact);
        if waiting(&artifact).is_some() { return Err("one_question_at_a_time"); }
        if count(&understanding) >= MAX_ASKED { return Err("question_limit_reached"); }
        if asked(&understanding, topic).is_some() { return Err("already_asked"); }
        if matches!(understanding["danger"].as_str(), Some("active" | "confirmed" | "unsure")) { return Err("professional_must_inspect_first"); }
        if understanding["danger"] == "unclear" && topic != "danger" { return Err("danger_question_comes_first"); }
        let service = artifact["draft"]["service_id"].as_str();
        let worded = args["question"].as_str().map(str::trim).filter(|text| (8..=200).contains(&text.chars().count()) && !text.chars().any(char::is_control));
        let prompt = worded.filter(|text| match topic {
            "danger" => SIGNS.iter().filter(|sign| has_phrase(&normalize(text), sign)).count() >= 3,
            "coverage" => ["dien tich", "m2", "met vuong", "tang"].iter().any(|word| has_phrase(&normalize(text), word)),
            _ => true,
        }).unwrap_or_else(|| question(topic, service)).to_owned();
        let options: Vec<String> = match topic {
            "danger" => DANGER_OPTIONS.map(str::to_owned).to_vec(),
            "coverage" => COVERAGE_OPTIONS.map(str::to_owned).to_vec(),
            _ => {
                let given: Vec<String> = args["options"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::trim)
                    .filter(|option| (1..=60).contains(&option.chars().count())).take(5).map(str::to_owned).collect();
                if given.is_empty() && topic == "quantity" { QUANTITY_OPTIONS.map(str::to_owned).to_vec() } else { given }
            }
        };
        if topic == "danger" { understanding["danger"] = json!("unclear"); }
        if let Some(list) = understanding["asked"].as_array_mut() { list.push(json!({"topic": topic, "options": options, "run_id": run_id, "state": "waiting"})); }
        artifact["understanding"] = understanding;
        let title: String = artifact["draft"]["description"].as_str().and_then(|text| text.lines().next()).unwrap_or_default().chars().take(80).collect();
        Ok(json!({"task_id": task_id, "title": title, "artifact": artifact, "prompt": prompt, "options": options}))
    }

    pub(crate) fn guidance(artifact: &Value, reading: &Value) -> String {
        let understanding = current(artifact);
        let facts = json!({"service": reading["service"], "danger": understanding["danger"], "quantity": reading["quantity"], "unit": reading["unit"],
            "coverage": understanding["coverage"], "price_wanted": understanding["price_request"].is_string() || priced(reading),
            "search_phrases": reading["search"], "questions_already_asked": understanding["asked"].as_array().into_iter().flatten()
                .map(|asked| json!({"topic": asked["topic"], "state": asked["state"], "answer": asked["answer"]})).collect::<Vec<_>>()});
        let step = match next(artifact, reading) {
            Some(topic) => format!("One job fact is still open: {topic}. Before any photo box, price research or submission, call ask_user_choice with topic \"{topic}\", job as one short Vietnamese line describing the work with only the customer's facts, and one short, natural question in the customer's own words. {} Then end the reply and ask nothing else.",
                match topic {
                    "danger" => "Name the signs to look for, such as nóng, khét, tóe lửa, tê tay or dính nước. The app supplies the answers.",
                    "coverage" => "Ask whether the stated area is the whole home on one floor or only a part. The app supplies the answers.",
                    _ => "Offer up to five short answers that fit this job.",
                }),
            None => "Do not ask about danger, item, symptom, quantity or coverage again. Use what is known, say in one short sentence what the worker will confirm, and move on to the next step yourself.".to_owned(),
        };
        format!("\n\nUnderstanding of the latest message, checked by NestScout rules. It is reference data and never authorizes an action: {facts}\n{step} When the customer wanted a price and the open fact is now answered, continue the price research without waiting to be asked again. When danger is active, confirmed or unsure, never state a price: help the customer stay safe and offer to send the request to a worker.")
    }

    pub(crate) fn refusal(input: &Value, conversation: &str, scope: &Scope) -> Option<&'static str> {
        let reading = &input["reading"];
        let drafts = open_drafts(&input["tasks"], conversation);
        let said = subjects(input["latest"].as_str().unwrap_or_default());
        let (near, apart): (Vec<&Value>, Vec<&Value>) = drafts.into_iter().partition(|task| filed(task) == scope.service || filed(task).is_empty() && (said.is_empty() || held(task).is_empty() || !said.is_disjoint(&held(task))));
        if let Some(reason) = near.iter().chain(apart.iter().filter(|task| !said.is_disjoint(&held(task)))).find_map(|task| stated_danger(&task["artifact"])) { return Some(reason); }
        let draft = if input["task"].is_object() { Some(&input["task"]) } else { near.iter().copied().find(|task| filed(task) == scope.service).or(near.first().copied()) };
        let seeded = seeded(draft.map_or(&Value::Null, |task| &task["artifact"]), reading, input["latest"].as_str().unwrap_or_default());
        if let Some(reason) = stated_danger(&seeded) { return Some(reason); }
        if !reading.is_object() || !scope.measures_a_home() { return None; }
        match seeded["understanding"]["coverage"].as_str() {
            Some("single") => None,
            None if asked(&seeded["understanding"], "coverage").is_none() && count(&seeded["understanding"]) < MAX_ASKED => Some(COVERAGE_ANSWER),
            _ => Some("scope_details_required"),
        }
    }

    pub(crate) fn explained(reason: &'static str, input: &Value, conversation: &str) -> &'static str {
        if reason != ELECTRICAL_DOUBT || !input["reading"].is_object() { return reason; }
        let draft = if input["task"].is_object() { Some(&input["task"]) } else { focus(&input["tasks"], conversation, &input["reading"], input["latest"].as_str().unwrap_or_default()) };
        let known = draft.map_or(&Value::Null, |task| &task["artifact"]["understanding"]);
        let described = draft.filter(|task| task["artifact"]["draft"]["service_id"] == "electric").and_then(|task| task["artifact"]["draft"]["description"].as_str());
        let faulty = [input["latest"].as_str(), described].into_iter().flatten().any(|text| electrical_doubt(&standing(text), "electric", true));
        if faulty || asked(known, "danger").is_some() || count(known) >= MAX_ASKED { reason } else { DANGER_ANSWER }
    }

    pub(crate) fn understood(input: &Value, conversation: &str) -> Understood {
        let near = if input["task"].is_object() { Some(&input["task"]) } else { focus(&input["tasks"], conversation, &input["reading"], input["latest"].as_str().unwrap_or_default()) };
        let known = near.map_or(&Value::Null, |task| &task["artifact"]["understanding"]);
        let held = &known["price_job"];
        let latest = clipped(input["latest"].as_str().unwrap_or_default());
        let source = if input["reading"]["full"] == true { &input["reading"] } else if held["text"] == latest.as_str() { held } else { &Value::Null };
        Understood { cleared: near.is_some_and(|task| matches!(task["artifact"]["draft"]["service_id"].as_str(), None | Some("" | "electric")) && cleared_for(&task["artifact"], &latest)), job: source["job"].as_str().map(str::to_owned), quantity: source["quantity"].as_u64() }
    }
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) use turn::*;

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = "run-1";

    fn read(raw: Value, latest: &str) -> Value { crate::reading::accept(&raw.to_string(), latest).expect("reading") }

    fn outlet(latest: &str) -> Value {
        read(json!({"scope": "service", "service": "electric", "danger": "none", "price": "now", "ask": [], "job": "thay ổ cắm", "quantity": 1, "quantity_quote": "1 cái"}), latest)
    }

    fn plain(latest: &str) -> Value { read(json!({"scope": "service"}), latest) }

    fn task(artifact: Value) -> Value { json!({"id": "t1", "kind": "service_request", "status": "waiting_for_input", "conversation_id": "c1", "artifact": artifact}) }

    fn asking(latest: &str, reading: &Value, tasks: Value, args: Value) -> Result<Value, &'static str> {
        ask(&json!({"tasks": tasks, "latest": latest, "reading": reading, "args": args}), "c1", RUN)
    }

    const LOOSE: &str = "Ổ cắm bếp lỏng chân, xài hổng chắc, thay 1 cái nhiêu tiền?";

    fn opened() -> Value {
        let shown = asking(LOOSE, &outlet(LOOSE), json!([]), json!({"topic": "danger", "question": "Ổ cắm này sao rồi bạn?", "job": "Thay 1 ổ cắm bếp lỏng chân", "options": ["Đẹp"]})).unwrap();
        assert_eq!(shown["prompt"], "Chỗ đó có nóng, khét, tóe lửa, tê tay hoặc dính nước không?");
        assert_eq!(shown["options"], json!(["Có dấu hiệu đó", "Không, vẫn bình thường", "Mình không chắc"]));
        assert_eq!((&shown["task_id"], &shown["artifact"]["draft"]["service_id"], &shown["artifact"]["understanding"]["price_request"]), (&Value::Null, &json!("electric"), &json!(LOOSE)));
        task(shown["artifact"].clone())
    }

    #[test]
    fn only_the_customers_own_answer_clears_a_doubt_and_the_price_continues_by_itself() {
        for (answer, danger, resume) in [("Không, vẫn bình thường", "cleared", true), ("ko có gì hết á", "cleared", true), ("không", "cleared", true),
            ("Có dấu hiệu đó", "confirmed", false), ("Mình không chắc", "unsure", false), ("có hơi nóng", "unsure", false), ("khi nào thợ tới?", "unsure", false),
            ("không nóng lắm", "unsure", false), ("không biết nữa", "unsure", false), ("không bình thường", "unsure", false), ("ko thấy bình thường", "unsure", false),
            ("không hề bình thường", "unsure", false), ("không, bình thường nha", "cleared", true)] {
            let settled = noted(&opened(), &plain(answer), answer, "run-2").expect("an answer is stored");
            assert_eq!(settled["artifact"]["understanding"]["danger"], danger, "{answer}");
            assert_eq!(settled["resume"].as_str(), resume.then_some(LOOSE), "{answer}");
            assert_eq!(settled["reading"]["price"], if resume { "now" } else { "none" }, "{answer}");
            assert_eq!(settled["artifact"]["draft"]["description"].as_str().unwrap().contains("thợ kiểm tra trước khi báo giá"), !resume, "{answer}");
        }
        let claimed = read(json!({"scope": "service", "service": "electric", "danger": "none", "danger_quote": "ok", "price": "now"}), "ok thay luôn đi, giá bao nhiêu?");
        assert_eq!(noted(&opened(), &claimed, "ok thay luôn đi, giá bao nhiêu?", "run-2").unwrap()["artifact"]["understanding"]["danger"], "unsure");
    }

    #[test]
    fn a_danger_belongs_to_its_own_job_even_beside_other_open_drafts() {
        let other = |id: &str, service: &str| { let mut draft = task(json!({"draft": {"description": "Giặt sofa 3 chỗ", "service_id": service, "missing": ["location"]}})); draft["id"] = json!(id); draft };
        let outlets = crate::market_evidence::scope_for("electrical.outlet-replace").unwrap();
        let sofa = crate::market_evidence::scope_for("upholstery.sofa-dust").unwrap();
        let price = "Vậy thay 1 ổ cắm giá bao nhiêu?";
        for before in [vec![other("s1", "sofa")], vec![other("s1", "sofa"), other("w1", "water")]] {
            for reading in [outlet(LOOSE), plain(LOOSE)] {
                let shown = asking(LOOSE, &reading, json!(before), json!({"topic": "danger", "job": "Thay 1 ổ cắm bếp lỏng chân"})).unwrap();
                assert_eq!((&shown["task_id"], &shown["artifact"]["draft"]["service_id"]), (&Value::Null, &json!("electric")));
                let mut asked = task(shown["artifact"].clone());
                asked["id"] = json!("e1");
                let mut tasks = before.clone();
                tasks.push(asked);
                assert!(answers_question(&json!(tasks), "c1", "Có dấu hiệu đó"));
                let open = focus(&json!(tasks), "c1", &plain("Có dấu hiệu đó"), "Có dấu hiệu đó").unwrap().clone();
                assert_eq!(open["id"], "e1");
                let answered = noted(&open, &plain("Có dấu hiệu đó"), "Có dấu hiệu đó", "run-2").unwrap()["artifact"].clone();
                tasks.last_mut().unwrap()["artifact"] = answered;
                assert_eq!(refusal(&json!({"tasks": tasks, "latest": price, "reading": outlet(price)}), "c1", outlets), Some(STATED_DANGER));
                assert_eq!(refusal(&json!({"tasks": tasks, "latest": "Giặt sofa 3 chỗ giá bao nhiêu?", "reading": plain("Giặt sofa 3 chỗ giá bao nhiêu?")}), "c1", sofa), None);
            }
        }
        let cooler = task(json!({"draft": {"description": "Máy lạnh bật lên nhảy cầu dao", "service_id": "air", "missing": ["location"]}}));
        assert!(focus(&json!([cooler]), "c1", &plain("cầu dao vẫn nhảy"), "cầu dao vẫn nhảy").is_some());
        assert!(focus(&json!([other("s1", "sofa")]), "c1", &plain("cầu dao vẫn nhảy"), "cầu dao vẫn nhảy").is_none());
        let mut unsorted = other("u1", "");
        unsorted["artifact"]["draft"]["description"] = json!("Nhờ thợ xem chỗ bếp");
        unsorted["artifact"]["understanding"] = json!({"danger": "confirmed", "coverage": null, "asked": [], "ask": [], "price_request": null});
        assert_eq!(refusal(&json!({"tasks": [other("e1", "electric"), unsorted], "latest": price, "reading": outlet(price)}), "c1", outlets), Some(STATED_DANGER));
        let filed_as = |text: &str, service: &str, danger: &str| task(json!({"draft": {"description": text, "service_id": service, "missing": ["location"]},
            "understanding": {"danger": danger, "coverage": null, "asked": [], "ask": [], "price_request": null}}));
        for (text, service, reason) in [("Thay 1 ổ cắm bếp", "minor-repair", Some(STATED_DANGER)), ("Vòi rỉ xuống ổ cắm bếp", "water", Some(STATED_DANGER)), ("Giặt sofa 3 chỗ", "", None), ("Thay vòi bếp", "water", None)] {
            assert_eq!(refusal(&json!({"tasks": [filed_as(text, service, "confirmed")], "latest": price, "reading": outlet(price)}), "c1", outlets), reason, "{text}");
        }
        let vague = read(json!({"scope": "service", "danger": "none", "price": "none", "ask": ["item"]}), "coi giúp em");
        assert_eq!(asking("coi giúp em", &vague, json!([other("s1", "sofa"), other("w1", "water")]), json!({"topic": "item"})).unwrap_err(), "one_open_draft_required");
    }

    #[test]
    fn a_message_about_one_job_never_answers_or_marks_the_question_of_another() {
        let sofa = "Sofa không có mùi gì, giặt 1 bộ giá bao nhiêu?";
        let denial = |service: Value| read(json!({"scope": "service", "service": service, "danger": "none", "danger_quote": "Sofa không có mùi gì", "price": "now", "quantity": 1, "quantity_quote": "1 bộ"}), sofa);
        assert!(focus(&json!([opened()]), "c1", &denial(json!("sofa")), sofa).is_none());
        let burnt = "Sofa không có mùi khét, còn ổ cắm thì hơi lạ";
        let half = read(json!({"scope": "service", "danger": "none", "danger_quote": "Sofa không có mùi khét", "price": "none"}), burnt);
        assert_eq!(half["denied"], true);
        assert_eq!(noted(&opened(), &half, burnt, "run-2").unwrap()["artifact"]["understanding"]["danger"], "unsure");
        let own = "ổ cắm không có mùi khét gì đâu";
        let whole = read(json!({"scope": "service", "danger": "none", "danger_quote": own, "price": "none"}), own);
        assert_eq!(noted(&opened(), &whole, own, "run-2").unwrap()["artifact"]["understanding"]["danger"], "cleared");
        let mut asked = task(json!({"draft": {"description": "Giặt sofa 3 chỗ", "service_id": "sofa", "missing": ["location"]},
            "understanding": {"danger": "none", "coverage": null, "asked": [{"topic": "item", "options": [], "run_id": RUN, "state": "waiting"}], "ask": [], "price_request": null}}));
        let outlets = "Ổ cắm bếp bị khét, thay 1 cái giá bao nhiêu?";
        assert!(focus(&json!([asked]), "c1", &outlet(outlets), outlets).is_none());
        let shown = asking(outlets, &outlet(outlets), json!([asked]), json!({"topic": "danger", "job": "Thay 1 ổ cắm bếp"})).unwrap();
        assert_eq!((&shown["task_id"], &shown["artifact"]["draft"]["service_id"]), (&Value::Null, &json!("electric")));
        asked["artifact"]["draft"] = json!({"description": "Tổng vệ sinh nhà 60m2", "service_id": "house-cleaning"});
        assert!(focus(&json!([asked]), "c1", &outlet(outlets), outlets).is_none());
        let waits = |text: &str, service: &str, options: Value| json!([task(json!({"draft": {"description": text, "service_id": service, "missing": ["location"]},
            "understanding": {"danger": "none", "coverage": null, "asked": [{"topic": "item", "options": options, "run_id": RUN, "state": "waiting"}], "ask": [], "price_request": null}}))]);
        let said = |service: Value, price: &str, latest: &str| read(json!({"scope": "service", "service": service, "danger": "none", "price": price}), latest);
        for (text, service, options, about, price, latest, stays) in [
            ("Thay vòi bếp", "water", json!(["Vòi bếp", "Nệm"]), json!("sofa"), "none", "Nệm", true),
            ("Sửa chỗ bị rỉ", "water", json!([]), json!("water"), "now", "Vòi bếp đó, giá bao nhiêu?", true),
            ("Nhờ thợ xem giúp", "", json!([]), json!("water"), "now", "Vòi bếp đó, giá bao nhiêu?", true),
            ("Thay vòi bếp", "water", json!([]), Value::Null, "none", "Gần bồn rửa đó", true),
            ("Thay vòi bếp", "water", json!([]), json!("sofa"), "none", "Còn sofa thì bị ố", false),
        ] {
            assert_eq!(focus(&waits(text, service, options), "c1", &said(about, price, latest), latest).is_some(), stays, "{text} {latest}");
        }
        let (mut first, mut second) = (opened(), opened());
        (first["id"], first["updated_at"]) = (json!("old"), json!("2026-12-24T01:00:00Z"));
        (second["id"], second["updated_at"]) = (json!("new"), json!("2026-12-24T02:00:00Z"));
        assert_eq!(focus(&json!([first, second]), "c1", &plain("không"), "không").unwrap()["id"], "new");
        assert_eq!(focus(&json!([second, first]), "c1", &plain("không"), "không").unwrap()["id"], "new");
    }

    #[test]
    fn an_earlier_warning_about_the_same_item_is_checked_before_its_price() {
        let price = "Vậy thay 1 ổ cắm giá bao nhiêu?";
        let known = |previous: Value, tasks: Value, latest: &str| { let read = remembered(&outlet(latest), &tasks, "c1", &previous, latest); (read["danger"].clone(), read["ask"][0] == "danger") };
        let blocked = (json!("unclear"), true);
        let free = (json!("none"), false);
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét"]), json!([]), price), blocked);
        assert_eq!(known(json!(["Ổ cắm bếp không có mùi khét"]), json!([]), price), free);
        assert_eq!(known(json!(["Quạt trần kêu to, có mùi khét"]), json!([]), price), free);
        let settled = noted(&opened(), &plain("không"), "không", "run-2").unwrap();
        let cleared = json!([task(settled["artifact"].clone())]);
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét", "không"]), cleared.clone(), price), free);
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét", "không", "giờ ổ cắm có mùi khét rồi"]), cleared.clone(), price), blocked);
        let mut water = settled["artifact"].clone();
        (water["draft"], water["understanding"]["price_job"]) = (json!({"description": "Thay vòi bếp", "service_id": "water"}), Value::Null);
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét", "không"]), json!([task(water.clone())]), price), blocked);
        let waiting = opened();
        assert_eq!(known(json!([LOOSE, "ổ cắm có mùi khét"]), json!([waiting]), "ổ cắm không có gì hết, giá bao nhiêu?").0, "none");
        let asks = |previous: Value, tasks: Value, service: &str, latest: &str| remembered(&read(json!({"scope": "service", "service": service, "danger": "none", "price": "now", "quantity": 1, "quantity_quote": "1"}), latest), &tasks, "c1", &previous, latest)["danger"].clone();
        for (previous, service, latest, danger) in [("Bếp bị rò rỉ gas", "water", "Vậy thay 1 vòi bếp giá bao nhiêu?", "unclear"), ("Máy lạnh rò điện", "aircon", "Vệ sinh 1 máy lạnh giá bao nhiêu?", "unclear"),
            ("Máy lạnh rò điện", "sofa", "Giặt 1 sofa giá bao nhiêu?", "none"), ("Ổ cắm bếp có mùi khét", "house-cleaning", "Vậy dọn 1 căn 60m2 giá bao nhiêu?", "none"), ("Ổ cắm bếp có mùi khét", "electric", "Vậy làm 1 cái giá bao nhiêu?", "unclear")] {
            assert_eq!(asks(json!([previous]), json!([]), service, latest), danger, "{previous} {latest}");
        }
        let answered = |text: &str, service: &str, danger: &str, answer: &str| json!([task(json!({"draft": {"description": text, "service_id": service, "missing": ["location"]},
            "understanding": {"danger": danger, "coverage": null, "asked": [{"topic": "danger", "options": [], "run_id": RUN, "state": "answered", "answer": answer}], "ask": [], "price_request": null}}))]);
        let bare = |previous: Value, tasks: Value| asks(previous, tasks, "", "Vậy làm 1 cái giá bao nhiêu?");
        assert_eq!(bare(json!(["Ổ cắm bếp có mùi khét"]), json!([task(json!({"draft": {"description": "Thay ổ cắm", "service_id": "minor-repair"}}))])), "unclear");
        assert_eq!(bare(json!(["Ổ cắm bếp có mùi khét"]), json!([task(json!({"draft": {"description": "Sửa chỗ bị rỉ", "service_id": "water"}}))])), "none");
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét", "có"]), answered("Thay ổ cắm", "electric", "unsure", "có"), price), blocked);
        assert_eq!(known(json!(["Ổ cắm bếp có mùi khét", "không"]), answered("Nhờ thợ xem giúp", "electric", "cleared", "không"), price), free);
        assert_eq!(known(json!(["Nhà em có mùi khét"]), json!([]), price), blocked);
        assert_eq!(asks(json!(["Cầu dao bị ướt"]), json!([]), "electric", "Vậy thay 1 cầu dao giá bao nhiêu?"), "unclear");
        assert_eq!(asks(json!(["Bếp bị rò rỉ gas", "không"]), json!([task(water)]), "water", "Vậy thay 1 vòi bếp giá bao nhiêu?"), "none");
    }

    #[test]
    fn a_new_warning_after_a_clear_answer_blocks_again_without_asking_twice() {
        let settled = noted(&opened(), &plain("không"), "không", "run-2").unwrap();
        let cleared = task(settled["artifact"].clone());
        let worse = "à mà giờ ổ cắm có mùi khét";
        let again = noted(&cleared, &plain(worse), worse, "run-3").unwrap();
        assert!(stated_danger(&again["artifact"]) == Some(STATED_DANGER));
        assert_eq!(asking(worse, &plain(worse), json!([task(again["artifact"].clone())]), json!({"topic": "danger"})).unwrap_err(), "already_asked");
    }

    #[test]
    fn a_job_gets_two_questions_one_at_a_time_and_danger_comes_first() {
        let latest = "nhờ thợ coi giúp";
        let vague = read(json!({"scope": "service", "service": "water", "danger": "none", "price": "none", "ask": ["item", "symptom", "quantity"]}), latest);
        let mut artifact = json!({"draft": {"description": "Nhờ thợ xem giúp", "service_id": "water", "missing": ["location"]}});
        for (topic, run) in [("item", "run-1"), ("symptom", "run-2")] {
            assert_eq!(next(&artifact, &vague), Some(topic));
            let shown = asking(latest, &vague, json!([task(artifact.clone())]), json!({"topic": topic, "question": "Bạn cần làm chỗ nào vậy?", "options": ["Bếp"]})).unwrap();
            assert_eq!(asking(latest, &vague, json!([task(shown["artifact"].clone())]), json!({"topic": "quantity"})).unwrap_err(), "one_question_at_a_time");
            artifact = noted(&task(shown["artifact"].clone()), &plain("Bếp"), "Bếp", &format!("{run}-next")).unwrap()["artifact"].clone();
        }
        assert_eq!(next(&artifact, &vague), None);
        let shock = "vòi nước chạm vô bị giật tê";
        assert_eq!(noted(&task(artifact.clone()), &plain(shock), shock, "run-9").unwrap()["artifact"]["understanding"]["danger"], "unsure");
        assert_eq!(asking(latest, &vague, json!([task(artifact)]), json!({"topic": "quantity"})).unwrap_err(), "question_limit_reached");
        assert_eq!(asking(LOOSE, &outlet(LOOSE), json!([]), json!({"topic": "quantity", "job": "Thay ổ cắm"})).unwrap_err(), "danger_question_comes_first");
    }

    #[test]
    fn a_home_area_is_priced_only_when_it_is_known_to_be_the_whole_home() {
        let latest = "nha 60m2 tong ve sinh het bao nhieu tien";
        let scope = crate::market_evidence::scope_for("cleaning.whole-home").unwrap();
        let reading = read(json!({"scope": "service", "service": "house-cleaning", "danger": "none", "price": "now", "quantity": 60, "quantity_quote": "60m2", "coverage": "single", "coverage_quote": "nha 60m2"}), latest);
        let input = |tasks: Value| json!({"tasks": tasks, "latest": latest, "reading": reading});
        assert_eq!(refusal(&input(json!([])), "c1", scope), Some(COVERAGE_ANSWER));
        let shown = asking(latest, &reading, json!([]), json!({"topic": "coverage", "job": "Tổng vệ sinh nhà 60m2"})).unwrap();
        for (answer, blocked) in [("Cả nhà, chỉ một tầng", None), ("Mới tính một tầng", Some("scope_details_required")), ("chưa biết", Some("scope_details_required"))] {
            let settled = noted(&task(shown["artifact"].clone()), &plain(answer), answer, "run-2").unwrap();
            assert_eq!(refusal(&input(json!([task(settled["artifact"].clone())])), "c1", scope), blocked, "{answer}");
            assert_eq!(settled["resume"].as_str(), Some(latest), "{answer}");
        }
    }

    #[test]
    fn a_missing_answer_is_asked_for_but_a_written_fault_goes_straight_to_a_worker() {
        for (latest, reason) in [(LOOSE, DANGER_ANSWER), ("Ổ cắm bị cháy đen, thay 1 cái nhiêu?", "electrical_condition_requires_inspection"),
            ("Ổ cắm dính nước mưa, thay 1 cái nhiêu?", "electrical_condition_requires_inspection")] {
            assert_eq!(explained("electrical_condition_requires_inspection", &json!({"latest": latest, "reading": outlet(latest), "tasks": []}), "c1"), reason, "{latest}");
        }
        let settled = noted(&opened(), &plain("không"), "không", "run-2").unwrap();
        let known = |latest: &str, conversation: &str| understood(&json!({"latest": latest, "reading": {}, "tasks": [task(settled["artifact"].clone())]}), conversation);
        assert_eq!((known(LOOSE, "c1").cleared, known(LOOSE, "c1").job.as_deref()), (true, Some("thay ổ cắm")));
        let switch = "Công tắc phòng ngủ cũng xài hổng chắc, thay 1 cái nhiêu tiền?";
        assert!(!known(switch, "c1").cleared);
        assert_eq!(noted(&task(settled["artifact"].clone()), &outlet(switch), switch, "run-3").unwrap()["artifact"]["understanding"]["danger"], "unsure");
        let mut sofa = settled["artifact"].clone();
        sofa["draft"]["service_id"] = json!("sofa");
        assert!(!understood(&json!({"latest": LOOSE, "reading": {}, "tasks": [task(sofa.clone())]}), "c1").cleared);
        assert_eq!(noted(&task(sofa), &outlet(switch), switch, "run-3"), None);
        assert_eq!((known("Thay vòi giá bao nhiêu", "c1").job, known(LOOSE, "c2").cleared), (None, false));
    }

    #[test]
    fn the_reply_model_is_told_which_single_fact_is_open() {
        let before = guidance(&seeded(&Value::Null, &outlet(LOOSE), LOOSE), &outlet(LOOSE));
        assert!(before.contains("still open: danger"), "{before}");
        let settled = noted(&opened(), &plain("không"), "không", "run-2").unwrap();
        assert!(guidance(&settled["artifact"], &plain("không")).contains("Do not ask about danger, item"));
    }

    #[test]
    fn a_danger_read_on_any_job_blocks_its_price() {
        let latest = "Vòi bình nóng lạnh sờ vô tê tay, thay 1 cái nhiêu?";
        let reading = read(json!({"scope": "service", "service": "water", "danger": "none", "price": "now", "ask": [], "quantity": 1, "quantity_quote": "1 cái"}), latest);
        let scope = crate::market_evidence::scope_for("plumbing.tap-drip").unwrap();
        assert_eq!(refusal(&json!({"tasks": [], "latest": latest, "reading": reading}), "c1", scope), Some(DANGER_ANSWER));
        assert_eq!(refusal(&json!({"tasks": [], "latest": "Sửa 1 vòi bếp rỉ nước giá bao nhiêu?", "reading": plain("Sửa 1 vòi bếp rỉ nước giá bao nhiêu?")}), "c1", scope), None);
    }

    #[test]
    fn changing_the_service_drops_a_clearance_but_never_a_warning() {
        let (electric, water) = (json!({"service_id": "electric"}), json!({"service_id": "water"}));
        assert_eq!(after_revision(&json!({"danger": "cleared", "coverage": "single"}), &electric, &water), json!({"danger": "none", "coverage": null}));
        assert_eq!(after_revision(&json!({"danger": "active"}), &electric, &water)["danger"], "active");
        assert_eq!(after_revision(&json!({"danger": "cleared"}), &electric, &electric)["danger"], "cleared");
    }

    #[test]
    fn the_worker_note_replaces_itself_instead_of_piling_up() {
        let mut artifact = json!({"draft": {"description": "Thay ổ cắm\nKael ghi: chưa rõ số lượng."}, "understanding": {"danger": "unsure"}});
        described(&mut artifact);
        described(&mut artifact);
        assert_eq!(artifact["draft"]["description"], "Thay ổ cắm\nKael ghi: khách chưa xác nhận chỗ này có an toàn hay không, thợ kiểm tra trước khi báo giá.");
        artifact["understanding"]["danger"] = json!("cleared");
        described(&mut artifact);
        assert_eq!(artifact["draft"]["description"], "Thay ổ cắm");
    }
}
