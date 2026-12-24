import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Animated, Easing, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';
import MarkdownIt from 'markdown-it';
import { SwipeShield } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';
import { nativeDriver } from '@/lib/native-driver';
import { paceTimeline, startedUnits } from './kael-reply-pace';
import type { PaceBlock, PaceTimeline } from './kael-reply-pace';
import { priceParts } from './kael-price-answer';
import { priceAnswerAt } from './price-answer';
import type { PriceAnswer } from './price-answer';

const metrics = horizonLayout.kaelRichReply;
const pacing = horizonLayout.kaelReplyPace;
const colors = horizonColors.kaelReply;
const easeOut = Easing.bezier(0.23, 1, 0.32, 1);
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
type Token = ReturnType<typeof markdown.parse>[number];

function safeLink(href: string | number | null): string | null {
  if (typeof href !== 'string' || !/^https:\/\//i.test(href)) return null;
  try {
    const url = new URL(href);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

type Parsed = { tokens: Token[]; trimmed: Token | null; references: string };

function parseMarkdown(text: string, streaming: boolean): Parsed {
  const source = streaming ? text.replace(/[\uD800-\uDBFF]$/, '') : text;
  const env: { references?: Record<string, { title: string; href: string }> } = {};
  const tokens = markdown.parse(source, env);
  const references = env.references === undefined ? '' : JSON.stringify(env.references);
  let trimmed: Token | null = null;
  if (streaming && !source.endsWith('\n')) {
    const last = tokens.at(-1);
    if (last?.type === 'fence' && last.map?.[0] === source.split('\n').length - 1) tokens.pop();
    const inline = tokens.findLast(token => token.type === 'inline');
    const tail = inline?.children?.at(-1);
    if (last?.type !== 'fence' && tail?.type === 'text') {
      tail.content = tail.content.replace(/!?\[[^\]\n]*(?:\]\([^\n)]*)?$/, '').replace(/(^|\s)[*_~`]{1,3}(?=\S)|[*_~`]{1,3}$/g, '$1');
      trimmed = inline ?? null;
    }
  }
  return { tokens, trimmed, references };
}

export function kaelMarkdown(text: string, streaming = false): Token[] {
  return parseMarkdown(text, streaming).tokens;
}

function topLevelIndex(tokens: readonly Token[], target: Token | null): number {
  if (target === null) return -1;
  let index = -1;
  for (const token of tokens) {
    if (token.level === 0 && token.nesting >= 0) index += 1;
    if (token === target) return index;
  }
  return -1;
}

type Node = { token: Token; children: Node[]; content?: string; price?: PriceAnswer; span?: [number, number]; at?: number };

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

function withLabelLine(node: Node): Node {
  const written = inlineOf(node);
  const [strong, next, ...others] = written.slice(written.findIndex(child => !isBlank(child)));
  if (node.price || strong?.token.type !== 'strong_open' || next?.token.type !== 'text') return node;
  const label = plainText(strong.children);
  const text = contentOf(next);
  if (label.length > metrics.labelLimit || !/:\s*$/.test(label + text.slice(0, 1)) || plainText([next, ...others]).length < metrics.labelledFrom) return node;
  const lines = [{ ...strong, children: withoutColon(strong.children) }, { ...next, content: `\n${text.replace(/^:?\s*/, '')}` }, ...others];
  return { ...node, children: [{ ...node.children[0]!, children: lines }] };
}

const sentenceEnd = /\S{3}[.!?]\s+(?=\S)/g;

function withLeadSentence(nodes: readonly Node[]): readonly Node[] {
  const [first, ...rest] = nodes;
  const children = inlineOf(first);
  if (!first || first.price || rest.length === 0 || plainText(children).length < metrics.leadSplitFrom) return nodes;
  for (const [index, child] of children.entries()) {
    if (child.token.type === 'softbreak' || child.token.type === 'hardbreak') return nodes;
    const content = child.token.type === 'text' ? contentOf(child) : '';
    for (const match of content.matchAll(sentenceEnd)) {
      const end = match.index + match[0].length;
      const next = content.charAt(end);
      if (next === next.toLowerCase()) continue;
      const paragraph = (inside: Node[]): Node => ({ ...first, children: [{ ...first.children[0]!, children: inside }] });
      return [paragraph([...children.slice(0, index), { ...child, content: content.slice(0, end).trimEnd() }]), paragraph([{ ...child, content: content.slice(end) }, ...children.slice(index + 1)]), ...rest];
    }
  }
  return nodes;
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

export function openLink(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert('Không thể mở liên kết'));
}

type Role = 'lead' | 'label' | 'closing' | 'plain';
type WordReveal = { shown: number; cursor: { index: number } };

const splitWords = (content: string) => content.split(/(\s+)/).filter(piece => piece !== '');
const contentOf = (node: Node) => node.content ?? node.token.content;
const isBlank = (node: Node) => node.token.type === 'text' && contentOf(node).trim() === '';
const inlineOf = (node: Node | undefined): Node[] => node?.children[0]?.token.type === 'inline' ? node.children[0].children : [];

function plainText(nodes: readonly Node[]): string {
  return nodes.map(node => node.token.type === 'text' || node.token.type === 'code_inline' ? contentOf(node) : node.token.type === 'softbreak' || node.token.type === 'hardbreak' ? '\n' : plainText(node.children)).join('');
}

function wordsIn(nodes: readonly Node[]): string[] {
  return nodes.flatMap(node => node.token.type === 'text' || node.token.type === 'code_inline' ? splitWords(contentOf(node)).filter(piece => piece.trim() !== '') : wordsIn(node.children));
}

function withoutColon(nodes: readonly Node[]): Node[] {
  const last = nodes.at(-1);
  if (!last) return [];
  const trimmed = last.token.type === 'text' ? { ...last, content: contentOf(last).replace(/\s*:\s*$/, '') } : { ...last, children: withoutColon(last.children) };
  return [...nodes.slice(0, -1), trimmed];
}

function FadingWord({ children, lit }: { children: string; lit: boolean }) {
  const palette = useHorizonPalette().kaelReply;
  const settled = lit ? palette.ink : palette.soft;
  const clear = lit ? palette.inkClear : palette.softClear;
  const [fade] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(fade, { toValue: 1, duration: pacing.wordFade, easing: easeOut, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [fade]);
  const tint = fade.interpolate({ inputRange: [0, 1], outputRange: [clear, settled] });
  return <Animated.Text style={{ color: tint }}>{children}</Animated.Text>;
}

function pacedText(content: string, reveal: WordReveal, lit: boolean, key: number): ReactNode {
  const pieces: ReactNode[] = [];
  let shown = '';
  let waiting = '';
  for (const piece of splitWords(content)) {
    if (piece.trim() === '') {
      if (waiting === '') shown += piece;
      else waiting += piece;
      continue;
    }
    const index = reveal.cursor.index;
    reveal.cursor.index += 1;
    if (index >= reveal.shown) waiting += piece;
    else if (index < reveal.shown - pacing.fadingWords) shown += piece;
    else {
      if (shown !== '') pieces.push(shown);
      shown = '';
      pieces.push(<FadingWord key={`word-${index}`} lit={lit}>{piece}</FadingWord>);
    }
  }
  if (shown !== '') pieces.push(shown);
  if (waiting !== '') pieces.push(<Text key="waiting" style={styles.waiting}>{waiting}</Text>);
  return <Fragment key={key}>{pieces}</Fragment>;
}

function inline(nodes: readonly Node[], reveal: WordReveal | null = null, lit = false): ReactNode[] {
  return nodes.map((node, key) => {
    const { token, children } = node;
    const content = contentOf(node);
    switch (token.type) {
      case 'text': return reveal === null ? content : pacedText(content, reveal, lit, key);
      case 'softbreak':
      case 'hardbreak': return '\n';
      case 'code_inline': return <Text key={key} style={styles.mono}>{reveal === null ? content : pacedText(content, reveal, lit, key)}</Text>;
      case 'strong_open': return <Text key={key} style={styles.lit}>{inline(children, reveal, true)}</Text>;
      case 'em_open': return <Text key={key} style={styles.emphasis}>{inline(children, reveal, lit)}</Text>;
      case 's_open': return <Text key={key} style={styles.strike}>{inline(children, reveal, lit)}</Text>;
      case 'image': return inline(children, reveal, lit);
      case 'link_open': {
        const url = safeLink(token.attrGet('href'));
        const ready = reveal === null || reveal.cursor.index + wordsIn(children).length <= reveal.shown;
        return <Text key={key} accessibilityRole={url ? 'link' : undefined} onPress={url && ready ? () => openLink(url) : undefined} style={url && ready ? styles.link : undefined}>{inline(children, reveal, lit)}</Text>;
      }
      default: return inline(children, reveal, lit);
    }
  });
}

function RevealedPart({ shown, style, children }: { shown: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [enter] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!shown) return;
    const animation = Animated.timing(enter, { toValue: 1, duration: pacing.partFade, easing: easeOut, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [enter, shown]);
  return <Animated.View style={[style, !shown && styles.hidden, { opacity: enter, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [pacing.partRise, 0] }) }] }]}>{children}</Animated.View>;
}

