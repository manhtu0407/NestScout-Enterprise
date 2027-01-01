use serde_json::{Value, json};

use super::executor::{Desk, Trouble, UNREADABLE, cut, merge, row_read, same, too_long};
use super::host::{Response, Signal, wall_ms};
use super::store::Rest;
use super::text::{clip, encode, hash, safe_integer, text_or, words};
use crate::calendar::{cause, instant, moment};
use crate::util::{iso_from_ms, money, open_price_basis, parse_iso_ms, vietnam_time};

pub struct Plan {
    pub summary: String,
    pub details: Value,
    pub args: Value,
}

type Planned = Result<Result<Plan, &'static str>, Trouble>;

fn plan_of(summary: &str, details: Value, args: Value) -> Planned {
    Ok(Ok(Plan { summary: summary.to_owned(), details, args }))
}

pub fn owns(tool: &str) -> bool {
    matches!(tool, "service_quote_decision" | "work_submission_decision" | "worker_offer_decision" | "worker_job_advance" | "worker_job_release" | "service_request_redispatch" | "service_request_cancel"
        | "job_change_request" | "job_change_decision" | "scope_change_decision" | "service_dispute_open" | "service_aftercare_open")
}

pub fn expired(value: &Value, now: i64) -> bool {
    value.as_str().and_then(parse_iso_ms).is_none_or(|at| at <= now)
}

pub fn verified_pricing(basis: &Value, verified: &Value) -> bool {
    basis == "production_catalog" && verified == true
}

pub fn pricing_allowed(tool: &str, args: &Value) -> bool {
    let commits = matches!((tool, args["decision"].as_str()), ("service_quote_decision", Some("accepted")) | ("worker_offer_decision", Some("accept")) | ("scope_change_decision", Some("approved")));
    !commits || verified_pricing(&args["pricing_basis"], &args["production_price_verified"])
        || (tool != "scope_change_decision" && open_price_basis(&args["pricing_basis"]) && args["kael_evidence_ready"] == true)
}

fn basis_label(basis: &Value, worker: bool) -> &'static str {
    match basis.as_str() {
        Some("local_fixture") => "Dữ liệu thử nghiệm, không phải giao dịch thật",
        Some("kael_evidence") if worker => "Khách đã chấp nhận mức giá này, có nguồn tham khảo",
        Some("kael_evidence") => "Kael đề xuất, có nguồn tham khảo",
        Some("staff_quote") if worker => "Khách đã chấp nhận mức giá này, do nhân viên NestScout báo",
        Some("staff_quote") => "Nhân viên NestScout báo giá",
        _ => "Không rõ",
    }
}

fn stage_label(stage: &Value) -> String {
    match stage.as_str() {
        Some("assigned") => "Đã nhận việc".to_owned(),
        Some("en_route") => "Đang đi tới".to_owned(),
        Some("arrived") => "Đã đến nơi".to_owned(),
        Some("working") => "Đang làm việc".to_owned(),
        _ => words(stage),
    }
}

pub const WANTED: &str = "\nThời gian mong muốn: ";
pub const CLASH: &str = "Trùng lịch";
const VISIT_GAP_MS: i64 = 2 * 3_600_000;
const KEPT_CUSTOMER: &str = "Nếu thợ không tới được vào giờ đó, thợ trả lại việc và NestScout tự tìm thợ khác với đúng giá này, bạn không phải đặt lại. Quá giờ mà thợ chưa tới, bạn mở Yêu cầu của tôi rồi bấm \"Mời thợ khác\". Muốn chọn giờ khác thì bạn nhắn mình.";
const KEPT_WORKER: &str = "Nếu bạn không làm được theo giờ này, bạn nhắn mình để xin khách giờ khác hoặc trả việc cho thợ khác.";

fn when(value: &Value) -> String {
    vietnam_time(value.as_str().unwrap_or_default())
}

fn described(request: Option<&Value>) -> &str {
    request.map_or(UNREADABLE, |row| cut(&row["description"], 300))
}

impl Desk {
    async fn agreed_work(&self, job: &Value) -> Result<Option<Value>, Trouble> {
        if self.actor.is_customer() {
            let Some(mut request) = self.row(&row_read("service_requests", "description,preferred_visit_at", "id", &job["request_id"])).await? else { return Ok(None) };
            let change = self.row(&format!("service_scope_changes?select=new_scope&job_id=eq.{}&decision=eq.approved&order=sequence.desc&limit=1", encode(&words(&job["id"])))).await?;
            let work = words(&request["description"]);
            request["description"] = change.map_or_else(|| json!(work.split(WANTED).next().unwrap_or_default()), |change| change["new_scope"].clone());
            return Ok(Some(request));
        }
        Ok(self.called("worker_job_cards").await?.into_iter().find(|row| row["kind"] == "job" && row["ref_id"] == job["id"]))
    }

    async fn evidence_ready(&self, basis: &Value, quote: &Value, version: &Value) -> Result<bool, Trouble> {
        if !open_price_basis(basis) { return Ok(false); }
        Ok(self.call("kael_evidence_quote_ready", json!({"p_quote_id": quote, "p_version": version})).await? == true)
    }

    async fn dispatch_summary(&self, request: &Value) -> Result<Option<Value>, Trouble> {
        Ok(self.call("get_dispatch_summary", json!({"p_request_ids": [request]})).await?.get(0).cloned())
    }

