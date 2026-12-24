import type MarkdownIt from 'markdown-it';
import { horizonLayout } from '@/theme/layout';
import { priceAnswerAt } from './price-answer';
import type { PriceAnswer } from './price-answer';

const metrics = horizonLayout.kaelRichReply;

export type Token = ReturnType<InstanceType<typeof MarkdownIt>['parse']>[number];
export type Node = { token: Token; children: Node[]; content?: string; price?: PriceAnswer; span?: [number, number]; at?: number; piece?: string };

export const contentOf = (node: Node) => node.content ?? node.token.content;
export const isBreak = (node: Node) => node.token.type === 'softbreak' || node.token.type === 'hardbreak';
export const isBlank = (node: Node) => node.token.type === 'text' && contentOf(node).trim() === '';
export const inlineOf = (node: Node | undefined): Node[] => node?.children[0]?.token.type === 'inline' ? node.children[0].children : [];

function toTree(tokens: readonly Token[]): Node[] {
  const root: Node[] = [];
  const stack = [root];
  for (const token of tokens) {
    if (token.nesting < 0) { if (stack.length > 1) stack.pop(); continue; }
    const node = { token, children: token.children ? toTree(token.children) : [] };
    stack.at(-1)?.push(node);
    if (token.nesting > 0) stack.push(node.children);
  }
  return root;
}

export function plainText(nodes: readonly Node[]): string {
  return nodes.map(node => node.token.type === 'text' || node.token.type === 'code_inline' ? contentOf(node) : isBreak(node) ? '\n' : plainText(node.children)).join('');
}

export function withoutColon(nodes: readonly Node[]): Node[] {
  const last = nodes.at(-1);
  if (!last) return [];
  const trimmed = last.token.type === 'text' ? { ...last, content: contentOf(last).replace(/\s*:\s*$/, '') } : { ...last, children: withoutColon(last.children) };
  return [...nodes.slice(0, -1), trimmed];
}

function withoutTail(nodes: readonly Node[]): Node[] {
  const last = nodes.at(-1);
  if (!last) return [];
  if (isBreak(last) || isBlank(last)) return withoutTail(nodes.slice(0, -1));
  return last.token.type === 'text' ? [...nodes.slice(0, -1), { ...last, content: contentOf(last).trimEnd() }] : [...nodes];
}

function withCapital(nodes: readonly Node[]): Node[] {
  const [first, ...rest] = nodes;
  if (first?.token.type !== 'text') return [...nodes];
  const content = contentOf(first).trimStart();
  const capital = openingWord.test(content) ? content.charAt(0).toUpperCase() + content.slice(1) : content;
  return [{ ...first, content: capital }, ...rest];
}

const retyped = (token: Token, type: string): Token => Object.assign(Object.create(Object.getPrototypeOf(token) as object) as Token, token, { type });
const openingWord = /^\p{Ll}[\p{Ll}\p{M}]*(?:[,;:.!?]?\s|$)/u;
const sentenceEnd = /[.!?]\s+(?=\p{Lu})/gu;
const shortened = /(?:^|\s)[^\p{L}\d\s]*(?:\d{1,2}|tp|q|p|đ|ths|ts|ks|bs|gs|v\.v|st|mr|mrs|ms|dr|vs|no)$/iu;

function sentencesOf(nodes: readonly Node[]): Node[][] {
  const whole = plainText(nodes);
  const cuts = [...whole.matchAll(sentenceEnd)].filter(match => !shortened.test(whole.slice(Math.max(0, match.index - metrics.shortenedWithin), match.index))).map(match => match.index + match[0].length);
  const sentences: Node[][] = [[]];
  let start = 0;
  for (const node of nodes) {
    const end = start + plainText([node]).length;
    let from = start;
    for (const cut of cuts) {
      if (cut < start || cut >= end || (cut > start && node.token.type !== 'text')) continue;
      if (cut > from) sentences.at(-1)!.push({ ...node, content: contentOf(node).slice(from - start, cut - start) });
      sentences.push([]);
      from = cut;
    }
    sentences.at(-1)!.push(from === start ? node : { ...node, content: contentOf(node).slice(from - start) });
    start = end;
  }
  return sentences;
}

function groupsOf(nodes: readonly Node[]): Node[][] {
  if (plainText(nodes).length < metrics.paragraphFrom) return [withoutTail(nodes)];
  const groups: Node[][] = [];
  let size = 0;
  for (const sentence of sentencesOf(nodes)) {
    const length = plainText(sentence).length;
    size = groups.length > 0 && size + length <= metrics.paragraphLimit ? size + length : 0;
    if (size > 0) { groups.at(-1)!.push(...sentence); continue; }
    groups.push([...sentence]);
    size = length;
  }
  return groups.map(withoutTail);
}

