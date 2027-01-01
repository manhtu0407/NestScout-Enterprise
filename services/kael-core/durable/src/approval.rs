use serde_json::{Value, json};

use crate::backend::Reply;
use crate::policy::confirmable_tools;
use crate::runctx::{Fail, RunContext, text_of};
use crate::store::Outcome;
use crate::tasks::task_view;
use crate::util::open_price_basis;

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
        _ => "Kael gặp lỗi nội bộ. Chưa có thao tác nào được báo là thành công.",
    }
}

pub fn is_retryable(code: &str) -> bool {
    matches!(code, "rate_limited" | "busy" | "provider_error" | "incomplete_output" | "internal")
}

fn invalid_approval(status: &str) -> &'static str {
    match status {
        "expired" => "Xác nhận đã hết hạn. Chưa có thao tác nào được thực hiện; hãy yêu cầu Kael chuẩn bị lại.",
        "mismatch" => "Nội dung xác nhận không khớp với bản nháp hiện tại. Chưa có thao tác nào được thực hiện.",
        "stale" => "Bản nháp đã thay đổi sau khi tạo xác nhận. Chưa có thao tác nào được thực hiện.",
        "rejected" => "Bước này đã được hủy trước đó. Chưa có thao tác nào được thực hiện.",
        "consumed" => "Bước này đã được xác nhận trước đó nên không thể hủy nữa.",
        "unconfirmed" => "Bước này chưa được bạn xác nhận nên không có gì để kiểm tra lại. Chưa có thao tác nào được thực hiện.",
        "unresolved" => "Một yêu cầu bạn đã xác nhận trước đó vẫn chưa rõ kết quả. Hãy bấm \"Kiểm tra lại\" trên yêu cầu đó trước; xác nhận này chưa gửi gì và vẫn được giữ đến khi hết hạn.",
        "busy" => "Yêu cầu này đang được kiểm tra ở một lượt khác. Chưa có thao tác nào được thực hiện thêm; vui lòng thử lại sau ít phút.",
        "unavailable" => "Thao tác này hiện không khả dụng cho tài khoản hoặc chế độ đang dùng. Chưa có thao tác nào được thực hiện; bạn vẫn có thể tiếp tục trò chuyện với Kael.",
        _ => "Không tìm thấy xác nhận hợp lệ cho tài khoản này. Chưa có thao tác nào được thực hiện.",
    }
}

const WORKFLOW_REFUSED: &str = "Hệ thống chưa thực hiện thao tác này vì dữ liệu đã thay đổi hoặc không còn hợp lệ. Chưa có gì thay đổi; hãy xem lại trạng thái mới nhất.";
const WORKFLOW_UNCERTAIN: &str = "Chưa xác định được thao tác đã được ghi nhận hay chưa, nên Kael chưa báo là đã xong. Bạn có thể bấm \"Kiểm tra lại\": Kael dùng lại đúng thao tác bạn đã xác nhận. Nếu hệ thống đã ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, chính thao tác đó được hoàn tất. Không có thao tác thứ hai và không cần xác nhận lại.";
const WORKFLOW_NOT_APPLIED: &str = "Hệ thống đã kiểm tra và xác nhận thao tác này chưa được thực hiện, nên chưa có gì thay đổi. Kael không thử lại thao tác đã xác nhận đó; nếu vẫn muốn, hãy nhờ Kael tạo một xác nhận mới.";
const SUBMIT_UNCERTAIN: &str = "Chưa xác định được yêu cầu đã được ghi nhận hay chưa, nên Kael chưa báo là đã gửi. Bạn có thể bấm \"Kiểm tra lại\": Kael dùng lại đúng lần gửi bạn đã xác nhận với cùng mã gửi. Nếu yêu cầu đã được ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, lần gửi đó được hoàn tất. Không có yêu cầu thứ hai và không cần xác nhận lại.";
const PRICING_UNAVAILABLE: &str = "Chưa có giá chính thức được xác minh. Không có việc chấp nhận báo giá, nhận việc hay phê duyệt thay đổi giá nào được ghi nhận; bạn vẫn có thể xem hoặc từ chối.";

fn pricing_verified(args: &Value) -> bool {
    args["pricing_basis"] == "production_catalog" && args["production_price_verified"] == true
}

struct Copy {
    label: &'static str,
    kind: &'static str,
    refused: &'static str,
    uncertain: &'static str,
}

