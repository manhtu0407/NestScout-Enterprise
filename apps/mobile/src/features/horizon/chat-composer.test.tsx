import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';

import { horizonLayout } from '@/theme/layout';

import { ChatComposer } from './chat-composer';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: jest.fn(jest.requireActual('@/features/shared').useGlassAccessibility) }));

function reduceMotion(reduce: boolean) {
  jest.mocked(useGlassAccessibility).mockReturnValue({ reduceMotion: reduce, reduceTransparency: false, increaseContrast: false });
}

afterEach(() => {
  jest.mocked(useGlassAccessibility).mockImplementation(jest.requireActual('@/features/shared').useGlassAccessibility);
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

test('the message field sizes to its own content instead of flexing to the slot height', async () => {
  await render(<ChatComposer value="Kael ơi, mình muốn tìm dịch vụ vệ sinh sofa. Bạn tư vấn giúp mình nhé." onChange={jest.fn()} onSubmit={jest.fn()} />);
  const style = StyleSheet.flatten(screen.getByLabelText('Nhắn Kael').props.style);
  expect(style.flex).toBeUndefined();
  expect(style.flexGrow).toBeUndefined();
  expect(style.minHeight).toBe(horizonLayout.chatComposer.inputMinHeight);
  expect(style.maxHeight).toBe(horizonLayout.chatComposer.inputMaxHeight);
});

test('the send control fills in once there is something to send and fades back when the draft is cleared', async () => {
  reduceMotion(true);
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  const fill = () => StyleSheet.flatten(screen.getByTestId('composer-send-fill').props.style);
  expect(fill().opacity).toBe(0);
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(fill().opacity).toBe(1);
  expect(screen.getByLabelText('Gửi').props.accessibilityState).toMatchObject({ disabled: false });
  await view.rerender(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(fill().opacity).toBe(0);
});

test('with motion allowed the send control springs in from slightly smaller instead of swapping colour instantly', async () => {
  reduceMotion(false);
  const spring = jest.spyOn(Animated, 'spring');
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  spring.mockClear();
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, ...horizonLayout.chatComposer.sendRevealSpring, useNativeDriver: true }));
  expect(horizonLayout.chatComposer.sendRevealScale).toBeGreaterThanOrEqual(0.8);
});

test('sending gives one light tap of haptic feedback, and an empty draft gives none', async () => {
  const onSubmit = jest.fn();
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={onSubmit} />);
  await fireEvent.press(screen.getByLabelText('Gửi'));
  expect(Haptics.impactAsync).not.toHaveBeenCalled();
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={onSubmit} />);
  await fireEvent.press(screen.getByLabelText('Gửi'));
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
  expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test('the field outline brightens while typing and the caller still hears focus and blur', async () => {
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  reduceMotion(true);
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} onFocus={onFocus} onBlur={onBlur} />);
  const ring = () => StyleSheet.flatten(screen.getByTestId('composer-focus-ring').props.style);
  expect(ring().opacity).toBe(0);
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'focus');
  expect(ring().opacity).toBe(1);
  expect(onFocus).toHaveBeenCalledTimes(1);
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'blur');
  expect(ring().opacity).toBe(0);
  expect(onBlur).toHaveBeenCalledTimes(1);
});

const autonomy = { value: 'ask' as const, onChange: jest.fn() };
const inputSlot = () => StyleSheet.flatten(screen.getByTestId('composer-input').props.style);

test('at rest the composer is one pill row: the message field sits between attach and voice, and the mode stays hidden', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  const metrics = horizonLayout.chatComposer;
  expect(inputSlot()).toMatchObject({ position: 'absolute', left: metrics.mediaSize + metrics.controlGap, bottom: 0 });
  const row = screen.getByTestId('composer-row');
  for (const label of ['Đính kèm', 'Nói với Kael', 'Gửi']) expect(within(row).getByLabelText(label)).toBeTruthy();
  expect(screen.queryByLabelText(/Chế độ Kael/)).toBeNull();
});

