import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WorkflowError } from '@/features/shared';

import { BookingPanel, type DepositActions } from './booking-panel';
import type { BookingView, SettlementView } from './booking-views';

const terms = {
  id: 'intent-1', status: 'awaiting_provider', amount_minor: 180000, currency: 'VND' as const, expires_at: '2026-11-16T12:00:00.000Z', payable: false as const,
  consented: false, refund_terms_version: 'v1', refund_terms: 'Hoàn đủ nếu lịch hẹn không được xác nhận.', terms_hash: 'a'.repeat(64),
};

function booking(overrides: Partial<BookingView> = {}): BookingView {
  return {
    phase: 'awaiting_deposit_terms', holdId: 'hold-1', intentId: null, title: 'Thợ đang giữ lịch cho bạn', body: 'Chưa có khoản cọc nào.', action: 'prepare',
    agreedAmountMinor: 600000, depositMinor: null, collectedMinor: 0, refundRequestedMinor: 0, refundSucceededMinor: 0, holdExpiresAt: '2026-11-16T12:00:00.000Z', ...overrides,
  };
}

function actions(overrides: Partial<DepositActions> = {}): DepositActions {
  return {
    onPrepare: jest.fn().mockResolvedValue('intent-1'),
    onLoadTerms: jest.fn().mockResolvedValue(terms),
    onConsent: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const activate = { nativeEvent: { actionName: 'activate' } };

test('viewing the terms prepares the deposit once and shows what consent does and does not mean', async () => {
  const deposit = actions();
  await render(<BookingPanel booking={booking()} settlement={null} deposit={deposit} />);
  expect(screen.queryByText('Điều khoản đặt cọc')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Xem điều khoản đặt cọc'));
  await waitFor(() => expect(screen.getByText('Điều khoản đặt cọc')).toBeTruthy());
  expect(deposit.onPrepare).toHaveBeenCalledWith('hold-1');
  expect(deposit.onLoadTerms).toHaveBeenCalledWith('intent-1');
  expect(screen.getByText('Hoàn đủ nếu lịch hẹn không được xác nhận.')).toBeTruthy();
  expect(screen.getByText('Đồng ý điều khoản chưa phải là thanh toán và chưa xác nhận lịch hẹn.')).toBeTruthy();
  expect(deposit.onConsent).not.toHaveBeenCalled();
});

test('an existing intent is not prepared again and consent sends the exact terms hash', async () => {
  const deposit = actions();
  await render(<BookingPanel booking={booking({ phase: 'awaiting_consent', intentId: 'intent-1', action: 'consent' })} settlement={null} deposit={deposit} />);
  await fireEvent.press(screen.getByLabelText('Xem điều khoản đặt cọc'));
  await waitFor(() => expect(screen.getByLabelText('Đồng ý điều khoản đặt cọc')).toBeTruthy());
  expect(deposit.onPrepare).not.toHaveBeenCalled();
  await fireEvent(screen.getByLabelText('Đồng ý điều khoản đặt cọc'), 'accessibilityAction', activate);
  await waitFor(() => expect(deposit.onConsent).toHaveBeenCalledWith('intent-1', 'a'.repeat(64)));
});

test('a refused consent shows a definitive reason and never reports success', async () => {
  const deposit = actions({ onConsent: jest.fn().mockRejectedValue(new WorkflowError('unavailable')) });
  await render(<BookingPanel booking={booking({ phase: 'awaiting_consent', intentId: 'intent-1', action: 'consent' })} settlement={null} deposit={deposit} />);
  await fireEvent.press(screen.getByLabelText('Xem điều khoản đặt cọc'));
  await waitFor(() => expect(screen.getByLabelText('Đồng ý điều khoản đặt cọc')).toBeTruthy());
  await fireEvent(screen.getByLabelText('Đồng ý điều khoản đặt cọc'), 'accessibilityAction', activate);
  await waitFor(() => expect(screen.getByText('Việc này không còn khả dụng. Hãy làm mới danh sách để xem thông tin mới.')).toBeTruthy());
});

test('phases without an action render no button and a missing action handler hides the control', async () => {
  const waiting = booking({ phase: 'awaiting_payment', intentId: 'intent-1', action: null, title: 'Chờ khoản cọc được xác minh' });
  const { rerender } = await render(<BookingPanel booking={waiting} settlement={null} deposit={actions()} />);
  expect(screen.getByText('Chờ khoản cọc được xác minh')).toBeTruthy();
  expect(screen.queryByLabelText('Xem điều khoản đặt cọc')).toBeNull();
  await rerender(<BookingPanel booking={booking()} settlement={null} />);
  expect(screen.queryByLabelText('Xem điều khoản đặt cọc')).toBeNull();
});

test('the settlement block shows the open balance without any payment control', async () => {
  const settlement: SettlementView = {
    status: 'awaiting_balance', title: 'Chờ thanh toán phần còn lại', body: 'Phần còn lại chưa được xác minh là đã thanh toán.', agreedMinor: 600000,
    depositCreditMinor: 180000, balanceDueMinor: 420000, balanceCollectedMinor: 0, refundRequestedMinor: 0, refundSucceededMinor: 0,
  };
  await render(<BookingPanel booking={null} settlement={settlement} deposit={actions()} />);
  expect(screen.getByText('Chờ thanh toán phần còn lại')).toBeTruthy();
  expect(screen.getByText('420.000 ₫')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
