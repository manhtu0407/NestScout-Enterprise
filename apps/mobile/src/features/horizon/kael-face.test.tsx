import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { KaelFace } from './kael-face';

afterEach(() => jest.restoreAllMocks());

test('only the thinking face loops, and it stops when the reply ends', async () => {
  const stop = jest.fn();
  const loop = jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
  const view = await render(<KaelFace mood="think"/>);
  expect(loop).toHaveBeenCalledTimes(1);
  await view.rerender(<KaelFace mood="smile"/>);
  expect(stop).toHaveBeenCalled();
  expect(loop).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('kael-face-smile', { includeHiddenElements: true })).toBeTruthy();
});

test('Reduce Motion keeps the thinking face still', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const warm = await render(<KaelFace mood="smile"/>);
  await act(async () => { await Promise.resolve(); });
  const loop = jest.spyOn(Animated, 'loop');
  await warm.rerender(<KaelFace mood="think"/>);
  expect(loop).not.toHaveBeenCalled();
});