    async fn plan_dispatch(&self, tool: &str, task: &Value, args: &Value) -> Planned {
        let named = if self.references { "id,description,location,cancelled_at,order_reference" } else { "id,description,location,cancelled_at" };
        let request = self.row(&row_read("service_requests", named, "id", &args["request_id"])).await?;
        let Some(request) = request.filter(|row| row["cancelled_at"].is_null()) else { return Ok(Err("request_not_current")) };
        let Some(summary) = self.dispatch_summary(&request["id"]).await? else { return Ok(Err("request_not_current")) };
        let (what, place) = (cut(&request["description"], 300), cut(&request["location"], 200));
        if tool == "service_request_cancel" {
            if summary["can_cancel"] != true { return Ok(Err("request_not_current")); }
            let mut details = json!({"Yêu cầu": what, "Địa điểm": place, "Sau khi xác nhận": if summary["state"] == "assigned" { "Thợ đã nhận việc được báo ngay. Không mất phí; hủy khi còn dưới 2 giờ tới giờ hẹn sẽ được ghi nhận." } else { "Các lời mời đang mở cho thợ được đóng và yêu cầu không còn được tìm thợ." }});
            if request["order_reference"].is_string() {
                self.cite(std::slice::from_ref(&request));
                details["Mã đơn"] = request["order_reference"].clone();
            }
            return plan_of("Hủy yêu cầu dịch vụ", details, json!({"task_id": task["id"], "request_id": request["id"]}));
        }
        if summary["can_retry"] != true || !same(&summary["rounds"], &args["rounds"]) { return Ok(Err("request_not_current")); }
        plan_of("Mời thêm thợ cho yêu cầu", json!({"Yêu cầu": what, "Địa điểm": place, "Lượt mời còn lại": words(&summary["retries_left"]),
            "Sau khi xác nhận": "Hệ thống mời thợ phù hợp chưa được mời. Mời chưa phải là có thợ nhận việc."}), json!({"task_id": task["id"], "request_id": request["id"], "rounds": summary["rounds"]}))
    }

    async fn plan_quote(&self, task: &Value, args: &Value) -> Planned {
        let quote = self.row(&format!("service_quotes?select=id,request_id,version,scope,amount_minor,expires_at,basis,accepted_at,rejected_at&id=eq.{}", words(&args["quote_id"]))).await?;
        let Some(quote) = quote.filter(|quote| same(&quote["version"], &args["quote_version"]) && quote["accepted_at"].is_null() && quote["rejected_at"].is_null() && !expired(&quote["expires_at"], wall_ms())) else {
            return Ok(Err("quote_not_current"));
        };
        let latest = self.row(&format!("service_quotes?select=version,accepted_at&request_id=eq.{}&order=version.desc&limit=1", words(&quote["request_id"]))).await?;
        if latest.is_none_or(|latest| latest["version"] != quote["version"]) { return Ok(Err("quote_not_current")); }
        let accept = args["decision"] == "accepted";
        let bound = json!({"task_id": task["id"], "quote_id": quote["id"], "quote_version": quote["version"], "decision": args["decision"], "pricing_basis": quote["basis"],
            "production_price_verified": quote["production_price_verified"] == true, "kael_evidence_ready": self.evidence_ready(&quote["basis"], &quote["id"], &quote["version"]).await?});
        if !pricing_allowed("service_quote_decision", &bound) { return Ok(Err("production_pricing_unavailable")); }
        plan_of(if accept { "Chấp nhận báo giá" } else { "Từ chối báo giá" }, json!({
            "Phạm vi": cut(&quote["scope"], 300), "Giá": money(&quote["amount_minor"]), "Phiên bản": words(&quote["version"]), "Hết hạn": when(&quote["expires_at"]), "Cơ sở báo giá": basis_label(&quote["basis"], false),
            "Sau khi xác nhận": if accept { "Hệ thống bắt đầu tìm thợ theo mức giá này. Chưa có thợ, lịch hẹn hay thanh toán nào được xác nhận." } else { "Báo giá này không còn được dùng; yêu cầu vẫn được giữ." },
        }), bound)
    }

    async fn plan_submission(&self, task: &Value, args: &Value) -> Planned {
        let accept = args["decision"] == "accepted";
        let reason = words(&args["reason"]).trim().to_owned();
        if accept != reason.is_empty() { return Ok(Err(if accept { "acceptance_takes_no_reason" } else { "correction_needs_reason" })); }
        let submission = self.row(&format!("service_submissions?select=id,job_id,evidence,decision&id=eq.{}", words(&args["submission_id"]))).await?;
        let Some(submission) = submission.filter(|row| row["decision"] == "pending") else { return Ok(Err("submission_not_pending")) };
        let job = self.row(&format!("service_jobs?select=id,stage,version&id=eq.{}", words(&submission["job_id"]))).await?;
        let Some(job) = job.filter(|job| job["stage"] == "submitted" && same(&job["version"], &args["job_version"])) else { return Ok(Err("job_changed")) };
        let work = cut(&submission["evidence"], 300);
        plan_of(if accept { "Nghiệm thu công việc" } else { "Yêu cầu thợ sửa lại" },
            if accept { json!({"Kết quả thợ gửi": work, "Sau khi xác nhận": "Công việc được ghi nhận hoàn tất. Thanh toán chưa được xác nhận trong ứng dụng."}) } else { json!({"Kết quả thợ gửi": work, "Lý do": reason}) },
            json!({"task_id": task["id"], "submission_id": submission["id"], "job_version": job["version"], "decision": args["decision"], "reason": reason}))
    }

    async fn warn_of_clash(&self, details: &mut Value, at: Option<i64>, job: &Value) -> Result<(), Trouble> {
        let Some(at) = at.filter(|_| !self.actor.is_customer()) else { return Ok(()) };
        let [cards, jobs] = self.together(["worker_job_cards", "worker_jobs"]).await?;
        let ahead = |id: &Value| id != job && jobs.iter().any(|row| row["job_id"] == *id && !matches!(row["stage"].as_str(), Some("submitted" | "completed")));
        let near = cards.iter().filter(|row| row["kind"] == "job" && ahead(&row["ref_id"]))
            .filter_map(|row| Some((row["preferred_visit_at"].as_str().and_then(parse_iso_ms)?, row)))
            .filter(|(visit, _)| (visit - at).abs() < VISIT_GAP_MS).min_by_key(|(visit, _)| (visit - at).abs());
        if let Some((visit, row)) = near { details[CLASH] = json!(format!("Bạn đã có việc \"{}\" lúc {}.", cut(&row["title"], 80), vietnam_time(&iso_from_ms(visit)))); }
        Ok(())
    }

