use std::sync::OnceLock;

use regex::Regex;

use crate::job_measure::written;
use crate::market_evidence::normalize;

const TOPICS: [(&str, &str); 12] = [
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
    (r"\bphí (?:khảo sát|kiểm tra|đi lại|di chuyển|ghé|xem|coi)\b|\btiền (?:xăng|đi lại|khảo sát|kiểm tra)\b|\b(?:coi|xem|kiểm tra|khảo sát|tới|ghé)\b[^.?!]{0,30}\b(?:mất|tốn|tính|thu) (?:tiền|phí)\b|\b(?:không|ko|hổng|hông) (?:sửa|làm|thay|lắp)\b[^.?!]{0,30}\b(?:mất|tốn|trả|tính|thu) (?:tiền|phí)\b|\bphi (?:khao sat|kiem tra|di lai|di chuyen)\b|\b(?:coi|xem|kiem tra|khong sua|khong lam|ko sua|ko lam)\b[^.?!]{0,30}\b(?:mat|ton|tinh|thu) (?:tien|phi)\b",
        "Phí đi lại và kiểm tra (mục 5, 7 và 8): tiền công, vật tư, phí đi lại hoặc kiểm tra nếu có đều phải báo trước và chỉ tính khi khách đã đồng ý. Thợ không được tự thêm chi phí khi tới nơi. Nếu thợ tới xem rồi không làm, khách không phải trả khoản nào mình chưa đồng ý. Hiện không có tiền cọc, phí hủy hoặc phí vắng mặt."),
    (r"\b(?:đền (?:bù|tiền|cho|không|ko)|ai (?:phải |sẽ )?đền|(?:phải|có|được|chịu|bắt) đền|bồi thường|chịu trách nhiệm)\b|\b(?:lỡ|nếu|lo|sợ|nhỡ|rủi|thợ|làm)\b[^.?!]{0,40}\b(?:bể|vỡ|hư|hỏng|gãy|trầy|xước|nứt|móp) (?:hết )?(?:đồ|tài sản)\b|\b(?:boi thuong|den bu|chiu trach nhiem)\b|\b(?:lo|neu|so|tho|lam)\b[^.?!]{0,40}\b(?:be|vo|hu|hong|gay|tray) (?:het )?(?:do|tai san)\b|\b(?:liab|compensat)",
        "Hư hỏng tài sản và bồi thường (mục 11 và 18): Thợ chịu trách nhiệm về việc mình làm, về chất lượng và an toàn. Khi tài sản bị hư, khách gửi mô tả, hình ảnh và chứng từ liên quan; NestScout ghi nhận, chuyển đến thợ và hỗ trợ truy vết. Ai bồi thường và bao nhiêu được xác định theo chứng cứ, thỏa thuận và pháp luật; NestScout không tự quyết định thay cơ quan có thẩm quyền. Điều khoản không đặt mức trần bồi thường."),
    (r"\b(?:mất (?:đồ|cắp|trộm)|trộm|ăn cắp|lấy cắp|quấy rối|đe dọa|đe doạ|dọa nạt|hành hung)\b|\b(?:mat do|mat cap|an cap|quay roi|de doa)\b",
        "An toàn (mục 8): khi có rủi ro về an toàn, hành vi đe dọa hoặc dấu hiệu vi phạm pháp luật, khách được dừng công việc và liên hệ Trợ giúp hoặc cơ quan có thẩm quyền."),
    (r"\b(?:khiếu nại|tố cáo|tranh chấp|khiếu kiện|khieu nai|to cao|tranh chap)\b|\bcomplain",
        "Khiếu nại (mục 17): khách gửi qua mục Trợ giúp trong ứng dụng. NestScout phản hồi trong 3 ngày làm việc và quyết định trong 7 ngày làm việc kể từ khi nhận; cần thêm thời gian thì báo lý do và thời hạn mới. Quyết định dựa trên báo giá, đề xuất đã duyệt, ảnh, hóa đơn và trao đổi trong ứng dụng. Khách vẫn có quyền khiếu nại tới cơ quan có thẩm quyền, hòa giải, trọng tài hoặc tòa án."),
    (r"\b(?:quyền riêng tư|(?:thông tin|dữ liệu) cá nhân|lộ (?:thông tin|số|địa chỉ)|(?:thấy|xem|biết|chia sẻ|đưa|bán)[^.?!]{0,20}\b(?:số điện thoại|sđt|số của|thông tin của))\b|\b(?:quyen rieng tu|(?:thong tin|du lieu) ca nhan|lo (?:thong tin|so dien thoai|dia chi))\b|\bprivacy\b",
        "Dữ liệu cá nhân (mục 13): NestScout chỉ chia sẻ cho thợ thông tin cần thiết để làm việc. Cách thu thập, xem, sửa và xóa dữ liệu nằm trong Chính sách quyền riêng tư ở mục Cài đặt."),
];

