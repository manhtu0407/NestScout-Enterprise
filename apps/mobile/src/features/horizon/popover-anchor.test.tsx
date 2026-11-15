import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, Keyboard, StyleSheet, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { ChatHistory } from './chat-history';

afterEach(() => jest.restoreAllMocks());

const entries = [{ id: 'a', text: 'Sửa vòi nước' }];
type Measure = (callback: (x: number, y: number, width: number, height: number) => void) => void;

function place(y: number) {
  jest.spyOn(View.prototype as unknown as { measureInWindow: Measure }, 'measureInWindow').mockImplementation(callback => callback(300, y, 36, 36));
}

function keyboard(visible: boolean) {
  const listeners = new Map<string, () => void>();
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(visible);
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  const remove = jest.fn();
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: () => void) => {
    listeners.set(event, listener);
    return { remove };
  }) as unknown as typeof Keyboard.addListener);
  return { dismiss, remove, emit: (event: string) => listeners.get(event)?.() };
}

const frameSettle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
const menuStyle = () => StyleSheet.flatten(screen.getByTestId('chat-history-menu').props.style);

beforeEach(() => jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 }));

test('the history list waits for the keyboard to go and then sits against the button', async () => {
  const kb = keyboard(true);
  place(500);
  await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
  expect(kb.dismiss).toHaveBeenCalled();
  expect(screen.queryByText('GẦN ĐÂY')).toBeNull();
  place(770);
  await act(async () => { kb.emit('keyboardDidHide'); });
  await frameSettle();
  expect(menuStyle().bottom).toBe(844 - 770 + horizonLayout.chatHistory.anchorGap);
  expect(menuStyle().right).toBe(390 - 300 - 36);
});

test('a keyboard that never reports hiding does not leave the list unopened', async () => {
  keyboard(true);
  place(770);
  await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, horizonLayout.popoverAnchor.keyboardSettleTimeout + 100)); });
  expect(screen.getByText('GẦN ĐÂY')).toBeTruthy();
  expect(menuStyle().bottom).toBe(844 - 770 + horizonLayout.chatHistory.anchorGap);
});

test('the open list follows the button when the keyboard returns', async () => {
  const kb = keyboard(false);
  place(770);
  await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
  await frameSettle();
  expect(menuStyle().bottom).toBe(844 - 770 + horizonLayout.chatHistory.anchorGap);
  place(480);
  await act(async () => { kb.emit('keyboardDidShow'); });
  await frameSettle();
  expect(menuStyle().bottom).toBe(844 - 480 + horizonLayout.chatHistory.anchorGap);
});

test('closing releases the keyboard listeners and reopening measures again', async () => {
  const kb = keyboard(false);
  place(770);
  await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  for (let round = 0; round < 3; round += 1) {
    await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
    await frameSettle();
    expect(screen.getByText('GẦN ĐÂY')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Đóng lịch sử câu hỏi'));
    expect(screen.queryByText('GẦN ĐÂY')).toBeNull();
  }
  expect(kb.remove).toHaveBeenCalled();
});

test('unmounting while the keyboard is still going cancels the pending open', async () => {
  const kb = keyboard(true);
  place(770);
  const view = await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
  await view.unmount();
  expect(kb.remove).toHaveBeenCalled();
});

test('without a keyboard the list opens immediately and never touches the keyboard', async () => {
  const kb = keyboard(false);
  await render(<ChatHistory entries={entries} onPick={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Lịch sử câu hỏi'));
  expect(kb.dismiss).not.toHaveBeenCalled();
  expect(screen.getByText('GẦN ĐÂY')).toBeTruthy();
});
