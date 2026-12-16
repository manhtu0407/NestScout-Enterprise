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