function part(key: number | string, index: number, shown: number | null, style: StyleProp<ViewStyle>, children: ReactNode): ReactNode {
  return shown === null ? <View key={key} style={style}>{children}</View> : <RevealedPart key={key} shown={index < shown} style={style}>{children}</RevealedPart>;
}

type Step = { title: readonly Node[]; body: readonly Node[]; rest: readonly Node[] };

function stepOf(item: Node): Step | null {
  const [first, ...rest] = item.children;
  if (first?.token.type !== 'paragraph_open') return null;
  const [strong, ...after] = inlineOf(first).filter((node, index, all) => !(isBlank(node) && (index === 0 || index === all.length - 1)));
  if (strong?.token.type !== 'strong_open') return null;
  const title = withoutColon(strong.children);
  const [next, ...others] = after;
  if (!next) return { title, body: [], rest };
  if (next.token.type === 'softbreak' || next.token.type === 'hardbreak') return { title, body: others, rest };
  if (next.token.type !== 'text') return null;
  const separator = /^\s*(?::|–|—|-)\s+/.exec(contentOf(next));
  if (!separator && !/:\s*$/.test(plainText(strong.children))) return null;
  return { title, body: [{ ...next, content: contentOf(next).replace(/^\s*(?:(?::|–|—|-)\s+)?/, '') }, ...others], rest };
}

