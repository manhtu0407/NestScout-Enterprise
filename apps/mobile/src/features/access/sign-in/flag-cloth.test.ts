import { horizonLayout } from '@/theme/layout';

import { clothSlices, sliceWidth } from './flag-cloth';

const metrics = horizonLayout.signIn.flag;
const slopeOf = (degrees: number) => Math.tan(degrees * Math.PI / 180);

describe('flag cloth', () => {
  test('the breeze loops without a jump', () => {
    for (const { breeze } of clothSlices) {
      expect(breeze.rise.at(-1)).toBeCloseTo(breeze.rise[0] ?? NaN, 6);
      expect(breeze.tilt.at(-1)).toBeCloseTo(breeze.tilt[0] ?? NaN, 6);
    }
  });

  test('a gust leaves the cloth where it found it, so a key press never makes it jump', () => {
    for (const { gust } of clothSlices) {
      for (const still of [gust.rise[0], gust.rise.at(-1), gust.tilt[0], gust.tilt.at(-1)]) expect(Math.abs(still ?? NaN)).toBeLessThan(0.3);
      expect(Math.min(...gust.rise)).toBeLessThan(0);
    }
  });

  test('neighbouring slices meet, so the cloth shows no steps', () => {
    for (const kind of ['breeze', 'gust'] as const) {
      clothSlices.slice(1).forEach((slice, index) => {
        const before = clothSlices[index]?.[kind];
        slice[kind].rise.forEach((rise, sample) => {
          const rightEdge = (before?.rise[sample] ?? NaN) + slopeOf(before?.tilt[sample] ?? NaN) * sliceWidth / 2;
          const leftEdge = rise - slopeOf(slice[kind].tilt[sample] ?? NaN) * sliceWidth / 2;
          expect(Math.abs(rightEdge - leftEdge)).toBeLessThan(0.35);
        });
      });
    }
  });

  test('the fly end moves more than the pole end', () => {
    const swing = (values: number[] = []) => Math.max(...values) - Math.min(...values);
    expect(swing(clothSlices.at(-1)?.breeze.rise)).toBeGreaterThan(swing(clothSlices[0]?.breeze.rise) * 2);
    expect(swing(clothSlices.at(-1)?.breeze.rise)).toBeLessThan(metrics.height / 2);
  });
});
