import type { CustomerBookingStatus, CustomerSettlementStatus } from '@/features/shared';

import { refundSummary, toBookingView, toSettlementView } from './booking-views';

const now = new Date('2026-11-16T10:00:00.000Z');

function booking(overrides: Partial<CustomerBookingStatus> = {}): CustomerBookingStatus {
  return {
    request_id: 'r1', hold_id: 'h1', hold_state: 'held', quote_version: 1, amount_minor: 600000, currency: 'VND',
    hold_expires_at: '2026-11-16T12:00:00.000Z', intent_id: null, intent_status: null, deposit_minor: null, consented_at: null,
    collected_minor: 0, refund_requested_minor: 0, refund_succeeded_minor: 0, phase: 'awaiting_deposit_terms',
    payment_failure_count: 0, last_payment_failure_at: null, ...overrides,
  };
}

test('a hold with no deposit terms offers the terms and claims neither payment nor booking', () => {
  const view = toBookingView(booking(), now);
  expect(view.action).toBe('prepare');
  expect(view.body).toMatch(/Chưa có khoản cọc nào/);
  expect(view.title).not.toBe('Lịch hẹn đã được xác nhận');
  expect(view.holdExpiresAt).toBe('2026-11-16T12:00:00.000Z');
});

test('a recorded failed payment is shown as failed, never as paid, confirmed or pending forever', () => {
  const one = toBookingView(booking({ phase: 'awaiting_payment', intent_id: 'i1', payment_failure_count: 1, last_payment_failure_at: '2026-11-16T09:30:00.000Z' }), now);
  expect(one.title).toBe('Thanh toán cọc chưa thành công');
  expect(one.body).toMatch(/một lần thanh toán chưa thành công \(gần nhất lúc 16:30 16\/11\/2026\)/);
  expect(one.body).toMatch(/Khoản cọc vẫn chưa được thu/);
  expect(one.body).toMatch(/lịch hẹn chưa được xác nhận/);
  expect(one.body).not.toMatch(/đã thanh toán|đã xác nhận lịch/i);
  expect(one.action).toBeNull();
  expect(one.collectedMinor).toBe(0);
  const several = toBookingView(booking({ phase: 'awaiting_payment', intent_id: 'i1', payment_failure_count: 3 }), now);
  expect(several.body).toMatch(/3 lần thanh toán chưa thành công/);
});

test('a failed attempt after a partial payment never claims that nothing was collected', () => {
  const view = toBookingView(booking({ phase: 'awaiting_payment', intent_id: 'i1', collected_minor: 100000, payment_failure_count: 1 }), now);
  expect(view.title).toBe('Thanh toán cọc chưa thành công');
  expect(view.body).toMatch(/Khoản đã thu được xác minh riêng/);
  expect(view.body).not.toMatch(/vẫn chưa được thu/);
  expect(view.collectedMinor).toBe(100000);
});

test('failure copy appears only while the deposit is still awaiting payment and never replaces other states', () => {
  const pending = toBookingView(booking({ phase: 'awaiting_payment', intent_id: 'i1' }), now);
  expect(pending.title).toBe('Chờ khoản cọc được xác minh');
  expect(pending.body).not.toMatch(/chưa thành công/);
  for (const phase of ['confirmed', 'confirming', 'payment_unconfirmed', 'hold_expired', 'hold_released', 'unwound', 'awaiting_consent', 'awaiting_deposit_terms'] as const) {
    const view = toBookingView(booking({ phase, intent_id: 'i1', payment_failure_count: 2 }), now);
    expect(view.title).not.toBe('Thanh toán cọc chưa thành công');
    if (['hold_expired', 'hold_released', 'unwound'].includes(phase)) continue;
    expect(view.body).not.toMatch(/chưa thành công/);
  }
  for (const phase of ['hold_expired', 'hold_released', 'unwound'] as const) {
    const view = toBookingView(booking({ phase, intent_id: 'i1', payment_failure_count: 2, last_payment_failure_at: '2026-11-16T09:30:00.000Z' }), now);
    expect(view.title).not.toBe('Thanh toán cọc chưa thành công');
    expect(view.body).toMatch(/Trước đó hệ thống đã ghi nhận 2 lần thanh toán chưa thành công \(gần nhất lúc 16:30 16\/11\/2026\)/);
    expect(view.body).not.toMatch(/Khoản cọc vẫn chưa được thu|đã thanh toán/);
  }
});

