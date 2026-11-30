import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Animated, PanResponder, Platform, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import { SlideToConfirm } from './slide-to-confirm';

let mockReduceMotion: boolean | null = null;
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: () => {
  const accessibility = jest.requireActual('@/features/shared').useGlassAccessibility();
  return { ...accessibility, reduceMotion: mockReduceMotion ?? accessibility.reduceMotion };
} }));

afterEach(() => { mockReduceMotion = null; });

const activate = { nativeEvent: { actionName: 'activate' } };

test('the assistive activate action confirms once the thumb has travelled', async () => {
  const onConfirm = jest.fn();
  const view = await render(<SlideToConfirm label="Trượt để nhận việc" accessibilityLabel="Nhận việc Sửa vòi" onConfirm={onConfirm} />);
  const control = screen.getByLabelText('Nhận việc Sửa vòi');
  await fireEvent(control, 'accessibilityAction', activate);
  await fireEvent(control, 'accessibilityAction', activate);
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText('Nhận việc Sửa vòi').props.accessibilityState).toMatchObject({ busy: true });
  await view.unmount();
});

test('a disabled control never confirms', async () => {
  const onConfirm = jest.fn();
  await render(<SlideToConfirm disabled label="Trượt" accessibilityLabel="Xác nhận" onConfirm={onConfirm} />);
  await fireEvent(screen.getByLabelText('Xác nhận'), 'accessibilityAction', activate);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Xác nhận').props.accessibilityState).toMatchObject({ disabled: true });
});

test('a plain tap does not confirm', async () => {
  const onConfirm = jest.fn();
  await render(<SlideToConfirm label="Trượt" accessibilityLabel="Xác nhận" onConfirm={onConfirm} />);
  await fireEvent.press(screen.getByLabelText('Xác nhận'));
  expect(onConfirm).not.toHaveBeenCalled();
});

test('only an intentional key on the focused web confirmation can activate it once', async () => {
  const web = jest.replaceProperty(Platform, 'OS', 'web');
  jest.useFakeTimers();
  try {
    const onConfirm = jest.fn();
    const onDisabled = jest.fn();
    const view = await render(<>
      <SlideToConfirm label="Trượt" accessibilityLabel="Xác nhận" onConfirm={onConfirm} />
      <SlideToConfirm disabled label="Trượt" accessibilityLabel="Đã khóa" onConfirm={onDisabled} />
    </>);
    const target = {};
    const event = { nativeEvent: { key: 'Enter' }, target, currentTarget: target, preventDefault: jest.fn() };
    const control = screen.getByLabelText('Xác nhận');
    await fireEvent(control, 'keyDown', { ...event, target: {} });
    await fireEvent(control, 'keyDown', { ...event, nativeEvent: { key: 'Enter', repeat: true } });
    await fireEvent(control, 'keyDown', { ...event, nativeEvent: { key: 'ArrowRight' } });
    expect(onConfirm).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText('Đã khóa'), 'keyDown', event);
    expect(onDisabled).not.toHaveBeenCalled();
    await fireEvent(control, 'keyDown', event);
    await fireEvent(control, 'keyDown', { ...event, nativeEvent: { key: ' ' } });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    jest.useRealTimers();
    web.restore();
  }
});

test('only a deliberate rightward movement claims the thumb and confirms once', async () => {
  jest.useFakeTimers();
  const create = jest.spyOn(PanResponder, 'create');
  const onConfirm = jest.fn();
  const view = await render(<SlideToConfirm label="Trượt" accessibilityLabel="Xác nhận" onConfirm={onConfirm} />);
  await fireEvent(screen.getByLabelText('Xác nhận'), 'layout', { nativeEvent: { layout: { width: 300 } } });
  const responder = create.mock.calls.at(-1)?.[0];
  if (!responder) throw new Error('Missing pan responder');
  const event = {} as GestureResponderEvent;
  const gesture = (dx: number, dy: number) => ({ dx, dy }) as PanResponderGestureState;
  expect(responder.onMoveShouldSetPanResponder?.(event, gesture(4, 0))).toBe(false);
  expect(responder.onMoveShouldSetPanResponder?.(event, gesture(15, 30))).toBe(false);
  expect(responder.onMoveShouldSetPanResponder?.(event, gesture(-30, 0))).toBe(false);
  expect(responder.onMoveShouldSetPanResponder?.(event, gesture(30, 3))).toBe(true);
  await act(() => { responder.onPanResponderGrant?.(event, gesture(0, 0)); responder.onPanResponderRelease?.(event, gesture(5, 0)); });
  expect(onConfirm).not.toHaveBeenCalled();
  await act(() => { responder.onPanResponderGrant?.(event, gesture(0, 0)); responder.onPanResponderRelease?.(event, gesture(1000, 0)); });
  await fireEvent(screen.getByLabelText('Xác nhận'), 'accessibilityAction', activate);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await view.unmount();
  create.mockRestore();
  jest.useRealTimers();
});


test('reduced motion resets an incomplete drag and completes an accessible confirmation once', async () => {
  mockReduceMotion = true;
  jest.useFakeTimers();
  const timing = jest.spyOn(Animated, 'timing');
  const create = jest.spyOn(PanResponder, 'create');
  const onConfirm = jest.fn();
  const view = await render(<SlideToConfirm label="Trượt" accessibilityLabel="Xác nhận" onConfirm={onConfirm} />);
  await fireEvent(screen.getByLabelText('Xác nhận'), 'layout', { nativeEvent: { layout: { width: 300 } } });
  const responder = create.mock.calls.at(-1)?.[0];
  if (!responder) throw new Error('Missing pan responder');
  const event = {} as GestureResponderEvent;
  const gesture = (dx: number, dy: number) => ({ dx, dy }) as PanResponderGestureState;
  await act(() => { responder.onPanResponderGrant?.(event, gesture(0, 0)); responder.onPanResponderRelease?.(event, gesture(20, 0)); });
  const resets = timing.mock.calls.filter(([, config]) => config.toValue === 0 && config.duration === horizonLayout.slideConfirm.reducedDuration);
  expect(new Set(resets.map(([value]) => value)).size).toBe(2);
  expect(onConfirm).not.toHaveBeenCalled();
  await fireEvent(screen.getByLabelText('Xác nhận'), 'accessibilityAction', activate);
  await fireEvent(screen.getByLabelText('Xác nhận'), 'accessibilityAction', activate);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await view.unmount();
  timing.mockRestore();
  create.mockRestore();
  jest.useRealTimers();
});
