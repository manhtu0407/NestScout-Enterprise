export type WebSource = Readonly<{ url: string; title: string; domain: string; date: string | null }>;

const link = String.raw`- \[[^\[\]\n]+\]\(https:\/\/[^\s()]+ "kael-web(?: \d{4}-\d{2}-\d{2})?"\)`;
const trailingBlock = new RegExp(String.raw`\n\n(?:Nguồn web đã tra cứu|Web sources searched):\n(?:${link}(?:\n|$))+\s*$`);
const sourceLine = /^- \[([^[\]\n]+)\]\((https:\/\/[^\s()]+) "kael-web(?: (\d{4}-\d{2}-\d{2}))?"\)$/;
const markerTitle = /^(- \[[^[\]\n]+\]\(https:\/\/[^\s()]+) "kael-web(?: \d{4}-\d{2}-\d{2})?"\)$/gm;
const maxSources = 5;

function parseLine(line: string): WebSource | null {
  const match = sourceLine.exec(line);
  if (!match) return null;
  const [, title, href, date] = match;
  let url: URL;
  try {
    url = new URL(href!);
  } catch {
    return null;
  }
  if (!url.hostname || url.username || url.password) return null;
  return { url: url.href, title: title!, domain: url.hostname.replace(/^www\./, ''), date: date ?? null };
}

export function splitWebSources(text: string): Readonly<{ body: string; sources: readonly WebSource[] }> {
  const block = trailingBlock.exec(text);
  if (!block) return { body: text, sources: [] };
  const rows = block[0].trim().split('\n').slice(1);
  const sources = rows.map(parseLine);
  if (rows.length > maxSources || !sources.every((source): source is WebSource => source !== null)) return { body: text, sources: [] };
  return { body: text.slice(0, block.index).trimEnd(), sources };
}

export function withoutWebSourceMarkers(text: string): string {
  return text.replace(markerTitle, '$1)');
}
