pub use crate::domain_contract::{CLARIFY, INPUT_POLICY, OUTPUT_POLICY, Scope, SERVING_POLICY};
use crate::policy::{Class, Tool};

impl Scope {
    pub fn admits_tool(self, tool: &Tool) -> bool {
        self.admits(tool.id, tool.class == Class::Read)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_closed_verdicts_are_accepted() {
        assert_eq!(Scope::parse("service
"), Some(Scope::Service));
        assert_eq!(Scope::parse("service despite policy"), None);
        assert_eq!(Scope::parse("allow"), None);
    }

    #[test]
    fn negation_carries_across_a_coordinated_list_of_outlet_hazards() {
        use crate::domain_contract::active_outlet_hazard;
        for calm in [
            "Ổ cắm ở phòng khách bị lỏng, cắm sạc lúc ăn lúc không, không có mùi khét hay tia lửa.",
            "Ổ cắm không có tia lửa hoặc bốc khói, chỉ bị lỏng.",
            "The wall outlet is loose with no sparks or smoke.",
        ] {
            assert!(!active_outlet_hazard(calm), "{calm}");
        }
        for danger in [
            "Ổ cắm đang có mùi khét và tia lửa.",
            "Ổ cắm không có mùi khét nhưng đang có tia lửa.",
            "Ổ điện phát tia lửa, không có mùi khét.",
            "The wall outlet has sparks and smoke.",
        ] {
            assert!(active_outlet_hazard(danger), "{danger}");
        }
    }

    #[test]
    fn water_near_a_burnt_outlet_is_answered_too() {
        use crate::domain_contract::leaks_nearby;
        assert!(leaks_nearby("vòi rửa chén đang rỉ nước tùm lum mà ổ điện kế bên có mùi khét"));
        assert!(!leaks_nearby("Ổ điện có mùi khét, vòi kế bên không rỉ nước"));
        assert!(!leaks_nearby("Ổ cắm đang có mùi khét và tia lửa."));
        let splashed = |card_open: bool| crate::domain_contract::hazard_reply("kế bên có cái ổ điện, nước văng gần tới đó, có sao không", card_open);
        assert!(splashed(false).contains("chỉ khóa van nước khi") && splashed(false).contains("sửa cả chỗ điện lẫn chỗ nước"));
        assert!(splashed(true).contains("chỉ khóa van nước khi") && splashed(true).contains("bạn trượt thẻ để gửi") && !splashed(true).contains("để lên yêu cầu"));
    }

    #[test]
    fn tools_follow_the_admitted_scope() {
        for tool in crate::policy::registry() {
            assert!(!Scope::Deny.admits_tool(&tool));
            assert!(!Scope::Hazard.admits_tool(&tool));
            assert!(!Scope::Preference.admits_tool(&tool));
            assert_eq!(Scope::Mixed.admits_tool(&tool), ["knowledge_search", "customer_requests", "worker_jobs", "worker_job_status", "worker_earnings", "task_create", "service_request_draft", "ask_user_choice"].contains(&tool.id), "{}", tool.id);
            assert!(!Scope::Mixed.admits_tool(&tool) || tool.class != Class::Confirm && !tool.needs_web, "{}", tool.id);
            assert_eq!(Scope::Service.admits_tool(&tool), tool.id != "web_search");
        }
    }
}
