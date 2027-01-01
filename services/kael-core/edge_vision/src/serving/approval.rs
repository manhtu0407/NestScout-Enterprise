use std::cell::RefCell;
use std::rc::Rc;

use serde_json::{Value, json};

use super::aids::Ledger;
use super::config::Config;
use super::host::{Signal, log};
use super::reply::failure_message;
use super::runtime::Outcome;
use super::store::{Fault, Store, TaskSave};
use super::text::{clip, text_or};
use super::tools::{Actor, confirmable};
use super::workflow::{Effect, perform, pricing_allowed, record_visit, withdraw};
use crate::agent::evaluate;
use crate::order_reference::{lookup, noted};
use crate::tasks::task_view;

pub struct Answer<'a> {
    pub approval: &'a str,
    pub fingerprint: &'a str,
    pub decision: &'a str,
    pub actor: &'a Actor,
    pub config: &'a Config,
    pub store: &'a Store,
    pub run: &'a str,
    pub conversation: &'a str,
    pub emit: Rc<dyn Fn(Value)>,
    pub signal: Signal,
    pub commercial: Option<&'a Ledger>,
    pub unpriced: RefCell<Option<Value>>,
    pub advanced: RefCell<Option<Value>>,
}

const REFUSED: &str = "Hệ thống chưa thực hiện thao tác này vì dữ liệu đã thay đổi hoặc không còn hợp lệ. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.";
const UNCERTAIN: &str = "Chưa xác định được thao tác đã được ghi nhận hay chưa, nên Kael chưa báo là đã xong. Bạn có thể bấm \"Kiểm tra lại\": Kael dùng lại đúng thao tác bạn đã xác nhận. Nếu hệ thống đã ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, chính thao tác đó được hoàn tất. Không có thao tác thứ hai và không cần xác nhận lại.";
const UNPRICED: &str = "Chưa có giá chính thức được xác minh. Không có việc chấp nhận báo giá, nhận việc hay phê duyệt thay đổi giá nào được ghi nhận; bạn vẫn có thể xem hoặc từ chối.";
const NOT_APPLIED: &str = "Hệ thống đã kiểm tra và xác nhận thao tác này chưa được thực hiện, nên chưa có gì thay đổi. Kael không thử lại thao tác đã xác nhận đó; nếu vẫn muốn, hãy nhờ Kael tạo một xác nhận mới.";
const CLOSED: [&str; 2] = ["cancelled", "failed"];

fn invalid(status: &str) -> &'static str {
    match status {
        "expired" => "Thẻ xác nhận này đã hết hạn nên chưa có gì được gửi hay thay đổi. Bạn nhắn \"làm lại\", mình xem tình hình mới nhất rồi mở thẻ mới cho bạn.",
        "mismatch" => "Thẻ xác nhận này không khớp với nội dung hiện tại nên chưa có gì được gửi hay thay đổi. Bạn nhắn \"làm lại\", mình mở thẻ mới cho bạn.",
        "stale" => "Thông tin đã thay đổi sau khi thẻ này được mở, nên thẻ cũ không dùng được nữa và chưa có gì được gửi hay thay đổi. Bạn nhắn \"làm lại\", mình xem tình hình mới nhất rồi mở thẻ mới cho bạn.",
        "rejected" => "Bước này đã được hủy trước đó. Chưa có thao tác nào được thực hiện.",
        "consumed" => "Bước này đã được xác nhận trước đó nên không thể hủy nữa.",
        "unconfirmed" => "Bước này chưa được bạn xác nhận nên không có gì để kiểm tra lại. Chưa có thao tác nào được thực hiện.",
        "unresolved" => "Một yêu cầu bạn đã xác nhận trước đó vẫn chưa rõ kết quả. Hãy bấm \"Kiểm tra lại\" trên yêu cầu đó trước; xác nhận này chưa gửi gì và vẫn được giữ đến khi hết hạn.",
        "busy" => "Yêu cầu này đang được kiểm tra ở một lượt khác. Chưa có thao tác nào được thực hiện thêm; vui lòng thử lại sau ít phút.",
        "unavailable" => "Thao tác này hiện không khả dụng cho tài khoản hoặc chế độ đang dùng. Chưa có thao tác nào được thực hiện; bạn vẫn có thể tiếp tục trò chuyện với Kael.",
        "invalid" => "Không tìm thấy xác nhận hợp lệ cho tài khoản này. Chưa có thao tác nào được thực hiện.",
        _ => failure_message("approval_invalid"),
    }
}

