import { drawerDragProgress, drawerDragSettlesOpen, drawerDragStarts } from './sidebar-drag';

test('the drawer progress follows the finger and stays within the drawer range', () => {
  expect(drawerDragProgress(0, 150, 300)).toBe(0.5);
  expect(drawerDragProgress(1, -400, 300)).toBe(0);
  expect(drawerDragProgress(0, 900, 300)).toBe(1);
});

test('a horizontal drag only starts the gesture in its own direction', () => {
  expect(drawerDragStarts(1, 40, 4)).toBe(true);
  expect(drawerDragStarts(1, -40, 4)).toBe(false);
  expect(drawerDragStarts(-1, -40, 4)).toBe(true);
  expect(drawerDragStarts(-1, 40, 4)).toBe(false);
  expect(drawerDragStarts(1, 40, 60)).toBe(false);
  expect(drawerDragStarts(1, 4, 0)).toBe(false);
});

test('a release settles open past the halfway point or on a fast fling', () => {
  expect(drawerDragSettlesOpen(0.6, 0, 300)).toBe(true);
  expect(drawerDragSettlesOpen(0.3, 0, 300)).toBe(false);
  expect(drawerDragSettlesOpen(0.3, 1500, 300)).toBe(true);
  expect(drawerDragSettlesOpen(0.7, -1500, 300)).toBe(false);
});
