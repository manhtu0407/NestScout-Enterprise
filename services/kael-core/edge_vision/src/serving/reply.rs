use serde_json::{Map, Value, json};

use super::host::push;

pub type Headers = Vec<(&'static str, String)>;

pub enum Content {
    Empty,
    Text(String),
    Upstream(u32),
}

pub struct Reply {
    pub status: u16,
    pub headers: Headers,
    pub content: Content,
}

pub fn object(headers: &Headers) -> Value {
    Value::Object(headers.iter().map(|(name, value)| ((*name).to_owned(), json!(value))).collect::<Map<String, Value>>())
}

impl Reply {
    pub fn empty(status: u16) -> Self {
        Self { status, headers: Vec::new(), content: Content::Empty }
    }

    pub fn json(status: u16, body: &Value) -> Self {
        Self { status, headers: vec![("content-type", "application/json".to_owned())], content: Content::Text(body.to_string()) }
    }

    pub fn header(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.retain(|(known, _)| *known != name);
        self.headers.push((name, value.into()));
        self
    }

    pub fn private(self) -> Self {
        self.header("cache-control", "no-store")
    }

    pub fn send(self) {
        let mut command = json!({"op": "reply", "status": self.status, "headers": object(&self.headers)});
        match self.content {
            Content::Empty => {}
            Content::Text(text) => command["text"] = json!(text),
            Content::Upstream(id) => command["from"] = json!(id),
        }
        push(command);
    }
}

pub fn reason(status: u16, reason: &str) -> Reply {
    Reply::json(status, &json!({"reason": reason}))
}

pub const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-headers", "authorization, apikey, content-type, x-client-info, x-kael-readiness, x-kael-operation, x-kael-request-id, x-kael-conversation-id, x-kael-mode"),
    ("access-control-allow-methods", "GET, POST, OPTIONS"),
    ("access-control-expose-headers", "x-kael-run-id, x-kael-deployment, server-timing"),
];

pub fn open(mut reply: Reply) -> Reply {
    for (name, value) in CORS { reply = reply.header(name, value); }
    reply
}

pub fn failure_message(code: &str) -> &'static str {
    match code {
        "unauthenticated" => "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.",
        "invalid_request" => "Yêu cầu không hợp lệ.",
        "rate_limited" => "Kael đang nhận quá nhiều yêu cầu từ tài khoản này. Vui lòng thử lại sau ít phút.",
        "busy" => "Kael vẫn đang xử lý tin nhắn trước trong cuộc trò chuyện này.",
        "provider_unavailable" => "Kael tạm thời chưa kết nối được. Vui lòng thử lại sau.",
        "provider_error" => "Kael tạm thời gặp lỗi. Chưa có thao tác nào được thực hiện thêm; bạn có thể thử lại.",
        "incomplete_output" => "Phản hồi bị gián đoạn trước khi hoàn tất. Nội dung phía trên có thể chưa đầy đủ.",
        "budget_exhausted" => "Kael đã dừng vì đạt giới hạn xử lý hoặc ngân sách. Các bước đã ghi nhận vẫn được giữ.",
        "approval_invalid" => "Xác nhận này không còn hợp lệ. Chưa có thao tác nào được thực hiện.",
        "consent_required" => "Bạn cần bật chia sẻ dữ liệu với Kael trước khi tiếp tục. Tin nhắn chưa được gửi đi.",
        "cancelled" => "Lượt xử lý đã bị dừng.",
        _ => "Kael gặp trục trặc nên chưa xác nhận được kết quả. Hãy kiểm tra yêu cầu, báo giá hoặc công việc liên quan trước khi thử lại.",
    }
}

pub fn retryable(code: &str) -> bool {
    matches!(code, "rate_limited" | "busy" | "provider_error" | "incomplete_output" | "internal")
}

pub fn failure(status: u16, code: &str) -> Reply {
    open(Reply::json(status, &json!({"error": {"code": code, "message": failure_message(code), "retryable": retryable(code)}})))
}