struct Wording {
    label: &'static str,
    kind: &'static str,
    done: String,
    refused: &'static str,
    uncertain: &'static str,
}

fn wording(tool: &str, args: &Value, code: &str) -> Wording {
    let decision = text_or(&args["decision"], "");
    let priced = if pricing_allowed(tool, args) { REFUSED } else { UNPRICED };
    let say = |label: &'static str, kind: &'static str, refused: &'static str, done: &str| Wording { label, kind, refused, done: done.to_owned(), uncertain: UNCERTAIN };
    match tool {
        "service_quote_decision" if decision == "accepted" => say("Đang chấp nhận báo giá", "service_quote", priced,
            "Đã chấp nhận báo giá. NestScout bắt đầu tìm thợ theo đúng mức giá này. Chưa có thợ nhận việc, chưa có lịch hẹn và chưa có thanh toán nào được xác nhận; khi một thợ xác nhận, bạn sẽ thấy trong mục Yêu cầu của tôi."),
        "service_quote_decision" => say("Đang từ chối báo giá", "service_quote", REFUSED, "Đã từ chối báo giá này. Yêu cầu của bạn vẫn được giữ và chưa tìm thợ. Muốn có giá khác, bạn nhắn \"báo giá lại\"; không cần nữa thì nhắn \"hủy yêu cầu\"."),
        "work_submission_decision" if decision == "accepted" => say("Đang nghiệm thu công việc", "service_submission", REFUSED, "Đã nghiệm thu công việc. Việc thanh toán chưa được xác nhận trong ứng dụng."),
        "work_submission_decision" => say("Đang gửi yêu cầu sửa lại", "service_submission", REFUSED, "Đã gửi yêu cầu thợ sửa lại kèm lý do của bạn. Công việc chưa được nghiệm thu."),
        "worker_offer_decision" if decision == "accept" => say("Đang xác nhận đồng ý nhận việc", "service_invitation", priced, "Đã ghi nhận bạn đồng ý nhận việc. Nếu đơn cần đặt cọc, đây mới là bước giữ chỗ; công việc CHƯA được giao. Hãy xem trạng thái Chờ khách cọc hoặc Đã nhận trong mục Công việc trước khi di chuyển."),
        "worker_offer_decision" => say("Đang từ chối lời mời", "service_invitation", REFUSED, "Đã từ chối lời mời này."),
        "worker_job_advance" => say("Đang cập nhật tiến độ", "service_job", REFUSED, match args["next"].as_str() {
            Some("en_route") => "Đã cập nhật: bạn đang trên đường tới nhà khách.",
            Some("arrived") => "Đã cập nhật: bạn đã đến nơi.",
            Some("working") => "Đã cập nhật: bạn đã bắt đầu làm việc.",
            _ => "Đã cập nhật tiến độ.",
        }),
        "worker_job_release" => say("Đang rút khỏi việc", "service_job", "Hệ thống chưa rút bạn khỏi việc này vì công việc đã thay đổi, bạn đã đến nơi hoặc đang có đề nghị chờ trả lời. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", "Đã rút khỏi việc. Khách được báo ngay và NestScout tìm thợ khác thay bạn; bạn không cần tới nhà khách nữa."),
        "service_request_redispatch" => say("Đang mời thêm thợ", "dispatch_round", "Hệ thống chưa mời thêm thợ: yêu cầu đã thay đổi, chưa đến lúc thử lại hoặc chưa có thợ phù hợp. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", "Đã mời thêm thợ cho yêu cầu này. Chưa có thợ nhận việc: yêu cầu chỉ được giao khi một thợ xác nhận."),
        "service_request_cancel" => say("Đang hủy yêu cầu", "service_request", "Hệ thống chưa hủy yêu cầu này vì thợ đã lên đường hoặc yêu cầu đã thay đổi. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", "Đã hủy yêu cầu. Các lời mời đang mở đã được đóng; thợ đã nhận việc, nếu có, được báo ngay."),
        "job_change_request" => say("Đang gửi đề nghị thay đổi", "job_change_request", "Hệ thống chưa gửi đề nghị vì công việc đã thay đổi, đang có đề nghị khác hoặc không cho phép thay đổi lúc này. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", "Đã gửi đề nghị tới bên kia. Đề nghị CHƯA có hiệu lực: lịch hoặc công việc chỉ thay đổi khi bên kia đồng ý. Chưa có phí, hoàn tiền hay khoản phạt nào được quyết định."),
        "job_change_decision" => {
            let label = match decision { "agreed" => "Đang ghi nhận việc đồng ý đề nghị", "declined" => "Đang ghi nhận việc từ chối đề nghị", _ => "Đang rút đề nghị" };
            say(label, "job_change_request", "Hệ thống chưa ghi nhận phản hồi vì đề nghị đã đóng, công việc đã thay đổi hoặc không còn thực hiện được. Chưa có gì thay đổi; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", match decision {
                "agreed" if args["kind"] == "cancel" => "Đã đồng ý hủy việc. Việc hoàn tiền, nếu có, chỉ được ghi nhận khi hệ thống xác nhận; chưa có khoản phạt nào được áp dụng.",
                "agreed" => "Đã đồng ý đổi lịch. Hệ thống đã cập nhật lịch hẹn theo đề nghị.",
                "declined" => "Đã từ chối đề nghị. Thỏa thuận hiện tại được giữ nguyên.",
                _ => "Đã rút đề nghị. Thỏa thuận hiện tại được giữ nguyên.",
            })
        }
        "scope_change_decision" => say("Đang ghi nhận quyết định về phạm vi và giá", "service_scope_change", if decision == "approved" { priced } else { REFUSED },
            if decision == "approved" { "Đã đồng ý thay đổi phạm vi và giá. Việc này chưa phải là thanh toán; thanh toán chỉ được ghi nhận khi hệ thống xác minh." } else { "Đã từ chối đề nghị. Phạm vi và giá hiện tại được giữ nguyên." }),
        "service_dispute_open" => say("Đang gửi khiếu nại", "service_case", "Hệ thống chưa nhận khiếu nại vì công việc đã thay đổi hoặc không còn chờ nghiệm thu. Chưa có khiếu nại nào được tạo; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", &format!("Đã ghi nhận khiếu nại{code}. Đây mới là bước gửi: bộ phận hỗ trợ sẽ xem xét, chưa có kết luận, hoàn tiền hay xử lý thợ nào.")),
        "service_aftercare_open" => say("Đang gửi yêu cầu bảo hành", "service_case", "Hệ thống chưa nhận yêu cầu bảo hành vì công việc chưa hoàn tất, đã có yêu cầu đang xử lý hoặc đã thay đổi. Chưa có yêu cầu nào được tạo; bạn nhắn \"làm lại\" để Kael xem tình hình mới nhất và tìm cách tiếp.", &format!("Đã ghi nhận yêu cầu bảo hành{code}. Bộ phận hỗ trợ sẽ xem xét; bạn theo dõi kết quả trong mục Yêu cầu của tôi. Đây chưa phải cam kết hoàn tiền; công việc đã hoàn tất không bị thay đổi.")),
        _ => Wording {
            label: "Đang gửi yêu cầu dịch vụ", kind: "service_request", refused: "Hệ thống chưa nhận yêu cầu này. Bản nháp vẫn được giữ; chưa có yêu cầu nào được gửi.",
            uncertain: "Chưa xác định được yêu cầu đã được ghi nhận hay chưa, nên Kael chưa báo là đã gửi. Bạn có thể bấm \"Kiểm tra lại\": Kael dùng lại đúng lần gửi bạn đã xác nhận với cùng mã gửi. Nếu yêu cầu đã được ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, lần gửi đó được hoàn tất. Không có yêu cầu thứ hai và không cần xác nhận lại.",
            done: format!("Đã gửi yêu cầu dịch vụ{code}. Chưa có thợ hay lịch hẹn nào được xác nhận. Khi có báo giá, bạn xem và chấp nhận trong mục Báo giá; Kael chỉ tìm thợ sau khi bạn chấp nhận."),
        },
    }
}

