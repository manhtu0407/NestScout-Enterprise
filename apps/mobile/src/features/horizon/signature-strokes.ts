import type { SignatureStrokes } from '@/features/shared';

export type Strokes = SignatureStrokes;
type Point = Strokes[number][number];

export const signaturePadUnits = 1000;
const strokeLimit = 64;
const pointLimit = 2000;
const pointSpacing = 4;
const dotLength = 0.1;

const clamp = (value: number) => Math.min(Math.max(Math.round(value), 0), signaturePadUnits);

export function padPoint(x: number, y: number, width: number): Point {
  const scale = width > 0 ? signaturePadUnits / width : 0;
  return [clamp(x * scale), clamp(y * scale)];
}

export function strokePointCount(strokes: Strokes): number {
  return strokes.reduce((total, stroke) => total + stroke.length, 0);
}

export function canStartStroke(strokes: Strokes): boolean {
  return strokes.length < strokeLimit && strokePointCount(strokes) < pointLimit;
}

export function startStroke(strokes: Strokes, point: Point): Strokes {
  return canStartStroke(strokes) ? [...strokes, [point]] : strokes;
}

export function extendStroke(strokes: Strokes, point: Point): Strokes {
  const stroke = strokes[strokes.length - 1];
  const last = stroke?.[stroke.length - 1];
  if (!stroke || !last || strokePointCount(strokes) >= pointLimit) return strokes;
  if (Math.hypot(point[0] - last[0], point[1] - last[1]) < pointSpacing) return strokes;
  return [...strokes.slice(0, -1), [...stroke, point]];
}

export function hasInk(strokes: Strokes): boolean {
  return strokes.some(stroke => stroke.some(point => point[0] !== stroke[0]?.[0] || point[1] !== stroke[0]?.[1]));
}

export function inkPath(stroke: Strokes[number]): string {
  const [first, ...rest] = stroke;
  if (!first) return '';
  const points = rest.length > 0 ? rest : [[first[0] + dotLength, first[1]] as const];
  return [`M${first[0]} ${first[1]}`, ...points.map(point => `L${point[0]} ${point[1]}`)].join(' ');
}
