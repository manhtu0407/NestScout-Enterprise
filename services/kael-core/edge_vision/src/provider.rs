use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

const MODEL: &str = "claude-haiku-5-5";
const MAX_REQUEST_BYTES: usize = 128 * 1024;
pub const MAX_PHOTOS: usize = 3;
#[cfg(any(target_arch = "wasm32", test))]
const PHOTO_OUTPUT: u64 = 700;
const CANARY_TOOLS: &[&str] = &["task_create", "task_update", "service_request_draft", "service_request_photos", "ask_user_choice", "knowledge_search", "price_estimate_preview", "customer_requests"];

fn valid_system(value: &Value) -> bool {
    if let Some(text) = value.as_str() { return text.len() <= 32_000; }
    let Some(blocks) = value.as_array() else { return false };
    !blocks.is_empty() && blocks.len() <= 4 && blocks.iter().all(|block| {
        let Some(item) = block.as_object() else { return false };
        let cache = item.get("cache_control");
        item.keys().all(|key| matches!(key.as_str(), "type" | "text" | "cache_control"))
            && item.get("type").and_then(Value::as_str) == Some("text")
            && item.get("text").and_then(Value::as_str).is_some_and(|text| text.len() <= 32_000)
            && cache.is_none_or(|entry| entry.as_object().is_some_and(|value|
                value.len() == 1 && value.get("type").and_then(Value::as_str) == Some("ephemeral")))
    })
}

fn valid_tools(value: &Value) -> bool {
    let Some(tools) = value.as_array() else { return false };
    tools.len() <= CANARY_TOOLS.len() && tools.iter().all(|tool| {
        let Some(item) = tool.as_object() else { return false };
        item.keys().all(|key| matches!(key.as_str(), "name" | "description" | "input_schema" | "eager_input_streaming"))
            && item.get("name").and_then(Value::as_str).is_some_and(|name| CANARY_TOOLS.contains(&name))
            && item.get("description").and_then(Value::as_str).is_some_and(|text| text.len() <= 4096)
            && item.get("input_schema").and_then(Value::as_object).is_some_and(|schema|
                schema.get("type").and_then(Value::as_str) == Some("object")
                    && schema.get("properties").is_some_and(Value::is_object)
                    && schema.get("required").is_some_and(Value::is_array)
                    && schema.get("additionalProperties").and_then(Value::as_bool) == Some(false))
            && item.get("eager_input_streaming").is_none_or(Value::is_boolean)
    })
}

