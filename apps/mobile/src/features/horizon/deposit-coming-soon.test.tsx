import { render, screen } from '@testing-library/react-native';

import { depositComingSoon } from './deposit-coming-soon';
import { toBookingView } from './booking-views';
import { RequestsScreen, type ServiceRequest } from './requests-screen';
import { SampleWorkerJobsScreen } from './sample-worker-jobs-screen';
import type { DepositActions } from './booking-panel';

const assigned: ServiceRequest = {
  id: 'request-1', icon: 'bolt', meta: 'Gửi 1 giờ trước', title: 'Thay ổ cắm', status: 'Thợ đang đến', stage: 'active', step: 4, nextAction: 'Thợ đang trên đường.',
  description: 'Ổ cắm bị cháy', createdLabel: '1 giờ trước',
  worker: { jobId: 'job-1', profileId: 'profile-1', name: 'Anh Minh', saved: false, rating: null, listed: true },
};

function depositSpies(): { actions: DepositActions; calls: jest.Mock[] } {
  const onPrepare = jest.fn(); const onLoadTerms = jest.fn(); const onConsent = jest.fn();
  return { actions: { onPrepare, onLoadTerms, onConsent }, calls: [onPrepare, onLoadTerms, onConsent] };
}

test('an assigned request tells the Customer the QR deposit is coming soon and offers no payment', async () => {
  const { actions, calls } = depositSpies();
  await render(<RequestsScreen onBack={jest.fn()} requests={[assigned]} focusId="request-1" deposit={actions} />);
  expect(screen.getByText(depositComingSoon.customer.title)).toBeTruthy();
  expect(screen.getByText(depositComingSoon.customer.hint)).toBeTruthy();
  expect(screen.getByText('Sắp ra mắt')).toBeTruthy();
  expect(screen.getByLabelText(`${depositComingSoon.customer.title}. Sắp ra mắt`)).toBeTruthy();
  expect(screen.queryByLabelText(/Xem điều khoản đặt cọc|Đồng ý điều khoản|Thanh toán|Chuyển khoản|Quét mã/i)).toBeNull();
  expect(screen.queryByRole('button', { name: /cọc|thanh toán|QR/i })).toBeNull();
  for (const call of calls) expect(call).not.toHaveBeenCalled();
});

test('unavailable booking and settlement reads are visible without implying a payment state', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[assigned]} focusId="request-1" bookingStatusUnavailable settlementStatusUnavailable />);
  expect(screen.getByText(/Không tải được trạng thái đặt lịch/)).toBeTruthy();
  expect(screen.getByText(/Không tải được trạng thái quyết toán/)).toBeTruthy();
  expect(screen.queryByText(depositComingSoon.customer.title)).toBeNull();
  expect(screen.getByText('Thợ đang đến')).toBeTruthy();
});

test('a known worker hold stays visible when booking status cannot be loaded', async () => {
  const bookingHold = { expiresAt: '2099-01-01T00:00:00.000Z', agreedAmountMinor: 500000, currency: 'VND' as const };
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...assigned, worker: undefined, bookingHold }]} focusId="request-1" bookingStatusUnavailable />);
  expect(screen.getByText('Thợ đã đồng ý giữ lịch')).toBeTruthy();
  expect(screen.getByText(/Chưa tải được trạng thái thanh toán/)).toBeTruthy();
  expect(screen.queryByText(/khoản thanh toán được xác minh/)).toBeNull();
});

test('the coming soon copy never claims a payment, a reservation or a confirmed booking', () => {
  for (const audience of ['customer', 'worker'] as const) {
    const text = `${depositComingSoon[audience].title} ${depositComingSoon[audience].hint}`;
    expect(text).toMatch(/sắp ra mắt/i);
    expect(text).not.toMatch(/đã thanh toán|đã đặt cọc|đã xác nhận|giữ chỗ thành công|đã giữ/i);
    expect(text).not.toMatch(/\d/);
  }
});

test('a request whose booking is awaiting payment keeps its own panel and does not also show coming soon', async () => {
  const view = toBookingView({
    phase: 'awaiting_payment', hold_id: 'hold-1', intent_id: 'intent-1', amount_minor: 500000, deposit_minor: 100000, collected_minor: 0,
    refund_requested_minor: 0, refund_succeeded_minor: 0, hold_expires_at: '2099-01-01T00:00:00.000Z',
    payment_failure_count: 0, last_payment_failure_at: null,
  } as Parameters<typeof toBookingView>[0], new Date('2026-11-17T00:00:00.000Z'));
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...assigned, booking: view }]} focusId="request-1" />);
  expect(screen.getByText('Chờ khoản cọc được xác minh')).toBeTruthy();
  expect(screen.queryByText('Sắp ra mắt')).toBeNull();
});

test('a closed, finished or unassigned request does not show the deposit notice', async () => {
  const cases: ServiceRequest[] = [
    { ...assigned, closed: 'cancelled' },
    { ...assigned, stage: 'done' },
    { ...assigned, worker: undefined, stage: 'waiting', step: 1 },
  ];
  for (const request of cases) {
    await render(<RequestsScreen onBack={jest.fn()} requests={[request]} focusId="request-1" />);
    expect(screen.queryByText('Sắp ra mắt')).toBeNull();
    await screen.unmount();
  }
});

test('an assigned job tells the Worker the deposit is coming soon and shows no QR action or paid state', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  expect(screen.getAllByText(depositComingSoon.worker.title).length).toBeGreaterThan(0);
  expect(screen.getAllByText(depositComingSoon.worker.hint).length).toBeGreaterThan(0);
  expect(screen.queryByLabelText(/Quét mã|Thanh toán|Xem điều khoản đặt cọc/i)).toBeNull();
  expect(screen.queryByText(/đã thanh toán|đã đặt cọc/i)).toBeNull();
});

test('a fixture invitation requires verified production pricing and shows no QR or paid state', async () => {
  await render(<SampleWorkerJobsScreen initialStage="offer" onBack={jest.fn()} />);
  expect(screen.queryByText(depositComingSoon.worker.title)).toBeNull();
  expect(screen.getAllByText(/Lời mời dùng giá thử nghiệm, chưa có nguồn giá production được xác minh/).length).toBeGreaterThan(0);
  expect(screen.getAllByText('Giá chưa xác minh').length).toBeGreaterThan(0);
  expect(screen.queryByText(/xác minh tiền/)).toBeNull();
});
