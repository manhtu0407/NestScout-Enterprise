import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { listenForSwipes, swipe } from '@/testing/swipe';

import { SwipeView, swipeCommits, swipeDirection } from './swipe-view';

test('only a movement clearly along one axis counts as a swipe in that direction', () => {
  expect(swipeDirection(40, 4)).toBe('right');
  expect(swipeDirection(-40, 4)).toBe('left');
  expect(swipeDirection(4, 40)).toBe('down');
  expect(swipeDirection(4, -40)).toBe('up');
  expect(swipeDirection(8, 0)).toBeNull();
  expect(swipeDirection(40, 38)).toBeNull();
});

test('a long drag or a quick flick commits while a short slow drag does not', () => {
  expect(swipeCommits(90, 0)).toBe(true);
  expect(swipeCommits(30, 0.9)).toBe(true);
  expect(swipeCommits(30, 0.1)).toBe(false);
  expect(swipeCommits(10, 2)).toBe(false);
});

test('a swipe runs only the handler for its direction, and a drag pulled back or too short runs none', async () => {
  const spy = listenForSwipes();
  const onSwipeRight = jest.fn();
  const onSwipeDown = jest.fn();
  await render(<SwipeView testID="area" onSwipeRight={onSwipeRight} onSwipeDown={onSwipeDown}><Text>x</Text></SwipeView>);
  const area = screen.getByTestId('area');
  await swipe(area, -200, 0);
  await swipe(area, 30, 0);
  expect(onSwipeRight).not.toHaveBeenCalled();
  expect(onSwipeDown).not.toHaveBeenCalled();
  await swipe(area, 120, 0);
  expect(onSwipeRight).toHaveBeenCalledTimes(1);
  await swipe(area, 0, 120);
  expect(onSwipeDown).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});
