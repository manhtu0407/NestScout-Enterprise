import type { TargetRect } from './onboarding-targets';

export type OverlaySize = Readonly<{ width: number; height: number }>;

export type SpotlightBox = Readonly<{ x: number; y: number; width: number; height: number; radius: number }>;

export function spotlightBox(rect: TargetRect, size: OverlaySize, padding: number, maxRadius: number, edge = 0): SpotlightBox {
  const x = Math.max(edge, rect.x - padding);
  const y = Math.max(0, rect.y - padding);
  const width = Math.min(size.width - edge, rect.x + rect.width + padding) - x;
  const height = Math.min(size.height, rect.y + rect.height + padding) - y;
  return { x, y, width, height, radius: Math.min(maxRadius, Math.min(width, height) / 2) };
}

export function cardWidthFor(size: OverlaySize, maxWidth: number, gutter: number): number {
  return Math.max(0, Math.min(size.width - gutter * 2, maxWidth));
}

export type TipPlacement = Readonly<{ side: 'above' | 'below' | 'over'; left: number; offset: number; beak: number | null; room: number }>;

type TipSpace = Readonly<{ width: number; gap: number; seatGap: number; gutter: number; minRoom: number; beakInset: number; top: number; bottom: number }>;

export function placeTip(box: SpotlightBox | null, seat: TargetRect | null, size: OverlaySize, space: TipSpace): TipPlacement {
  const spoken = seat !== null && (box === null || box.y + box.height > seat.y);
  const anchor = spoken ? { x: seat.x, y: Math.min(seat.y, box?.y ?? seat.y), width: seat.width, height: seat.height, gap: space.seatGap } : box === null ? null : { ...box, gap: space.gap };
  const lowest = space.bottom + space.gutter;
  const centered = (size.width - space.width) / 2;
  if (anchor === null) return { side: 'over', left: centered, offset: lowest, beak: null, room: size.height - space.top - lowest };
  const middle = anchor.x + anchor.width / 2;
  const left = Math.max(space.gutter, Math.min(middle - space.width / 2, size.width - space.gutter - space.width));
  const beak = Math.max(space.beakInset, Math.min(middle - left, space.width - space.beakInset));
  const above = anchor.y - anchor.gap - space.top - space.gutter;
  const under = anchor.y + anchor.height + anchor.gap;
  const below = size.height - under - lowest;
  if (above >= space.minRoom && (spoken || above >= below)) return { side: 'above', left, offset: size.height - anchor.y + anchor.gap, beak, room: above };
  if (below >= space.minRoom) return { side: 'below', left, offset: under, beak, room: below };
  if (above >= space.minRoom) return { side: 'above', left, offset: size.height - anchor.y + anchor.gap, beak, room: above };
  return { side: 'over', left: centered, offset: lowest, beak: null, room: size.height - space.top - lowest };
}

export type Point = Readonly<{ x: number; y: number }>;

function nearestEdge(box: SpotlightBox, from: Point): Point {
  return { x: Math.max(box.x, Math.min(from.x, box.x + box.width)), y: Math.max(box.y, Math.min(from.y, box.y + box.height)) };
}

type TrailShape = Readonly<{ gap: number; bend: number; clear: number; max: number }>;

function clearOf(point: Point, rect: TargetRect, clear: number): boolean {
  return point.x < rect.x - clear || point.x > rect.x + rect.width + clear || point.y < rect.y - clear || point.y > rect.y + rect.height + clear;
}

export function trailDots(seat: TargetRect, box: SpotlightBox, shape: TrailShape): readonly Point[] {
  const from = { x: seat.x + seat.width / 2, y: seat.y + seat.height / 2 };
  const to = nearestEdge({ ...box, x: box.x + box.radius, y: box.y + box.radius, width: Math.max(0, box.width - box.radius * 2), height: Math.max(0, box.height - box.radius * 2) }, from);
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const count = Math.min(shape.max, Math.floor(distance / shape.gap));
  if (count < 3) return [];
  const sideways = to.x >= from.x ? 1 : -1;
  const control = { x: (from.x + to.x) / 2 + ((to.y - from.y) * shape.bend * sideways), y: (from.y + to.y) / 2 - (Math.abs(to.x - from.x) * shape.bend) };
  return Array.from({ length: count }, (_, index) => {
    const at = (index + 0.5) / count;
    const rest = 1 - at;
    return { x: rest * rest * from.x + 2 * rest * at * control.x + at * at * to.x, y: rest * rest * from.y + 2 * rest * at * control.y + at * at * to.y };
  }).filter(point => clearOf(point, seat, 0) && clearOf(point, box, shape.clear));
}

export function openDots(dots: readonly Point[], box: SpotlightBox, tip: TipPlacement, size: OverlaySize, cover: Readonly<{ width: number; reach: number; least: number }>): readonly Point[] {
  if (tip.side === 'over') return dots;
  const top = tip.side === 'below' ? box.y + box.height : size.height - tip.offset - cover.reach;
  const bottom = tip.side === 'below' ? tip.offset + cover.reach : box.y;
  const open = dots.filter(dot => dot.x < tip.left || dot.x > tip.left + cover.width || dot.y < top || dot.y > bottom);
  return open.length < cover.least ? [] : open;
}

export function unionRect(rects: readonly TargetRect[]): TargetRect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map(rect => rect.x));
  const y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x, height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
}

export function revealDelta(rect: TargetRect, size: OverlaySize, top: number, bottom: number, share: number): number {
  const fits = rect.y >= top && rect.y + Math.min(rect.height, size.height * share) <= size.height - bottom;
  return fits ? 0 : Math.round(rect.y + Math.min(rect.height, size.height * share) / 2 - size.height * share);
}