    async fn plan_change(&self, task: &Value, args: &Value) -> Planned {
        let (kind, reason, raw) = (words(&args["kind"]), words(&args["reason"]).trim().to_owned(), words(&args["proposed_for"]).trim().to_owned());
        let moving = kind == "reschedule";
        let reason = if moving { cause(&reason) } else { reason };
        let at = if moving {
            let Some(at) = instant(&raw, wall_ms()) else { return Ok(Err("proposed_time_invalid")) };
            iso_from_ms(at)
        } else if raw.is_empty() { String::new() } else { return Ok(Err("cancellation_takes_no_time")) };
        let job = self.row(&row_read("service_jobs", "id,request_id,stage,version", "id", &args["job_id"])).await?;
        let Some(job) = job.filter(|job| same(&job["version"], &args["job_version"]) && job["stage"] != "completed") else { return Ok(Err("job_changed")) };
        if matches!(job["stage"].as_str(), Some("working" | "submitted")) { return Ok(Err("work_already_started")); }
        if self.row(&format!("job_change_requests?select=id&job_id=eq.{}&status=eq.pending", encode(&words(&args["job_id"])))).await?.is_some() { return Ok(Err("change_already_pending")); }
        let request = self.agreed_work(&job).await?;
        let mut details = json!({"Công việc": described(request.as_ref()), "Đề nghị": if moving { "Đổi lịch" } else { "Hủy việc" }, "Lý do": if reason.is_empty() { "Không nêu" } else { &reason }, "Ai cần đồng ý": if self.actor.is_customer() { "Thợ nhận việc này" } else { "Khách của việc này" }});
        if moving {
            details["Lịch hiện tại"] = json!(match &request { None => UNREADABLE.to_owned(), Some(row) if row["preferred_visit_at"].is_string() => when(&row["preferred_visit_at"]), Some(_) => "Chưa chốt giờ cụ thể".to_owned() });
            details["Lịch đề nghị"] = json!(vietnam_time(&at));
            self.warn_of_clash(&mut details, parse_iso_ms(&at), &job["id"]).await?;
        }
        details["Sau khi xác nhận"] = json!(if moving { "Đề nghị chỉ được gửi đi. Lịch chỉ thay đổi khi bên kia đồng ý; chưa có phí, hoàn tiền hay khoản phạt nào được quyết định." } else { "Đề nghị chỉ được gửi đi. Việc chỉ bị hủy khi bên kia đồng ý; chưa có phí, hoàn tiền hay khoản phạt nào được quyết định." });
        plan_of(if moving { "Đề nghị đổi lịch" } else { "Đề nghị hủy việc" }, details,
            json!({"task_id": task["id"], "job_id": job["id"], "job_version": job["version"], "kind": kind, "proposed_for": at, "reason": reason}))
    }

    async fn plan_change_decision(&self, task: &Value, args: &Value) -> Planned {
        let change = self.row(&row_read("job_change_requests", "id,job_id,requested_by,kind,proposed_for,reason,status", "id", &args["change_id"])).await?;
        let Some(change) = change.filter(|change| change["status"] == "pending") else { return Ok(Err("change_not_pending")) };
        let decision = words(&args["decision"]);
        if (decision == "withdrawn") != (change["requested_by"] == self.actor.id) { return Ok(Err("wrong_party")); }
        let job = self.row(&row_read("service_jobs", "id,request_id,stage,version", "id", &change["job_id"])).await?;
        let Some(job) = job.filter(|job| same(&job["version"], &args["job_version"])) else { return Ok(Err("job_changed")) };
        if decision == "agreed" && matches!(job["stage"].as_str(), Some("working" | "submitted")) { return Ok(Err("work_already_started")); }
        let request = self.agreed_work(&job).await?;
        let moving = change["kind"] == "reschedule";
        let at = change["proposed_for"].as_str().and_then(parse_iso_ms).map(iso_from_ms).unwrap_or_default();
        let (summary, chosen) = match decision.as_str() {
            "agreed" => ("Đồng ý đề nghị thay đổi", "Đồng ý"),
            "declined" => ("Từ chối đề nghị thay đổi", "Từ chối"),
            _ => ("Rút đề nghị thay đổi", "Rút lại đề nghị"),
        };
        let mut details = json!({"Công việc": described(request.as_ref()), "Đề nghị": if moving { "Đổi lịch" } else { "Hủy việc" }, "Lý do": cut(&change["reason"], 300), "Quyết định của bạn": chosen});
        if moving { details["Lịch đề nghị"] = json!(vietnam_time(&at)); }
        if moving && decision == "agreed" { self.warn_of_clash(&mut details, parse_iso_ms(&at), &job["id"]).await?; }
        details["Sau khi xác nhận"] = json!(match (decision.as_str(), moving) {
            ("agreed", true) => "Lịch hẹn đổi sang thời gian đề nghị. Hệ thống có thể từ chối nếu lịch bị trùng hoặc công việc đã sang bước khác.",
            ("agreed", false) => "Việc bị hủy và bên kia được thông báo. Việc hoàn tiền, nếu có, chỉ được ghi nhận khi hệ thống xác nhận; chưa có khoản phạt nào được áp dụng.",
            ("declined", _) => "Giữ nguyên thỏa thuận hiện tại.",
            _ => "Đề nghị của bạn được rút lại; thỏa thuận hiện tại giữ nguyên.",
        });
        plan_of(summary, details, json!({"task_id": task["id"], "change_id": change["id"], "job_id": change["job_id"], "request_id": job["request_id"], "job_version": job["version"],
            "kind": change["kind"], "proposed_for": at, "decision": decision}))
    }

