import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { OrderReference } from './order-reference';

const reference = 'NS-ALWE-Q4P6-GMVU';
const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function stubClipboard(writeText: jest.Mock) {
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
}

afterEach(() => {
  jest.restoreAllMocks();
  if (original) Object.defineProperty(globalThis, 'navigator', original);
});

test('copy writes the exact reference and announces success', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const writeText = jest.fn().mockResolvedValue(undefined);
  stubClipboard(writeText);
  await render(<OrderReference reference={reference} language="vi" />);
  await fireEvent.press(screen.getByLabelText('Sao chép mã đơn'));
  expect(await screen.findByText('Đã sao chép mã đơn.')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(reference);
});

test('a denied clipboard falls back to selection guidance without claiming success', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  stubClipboard(jest.fn().mockRejectedValue(new Error('denied')));
  await render(<OrderReference reference={reference} language="vi" />);
  await fireEvent.press(screen.getByLabelText('Sao chép mã đơn'));
  expect(await screen.findByText('Hãy chọn mã đơn để sao chép.')).toBeTruthy();
  expect(screen.queryByText('Đã sao chép mã đơn.')).toBeNull();
});

test('a denied clipboard selects the reference text so it can be copied by hand', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  stubClipboard(jest.fn().mockRejectedValue(new Error('denied')));
  const selectNodeContents = jest.fn();
  const addRange = jest.fn();
  const removeAllRanges = jest.fn();
  Object.defineProperty(globalThis, 'document', { value: { createRange: () => ({ selectNodeContents }) }, configurable: true });
  Object.defineProperty(globalThis, 'getSelection', { value: () => ({ removeAllRanges, addRange }), configurable: true });
  try {
    await render(<OrderReference reference={reference} language="vi" />);
    await fireEvent.press(screen.getByLabelText('Sao chép mã đơn'));
    await screen.findByText('Hãy chọn mã đơn để sao chép.');
    expect(selectNodeContents).toHaveBeenCalledTimes(1);
    expect(removeAllRanges).toHaveBeenCalledTimes(1);
    expect(addRange).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'getSelection');
  }
});

test('the compact row keeps the whole reference and still copies it', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const writeText = jest.fn().mockResolvedValue(undefined);
  stubClipboard(writeText);
  await render(<OrderReference compact reference={reference} language="vi" />);
  expect(screen.getByText(reference).props.numberOfLines).toBeUndefined();
  await fireEvent.press(screen.getByLabelText('Sao chép mã đơn'));
  expect(await screen.findByText('Đã sao chép mã đơn.')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(reference);
});
