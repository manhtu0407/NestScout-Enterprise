import { openDots, placeTip, revealDelta, spotlightBox, trailDots, unionRect } from './onboarding-geometry';

const screen = { width: 400, height: 800 };

describe('onboarding geometry', () => {
  test('the spotlight grows around the target by the padding, rounds with the shorter side and never leaves the screen', () => {
    expect(spotlightBox({ x: 100, y: 700, width: 200, height: 60 }, screen, 6, 28)).toEqual({ x: 94, y: 694, width: 212, height: 72, radius: 28 });
    expect(spotlightBox({ x: 100, y: 100, width: 40, height: 40 }, screen, 6, 28)).toEqual({ x: 94, y: 94, width: 52, height: 52, radius: 26 });
    expect(spotlightBox({ x: 0, y: 0, width: 400, height: 50 }, screen, 6, 28)).toEqual({ x: 0, y: 0, width: 400, height: 56, radius: 28 });
    expect(spotlightBox({ x: 380, y: 780, width: 40, height: 40 }, screen, 6, 28)).toMatchObject({ x: 374, y: 774, width: 26, height: 26 });
  });

  test('a control as wide as the screen keeps its ring inside the edge asked for', () => {
    expect(spotlightBox({ x: 0, y: 100, width: 400, height: 50 }, screen, 6, 28, 6)).toMatchObject({ x: 6, width: 388 });
  });

  test('several controls are lit as one', () => {
    expect(unionRect([])).toBeNull();
    expect(unionRect([{ x: 20, y: 100, width: 50, height: 20 }, { x: 10, y: 140, width: 100, height: 30 }])).toEqual({ x: 10, y: 100, width: 100, height: 70 });
  });
});

describe('where the guide speaks', () => {
  const phone = { width: 390, height: 844 };
  const space = { width: 348, gap: 18, seatGap: 6, gutter: 16, minRoom: 200, beakInset: 26, top: 0, bottom: 0 };
  const seat = { x: 26, y: 520, width: 90, height: 100 };
  const lit = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, radius: 20 });

  test('the bubble comes out of Kael when the control is beside or below Kael, and never covers the control', () => {
    const tip = placeTip(lit(20, 640, 350, 110), seat, phone, space);
    expect(tip).toMatchObject({ side: 'above', offset: phone.height - seat.y + space.seatGap });
    expect(tip.left + (tip.beak ?? 0)).toBe(seat.x + seat.width / 2);
    expect(placeTip(lit(120, 480, 200, 80), seat, phone, space)).toMatchObject({ side: 'above', offset: phone.height - 480 + space.seatGap });
  });

  test('away from Kael the bubble hangs from the control, on the side with room', () => {
    expect(placeTip(lit(16, 60, 48, 48), seat, phone, space)).toMatchObject({ side: 'below', offset: 126, beak: 26 });
    expect(placeTip(lit(20, 600, 350, 60), null, phone, space)).toMatchObject({ side: 'above', offset: phone.height - 600 + space.gap });
  });

  test('the bubble stays inside the side gutters while its beak still points at the control', () => {
    const tip = placeTip(lit(320, 60, 48, 48), null, phone, space);
    expect(tip.left).toBe(phone.width - space.gutter - space.width);
    expect(tip.left + (tip.beak ?? 0)).toBe(344);
  });

  test('a control taller than the room left gets the bubble over it, without a beak', () => {
    expect(placeTip(lit(0, 100, 390, 640), null, phone, space)).toMatchObject({ side: 'over', beak: null, offset: space.gutter });
  });

  test('a list is moved only when the control is out of sight', () => {
    expect(revealDelta({ x: 0, y: 300, width: 300, height: 60 }, phone, 60, 132, 0.42)).toBe(0);
    expect(revealDelta({ x: 0, y: 1000, width: 300, height: 60 }, phone, 60, 132, 0.42)).toBeGreaterThan(0);
    expect(revealDelta({ x: 0, y: -200, width: 300, height: 60 }, phone, 60, 132, 0.42)).toBeLessThan(0);
  });
});

describe('the dotted road', () => {
  const phone = { width: 390, height: 844 };
  const shape = { gap: 15, bend: 0.22, clear: 12, max: 40 };
  const menu = { x: 10, y: 54, width: 60, height: 60, radius: 30 };
  const seat = { x: 26, y: 520, width: 90, height: 100 };

  test('runs from the edge of Kael to the control and touches neither', () => {
    const dots = trailDots(seat, menu, shape);
    expect(dots.length).toBeGreaterThan(10);
    expect(dots[0]!.y).toBeLessThan(seat.y);
    expect(dots[0]!.y).toBeGreaterThan(seat.y - shape.gap * 2);
    expect(dots.at(-1)!.y).toBeGreaterThan(menu.y + menu.height + shape.clear);
  });

  test('is left out when the control is right there', () => {
    expect(trailDots({ x: 10, y: 80, width: 90, height: 100 }, menu, shape)).toEqual([]);
  });

  test('is not drawn behind the bubble, and a few leftovers are not drawn at all', () => {
    const tip = { side: 'below', left: 16, offset: 132, beak: 26, room: 600 } as const;
    const cover = { width: 348, reach: 140, least: 5 };
    const dots = trailDots(seat, menu, shape);
    const open = openDots(dots, menu, tip, phone, cover);
    expect(open.length).toBeGreaterThanOrEqual(cover.least);
    expect(open.length).toBeLessThan(dots.length);
    expect(Math.min(...open.map(dot => dot.y))).toBeGreaterThan(272);
    expect(openDots(dots, menu, tip, phone, { ...cover, reach: 420 })).toEqual([]);
  });
});
