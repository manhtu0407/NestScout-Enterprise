export type WebSource = Readonly<{ url: string; title: string; domain: string }>;

const link = String.raw`- \[[^\[\]\n]+\]\(https:\/\/[^\s()]+ "kael-web(?: \d{4}-\d{2}-\d{2})?"\)`;
const trailingBlock = new RegExp(String.raw`\n\n(?:Nguồn web đã tra cứu|Web sources searched):\n(?:${link}(?:\n|$))+\s*$`);
const sourceLine = /^- \[([^[\]\n]+)\]\((https:\/\/[^\s()]+) "kael-web(?: \d{4}-\d{2}-\d{2})?"\)$/;
const markerTitle = /^(- \[[^[\]\n]+\]\(https:\/\/[^\s()]+) "kael-web(?: \d{4}-\d{2}-\d{2})?"\)$/gm;
const maxSources = 5;

const sourceLabel = /(?:^|\s)\**(?:nguồn(?: tham khảo)?|sources?)\s*(?::\**|\**:)/gi;
const labelLine = /^[\s#*]*(?:nguồn(?: tham khảo)?|sources?)[\s*]*:?[\s*]*$/i;
const listMark = /^\s*(?:(?:[-*•]|\d+[.)])\s+)?/;
const priceTable = /\s*\[Xem bảng giá\]\((https:\/\/[^\s()]+)\)$/;
const linkedOrBare = /\[([^[\]\n]+)\]\((https:\/\/[^\s()]+)(?: "[^"\n]*")?\)|(https:\/\/[^\s<>"`|]+)/y;
const separators = /[\s·,;|.]*/y;
const written = /`[^`]*`|!?\[([^[\]\n]*)\]\(([^()\s]*)[^()\n]*\)|<(https:\/\/[^\s<>]+)>|(https:\/\/[^\s<>"`|]+)/g;
const inlineLink = /\[([^[\]\n]+)\]\((?:<https:\/\/[^\s<>]+>|https:\/\/[^\s()]+)(?: "[^"\n]*")?\)/g;
const closing = new Set('.,;:!?*…\'’”]');

function webSource(href: string, title = ''): WebSource | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
  return { url: url.href, title, domain: url.hostname.replace(/^www\./, '') };
}

function withoutClosing(address: string): string {
  let end = address.length;
  let open = address.split('(').length - address.split(')').length;
  while (end > 0) {
    const last = address[end - 1]!;
    if (last === ')' && open < 0) open += 1;
    else if (!closing.has(last)) break;
    end -= 1;
  }
  return address.slice(0, end);
}

function parseLine(line: string): WebSource | null {
  const match = sourceLine.exec(line);
  return match ? webSource(match[2]!, match[1]) : null;
}

function splitWebSources(text: string): Readonly<{ body: string; sources: readonly WebSource[] }> {
  const block = trailingBlock.exec(text);
  if (!block) return { body: text, sources: [] };
  const rows = block[0].trim().split('\n').slice(1);
  const sources = rows.map(parseLine);
  if (rows.length > maxSources || !sources.every((source): source is WebSource => source !== null)) return { body: text, sources: [] };
  return { body: text.slice(0, block.index).trimEnd(), sources };
}

function onlyLinks(text: string, titled: boolean): readonly WebSource[] | null {
  const found: WebSource[] = [];
  let at = 0;
  while (at < text.length) {
    linkedOrBare.lastIndex = at;
    const match = linkedOrBare.exec(text);
    if (!match || (match[1] !== undefined && !titled)) return null;
    const address = match[3] === undefined ? match[2]! : withoutClosing(match[3]);
    const source = webSource(address, match[1]);
    if (!source) return null;
    found.push(source);
    separators.lastIndex = match[3] === undefined ? linkedOrBare.lastIndex : at + address.length;
    separators.exec(text);
    at = separators.lastIndex;
  }
  return found.length > 0 ? found : null;
}

function listedAtEnd(line: string): Readonly<{ rest: string; sources: readonly WebSource[] }> | null {
  const table = priceTable.exec(line);
  const priced = table && webSource(table[1]!);
  if (table && priced) return { rest: line.slice(0, table.index), sources: [priced] };
  for (const label of line.matchAll(sourceLabel)) {
    const sources = onlyLinks(line.slice(label.index + label[0].length).trim(), true);
    if (sources) return { rest: line.slice(0, label.index).trimEnd(), sources };
  }
  return null;
}

function namedLinks(line: string): string {
  return line.replace(written, (whole: string, text?: string, href?: string, enclosed?: string, bare?: string) => {
    if (text !== undefined) {
      const source = /^https?:\/\//i.test(text) && href ? webSource(href) : null;
      return source && !whole.startsWith('!') ? `[${source.domain}](${source.url})` : whole;
    }
    const address = enclosed ?? (bare === undefined ? '' : withoutClosing(bare));
    const source = webSource(address);
    return source ? `[${source.domain}](<${source.url}>)${bare === undefined ? '' : bare.slice(address.length)}` : whole;
  });
}

function liftSources(text: string): Readonly<{ body: string; sources: readonly WebSource[] }> {
  if (!text.includes('https://')) return { body: text, sources: [] };
  const kept: string[] = [];
  const sources: WebSource[] = [];
  let heading: number | null = null;
  let listing = false;
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    if (fenced || line.trim() === '' || /^\s*(?:```|~~~|\[[^\]]+\]:\s)/.test(line)) { kept.push(line); continue; }
    if (labelLine.test(line)) { heading = kept.length; listing = true; kept.push(line); continue; }
    const alone = onlyLinks(line.replace(listMark, '').trim(), listing);
    if (alone) {
      sources.push(...alone);
      if (heading !== null) kept.length = heading;
      heading = null;
      continue;
    }
    heading = null;
    listing = false;
    const listed = listedAtEnd(line);
    if (listed) sources.push(...listed.sources);
    if (!listed || listed.rest.trim() !== '') kept.push(namedLinks(listed ? listed.rest : line));
  }
  return sources.length === 0 && kept.join('\n') === text ? { body: text, sources } : { body: kept.join('\n').trimEnd(), sources };
}

export type ReplySources = Readonly<{ body: string; named: readonly WebSource[]; searched: readonly WebSource[] }>;

export function replySources(text: string): ReplySources {
  const { body, sources: searched } = splitWebSources(text);
  const lifted = liftSources(body);
  const seen = new Set(searched.map(source => source.url));
  const named = lifted.sources.filter(source => !seen.has(source.url) && seen.add(source.url));
  return { body: lifted.body, named, searched };
}

export function withoutAddresses(text: string): string {
  return replySources(text).body.replace(inlineLink, '$1');
}

export function withoutWebSourceMarkers(text: string): string {
  return text.replace(markerTitle, '$1)');
}
