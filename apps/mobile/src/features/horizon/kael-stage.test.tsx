import { act, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AccessibilityInfo, Animated, AppState, StyleSheet } from 'react-native';
import type { AppStateStatus } from 'react-native';

import type { KaelMoment } from './kael-live-state';
import { KaelStage } from './kael-stage';

const mockScene = { hold: jest.fn(), play: jest.fn(), setActive: jest.fn(), dispose: jest.fn() };
const mockOpen = jest.fn();
const mockLoad = jest.fn();
let createContext: ((gl: object) => void) | null = null;
let mockSupported = true;
let announce: ((state: AppStateStatus) => void) | null = null;

jest.mock('@/lib/native-driver', () => ({ nativeDriver: false }));
jest.mock('./kael-3d-kit', () => ({ canShowKael3d: () => mockSupported, loadKaelKit: () => mockLoad() }));

type StageProps = Parameters<typeof KaelStage>[0];

function Surface({ onContextCreate }: { onContextCreate: (gl: object) => void }) {
  useEffect(() => { createContext = onContextCreate; });
  return null;
}

const still = () => new Animated.Value(0);
const props: StageProps = { progress: still(), landing: still(), reaction: still(), expression: null, nod: false, state: 'thinking', moment: null, seatHeight: 130, stageHeight: 700 };

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  createContext = null;
  mockSupported = true;
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    announce = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  mockLoad.mockResolvedValue({ View: Surface, open: mockOpen });
  mockOpen.mockResolvedValue(mockScene);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(2000); });
const giveContext = async () => {
  await act(async () => { createContext!({}); });
  await settle();
};
const moveApp = (state: AppStateStatus) => act(async () => {
  AppState.currentState = state;
  announce!(state);
});
const opacityOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID, { includeHiddenElements: true }).props.style).opacity;

test('Kael stays out of sight until the live figure has drawn its first frame, so the flat picture never flashes first', async () => {
  const onAppear = jest.fn();
  await render(<KaelStage {...props} onAppear={onAppear}/>);
  await settle();
  expect(opacityOf('kael-companion')).toBe(0);
  expect(opacityOf('kael-companion-flat')).toBe(0);
  expect(onAppear).not.toHaveBeenCalled();
  await giveContext();
  expect(onAppear).toHaveBeenCalled();
  expect(mockScene.hold).toHaveBeenCalledWith('thinking');
  expect(mockScene.play).not.toHaveBeenCalled();
  expect(mockScene.setActive).toHaveBeenLastCalledWith(true);
  expect(opacityOf('kael-companion')).toBeCloseTo(1);
  expect(opacityOf('kael-companion-flat')).toBe(0);
  expect(opacityOf('kael-companion-live')).toBe(1);
});

test('one live Kael greets in the opening and flies to the composer without being opened again', async () => {
  const progress = still();
  const { rerender } = await render(<KaelStage {...props} progress={progress} state="idle"/>);
  await settle();
  await giveContext();
  const placeOf = () => StyleSheet.flatten(screen.getByTestId('kael-companion', { includeHiddenElements: true }).props.style).transform as unknown as Record<string, number>[];
  const opening = placeOf();
  await act(async () => { progress.setValue(1); });
  await rerender(<KaelStage {...props} progress={progress} state="idle"/>);
  await settle();
  const seated = placeOf();
  expect(seated[0]!.translateX).toBe(0);
  expect(seated[1]!.translateY).toBe(0);
  expect(opening[1]!.translateY).toBeLessThan(-100);
  expect(opening[2]!.scale).toBeGreaterThan(seated[2]!.scale! * 2);
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockScene.dispose).not.toHaveBeenCalled();
  expect(mockScene.play.mock.calls).toEqual([['hello']]);
});

test('a slow model gives way to the flat picture and takes over once it is drawn', async () => {
  await render(<KaelStage {...props}/>);
  await act(async () => { await jest.advanceTimersByTimeAsync(6000); });
  await settle();
  expect(opacityOf('kael-companion')).toBeCloseTo(1);
  expect(opacityOf('kael-companion-flat')).toBe(1);
  await giveContext();
  expect(opacityOf('kael-companion-flat')).toBe(0);
  expect(opacityOf('kael-companion-live')).toBe(1);
});