    async fn plan_scope(&self, task: &Value, args: &Value) -> Planned {
        let proposal = self.row(&row_read("service_scope_changes", "id,job_id,sequence,old_scope,old_amount_minor,new_scope,new_amount_minor,currency,rationale,basis,decision", "id", &args["proposal_id"])).await?;
        let Some(proposal) = proposal.filter(|row| row["decision"] == "pending" && same(&row["sequence"], &args["sequence"])) else { return Ok(Err("scope_proposal_not_pending")) };
        let job = self.row(&row_read("service_jobs", "id,stage,version", "id", &proposal["job_id"])).await?;
        let Some(job) = job.filter(|job| job["stage"] == "working" && same(&job["version"], &args["job_version"])) else { return Ok(Err("job_changed")) };
        let approve = args["decision"] == "approved";
        if approve && !verified_pricing(&proposal["basis"], &proposal["production_price_verified"]) { return Ok(Err("production_pricing_unavailable")); }
        if approve && ["old_scope", "new_scope", "rationale"].iter().any(|name| too_long(&proposal[*name])) { return Ok(Err("scope_text_too_long_to_review")); }
        let (old, new) = (&proposal["old_amount_minor"], &proposal["new_amount_minor"]);
        let terms = format!("{}\n{}\n{}", words(&proposal["old_scope"]), words(&proposal["new_scope"]), words(&proposal["rationale"]));
        plan_of(if approve { "Đồng ý thay đổi phạm vi và giá" } else { "Từ chối thay đổi phạm vi và giá" }, json!({
            "Phạm vi hiện tại": cut(&proposal["old_scope"], 300), "Phạm vi thợ đề nghị": cut(&proposal["new_scope"], 300), "Giá hiện tại": money(old), "Giá đề nghị": money(new),
            "Chênh lệch": money(&json!(new.as_i64().unwrap_or(0) - old.as_i64().unwrap_or(0))), "Lý do của thợ": cut(&proposal["rationale"], 300),
            "Sau khi xác nhận": if approve { "Phạm vi và giá thỏa thuận được cập nhật theo đề nghị. Đồng ý không có nghĩa là đã thanh toán; thanh toán chỉ được ghi nhận khi hệ thống xác minh." } else { "Giữ nguyên phạm vi và giá hiện tại; đề nghị của thợ không có hiệu lực." },
        }), json!({
            "task_id": task["id"], "proposal_id": proposal["id"], "job_id": job["id"], "job_version": job["version"], "sequence": proposal["sequence"], "decision": args["decision"],
            "pricing_basis": proposal["basis"], "production_price_verified": proposal["production_price_verified"] == true, "old_amount_minor": old, "new_amount_minor": new,
            "currency": proposal["currency"], "terms_digest": hash(terms.as_bytes()),
        }))
    }

    async fn plan_dispute(&self, task: &Value, args: &Value) -> Planned {
        let reason = words(&args["reason"]).trim().to_owned();
        if reason.is_empty() { return Ok(Err("dispute_needs_reason")); }
        let submission = self.row(&row_read("service_submissions", "id,job_id,evidence,decision", "id", &args["submission_id"])).await?;
        let Some(submission) = submission.filter(|row| row["decision"] == "pending") else { return Ok(Err("submission_not_pending")) };
        let job = self.row(&row_read("service_jobs", "id,stage,version", "id", &submission["job_id"])).await?;
        let Some(job) = job.filter(|job| job["stage"] == "submitted" && same(&job["version"], &args["job_version"])) else { return Ok(Err("job_changed")) };
        plan_of("Gửi khiếu nại về công việc", json!({"Kết quả thợ gửi": cut(&submission["evidence"], 300), "Lý do khiếu nại": reason, "Sau khi xác nhận": "Khiếu nại chỉ ghi nhận bất đồng của bạn để bộ phận hỗ trợ xem xét. Chưa có kết luận, hoàn tiền hay xử lý thợ nào được đưa ra."}),
            json!({"task_id": task["id"], "submission_id": submission["id"], "job_version": job["version"], "reason": reason}))
    }

    async fn plan_aftercare(&self, task: &Value, args: &Value) -> Planned {
        let reason = words(&args["reason"]).trim().to_owned();
        if reason.is_empty() { return Ok(Err("aftercare_needs_reason")); }
        let job = self.row(&row_read("service_jobs", "id,request_id,stage,version", "id", &args["job_id"])).await?;
        let Some(job) = job.filter(|job| job["stage"] == "completed" && same(&job["version"], &args["job_version"])) else { return Ok(Err("job_changed")) };
        if self.called("my_service_cases").await?.iter().any(|row| row["job_id"] == job["id"] && row["kind"] == "aftercare" && row["status"] == "open") { return Ok(Err("aftercare_already_open")); }
        let until = self.warranty_until(&job["id"]).await?;
        if until.as_ref().and_then(Value::as_str).and_then(parse_iso_ms).is_some_and(|until| until <= wall_ms()) { return Ok(Err("warranty_ended")); }
        let request = self.agreed_work(&job).await?.unwrap_or_default();
        let mut details = json!({"Công việc": cut(&request["description"], 300), "Nội dung yêu cầu": reason});
        if let Some(until) = until { details["Bảo hành"] = json!(format!("Đến {}. Lỗi tay nghề được làm lại miễn phí, vật tư theo hãng.", when(&until))); }
        details["Sau khi xác nhận"] = json!("Bộ phận hỗ trợ xem xét yêu cầu trước, thanh toán của đơn tạm dừng trong lúc đó. Đây chưa phải cam kết hoàn tiền; công việc đã hoàn tất không bị thay đổi.");
        plan_of("Gửi yêu cầu bảo hành", details,
            json!({"task_id": task["id"], "job_id": job["id"], "job_version": job["version"], "reason": reason}))
    }