pub(crate) fn all() -> String { TOPICS.map(|(_, terms)| terms).join("\n") }

pub(crate) fn denies_a_policy(text: &str) -> bool {
    static DENIES: OnceLock<Regex> = OnceLock::new();
    let denies = DENIES.get_or_init(|| Regex::new(r"\b(?:khong|chua)(?: \w+){0,2} (?:co|thay|tim thay|tim duoc|nam duoc|biet)(?: \w+){0,2} (?:chinh sach|quy dinh|dieu khoan)\b|\b(?:chinh sach|quy dinh|dieu khoan)(?: \w+){0,6} (?:khong|chua) (?:noi|neu|de cap|quy dinh|ghi)\b").expect("a claim that no rule exists"));
    normalize(text).split(['.', '!', '?', '\n', ';', ',', ':', '—', '–']).any(|clause| denies.is_match(&clause.split_whitespace().collect::<Vec<_>>().join(" ")))
}

pub(crate) fn without_denied_policy(text: &str) -> String {
    let kept: String = text.split_inclusive(['.', '!', '?', '\n']).filter(|sentence| !denies_a_policy(sentence)).collect();
    format!("{}\n\nPhần này bạn xem trong mục Điều khoản của ứng dụng, hoặc hỏi nhân viên NestScout qua Trợ giúp.", kept.trim()).trim().to_owned()
}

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
            ("khoản đã, lỡ thợ làm bể đồ nhà mình thì ai đền?", "Thợ chịu trách nhiệm"), ("tho lam hu do thi co boi thuong ko", "Thợ chịu trách nhiệm"), ("sợ người lạ vô nhà mất đồ quá", "cơ quan có thẩm quyền"),
            ("khiếu nại thì bao lâu có kết quả", "7 ngày làm việc"), ("thợ có thấy số điện thoại của mình không", "thông tin cần thiết"),
            ("mai 3h chiều ghé coi giúp mình nha, mà thợ coi xong không sửa thì có mất tiền không", "chưa đồng ý"), ("tho toi xem khong lam co ton phi ko", "chưa đồng ý"), ("có phí khảo sát không shop", "báo trước"),
        ] {
            assert!(asked_about(latest).is_some_and(|terms| terms.contains(answer)), "{latest}");
        }
        for latest in ["bóng đèn bị bể, thay giúp mình", "kính cửa sổ vỡ rồi", "làm mất chìa khóa, mở khóa giúp", "đèn phòng khách bị hư", "máy giặt rung quá", "vòi nước bị rò, thay cái mới", "hủy cái khóa thôi", "sơn lại phòng ngủ", "mai 9h thợ qua nha"] {
            assert_eq!(asked_about(latest), None, "{latest}");
        }
    }

    #[test]
    fn saying_that_no_rule_exists_is_caught_and_every_term_is_at_hand() {
        for text in ["Về chuyện thợ ghé xem mà không sửa thì có mất tiền không: mình chưa có chính sách nào của NestScout cho trường hợp này nên không trả lời chắc được.",
            "NestScout không có quy định về việc này.", "Mình chưa thấy điều khoản nào nói về chuyện đó.", "Điều khoản hiện chưa nêu phần này."] {
            assert!(denies_a_policy(text), "{text}");
        }
        for text in ["Theo điều khoản mục 8, khách tự hủy miễn phí trước khi thợ đi.", "Không có tiền cọc hay phí hủy, theo điều khoản mục 8.", "Bạn không cần lo, quy định này áp dụng cho mọi thợ.", "Mình chưa có bảng giá cho việc này."] {
            assert!(!denies_a_policy(text), "{text}");
        }
        assert_eq!(all().lines().count(), TOPICS.len());
        let cut = without_denied_policy("Mình đã lưu yêu cầu. Mình chưa có chính sách nào cho trường hợp này.");
        assert!(cut.starts_with("Mình đã lưu yêu cầu.") && !denies_a_policy(&cut) && cut.contains("mục Điều khoản"), "{cut}");
    }
}