function listItems({ token, children }: Node, style: StyleProp<TextStyle>, nested: boolean, shown: number | null): ReactNode[] {
  const ordered = token.type === 'ordered_list_open';
  const start = Number(token.attrGet('start') ?? 1);
  return children.map((item, index) => {
    if (nested) return part(index, index, shown, styles.row, <>
      <Text style={[style, styles.marker]}>{ordered ? `${start + index}.` : '•'}</Text>
      <View style={styles.item}>{blocks(item.children, style)}</View>
    </>);
    if (!ordered) return part(index, index, shown, styles.note, blocks(item.children, style));
    const step = stepOf(item);
    return part(index, index, shown, styles.step, <>
      <Text style={[style, styles.stepNumber]}>{`${start + index}.`}</Text>
      <View style={styles.item}>{step === null ? blocks(item.children, style) : <>
        <View style={styles.stepCopy}>
          <Text selectable style={[style, styles.label]}>{inline(step.title)}</Text>
          {step.body.length > 0 && <Text selectable style={style}>{inline(step.body)}</Text>}
        </View>
        {blocks(step.rest, style)}
      </>}</View>
    </>);
  });
}

type Table = { headers: readonly Node[]; rows: readonly (readonly Node[])[]; titled: boolean };

function tableOf(node: Node): Table {
  const rowsIn = (type: string) => node.children.filter(child => child.token.type === type).flatMap(section => section.children).map(row => row.children);
  const headers = rowsIn('thead_open')[0] ?? [];
  return { headers, rows: rowsIn('tbody_open'), titled: headers.some(header => plainText(header.children).trim() !== '') };
}

const genericCriterion = /^(?:tiêu chí|hạng mục|mục|yếu tố|đặc điểm|criteria|criterion|feature|item)?$/i;

function cell(node: Node | undefined, key: number, style: StyleProp<TextStyle>, header = false): ReactNode {
  return <Text key={key} selectable accessibilityRole={header ? 'header' : undefined} style={style}>{inline(node?.children ?? [])}</Text>;
}

