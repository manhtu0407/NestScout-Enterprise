import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import {
  WorkflowError, approveServiceRefund, approveWorkerPayout, readFinanceExceptions, readPayableSettlements, readPendingWorkerPayouts, requestWorkerPayout,
  type FinanceException, type PayableSettlement, type PendingWorkerPayout,
} from '@/features/shared';

import { OperatorFinanceDeskScreen, OperatorFinanceDeskSection } from './operator-finance-desk';

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => ({ identity: 'verified', userId: 'operator-1', phase: 'client' }) }));
jest.mock('expo-crypto', () => {
  let issued = 0;
  return { randomUUID: jest.fn(() => `00000000-0000-4000-8000-${String(++issued).padStart(12, '0')}`) };
});
jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readFinanceExceptions: jest.fn(),
  readPendingWorkerPayouts: jest.fn(),
  readPayableSettlements: jest.fn(),
  approveServiceRefund: jest.fn(),
  approveWorkerPayout: jest.fn(),
  requestWorkerPayout: jest.fn(),
}));

const activate = { nativeEvent: { actionName: 'activate' } };
const now = new Date('2026-11-13T10:00:00.000Z');

const exception = (overrides: Partial<FinanceException> = {}): FinanceException => ({
  kind: 'refund_requested', subjectId: 'r1', intentId: 'i1', amountMinor: 50000, status: 'requested', createdAt: '2026-11-13T09:00:00.000Z', ...overrides,
});

const payout = (overrides: Partial<PendingWorkerPayout> = {}): PendingWorkerPayout => ({
  payoutId: 'p1', settlementId: 's1', jobId: 'j1', status: 'requested', grossMinor: 300000, feeMinor: 30000, amountMinor: 270000, requestedByMe: false,
  createdAt: '2026-11-13T09:00:00.000Z', ...overrides,
});

const settlement = (overrides: Partial<PayableSettlement> = {}): PayableSettlement => ({
  settlementId: 's1', jobId: 'j1', agreedMinor: 300000, clawbackMinor: 0, closedAt: '2026-11-10T09:00:00.000Z', eligibleAt: '2026-11-12T09:00:00.000Z',
  holdElapsed: true, openCase: false, payoutEnabled: true, ...overrides,
});

type Handlers = Partial<{ onApproveRefund: jest.Mock; onApprovePayout: jest.Mock; onRequestPayout: jest.Mock; onRefresh: jest.Mock }>;
type Data = Partial<{ exceptions: FinanceException[]; payouts: PendingWorkerPayout[]; settlements: PayableSettlement[]; loaded: boolean; failure: string | null }>;

function screenFor(data: Data = {}, handlers: Handlers = {}) {
  return <OperatorFinanceDeskScreen
    exceptions={data.exceptions ?? []} payouts={data.payouts ?? []} settlements={data.settlements ?? []} loaded={data.loaded ?? true} failure={data.failure ?? null}
    now={now} onBack={() => undefined} onRefresh={handlers.onRefresh ?? jest.fn()}
    onApproveRefund={handlers.onApproveRefund ?? jest.fn().mockResolvedValue(undefined)} onApprovePayout={handlers.onApprovePayout ?? jest.fn().mockResolvedValue(undefined)}
    onRequestPayout={handlers.onRequestPayout ?? jest.fn().mockResolvedValue(undefined)}
  />;
}

beforeEach(() => jest.clearAllMocks());

test('nothing to handle says so', async () => {
  await render(screenFor());
  expect(screen.getByText('Không có khoản nào cần xử lý')).toBeTruthy();
});

test('data that has not loaded says it is loading', async () => {
  await render(screenFor({ loaded: false }));
  expect(screen.getByText('Đang tải')).toBeTruthy();
});