    async fn plan_offer(&self, task: &Value, args: &Value) -> Planned {
        let accept = args["decision"] == "accept";
        let offer = self.called("worker_offers").await?.into_iter().find(|row| row["invitation_id"] == args["invitation_id"]);
        let Some(offer) = offer.filter(|offer| offer["quote_id"] == args["quote_id"] && same(&offer["quote_version"], &args["quote_version"]) && !(accept && offer["basis"] == "booking_hold")) else {
            return Ok(Err("offer_not_open"));
        };
        let ready = self.evidence_ready(&offer["basis"], &offer["quote_id"], &offer["quote_version"]).await?;
        let mut bound = json!({"task_id": task["id"], "invitation_id": offer["invitation_id"], "quote_id": offer["quote_id"], "quote_version": offer["quote_version"], "decision": args["decision"],
            "pricing_basis": offer["basis"], "production_price_verified": offer["production_price_verified"] == true, "kael_evidence_ready": ready});
        if !pricing_allowed("worker_offer_decision", &bound) { return Ok(Err("production_pricing_unavailable")); }
        let card = self.called("worker_job_cards").await?.into_iter().find(|row| row["kind"] == "offer" && row["ref_id"] == args["invitation_id"]).unwrap_or_default();
        let wanted = if card["preferred_visit_at"].is_string() { Some(when(&card["preferred_visit_at"])) }
            else { text_or(&card["description"], "").split_once(WANTED).map(|(_, said)| clip(said, 120).to_owned()) };
        let mut details = json!({"Phạm vi": cut(&offer["scope"], 300), "Giá đã thỏa thuận": money(&offer["amount_minor"])});
        if let Some(wanted) = wanted { details["Khách muốn làm"] = json!(wanted); }
        let other = text_or(&args["other_time"], "").trim();
        let mut visit = card["preferred_visit_at"].as_str().and_then(parse_iso_ms);
        if accept && !other.is_empty() {
            let Some(at) = instant(other, wall_ms()) else { return Ok(Err("proposed_time_invalid")) };
            visit = Some(at);
            if card["preferred_visit_at"].as_str().and_then(parse_iso_ms) != Some(at) {
                bound["other_time"] = json!(iso_from_ms(at));
                details["Bạn xin đến lúc"] = json!(format!("{}, khách phải đồng ý", vietnam_time(&iso_from_ms(at))));
            }
        }
        if accept { self.warn_of_clash(&mut details, visit, &Value::Null).await?; }
        merge(&mut details, &json!({"Lời mời hết hạn": when(&offer["expires_at"]), "Cơ sở báo giá": basis_label(&offer["basis"], true)}));
        if accept { details["Sau khi xác nhận"] = json!(if ready { "Hệ thống kiểm tra lời mời và xác nhận việc được giao cho bạn. Chưa phát sinh thanh toán." } else { "Hệ thống kiểm tra điều kiện giữ chỗ. Nếu yêu cầu cần đặt cọc, công việc chỉ được giao sau khi tiền cọc được xác minh." }); }
        plan_of(if accept { "Nhận việc" } else { "Từ chối lời mời" }, details, bound)
    }

    async fn plan_advance(&self, task: &Value, args: &Value) -> Planned {
        let job = self.called("worker_jobs").await?.into_iter().find(|row| row["job_id"] == args["job_id"]);
        let Some(job) = job.filter(|job| same(&job["version"], &args["version"]) && stage_after(&job["stage"]).is_some_and(|next| args["next"] == next)) else { return Ok(Err("job_changed")) };
        plan_of(step_title(&args["next"]),
            json!({"Công việc": cut(&job["scope"], 300), "Trạng thái hiện tại": stage_label(&job["stage"]), "Bước tiếp theo": stage_label(&args["next"])}),
            json!({"task_id": task["id"], "job_id": job["job_id"], "version": job["version"], "next": args["next"], "reached": args["reached"]}))
    }

    async fn plan_release(&self, task: &Value, args: &Value) -> Planned {
        let job = self.called("worker_jobs").await?.into_iter().find(|row| row["job_id"] == args["job_id"]);
        let Some(job) = job.filter(|job| same(&job["version"], &args["version"])) else { return Ok(Err("job_changed")) };
        if !matches!(job["stage"].as_str(), Some("assigned" | "en_route" | "paused")) { return Ok(Err("worker_already_arrived")); }
        if self.row(&format!("job_change_requests?select=id&job_id=eq.{}&status=eq.pending", encode(&words(&args["job_id"])))).await?.is_some() { return Ok(Err("open_change_proposal_must_be_settled_first")); }
        let card = self.agreed_work(&json!({"id": job["job_id"]})).await?;
        let visit = card.as_ref().and_then(|card| card["preferred_visit_at"].as_str()).and_then(parse_iso_ms);
        let mut details = json!({"Công việc": card.as_ref().map_or_else(|| cut(&job["scope"], 300), |card| cut(&card["description"], 300))});
        if let Some(visit) = visit { details["Giờ hẹn"] = json!(vietnam_time(&iso_from_ms(visit))); }
        details["Lý do"] = json!(match args["reason"].as_str() { Some("unavailable") => "Không rảnh nữa", Some("schedule_conflict") => "Trùng lịch", Some("cannot_reach") => "Không thể đến nơi", _ => "Lý do khác" });
        details["Điểm vi phạm"] = json!(release_points(&job["stage"], visit, wall_ms()));
        details["Sau khi xác nhận"] = json!("Khách được báo ngay và giữ nguyên đơn với giá đã chấp nhận; NestScout tìm thợ khác. Bạn không được mời lại việc này.");
        plan_of("Rút khỏi việc", details, json!({"task_id": task["id"], "job_id": job["job_id"], "version": job["version"], "reason": args["reason"]}))
    }

    async fn ask_other_time(&self, done: &Value) -> Option<String> {
        let job = self.row(&row_read("service_jobs", "id,version", "invitation_id", &done["invitation_id"])).await.ok()??;
        let at = vietnam_time(text_or(&done["other_time"], ""));
        let opened = self.config.allows("job_change_request") && self.open_other_time(&job, &done["other_time"]).await.is_ok_and(|opened| opened);
        Some(if opened { format!("Mình mở luôn thẻ xin khách dời sang {at}. Bạn trượt để gửi nhé; khách chưa đồng ý thì giờ hẹn vẫn như cũ.") }
            else { format!("Để xin khách dời sang {at}, bạn nhắn \"dời giờ\" hoặc mở mục Đã nhận việc rồi bấm đổi lịch. Khách chưa đồng ý thì giờ hẹn vẫn như cũ.") })
    }