test('focusing the field opens it above the controls and reveals the mode, and leaving an empty field folds it back', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'focus');
  expect(inputSlot().position).toBeUndefined();
  expect(within(screen.getByTestId('composer-row')).getByLabelText(/Chế độ Kael/)).toBeTruthy();
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'blur');
  expect(inputSlot().position).toBe('absolute');
  expect(screen.queryByLabelText(/Chế độ Kael/)).toBeNull();
});

test('a written draft keeps the composer open after the field loses focus', async () => {
  await render(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  expect(inputSlot().position).toBeUndefined();
  expect(screen.getByLabelText(/Chế độ Kael/)).toBeTruthy();
});

test('question history is no longer part of the composer', async () => {
  await render(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  expect(screen.queryByLabelText('Lịch sử câu hỏi')).toBeNull();
});

test('a long placeholder stays on the single message line and disappears once typing starts', async () => {
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.queryByTestId('composer-placeholder')).toBeNull();
  const shown = screen.getByTestId('composer-placeholder', { includeHiddenElements: true });
  expect(shown.props.numberOfLines).toBe(1);
  expect(shown.props.ellipsizeMode).toBe('tail');
  expect(StyleSheet.flatten(screen.getByLabelText('Nhắn Kael').props.style).height).toBe(horizonLayout.chatComposer.inputMinHeight);
  expect(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?')).toBeTruthy();
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.queryByTestId('composer-placeholder', { includeHiddenElements: true })).toBeNull();
});

test('the camera menu entry is enabled and opens the camera', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText('Đính kèm'));
  const camera = screen.getByLabelText('Chụp ảnh');
  expect(camera.props.accessibilityState).not.toMatchObject({ disabled: true });
  expect(screen.queryByText('Sắp có')).toBeNull();
});

test('while the welcome tour runs the composer stays open so the mode it introduces is on screen', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} holdOpen />);
  expect(inputSlot().position).toBeUndefined();
  expect(screen.getByLabelText(/Chế độ Kael/)).toBeTruthy();
});

test('the resting row lets taps on the empty middle reach the message field it lies over', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  const row = screen.getByTestId('composer-row');
  expect(row.props.pointerEvents).toBe('box-none');
  const spacer = row.children.find(child => typeof child !== 'string' && child.props.pointerEvents === 'none');
  expect(spacer).toBeDefined();
  expect(inputSlot().position).toBe('absolute');
});

test('pressing a control loses the field focus without folding the composer away before the press lands', async () => {
  jest.useFakeTimers();
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'focus');
  await fireEvent(screen.getByTestId('composer-row'), 'startShouldSetResponderCapture');
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'blur');
  expect(inputSlot().position).toBeUndefined();
  expect(screen.getByLabelText(/Chế độ Kael/)).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(horizonLayout.chatComposer.controlCollapseDelay); });
  expect(inputSlot().position).toBe('absolute');
  jest.useRealTimers();
});

test('the mode can be changed from the open composer: the composer stays open after the field blurs long enough to show the new mode', async () => {
  jest.useFakeTimers();
  const onChange = jest.fn();
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={{ ...autonomy, onChange }} />);
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'focus');
  await fireEvent.press(screen.getByLabelText(/Chế độ Kael/));
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'blur');
  expect(onChange).toHaveBeenCalledWith('auto');
  expect(inputSlot().position).toBeUndefined();
  await act(async () => { jest.advanceTimersByTime(horizonLayout.autonomyPicker.holdDuration); });
  expect(inputSlot().position).toBe('absolute');
  jest.useRealTimers();
});

function ModeHarness({ failed = false, busy = false, error, onChange = () => {} }: { failed?: boolean; busy?: boolean; error?: string; onChange?: (value: 'ask' | 'auto') => void }) {
  const [value, setValue] = useState<'ask' | 'auto'>('ask');
  return <ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} holdOpen error={error} autonomy={{ value, failed, busy, onChange: next => { setValue(next); onChange(next); } }} />;
}

const pass = (duration: number) => act(async () => { jest.advanceTimersByTime(duration); });

