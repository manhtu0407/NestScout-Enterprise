use serde_json::{Map, Value, json};

use crate::tasks::service_category_label;

fn reopened(photos: &Value) -> bool { photos["status"] == "requested" && photos["previous"].is_object() }

fn in_effect(artifact: &Value) -> &Value {
    let photos = &artifact["photos"];
    if reopened(photos) { &photos["previous"] } else { photos }
}

fn taken_for(photos: &Value, category: Option<&str>) -> Value {
    let mark = |record: &Value| {
        let mut fields = record.as_object().cloned().unwrap_or_default();
        fields.remove("taken_for");
        fields.extend(category.map(|category| ("taken_for".to_owned(), json!(category))));
        Value::Object(fields)
    };
    let mut marked = mark(photos);
    if photos["previous"].is_object() { marked["previous"] = mark(&photos["previous"]); }
    marked
}

pub(crate) fn after_revision(photos: &Value, before: &Value, after: &Value) -> Option<Value> {
    let held = if reopened(photos) { &photos["previous"] } else { photos };
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let another_item = crate::job_measure::moves_to_another_item(&[&text(&held["seen"]["device"]), &text(&before["description"])], &text(&after["description"]));
    let (before, after) = (before["service_id"].as_str().unwrap_or_default(), after["service_id"].as_str().unwrap_or_default());
    let origin = held["taken_for"].as_str().or(photos["taken_for"].as_str()).unwrap_or(before);
    if !another_item && matches!(origin, "" | "other") { return Some(photos.clone()); }
    if !another_item && after.is_empty() { return Some(taken_for(photos, Some(origin))); }
    let mut kept = taken_for(photos, None);
    if !another_item && (origin == after || held["seen"]["service_id"] == after) { return Some(kept); }
    if photos["status"] != "requested" { return None; }
    kept["previous"] = Value::Null;
    kept["request"] = Value::Null;
    Some(kept)
}

pub(crate) fn hazardous(artifact: &Value) -> bool {
    artifact["photo_danger"].as_str().is_some_and(|danger| danger != "none")
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn hazard_near(tasks: &Value, conversation: &str, service: &str) -> Option<&'static str> {
    let filed = |task: &Value| {
        let known = |service: &Value| service.as_str().filter(|service| !matches!(*service, "" | "other")).map(str::to_owned);
        known(&task["artifact"]["draft"]["service_id"]).or_else(|| known(&in_effect(&task["artifact"])["seen"]["service_id"])).unwrap_or_default()
    };
    let near = |task: &&Value| task["conversation_id"] == conversation && match task["status"].as_str() {
        Some("failed" | "cancelled") => false,
        Some("completed") => filed(task) == service || filed(task).is_empty() && !matches!(service, "sofa" | "house-cleaning"),
        _ => true,
    };
    let doubtful = |task: &Value| service == "electric" && task["artifact"]["draft"]["description"].as_str()
        .is_some_and(|text| if crate::understanding::cleared(&task["artifact"]) { crate::job_measure::electrical_doubt(&crate::denials::still_said(text), &filed(task), true) }
            else { crate::job_measure::electrical_doubt(text, &filed(task), task["status"] == "completed") });
    let stated = |task: &Value| crate::understanding::stated_danger(&task["artifact"]).filter(|_| filed(task).is_empty() || filed(task) == service);
    tasks.as_array().into_iter().flatten().filter(near).find_map(|task| {
        if hazardous(&task["artifact"]) { Some("photo_hazard_requires_inspection") } else if let Some(reason) = stated(task) { Some(reason) } else { doubtful(task).then_some(crate::market_evidence::ELECTRICAL_DOUBT) }
    })
}

pub(crate) fn other_category(artifact: &Value) -> Option<&'static str> {
    let seen = in_effect(artifact)["seen"]["service_id"].as_str().filter(|seen| *seen != "other")?;
    (artifact["draft"]["service_id"] != seen).then(|| service_category_label(seen))
}

pub(crate) fn submission(artifact: &Value) -> Option<Value> {
    let photos = in_effect(artifact).as_object()?;
    let ids = photos.get("media_ids")?.as_array()?;
    let note = photos.get("note").and_then(Value::as_str).unwrap_or_default();
    let mut details = Map::new();
    if !ids.is_empty() { details.insert("Ảnh hiện trường".into(), json!(format!("{} ảnh", ids.len()))); }
    if !note.is_empty() { details.insert("Kael thấy trong ảnh".into(), json!(note)); }
    if let Some(category) = other_category(artifact) {
        let chosen = artifact["draft"]["service_id"].as_str().is_some_and(|service| !service.is_empty());
        details.insert("Mục theo ảnh".into(), json!(if chosen { format!("{category}, khác mục đang chọn") } else { category.to_owned() }));
    }
    Some(json!({"args": {"photos": ids, "photo_note": note}, "details": details}))
}