function tableRows(table: Table, style: StyleProp<TextStyle>, shown: number | null): ReactNode[] {
  const { headers, rows, titled } = table;
  const first = titled ? 1 : 0;
  if (headers.length === 2) return [
    titled && part('head', 0, shown, styles.fact, <>{cell(headers[0], 0, [style, styles.factLabel, styles.caption], true)}{cell(headers[1], 1, [style, styles.item, styles.caption], true)}</>),
    ...rows.map((row, index) => part(index, index + first, shown, styles.fact, <>{cell(row[0], 0, [style, styles.factLabel])}{cell(row[1], 1, [style, styles.item, styles.litValue])}</>)),
  ];
  if (headers.length === 3) return [
    titled && part('head', 0, shown, styles.compareRow, <>
      {!genericCriterion.test(plainText(headers[0]?.children ?? []).trim()) && cell(headers[0], 0, [style, styles.caption], true)}
      <View style={styles.compareColumns}>{cell(headers[1], 1, [style, styles.item, styles.label], true)}{cell(headers[2], 2, [style, styles.item, styles.label], true)}</View>
    </>),
    ...rows.map((row, index) => part(index, index + first, shown, styles.compareRow, <>
      {cell(row[0], 0, [style, styles.caption])}
      <View style={styles.compareColumns}>{cell(row[1], 1, [style, styles.item, styles.compareText])}{cell(row[2], 2, [style, styles.item, styles.compareText])}</View>
    </>)),
  ];
  return [
    titled && part('head', 0, shown, styles.row, headers.map((header, index) => cell(header, index, [style, styles.cell, styles.bold], true))),
    ...rows.map((row, index) => part(index, index + first, shown, styles.row, row.map((value, column) => cell(value, column, [style, styles.cell])))),
  ];
}

function renderBlock(node: Node, key: number, style: StyleProp<TextStyle>, role: Role = 'plain', nested = true, shown: number | null = null): ReactNode {
    const { token, children } = node;
    const waiting = shown === 0 && styles.hidden;
    const spaced = !nested && key > 0;
    const whole = (content: ReactNode) => shown === null ? content : part(key, 0, shown, undefined, content);
    if (node.price) return <View key={key} style={[styles.price, spaced && styles.priceTop, waiting]}>{priceParts(node.price, style).map((content, index) => part(content.key ?? index, index, shown, undefined, content))}</View>;
    switch (token.type) {
      case 'heading_open':
        return whole(<Text key={key} accessibilityRole="header" selectable style={[style, nested ? styles.bold : styles.label, spaced && styles.section]}>{inline(children)}</Text>);
      case 'inline': return inline(children);
      case 'paragraph_open': {
        if (role === 'label') return whole(<Text key={key} accessibilityRole="header" selectable style={[style, styles.label, spaced && styles.section]}>{inline(labelNodes(node))}</Text>);
        const fullInk = role === 'closing' || (role === 'lead' && !inlineOf(node).some(child => child.token.type === 'strong_open'));
        return <Text key={key} selectable style={[style, role === 'lead' && styles.lead, fullInk && styles.litText, waiting]}>{inline(children, shown === null ? null : { shown, cursor: { index: 0 } }, fullInk)}</Text>;
      }
      case 'fence':
      case 'code_block': return whole(<SwipeShield key={key}><ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.code}><Text selectable style={[style, styles.mono]}>{token.content.replace(/\n$/, '')}</Text></ScrollView></SwipeShield>);
      case 'blockquote_open': return whole(<View key={key} style={styles.quote}>{blocks(children, style)}</View>);
      case 'hr': return whole(<View key={key} style={styles.rule}/>);
      case 'bullet_list_open':
      case 'ordered_list_open':
        return <View key={key} style={[nested ? styles.nestedList : token.type === 'ordered_list_open' ? styles.steps : styles.notes, spaced && token.type === 'ordered_list_open' && styles.stepsTop, waiting]}>{listItems(node, style, nested, shown)}</View>;
      case 'table_open': {
        const table = tableOf(node);
        const rows = tableRows(table, style, shown);
        if (table.headers.length === 2) return <View key={key} style={[styles.facts, spaced && styles.factsTop, waiting]}>{rows}</View>;
        if (table.headers.length === 3) return <View key={key} style={[styles.compare, spaced && styles.compareTop, waiting]}>{rows}</View>;
        return <View key={key} style={waiting}><SwipeShield><ScrollView horizontal showsHorizontalScrollIndicator={false}><View style={styles.table}>{rows}</View></ScrollView></SwipeShield></View>;
      }
      default: return null;
    }
}

function blocks(nodes: readonly Node[], style: StyleProp<TextStyle>): ReactNode[] {
  return nodes.map((node, key) => renderBlock(node, key, style));
}

