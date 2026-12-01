import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';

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

test('stopping puts the transcript in the field and does not send it', async () => {
  const onSubmit = jest.fn();
  await render(<Harness onSubmit={onSubmit} />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Dừng và đưa lời nói vào ô nhập'));
  expect(fake?.session.stop).toHaveBeenCalledTimes(1);
  await act(async () => { fake?.handlers.onEnd('nhà mình bị rò nước'); });
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  expect(field().props.value).toBe('nhà mình bị rò nước');
  expect(onSubmit).not.toHaveBeenCalled();
});

test('the transcript is appended after text already typed', async () => {
  await render(<Harness initial="Kael ơi," />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await fireEvent.press(screen.getByLabelText('Dừng và đưa lời nói vào ô nhập'));
  await act(async () => { fake?.handlers.onEnd('mình cần thợ điện'); });
  expect(field().props.value).toBe('Kael ơi, mình cần thợ điện');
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

test.each(Object.keys(voiceFailureNotice) as (keyof typeof voiceFailureNotice)[])('a %s failure closes the capsule and explains why', async failure => {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await act(async () => { fake?.handlers.onFailure(failure); });
  expect(screen.queryByLabelText('Đang nghe')).toBeNull();
  expect(screen.getByText(voiceFailureNotice[failure])).toBeTruthy();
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
const pitch = metrics.voiceBarWidth + metrics.voiceBarGap;
const slotWidth = 266;
const bars = () => screen.queryAllByTestId('voice-bar', { includeHiddenElements: true }).map(bar => StyleSheet.flatten(bar.props.style).transform[0].scaleY as number);
const offset = () => StyleSheet.flatten(screen.getByTestId('voice-wave', { includeHiddenElements: true }).props.style).transform[0].translateX as number;
const widen = (width: number) => fireEvent(screen.getByLabelText('Đang nghe'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: metrics.voiceBarHeight } } });
const wait = (millis: number) => act(async () => { jest.advanceTimersByTime(millis); });
const hear = (level: number) => act(async () => { fake?.handlers.onActivity?.(level); });

async function listen(width = slotWidth) {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Nói với Kael'));
  await widen(width);
}

describe('the wave', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('fills the chat field from one end to the other at any width', async () => {
    for (const width of [slotWidth, 640]) {
      const view = await render(<Harness />);
      await fireEvent.press(screen.getByLabelText('Nói với Kael'));
      expect(bars()).toHaveLength(0);
      await widen(width);
      const span = bars().length * pitch - metrics.voiceBarGap;
      expect(span).toBeGreaterThanOrEqual(width + pitch);
      expect(span).toBeLessThan(width + pitch * 4);
      await view.unmount();
    }
  });

  test('stays a flat, motionless line until someone speaks', async () => {
    const frames = jest.spyOn(global, 'requestAnimationFrame');
    await listen();
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
    await wait(2000);
    await hear(0);
    await wait(2000);
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
    expect(frames).not.toHaveBeenCalled();
    frames.mockRestore();
  });

  test('draws how loud each moment really was, newest at the end, and carries it along', async () => {
    await listen();
    await hear(1);
    await wait(metrics.voiceBarTick * 5);
    const loud = bars();
    expect(loud.at(-1)).toBeGreaterThan(0.9);
    expect(loud[0]).toBe(metrics.voiceBarRest);
    await hear(0.3);
    await wait(metrics.voiceBarTick * 8);
    const softer = bars();
    expect(softer.at(-1)).toBeCloseTo(metrics.voiceBarRest + 0.3 * (1 - metrics.voiceBarRest), 1);
    const peak = softer.lastIndexOf(Math.max(...softer));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(softer.length - 5);
  });

  test('glides between bars instead of jumping', async () => {
    await listen();
    await hear(1);
    const seen: number[] = [];
    for (let frame = 0; frame < 12; frame += 1) {
      await wait(16);
      seen.push(offset());
    }
    expect(new Set(seen.map(value => value.toFixed(2))).size).toBeGreaterThan(3);
    for (const value of seen) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(pitch);
    }
  });

  test('settles and stops moving after the voice goes quiet', async () => {
    const frames = jest.spyOn(global, 'requestAnimationFrame');
    await listen();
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

  test('stops by itself when nothing more is heard', async () => {
    await listen();
    await hear(0.8);
    await wait(metrics.voiceActivityHold + metrics.voiceBarTick * (bars().length + 15));
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
  });

  test('with Reduce Motion it changes height without travelling', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(true);
    await listen();
    await wait(0);
    await hear(1);
    const seen: number[] = [];
    for (let frame = 0; frame < 20; frame += 1) {
      await wait(16);
      seen.push(offset());
    }
    expect(new Set(seen)).toEqual(new Set([0]));
    const shown = bars();
    expect(shown[0]).toBeGreaterThan(metrics.voiceBarRest);
    shown.forEach((height, index) => expect(height).toBeCloseTo(shown[shown.length - 1 - index]!, 5));
    await hear(0);
    await wait(metrics.voiceBarTick * 12);
    expect(new Set(bars())).toEqual(new Set([metrics.voiceBarRest]));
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