test('one tap switches the mode without adding any explanation over the conversation', async () => {
  await render(<ModeHarness />);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  expect(screen.getByLabelText('Chế độ Kael: Auto, tự động')).toBeTruthy();
  expect(screen.queryByText(/^Kael /)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Auto, tự động'));
  expect(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước')).toBeTruthy();
  expect(screen.queryByText(/^Kael /)).toBeNull();
});

test('a save that fails is reported even when it arrives late', async () => {
  jest.useFakeTimers();
  const view = await render(<ModeHarness />);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  await pass(horizonLayout.autonomyPicker.holdDuration);
  await view.rerender(<ModeHarness failed />);
  expect(screen.getByText('Chưa lưu được lựa chọn. Bạn thử lại nhé.')).toBeTruthy();
  jest.useRealTimers();
});

test('a mode that could not be read is not reported as a failed save before any tap', async () => {
  await render(<ModeHarness failed />);
  expect(screen.queryByText('Chưa lưu được lựa chọn. Bạn thử lại nhé.')).toBeNull();
});

test('the mode cannot be switched again while the last choice is still being saved', async () => {
  const onChange = jest.fn();
  await render(<ModeHarness busy onChange={onChange} />);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  expect(onChange).not.toHaveBeenCalled();
});

test('a composer error takes the place of the failed mode save', async () => {
  const view = await render(<ModeHarness />);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  await view.rerender(<ModeHarness failed error="Không gửi được tin nhắn." />);
  expect(screen.getByText('Không gửi được tin nhắn.')).toBeTruthy();
  expect(screen.queryByText('Chưa lưu được lựa chọn. Bạn thử lại nhé.')).toBeNull();
});

test('a next-message hint takes the place of the faint prompt without becoming part of the draft', async () => {
  const onChange = jest.fn();
  const onSubmit = jest.fn();
  const view = await render(<ChatComposer value="" onChange={onChange} onSubmit={onSubmit} suggestion="Tìm thợ sửa giúp tôi" />);
  const faint = () => screen.queryByTestId('composer-placeholder', { includeHiddenElements: true });
  expect(faint()?.props.children).toBe('Tìm thợ sửa giúp tôi');
  expect(screen.getByLabelText('Nhắn Kael').props.value).toBe('');
  expect(screen.getByLabelText('Gửi').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'submitEditing');
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  await view.rerender(<ChatComposer value="T" onChange={onChange} onSubmit={onSubmit} suggestion="Tìm thợ sửa giúp tôi" />);
  expect(faint()).toBeNull();
  await view.rerender(<ChatComposer value="" onChange={onChange} onSubmit={onSubmit} suggestion={null} />);
  expect(faint()?.props.children).toBe('Bạn cần hỗ trợ việc gì?');
});

test('a locked field keeps its usual prompt instead of a hint', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} suggestion="Tìm thợ sửa giúp tôi" locked />);
  expect(screen.getByTestId('composer-placeholder', { includeHiddenElements: true }).props.children).toBe('Bạn cần hỗ trợ việc gì?');
});

test('the field only scrolls once the draft outgrows it, so a short field shows no scroll bar on the phone', async () => {
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  const field = () => screen.getByLabelText('Nhắn Kael');
  const grow = (height: number) => fireEvent(field(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
  expect(field().props.scrollEnabled).toBe(false);
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} />);
  await grow(horizonLayout.chatComposer.inputMinHeight);
  expect(field().props.scrollEnabled).toBe(false);
  await grow(horizonLayout.chatComposer.inputMaxHeight);
  expect(field().props.scrollEnabled).toBe(true);
  await view.rerender(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(field().props.scrollEnabled).toBe(false);
});

test('the mode chip is a full-size touch target around its smaller pill', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} holdOpen />);
  const target = StyleSheet.flatten(screen.getByLabelText(/Chế độ Kael/).props.style);
  expect(target.height).toBeGreaterThanOrEqual(44);
  expect(target.backgroundColor).toBeUndefined();
});
