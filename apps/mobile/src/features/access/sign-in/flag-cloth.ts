import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.signIn.flag;
const slopeStep = 0.001;
const fullTurn = Math.PI * 2;

export type ClothTrack = { inputRange: number[]; rise: number[]; tilt: number[] };
export type ClothSlice = { left: number; breeze: ClothTrack; gust: ClothTrack };

function breezeRise(along: number, phase: number): number {
  const freedom = metrics.poleHold + (1 - metrics.poleHold) * along;
  return metrics.breezeHeight * freedom * Math.sin(fullTurn * (metrics.breezeWaves * along - phase));
}

function gustRise(along: number, progress: number): number {
  const crest = progress * (1 + 2 * metrics.gustReach) - metrics.gustReach;
  return -metrics.gustHeight * along * Math.exp(-(((along - crest) / metrics.gustSpread) ** 2));
}

function track(rise: (along: number, progress: number) => number, along: number): ClothTrack {
  const inputRange = Array.from({ length: metrics.breezeSamples + 1 }, (_, index) => index / metrics.breezeSamples);
  return {
    inputRange,
    rise: inputRange.map(progress => rise(along, progress)),
    tilt: inputRange.map(progress => {
      const slope = (rise(along + slopeStep, progress) - rise(along - slopeStep, progress)) / (2 * slopeStep * metrics.width);
      return Math.atan(slope) * 180 / Math.PI;
    }),
  };
}

export const sliceWidth = metrics.width / metrics.slices;

export const clothSlices: readonly ClothSlice[] = Array.from({ length: metrics.slices }, (_, index) => {
  const along = (index + 0.5) / metrics.slices;
  return { left: index * sliceWidth, breeze: track(breezeRise, along), gust: track(gustRise, along) };
});

export const starPoints = Array.from({ length: 10 }, (_, index) => {
  const reach = index % 2 === 0 ? metrics.starRadius : metrics.starRadius * metrics.starWaist;
  const angle = index * Math.PI / 5 - Math.PI / 2;
  return `${(metrics.width / 2 + reach * Math.cos(angle)).toFixed(3)},${(metrics.height / 2 + reach * Math.sin(angle)).toFixed(3)}`;
}).join(' ');
