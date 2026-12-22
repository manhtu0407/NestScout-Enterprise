import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.kaelReplyPace;

export type PaceBlock = Readonly<{ words: readonly string[] }> | Readonly<{ parts: number }>;

export type PaceTimeline = Readonly<{ starts: readonly number[]; offsets: readonly number[]; end: number }>;

function wordTime(word: string): number {
  const pause = /[.!?]$/.test(word) ? metrics.sentencePause : /[,:;]$/.test(word) ? metrics.clausePause : 0;
  return 1000 / metrics.wordsPerSecond + pause;
}

export function paceTimeline(blocks: readonly PaceBlock[]): PaceTimeline {
  const starts: number[] = [];
  const offsets: number[] = [];
  let end = 0;
  for (const block of blocks) {
    offsets.push(starts.length);
    const times = 'words' in block ? block.words.map(wordTime) : Array.from({ length: block.parts }, () => metrics.partGap);
    for (const time of times) {
      starts.push(end);
      end += time;
    }
  }
  return { starts, offsets, end };
}

export function startedUnits(timeline: PaceTimeline, elapsed: number): number {
  let low = 0;
  let high = timeline.starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timeline.starts[middle]! <= elapsed) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function replyStartsAt(arrivedAt: number, askedAt: number | undefined): number {
  return askedAt === undefined ? arrivedAt : Math.max(arrivedAt, askedAt + metrics.thinkingBeat);
}

const shownInFull = new Set<string>();

export const kaelReplySession = {
  isShown: (id: string) => shownInFull.has(id),
  markShown: (id: string) => { shownInFull.add(id); },
  reset: () => shownInFull.clear(),
};
