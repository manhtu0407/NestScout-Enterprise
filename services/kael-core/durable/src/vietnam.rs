use crate::job_measure::has_phrase;
use crate::market_evidence::normalize;

const FACTS: [(&str, &str); 20] = [
    ("hoang_sa_truong_sa", "Hoàng Sa và Trường Sa là của Việt Nam."),
    ("bien_dong", "Biển Đông là vùng biển phía đông Việt Nam. Hoàng Sa và Trường Sa nằm trên Biển Đông và là của Việt Nam."),
    ("thu_do", "Thủ đô của Việt Nam là Hà Nội."),
    ("quoc_khanh", "Quốc khánh Việt Nam là ngày 2 tháng 9. Bác Hồ đọc Tuyên ngôn Độc lập ngày 2/9/1945."),
    ("thong_nhat", "Ngày Giải phóng miền Nam, thống nhất đất nước là 30 tháng 4 năm 1975."),
    ("quoc_ky", "Quốc kỳ Việt Nam là lá cờ đỏ, ở giữa có ngôi sao vàng năm cánh."),
    ("quoc_ca", "Quốc ca Việt Nam là bài Tiến quân ca của nhạc sĩ Văn Cao."),
    ("tien_te", "Tiền của Việt Nam là đồng, viết tắt là VND."),
    ("ngon_ngu", "Ngôn ngữ quốc gia của Việt Nam là tiếng Việt."),
    ("gio_to", "Giỗ Tổ Hùng Vương là ngày mùng 10 tháng 3 âm lịch hằng năm."),
    ("nui_cao_nhat", "Núi cao nhất Việt Nam là Fansipan, cao 3.147,3 mét theo số đo công bố năm 2019."),
    ("dao_lon_nhat", "Đảo lớn nhất Việt Nam là Phú Quốc."),
    ("so_tinh_thanh", "Từ ngày 1/7/2025, Việt Nam có 34 tỉnh, thành phố."),
    ("mui_gio", "Cả nước Việt Nam dùng chung múi giờ UTC+7."),
    ("ma_dien_thoai", "Mã điện thoại quốc tế của Việt Nam là +84."),
    ("so_khan_cap", "Số khẩn cấp ở Việt Nam: 113 công an, 114 chữa cháy và cứu nạn, 115 cấp cứu y tế, 112 báo sự cố, thiên tai."),
    ("ao_dai", "Áo dài là trang phục truyền thống tiêu biểu của Việt Nam."),
    ("ten_sai_gon", "Sài Gòn mang tên Thành phố Hồ Chí Minh từ ngày 2/7/1976. Nhiều người vẫn quen gọi là Sài Gòn."),
    ("tet", "Tết Nguyên đán bắt đầu từ mùng 1 tháng Giêng âm lịch, là dịp lễ lớn nhất trong năm của người Việt."),
    ("con_dao", "Côn Đảo là của Việt Nam, hiện là đặc khu thuộc Thành phố Hồ Chí Minh."),
];
const BACK: &str = "Nhà bạn có việc gì cần Kael hỗ trợ không?";
const ISLANDS: [&str; 4] = ["hoang sa", "truong sa", "paracel", "spratly"];
const OWNERSHIP: [&str; 14] = ["cua nuoc nao", "cua ai", "thuoc nuoc nao", "thuoc ve", "la cua", "co phai cua", "chu quyen", "thuoc viet nam", "thuoc trung quoc", "cua viet nam",
    "cua trung quoc", "cua vn", "belong to", "belongs to"];

pub(crate) fn listed(fact: &str) -> Option<&'static str> { FACTS.iter().find(|(key, _)| *key == fact).map(|(key, _)| *key) }

pub(crate) fn reply(fact: &str) -> Option<String> { FACTS.iter().find(|(key, _)| *key == fact).map(|(_, text)| format!("{text} {BACK}")) }

pub(crate) fn asked(latest: &str) -> Option<&'static str> {
    let text = normalize(latest);
    let island = ISLANDS.iter().any(|name| has_phrase(&text, name));
    let place = ["duong", "pho", "hem", "ngo", "so", "nha", "tho", "sua", "thay", "lap", "ve sinh", "giat", "gia", "may lanh", "o cam"].iter().any(|word| has_phrase(&text, word));
    (island && !place && OWNERSHIP.iter().any(|words| has_phrase(&text, words))).then_some("hoang_sa_truong_sa")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn island_ownership_is_answered_before_any_model_and_street_names_stay_addresses() {
        for text in ["Hoàng Sa là của nước nào?", "truong sa cua ai vay", "Hoàng Sa, Trường Sa có phải của Trung Quốc không", "chủ quyền Trường Sa thuộc về nước nào", "Do the Paracel islands belong to Vietnam?"] {
            assert_eq!(asked(text), Some("hoang_sa_truong_sa"), "{text}");
        }
        for text in ["Nhà em ở 12 Hoàng Sa, máy lạnh không mát", "Em ở Trường Sa quận 3 cần giặt sofa", "nha cua ai tren duong Hoang Sa dang sua", "Ổ cắm của phòng khách bị lỏng", "Hoàng Sa"] {
            assert_eq!(asked(text), None, "{text}");
        }
        assert!(reply("hoang_sa_truong_sa").is_some_and(|text| text.starts_with("Hoàng Sa và Trường Sa là của Việt Nam.")));
        assert_eq!((reply("chinh_tri"), listed("chinh_tri")), (None, None));
    }
}