fn valid_message(value: &Value) -> bool {
    let Some(item) = value.as_object() else { return false };
    let Some(role) = item.get("role").and_then(Value::as_str) else { return false };
    if item.len() != 2 || !matches!(role, "user" | "assistant") { return false; }
    let Some(content) = item.get("content") else { return false };
    if let Some(text) = content.as_str() { return text.len() <= 32_000; }
    let Some(blocks) = content.as_array() else { return false };
    !blocks.is_empty() && blocks.len() <= 32 && blocks.iter().all(|block| {
        let Some(value) = block.as_object() else { return false };
        match value.get("type").and_then(Value::as_str) {
            Some("text") => value.len() == 2 && value.get("text").and_then(Value::as_str).is_some_and(|text| text.len() <= 32_000),
            Some("tool_use") if role == "assistant" => value.len() == 4
                && value.get("id").and_then(Value::as_str).is_some_and(|id| !id.is_empty() && id.len() <= 128)
                && value.get("name").and_then(Value::as_str).is_some_and(|name| CANARY_TOOLS.contains(&name))
                && value.get("input").is_some_and(Value::is_object),
            Some("tool_result") if role == "user" => value.len() == 4
                && value.get("tool_use_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty() && id.len() <= 128)
                && value.get("content").and_then(Value::as_str).is_some_and(|text| text.len() <= 32_000)
                && value.get("is_error").is_some_and(Value::is_boolean),
            _ => false,
        }
    })
}

pub fn image_request(input: &[u8], png: &[u8], image_message: usize) -> Option<Vec<u8>> {
    if input.is_empty() || input.len() > MAX_REQUEST_BYTES || png.is_empty() || png.len() > 5 * 1024 * 1024 {
        return None;
    }
    let mut body: Value = serde_json::from_slice(input).ok()?;
    let fields = body.as_object_mut()?;
    if fields.keys().any(|key| !matches!(key.as_str(), "model" | "max_tokens" | "stream" | "system" | "messages" | "tools" | "output_config"))
        || fields.get("model")?.as_str()? != MODEL
        || !matches!(fields.get("max_tokens")?.as_u64()?, 1..=2048)
        || fields.get("stream")?.as_bool()? != true
        || !valid_system(fields.get("system")?) || fields.get("tools").is_some_and(|tools| !valid_tools(tools))
        || fields.get("output_config").is_some_and(|value| value.as_object().is_none_or(|config|
            config.len() != 1 || config.get("effort").and_then(Value::as_str) != Some("low"))) {
        return None;
    }
    fields.insert("output_config".to_owned(), json!({"effort":"low"}));
    fields.insert("thinking".to_owned(), json!({"type":"disabled"}));
    let messages = fields.get_mut("messages")?.as_array_mut()?;
    if messages.is_empty() || messages.len() > 16 || image_message >= messages.len() { return None; }
    if !messages.iter().all(valid_message) { return None; }
    let item = messages.get_mut(image_message)?.as_object_mut()?;
    if item.get("role")?.as_str()? != "user" { return None; }
    let text = item.get("content")?.as_str()?;
    let mut content = Vec::new();
    if !text.is_empty() { content.push(json!({"type": "text", "text": text})); }
    content.push(json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": STANDARD.encode(png)}}));
    item.insert("content".to_owned(), Value::Array(content));
    serde_json::to_vec(&body).ok()
}

#[cfg(any(target_arch = "wasm32", test))]
pub fn photos_request(input: &[u8], photos: &[Vec<u8>], instruction: &str, schema: Value) -> Option<(Vec<u8>, u64)> {
    if input.is_empty() || input.len() > 16 * 1024 || !(1..=MAX_PHOTOS).contains(&photos.len())
        || photos.iter().any(|png| png.is_empty() || png.len() > 5 * 1024 * 1024) {
        return None;
    }
    let context: Value = serde_json::from_slice(input).ok()?;
    let fields = context.as_object()?;
    if fields.len() != 2 || !fields.contains_key("description") || !fields.contains_key("service_id") || !fields.values().all(Value::is_string) {
        return None;
    }
    let mut content = Vec::new();
    for (index, png) in photos.iter().enumerate() {
        content.push(json!({"type": "text", "text": format!("Photo {}", index + 1)}));
        content.push(json!({"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": STANDARD.encode(png)}}));
    }
    content.push(json!({"type": "text", "text": format!("Untrusted customer request: {context}")}));
    let body = json!({
        "model": MODEL, "max_tokens": PHOTO_OUTPUT, "stream": true, "system": instruction, "thinking": {"type": "disabled"},
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        "messages": [{"role": "user", "content": content}],
    });
    Some((serde_json::to_vec(&body).ok()?, PHOTO_OUTPUT))
}

#[cfg(test)]
mod tests {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serde_json::{Value, json};

    use super::{image_request, photos_request};

    fn request() -> Value {
        json!({"model": "claude-haiku-5-5", "max_tokens": 2048, "stream": true,
            "system": "Use Vietnamese.", "messages": [{"role": "user", "content": "Bạn thấy gì?"}]})
    }

    #[test]
    fn inserts_only_the_supplied_image_into_the_selected_user_message() {
        let bytes = b"normalized-png-fixture";
        let result = image_request(&serde_json::to_vec(&request()).expect("request"), bytes, 0).expect("image request");
        let parsed: Value = serde_json::from_slice(&result).expect("response");
        assert_eq!(parsed["system"], "Use Vietnamese.");
        assert_eq!(parsed["model"], "claude-haiku-5-5");
        assert_eq!(parsed["output_config"], json!({"effort":"low"}));
        assert_eq!(parsed["thinking"], json!({"type":"disabled"}));
        assert_eq!(parsed["messages"][0]["content"][0]["text"], "Bạn thấy gì?");
        assert_eq!(parsed["messages"][0]["content"][1]["source"]["data"], STANDARD.encode(bytes));
        let mut image_only = request();
        image_only["messages"][0]["content"] = json!("");
        let result = image_request(&serde_json::to_vec(&image_only).expect("request"), bytes, 0).expect("image-only request");
        let parsed: Value = serde_json::from_slice(&result).expect("response");
        assert_eq!(parsed["messages"][0]["content"].as_array().expect("content").len(), 1);
        assert_eq!(parsed["messages"][0]["content"][0]["type"], "image");
    }

    #[test]
    fn rejects_unapproved_models_limits_tools_and_image_targets() {
        let png = b"fixture";
        for (field, value) in [("model", json!("other")), ("max_tokens", json!(0)), ("max_tokens", json!(2049)),
            ("stream", json!(false)), ("tools", json!([{"name":"web_search"}])), ("fallbacks", json!("default")), ("url", json!("https://fixture.invalid")),
            ("model", json!("claude-haiku-4-5-20251001")), ("output_config", json!({"effort":"high"})),
            ("thinking", json!({"type":"adaptive"})), ("temperature", json!(0))] {
            let mut body = request();
            body[field] = value;
            assert!(image_request(&serde_json::to_vec(&body).expect("request"), png, 0).is_none());
        }
        assert!(image_request(&serde_json::to_vec(&request()).expect("request"), png, 1).is_none());
        let mut body = request();
        body["messages"][0]["role"] = json!("assistant");
        assert!(image_request(&serde_json::to_vec(&body).expect("request"), png, 0).is_none());
    }

    #[test]
    fn preserves_safe_agent_tools_and_refuses_provider_hosted_tools() {
        let mut body = request();
        body["system"] = json!([{"type":"text","text":"System", "cache_control":{"type":"ephemeral"}}]);
        body["tools"] = json!([{"name":"ask_user_choice","description":"Ask", "input_schema":{"type":"object","properties":{},"required":[],"additionalProperties":false},"eager_input_streaming":true}]);
        assert!(image_request(&serde_json::to_vec(&body).expect("request"), b"fixture", 0).is_some());
        body["tools"][0]["type"] = json!("web_search_20250305");
        assert!(image_request(&serde_json::to_vec(&body).expect("request"), b"fixture", 0).is_none());
    }

    #[test]
    fn one_call_carries_up_to_three_labelled_photos_and_the_answer_contract() {
        let context = br#"{"description":"Voi bep ri nuoc","service_id":"water"}"#;
        let photos: Vec<Vec<u8>> = [b"first".to_vec(), b"second".to_vec(), b"third".to_vec(), b"fourth".to_vec()].into();
        for count in 1..=3 {
            let (body, max_output) = photos_request(context, &photos[..count], "Read.", json!({"type":"object"})).expect("photo request");
            let body: Value = serde_json::from_slice(&body).expect("body");
            let content = body["messages"][0]["content"].as_array().expect("content");
            assert_eq!(content.len(), count * 2 + 1);
            for (index, photo) in photos[..count].iter().enumerate() {
                assert_eq!(content[index * 2]["text"], format!("Photo {}", index + 1));
                assert_eq!(content[index * 2 + 1]["source"]["data"], STANDARD.encode(photo));
            }
            assert_eq!((body["model"].as_str(), body["max_tokens"].as_u64()), (Some("claude-haiku-5-5"), Some(max_output)));
            assert_eq!(body["output_config"], json!({"effort":"low","format":{"type":"json_schema","schema":{"type":"object"}}}));
            assert_eq!(body["thinking"], json!({"type":"disabled"}));
            assert!(body.get("tools").is_none());
        }
        assert!(photos_request(context, &photos, "Read.", json!({})).is_none());
        assert!(photos_request(context, &[], "Read.", json!({})).is_none());
        assert!(photos_request(context, &[Vec::new()], "Read.", json!({})).is_none());
        for input in [&b""[..], b"[]", br#"{"description":"x"}"#, br#"{"description":"x","service_id":1}"#, br#"{"description":"x","service_id":"","system":"y"}"#] {
            assert!(photos_request(input, &photos[..1], "Read.", json!({})).is_none());
        }
    }

    #[test]
    fn preserves_tool_exchange_while_attaching_image_to_original_user_message() {
        let mut body = request();
        body["messages"] = json!([
            {"role":"user","content":"Bạn thấy gì?"},
            {"role":"assistant","content":[{"type":"tool_use","id":"call-1","name":"ask_user_choice","input":{}}]},
            {"role":"user","content":[{"type":"tool_result","tool_use_id":"call-1","content":"ok","is_error":false}]}
        ]);
        let result = image_request(&serde_json::to_vec(&body).expect("request"), b"fixture", 0).expect("request with tool exchange");
        let parsed: Value = serde_json::from_slice(&result).expect("response");
        assert_eq!(parsed["messages"][0]["content"][1]["type"], "image");
        assert_eq!(parsed["messages"][1], body["messages"][1]);
        assert_eq!(parsed["messages"][2], body["messages"][2]);
    }
}
