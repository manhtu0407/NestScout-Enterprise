import { PanResponder } from 'react-native';
import type { GestureResponderEvent, PanResponderCallbacks, PanResponderGestureState } from 'react-native';

import { createSheetDrag, sheetDragDismisses, sheetDragOffset } from './sheet-drag';

test('a downward drag follows the finger one to one', () => {
  expect(sheetDragOffset(90, false)).toBe(90);
});

test('dragging up, or down while the sheet is held, resists progressively', () => {
  expect(sheetDragOffset(-90, false)).toBeLessThan(0);
  expect(sheetDragOffset(-90, false)).toBeGreaterThan(-90);
  expect(sheetDragOffset(90, true)).toBeLessThan(90);
  expect(sheetDragOffset(900, true)).toBeLessThan(120);
});

test('a long drag or a short flick dismisses', () => {
  expect(sheetDragDismisses(300, 0, 500)).toBe(true);
  expect(sheetDragDismisses(40, 2.5, 500)).toBe(true);
});

test('a short slow drag, a reversal and an upward drag keep the sheet', () => {
  expect(sheetDragDismisses(40, 0.1, 500)).toBe(false);
  expect(sheetDragDismisses(400, -0.4, 500)).toBe(false);
  expect(sheetDragDismisses(-80, 3, 500)).toBe(false);
});

test('an unmeasured sheet uses the fixed threshold', () => {
  expect(sheetDragDismisses(100, 0, 0)).toBe(false);
  expect(sheetDragDismisses(200, 0, 0)).toBe(true);
});

test('grabbing the sheet again while it returns keeps the offset it had', () => {
  let callbacks: PanResponderCallbacks = {};
  const create = jest.spyOn(PanResponder, 'create').mockImplementation(config => { callbacks = config; return { panHandlers: {} as never, getInteractionHandle: () => undefined }; });
  const drag = createSheetDrag();
  create.mockRestore();
  drag.update({ held: false, reduceMotion: true, dismiss: () => undefined });
  const event = {} as GestureResponderEvent;
  const state = (dy: number) => ({ dy, dx: 0, vy: 0 }) as PanResponderGestureState;
  drag.offset.setValue(60);
  callbacks.onPanResponderGrant?.(event, state(0));
  callbacks.onPanResponderMove?.(event, state(10));
  expect((drag.offset as unknown as { __getValue(): number }).__getValue()).toBe(70);
});