fn because(effect: &Effect) -> Option<&'static str> {
    let Effect::Failed(reason) = effect else { return None };
    Some(match reason.as_str() {
        "open_request_limit" => "Yêu cầu này chưa gửi được vì bạn đang có 5 yêu cầu chưa xong, là mức tối đa cùng lúc. Bản nháp vẫn được giữ. Bạn nhắn \"hủy yêu cầu\" kèm tên việc không còn cần, hoặc chờ một việc xong, rồi nhắn \"gửi tiếp\" để Kael đưa lại thẻ xác nhận.",
        "replaced_order_taken" => "Chưa gửi lại được vì vừa có thợ nhận đơn cũ của bạn. Chưa có gì thay đổi, đơn cũ vẫn chạy bình thường. Bạn nhắn giờ bạn muốn đổi, mình gửi đề nghị đổi lịch cho thợ.",
        "daily_request_limit" => "Yêu cầu này chưa gửi được vì hôm nay bạn đã gửi đủ 10 yêu cầu. Bản nháp vẫn được giữ. Từ ngày mai, bạn nhắn \"gửi tiếp\" để Kael đưa lại thẻ xác nhận.",
        "worker_paused" => "Chưa thực hiện được vì bạn đang tạm dừng nhận việc do điểm vi phạm. Chưa có gì thay đổi.",
        "worker_at_capacity" => "Chưa nhận được việc này vì bạn đã nhận đủ số việc hoặc bị trùng lịch. Chưa có gì thay đổi; bạn nhắn \"xem lịch của tôi\" để Kael tìm giờ trống.",
        "quote_expired" => "Báo giá này đã hết hạn nên chưa có gì thay đổi. Bạn nhắn \"báo giá lại\" để có mức giá mới.",
        "invitation_expired" => "Lời mời này đã hết hạn nên chưa có gì thay đổi. Bạn nhắn \"có việc mới không\" để Kael xem lời mời khác.",
        "free_revision_used" => "Bạn đã dùng lượt sửa lại miễn phí của việc này nên chưa có gì thay đổi. Bạn có thể nghiệm thu, hoặc khiếu nại để NestScout xử lý; nhắn cho Kael lựa chọn của bạn.",
        "no_eligible_worker" => "Hiện chưa có thợ phù hợp nào nhận được việc này nên chưa mời thêm được ai. Giá bạn đã chấp nhận vẫn giữ nguyên và lần này không trừ lượt mời. Ít phút nữa bạn nhắn \"mời thợ lại\" để Kael thử tiếp, hoặc nhắn \"hủy yêu cầu\" nếu không chờ nữa.",
        "warranty_expired" => "Việc này đã hết hạn bảo hành nên chưa có yêu cầu nào được tạo. Bạn nhắn \"tạo yêu cầu mới\" nếu cần thợ quay lại.",
        _ => return None,
    })
}

