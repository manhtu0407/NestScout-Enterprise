import { act, renderHook } from '@testing-library/react-native';

import { dragFrame, evenFrames, landingIndex, useFluidTabs } from './fluid-tabs';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(() => Promise.resolve()) }));

const frames = [{ x: 0, width: 100 }, { x: 100, width: 60 }, { x: 160, width: 100 }];

test('even frames split the track after its padding', () => {
  expect(evenFrames(306, 3, 3)).toEqual([{ x: 3, width: 100 }, { x: 103, width: 100 }, { x: 203, width: 100 }]);
  expect(evenFrames(0, 3, 3)).toEqual([]);
  expect(evenFrames(306, 3, 0)).toEqual([]);
});

test('a dragged pill follows the finger and takes the width of what it passes', () => {
  expect(dragFrame(frames, 0, 50, 0.55)).toEqual({ left: 50, width: 80 });
  expect(dragFrame(frames, 100, 0, 0.55)).toEqual({ left: 100, width: 60 });
});

test('a drag past either end resists instead of stopping or running free', () => {
  const before = dragFrame(frames, 0, -40, 0.55);
  expect(before.left).toBeLessThan(0);
  expect(before.left).toBeGreaterThan(-40);
  expect(before.width).toBe(100);
  const after = dragFrame(frames, 160, 40, 0.55);
  expect(after.left).toBeGreaterThan(160);
  expect(after.left).toBeLessThan(200);
});

test('a flick lands further than the point where the finger lifted', () => {
  expect(landingIndex(frames, 60, 0, 0.99)).toBe(0);
  expect(landingIndex(frames, 60, 0.8, 0.99)).toBe(1);
  expect(landingIndex(frames, 60, 3, 0.99)).toBe(2);
  expect(landingIndex(frames, 200, -3, 0.99)).toBe(0);
});

test('the pill waits for a measured frame, then reports the selected item', async () => {
  const onChange = jest.fn();
  const view = await renderHook(
    ({ measured }: { measured: boolean }) => useFluidTabs({ frames: measured ? frames : [], index: 1, onChange, draggable: true, reduceMotion: true }),
    { initialProps: { measured: false } },
  );
  expect(view.result.current.placed).toBe(false);
  await act(async () => { view.rerender({ measured: true }); });
  expect(view.result.current.placed).toBe(true);
  expect(view.result.current.activeIndex).toBe(1);
  expect(onChange).not.toHaveBeenCalled();
});
