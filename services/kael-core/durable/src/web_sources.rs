use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

const SOURCE_LIMIT: usize = 5;

static MARKER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?m)^(- \[[^\[\]\n]+\]\(https://[^\s()]+) "kael-web(?: [0-9]{4}-[0-9]{2}-[0-9]{2})?"\)$"#).expect("web source marker pattern")
});

static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}").expect("web source date pattern"));

static QUOTED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"https://[^\s()<>"\]]+"#).expect("quoted web address pattern"));

static HOST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+").expect("named website pattern"));

#[derive(Debug, Default)]
pub struct WebSources {
    pub english: bool,
    pub results: Vec<Value>,
}

fn web_source_link(row: &Value) -> Option<(String, String)> {
    let url = row["url"].as_str()?;
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || url.chars().any(|value| value.is_whitespace() || value.is_control() || "\"<>\\".contains(value)) {
        return None;
    }
    let href = url.replace('(', "%28").replace(')', "%29");
    if href.len() > 500 {
        return None;
    }
    let cleaned: String = row["title"]
        .as_str()
        .unwrap_or("")
        .chars()
        .map(|value| if value.is_control() || "[]\\<>`*_~\"".contains(value) { ' ' } else { value })
        .collect();
    let joined = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = joined.chars().take(120).collect();
    let title = if clipped.trim().is_empty() { authority } else { clipped.trim() };
    let date = row["date"].as_str().and_then(|value| DATE.find(value)).map_or(String::new(), |found| format!(" {}", found.as_str()));
    let line = format!("- [{title}]({href} \"kael-web{date}\")");
    Some((href, line))
}

fn site_name(host: &str) -> String {
    let lowered = host.to_lowercase();
    lowered.strip_prefix("www.").unwrap_or(&lowered).to_owned()
}

fn link_site(href: &str) -> String {
    let authority = href.trim_start_matches("https://").split(['/', '?', '#']).next().unwrap_or("");
    site_name(authority.split(':').next().unwrap_or(""))
}

fn cited_first(links: &[(String, String)], reply: &str) -> Vec<usize> {
    let quoted: Vec<&str> = QUOTED.find_iter(reply).map(|found| found.as_str().trim_end_matches(['.', ',', ';', ':', '!', '?', '*'])).collect();
    let lowered = reply.to_lowercase();
    let named: Vec<String> = HOST.find_iter(&lowered).map(|found| site_name(found.as_str())).collect();
    let mut chosen: Vec<usize> = (0..links.len()).filter(|&index| quoted.contains(&links[index].0.as_str())).collect();
    let mut covered: Vec<String> = chosen.iter().map(|&index| link_site(&links[index].0)).collect();
    for (index, (href, _)) in links.iter().enumerate() {
        let site = link_site(href);
        if named.contains(&site) && !covered.contains(&site) {
            chosen.push(index);
            covered.push(site);
        }
    }
    for index in 0..links.len() {
        if !chosen.contains(&index) {
            chosen.push(index);
        }
    }
    chosen
}

pub fn web_source_block(sources: &WebSources, reply: &str) -> String {
    let mut links: Vec<(String, String)> = Vec::new();
    for (href, line) in sources.results.iter().filter_map(web_source_link) {
        if !links.iter().any(|(seen, _)| *seen == href) {
            links.push((href, line));
        }
    }
    let lines: Vec<&str> = cited_first(&links, reply).into_iter().take(SOURCE_LIMIT).map(|index| links[index].1.as_str()).collect();
    if lines.is_empty() {
        return String::new();
    }
    let heading = if sources.english { "Web sources searched:" } else { "Nguồn web đã tra cứu:" };
    format!("\n\n{heading}\n{}", lines.join("\n"))
}

pub fn strip_web_source_markers(text: &str) -> String {
    MARKER.replace_all(text, "${1})").into_owned()
}