fn applied(effect: &Effect, completion: &Value, kind: &str) -> &'static str {
    if !matches!(completion["status"].as_str(), Some("ok" | "final")) { return "uncertain"; }
    match completion["outcome"].as_str() {
        Some("failed") => return if matches!(effect, Effect::Failed(_)) { "failed" } else { "uncertain" },
        Some("not_applied") => return if matches!(effect, Effect::NotApplied(_)) { "not_applied" } else { "uncertain" },
        Some("succeeded") => {}
        _ => return "uncertain",
    }
    let (result, task) = (&completion["result"], &completion["task"]);
    let Some(resource) = result["resource_id"].as_str().filter(|_| result["resource_kind"] == kind) else { return "uncertain" };
    let recorded = task["status"] == "completed" || (closed(completion) && task["artifact"]["effect_result"]["resource_id"] == resource);
    if !recorded || matches!(effect, Effect::Succeeded(found) if found != resource) { "uncertain" } else { "succeeded" }
}

fn closed(completion: &Value) -> bool {
    completion["task"]["status"].as_str().is_some_and(|status| CLOSED.contains(&status))
}

impl Answer<'_> {
    fn emit(&self, event: Value) {
        (self.emit)(event);
    }

    fn publish(&self, task: &Value) {
        if task.is_object() { self.emit(json!({"type": "task_updated", "task": task_view(task)})); }
    }

    fn say(&self, outcome: &mut Outcome, text: &str) {
        outcome.text.push_str(text);
        self.emit(json!({"type": "message_delta", "text": text}));
    }

    fn refuse(&self, mut outcome: Outcome, status: &Value) -> Outcome {
        self.say(&mut outcome, invalid(text_or(status, "")));
        Outcome { status: "failed", complete: true, error: Some("approval_invalid"), ..outcome }
    }

    async fn issue_price(&self, outcome: &mut Outcome, task: &Value, request: &str) {
        let Some(commercial) = self.commercial.filter(|_| task["conversation_id"] == self.conversation) else { return };
        let Some(body) = evaluate(&json!({"operation": "issue_price", "task": task, "request": request})).filter(Value::is_object) else {
            *self.unpriced.borrow_mut() = Some(task.clone());
            return;
        };
        let quote = commercial.read("kael_issue_evidence_quote", body, self.signal).await.unwrap_or_default();
        log(json!({"event": "kael_price_issued", "run_id": self.run, "status": quote["status"].as_str().unwrap_or("unavailable")}));
        self.say(outcome, if quote["status"] == "proposed" {
            "\n\nĐề xuất giá đã sẵn sàng trong mục Báo giá. Bạn xem và chấp nhận giá trước, sau đó NestScout mới tìm thợ và thợ xác nhận nhận việc."
        } else {
            "\n\nKael chưa lập được đề xuất giá cho yêu cầu này. Yêu cầu dịch vụ đã được ghi nhận; bạn có thể nhắn \"báo giá cho yêu cầu này\" để Kael thử lại."
        });
    }

    async fn code(&self, tool: &str, args: &Value, resource: &str) -> String {
        let Some(path) = lookup(tool, args, resource) else { return String::new() };
        let rows = match self.store.rest.get(&path, self.signal).await {
            Ok(response) if response.ok() => response.json(self.signal).await.unwrap_or_default(),
            _ => Value::Null,
        };
        let code = noted(&rows);
        if code.is_empty() { log(json!({"event": "kael_order_reference_unavailable", "run_id": self.run, "tool": tool})); }
        code
    }

    async fn replace(&self, granted: &Value, label: &str) -> Result<String, Fault> {
        let old = &granted["args"]["replaces_request_id"];
        let Some(id) = old.as_str() else { return Ok(String::new()) };
        let failed = withdraw(old, &self.store.rest, self.signal).await.err();
        let code = self.code("service_request_cancel", &Value::Null, id).await;
        self.store.record_tool(self.run, &format!("{label}:replaced"), &granted["task_id"], "service_request_cancel", "consequential", if failed.is_some() { "failed" } else { "succeeded" }, self.fingerprint, failed).await?;
        if failed.is_none() { self.drop_pricing(id).await; }
        Ok(match failed {
            None => format!("\n\nĐơn này thay cho đơn cũ{code}; đơn cũ đã được hủy."),
            Some("replaced_order_taken") => format!("\n\nĐơn cũ{code} vừa có thợ nhận nên chưa hủy, và bạn đang có hai đơn cho cùng việc này. Bạn nhắn \"hủy đơn mới\" hoặc \"hủy đơn cũ\" để mình hủy đơn bạn không cần."),
            Some(_) => format!("\n\nĐơn cũ{code} chưa hủy được, nên bạn đang có hai đơn cho cùng việc này. Bạn nhắn \"hủy đơn cũ\" để mình hủy giúp."),
        })
    }

    async fn drop_pricing(&self, request: &str) {
        let Ok(context) = self.store.load_context(self.conversation, self.actor.mode, 1, self.signal).await else {
            return log(json!({"event": "kael_pricing_left_open", "run_id": self.run}));
        };
        for task in context.tasks.iter().filter(|task| task["artifact"]["pricing_recovery"]["request_id"] == request && matches!(task["status"].as_str(), Some("running" | "waiting_for_input" | "paused"))) {
            let saved = self.store.save_task(TaskSave { task: Some(task), conversation: text_or(&task["conversation_id"], self.conversation), run: self.run, title: task["title"].clone(), kind: task["kind"].clone(), status: json!("cancelled"),
                summary: json!("Yêu cầu này đã hủy nên không cần báo giá nữa"), artifact: task["artifact"].clone(), event: "request_cancelled".to_owned() }).await.unwrap_or_default();
            if saved["status"] == "ok" { self.publish(&saved["task"]); } else { log(json!({"event": "kael_pricing_left_open", "run_id": self.run})); }
        }
    }

    async fn schedule(&self, said: &str, request: &str) {
        let Some(saved) = record_visit(&self.store.rest, request, said, self.signal).await else { return };
        log(json!({"event": "kael_visit_recorded", "run_id": self.run, "status": if saved { "saved" } else { "unavailable" }}));
    }

    async fn landed(&self, tool: &str, args: &Value) -> Option<&'static str> {
        if tool != "worker_offer_decision" || args["decision"] != "accept" { return None; }
        let outcome = self.store.rest.rpc("accept_or_hold_outcome", json!({"p_invitation_id": args["invitation_id"], "p_key": self.approval}), self.signal).await.ok()?;
        match outcome["kind"].as_str()? {
            "job" => Some("Việc này đã được giao cho bạn đúng mức giá khách đã chấp nhận. Địa chỉ, tên khách và các nút báo đang đến, báo chậm, đổi lịch nằm trong mục Đã nhận việc. Khi bắt đầu đi, bạn bấm Đang đến ở đó để khách biết."),
            "hold" => Some("Đã giữ chỗ cho bạn nhưng khách còn phải đặt cọc, nên công việc CHƯA được giao. Bạn theo dõi trong mục Chờ khách cọc và chỉ di chuyển khi việc đã chuyển sang Đã nhận việc."),
            _ => None,
        }
    }

    async fn settle(&self, effect: Effect) -> Effect {
        if !matches!(effect, Effect::Uncertain(_)) { return effect; }
        let Ok(conclusion) = self.store.approval("kael_conclude_effect", self.run, self.approval, json!({})).await else { return effect };
        match (conclusion["status"].as_str(), conclusion["resource_id"].as_str()) {
            (Some("applied"), Some(resource)) => Effect::Succeeded(resource.to_owned()),
            (Some("not_applied"), _) => Effect::NotApplied(text_or(&conclusion["basis"], "").to_owned()),
            _ => effect,
        }
    }
}

