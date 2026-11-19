import { cardWidthFor, chooseDock, clampStep, classifyTarget, noTarget, placeCard, sameView, spotlightBox } from './onboarding-geometry';

describe('guide target classification', () => {
  const area = { width: 400, height: 800 };
  const classify = (rect: Parameters<typeof classifyTarget>[0]) => classifyTarget(rect, area, 4, 24, 0.5);

  test('a control that is not registered is missing', () => {
    expect(classify(null)).toEqual({ status: 'missing' });
  });

  test('a control fully on screen is highlighted with the padding', () => {
    expect(classify({ x: 20, y: 100, width: 300, height: 80 })).toEqual({ status: 'visible', box: { x: 16, y: 96, width: 308, height: 88, radius: 24 } });
  });

  test('a control mostly on screen is highlighted only where it is visible', () => {
    expect(classify({ x: 20, y: 740, width: 300, height: 100 })).toMatchObject({ status: 'visible', box: { y: 736, height: 64 } });
  });

  test('a control that is mostly or wholly outside the screen is off screen', () => {
    expect(classify({ x: 20, y: 770, width: 300, height: 100 })).toEqual({ status: 'offscreen' });
    expect(classify({ x: 20, y: 2000, width: 300, height: 80 })).toEqual({ status: 'offscreen' });
    expect(classify({ x: -500, y: 100, width: 300, height: 80 })).toEqual({ status: 'offscreen' });
  });

  test('two views are the same only when status and box agree', () => {
    const view = classify({ x: 20, y: 100, width: 300, height: 80 });
    expect(sameView(view, classify({ x: 20, y: 100, width: 300, height: 80 }))).toBe(true);
    expect(sameView(view, classify({ x: 20, y: 101, width: 300, height: 80 }))).toBe(false);
    expect(sameView(noTarget, { status: 'missing' })).toBe(false);
    expect(sameView({ status: 'missing' }, { status: 'missing' })).toBe(true);
  });
});

describe('guide card dock', () => {
  const area = { width: 400, height: 800 };
  const box = (y: number, height: number) => ({ x: 0, y, width: 100, height, radius: 8 });

  test('stays at the bottom without a target or before the card is measured', () => {
    expect(chooseDock(null, area, 300, 12, 56)).toBe('bottom');
    expect(chooseDock(box(700, 50), area, 0, 12, 56)).toBe('bottom');
  });

  test('stays at the bottom when the target is above the card', () => {
    expect(chooseDock(box(100, 80), area, 300, 12, 56)).toBe('bottom');
  });

  test('moves to the top when the target sits where the bottom card would be', () => {
    expect(chooseDock(box(600, 100), area, 300, 12, 56)).toBe('top');
  });

  test('never docks at the top when the header position is unknown', () => {
    expect(chooseDock(box(600, 100), area, 300, 12, null)).toBe('covered');
  });

  test('reports the card as covering the target when neither side is clear', () => {
    expect(chooseDock(box(100, 600), area, 300, 12, 56)).toBe('covered');
  });
});

const screen = { width: 400, height: 800 };

describe('onboarding geometry', () => {
  test('the spotlight grows around the target by the padding and rounds with the shorter side', () => {
    expect(spotlightBox({ x: 100, y: 700, width: 200, height: 60 }, screen, 6, 28)).toEqual({ x: 94, y: 694, width: 212, height: 72, radius: 28 });
    expect(spotlightBox({ x: 100, y: 100, width: 40, height: 40 }, screen, 6, 28)).toEqual({ x: 94, y: 94, width: 52, height: 52, radius: 26 });
  });

  test('the spotlight never leaves the screen', () => {
    expect(spotlightBox({ x: 0, y: 0, width: 400, height: 50 }, screen, 6, 28)).toEqual({ x: 0, y: 0, width: 400, height: 56, radius: 28 });
    expect(spotlightBox({ x: 380, y: 780, width: 40, height: 40 }, screen, 6, 28)).toMatchObject({ x: 374, y: 774, width: 26, height: 26 });
  });

  test('the card is as wide as the screen allows within its maximum', () => {
    expect(cardWidthFor(screen, 372, 20)).toBe(360);
    expect(cardWidthFor({ width: 800, height: 600 }, 372, 20)).toBe(372);
    expect(cardWidthFor({ width: 30, height: 600 }, 372, 20)).toBe(0);
  });

  test('without a target the card is centred', () => {
    expect(placeCard(null, screen, 360, 16, 20)).toEqual({ kind: 'center', maxHeight: 760 });
  });

  test('a target in the lower half puts the card above it', () => {
    const box = { x: 20, y: 700, width: 360, height: 80, radius: 28 };
    expect(placeCard(box, screen, 360, 16, 20)).toEqual({ kind: 'above', left: 20, bottom: 116, maxHeight: 664 });
  });

  test('a target in the upper half puts the card below it', () => {
    const box = { x: 10, y: 10, width: 60, height: 60, radius: 28 };
    expect(placeCard(box, screen, 360, 16, 20)).toEqual({ kind: 'below', left: 20, top: 86, maxHeight: 694 });
  });

  test('the card is kept inside the side gutters', () => {
    const right = placeCard({ x: 340, y: 20, width: 50, height: 50, radius: 25 }, screen, 300, 16, 20);
    expect(right).toEqual({ kind: 'below', left: 80, top: 86, maxHeight: 694 });
    const left = placeCard({ x: 0, y: 20, width: 50, height: 50, radius: 25 }, screen, 300, 16, 20);
    expect(left).toEqual({ kind: 'below', left: 20, top: 86, maxHeight: 694 });
  });

  test('the card is limited to the room on the side it takes', () => {
    const short = { width: 400, height: 300 };
    const menu = { x: 10, y: 20, width: 44, height: 44, radius: 22 };
    expect(placeCard(menu, short, 360, 16, 20)).toEqual({ kind: 'below', left: 20, top: 80, maxHeight: 200 });
    const composer = { x: 20, y: 230, width: 360, height: 60, radius: 28 };
    expect(placeCard(composer, short, 360, 16, 20)).toEqual({ kind: 'above', left: 20, bottom: 86, maxHeight: 194 });
  });

  test('a step index is clamped into the plan', () => {
    expect(clampStep(-3, 4)).toBe(0);
    expect(clampStep(2, 4)).toBe(2);
    expect(clampStep(9, 4)).toBe(3);
  });
});