    async fn open_other_time(&self, job: &Value, at: &Value) -> Result<bool, Trouble> {
        let Ok(task) = self.save(None, json!("Xin khách dời giờ hẹn"), json!("workflow_action"), "running", "", json!({}), "created").await? else { return Ok(false) };
        let args = json!({"task_id": task["id"], "job_id": job["id"], "job_version": job["version"], "kind": "reschedule", "proposed_for": at, "reason": "Thợ chỉ đến được vào giờ này."});
        let opened = self.workflow("job_change_request", &args).await.is_ok_and(|execution| execution.outcome == "approval_required");
        if !opened { let _ = self.revise(&task, "cancelled", "", json!({}), "status_cancelled").await?; }
        Ok(opened)
    }

    pub async fn follow(&self, done: &Value) -> Option<String> {
        if done["other_time"].is_string() { return self.ask_other_time(done).await; }
        if done["change_id"].is_string() { return (done["decision"] == "declined").then(|| if self.actor.is_customer() { KEPT_CUSTOMER } else { KEPT_WORKER }.to_owned()); }
        if !done["submission_id"].is_string() { return Some(self.follow_worker(done).await.to_owned()); }
        let submission = self.row(&row_read("service_submissions", "job_id", "id", &done["submission_id"])).await.ok()??;
        self.next_payment(&submission["job_id"]).await
    }

    async fn follow_worker(&self, done: &Value) -> &'static str {
        if step_rank(&done["reached"]) > step_rank(&done["next"]) && let Ok(Some(next)) = self.open_next_step(done).await {
            return if next == "working" { "Bạn báo đã bắt tay vào làm, nên mình mở luôn thẻ \"Bắt đầu làm việc\". Bạn trượt để xác nhận nhé." }
                else { "Bạn báo đã tới nơi rồi, nên mình mở luôn thẻ \"Báo đã đến nơi\". Bạn trượt để xác nhận nhé." };
        }
        match done["next"].as_str() {
            Some("en_route") => "Tới nơi, bạn nhắn \"đã tới\", mình mở thẻ tiếp cho bạn.",
            Some("arrived") => "Khi bắt tay vào việc, bạn nhắn \"bắt đầu làm\", mình mở thẻ tiếp cho bạn.",
            _ => "Làm xong, bạn nộp kết quả ở mục Công việc, tab Đang làm, nút Nộp kết quả.",
        }
    }

    async fn open_next_step(&self, done: &Value) -> Result<Option<&'static str>, Trouble> {
        let Some(job) = self.called("worker_jobs").await?.into_iter().find(|row| row["job_id"] == done["job_id"]) else { return Ok(None) };
        let Some(next) = stage_after(&job["stage"]).filter(|next| step_rank(&json!(next)) <= step_rank(&done["reached"])) else { return Ok(None) };
        let Ok(task) = self.save(None, json!(step_title(&json!(next))), json!("workflow_action"), "running", "", json!({}), "created").await? else { return Ok(None) };
        let args = json!({"task_id": task["id"], "job_id": job["job_id"], "version": job["version"], "next": next, "reached": done["reached"]});
        let opened = self.workflow("worker_job_advance", &args).await.is_ok_and(|execution| execution.outcome == "approval_required");
        if !opened { let _ = self.revise(&task, "cancelled", "", json!({}), "status_cancelled").await?; }
        Ok(opened.then_some(next))
    }
}

fn release_points(stage: &Value, visit: Option<i64>, now: i64) -> &'static str {
    let within = |ahead: i64| visit.is_some_and(|visit| visit < now + ahead);
    match stage.as_str() {
        Some("paused") => "Nếu trước khi tạm dừng bạn đã báo đang đến, hoặc đang sát giờ hẹn, bạn bị ghi 1 điểm; quá giờ hẹn mà chưa đi thì 2 điểm.",
        Some("assigned") if within(0) => "Đã quá giờ hẹn nên bạn bị ghi 2 điểm. Đủ 3 điểm trong 30 ngày thì tạm dừng nhận việc 7 ngày.",
        Some("en_route") => "Bạn đã báo đang đến nên bị ghi 1 điểm. Đủ 3 điểm trong 30 ngày thì tạm dừng nhận việc 7 ngày.",
        _ if within(2 * 3_600_000) => "Rút sát giờ hẹn nên bạn bị ghi 1 điểm. Đủ 3 điểm trong 30 ngày thì tạm dừng nhận việc 7 ngày.",
        _ => "Không bị ghi điểm.",
    }
}

fn stage_after(stage: &Value) -> Option<&'static str> {
    match stage.as_str()? { "assigned" => Some("en_route"), "en_route" => Some("arrived"), "arrived" => Some("working"), _ => None }
}

fn step_rank(stage: &Value) -> usize {
    ["en_route", "arrived", "working"].iter().position(|step| stage == step).map_or(0, |at| at + 1)
}

fn step_title(next: &Value) -> &'static str {
    match next.as_str() { Some("en_route") => "Báo đang đi tới nhà khách", Some("arrived") => "Báo đã đến nơi", _ => "Bắt đầu làm việc" }
}

pub async fn plan(desk: &Desk, tool: &str, task: &Value, args: &Value) -> Planned {
    match tool {
        "service_request_redispatch" | "service_request_cancel" => desk.plan_dispatch(tool, task, args).await,
        "service_quote_decision" => desk.plan_quote(task, args).await,
        "work_submission_decision" => desk.plan_submission(task, args).await,
        "job_change_request" => desk.plan_change(task, args).await,
        "job_change_decision" => desk.plan_change_decision(task, args).await,
        "scope_change_decision" => desk.plan_scope(task, args).await,
        "service_dispute_open" => desk.plan_dispute(task, args).await,
        "service_aftercare_open" => desk.plan_aftercare(task, args).await,
        "worker_offer_decision" => desk.plan_offer(task, args).await,
        "worker_job_release" => desk.plan_release(task, args).await,
        _ => desk.plan_advance(task, args).await,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Effect {
    Succeeded(String),
    Failed(String),
    Uncertain(String),
    NotApplied(String),
}

struct Evidence<'a> {
    path: String,
    body: Option<Value>,
    observed: Box<dyn Fn(&Value) -> Option<String> + 'a>,
}

struct Call<'a> {
    path: &'static str,
    body: Value,
    resource: Box<dyn Fn(&Value) -> Option<String> + 'a>,
    evidence: Option<Evidence<'a>>,
    readback: bool,
    submits: bool,
}

