import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import { ChatComposer } from './chat-composer';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

test('send is enabled once there is a draft, and sending gives one light tap of haptic feedback while an empty draft gives none', async () => {
  const onSubmit = jest.fn();
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={onSubmit} />);
  await fireEvent.press(screen.getByLabelText('Gửi', { includeHiddenElements: true }));
  expect(Haptics.impactAsync).not.toHaveBeenCalled();
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={onSubmit} />);
  expect(screen.getByLabelText('Gửi').props.accessibilityState).toMatchObject({ disabled: false });
  await fireEvent.press(screen.getByLabelText('Gửi'));
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
  expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test('send only appears once the draft has text, and the mic keeps its place until then', async () => {
  const view = await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.getByTestId('composer-send-slot', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
  expect(screen.getByTestId('composer-send-slot', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
  await view.rerender(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.getByTestId('composer-send-slot').props.pointerEvents).toBe('auto');
  expect(screen.getByTestId('composer-send-slot').props.accessibilityElementsHidden).toBe(false);
});

const autonomy = { value: 'ask' as const, onChange: jest.fn() };
const inputSlot = () => StyleSheet.flatten(screen.getByTestId('composer-input').props.style);

test('at rest the field sits between attach and voice with the mode hidden; focusing opens it and reveals the mode, and leaving an empty field folds it back while the caller hears focus and blur', async () => {
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} onFocus={onFocus} onBlur={onBlur} />);
  const row = screen.getByTestId('composer-row');
  for (const label of ['Đính kèm', 'Nói với Kael']) expect(within(row).getByLabelText(label)).toBeTruthy();
  expect(within(row).queryByLabelText('Gửi')).toBeNull();
  expect(inputSlot().position).toBe('absolute');
  expect(screen.queryByLabelText(/Chế độ Kael/)).toBeNull();
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'focus');
  expect(onFocus).toHaveBeenCalledTimes(1);
  expect(inputSlot().position).toBeUndefined();
  expect(within(screen.getByTestId('composer-row')).getByLabelText(/Chế độ Kael/)).toBeTruthy();
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'blur');
  expect(onBlur).toHaveBeenCalledTimes(1);
  expect(inputSlot().position).toBe('absolute');
  await waitFor(() => expect(screen.queryByLabelText(/Chế độ Kael/)).toBeNull());
});

test('a written draft, or the welcome tour, keeps the composer open with the mode on screen without focus', async () => {
  const view = await render(<ChatComposer value="Vòi nước bị rỉ" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} />);
  expect(inputSlot().position).toBeUndefined();
  expect(screen.getByLabelText(/Chế độ Kael/)).toBeTruthy();
  await view.unmount();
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

test('a save that fails is reported even when it arrives late', async () => {
  jest.useFakeTimers();
  const view = await render(<ModeHarness />);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  await pass(horizonLayout.autonomyPicker.holdDuration);
  await view.rerender(<ModeHarness failed />);
  expect(screen.getByText('Chưa lưu được. Thử lại nhé.')).toBeTruthy();
  jest.useRealTimers();
});

test('a mode that could not be read is not reported as a failed save before any tap', async () => {
  await render(<ModeHarness failed />);
  expect(screen.queryByText('Chưa lưu được. Thử lại nhé.')).toBeNull();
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
  expect(screen.queryByText('Chưa lưu được. Thử lại nhé.')).toBeNull();
});

test('a next-message hint takes the place of the faint prompt without becoming part of the draft', async () => {
  const onChange = jest.fn();
  const onSubmit = jest.fn();
  const view = await render(<ChatComposer value="" onChange={onChange} onSubmit={onSubmit} suggestion="Tìm thợ sửa giúp tôi" />);
  const faint = () => screen.queryByTestId('composer-placeholder', { includeHiddenElements: true });
  expect(faint()?.props.children).toBe('Tìm thợ sửa giúp tôi');
  expect(screen.getByLabelText('Nhắn Kael').props.value).toBe('');
  expect(screen.queryByLabelText('Gửi')).toBeNull();
  await fireEvent(screen.getByLabelText('Nhắn Kael'), 'submitEditing');
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  await view.rerender(<ChatComposer value="T" onChange={onChange} onSubmit={onSubmit} suggestion="Tìm thợ sửa giúp tôi" />);
  expect(faint()).toBeNull();
  await view.rerender(<ChatComposer value="" onChange={onChange} onSubmit={onSubmit} suggestion={null} />);
  expect(faint()?.props.children).toBe('Bạn cần hỗ trợ việc gì?');
  await view.rerender(<ChatComposer value="" onChange={onChange} onSubmit={onSubmit} suggestion="Tìm thợ sửa giúp tôi" locked />);
  expect(faint()?.props.children).toBe('Bạn cần hỗ trợ việc gì?');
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

test('the field carries no line cap, because the phone measures its height within that cap', async () => {
  await render(<ChatComposer value={'Vòi nước bị rỉ từ hôm qua. '.repeat(8)} onChange={jest.fn()} onSubmit={jest.fn()} />);
  const field = screen.getByLabelText('Nhắn Kael');
  expect(field.props.multiline).toBe(true);
  expect(field.props.numberOfLines).toBeUndefined();
  expect(field.props.rows).toBeUndefined();
});

test('the mode chip is a full-size touch target around its smaller pill', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} autonomy={autonomy} holdOpen />);
  const target = screen.getByLabelText(/Chế độ Kael/).props.hitSlop;
  expect(horizonLayout.autonomyPicker.triggerHeight + target.top + target.bottom).toBeGreaterThanOrEqual(44);
});
