use serde_json::Value;

use crate::util::valid_uuid;

#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Message(String),
    ImageMessage { text: String, media_id: String },
    Approval { decision: String, approval_id: String, fingerprint: String },
}

#[derive(Debug, Clone, PartialEq)]
pub struct TurnRequest {
    pub request_id: String,
    pub conversation_id: Option<String>,
    pub mode: String,
    pub action: Action,
}

pub const MAX_BODY_CHARS: usize = 16_384;

pub fn parse_turn_request(raw: &str, max_input_chars: usize) -> Option<TurnRequest> {
    let body: Value = serde_json::from_str(raw).ok()?;
    let record = body.as_object()?;
    if ["attachment_id", "attachments", "image", "images", "media_id"].iter().any(|key| record.contains_key(*key)) {
        return None;
    }
    let request_id = record.get("request_id")?.as_str().filter(|id| valid_uuid(id))?.to_ascii_lowercase();
    let conversation_id = match record.get("conversation_id")? {
        Value::Null => None,
        Value::String(id) if valid_uuid(id) => Some(id.to_ascii_lowercase()),
        _ => return None,
    };
    let mode = record.get("mode")?.as_str().filter(|mode| *mode == "client" || *mode == "worker")?.to_owned();
    let action = record.get("action")?.as_object()?;
    match action.get("type")?.as_str()? {
        "message" => {
            if ["attachment_id", "attachments", "image", "images"].iter().any(|key| action.contains_key(*key)) {
                return None;
            }
            let text = match action.get("text") {
                Some(value) => value.as_str()?.trim().to_owned(),
                None if action.contains_key("media_id") => String::new(),
                None => return None,
            };
            let length = text.encode_utf16().count();
            if length > max_input_chars {
                return None;
            }
            if let Some(value) = action.get("media_id") {
                let media_id = value.as_str().filter(|id| valid_uuid(id))?.to_ascii_lowercase();
                if mode != "client" { return None; }
                return Some(TurnRequest { request_id, conversation_id, mode, action: Action::ImageMessage { text, media_id } });
            }
            if length == 0 { return None; }
            Some(TurnRequest { request_id, conversation_id, mode, action: Action::Message(text) })
        }
        decision @ ("approve" | "reject" | "reconcile") => {
            if ["attachment_id", "attachments", "image", "images", "media_id"].iter().any(|key| action.contains_key(*key)) {
                return None;
            }
            if conversation_id.is_none() && decision != "reconcile" {
                return None;
            }
            let approval_id = action.get("approval_id")?.as_str().filter(|id| valid_uuid(id))?.to_ascii_lowercase();
            let fingerprint = action
                .get("fingerprint")?
                .as_str()
                .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))?
                .to_owned();
            Some(TurnRequest {
                request_id,
                conversation_id,
                mode,
                action: Action::Approval { decision: decision.to_owned(), approval_id, fingerprint },
            })
        }
        _ => None,
    }
}

pub fn user_text_for(action: &Action) -> String {
    match action {
        Action::Message(text) => text.clone(),
        Action::ImageMessage { text, .. } => text.clone(),
        Action::Approval { decision, .. } => match decision.as_str() {
            "reconcile" => "Kiểm tra lại thao tác đã xác nhận trước đó.".to_owned(),
            "approve" => "Đồng ý thực hiện thao tác Kael đề xuất.".to_owned(),
            _ => "Không thực hiện thao tác Kael đề xuất.".to_owned(),
        },
    }
}
