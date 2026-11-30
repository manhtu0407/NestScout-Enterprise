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
    fn tools_follow_the_admitted_scope() {
        for tool in crate::policy::registry() {
            assert!(!Scope::Deny.admits_tool(&tool));
            assert!(!Scope::Hazard.admits_tool(&tool));
            assert!(!Scope::Preference.admits_tool(&tool));
            assert_eq!(Scope::Mixed.admits_tool(&tool), tool.id == "knowledge_search");
            assert_eq!(Scope::Service.admits_tool(&tool), tool.id != "web_search");
        }
    }
}