fn id(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn seen<'a>(path: String, observed: impl Fn(&Value) -> bool + 'a) -> Option<Evidence<'a>> {
    Some(Evidence { path, body: None, observed: Box::new(move |row| if observed(row) { id(&row["id"]) } else { None }) })
}

fn asked<'a>(path: &str, body: Value, observed: impl Fn(&Value) -> Option<String> + 'a) -> Option<Evidence<'a>> {
    Some(Evidence { path: path.to_owned(), body: Some(body), observed: Box::new(observed) })
}

fn effect_call<'a>(approval: &'a str, tool: &str, args: &'a Value) -> Option<Call<'a>> {
    let call = |path: &'static str, body: Value, evidence: Option<Evidence<'a>>| Call { path, body, evidence, resource: Box::new(id), readback: false, submits: false };
    let decision = &args["decision"];
    Some(match tool {
        "service_request_submit" => {
            let (description, preferred) = (text_or(&args["description"], ""), text_or(&args["preferred_time"], ""));
            let described = if preferred.is_empty() { description.to_owned() } else { format!("{description}{WANTED}{preferred}") };
            Call { submits: true, ..call("rpc/submit_service_request", json!({"p_submission_key": approval, "p_description": described, "p_location": text_or(&args["location"], ""),
                "p_service_id": args["service_id"].as_str().filter(|service| !service.is_empty())}), None) }
        }
        "service_quote_decision" => {
            let (path, field) = if decision == "accepted" { ("rpc/accept_service_quote", "accepted_at") } else { ("rpc/reject_service_quote", "rejected_at") };
            call(path, json!({"p_quote_id": args["quote_id"], "p_version": args["quote_version"]}), seen(row_read("service_quotes", "id,accepted_at,rejected_at", "id", &args["quote_id"]), move |row| row[field].is_string()))
        }
        "work_submission_decision" => call("rpc/decide_service_submission", json!({"p_submission_id": args["submission_id"], "p_version": args["job_version"], "p_decision": decision,
            "p_reason": if decision == "accepted" { &Value::Null } else { &args["reason"] }}), seen(row_read("service_submissions", "id,decision", "id", &args["submission_id"]), move |row| row["decision"] == *decision)),
        "worker_offer_decision" => {
            let mut body = json!({"p_invitation_id": args["invitation_id"], "p_quote_id": args["quote_id"], "p_quote_version": args["quote_version"]});
            if decision != "accept" {
                return Some(call("rpc/decline_service_invitation", body, seen(row_read("service_invitations", "id,state", "id", &args["invitation_id"]), |row| row["state"] == "declined")));
            }
            body["p_key"] = json!(approval);
            let held = move |row: &Value| if matches!(row["kind"].as_str(), Some("hold" | "job")) && row["id"].is_string() { id(&args["invitation_id"]) } else { None };
            Call { resource: Box::new(held), ..call("rpc/accept_or_hold_service_invitation", body, asked("rpc/accept_or_hold_outcome", json!({"p_invitation_id": args["invitation_id"], "p_key": approval}), held)) }
        }
        "worker_job_advance" => Call { resource: Box::new(|value| safe_integer(value).map(|_| words(&args["job_id"]))), ..call("rpc/advance_service_job",
            json!({"p_job_id": args["job_id"], "p_version": args["version"], "p_next": args["next"]}),
            seen(row_read("service_jobs", "id,stage,version", "id", &args["job_id"]), |row| row["stage"] == args["next"] && row["version"].as_i64() > args["version"].as_i64())) },
        "worker_job_release" => Call { resource: Box::new(|row| matches!(row["outcome"].as_str(), Some("released" | "already_released")).then(|| words(&args["job_id"]))), ..call("rpc/release_service_job",
            json!({"p_job_id": args["job_id"], "p_version": args["version"], "p_key": approval, "p_reason": args["reason"]}),
            Some(Evidence { path: format!("service_job_releases?select=job_id&operation_key=eq.{}", encode(approval)), body: None, observed: Box::new(|row| id(&row["job_id"]).filter(|_| row["job_id"] == args["job_id"])) })) },
        "service_request_redispatch" => {
            let round = args["rounds"].as_i64().unwrap_or(0) + 1;
            let path = format!("service_dispatch_rounds?select=request_id,round,outcome&request_id=eq.{}&round=eq.{round}&outcome=eq.invited", encode(&words(&args["request_id"])));
            Call { resource: Box::new(|value| safe_integer(value).map(|_| words(&args["request_id"]))), ..call("rpc/redispatch_service_request", json!({"p_request_id": args["request_id"], "p_expected_round": round}),
                Some(Evidence { path, body: None, observed: Box::new(|row| id(&row["request_id"])) })) }
        }
        "job_change_request" => call("rpc/request_job_change", json!({"p_job_id": args["job_id"], "p_kind": args["kind"], "p_proposed_for": args["proposed_for"].as_str().filter(|at| !at.is_empty()),
            "p_reason": args["reason"], "p_expected_version": args["job_version"], "p_operation_key": approval}),
            asked("rpc/job_change_outcome", json!({"p_operation_key": approval}), |row| if row["requested_by_me"] == true { id(&row["id"]) } else { None })),
        "job_change_decision" => Call { resource: Box::new(move |value| if value == decision { id(&args["change_id"]) } else { None }), ..call("rpc/decide_job_change",
            json!({"p_change_id": args["change_id"], "p_decision": decision, "p_expected_version": args["job_version"]}),
            asked("rpc/job_change_outcome", json!({"p_change_id": args["change_id"]}), move |row| {
                let mine = row[if decision == "withdrawn" { "requested_by_me" } else { "decided_by_me" }] == true;
                if row["status"] == *decision && mine { id(&row["id"]) } else { None }
            })) },
        "scope_change_decision" => call("rpc/decide_service_scope", json!({"p_proposal_id": args["proposal_id"], "p_job_version": args["job_version"], "p_sequence": args["sequence"], "p_decision": decision}),
            seen(row_read("service_scope_changes", "id,decision", "id", &args["proposal_id"]), move |row| row["decision"] == *decision)),
        "service_dispute_open" => Call { readback: true, ..call("rpc/decide_service_submission", json!({"p_submission_id": args["submission_id"], "p_version": args["job_version"], "p_decision": "disputed", "p_reason": args["reason"]}),
            seen(format!("service_cases?select=id&submission_id=eq.{}&kind=eq.dispute", encode(&words(&args["submission_id"]))), |_| true)) },
        "service_aftercare_open" => call("rpc/open_service_aftercare", json!({"p_job_id": args["job_id"], "p_key": approval, "p_reason": args["reason"]}),
            seen(format!("service_cases?select=id&operation_key=eq.{}&kind=eq.aftercare", encode(approval)), |_| true)),
        "service_request_cancel" => call("rpc/cancel_service_request", json!({"p_request_id": args["request_id"]}),
            seen(row_read("service_requests", "id,cancelled_at", "id", &args["request_id"]), |row| row["cancelled_at"].is_string())),
        _ => return None,
    })
}

