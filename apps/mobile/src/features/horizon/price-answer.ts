export type PriceOffer = Readonly<{ amount: string; basis: string; next: string; scale: Readonly<{ low: string; high: string; share: number }> | null }>;

export type PriceAnswer = Readonly<{
  heading: string;
  price: string;
  per: string;
  facts: readonly Readonly<{ label: string; value: string }>[];
  cautions: readonly string[];
  note: string;
  offer: PriceOffer | null;
}>;

const estimate = /^\*\*(Ước tính tiền công tại [^*:]+):\*\* (.+?) VND cho (\d+ .+?)\. (.+)$/;
const suggestion = /^\*\*Mức Kael đề xuất:\*\* ([\d.]+) VND cho (.+?)\. (Mức này nằm trong giá công bố của (?:cả \d+ nguồn độc lập|\d+ trên \d+ nguồn)) (\([^()]*\)) (cho cùng phạm vi và số lượng\. (.*?)Đây là đề xuất tham khảo, chưa ràng buộc\.) (.+)$/;
const published = /^\*\*(Giá công bố từ một nguồn):\*\* (\S+) \((\d{4})-(\d{2})-(\d{2})\) niêm yết (\d+)(?:–(\d+))? VND\/(.+?) cho hạng mục (.+?)\. (.+)$/;
const reference = 'Đây là mức tham khảo.';
const excluded = 'Không gồm ';
const spreadWarnings = ['Giá các nơi công bố chênh nhau rõ', 'Các nguồn đưa ra '];

const sentencesOf = (text: string) => text.split('. ').map((sentence, index, all) => index < all.length - 1 ? `${sentence}.` : sentence);
const amountOf = (text: string) => Number(text.replaceAll('.', ''));
const grouped = (digits: string) => digits.replace(/\B(?=(?:\d{3})+$)/g, '.');

function factsOf(scope: string, sentences: readonly string[]): Pick<PriceAnswer, 'facts' | 'cautions'> {
  const facts = [{ label: 'Phạm vi', value: scope }];
  const cautions: string[] = [];
  for (const sentence of sentences) {
    if (!sentence.startsWith(excluded)) { cautions.push(sentence); continue; }
    const items = sentence.slice(excluded.length).replace(/\.$/, '');
    facts.push({ label: excluded.trim(), value: items.charAt(0).toUpperCase() + items.slice(1) });
  }
  return { facts, cautions };
}

function offerOf(paragraph: string | undefined, price: string, units: string, scope: string): PriceOffer | null {
  const match = suggestion.exec(paragraph ?? '');
  if (!match || (match[2] !== units && match[2] !== `${units}, chỉ tính việc: ${scope}`)) return null;
  const [low = '', high = '', ...more] = price.split('–');
  const share = (amountOf(match[1]!) - amountOf(low)) / (amountOf(high) - amountOf(low));
  return {
    amount: match[1]!, basis: [match[3], ...(match[6] ? [match[4]] : []), match[5]].join(' '), next: match[7]!,
    scale: more.length === 0 && share >= 0 && share <= 1 ? { low, high, share } : null,
  };
}

function estimateAt(paragraphs: readonly string[], index: number): PriceAnswer | null {
  const match = estimate.exec(paragraphs[index] ?? '');
  const terms = paragraphs[index + 1] ?? '';
  if (!match || !terms.endsWith(reference)) return null;
  const [first, ...rest] = sentencesOf(match[4]!);
  const scope = first!.replace(/\.$/, '');
  const { facts, cautions } = factsOf(scope, rest);
  const split = sentencesOf(terms).filter(sentence => spreadWarnings.some(warning => sentence.startsWith(warning)));
  return {
    heading: match[1]!, price: match[2]!.replaceAll(' VND và ', ' và '), per: `VND cho ${match[3]}`, facts, cautions: [...split, ...cautions],
    note: sentencesOf(terms).filter(sentence => !split.includes(sentence)).join(' '), offer: offerOf(paragraphs[index + 2], match[2]!, match[3]!, scope),
  };
}

function publishedAt(paragraph: string | undefined): PriceAnswer | null {
  const match = published.exec(paragraph ?? '');
  if (!match) return null;
  const [, heading, host, year, month, day, low, high, unit, scope, rest] = match;
  const sentences = sentencesOf(rest!);
  const { facts, cautions } = factsOf(scope!, sentences.slice(0, -1));
  return {
    heading: heading!, price: [low!, ...(high === undefined ? [] : [high])].map(grouped).join('–'), per: `VND/${unit}`,
    facts: [...facts, { label: 'Niêm yết', value: `${host}, ${day}/${month}/${year}` }], cautions, note: sentences.at(-1)!, offer: null,
  };
}

export function priceAnswerAt(paragraphs: readonly string[], index: number): Readonly<{ answer: PriceAnswer; length: number }> | null {
  const single = publishedAt(paragraphs[index]);
  if (single) return { answer: single, length: 1 };
  const answer = estimateAt(paragraphs, index);
  return answer && { answer, length: answer.offer ? 3 : 2 };
}
