import { paceTimeline, replyStartsAt, startedUnits } from './kael-reply-pace';

test('words run at twelve a second with longer rests after sentences and clauses', () => {
  const { starts, end } = paceTimeline([{ words: ['Chào', 'bạn,', 'mình', 'đây.', 'Kael'] }]);
  const word = 1000 / 12;
  expect(starts.map(Math.round)).toEqual([0, word, 2 * word + 110, 3 * word + 110, 4 * word + 370].map(Math.round));
  expect(Math.round(end)).toBe(Math.round(5 * word + 370));
});

test('list rows and cards follow the text 420 ms apart and each block knows where its units begin', () => {
  const timeline = paceTimeline([{ words: ['Xong'] }, { parts: 3 }, { words: [] }, { parts: 1 }]);
  expect(timeline.offsets).toEqual([0, 1, 4, 4]);
  expect(timeline.starts.slice(1).map(start => Math.round(start - timeline.starts[1]!))).toEqual([0, 420, 840, 1260]);
});

test('nothing shows before the start, a unit shows exactly on its start and everything shows by the end', () => {
  const timeline = paceTimeline([{ parts: 3 }]);
  expect([-1, 0, 419, 420, 840, timeline.end].map(elapsed => startedUnits(timeline, elapsed))).toEqual([0, 1, 1, 2, 3, 3]);
  expect(startedUnits(paceTimeline([]), 0)).toBe(0);
});

test('the first beat is counted from the question, so a slow answer is never delayed further', () => {
  expect(replyStartsAt(1_200, 1_000)).toBe(2_300);
  expect(replyStartsAt(9_000, 1_000)).toBe(9_000);
  expect(replyStartsAt(9_000, undefined)).toBe(9_000);
});