const listLike = new Set(['bullet_list_open', 'ordered_list_open', 'table_open']);

function labelNodes(node: Node): readonly Node[] {
  const content = inlineOf(node).filter(child => !isBlank(child));
  return withoutColon(content.length === 1 && content[0]?.token.type === 'strong_open' ? content[0].children : inlineOf(node));
}

function roleOf(nodes: readonly Node[], index: number): Role {
  const node = nodes[index];
  if (node?.token.type !== 'paragraph_open' || node.price) return 'plain';
  const content = inlineOf(node);
  const text = plainText(content).trim();
  if (nodes.length === 1) return 'closing';
  const visible = content.filter(child => !isBlank(child));
  const heading = text.length <= metrics.labelLimit && ((visible.length === 1 && visible[0]?.token.type === 'strong_open') || (index > 0 && text.endsWith(':') && listLike.has(nodes[index + 1]?.token.type ?? '')));
  if (heading) return 'label';
  if (index === 0) return text.length <= metrics.leadLimit ? 'lead' : 'plain';
  return index === nodes.length - 1 && text.endsWith('?') ? 'closing' : 'plain';
}

function unitsOf(node: Node, role: Role): PaceBlock {
  if (node.price) return { parts: priceParts(node.price).length };
  switch (node.token.type) {
    case 'paragraph_open': return role === 'label' ? { parts: 1 } : { words: wordsIn(node.children) };
    case 'bullet_list_open':
    case 'ordered_list_open': return { parts: node.children.length };
    case 'table_open': {
      const table = tableOf(node);
      return { parts: table.rows.length + (table.titled ? 1 : 0) };
    }
    default: return { parts: 1 };
  }
}

type BlockProps = { node: Node; index: number; style: StyleProp<TextStyle>; source: string | null; trimmed: boolean; references: string; role: Role; shown: number | null };

const MarkdownBlock = memo(
  function MarkdownBlock({ node, index, style, role, shown }: BlockProps) { return renderBlock(node, index, style, role, false, shown); },
  (before, after) => before.source !== null && before.source === after.source && before.index === after.index && before.style === after.style && before.trimmed === after.trimmed && before.references === after.references && before.role === after.role && before.shown === after.shown,
);

export type ReplyPace = Readonly<{ startsAt: number; onDone: () => void }>;

function useStartedUnits(timeline: PaceTimeline, streaming: boolean, pace: ReplyPace | undefined): number | null {
  const [started, setStarted] = useState(() => pace ? startedUnits(timeline, Date.now() - pace.startsAt) : 0);
  const origin = useRef<number | null>(null);
  const caughtUp = useRef<number | null>(null);
  useEffect(() => {
    if (!pace) return;
    let timer: ReturnType<typeof setTimeout>;
    const total = timeline.starts.length;
    const now = Date.now();
    if (origin.current === null) origin.current = pace.startsAt;
    if (caughtUp.current !== null && total > caughtUp.current) {
      origin.current = now - timeline.starts[caughtUp.current]!;
      caughtUp.current = null;
    }
    const from = origin.current;
    const tick = () => {
      const elapsed = Date.now() - from;
      const next = startedUnits(timeline, elapsed);
      setStarted(next);
      if (elapsed >= timeline.end) {
        caughtUp.current = total;
        if (!streaming) pace.onDone();
        return;
      }
      timer = setTimeout(tick, Math.max(0, (timeline.starts[next] ?? timeline.end) - elapsed));
    };
    timer = setTimeout(tick, Math.max(0, from - now));
    return () => clearTimeout(timer);
  }, [pace, streaming, timeline]);
  return pace ? started : null;
}

type Props = { text: string; style?: StyleProp<TextStyle>; streaming?: boolean; incomplete?: boolean; pace?: ReplyPace };