async fn observe(evidence: &Evidence<'_>, rest: &Rest, signal: Signal) -> Option<String> {
    let response = match &evidence.body { Some(body) => rest.post(&evidence.path, body.clone(), signal).await, None => rest.get(&evidence.path, signal).await }.ok()?;
    if !response.ok() { return None; }
    let rows = response.json(signal).await.ok()?;
    let row = if evidence.body.is_some() { rows } else { rows.as_array().filter(|rows| rows.len() == 1)?[0].clone() };
    if row.is_object() { (evidence.observed)(&row) } else { None }
}

fn database_refused(body: &Value) -> bool {
    body["code"].as_str().is_some_and(|code| code.len() == 5 && code.bytes().all(|byte| byte.is_ascii_digit() || byte.is_ascii_uppercase()))
}

fn stated_reason(body: &Value) -> Option<&'static str> {
    Some(match body["message"].as_str()? {
        "open request limit" => "open_request_limit",
        "daily request limit" => "daily_request_limit",
        "worker paused" => "worker_paused",
        "worker at capacity" | "schedule conflict" => "worker_at_capacity",
        "quote expired" => "quote_expired",
        "invitation expired" => "invitation_expired",
        "free revision used" => "free_revision_used",
        "warranty expired" => "warranty_expired",
        _ => return None,
    })
}

pub async fn record_visit(rest: &Rest, request: &str, said: &str, signal: Signal) -> Option<bool> {
    let at = moment(said, wall_ms())?;
    let Ok(response) = rest.post("rpc/set_request_preferred_visit", json!({"p_request_id": request, "p_at": iso_from_ms(at)}), signal).await else { return Some(false) };
    Some(response.ok() && response.json(signal).await.is_ok_and(|saved| saved.is_string()))
}

async fn state_of(request: &Value, rest: &Rest, signal: Signal) -> Option<String> {
    let response = rest.post("rpc/get_dispatch_summary", json!({"p_request_ids": [request]}), signal).await.ok().filter(Response::ok)?;
    response.json(signal).await.ok()?[0]["state"].as_str().map(str::to_owned)
}

pub async fn withdraw(request: &Value, rest: &Rest, signal: Signal) -> Result<(), &'static str> {
    match state_of(request, rest, signal).await.as_deref() {
        Some("cancelled") => return Ok(()),
        Some("assigned") => return Err("replaced_order_taken"),
        Some(_) => {}
        None => return Err("replaced_order_unread"),
    }
    match rest.post("rpc/cancel_service_request", json!({"p_request_id": request}), signal).await {
        Ok(response) if response.ok() => Ok(()),
        _ if state_of(request, rest, signal).await.as_deref() == Some("cancelled") => Ok(()),
        _ => Err("replaced_order_still_open"),
    }
}

pub async fn perform(approval: &str, granted: &Value, rest: &Rest, signal: Signal) -> Effect {
    let (tool, args) = (text_or(&granted["tool"], ""), &granted["args"]);
    if !pricing_allowed(tool, args) { return Effect::Failed("production_pricing_unavailable".to_owned()); }
    let Some(call) = effect_call(approval, tool, args) else { return Effect::Failed("unknown_effect".to_owned()) };
    if call.submits && granted["status"] != "reconcile" && args["replaces_request_id"].is_string() {
        match state_of(&args["replaces_request_id"], rest, signal).await.as_deref() {
            Some("assigned") => return Effect::Failed("replaced_order_taken".to_owned()),
            Some(_) => {}
            None => return Effect::Failed("replaced_order_unread".to_owned()),
        }
    }
    let Ok(response) = rest.post(call.path, call.body.clone(), signal).await else { return Effect::Uncertain("backend_unreachable".to_owned()) };
    if !response.ok() {
        let status = response.status;
        let reason = format!("backend_http_{status}");
        if let Some(evidence) = call.evidence.as_ref().filter(|_| granted["status"] == "reconcile") {
            return observe(evidence, rest, signal).await.map_or(Effect::Uncertain(reason), Effect::Succeeded);
        }
        let body = response.json(signal).await.unwrap_or_default();
        let refused = if call.submits { matches!(status, 400 | 422) } else { matches!(status, 400 | 403 | 409 | 422) || database_refused(&body) };
        return if refused { Effect::Failed(stated_reason(&body).map_or(reason, str::to_owned)) } else { Effect::Uncertain(reason) };
    }
    let invalid = || Effect::Uncertain("invalid_backend_response".to_owned());
    let Ok(body) = response.json(signal).await else { return invalid() };
    if tool == "service_request_redispatch" && body == 0 { return Effect::Failed("no_eligible_worker".to_owned()); }
    let Some(resource) = (call.resource)(&body) else { return invalid() };
    match call.evidence.as_ref().filter(|_| call.readback) {
        Some(evidence) => observe(evidence, rest, signal).await.map_or_else(|| Effect::Uncertain("unverified_result".to_owned()), Effect::Succeeded),
        None => Effect::Succeeded(resource),
    }
}