pub async fn resolve(answer: &Answer<'_>) -> Result<Outcome, Fault> {
    let mut outcome = Outcome::said("");
    let fields = json!({"p_fingerprint": answer.fingerprint});
    if answer.decision == "reject" {
        let rejection = answer.store.approval("kael_reject_approval", answer.run, answer.approval, fields).await?;
        if rejection["status"] != "ok" { return Ok(answer.refuse(outcome, &rejection["status"])); }
        answer.publish(&rejection["task"]);
        answer.say(&mut outcome, if rejection["task"]["kind"] == "service_request" { "Đã dừng bước gửi theo ý bạn. Bản nháp vẫn được giữ để bạn chỉnh sửa hoặc gửi sau." }
            else { "Đã dừng theo ý bạn. Chưa có gì được gửi hay thay đổi; cần làm cách khác thì bạn cứ nhắn mình." });
        return Ok(outcome);
    }

    let mut fields = fields;
    fields["p_allowed_tools"] = json!(confirmable(answer.actor, answer.config));
    fields["p_intent"] = json!(answer.decision);
    let granted = answer.store.approval("kael_consume_approval", answer.run, answer.approval, fields).await?;
    if granted["status"] == "consumed" {
        let resource = granted["result"]["resource_id"].as_str().filter(|_| granted["outcome"] == "succeeded" && granted["result"]["resource_kind"] == "service_request");
        let text = match resource {
            Some(resource) => format!("Yêu cầu này đã được gửi trước đó{}. Kael không gửi lại lần nữa.", answer.code("service_request_submit", &Value::Null, resource).await),
            None if granted["outcome"] == "not_applied" => NOT_APPLIED.to_owned(),
            None => "Xác nhận này đã được xử lý trước đó. Kael không thực hiện lại.".to_owned(),
        };
        answer.say(&mut outcome, &text);
        if let Some(resource) = resource.filter(|_| answer.commercial.is_some()) {
            let context = answer.store.load_context(answer.conversation, answer.actor.mode, 1, answer.signal).await?;
            if let Some(task) = context.tasks.iter().find(|task| task["id"] == granted["task_id"]) { answer.issue_price(&mut outcome, task, resource).await; }
            answer.unpriced.take();
        }
        return Ok(outcome);
    }
    let reconciling = granted["status"] == "reconcile";
    if granted["status"] != "ok" && !reconciling { return Ok(answer.refuse(outcome, &granted["status"])); }

    let call = format!("approval:{}", answer.approval);
    let (tool, args) = (text_or(&granted["tool"], ""), &granted["args"]);
    let submit = tool == "service_request_submit";
    let copy = wording(tool, args, "");
    let label = match (reconciling, submit) { (true, true) => "Đang kiểm tra lại yêu cầu đã xác nhận", (true, false) => "Đang kiểm tra lại thao tác đã xác nhận", _ => copy.label };
    answer.emit(json!({"type": "tool_started", "call_id": call, "tool": tool, "label": label}));
    let mut effect = perform(answer.approval, &granted, &answer.store.rest, answer.signal).await;
    if reconciling { effect = answer.settle(effect).await; }
    let replaced = if submit && matches!(effect, Effect::Succeeded(_)) { answer.replace(&granted, &call).await? } else { String::new() };
    let (state, result) = match &effect {
        Effect::Succeeded(resource) => ("succeeded", json!({"resource_kind": copy.kind, "resource_id": resource})),
        Effect::NotApplied(basis) => ("not_applied", json!({"basis": basis})),
        Effect::Failed(reason) => ("failed", json!({"reason": reason})),
        Effect::Uncertain(reason) => ("uncertain", json!({"reason": reason})),
    };
    let completion = answer.store.approval("kael_complete_approval", answer.run, answer.approval, json!({"p_outcome": state, "p_result": result})).await
        .ok().filter(|completion| completion["status"] != "invalid").unwrap_or_default();
    let verdict = applied(&effect, &completion, copy.kind);
    let shown = if verdict == "not_applied" { "failed" } else { verdict };
    let error = match (verdict, &effect) {
        ("succeeded", _) => None,
        ("not_applied", _) => Some("not_applied"),
        (_, Effect::Succeeded(_)) => Some("unverified_result"),
        (_, Effect::Failed(reason) | Effect::Uncertain(reason) | Effect::NotApplied(reason)) => Some(reason.as_str()),
    };
    answer.store.record_tool(answer.run, &call, &granted["task_id"], tool, "consequential", shown, answer.fingerprint, error).await?;
    answer.emit(json!({"type": "tool_completed", "call_id": call, "tool": tool, "outcome": shown, "label": label}));
    if verdict == "succeeded" || completion["task"]["status"] != "completed" { answer.publish(&completion["task"]); }
    let closed = closed(&completion);
    match verdict {
        "succeeded" => {
            let resource = text_or(&completion["result"]["resource_id"], "");
            let code = answer.code(tool, args, resource).await;
            let mut done = answer.landed(tool, args).await.map_or_else(|| wording(tool, args, &code).done, str::to_owned);
            if let Some(work) = granted["details"]["Yêu cầu"].as_str().filter(|_| tool == "service_request_cancel") {
                done = done.replacen("Đã hủy yêu cầu.", &format!("Đã hủy yêu cầu \"{}\"{code}.", crate::tasks::lead(work).unwrap_or_default()), 1);
            }
            let text = if closed && submit { format!("Yêu cầu dịch vụ bạn đã xác nhận trước đó đã được hệ thống ghi nhận{code}. Việc Kael theo dõi yêu cầu này đã được đóng, nhưng điều đó không hủy yêu cầu dịch vụ; muốn hủy, bạn nhắn \"hủy yêu cầu\".") }
                else if closed { format!("{done} Việc Kael theo dõi thao tác này đã được đóng trước đó.") } else { done };
            answer.say(&mut outcome, &format!("{text}{replaced}"));
            if submit && !reconciling { answer.schedule(text_or(&args["preferred_time"], ""), resource).await; }
            if tool == "service_request_cancel" { answer.drop_pricing(text_or(&args["request_id"], "")).await; }
            if submit { answer.issue_price(&mut outcome, &completion["task"], resource).await; }
            if tool == "worker_job_advance" || (tool == "worker_offer_decision" && args["other_time"].is_string()) || (tool == "work_submission_decision" && args["decision"] == "accepted") || (tool == "job_change_decision" && args["decision"] == "declined") { *answer.advanced.borrow_mut() = Some(args.clone()); }
        }
        "failed" => {
            answer.say(&mut outcome, if closed && submit { "Hệ thống chưa nhận yêu cầu này nên chưa có yêu cầu nào được gửi. Việc Kael theo dõi yêu cầu này đã được đóng trước đó." } else { because(&effect).unwrap_or(copy.refused) });
        }
        "not_applied" => answer.say(&mut outcome, NOT_APPLIED),
        _ => {
            let open = matches!(completion["task"]["status"].as_str(), Some("running" | "paused" | "waiting_for_input" | "cancelled" | "failed"));
            if completion.is_null() || (completion["outcome"] == "uncertain" && open) {
                answer.emit(json!({"type": "approval_required", "approval": {
                    "id": answer.approval, "task_id": granted["task_id"], "tool": tool, "summary": granted["summary"], "details": granted["details"],
                    "fingerprint": answer.fingerprint, "kind": "reconcile", "expires_at": null,
                }}));
                answer.say(&mut outcome, copy.uncertain);
            } else {
                answer.say(&mut outcome, if submit { "Chưa xác định được yêu cầu đã được ghi nhận hay chưa, và việc này đã thay đổi trong lúc gửi nên Kael không thử lại. Bạn có thể xem danh sách yêu cầu của mình để kiểm tra." } else { "Chưa xác định được thao tác đã được ghi nhận hay chưa, và việc này đã thay đổi trong lúc xử lý nên Kael không thử lại. Hãy mở màn hình liên quan để xem trạng thái mới nhất." });
            }
        }
    }
    Ok(outcome)
}