test('consent is offered only while the hold is live', () => {
  expect(toBookingView(booking({ phase: 'awaiting_consent', intent_id: 'i1' }), now).action).toBe('consent');
  expect(toBookingView(booking({ phase: 'awaiting_consent', intent_id: 'i1', hold_expires_at: '2026-11-16T09:59:00.000Z' }), now).action).toBeNull();
});

test('awaiting payment never offers a QR code or a transfer and says only verified money counts', () => {
  const view = toBookingView(booking({ phase: 'awaiting_payment', intent_id: 'i1', deposit_minor: 180000, consented_at: '2026-11-16T09:00:00.000Z' }), now);
  expect(view.action).toBeNull();
  expect(view.body).toMatch(/chưa kích hoạt mã QR/);
  expect(view.body).toMatch(/đừng chuyển tiền theo mã QR bên ngoài/);
  expect(view.collectedMinor).toBe(0);
  expect(view.agreedAmountMinor).toBe(600000);
  expect(view.depositMinor).toBe(180000);
});

test('only the confirmed phase says the appointment is confirmed', () => {
  const phases = ['awaiting_deposit_terms', 'awaiting_consent', 'awaiting_payment', 'payment_unconfirmed', 'confirming', 'hold_expired', 'hold_released', 'unwound'] as const;
  for (const phase of phases) expect(toBookingView(booking({ phase }), now).title).not.toBe('Lịch hẹn đã được xác nhận');
  expect(toBookingView(booking({ phase: 'confirmed', collected_minor: 180000 }), now).title).toBe('Lịch hẹn đã được xác nhận');
  expect(toBookingView(booking({ phase: 'confirmed' }), now).holdExpiresAt).toBeNull();
});

test('refund wording follows the amounts that were actually refunded', () => {
  expect(refundSummary(0, 0, 0)).toBeNull();
  expect(refundSummary(0, 0, 180000)).toMatch(/chưa có yêu cầu hoàn tiền/);
  expect(refundSummary(180000, 0, 180000)).toMatch(/chưa có khoản nào được hoàn/);
  expect(refundSummary(180000, 60000, 180000)).toMatch(/còn lại đang được xử lý/);
  expect(refundSummary(180000, 180000, 180000)).toMatch(/^Đã hoàn/);
  const view = toBookingView(booking({ phase: 'hold_expired', collected_minor: 180000, refund_requested_minor: 180000 }), now);
  expect(view.body).toMatch(/chưa có khoản nào được hoàn/);
});

function settlement(overrides: Partial<CustomerSettlementStatus> = {}): CustomerSettlementStatus {
  return {
    job_id: 'j1', request_id: 'r1', status: 'awaiting_balance', agreed_minor: 600000, deposit_credit_minor: 180000, balance_due_minor: 420000,
    balance_collected_minor: 0, currency: 'VND', refund_requested_minor: 0, refund_succeeded_minor: 0, payable: false, ...overrides,
  };
}

test('an open balance is never described as paid or settled', () => {
  const open = toSettlementView(settlement());
  expect(open.title).toBe('Chờ thanh toán phần còn lại');
  expect(open.body).toMatch(/chưa được xác minh là đã thanh toán/);
  expect(open.balanceDueMinor).toBe(420000);
  const failed = toSettlementView(settlement({ status: 'balance_failed' }));
  expect(failed.body).toMatch(/không có khoản nào được coi là đã thanh toán/);
  expect(toSettlementView(settlement({ status: 'closed', balance_collected_minor: 420000 })).title).toBe('Đã quyết toán');
});
