import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import { ChatComposer } from './chat-composer';
import type { VoiceHandlers, VoiceSession } from './voice-input';
import { voiceFailureNotice } from './voice-input';
import { createVoiceMeter } from './voice-wave';

const mockStart = jest.fn();

jest.mock('./voice-input', () => ({
  ...jest.requireActual('./voice-input'),
  startVoiceInput: (...args: unknown[]) => mockStart(...args),
}));

type Fake = { handlers: VoiceHandlers; session: VoiceSession & { stop: jest.Mock; abort: jest.Mock } };

let fake: Fake | null = null;

function arm() {
  mockStart.mockImplementation(async (handlers: VoiceHandlers) => {
    const session = { stop: jest.fn(), abort: jest.fn() };
    fake = { handlers, session };
    return session;
  });
}

function Harness({ initial = '', onSubmit = jest.fn() }: { initial?: string; onSubmit?: jest.Mock }) {
  const [value, setValue] = useState(initial);
  return <ChatComposer value={value} onChange={setValue} onSubmit={onSubmit} />;
}

const field = () => screen.getByLabelText('Nhắn Kael');

beforeEach(() => {
  mockStart.mockReset();
  fake = null;
  arm();
});

test('tapping the mic opens the listening capsule', async () => {
  await render(<Harness />);
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  expect(screen.getByLabelText('Đang nghe')).toBeTruthy();
  expect(screen.getByLabelText('Hủy ghi âm')).toBeTruthy();
  expect(screen.getByLabelText('Dừng và đưa lời nói vào ô nhập')).toBeTruthy();
  expect(mockStart).toHaveBeenCalledTimes(1);
});

test('stopping appends the transcript after text already typed and does not send it', async () => {
  const onSubmit = jest.fn();
  await render(<Harness initial="Kael ơi," onSubmit={onSubmit} />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Dừng và đưa lời nói vào ô nhập'));
  expect(fake?.session.stop).toHaveBeenCalledTimes(1);
  await act(async () => { fake?.handlers.onEnd('mình cần thợ điện'); });
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  expect(field().props.value).toBe('Kael ơi, mình cần thợ điện');
  expect(onSubmit).not.toHaveBeenCalled();
});

test('cancelling aborts, closes the capsule and discards what was heard', async () => {
  await render(<Harness initial="giữ nguyên" />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Hủy ghi âm'));
  expect(fake?.session.abort).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  await act(async () => { fake?.handlers.onEnd('không được dùng'); });
  expect(field().props.value).toBe('giữ nguyên');
});

test('a failure while listening closes the capsule and explains why', async () => {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await act(async () => { fake?.handlers.onFailure('permission'); });
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  expect(screen.getByText(voiceFailureNotice.permission)).toBeTruthy();
  expect(field().props.value).toBe('');
});

test('when speech input cannot start the capsule closes and the notice stays', async () => {
  mockStart.mockImplementation(async (handlers: VoiceHandlers) => {
    handlers.onFailure('unsupported');
    return null;
  });
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  expect(screen.getByText(voiceFailureNotice.unsupported)).toBeTruthy();
});

test('a second tap on the mic while listening does not start another session', async () => {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  expect(mockStart).toHaveBeenCalledTimes(1);
});

test('a cancelled start that resolves late is aborted and cannot disturb the newer recording', async () => {
  let release: (session: VoiceSession) => void = () => undefined;
  const late = { stop: jest.fn(), abort: jest.fn() };
  const sessions: VoiceHandlers[] = [];
  mockStart.mockReset();
  mockStart.mockImplementationOnce(async (handlers: VoiceHandlers) => {
    sessions.push(handlers);
    return new Promise<VoiceSession>(resolve => { release = resolve; });
  });
  mockStart.mockImplementationOnce(async (handlers: VoiceHandlers) => {
    sessions.push(handlers);
    return { stop: jest.fn(), abort: jest.fn() };
  });
  await render(<Harness initial="giữ nguyên" />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Hủy ghi âm'));
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  expect(mockStart).toHaveBeenCalledTimes(2);
  await act(async () => { release(late); });
  expect(late.abort).toHaveBeenCalledTimes(1);
  await act(async () => { sessions[0]?.onEnd('không được dùng'); });
  expect(screen.getByLabelText('Đang nghe')).toBeTruthy();
  expect(field().props.value).toBe('giữ nguyên');
});

const metrics = horizonLayout.chatComposer;
const bars = () => screen.queryAllByTestId('voice-bar', { includeHiddenElements: true }).map(bar => StyleSheet.flatten(bar.props.style).transform[0].scaleY as number);
const offset = () => StyleSheet.flatten(screen.getByTestId('voice-wave', { includeHiddenElements: true }).props.style).transform[0].translateX as number;
const widen = (width: number) => fireEvent(screen.getByLabelText('Đang nghe'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: metrics.voiceBarHeight } } });
const wait = (millis: number) => act(async () => { jest.advanceTimersByTime(millis); });
const hear = (level: number) => act(async () => { fake?.handlers.onActivity?.(level); });

async function listen() {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await widen(266);
}

describe('the wave', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('requests no frames while silent, settles and stops after the voice goes quiet, and moves again when it returns', async () => {
    const frames = jest.spyOn(global, 'requestAnimationFrame');
    await listen();
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
    await wait(2000);
    await hear(0);
    await wait(2000);
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
    expect(frames).not.toHaveBeenCalled();
    await hear(0.9);
    await wait(metrics.voiceBarTick * 4);
    await hear(0);
    await wait(metrics.voiceBarTick * (bars().length + 15));
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
    expect(offset()).toBe(0);
    frames.mockClear();
    await wait(2000);
    expect(frames).not.toHaveBeenCalled();
    await hear(0.9);
    await wait(metrics.voiceBarTick * 2);
    expect(Math.max(...bars())).toBeGreaterThan(metrics.voiceBarRest);
    frames.mockRestore();
  });

  test('closing the capsule leaves no animation running', async () => {
    const frames = jest.spyOn(global, 'requestAnimationFrame');
    await listen();
    await hear(1);
    await wait(metrics.voiceBarTick * 3);
    await fireEvent.press(screen.getByLabelText('Hủy ghi âm'));
    await wait(100);
    frames.mockClear();
    await wait(2000);
    expect(frames).not.toHaveBeenCalled();
    frames.mockRestore();
  });
});

describe('the voice meter', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('reads zero until someone speaks and returns to zero after they stop', () => {
    const meter = createVoiceMeter();
    expect(meter.read()).toBe(0);
    meter.hear(0.8);
    expect(meter.read()).toBe(0.8);
    jest.advanceTimersByTime(metrics.voiceActivityHold - 100);
    meter.hear(0.6);
    jest.advanceTimersByTime(metrics.voiceActivityHold - 100);
    expect(meter.read()).toBe(0.6);
    jest.advanceTimersByTime(100);
    expect(meter.read()).toBe(0);
    meter.hear(0.9);
    meter.hear(0);
    expect(meter.read()).toBe(0);
  });

  test('keeps levels between zero and one and tells listeners until they leave', () => {
    const meter = createVoiceMeter();
    const listener = jest.fn();
    const leave = meter.subscribe(listener);
    meter.hear(4);
    expect(meter.read()).toBe(1);
    meter.hear(-2);
    expect(meter.read()).toBe(0);
    meter.hear(Number.NaN);
    expect(meter.read()).toBe(0);
    expect(listener).toHaveBeenCalledTimes(3);
    leave();
    meter.hear(0.5);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