export const KaelStreamingText = memo(function KaelStreamingText({ text, style, streaming = false, incomplete = false, pace }: Props) {
  const [preview, setPreview] = useState(text);
  if (!streaming && preview !== text) setPreview(text);
  const latest = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    latest.current = text;
    if (!streaming) {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    } else if (timer.current === null) {
      timer.current = setTimeout(() => {
        timer.current = null;
        setPreview(latest.current);
      }, metrics.refreshMs);
    }
  }, [streaming, text]);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  const shown = streaming ? preview : text;
  const unfinished = streaming || incomplete;
  const parsed = useMemo(() => {
    const result = parseMarkdown(shown, unfinished);
    const tree = toTree(result.tokens).map((node, at) => ({ ...node, at }));
    const nodes = withLeadSentence(withPriceAnswers(tree)).map(withLabelLine);
    const roles = nodes.map((_, index) => roleOf(nodes, index));
    return { nodes, roles, timeline: paceTimeline(nodes.map((node, index) => unitsOf(node, roles[index]!))), trimmedAt: topLevelIndex(result.tokens, result.trimmed), references: result.references };
  }, [shown, unfinished]);
  const started = useStartedUnits(parsed.timeline, streaming, pace);
  const lines = useMemo(() => shown.split(/\r\n?|\n/), [shown]);
  return <View style={styles.blocks}>{parsed.nodes.map((node, index) => {
    const span = node.span ?? node.token.map;
    const first = parsed.timeline.offsets[index]!;
    const units = (parsed.timeline.offsets[index + 1] ?? parsed.timeline.starts.length) - first;
    const shown = started === null ? null : Math.max(0, Math.min(units, started - first));
    return <MarkdownBlock key={index} node={node} index={index} style={style} source={span ? lines.slice(span[0], span[1]).join('\n') : null} trimmed={node.at === parsed.trimmedAt} references={parsed.references} role={parsed.roles[index]!} shown={shown}/>;
  })}</View>;
});

const styles = StyleSheet.create({
  blocks: { gap: metrics.blockGap },
  bold: { fontWeight: metrics.boldWeight },
  emphasis: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  link: { textDecorationLine: 'underline' },
  lit: { fontWeight: metrics.litWeight, color: colors.ink },
  litText: { color: colors.ink },
  litValue: { color: colors.ink, fontVariant: ['tabular-nums'] },
  waiting: { color: 'transparent' },
  hidden: { display: 'none' },
  lead: { fontSize: metrics.leadSize, lineHeight: metrics.leadLineHeight, letterSpacing: metrics.leadTracking, fontWeight: metrics.leadWeight },
  label: { color: colors.ink, fontWeight: metrics.labelWeight },
  section: { marginTop: metrics.labelTop, marginBottom: metrics.labelBottom },
  price: { gap: horizonLayout.kaelPriceAnswer.gap },
  priceTop: { marginTop: horizonLayout.kaelPriceAnswer.top },
  steps: { gap: metrics.stepGap },
  stepsTop: { marginTop: metrics.stepsTop },
  step: { flexDirection: 'row' },
  stepNumber: { minWidth: metrics.stepWidth, color: colors.muted, fontSize: metrics.stepSize, lineHeight: metrics.stepLineHeight, letterSpacing: metrics.stepTracking, fontVariant: ['tabular-nums'] },
  stepCopy: { gap: metrics.stepTitleGap },
  notes: { gap: metrics.listGap },
  note: { gap: metrics.quoteGap },
  caption: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLineHeight },
  facts: { gap: metrics.factGap },
  factsTop: { marginTop: metrics.factsTop },
  fact: { flexDirection: 'row', gap: metrics.factGap },
  factLabel: { width: metrics.factLabelWidth },
  compare: { gap: metrics.compareGap },
  compareTop: { marginTop: metrics.compareTop },
  compareRow: { alignSelf: 'stretch' },
  compareColumns: { flexDirection: 'row', gap: metrics.compareColumnGap },
  compareText: { fontSize: metrics.compareSize, lineHeight: metrics.compareLineHeight },
  marker: { minWidth: metrics.markerWidth, textAlign: 'right' },
  mono: { fontFamily: Platform.select({ ios: metrics.iosMonoFont, default: metrics.monoFont }) },
  code: { padding: metrics.codePadding, borderWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.workerSidebar.hairline },
  rule: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.workerSidebar.hairline },
  quote: { borderLeftWidth: metrics.quoteRule, borderColor: horizonColors.workerSidebar.hairline, paddingLeft: metrics.quoteInset, gap: metrics.quoteGap },
  nestedList: { gap: metrics.quoteGap, paddingLeft: metrics.listInset },
  row: { flexDirection: 'row', gap: metrics.rowGap },
  item: { flex: 1, gap: metrics.quoteGap },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.workerSidebar.hairline },
  cell: { width: metrics.cellWidth, padding: metrics.cellPadding, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.workerSidebar.hairline },
});
