import { render, renderHook, screen, waitFor } from '@testing-library/react-native';

import { readWorkerSettlements, type WorkerPayoutTransferStatus, type WorkerSettlement } from '@/features/shared';

import { describeSettlement, useWorkerSettlements, WorkerSettlements } from './worker-settlements';

jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readWorkerSettlements: jest.fn(),
}));

function settlement(overrides: Partial<WorkerSettlement> = {}): WorkerSettlement {
  return {
    jobId: 'job-1', requestId: 'request-1', status: 'closed', agreedMinor: 900000, currency: 'VND', customerSettled: true, payoutEnabled: true,
    createdAt: '2026-11-10T08:00:00.000Z', closedAt: '2026-11-11T08:00:00.000Z', payout: null, ...overrides,
  };
}

const payoutOf = (status: WorkerPayoutTransferStatus) => ({ status, amountMinor: 810000, feeMinor: 90000 });

beforeEach(() => jest.clearAllMocks());

test.each([
  ['awaiting_balance', { status: 'awaiting_balance' as const, customerSettled: false, closedAt: null }, 'Chờ khách', /Khách chưa thanh toán phần còn lại/],
  ['balance_failed', { status: 'balance_failed' as const, customerSettled: false, closedAt: null }, 'Cần xử lý', /Chưa có chi trả/],
  ['closed with payouts closed', { payoutEnabled: false }, 'Chưa mở', /chưa được NestScout bật nên chưa có tiền chuyển/],
  ['closed with payouts open', {}, 'Chờ chi trả', /sau thời gian chờ quy định/],
])('a %s settlement without a payout is described honestly', (_label, overrides, state, detail) => {
  const line = describeSettlement(settlement(overrides));
  expect(line.state).toBe(state);
  expect(line.detail).toMatch(detail);
  expect(line.done).toBe(false);
});

test.each([
  ['requested', 'Chờ duyệt', /chờ người vận hành thứ hai duyệt/],
  ['approved', 'Đã duyệt', /đang chờ gửi đi/],
  ['processing', 'Đang chuyển', /chưa có xác nhận\. Khoản này chưa được tính là đã nhận/],
  ['unknown', 'Đang đối soát', /chưa được tính là đã nhận/],
] as const)('a %s payout is never presented as received money', (status, state, detail) => {
  const line = describeSettlement(settlement({ payout: payoutOf(status) }));
  expect(line.state).toBe(state);
  expect(line.detail).toMatch(detail);
  expect(line.done).toBe(false);
});

test('only a succeeded payout is done and it states the amount and the fee', () => {
  const line = describeSettlement(settlement({ payout: payoutOf('succeeded') }));
  expect(line.done).toBe(true);
  expect(line.state).toBe('Đã chuyển');
  expect(line.detail).toContain('810.000');
  expect(line.detail).toContain('90.000');
});

test('the list renders one row per settlement', async () => {
  await render(<WorkerSettlements state={{ status: 'ready', items: [settlement(), settlement({ jobId: 'job-2', payout: payoutOf('succeeded') })] }} />);
  expect(screen.getByText('Chờ chi trả')).toBeTruthy();
  expect(screen.getByText('Đã chuyển')).toBeTruthy();
});

test('the hook reads settlements only when enabled for a signed-in Worker', async () => {
  jest.mocked(readWorkerSettlements).mockResolvedValue([settlement()]);
  const idle = await renderHook(() => useWorkerSettlements('worker-a', false));
  expect(idle.result.current).toEqual({ status: 'loading' });
  const signedOut = await renderHook(() => useWorkerSettlements(null, true));
  expect(signedOut.result.current).toEqual({ status: 'loading' });
  expect(readWorkerSettlements).not.toHaveBeenCalled();
  const active = await renderHook(() => useWorkerSettlements('worker-a', true));
  await waitFor(() => expect(active.result.current).toEqual({ status: 'ready', items: [settlement()] }));
  expect(readWorkerSettlements).toHaveBeenCalledWith('worker-a', expect.any(AbortSignal));
});

test('a failed read is an error state and never an empty list', async () => {
  jest.mocked(readWorkerSettlements).mockRejectedValue(new Error('offline'));
  const { result } = await renderHook(() => useWorkerSettlements('worker-a', true));
  await waitFor(() => expect(result.current).toEqual({ status: 'error' }));
});