fn effect_copy(tool: &str, args: &Value) -> Copy {
    let flow = |label, kind| Copy { label, kind, refused: WORKFLOW_REFUSED, uncertain: WORKFLOW_UNCERTAIN };
    match tool {
        "service_quote_decision" => {
            if args["decision"] == "accepted" {
                Copy { label: "Đang chấp nhận báo giá", kind: "service_quote", refused: if pricing_verified(args) { WORKFLOW_REFUSED } else { PRICING_UNAVAILABLE }, uncertain: WORKFLOW_UNCERTAIN }
            } else { flow("Đang từ chối báo giá", "service_quote") }
        }
        "work_submission_decision" => {
            if args["decision"] == "accepted" { flow("Đang nghiệm thu công việc", "service_submission") } else { flow("Đang gửi yêu cầu sửa lại", "service_submission") }
        }
        "worker_offer_decision" => {
            if args["decision"] == "accept" {
                Copy {
                    label: "Đang xác nhận đồng ý nhận việc",
                    kind: "service_invitation",
                    refused: if pricing_verified(args) { WORKFLOW_REFUSED } else { PRICING_UNAVAILABLE },
                    uncertain: WORKFLOW_UNCERTAIN,
                }
            } else {
                flow("Đang từ chối lời mời", "service_invitation")
            }
        }
        "worker_job_advance" => flow("Đang cập nhật tiến độ", "service_job"),
        "job_change_request" => Copy {
            label: "Đang gửi đề nghị thay đổi",
            kind: "job_change_request",
            refused: "Hệ thống chưa gửi đề nghị vì công việc đã thay đổi, đang có đề nghị khác hoặc không cho phép thay đổi lúc này. Chưa có gì thay đổi; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "job_change_decision" => Copy {
            label: match args["decision"].as_str() {
                Some("agreed") => "Đang ghi nhận việc đồng ý đề nghị",
                Some("declined") => "Đang ghi nhận việc từ chối đề nghị",
                _ => "Đang rút đề nghị",
            },
            kind: "job_change_request",
            refused: "Hệ thống chưa ghi nhận phản hồi vì đề nghị đã đóng, công việc đã thay đổi hoặc không còn thực hiện được. Chưa có gì thay đổi; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "scope_change_decision" => Copy {
            label: "Đang ghi nhận quyết định về phạm vi và giá",
            kind: "service_scope_change",
            refused: if args["decision"] == "approved" && !pricing_verified(args) { PRICING_UNAVAILABLE } else { "Hệ thống chưa ghi nhận quyết định vì đề nghị hoặc công việc đã thay đổi. Phạm vi và giá hiện tại được giữ nguyên; hãy xem lại trạng thái mới nhất." },
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "service_dispute_open" => Copy {
            label: "Đang gửi khiếu nại",
            kind: "service_case",
            refused: "Hệ thống chưa nhận khiếu nại vì công việc đã thay đổi hoặc không còn chờ nghiệm thu. Chưa có khiếu nại nào được tạo; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "service_aftercare_open" => Copy {
            label: "Đang gửi yêu cầu bảo hành",
            kind: "service_case",
            refused: "Hệ thống chưa nhận yêu cầu bảo hành vì công việc chưa hoàn tất, đã có yêu cầu đang xử lý hoặc đã thay đổi. Chưa có yêu cầu nào được tạo; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "service_request_redispatch" => Copy {
            label: "Đang mời thêm thợ",
            kind: "dispatch_round",
            refused: "Hệ thống chưa mời thêm thợ: yêu cầu đã thay đổi, chưa đến lúc thử lại hoặc chưa có thợ phù hợp. Chưa có gì thay đổi; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        "service_request_cancel" => Copy {
            label: "Đang hủy yêu cầu",
            kind: "service_request",
            refused: "Hệ thống chưa hủy yêu cầu này vì thợ đã lên đường hoặc yêu cầu đã thay đổi. Chưa có gì thay đổi; hãy xem lại trạng thái mới nhất.",
            uncertain: WORKFLOW_UNCERTAIN,
        },
        _ => Copy {
            label: "Đang gửi yêu cầu dịch vụ",
            kind: "service_request",
            refused: "Hệ thống chưa nhận yêu cầu này. Bản nháp vẫn được giữ; chưa có yêu cầu nào được gửi.",
            uncertain: SUBMIT_UNCERTAIN,
        },
    }
}

fn effect_done(tool: &str, args: &Value, code: &str) -> String {
    match tool {
        "service_quote_decision" => {
            if args["decision"] == "accepted" {
                "Đã chấp nhận báo giá. Đây mới là thỏa thuận về phạm vi và giá: chưa có thợ nhận việc, chưa có lịch hẹn và chưa có thanh toán nào được xác nhận.".to_owned()
            } else {
                "Đã từ chối báo giá này. Yêu cầu của bạn vẫn được giữ.".to_owned()
            }
        }
        "work_submission_decision" => {
            if args["decision"] == "accepted" {
                "Đã nghiệm thu công việc. Việc thanh toán chưa được xác nhận trong ứng dụng.".to_owned()
            } else {
                "Đã gửi yêu cầu thợ sửa lại kèm lý do của bạn. Công việc chưa được nghiệm thu.".to_owned()
            }
        }
        "worker_offer_decision" => {
            if args["decision"] == "accept" {
                "Đã ghi nhận bạn đồng ý nhận việc. Nếu đơn cần đặt cọc, đây mới là bước giữ chỗ; công việc CHƯA được giao. Hãy xem trạng thái Chờ khách cọc hoặc Đã nhận trong mục Công việc trước khi di chuyển.".to_owned()
            } else {
                "Đã từ chối lời mời này.".to_owned()
            }
        }
        "worker_job_advance" => match args["next"].as_str() {
            Some("en_route") => "Đã cập nhật: bạn đang trên đường tới nhà khách.",
            Some("arrived") => "Đã cập nhật: bạn đã đến nơi.",
            Some("working") => "Đã cập nhật: bạn đã bắt đầu làm việc.",
            _ => "Đã cập nhật tiến độ.",
        }
        .to_owned(),
        "job_change_request" => "Đã gửi đề nghị tới bên kia. Đề nghị CHƯA có hiệu lực: lịch hoặc công việc chỉ thay đổi khi bên kia đồng ý. Chưa có phí, hoàn tiền hay khoản phạt nào được quyết định.".to_owned(),
        "job_change_decision" => match (args["decision"].as_str(), args["kind"].as_str()) {
            (Some("agreed"), Some("cancel")) => "Đã đồng ý hủy việc. Việc hoàn tiền, nếu có, chỉ được ghi nhận khi hệ thống xác nhận; chưa có khoản phạt nào được áp dụng.",
            (Some("agreed"), _) => "Đã đồng ý đổi lịch. Hệ thống đã cập nhật lịch hẹn theo đề nghị.",
            (Some("declined"), _) => "Đã từ chối đề nghị. Thỏa thuận hiện tại được giữ nguyên.",
            _ => "Đã rút đề nghị. Thỏa thuận hiện tại được giữ nguyên.",
        }
        .to_owned(),
        "scope_change_decision" => if args["decision"] == "approved" {
            "Đã đồng ý thay đổi phạm vi và giá. Việc này chưa phải là thanh toán; thanh toán chỉ được ghi nhận khi hệ thống xác minh.".to_owned()
        } else {
            "Đã từ chối đề nghị. Phạm vi và giá hiện tại được giữ nguyên.".to_owned()
        },
        "service_dispute_open" => format!(
            "Đã ghi nhận khiếu nại{code}. Đây mới là bước gửi: bộ phận hỗ trợ sẽ xem xét, chưa có kết luận, hoàn tiền hay xử lý thợ nào."
        ),
        "service_aftercare_open" => format!(
            "Đã ghi nhận yêu cầu bảo hành{code}. Đây chưa phải cam kết bảo hành, làm lại miễn phí hay hoàn tiền; công việc đã hoàn tất không bị thay đổi."
        ),
        "service_request_redispatch" => "Đã mời thêm thợ cho yêu cầu này. Chưa có thợ nhận việc: yêu cầu chỉ được giao khi một thợ xác nhận.".to_owned(),
        "service_request_cancel" => "Đã hủy yêu cầu. Các lời mời đang mở đã được đóng; thợ đã nhận việc, nếu có, được báo ngay.".to_owned(),
        _ => format!(
            "Đã gửi yêu cầu dịch vụ{code}. Đây mới là bước gửi yêu cầu: chưa có thợ, báo giá hay lịch hẹn nào được xác nhận."
        ),
    }
}

fn order_code(ctx: &RunContext, tool: &str, args: &Value, resource: &str) -> String {
    crate::order_reference::lookup(tool, args, resource).and_then(|path| ctx.get(&path).ok())
        .map_or_else(String::new, |rows| crate::order_reference::noted(&rows))
}

#[derive(Debug, PartialEq)]
pub enum Effect {
    Succeeded(String),
    Failed(String),
    Uncertain(String),
    NotApplied(String),
}

struct Evidence {
    path: String,
    body: Option<Value>,
    observed: Box<dyn Fn(&Value) -> Option<String>>,
}

struct EffectCall {
    path: String,
    body: Value,
    refusals: &'static [u16],
    sqlstate_refuses: bool,
    integer_resource_job: Option<String>,
    unsuccessful_at_zero: Option<&'static str>,
    evidence: Option<Evidence>,
    readback: bool,
    text_result: Option<(String, String)>,
}

fn row_read(table: &str, columns: &str, key: &str, value: &Value) -> String {
    format!("{table}?select={columns}&{key}=eq.{}", text_of(value))
}

fn text_id(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn effect_call(approval_id: &str, tool: &str, args: &Value) -> Option<EffectCall> {
    if tool == "service_request_submit" {
        let description = text_of(&args["description"]);
        let preferred = text_of(&args["preferred_time"]);
        let location = args["location"].as_str().unwrap_or("").to_owned();
        let service = args["service_id"].as_str().filter(|id| !id.is_empty());
        return Some(EffectCall {
            path: "rpc/submit_service_request".into(),
            body: json!({
                "p_submission_key": approval_id,
                "p_description": if preferred.is_empty() || args["preferred_time"].is_null() { description } else { format!("{description}\nThời gian mong muốn: {preferred}") },
                "p_location": location,
                "p_service_id": service.map_or(Value::Null, Value::from),
            }),
            refusals: &[400, 422],
            sqlstate_refuses: false,
            integer_resource_job: None,
            unsuccessful_at_zero: None,
            evidence: None,
            readback: false,
            text_result: None,
        });
    }
    let refusals: &'static [u16] = &[400, 403, 409, 422];
    let build = |path: &str, body: Value, evidence: Option<Evidence>, job: Option<String>| EffectCall {
        path: path.into(),
        body,
        refusals,
        sqlstate_refuses: true,
        integer_resource_job: job,
        unsuccessful_at_zero: None,
        evidence,
        readback: false,
        text_result: None,
    };
    match tool {
        "service_quote_decision" => {
            let accepting = args["decision"] == "accepted";
            let column = if accepting { "accepted_at" } else { "rejected_at" };
            Some(build(
                if accepting { "rpc/accept_service_quote" } else { "rpc/reject_service_quote" },
                json!({"p_quote_id": args["quote_id"], "p_version": args["quote_version"]}),
                Some(Evidence {
                    path: row_read("service_quotes", "id,accepted_at,rejected_at", "id", &args["quote_id"]),
                    body: None,
                    observed: Box::new(move |row| row[column].is_string().then(|| text_id(&row["id"])).flatten()),
                }),
                None,
            ))
        }
        "work_submission_decision" => {
            let decision = args["decision"].clone();
            Some(build(
                "rpc/decide_service_submission",
                json!({
                    "p_submission_id": args["submission_id"], "p_version": args["job_version"], "p_decision": args["decision"],
                    "p_reason": if args["decision"] == "accepted" { Value::Null } else { args["reason"].clone() },
                }),
                Some(Evidence {
                    path: row_read("service_submissions", "id,decision", "id", &args["submission_id"]),
                    body: None,
                    observed: Box::new(move |row| (row["decision"] == decision).then(|| text_id(&row["id"])).flatten()),
                }),
                None,
            ))
        }
        "worker_offer_decision" => {
            let accepting = args["decision"] == "accept";
            let evidence = if accepting {
                let invitation = text_of(&args["invitation_id"]);
                Evidence {
                    path: "rpc/accept_or_hold_outcome".to_owned(),
                    body: Some(json!({"p_invitation_id": args["invitation_id"], "p_key": approval_id})),
                    observed: Box::new(move |row| {
                        (matches!(row["kind"].as_str(), Some("job" | "hold")) && row["id"].as_str().is_some()).then(|| invitation.clone())
                    }),
                }
            } else {
                Evidence {
                    path: row_read("service_invitations", "id,state", "id", &args["invitation_id"]),
                    body: None,
                    observed: Box::new(|row| (row["state"] == "declined").then(|| text_id(&row["id"])).flatten()),
                }
            };
            Some(build(
                if accepting { "rpc/accept_or_hold_service_invitation" } else { "rpc/decline_service_invitation" },
                if accepting {
                    json!({"p_invitation_id": args["invitation_id"], "p_quote_id": args["quote_id"], "p_quote_version": args["quote_version"], "p_key": approval_id})
                } else {
                    json!({"p_invitation_id": args["invitation_id"], "p_quote_id": args["quote_id"], "p_quote_version": args["quote_version"]})
                },
                Some(evidence),
                None,
            ))
        }
        "worker_job_advance" => {
            let next = args["next"].clone();
            let version = args["version"].as_i64().unwrap_or(0);
            Some(build(
                "rpc/advance_service_job",
                json!({"p_job_id": args["job_id"], "p_version": args["version"], "p_next": args["next"]}),
                Some(Evidence {
                    path: row_read("service_jobs", "id,stage,version", "id", &args["job_id"]),
                    body: None,
                    observed: Box::new(move |row| {
                        (row["stage"] == next && row["version"].as_i64().is_some_and(|current| current > version))
                            .then(|| text_id(&row["id"]))
                            .flatten()
                    }),
                }),
                Some(text_of(&args["job_id"])),
            ))
        }
        "service_request_redispatch" => {
            let target = text_of(&args["request_id"]);
            let next_round = args["rounds"].as_i64().unwrap_or(0) + 1;
            let mut call = build(
                "rpc/redispatch_service_request",
                json!({"p_request_id": args["request_id"], "p_expected_round": next_round}),
                Some(Evidence {
                    path: format!(
                        "service_dispatch_rounds?select=request_id,round,outcome&request_id=eq.{target}&round=eq.{next_round}&outcome=eq.invited"
                    ),
                    body: None,
                    observed: Box::new(|row| text_id(&row["request_id"])),
                }),
                Some(target),
            );
            call.unsuccessful_at_zero = Some("no_eligible_worker");
            Some(call)
        }
        "job_change_request" => {
            let proposed = args["proposed_for"].as_str().filter(|value| !value.is_empty());
            Some(build(
                "rpc/request_job_change",
                json!({
                    "p_job_id": args["job_id"], "p_kind": args["kind"], "p_proposed_for": proposed, "p_reason": args["reason"],
                    "p_expected_version": args["job_version"], "p_operation_key": approval_id,
                }),
                Some(Evidence {
                    path: "rpc/job_change_outcome".to_owned(),
                    body: Some(json!({"p_operation_key": approval_id})),
                    observed: Box::new(|row| (row["requested_by_me"] == true).then(|| text_id(&row["id"])).flatten()),
                }),
                None,
            ))
        }
        "job_change_decision" => {
            let decision = text_of(&args["decision"]);
            let expected = decision.clone();
            let evidence = Evidence {
                path: "rpc/job_change_outcome".to_owned(),
                body: Some(json!({"p_change_id": args["change_id"]})),
                observed: Box::new(move |row| {
                    let by_actor = if expected == "withdrawn" { row["requested_by_me"] == true } else { row["decided_by_me"] == true };
                    (row["status"] == expected.as_str() && by_actor).then(|| text_id(&row["id"])).flatten()
                }),
            };
            let mut call = build(
                "rpc/decide_job_change",
                json!({"p_change_id": args["change_id"], "p_decision": args["decision"], "p_expected_version": args["job_version"]}),
                Some(evidence),
                None,
            );
            call.text_result = Some((decision, text_of(&args["change_id"])));
            Some(call)
        }
        "scope_change_decision" => {
            let decision = args["decision"].clone();
            Some(build(
                "rpc/decide_service_scope",
                json!({
                    "p_proposal_id": args["proposal_id"], "p_job_version": args["job_version"],
                    "p_sequence": args["sequence"], "p_decision": args["decision"],
                }),
                Some(Evidence {
                    path: row_read("service_scope_changes", "id,decision", "id", &args["proposal_id"]),
                    body: None,
                    observed: Box::new(move |row| (row["decision"] == decision).then(|| text_id(&row["id"])).flatten()),
                }),
                None,
            ))
        }
        "service_dispute_open" => {
            let mut call = build(
                "rpc/decide_service_submission",
                json!({"p_submission_id": args["submission_id"], "p_version": args["job_version"], "p_decision": "disputed", "p_reason": args["reason"]}),
                Some(Evidence {
                    path: format!("service_cases?select=id&submission_id=eq.{}&kind=eq.dispute", text_of(&args["submission_id"])),
                    body: None,
                    observed: Box::new(|row| text_id(&row["id"])),
                }),
                None,
            );
            call.readback = true;
            Some(call)
        }
        "service_aftercare_open" => Some(build(
            "rpc/open_service_aftercare",
            json!({"p_job_id": args["job_id"], "p_key": approval_id, "p_reason": args["reason"]}),
            Some(Evidence {
                path: format!("service_cases?select=id&operation_key=eq.{approval_id}&kind=eq.aftercare"),
                body: None,
                observed: Box::new(|row| text_id(&row["id"])),
            }),
            None,
        )),
        "service_request_cancel" => Some(build(
            "rpc/cancel_service_request",
            json!({"p_request_id": args["request_id"]}),
            Some(Evidence {
                path: row_read("service_requests", "id,cancelled_at", "id", &args["request_id"]),
                body: None,
                observed: Box::new(|row| row["cancelled_at"].is_string().then(|| text_id(&row["id"])).flatten()),
            }),
            None,
        )),
        _ => None,
    }
}

fn observed_effect(ctx: &RunContext, evidence: &Evidence) -> Option<String> {
    if let Some(body) = &evidence.body {
        return (evidence.observed)(&ctx.post(&evidence.path, body).ok()?);
    }
    let rows = ctx.get(&evidence.path).ok()?;
    let rows = rows.as_array()?;
    if rows.len() != 1 {
        return None;
    }
    (evidence.observed)(&rows[0])
}

fn database_refused(body: &Value) -> bool {
    body["code"]
        .as_str()
        .is_some_and(|code| code.len() == 5 && code.chars().all(|c| c.is_ascii_digit() || c.is_ascii_uppercase()))
}

fn pricing_gate_allows(tool: &str, args: &Value) -> bool {
    let requires_verified_pricing = (tool == "service_quote_decision" && args["decision"] == "accepted")
        || (tool == "worker_offer_decision" && args["decision"] == "accept")
        || (tool == "scope_change_decision" && args["decision"] == "approved");
    !requires_verified_pricing
        || (args["pricing_basis"] == "production_catalog" && args["production_price_verified"] == true)
        || (matches!(tool, "service_quote_decision" | "worker_offer_decision")
            && open_price_basis(&args["pricing_basis"]) && args["kael_evidence_ready"] == true)
}

pub fn execute_approved_effect(ctx: &RunContext, approval_id: &str, approval: &Value) -> Effect {
    let tool = text_of(&approval["tool"]);
    if !pricing_gate_allows(&tool, &approval["args"]) {
        return Effect::Failed("production_pricing_unavailable".into());
    }
    let Some(call) = effect_call(approval_id, &tool, &approval["args"]) else {
        return Effect::Failed("unknown_effect".into());
    };
    let reply = match ctx.user_reply("POST", &call.path, Some(&call.body)) {
        Ok(reply) => reply,
        Err(Fail::Unavailable) => return Effect::Uncertain("user_session_unavailable".into()),
        Err(_) => return Effect::Uncertain("backend_unreachable".into()),
    };
    if !reply.ok() {
        let reason = format!("backend_http_{}", reply.status);
        if approval["status"] == "reconcile"
            && let Some(evidence) = &call.evidence
        {
            return match observed_effect(ctx, evidence) {
                Some(resource) => Effect::Succeeded(resource),
                None => Effect::Uncertain(reason),
            };
        }
        if call.refusals.contains(&reply.status) {
            return Effect::Failed(reason);
        }
        if !call.sqlstate_refuses {
            return Effect::Uncertain(reason);
        }
        return if database_refused(&reply.body) { Effect::Failed(reason) } else { Effect::Uncertain(reason) };
    }
    if call.readback {
        return match call.evidence.as_ref().and_then(|evidence| observed_effect(ctx, evidence)) {
            Some(resource) if text_id(&reply.body).is_some() => Effect::Succeeded(resource),
            _ => Effect::Uncertain("unverified_result".into()),
        };
    }
    settle_success(&call, &reply)
}

fn settle_success(call: &EffectCall, reply: &Reply) -> Effect {
    if let Some(reason) = call.unsuccessful_at_zero {
        if reply.body.as_i64() == Some(0) {
            return Effect::Failed(reason.into());
        }
    }
    if let Some((expected, resource)) = &call.text_result {
        return if reply.body.as_str() == Some(expected.as_str()) {
            Effect::Succeeded(resource.clone())
        } else {
            Effect::Uncertain("invalid_backend_response".into())
        };
    }
    match &call.integer_resource_job {
        Some(job) => {
            if reply.body.as_i64().is_some() { Effect::Succeeded(job.clone()) } else { Effect::Uncertain("invalid_backend_response".into()) }
        }
        None if call.path == "rpc/accept_or_hold_service_invitation" => {
            if matches!(reply.body["kind"].as_str(), Some("job" | "hold"))
                && reply.body["id"].as_str().is_some()
            {
                match text_id(&call.body["p_invitation_id"]) {
                    Some(resource) => Effect::Succeeded(resource),
                    None => Effect::Uncertain("invalid_backend_response".into()),
                }
            } else {
                Effect::Uncertain("invalid_backend_response".into())
            }
        }
        None => match text_id(&reply.body) {
            Some(resource) => Effect::Succeeded(resource),
            None => Effect::Uncertain("invalid_backend_response".into()),
        },
    }
}

fn closed(status: &str) -> bool {
    matches!(status, "cancelled" | "failed")
}

fn reconcilable(status: &str) -> bool {
    matches!(status, "running" | "paused" | "waiting_for_input" | "cancelled" | "failed")
}

enum Verdict {
    Succeeded(String),
    Failed,
    NotApplied,
    Uncertain,
}

fn verified_outcome(effect: &Effect, completion: &Value, kind: &str) -> Verdict {
    let status = completion["status"].as_str().unwrap_or("invalid");
    if status != "ok" && status != "final" {
        return Verdict::Uncertain;
    }
    if completion["outcome"] == "failed" {
        return if matches!(effect, Effect::Failed(_)) { Verdict::Failed } else { Verdict::Uncertain };
    }
    if completion["outcome"] == "not_applied" {
        return if matches!(effect, Effect::NotApplied(_)) { Verdict::NotApplied } else { Verdict::Uncertain };
    }
    if completion["outcome"] != "succeeded" {
        return Verdict::Uncertain;
    }
    let Some(resource) = completion["result"]["resource_id"].as_str() else {
        return Verdict::Uncertain;
    };
    if completion["result"]["resource_kind"] != kind {
        return Verdict::Uncertain;
    }
    let task_status = completion["task"]["status"].as_str().unwrap_or("");
    let recorded = task_status == "completed"
        || (closed(task_status) && completion["task"]["artifact"]["effect_result"]["resource_id"] == resource);
    if !recorded {
        return Verdict::Uncertain;
    }
    if let Effect::Succeeded(observed) = effect
        && observed != resource
    {
        return Verdict::Uncertain;
    }
    Verdict::Succeeded(resource.to_owned())
}

fn conclude_effect(ctx: &RunContext, approval_id: &str, effect: Effect) -> Effect {
    let Effect::Uncertain(reason) = effect else {
        return effect;
    };
    let conclusion = match ctx.store.call("kael_conclude_effect", json!({"p_run_id": ctx.run_id, "p_approval_id": approval_id})) {
        Ok(value) => value,
        Err(error) => {
            ctx.note_store_error(&error);
            return Effect::Uncertain(reason);
        }
    };
    match conclusion["status"].as_str() {
        Some("applied") => match conclusion["resource_id"].as_str() {
            Some(resource) => Effect::Succeeded(resource.to_owned()),
            None => Effect::Uncertain(reason),
        },
        Some("not_applied") => Effect::NotApplied(conclusion["basis"].as_str().unwrap_or("no_committed_effect").to_owned()),
        _ => Effect::Uncertain(reason),
    }
}

pub struct Resolution<'a> {
    pub approval_id: &'a str,
    pub fingerprint: &'a str,
    pub decision: &'a str,
}

pub fn resolve_approval(ctx: &RunContext, resolution: &Resolution) -> Outcome {
    let mut outcome = Outcome {
        status: "completed".into(),
        text: String::new(),
        complete: true,
        provider: None,
        model: None,
        input_tokens: 0,
        output_tokens: 0,
        steps: 0,
        error: None,
        suggestion: None,
    };
    let say = |outcome: &mut Outcome, text: &str| {
        outcome.text.push_str(text);
        ctx.emit(json!({"type": "message_delta", "text": text}));
    };
    let publish = |task: &Value| {
        if task.is_object() {
            ctx.emit(json!({"type": "task_updated", "task": task_view(task)}));
        }
    };
    let refuse = |outcome: &mut Outcome, status: &str| -> Outcome {
        say(outcome, invalid_approval(status));
        let mut refused = outcome.clone();
        refused.status = "failed".into();
        refused.error = Some("approval_invalid".into());
        refused
    };

    if resolution.decision == "reject" {
        let rejection = ctx.store.call(
            "kael_reject_approval",
            json!({"p_run_id": ctx.run_id, "p_approval_id": resolution.approval_id, "p_fingerprint": resolution.fingerprint}),
        );
        let rejection = match rejection {
            Ok(value) => value,
            Err(error) => {
                ctx.note_store_error(&error);
                return Outcome::failed("internal");
            }
        };
        if rejection["status"] != "ok" {
            return refuse(&mut outcome, rejection["status"].as_str().unwrap_or("invalid"));
        }
        publish(&rejection["task"]);
        say(&mut outcome, "Đã dừng bước gửi theo ý bạn. Bản nháp vẫn được giữ để bạn chỉnh sửa hoặc gửi sau.");
        return outcome;
    }

    let allowed = confirmable_tools(&ctx.catalog, &ctx.actor, &ctx.config);
    let consumed = match ctx.store.call(
        "kael_consume_approval",
        json!({
            "p_run_id": ctx.run_id, "p_approval_id": resolution.approval_id, "p_fingerprint": resolution.fingerprint,
            "p_allowed_tools": allowed, "p_intent": resolution.decision,
        }),
    ) {
        Ok(value) => value,
        Err(error) => {
            ctx.note_store_error(&error);
            return Outcome::failed("internal");
        }
    };
    let status = consumed["status"].as_str().unwrap_or("invalid");
    if status == "consumed" {
        let resource = consumed["result"]["resource_id"].as_str();
        let submitted = consumed["result"]["resource_kind"] == "service_request";
        match (consumed["outcome"] == "succeeded", resource, submitted) {
            (true, Some(resource), true) => {
                let message = format!("Yêu cầu này đã được gửi trước đó{}. Kael không gửi lại lần nữa.", order_code(ctx, "service_request_submit", &Value::Null, resource));
                say(&mut outcome, &message);
                if let Some(task) = ctx.known_task(&consumed["task_id"])
                    && crate::pricing::issue_offer(ctx, &task, resource) {
                    say(&mut outcome, "Đề xuất giá đang chờ thợ xác nhận phạm vi và giá.");
                }
            }
            _ if consumed["outcome"] == "not_applied" => say(&mut outcome, WORKFLOW_NOT_APPLIED),
            _ => say(&mut outcome, "Xác nhận này đã được xử lý trước đó. Kael không thực hiện lại."),
        }
        return outcome;
    }
    if status != "ok" && status != "reconcile" {
        return refuse(&mut outcome, status);
    }

    let tool = text_of(&consumed["tool"]);
    let call_id = format!("approval:{}", resolution.approval_id);
    let copy = effect_copy(&tool, &consumed["args"]);
    let submit = tool == "service_request_submit";
    let label = if status == "reconcile" {
        if submit { "Đang kiểm tra lại yêu cầu đã xác nhận" } else { "Đang kiểm tra lại thao tác đã xác nhận" }
    } else {
        copy.label
    };
    ctx.emit(json!({"type": "tool_started", "call_id": call_id, "tool": tool, "label": label}));
    let mut effect = execute_approved_effect(ctx, resolution.approval_id, &consumed);
    if status == "reconcile" {
        effect = conclude_effect(ctx, resolution.approval_id, effect);
    }
    let (effect_status, effect_result) = match &effect {
        Effect::Succeeded(resource) => ("succeeded", json!({"resource_kind": copy.kind, "resource_id": resource})),
        Effect::Failed(reason) => ("failed", json!({"reason": reason})),
        Effect::Uncertain(reason) => ("uncertain", json!({"reason": reason})),
        Effect::NotApplied(basis) => ("not_applied", json!({"basis": basis})),
    };
    let completion = ctx
        .store
        .call(
            "kael_complete_approval",
            json!({"p_run_id": ctx.run_id, "p_approval_id": resolution.approval_id, "p_outcome": effect_status, "p_result": effect_result}),
        )
        .unwrap_or_else(|error| {
            ctx.note_store_error(&error);
            json!({"status": "invalid"})
        });
    let verdict = verified_outcome(&effect, &completion, copy.kind);
    let (verdict_name, resource_id) = match &verdict {
        Verdict::Succeeded(resource) => ("succeeded", resource.clone()),
        Verdict::Failed => ("failed", String::new()),
        Verdict::NotApplied => ("failed", String::new()),
        Verdict::Uncertain => ("uncertain", String::new()),
    };
    let record_error = if verdict_name == "succeeded" {
        Value::Null
    } else if matches!(verdict, Verdict::NotApplied) {
        json!("not_applied")
    } else if effect_status == "succeeded" {
        json!("unverified_result")
    } else {
        match &effect {
            Effect::Failed(reason) | Effect::Uncertain(reason) => json!(reason.chars().take(120).collect::<String>()),
            Effect::Succeeded(_) | Effect::NotApplied(_) => Value::Null,
        }
    };
    if let Err(error) = ctx.store.call(
        "kael_record_tool",
        json!({
            "p_run_id": ctx.run_id, "p_call_id": call_id, "p_task_id": consumed["task_id"], "p_tool": tool, "p_side_effect": "consequential",
            "p_outcome": verdict_name, "p_fingerprint": resolution.fingerprint, "p_error": record_error,
        }),
    ) {
        ctx.note_store_error(&error);
    }
    ctx.emit(json!({"type": "tool_completed", "call_id": call_id, "tool": tool, "outcome": verdict_name, "label": label}));
    let invalid = completion["status"] == "invalid";
    let task_status = completion["task"]["status"].as_str().unwrap_or("");
    if !invalid && (verdict_name == "succeeded" || task_status != "completed") {
        publish(&completion["task"]);
    }
    let is_closed = !invalid && closed(task_status);
    match verdict {
        Verdict::Succeeded(_) => {
            let code = order_code(ctx, &tool, &consumed["args"], &resource_id);
            let done = effect_done(&tool, &consumed["args"], &code);
            let message = if is_closed && submit {
                format!("Yêu cầu dịch vụ bạn đã xác nhận trước đó đã được hệ thống ghi nhận{code}. Việc Kael theo dõi yêu cầu này đã được đóng, nhưng điều đó không hủy yêu cầu dịch vụ; Kael không có thao tác hủy yêu cầu đã gửi.")
            } else if is_closed {
                format!("{done} Việc Kael theo dõi thao tác này đã được đóng trước đó.")
            } else {
                done
            };
            say(&mut outcome, &message);
            if submit && !is_closed && crate::pricing::issue_offer(ctx, &completion["task"], &resource_id) {
                say(&mut outcome, "Đề xuất giá đang chờ thợ xác nhận phạm vi và giá.");
            }
            outcome
        }
        Verdict::Failed => {
            let message = if is_closed && submit {
                "Hệ thống chưa nhận yêu cầu này nên chưa có yêu cầu nào được gửi. Việc Kael theo dõi yêu cầu này đã được đóng trước đó."
            } else {
                copy.refused
            };
            say(&mut outcome, message);
            outcome.status = "failed".into();
            outcome.error = Some("internal".into());
            outcome
        }
        Verdict::NotApplied => {
            say(&mut outcome, WORKFLOW_NOT_APPLIED);
            outcome
        }
        Verdict::Uncertain => {
            let can_reconcile = invalid || (completion["outcome"] == "uncertain" && reconcilable(task_status));
            if !can_reconcile {
                say(
                    &mut outcome,
                    if submit {
                        "Chưa xác định được yêu cầu đã được ghi nhận hay chưa, và việc này đã thay đổi trong lúc gửi nên Kael không thử lại. Bạn có thể xem danh sách yêu cầu của mình để kiểm tra."
                    } else {
                        "Chưa xác định được thao tác đã được ghi nhận hay chưa, và việc này đã thay đổi trong lúc xử lý nên Kael không thử lại. Hãy mở màn hình liên quan để xem trạng thái mới nhất."
                    },
                );
                return outcome;
            }
            ctx.emit(json!({"type": "approval_required", "approval": {
                "id": resolution.approval_id, "task_id": consumed["task_id"], "tool": tool, "summary": consumed["summary"],
                "details": consumed["details"], "fingerprint": resolution.fingerprint, "kind": "reconcile", "expires_at": Value::Null,
            }}));
            say(&mut outcome, copy.uncertain);
            outcome
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affirmative_priced_effects_require_the_verified_production_marker() {
        for (tool, decision) in [
            ("service_quote_decision", "accepted"),
            ("worker_offer_decision", "accept"),
            ("scope_change_decision", "approved"),
        ] {
            assert!(!pricing_gate_allows(tool, &json!({"decision": decision, "pricing_basis": "local_fixture", "production_price_verified": true})));
            assert!(!pricing_gate_allows(tool, &json!({"decision": decision, "pricing_basis": "production_catalog"})));
            assert!(!pricing_gate_allows(tool, &json!({"decision": decision, "pricing_basis": "production_catalog", "production_price_verified": false})));
            assert!(!pricing_gate_allows(tool, &json!({"decision": decision, "pricing_basis": "malformed", "production_price_verified": true})));
            assert!(pricing_gate_allows(tool, &json!({"decision": decision, "pricing_basis": "production_catalog", "production_price_verified": true})));
        }
        for basis in ["kael_evidence", "staff_quote"] {
            assert!(pricing_gate_allows("service_quote_decision", &json!({"decision": "accepted", "pricing_basis": basis, "kael_evidence_ready": true})));
            assert!(!pricing_gate_allows("service_quote_decision", &json!({"decision": "accepted", "pricing_basis": basis, "kael_evidence_ready": false})));
            assert!(!pricing_gate_allows("scope_change_decision", &json!({"decision": "approved", "pricing_basis": basis, "kael_evidence_ready": true})));
        }
        assert!(pricing_gate_allows("scope_change_decision", &json!({"decision": "rejected", "pricing_basis": "local_fixture"})));
        assert!(pricing_gate_allows("worker_offer_decision", &json!({"decision": "decline", "pricing_basis": "local_fixture"})));
        assert!(pricing_gate_allows("service_quote_decision", &json!({"decision": "rejected", "pricing_basis": "local_fixture"})));
        assert!(pricing_gate_allows("work_submission_decision", &json!({"decision": "accepted"})));
    }

    const APPROVAL: &str = "22222222-2222-4222-8222-222222222222";

    fn submit(service: Value) -> Value {
        json!({"task_id": APPROVAL, "description": "Sửa vòi nước", "location": "Quận 1", "preferred_time": "Sáng mai", "service_id": service})
    }

    #[test]
    fn a_submission_carries_its_service_category_to_the_database() {
        let call = effect_call(APPROVAL, "service_request_submit", &submit(json!("water"))).expect("submit call");
        assert_eq!(call.body["p_service_id"], json!("water"));
        assert_eq!(call.body["p_submission_key"], json!(APPROVAL));
    }

    #[test]
    fn a_submission_without_a_category_sends_null_instead_of_guessing() {
        for empty in [json!(""), Value::Null] {
            let call = effect_call(APPROVAL, "service_request_submit", &submit(empty)).expect("submit call");
            assert_eq!(call.body["p_service_id"], Value::Null);
        }
    }

    #[test]
    fn worker_acceptance_is_keyed_to_approval_and_never_claims_assignment_from_hold() {
        let args = json!({"invitation_id": "33333333-3333-4333-8333-333333333333", "quote_id": "44444444-4444-4444-8444-444444444444", "quote_version": 2, "decision": "accept"});
        let call = effect_call(APPROVAL, "worker_offer_decision", &args).expect("worker acceptance");
        assert_eq!(call.path, "rpc/accept_or_hold_service_invitation");
        assert_eq!(call.body["p_key"], json!(APPROVAL));
        assert_eq!(effect_copy("worker_offer_decision", &args).kind, "service_invitation");
        assert!(effect_done("worker_offer_decision", &args, "").contains("CHƯA được giao"));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!({"kind":"hold", "id":APPROVAL}) }), Effect::Succeeded(_)));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!({"kind":"job", "id":APPROVAL}) }), Effect::Succeeded(_)));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!({"kind":"payment", "id":APPROVAL}) }), Effect::Uncertain(_)));
    }

    #[test]
    fn a_reconciled_worker_acceptance_is_read_from_the_keyed_hold_outcome() {
        let invitation = "33333333-3333-4333-8333-333333333333";
        let args = json!({"invitation_id": invitation, "quote_id": "44444444-4444-4444-8444-444444444444", "quote_version": 2, "decision": "accept"});
        let call = effect_call(APPROVAL, "worker_offer_decision", &args).expect("worker acceptance");
        let evidence = call.evidence.expect("acceptance evidence");
        assert_eq!(evidence.path, "rpc/accept_or_hold_outcome");
        assert_eq!(evidence.body, Some(json!({"p_invitation_id": invitation, "p_key": APPROVAL})));
        for kind in ["hold", "job"] {
            assert_eq!((evidence.observed)(&json!({"kind": kind, "id": APPROVAL})), Some(invitation.to_owned()), "{kind}");
        }
        for unobserved in [json!({"kind": "none"}), json!({"kind": "payment", "id": APPROVAL}), json!({"kind": "hold"}), json!([])] {
            assert_eq!((evidence.observed)(&unobserved), None, "{unobserved}");
        }
    }

    #[test]
    fn a_redispatch_is_bound_to_the_next_round() {
        let args = json!({"request_id": "33333333-3333-4333-8333-333333333333", "rounds": 4});
        let call = effect_call(APPROVAL, "service_request_redispatch", &args).expect("redispatch call");
        assert_eq!(call.body["p_expected_round"], json!(5));
        assert_eq!(call.body["p_request_id"], args["request_id"]);
    }

    #[test]
    fn a_redispatch_that_invited_nobody_is_an_unsuccessful_outcome() {
        let args = json!({"request_id": "33333333-3333-4333-8333-333333333333", "rounds": 1});
        let call = effect_call(APPROVAL, "service_request_redispatch", &args).expect("redispatch call");
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!(0) }), Effect::Failed(reason) if reason == "no_eligible_worker"));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!(2) }), Effect::Succeeded(_)));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!("x") }), Effect::Uncertain(_)));
    }

    const JOB: &str = "33333333-3333-4333-8333-333333333333";
    const CHANGE: &str = "44444444-4444-4444-8444-444444444444";

    #[test]
    fn an_agreed_change_proposal_is_exact_and_never_claims_the_change_happened() {
        let args = json!({"job_id": JOB, "job_version": 3, "kind": "reschedule", "proposed_for": "2030-01-02T09:00:00+07:00", "reason": "Bận việc"});
        let call = effect_call(APPROVAL, "job_change_request", &args).expect("proposal call");
        assert_eq!(call.path, "rpc/request_job_change");
        assert_eq!(call.body, json!({"p_job_id": JOB, "p_kind": "reschedule", "p_proposed_for": "2030-01-02T09:00:00+07:00", "p_reason": "Bận việc", "p_expected_version": 3, "p_operation_key": APPROVAL}));
        assert!(effect_done("job_change_request", &args, "").contains("CHƯA có hiệu lực"));
        let evidence = call.evidence.expect("proposal evidence");
        assert_eq!(evidence.path, "rpc/job_change_outcome");
        assert_eq!(evidence.body, Some(json!({"p_operation_key": APPROVAL})));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "pending", "requested_by_me": true})), Some(CHANGE.to_owned()));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "pending", "requested_by_me": false})), None);
        assert_eq!((evidence.observed)(&json!({"status": "none"})), None);
    }

    #[test]
    fn a_cancellation_proposal_sends_no_time() {
        let args = json!({"job_id": JOB, "job_version": 3, "kind": "cancel", "proposed_for": "", "reason": "Không cần nữa"});
        let call = effect_call(APPROVAL, "job_change_request", &args).expect("proposal call");
        assert_eq!(call.body["p_proposed_for"], Value::Null);
        assert_eq!(call.body["p_operation_key"], json!(APPROVAL));
    }

    #[test]
    fn a_change_decision_succeeds_only_when_the_backend_returns_that_decision() {
        let args = json!({"change_id": CHANGE, "job_version": 3, "decision": "agreed"});
        let call = effect_call(APPROVAL, "job_change_decision", &args).expect("decision call");
        assert_eq!(call.path, "rpc/decide_job_change");
        assert_eq!(call.body, json!({"p_change_id": CHANGE, "p_decision": "agreed", "p_expected_version": 3}));
        assert!(matches!(settle_success(&call, &Reply { status: 200, body: json!("agreed") }), Effect::Succeeded(id) if id == CHANGE));
        for other in [json!("declined"), json!("withdrawn"), json!(null), json!({"status": "agreed"})] {
            assert!(matches!(settle_success(&call, &Reply { status: 200, body: other.clone() }), Effect::Uncertain(_)), "{other}");
        }
        let evidence = call.evidence.expect("decision evidence");
        assert_eq!(evidence.path, "rpc/job_change_outcome");
        assert_eq!(evidence.body, Some(json!({"p_change_id": CHANGE})));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "agreed", "decided_by_me": true})), Some(CHANGE.to_owned()));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "agreed", "decided_by_me": false, "requested_by_me": true})), None);
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "pending", "decided_by_me": false})), None);
        assert_eq!((evidence.observed)(&json!({"status": "none"})), None);
    }

    #[test]
    fn an_agreed_cancellation_is_observed_from_the_participant_outcome_because_the_proposal_is_archived_with_the_job() {
        let request = "55555555-5555-4555-8555-555555555555";
        let args = json!({"change_id": CHANGE, "job_id": JOB, "request_id": request, "job_version": 3, "kind": "cancel", "decision": "agreed"});
        let evidence = effect_call(APPROVAL, "job_change_decision", &args).expect("decision call").evidence.expect("cancellation evidence");
        assert_eq!(evidence.path, "rpc/job_change_outcome");
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "agreed", "released": true, "decided_by_me": true})), Some(CHANGE.to_owned()));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "agreed", "released": true, "decided_by_me": false})), None);
        let withdraw = json!({"change_id": CHANGE, "job_id": JOB, "request_id": request, "job_version": 3, "kind": "cancel", "decision": "withdrawn"});
        let evidence = effect_call(APPROVAL, "job_change_decision", &withdraw).expect("decision call").evidence.expect("evidence");
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "withdrawn", "requested_by_me": true})), Some(CHANGE.to_owned()));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "status": "withdrawn", "requested_by_me": false})), None);
    }

    #[test]
    fn a_scope_decision_binds_the_proposal_sequence_and_job_version() {
        let args = json!({"proposal_id": CHANGE, "job_version": 5, "sequence": 2, "decision": "approved"});
        let call = effect_call(APPROVAL, "scope_change_decision", &args).expect("scope call");
        assert_eq!(call.path, "rpc/decide_service_scope");
        assert_eq!(call.body, json!({"p_proposal_id": CHANGE, "p_job_version": 5, "p_sequence": 2, "p_decision": "approved"}));
        assert!(effect_done("scope_change_decision", &args, "").contains("chưa phải là thanh toán"));
        let evidence = call.evidence.expect("scope evidence");
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "decision": "approved"})), Some(CHANGE.to_owned()));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE, "decision": "rejected"})), None);
    }

    #[test]
    fn a_dispute_is_created_only_and_its_case_must_be_read_back() {
        let args = json!({"submission_id": CHANGE, "job_version": 4, "reason": "Máy vẫn chảy nước"});
        let call = effect_call(APPROVAL, "service_dispute_open", &args).expect("dispute call");
        assert_eq!(call.path, "rpc/decide_service_submission");
        assert_eq!(call.body["p_decision"], json!("disputed"));
        assert_eq!(call.body["p_version"], json!(4));
        assert!(call.readback);
        assert!(effect_done("service_dispute_open", &args, " (mã đơn NS-7K4M-9Q2D-3C5F)").starts_with("Đã ghi nhận khiếu nại (mã đơn NS-7K4M-9Q2D-3C5F). Đây mới là bước gửi: bộ phận hỗ trợ sẽ xem xét, chưa có kết luận"));
        let evidence = call.evidence.expect("dispute evidence");
        assert!(evidence.path.contains("kind=eq.dispute"));
        assert_eq!((evidence.observed)(&json!({"id": CHANGE})), Some(CHANGE.to_owned()));
    }

    #[test]
    fn aftercare_is_keyed_to_the_approval_and_leaves_the_job_untouched() {
        let args = json!({"job_id": JOB, "job_version": 5, "reason": "Lỗi tái phát"});
        let call = effect_call(APPROVAL, "service_aftercare_open", &args).expect("aftercare call");
        assert_eq!(call.path, "rpc/open_service_aftercare");
        assert_eq!(call.body, json!({"p_job_id": JOB, "p_key": APPROVAL, "p_reason": "Lỗi tái phát"}));
        assert!(effect_done("service_aftercare_open", &args, "").contains("công việc đã hoàn tất không bị thay đổi"));
        let evidence = call.evidence.expect("aftercare evidence");
        assert!(evidence.path.contains(&format!("operation_key=eq.{APPROVAL}")));
        assert!(evidence.path.contains("kind=eq.aftercare"));
    }

    #[test]
    fn a_not_applied_verdict_needs_the_database_to_record_it_as_not_applied() {
        let recorded = json!({"status": "ok", "outcome": "not_applied", "result": {"reason": "not_applied"}, "task": {"status": "waiting_for_input"}});
        assert!(matches!(verified_outcome(&Effect::NotApplied("no_committed_effect".into()), &recorded, "job_change_request"), Verdict::NotApplied));
        assert!(matches!(verified_outcome(&Effect::Uncertain("backend_http_500".into()), &recorded, "job_change_request"), Verdict::Uncertain));
        let downgraded = json!({"status": "ok", "outcome": "uncertain", "task": {"status": "paused"}});
        assert!(matches!(verified_outcome(&Effect::NotApplied("no_committed_effect".into()), &downgraded, "job_change_request"), Verdict::Uncertain));
        let rejected = json!({"status": "invalid"});
        assert!(matches!(verified_outcome(&Effect::NotApplied("no_committed_effect".into()), &rejected, "job_change_request"), Verdict::Uncertain));
    }

    #[test]
    fn a_failed_or_succeeded_claim_is_never_taken_for_not_applied() {
        let recorded = json!({"status": "ok", "outcome": "not_applied", "task": {"status": "waiting_for_input"}});
        assert!(matches!(verified_outcome(&Effect::Failed("backend_http_409".into()), &recorded, "job_change_request"), Verdict::Uncertain));
        assert!(matches!(verified_outcome(&Effect::Succeeded(APPROVAL.into()), &recorded, "job_change_request"), Verdict::Uncertain));
    }
}
