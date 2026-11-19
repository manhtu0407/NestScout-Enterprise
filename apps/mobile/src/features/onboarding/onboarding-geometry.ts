import type { TargetRect } from './onboarding-targets';

export type OverlaySize = Readonly<{ width: number; height: number }>;

export type SpotlightBox = Readonly<{ x: number; y: number; width: number; height: number; radius: number }>;

export type CardPlacement =
  | Readonly<{ kind: 'center'; maxHeight: number }>
  | Readonly<{ kind: 'above'; left: number; bottom: number; maxHeight: number }>
  | Readonly<{ kind: 'below'; left: number; top: number; maxHeight: number }>;

export function spotlightBox(rect: TargetRect, size: OverlaySize, padding: number, maxRadius: number): SpotlightBox {
  const x = Math.max(0, rect.x - padding);
  const y = Math.max(0, rect.y - padding);
  const width = Math.min(size.width, rect.x + rect.width + padding) - x;
  const height = Math.min(size.height, rect.y + rect.height + padding) - y;
  return { x, y, width, height, radius: Math.min(maxRadius, Math.min(width, height) / 2) };
}

export function cardWidthFor(size: OverlaySize, maxWidth: number, gutter: number): number {
  return Math.max(0, Math.min(size.width - gutter * 2, maxWidth));
}

export function placeCard(box: SpotlightBox | null, size: OverlaySize, cardWidth: number, gap: number, gutter: number): CardPlacement {
  if (box === null) return { kind: 'center', maxHeight: Math.max(0, size.height - gutter * 2) };
  const centered = box.x + box.width / 2 - cardWidth / 2;
  const left = Math.max(gutter, Math.min(centered, size.width - gutter - cardWidth));
  const above = Math.max(0, box.y - gap - gutter);
  const below = Math.max(0, size.height - (box.y + box.height) - gap - gutter);
  if (above > below) return { kind: 'above', left, bottom: size.height - box.y + gap, maxHeight: above };
  return { kind: 'below', left, top: box.y + box.height + gap, maxHeight: below };
}

export function clampStep(step: number, total: number): number {
  return Math.max(0, Math.min(step, total - 1));
}

export type TargetView =
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'missing' }>
  | Readonly<{ status: 'offscreen' }>
  | Readonly<{ status: 'visible'; box: SpotlightBox }>;

export const noTarget: TargetView = { status: 'none' };

export function classifyTarget(rect: TargetRect | null, area: OverlaySize, padding: number, maxRadius: number, minVisibleRatio: number): TargetView {
  if (rect === null) return { status: 'missing' };
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(area.width, rect.x + rect.width);
  const bottom = Math.min(area.height, rect.y + rect.height);
  const shown = Math.max(0, right - left) * Math.max(0, bottom - top);
  if (shown === 0 || shown / (rect.width * rect.height) < minVisibleRatio) return { status: 'offscreen' };
  return { status: 'visible', box: spotlightBox({ x: left, y: top, width: right - left, height: bottom - top }, area, padding, maxRadius) };
}

export function sameView(a: TargetView, b: TargetView): boolean {
  if (a.status !== b.status) return false;
  if (a.status !== 'visible' || b.status !== 'visible') return true;
  return a.box.x === b.box.x && a.box.y === b.box.y && a.box.width === b.box.width && a.box.height === b.box.height;
}

export type DockSide = 'bottom' | 'top' | 'covered';

export function chooseDock(box: SpotlightBox | null, area: OverlaySize, cardHeight: number, bottomGap: number, topOffset: number | null): DockSide {
  if (box === null || cardHeight <= 0) return 'bottom';
  const bottomEdge = area.height - bottomGap - cardHeight;
  if (box.y + box.height <= bottomEdge) return 'bottom';
  if (topOffset !== null && box.y >= topOffset + cardHeight) return 'top';
  return 'covered';
}