test('a failed read explains the failure and offers a reload', async () => {
  const onRefresh = jest.fn();
  await render(screenFor({ loaded: false, failure: 'Bạn không thể thực hiện việc này với yêu cầu hiện tại.' }, { onRefresh }));
  expect(screen.getByText('Không mở được dữ liệu tài chính')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Tải lại'));
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test('a partial finance failure keeps available items and reports the missing data', async () => {
  await render(screenFor({ exceptions: [exception()], failure: 'Mạng không ổn định.' }));
  expect(screen.getByText('Không tải được một phần dữ liệu')).toBeTruthy();
  expect(screen.getByText('Hoàn tiền chờ duyệt')).toBeTruthy();
  expect(screen.queryByText('Không mở được dữ liệu tài chính')).toBeNull();
});

test('a requested refund is approved only after a slide confirmation', async () => {
  const onApproveRefund = jest.fn().mockResolvedValue(undefined);
  await render(screenFor({ exceptions: [exception()] }, { onApproveRefund }));
  expect(screen.getByText(/Người yêu cầu hoàn tiền không thể tự duyệt/)).toBeTruthy();
  expect(onApproveRefund).not.toHaveBeenCalled();
  await fireEvent(screen.getByLabelText('Duyệt hoàn tiền 50.000 ₫'), 'accessibilityAction', activate);
  await waitFor(() => expect(onApproveRefund).toHaveBeenCalledWith(expect.objectContaining({ subjectId: 'r1' })));
});

test('a refused refund approval shows a plain message and stays actionable', async () => {
  const onApproveRefund = jest.fn().mockRejectedValue(new WorkflowError('forbidden'));
  await render(screenFor({ exceptions: [exception()] }, { onApproveRefund }));
  await fireEvent(screen.getByLabelText('Duyệt hoàn tiền 50.000 ₫'), 'accessibilityAction', activate);
  await screen.findByText('Bạn không thể thực hiện việc này với yêu cầu hiện tại.');
  expect(screen.getByLabelText('Duyệt hoàn tiền 50.000 ₫')).toBeTruthy();
});

test.each([
  ['unmatched_payment', 'Khoản tiền chưa khớp với yêu cầu nào'],
  ['deposit_payment_failed', 'Thanh toán cọc không thành công, khách có thể thử lại'],
  ['paid_unconfirmed', 'Đã thu tiền nhưng chưa xác nhận đặt lịch'],
  ['balance_failed', 'Thu phần còn lại không thành công, cần xử lý'],
  ['refund_approved', 'Hoàn tiền đã duyệt, chờ nhà cung cấp thanh toán'],
  ['refund_processing', 'Hoàn tiền đang được nhà cung cấp xử lý'],
  ['refund_unknown', 'Chưa rõ kết quả hoàn tiền, cần đối soát'],
  ['refund_failed', 'Hoàn tiền thất bại'],
  ['worker_clawback_required', 'Hoàn tiền sau khi đã chi trả cho thợ, cần xử lý thu hồi'],
] as const)('a %s exception is shown for follow-up with no action', async (kind, label) => {
  await render(screenFor({ exceptions: [exception({ kind, subjectId: `x-${kind}` })] }));
  expect(screen.getByText(new RegExp(label))).toBeTruthy();
  expect(screen.getByText('Cần theo dõi và đối soát')).toBeTruthy();
  expect(screen.queryByLabelText(/Duyệt hoàn tiền/)).toBeNull();
});

test('a payout requested by someone else can be approved with a slide confirmation', async () => {
  const onApprovePayout = jest.fn().mockResolvedValue(undefined);
  await render(screenFor({ payouts: [payout()] }, { onApprovePayout }));
  expect(screen.getByText(/Chi trả 270\.000 ₫ · phí 30\.000 ₫/)).toBeTruthy();
  await fireEvent(screen.getByLabelText('Duyệt chi trả 270.000 ₫'), 'accessibilityAction', activate);
  await waitFor(() => expect(onApprovePayout).toHaveBeenCalledWith(expect.objectContaining({ payoutId: 'p1' })));
});

test('a payout the operator requested waits for a second approver and offers no approval', async () => {
  await render(screenFor({ payouts: [payout({ requestedByMe: true })] }));
  expect(screen.getByText(/Bạn đã yêu cầu khoản này, cần một người vận hành khác duyệt/)).toBeTruthy();
  expect(screen.queryByLabelText(/Duyệt chi trả/)).toBeNull();
});

test.each([
  ['approved', 'Đã duyệt, chờ nhà cung cấp chuyển tiền'],
  ['processing', 'Nhà cung cấp đang chuyển tiền'],
  ['unknown', 'Chưa rõ kết quả chuyển tiền, cần đối soát'],
] as const)('a %s payout is read-only and never reported as paid', async (status, label) => {
  await render(screenFor({ payouts: [payout({ status })] }));
  expect(screen.getByText(new RegExp(label))).toBeTruthy();
  expect(screen.queryByLabelText(/Duyệt chi trả/)).toBeNull();
  expect(screen.queryByText(/Đã chuyển tiền/)).toBeNull();
});

test('an eligible settlement needs a note before a payout can be requested', async () => {
  const onRequestPayout = jest.fn().mockResolvedValue(undefined);
  await render(screenFor({ settlements: [settlement()] }, { onRequestPayout }));
  const slide = () => screen.getByLabelText('Yêu cầu chi trả quyết toán 300.000 ₫');
  await fireEvent(slide(), 'accessibilityAction', activate);
  expect(onRequestPayout).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Ghi chú chi trả quyết toán 300.000 ₫'), 'Khách đã nghiệm thu');
  await fireEvent(slide(), 'accessibilityAction', activate);
  await waitFor(() => expect(onRequestPayout).toHaveBeenCalledWith(expect.objectContaining({ settlementId: 's1' }), 'Khách đã nghiệm thu'));
});

test('a settlement shows the refunds already deducted', async () => {
  await render(screenFor({ settlements: [settlement({ clawbackMinor: 20000 })] }));
  expect(screen.getByText(/Đã trừ hoàn tiền 20\.000 ₫, còn 280\.000 ₫ trước phí/)).toBeTruthy();
});

test.each([
  ['payouts are not enabled', settlement({ payoutEnabled: false }), 'Chi trả cho thợ chưa được NestScout bật.'],
  ['a case is still open', settlement({ openCase: true }), 'Còn hồ sơ khiếu nại hoặc bảo hành chưa giải quyết.'],
  ['the payout timing is not configured', settlement({ eligibleAt: null, holdElapsed: false }), 'Thời gian giữ tiền chưa được NestScout cấu hình.'],
  ['the hold has not elapsed', settlement({ holdElapsed: false, eligibleAt: '2026-11-13T13:10:00.000Z' }), 'Chưa hết thời gian giữ tiền. Đủ điều kiện sau khoảng 4 giờ.'],
])('no payout can be requested while %s', async (_label, item, message) => {
  await render(screenFor({ settlements: [item] }));
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByLabelText(/Yêu cầu chi trả/)).toBeNull();
});

test('an uncertain payout request is never reported as done', async () => {
  const onRequestPayout = jest.fn().mockRejectedValue(new Error('offline'));
  await render(screenFor({ settlements: [settlement()] }, { onRequestPayout }));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú chi trả quyết toán 300.000 ₫'), 'Ghi chú');
  await fireEvent(screen.getByLabelText('Yêu cầu chi trả quyết toán 300.000 ₫'), 'accessibilityAction', activate);
  await screen.findByText(/Chưa rõ thao tác đã hoàn tất chưa/);
});

describe('the connected section', () => {
  const signalOf = () => expect.any(AbortSignal);

  beforeEach(() => {
    jest.mocked(readFinanceExceptions).mockResolvedValue([]);
    jest.mocked(readPendingWorkerPayouts).mockResolvedValue([]);
    jest.mocked(readPayableSettlements).mockResolvedValue([]);
  });

  test('it reads all three lists and approves a refund then reloads', async () => {
    jest.mocked(readFinanceExceptions).mockResolvedValue([exception()]);
    jest.mocked(approveServiceRefund).mockResolvedValue(undefined);
    await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Duyệt hoàn tiền 50.000 ₫');
    expect(readPendingWorkerPayouts).toHaveBeenCalledWith('operator-1', signalOf());
    expect(readPayableSettlements).toHaveBeenCalledWith('operator-1', signalOf());
    await fireEvent(screen.getByLabelText('Duyệt hoàn tiền 50.000 ₫'), 'accessibilityAction', activate);
    await waitFor(() => expect(approveServiceRefund).toHaveBeenCalledWith('operator-1', 'r1', signalOf()));
    await waitFor(() => expect(readFinanceExceptions).toHaveBeenCalledTimes(2));
  });

  test('it approves a payout for the signed-in operator', async () => {
    jest.mocked(readPendingWorkerPayouts).mockResolvedValue([payout()]);
    jest.mocked(approveWorkerPayout).mockResolvedValue(undefined);
    await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Duyệt chi trả 270.000 ₫');
    await fireEvent(screen.getByLabelText('Duyệt chi trả 270.000 ₫'), 'accessibilityAction', activate);
    await waitFor(() => expect(approveWorkerPayout).toHaveBeenCalledWith('operator-1', 'p1', signalOf()));
  });

  test('a payout request reuses its key after an uncertain failure', async () => {
    jest.mocked(readPayableSettlements).mockResolvedValue([settlement()]);
    jest.mocked(requestWorkerPayout).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Ghi chú chi trả quyết toán 300.000 ₫');
    await fireEvent.changeText(screen.getByLabelText('Ghi chú chi trả quyết toán 300.000 ₫'), 'Khách đã nghiệm thu');
    await fireEvent(screen.getByLabelText('Yêu cầu chi trả quyết toán 300.000 ₫'), 'accessibilityAction', activate);
    await screen.findByText(/Chưa rõ thao tác đã hoàn tất chưa/);
    await fireEvent(screen.getByLabelText('Yêu cầu chi trả quyết toán 300.000 ₫'), 'accessibilityAction', activate);
    await waitFor(() => expect(requestWorkerPayout).toHaveBeenCalledTimes(2));
    const [first, second] = jest.mocked(requestWorkerPayout).mock.calls;
    expect(first?.[3]).toBe(second?.[3]);
    expect(first?.[2]).toBe('Khách đã nghiệm thu');
  });

  test('a stalled exception read does not hide a loaded payout or report an empty queue', async () => {
    jest.mocked(readFinanceExceptions).mockImplementation(() => new Promise(() => undefined));
    jest.mocked(readPendingWorkerPayouts).mockResolvedValue([payout()]);
    const view = await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Duyệt chi trả 270.000 ₫');
    expect(screen.getByText('Đang tải thêm dữ liệu')).toBeTruthy();
    expect(screen.getByText(/Đang tải: hoàn tiền và đối soát/)).toBeTruthy();
    expect(screen.queryByText('Không có khoản nào cần xử lý')).toBeNull();
    await view.unmount();
  });

  test('a refused read shows the failure with a reload', async () => {
    jest.mocked(readFinanceExceptions).mockRejectedValueOnce(new WorkflowError('forbidden'));
    jest.mocked(readPendingWorkerPayouts).mockResolvedValue([payout()]);
    await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByText('Không tải được một phần dữ liệu');
    expect(screen.getByText(/Không tải được: hoàn tiền và đối soát/)).toBeTruthy();
    expect(screen.getByLabelText('Duyệt chi trả 270.000 ₫')).toBeTruthy();
    expect(screen.queryByText('Không có khoản nào cần xử lý')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByLabelText('Tải lại dữ liệu tài chính')); });
    await waitFor(() => expect(screen.queryByText('Không tải được một phần dữ liệu')).toBeNull());
  });

  test('no finance list is reported empty when all three reads fail', async () => {
    jest.mocked(readFinanceExceptions).mockRejectedValue(new WorkflowError('forbidden'));
    jest.mocked(readPendingWorkerPayouts).mockRejectedValue(new WorkflowError('forbidden'));
    jest.mocked(readPayableSettlements).mockRejectedValue(new WorkflowError('forbidden'));
    await render(<OperatorFinanceDeskSection onBack={() => undefined} />);
    await screen.findByText('Không mở được dữ liệu tài chính');
    expect(screen.queryByText('Không có khoản nào cần xử lý')).toBeNull();
  });
});
