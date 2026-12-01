import { canStartStroke, extendStroke, hasInk, inkPath, padPoint, startStroke, strokePointCount, type Strokes } from './signature-strokes';

const zigzag = (strokes: number, points: number): Strokes => Array.from({ length: strokes }, () => Array.from({ length: points }, (_, index) => [index % 1001, (index * 7) % 1001] as const));

test('touches are scaled onto a 1000 unit wide pad and kept inside it', () => {
  expect(padPoint(0, 0, 320)).toEqual([0, 0]);
  expect(padPoint(160, 80, 320)).toEqual([500, 250]);
  expect(padPoint(320, 400, 320)).toEqual([1000, 1000]);
  expect(padPoint(-12, -3, 320)).toEqual([0, 0]);
  expect(padPoint(100.4, 33.3, 333).every(Number.isInteger)).toBe(true);
});

test('a pad that has not been measured records nothing usable', () => {
  expect(padPoint(10, 10, 0)).toEqual([0, 0]);
});

test('a stroke keeps only points that actually move', () => {
  let strokes = startStroke([], [100, 100]);
  strokes = extendStroke(strokes, [101, 101]);
  strokes = extendStroke(strokes, [100, 100]);
  expect(strokes).toEqual([[[100, 100]]]);
  strokes = extendStroke(strokes, [140, 100]);
  expect(strokes).toEqual([[[100, 100], [140, 100]]]);
});

test('drawing never changes the strokes already handed out', () => {
  const first = startStroke([], [1, 1]);
  const second = extendStroke(first, [90, 90]);
  expect(first).toEqual([[[1, 1]]]);
  expect(second).not.toBe(first);
});

test('ink needs a line, not just dots', () => {
  expect(hasInk([])).toBe(false);
  expect(hasInk([[[10, 10]]])).toBe(false);
  expect(hasInk([[[10, 10]], [[80, 80]]])).toBe(false);
  expect(hasInk([[[10, 10]], [[80, 80], [90, 90]]])).toBe(true);
});

test('the pad stops at the number of strokes the server accepts', () => {
  const full = zigzag(64, 2);
  expect(canStartStroke(full)).toBe(false);
  expect(startStroke(full, [500, 500])).toBe(full);
  expect(canStartStroke(zigzag(63, 2))).toBe(true);
});

test('the pad stops at the number of points the server accepts', () => {
  const nearly = zigzag(1, 1999);
  const reached = extendStroke(nearly, [999, 999]);
  expect(strokePointCount(reached)).toBe(2000);
  expect(extendStroke(reached, [1, 500])).toBe(reached);
  expect(canStartStroke(reached)).toBe(false);
});

test('the largest drawing the pad can make stays under the size the server accepts', () => {
  const largest: Strokes = Array.from({ length: 64 }, (_, stroke) => Array.from({ length: stroke === 63 ? 2000 - 63 * 31 : 31 }, () => [1000, 1000] as const));
  expect(strokePointCount(largest)).toBe(2000);
  const asStored = JSON.stringify(largest).replace(/,/g, ', ');
  expect(new TextEncoder().encode(asStored).length).toBeLessThan(32768);
});

test('a stroke draws as one path and a lone point still shows as a dot', () => {
  expect(inkPath([[10, 20], [30, 40], [50, 20]])).toBe('M10 20 L30 40 L50 20');
  expect(inkPath([[10, 20]])).toBe('M10 20 L10.1 20');
});
