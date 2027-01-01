use serde_json::{Value, json};

pub const TASK_KINDS: [&str; 7] = [
    "general",
    "service_request",
    "customer_lookup",
    "worker_assist",
    "research",
    "writing",
    "workflow_action",
];

pub const MODEL_SETTABLE: [&str; 6] = ["running", "waiting_for_input", "paused", "completed", "failed", "cancelled"];

fn transitions(from: &str) -> &'static [&'static str] {
    match from {
        "pending" => &["running", "waiting_for_input", "cancelled"],
        "running" => &["waiting_for_input", "waiting_for_approval", "paused", "completed", "failed", "cancelled"],
        "waiting_for_input" => &["running", "waiting_for_approval", "paused", "cancelled"],
        "waiting_for_approval" => &["running", "waiting_for_input", "paused", "cancelled"],
        "paused" => &["running", "waiting_for_input", "cancelled"],
        _ => &[],
    }
}

pub fn can_transition(from: &str, to: &str) -> bool {
    from == to || transitions(from).contains(&to)
}

pub fn is_terminal(status: &str) -> bool {
    transitions(status).is_empty()
}

pub fn check_model_transition(task: &Value, to: &str) -> Result<(), &'static str> {
    let status = task["status"].as_str().unwrap_or("");
    if !MODEL_SETTABLE.contains(&to) {
        return Err("not_model_settable");
    }
    if status == "waiting_for_approval" && to == "running" {
        return Err("not_model_settable");
    }
    if !can_transition(status, to) {
        return Err("invalid_transition");
    }
    if to == "completed"
        && task["artifact"]["effect_required"] == Value::Bool(true)
        && task["artifact"]["effect_result"]["status"] != "succeeded"
    {
        return Err("effect_not_observed");
    }
    Ok(())
}

pub fn service_category_label(service: &str) -> &'static str {
    match service {
        "electric" => "Điện",
        "water" => "Nước",
        "aircon" => "Máy lạnh",
        "house-cleaning" => "Vệ sinh nhà",
        "minor-repair" => "Lắp đặt & sửa chữa nhỏ",
        "paint" => "Sơn",
        "sofa" => "Vệ sinh sofa",
        "other" => "Dịch vụ khác",
        _ => "Chưa xác định",
    }
}

pub fn task_view(task: &Value) -> Value {
    json!({
        "id": task["id"], "title": task["title"], "kind": task["kind"],
        "status": task["status"], "version": task["version"], "summary": task["summary"],
    })
}
#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn retitled(task: &Value, draft: &Value) -> Value {
    let (before, after) = (task["artifact"]["draft"]["description"].as_str().unwrap_or_default().trim(), draft["description"].as_str().unwrap_or_default().trim());
    if before.is_empty() || before == after { return task["title"].clone(); }
    lead(after).map_or_else(|| task["title"].clone(), |lead| json!(lead))
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn lead(description: &str) -> Option<String> {
    let text = description.trim();
    let end = ["(", ";", ":", "\n", ". "].iter().filter_map(|mark| text.find(mark)).min().unwrap_or(text.len());
    let lead = text[..end].trim().trim_end_matches(['.', ',']).trim_end();
    if lead.is_empty() { return None; }
    if lead.chars().count() <= TITLE_CHARS { return Some(lead.to_owned()); }
    let cut: String = lead.chars().take(TITLE_CHARS).collect();
    Some(format!("{}…", cut.rsplit_once(' ').map_or(cut.as_str(), |(kept, _)| kept).trim_end_matches(',')))
}

#[cfg(any(target_arch = "wasm32", test))]
const TITLE_CHARS: usize = 80;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_is_renamed_only_when_the_work_it_describes_changes() {
        let task = json!({"title": "Máy lạnh chạy nhưng không mát", "artifact": {"draft": {"description": "Máy lạnh Daikin chạy nhưng không mát."}}});
        let named = |description: &str| retitled(&task, &json!({"description": description}));
        assert_eq!(named("Vệ sinh 2 máy lạnh Daikin treo tường 1.5 ngựa (1 máy ở phòng khách, 1 máy ở phòng ngủ). Không cần sửa."), "Vệ sinh 2 máy lạnh Daikin treo tường 1.5 ngựa");
        assert_eq!(named("Thay 2 ổ điện bị lỏng: 1 ổ ở phòng khách, 1 ổ ở phòng ngủ."), "Thay 2 ổ điện bị lỏng");
        assert_eq!(named("Máy lạnh Daikin chạy nhưng không mát."), "Máy lạnh chạy nhưng không mát");
        assert_eq!(named("  "), "Máy lạnh chạy nhưng không mát");
        assert_eq!(retitled(&json!({"title": "Rò nước", "artifact": {}}), &json!({"description": "Vòi bếp rỉ nước ở chân vòi"})), "Rò nước");
        let long = named(&"thông ống thoát nước ".repeat(12));
        assert!(long.as_str().unwrap().chars().count() <= TITLE_CHARS + 1 && long.as_str().unwrap().ends_with('…'), "{long}");
    }
}
