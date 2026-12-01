const OPEN: &str = "<kael-next>";
const CLOSE: &str = "</kael-next>";
const HIDDEN_PREFIX_BYTES: usize = 5;
const MIN_CHARS: usize = 2;
const MAX_CHARS: usize = 100;

pub const INSTRUCTION: &str = "Next-message hint: when this conversation and your reply make one short follow-up from the user clearly likely, end your final reply with one extra line written exactly as <kael-next>the follow-up</kael-next>. Write it the way the user would type it, in the reply language, in at most 80 characters, without personal data, links or markup. It never agrees to, confirms or approves anything and never answers a question you asked. The app takes this line out of the reply and only shows it as faint hint text in the message box, so do not mention it. This line is the one exception to the rule against tags and formatting. Leave it out when you are unsure, when you ask the user something, or when the app is showing a question or confirmation control.";

fn opening_tail(text: &str) -> usize {
    (1..OPEN.len()).rev().find(|&length| text.ends_with(&OPEN[..length])).unwrap_or(0)
}

#[derive(Default)]
pub struct HintFilter {
    pending: String,
    inside: bool,
}

impl HintFilter {
    pub fn push(&mut self, delta: &str) -> String {
        self.pending.push_str(delta);
        let mut visible = String::new();
        loop {
            if self.inside {
                let Some(end) = self.pending.find(CLOSE) else { break };
                self.pending.drain(..end + CLOSE.len());
                self.inside = false;
            } else if let Some(start) = self.pending.find(OPEN) {
                visible.push_str(&self.pending[..start]);
                self.pending.drain(..start + OPEN.len());
                self.inside = true;
            } else {
                let ready = self.pending.len() - opening_tail(&self.pending);
                visible.push_str(&self.pending[..ready]);
                self.pending.drain(..ready);
                break;
            }
        }
        visible
    }

    pub fn finish(&mut self) -> String {
        let rest = std::mem::take(&mut self.pending);
        if std::mem::take(&mut self.inside) || rest.len() >= HIDDEN_PREFIX_BYTES { String::new() } else { rest }
    }
}

fn usable_hint(raw: &str) -> Option<String> {
    let hint = raw.trim();
    let length = hint.chars().count();
    let plain = !hint.chars().any(|value| value.is_control() || "<>".contains(value)) && !hint.to_lowercase().contains("http");
    (plain && (MIN_CHARS..=MAX_CHARS).contains(&length)).then(|| hint.to_owned())
}

fn closing_hint(text: &str) -> Option<String> {
    let start = text.rfind(OPEN)? + OPEN.len();
    let (inner, after) = text[start..].split_once(CLOSE)?;
    after.trim().is_empty().then(|| usable_hint(inner)).flatten()
}

pub fn split_suggestion(text: &str) -> (String, Option<String>) {
    let mut filter = HintFilter::default();
    let mut visible = filter.push(text);
    visible.push_str(&filter.finish());
    if visible == text {
        return (visible, None);
    }
    visible.truncate(visible.trim_end().len());
    (visible, closing_hint(text))
}