function listedParts(nodes: readonly Node[]): string[] | null {
  const [only, ...others] = nodes;
  if (only?.token.type !== 'text' || others.length > 0 || sentencesOf(nodes).length > 1) return null;
  const parts = contentOf(only).trim().replace(/\.$/, '').split(/;\s+/);
  return parts.length < metrics.listedFrom || parts.some(part => part.split('(').length !== part.split(')').length) ? null : parts;
}

type Labelled = Readonly<{ label: Node; text: readonly Node[] }>;

function boldLabel(strong: Node, after: readonly Node[]): Labelled | null {
  const [next, ...others] = after;
  const label = plainText(strong.children);
  if (!next || label.length > metrics.labelLimit || after.some((node, index) => isBreak(node) && after[index + 1]?.token.type === 'strong_open')) return null;
  if (isBreak(next)) return { label: strong, text: others };
  if (next.token.type !== 'text' || !/:\s*$/.test(label + contentOf(next).slice(0, 1))) return null;
  const text = [{ ...next, content: contentOf(next).replace(/^:?\s*/, '') }, ...others];
  return plainText(text).length < metrics.labelledFrom ? null : { label: strong, text };
}

function plainLabel(first: Node, others: readonly Node[]): Labelled | null {
  const content = contentOf(first);
  const colon = content.search(/:\s/);
  const label = content.slice(0, colon);
  if (colon < 1 || colon > metrics.plainLabelLimit || /[.!?,;](?:\s|$)|["“”()]/.test(label)) return null;
  const text = [{ ...first, content: content.slice(colon + 1).trimStart() }, ...others];
  return plainText(text).length < metrics.labelledFrom ? null : { label: { token: retyped(first.token, 'strong_open'), children: [{ ...first, content: label }] }, text };
}

function labelled(nodes: readonly Node[], opening: boolean): Labelled | null {
  const [first, ...others] = nodes.slice(nodes.findIndex(node => !isBlank(node)));
  if (first?.token.type === 'strong_open') return boldLabel(first, others);
  return first?.token.type === 'text' && !opening ? plainLabel(first, others) : null;
}

function readable(node: Node, opening: boolean): Node[] {
  const written = inlineOf(node).filter(child => child.token.type !== 'text' || contentOf(child) !== '');
  if (node.price || node.token.type !== 'paragraph_open' || written.length === 0) return [node];
  const paragraph = (inside: readonly Node[]): Node => ({ ...node, piece: plainText(inside), children: [{ ...node.children[0]!, children: [...inside] }] });
  const found = labelled(written, opening);
  if (found) {
    const parts = listedParts(found.text);
    const text = withCapital(found.text);
    return [paragraph([found.label]), ...(parts === null ? groupsOf(text).map(paragraph) : [{
      ...node, piece: plainText(text), token: retyped(node.token, 'bullet_list_open'),
      children: parts.map(part => ({ token: retyped(node.token, 'list_item_open'), children: [paragraph(withCapital([{ ...found.text[0]!, content: part }]))] })),
    }])];
  }
  if (opening && plainText(written).length >= metrics.leadSplitFrom) {
    const rest = sentencesOf(written);
    const first = withoutTail(rest.splice(0, plainText(rest[0]!).length < metrics.leadFrom ? 2 : 1).flat());
    if (rest.length > 0 && !first.some(isBreak)) return [paragraph(first), ...groupsOf(rest.flat()).map(paragraph)];
  }
  const groups = groupsOf(written);
  return groups.length === 1 ? [node] : groups.map(paragraph);
}

function withPriceAnswers(nodes: readonly Node[]): Node[] {
  const paragraphs = nodes.map(node => node.token.type === 'paragraph_open' ? node.children[0]?.token.content ?? '' : '');
  const folded: Node[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const found = priceAnswerAt(paragraphs, index);
    if (!found) { folded.push(node); continue; }
    index += found.length - 1;
    folded.push({ ...node, price: found.answer, span: [node.token.map?.[0] ?? 0, nodes[index]!.token.map?.[1] ?? 0] });
  }
  return folded;
}

export function readableTree(tokens: readonly Token[]): Node[] {
  return withPriceAnswers(toTree(tokens).map((node, at) => ({ ...node, at }))).flatMap((node, index) => readable(node, index === 0));
}
