use std::sync::OnceLock;

use regex::Regex;

use crate::job_measure::written;

const TOPICS: [(&str, &str); 7] = [
    (r"\bbảo hành\b|\bbao hanh\b|\b(?:hư|hỏng|bong|rỉ|rò|nghẹt|kẹt|chảy|tróc|thấm|lỗi) lại\b|\bwarrant|\bguarantee",
        "Bảo hành (mục 11): lỗi tay nghề được bảo hành kể từ lúc nghiệm thu, 90 ngày với sơn và chống thấm, 48 giờ với vệ sinh nhà và vệ sinh sofa, 30 ngày với điện, nước, máy lạnh, sửa nhỏ và dịch vụ khác. Trong thời hạn đó khách gửi yêu cầu bảo hành ngay tại đơn, thợ đã làm sửa lại lỗi tay nghề miễn phí. Vật tư, thiết bị theo bảo hành của hãng hoặc nơi bán. Không áp dụng cho hư hỏng do dùng sai hoặc do bên khác can thiệp."),
    (r"\b(?:tiền|đặt|phí) cọc\b|\bcọc (?:trước|tiền)\b|\b(?:phí|mất tiền|tốn tiền)[^.?!]{0,30}\bhủy\b|\bhủy\b[^.?!]{0,30}\b(?:phí|mất|tốn|tiền|được không|được ko)\b|\b(?:tien|dat) coc\b|\bphi huy\b|\bdeposit\b|\bcancel",
        "Hủy và đặt cọc (mục 8): khách tự hủy miễn phí trước khi thợ bấm \"Đang đến\"; từ lúc đó việc hủy cần thợ đồng ý. Hiện không có tiền cọc, phí hủy hoặc phí vắng mặt."),
    (r"\b(?:trả tiền|thanh toán|chuyển khoản|tiền mặt|quẹt thẻ|trả (?:trước|sau))\b|\b(?:tra tien|thanh toan|chuyen khoan|tien mat)\b|\bpay(?:ment)?\b",
        "Thanh toán (mục 10): khách trả tiền trực tiếp cho thợ, hai bên xác nhận số tiền trong ứng dụng. Thanh toán cho NestScout bằng mã QR chưa mở."),
    (r"\bphát sinh\b|\bvật tư\b|\b(?:tăng|đổi|đội|thêm|kê) (?:giá|tiền)\b|\b(?:phat sinh|vat tu|tang gia|them tien)\b|\bextra (?:cost|charge)",
        "Phát sinh và vật tư (mục 7): thợ phải gửi đề xuất trong ứng dụng, tách tiền công và vật tư từng món, trước khi làm phần phát sinh. Chỉ có hiệu lực khi khách bấm duyệt; im lặng không phải là đồng ý."),
    (r"\b(?:nghiệm thu|làm lại|làm ẩu|không ưng|không vừa ý|không hài lòng|làm không đạt)\b|\b(?:nghiem thu|lam lai|lam au|khong ung)\b|\bredo\b",
        "Nghiệm thu và làm lại (mục 9): sau khi thợ nộp kết quả, khách có 48 giờ để nghiệm thu, yêu cầu làm lại hoặc khiếu nại. Mỗi công việc có 1 lượt làm lại miễn phí cho phần chưa đạt. Quá 48 giờ không phản hồi thì tự động nghiệm thu, nhưng không mất quyền bảo hành hay khiếu nại."),
    (r"\bthợ (?:mà )?(?:không (?:tới|đến|qua)|ko (?:tới|đến|qua)|bùng|trễ|tới trễ|đến trễ)\b|\btho (?:khong|ko) (?:toi|den|qua)\b|\bno.?show\b",
        "Thợ không tới (mục 8): khách báo trong ứng dụng để tìm thợ khác, không phải trả tiền."),
    (r"\b(?:hóa đơn|hoá đơn|biên nhận|biên lai|xuất vat)\b|\b(?:hoa don|bien nhan)\b|\b(?:invoice|receipt)\b",
        "Chứng từ (mục 10): sau mỗi đơn ứng dụng tạo phiếu thanh toán ghi tiền công, vật tư, khoản giảm và số phải trả. Phiếu này là biên nhận, không phải hóa đơn thuế."),
];

pub(crate) fn asked_about(latest: &str) -> Option<String> {
    static ASKED: OnceLock<Vec<(Regex, &str)>> = OnceLock::new();
    let topics = ASKED.get_or_init(|| TOPICS.iter().map(|(words, terms)| (Regex::new(words).expect("a question about the terms"), *terms)).collect());
    let latest = written(latest);
    let found: Vec<&str> = topics.iter().filter(|(words, _)| words.is_match(&latest)).map(|(_, terms)| *terms).collect();
    (!found.is_empty()).then(|| found.join("\n"))
}

pub(crate) fn guidance(latest: &str) -> Option<String> {
    asked_about(latest).map(|terms| format!("\n\nTerms of service shown in the NestScout app, about what the customer just mentioned:\n{terms}\nIf the customer asks about it, answer plainly from these lines for their kind of work and name the section. Never say NestScout has no such policy, never add anything these lines do not state, and never mention this note."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_about_the_terms_brings_the_terms_that_answer_it() {
        for (latest, answer) in [
            ("vẫn nhà đó luôn. mà sơn xong mấy bữa bong lại thì có bảo hành ko? cuối tuần làm đc không", "90 ngày với sơn"),
            ("sua xong hu nua thi co bao hanh khong", "30 ngày với điện"), ("có phải đặt cọc trước không", "không có tiền cọc"), ("lỡ hủy thì có mất phí ko", "hủy miễn phí trước khi thợ bấm"),
            ("trả tiền mặt hay chuyển khoản vậy", "trả tiền trực tiếp cho thợ"), ("thợ tới rồi đòi thêm tiền thì sao", "khách bấm duyệt"), ("làm ẩu thì sao", "1 lượt làm lại miễn phí"),
            ("lỡ thợ không tới thì sao", "tìm thợ khác"), ("có xuất hóa đơn không", "không phải hóa đơn thuế"),
        ] {
            assert!(asked_about(latest).is_some_and(|terms| terms.contains(answer)), "{latest}");
        }
        for latest in ["máy giặt rung quá", "vòi nước bị rò, thay cái mới", "hủy cái khóa thôi", "sơn lại phòng ngủ", "mai 9h thợ qua nha"] {
            assert_eq!(asked_about(latest), None, "{latest}");
        }
    }
}
