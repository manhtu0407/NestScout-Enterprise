import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';

import { horizonLayout } from '@/theme/layout';

import { SignatureSheet, type SignatureOutcome } from './signature-sheet';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

const start = Date.parse('2026-12-01T09:00:00.000Z');
const onSign = jest.fn();
const onClose = jest.fn();

function sheet(outcome: SignatureOutcome = 'awaiting', paymentPending = false) {
  return <SignatureSheet summary="Sửa vòi nước bị rò" deadline={start + 600_000} outcome={outcome} onSign={onSign} onClose={onClose}
    paymentPending={paymentPending} />;
}

const pad = () => screen.getByLabelText('Vùng ký tên');
const done = () => screen.getByRole('button', { name: 'Hoàn tất' });
const touch = (x: number, y: number) => ({ nativeEvent: { locationX: x, locationY: y } });

async function drawLine() {
  await fireEvent(pad(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 192 } } });
  await fireEvent(pad(), 'responderGrant', touch(32, 96));
  await fireEvent(pad(), 'responderMove', touch(160, 48));
  await fireEvent(pad(), 'responderMove', touch(288, 96));
  await fireEvent(pad(), 'responderRelease', touch(288, 96));
}

async function pass(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
}

beforeEach(() => {
  jest.useFakeTimers({ now: start });
  jest.clearAllMocks();
  onSign.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

test('the sheet names the job, counts down and says what kind of signature this is', async () => {
  await render(sheet());
  expect(screen.getByRole('header', { name: 'Ký xác nhận hoàn tất' })).toBeTruthy();
  expect(screen.getByText('Sửa vòi nước bị rò')).toBeTruthy();
  expect(screen.getByText('Công việc đã được thanh toán đủ.')).toBeTruthy();
  expect(screen.getByText('Xác nhận trong ứng dụng, không phải chữ ký số có chứng thực.')).toBeTruthy();
  expect(screen.getByText('Còn 10:00')).toBeTruthy();
  await pass(61_000);
  expect(screen.getByText('Còn 8:59')).toBeTruthy();
});

test('nothing can be sent until a line has been drawn, and a tap alone is not one', async () => {
  await render(sheet());
  expect(done()).toBeDisabled();
  await fireEvent(pad(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 192 } } });
  await fireEvent(pad(), 'responderGrant', touch(50, 50));
  await fireEvent(pad(), 'responderRelease', touch(50, 50));
  expect(done()).toBeDisabled();
  expect(screen.queryByText('Ký tại đây')).toBeNull();
  await drawLine();
  expect(done()).toBeEnabled();
});

test('checkout signature explains that payment follows and an expired window can be reopened', async () => {
  const view = await render(sheet('awaiting', true));
  expect(screen.getByText('Bạn có thể chọn cách thanh toán sau khi ký xác nhận.')).toBeTruthy();
  expect(screen.queryByText('Công việc đã được thanh toán đủ.')).toBeNull();
  await view.rerender(sheet('expired', true));
  expect(screen.getByText('Đã hết thời gian ký. Bạn có thể mở lại để ký xác nhận.')).toBeTruthy();
});

test('the pad keeps the finger even when the sheet asks for it back', async () => {
  await render(sheet());
  expect(pad().props.onStartShouldSetResponder()).toBe(true);
  expect(pad().props.onResponderTerminationRequest()).toBe(false);
});

test('clearing starts the drawing over', async () => {
  await render(sheet());
  await drawLine();
  await userEvent.press(screen.getByRole('button', { name: 'Vẽ lại' }));
  expect(screen.getByText('Ký tại đây')).toBeTruthy();
  expect(done()).toBeDisabled();
});

test('finishing sends the strokes scaled to the pad', async () => {
  await render(sheet());
  await drawLine();
  await userEvent.press(done());
  expect(onSign).toHaveBeenCalledTimes(1);
  expect(onSign).toHaveBeenCalledWith([[[100, 300], [500, 150], [900, 300]]]);
});

test('while saving, the drawing cannot be changed, sent twice or closed', async () => {
  let finish: () => void = () => undefined;
  onSign.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  await render(sheet());
  await drawLine();
  await userEvent.press(done());
  expect(screen.getByText('Đang lưu…')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Hoàn tất' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Vẽ lại' })).toBeDisabled();
  expect(pad().props.onStartShouldSetResponder()).toBe(false);
  await userEvent.press(screen.getByRole('button', { name: 'Đóng' }));
  await pass(1_000);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { finish(); });
});

test('a failed save keeps the drawing and can be sent again', async () => {
  onSign.mockRejectedValueOnce(new Error('offline'));
  await render(sheet());
  await drawLine();
  await userEvent.press(done());
  expect(screen.getByText('Chưa lưu được chữ ký. Vui lòng thử lại.')).toBeTruthy();
  expect(done()).toBeEnabled();
  await userEvent.press(done());
  expect(onSign).toHaveBeenCalledTimes(2);
  expect(onSign.mock.calls[1]).toEqual(onSign.mock.calls[0]);
});

test('closing leaves without signing', async () => {
  await render(sheet());
  await userEvent.press(screen.getByRole('button', { name: 'Đóng' }));
  await pass(1_000);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSign).not.toHaveBeenCalled();
});

test('a saved signature is shown as signed and the sheet leaves by itself', async () => {
  const view = await render(sheet());
  await view.rerender(sheet('signed'));
  expect(screen.getByText('Đã ký')).toBeTruthy();
  expect(screen.queryByLabelText('Vùng ký tên')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hoàn tất' })).toBeNull();
  await pass(horizonLayout.signatureSheet.signedHoldMs - 100);
  expect(onClose).not.toHaveBeenCalled();
  await pass(100);
  await pass(1_000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('when the time runs out the right to sign is gone and only closing is left', async () => {
  await render(sheet());
  await drawLine();
  await pass(600_000);
  expect(screen.getByText('Đã hết thời gian ký. Công việc đã đóng.')).toBeTruthy();
  expect(screen.queryByLabelText('Vùng ký tên')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hoàn tất' })).toBeNull();
  await userEvent.press(screen.getByRole('button', { name: 'Đóng' }));
  await pass(1_000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a window the server calls expired is shown as expired even with time on this clock', async () => {
  await render(sheet('expired'));
  expect(screen.getByText('Đã hết thời gian ký. Công việc đã đóng.')).toBeTruthy();
});

test('a signature already on its way when the time runs out waits for the server answer', async () => {
  onSign.mockReturnValue(new Promise<void>(() => undefined));
  await render(sheet());
  await drawLine();
  await userEvent.press(done());
  await pass(600_000);
  expect(screen.queryByText('Đã hết thời gian ký. Công việc đã đóng.')).toBeNull();
  expect(screen.getByText('Đang lưu…')).toBeTruthy();
});