test('app events reach the running scene in order', async () => {
  const { rerender } = await render(<KaelStage {...props}/>);
  await settle();
  await giveContext();
  const moment: KaelMoment = { state: 'done', id: 1 };
  await rerender(<KaelStage {...props} state="searching" moment={moment}/>);
  await rerender(<KaelStage {...props} state="searching" moment={{ ...moment, id: 2 }}/>);
  expect(mockScene.hold.mock.calls).toEqual([['thinking'], ['searching']]);
  expect(mockScene.play.mock.calls).toEqual([['done'], ['done']]);
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

test('the scene rests while Kael is hidden, another screen covers him, the app is covered or the app is in the background', async () => {
  const { rerender, unmount } = await render(<KaelStage {...props}/>);
  await settle();
  await giveContext();
  await rerender(<KaelStage {...props} hidden/>);
  expect(mockScene.setActive).toHaveBeenLastCalledWith(false);
  await rerender(<KaelStage {...props}/>);
  expect(mockScene.setActive).toHaveBeenLastCalledWith(true);
  await rerender(<KaelStage {...props} covered/>);
  expect(mockScene.setActive).toHaveBeenLastCalledWith(false);
  await rerender(<KaelStage {...props}/>);
  expect(mockScene.setActive).toHaveBeenLastCalledWith(true);
  await moveApp('inactive');
  expect(mockScene.setActive).toHaveBeenLastCalledWith(false);
  await moveApp('active');
  expect(mockScene.setActive).toHaveBeenLastCalledWith(true);
  await moveApp('background');
  expect(mockScene.setActive).toHaveBeenLastCalledWith(false);
  expect(mockScene.dispose).not.toHaveBeenCalled();
  const { isCurrent } = mockOpen.mock.calls[0]![1] as { isCurrent: () => boolean };
  expect(isCurrent()).toBe(true);
  await unmount();
  expect(isCurrent()).toBe(false);
  expect(mockScene.dispose).toHaveBeenCalledTimes(1);
});

test('an app that leaves the screen before Kael is placed opens the graphics only after it returns', async () => {
  const { rerender } = await render(<KaelStage {...props} stageHeight={null}/>);
  await settle();
  await moveApp('background');
  await rerender(<KaelStage {...props}/>);
  await settle();
  expect(createContext).toBeNull();
  await moveApp('active');
  await giveContext();
  expect(opacityOf('kael-companion-live')).toBe(1);
});

test.each([
  ['the model cannot be read', () => mockLoad.mockRejectedValue(new Error('offline'))],
  ['the graphics cannot start', () => mockOpen.mockRejectedValue(new Error('no shader'))],
  ['the graphics break later', () => mockOpen.mockImplementation(async (_, { onFail }: { onFail: () => void }) => { setTimeout(onFail, 100); return mockScene; })],
])('the flat picture comes back when %s', async (_, breakIt) => {
  breakIt();
  await render(<KaelStage {...props}/>);
  await settle();
  if (createContext !== null) await giveContext();
  await settle();
  expect(screen.queryByTestId('kael-companion-live', { includeHiddenElements: true })).toBeNull();
  expect(opacityOf('kael-companion')).toBeCloseTo(1);
  expect(opacityOf('kael-companion-flat')).toBe(1);
});

test('a device without 3D graphics keeps the flat picture and loads nothing', async () => {
  mockSupported = false;
  await render(<KaelStage {...props}/>);
  await settle();
  expect(mockLoad).not.toHaveBeenCalled();
  expect(opacityOf('kael-companion')).toBeCloseTo(1);
  expect(opacityOf('kael-companion-flat')).toBe(1);
});

test('with reduced motion Kael appears at once and the scene is told to stay calm', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await render(<KaelStage {...props}/>);
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  await giveContext();
  expect(mockOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reduceMotion: true }));
  expect(opacityOf('kael-companion-live')).toBe(1);
});
