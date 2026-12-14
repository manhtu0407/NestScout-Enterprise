import { act, render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';

import { NestScoutLockup } from './nestscout-lockup';

jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: jest.fn(jest.requireActual('@/features/shared').useGlassAccessibility) }));

function reduceMotion(reduce: boolean) {
  jest.mocked(useGlassAccessibility).mockReturnValue({ reduceMotion: reduce, reduceTransparency: false, increaseContrast: false });
}

afterEach(() => {
  jest.mocked(useGlassAccessibility).mockImplementation(jest.requireActual('@/features/shared').useGlassAccessibility);
  jest.restoreAllMocks();
});

const revealCalls = (timing: jest.SpyInstance) => timing.mock.calls.filter(([, config]) => config.duration === horizonLayout.lockup.revealDuration);

test('the lockup is one accessible header holding the NestScout wordmark set in the app typeface', async () => {
  reduceMotion(true);
  await render(<NestScoutLockup label="NestScout Horizon" replayKey={0}/>);
  const lockup = screen.getByRole('header');
  expect(lockup.props.accessibilityLabel).toBe('NestScout Horizon');
  const wordmark = screen.getByTestId('nestscout-wordmark', { includeHiddenElements: true });
  expect(wordmark.props.children).toBe('NestScout');
  const style = StyleSheet.flatten(wordmark.props.style);
  expect(style.fontFamily).toBeUndefined();
  expect(style.fontSize).toBe(horizonLayout.lockup.wordmarkSize);
  expect(style.fontWeight).toBe(horizonLayout.lockup.wordmarkWeight);
});

test('the wordmark reveals once and again each time it is replayed', async () => {
  reduceMotion(false);
  const timing = jest.spyOn(Animated, 'timing');
  const view = await render(<NestScoutLockup label="NestScout" replayKey={0}/>);
  expect(revealCalls(timing)).toHaveLength(1);
  expect(revealCalls(timing)[0]?.[1]).toMatchObject({ toValue: 1 });
  await act(async () => { view.rerender(<NestScoutLockup label="NestScout" replayKey={1}/>); });
  expect(revealCalls(timing)).toHaveLength(2);
  await act(async () => { view.rerender(<NestScoutLockup label="NestScout" replayKey={1}/>); });
  expect(revealCalls(timing)).toHaveLength(2);
});

test('with Reduce Motion the wordmark is shown without animating', async () => {
  reduceMotion(true);
  const timing = jest.spyOn(Animated, 'timing');
  await render(<NestScoutLockup label="NestScout" replayKey={3}/>);
  expect(revealCalls(timing)).toHaveLength(0);
});
