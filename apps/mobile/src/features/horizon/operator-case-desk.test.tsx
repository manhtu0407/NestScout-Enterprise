import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import {
  WorkflowError, claimOperatorServiceCase, escalateOperatorServiceCase, readOperatorCaseAudit, readOperatorServiceCases,
  releaseOperatorServiceCase, resolveOperatorServiceCase, type OperatorServiceCase,
} from '@/features/shared';

import { OperatorCaseDeskScreen, OperatorCaseDeskSection } from './operator-case-desk';

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => ({ identity: 'verified', userId: 'operator-1', phase: 'client' }) }));
jest.mock('expo-crypto', () => {
  let issued = 0;
  return { randomUUID: jest.fn(() => `00000000-0000-4000-8000-${String(++issued).padStart(12, '0')}`) };
});
jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readOperatorServiceCases: jest.fn(),
  readOperatorCaseAudit: jest.fn(),
  claimOperatorServiceCase: jest.fn(),
  releaseOperatorServiceCase: jest.fn(),
  escalateOperatorServiceCase: jest.fn(),
  resolveOperatorServiceCase: jest.fn(),
}));

const activate = { nativeEvent: { actionName: 'activate' } };
const now = new Date('2026-11-13T10:00:00.000Z');

function openCase(overrides: Partial<OperatorServiceCase> = {}): OperatorServiceCase {
  return {
    caseId: 'c1', jobId: 'j1', kind: 'dispute', reason: 'Vẫn còn rò nước', jobStage: 'submitted', openedAt: '2026-11-13T09:00:00.000Z', escalatedAt: null,
    claimedByMe: false, claimedByOther: false, claimExpiresAt: null, ...overrides,
  };
}

const mine = (overrides: Partial<OperatorServiceCase> = {}) => openCase({ claimedByMe: true, claimExpiresAt: '2026-11-13T10:20:00.000Z', ...overrides });

type Handlers = Partial<{ onClaim: jest.Mock; onRelease: jest.Mock; onEscalate: jest.Mock; onResolve: jest.Mock; onAudit: jest.Mock; onRefresh: jest.Mock }>;

function screenFor(cases: readonly OperatorServiceCase[], handlers: Handlers = {}, state: { loaded?: boolean; failure?: string | null } = {}) {
  return <OperatorCaseDeskScreen
    cases={cases} loaded={state.loaded ?? true} failure={state.failure ?? null} now={now} onBack={() => undefined} onRefresh={handlers.onRefresh ?? jest.fn()}
    onClaim={handlers.onClaim ?? jest.fn().mockResolvedValue(undefined)} onRelease={handlers.onRelease ?? jest.fn().mockResolvedValue(undefined)}
    onEscalate={handlers.onEscalate ?? jest.fn().mockResolvedValue(undefined)} onResolve={handlers.onResolve ?? jest.fn().mockResolvedValue(undefined)}
    onAudit={handlers.onAudit ?? jest.fn().mockResolvedValue([])}
  />;
}

beforeEach(() => jest.clearAllMocks());

test('an empty queue says nothing is waiting', async () => {
  await render(screenFor([]));
  expect(screen.getByText('Không có hồ sơ nào đang chờ')).toBeTruthy();
});

test('a queue that has not loaded says it is loading', async () => {
  await render(screenFor([], {}, { loaded: false }));
  expect(screen.getByText('Đang tải')).toBeTruthy();
});

test('a failed read explains the failure and offers a reload', async () => {
  const onRefresh = jest.fn();
  await render(screenFor([], { onRefresh }, { loaded: false, failure: 'Bạn không thể thực hiện việc này với yêu cầu hiện tại.' }));
  expect(screen.getByText('Không mở được hồ sơ')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Tải lại'));
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test('a background refresh failure keeps the loaded cases and says the list is stale', async () => {
  await render(screenFor([openCase()], {}, { failure: 'Mạng không ổn định.' }));
  expect(screen.getByText('Chưa cập nhật được')).toBeTruthy();
  expect(screen.getByLabelText('Nhận xử lý hồ sơ Vẫn còn rò nước')).toBeTruthy();
  expect(screen.queryByText('Không mở được hồ sơ')).toBeNull();
});

test('an unclaimed case can only be claimed and offers no resolution', async () => {
  const onClaim = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([openCase()], { onClaim }));
  expect(screen.queryByLabelText(/Xem lại kết quả/)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Nhận xử lý hồ sơ Vẫn còn rò nước'));
  await waitFor(() => expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'c1' })));
});

test('a case held by another operator shows when it can be taken over and offers no action', async () => {
  await render(screenFor([openCase({ claimedByOther: true, claimExpiresAt: '2026-11-13T10:15:00.000Z' })]));
  expect(screen.getByText(/Một người vận hành khác đang xử lý hồ sơ này\. Bạn có thể nhận lại sau khoảng 15 phút/)).toBeTruthy();
  expect(screen.queryByLabelText(/Nhận xử lý hồ sơ/)).toBeNull();
  expect(screen.queryByLabelText(/Trả lại hồ sơ/)).toBeNull();
});

test('an escalated case says only senior operators can handle it and hides the escalate action', async () => {
  await render(screenFor([mine({ escalatedAt: '2026-11-13T09:30:00.000Z' })]));
  expect(screen.getByText('Đã chuyển lên cấp cao')).toBeTruthy();
  expect(screen.queryByLabelText(/Chuyển cấp cao hồ sơ/)).toBeNull();
});

test('a claimed dispute offers only the dispute outcomes', async () => {
  await render(screenFor([mine()]));
  expect(screen.getByLabelText('Ghi nhận công việc đã hoàn thành')).toBeTruthy();
  expect(screen.getByLabelText('Yêu cầu thợ chỉnh sửa lại')).toBeTruthy();
  expect(screen.queryByLabelText('Ghi nhận đã xử lý bảo hành')).toBeNull();
  expect(screen.queryByLabelText('Không chấp nhận bảo hành')).toBeNull();
});

test('a claimed warranty case offers only the warranty outcomes', async () => {
  await render(screenFor([mine({ kind: 'aftercare' })]));
  expect(screen.getByLabelText('Ghi nhận đã xử lý bảo hành')).toBeTruthy();
  expect(screen.getByLabelText('Không chấp nhận bảo hành')).toBeTruthy();
  expect(screen.queryByLabelText('Yêu cầu thợ chỉnh sửa lại')).toBeNull();
});

test('a result cannot be reviewed before an outcome and a note exist', async () => {
  await render(screenFor([mine()]));
  const review = () => screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước');
  expect(review().props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(screen.getByLabelText('Yêu cầu thợ chỉnh sửa lại'));
  expect(review().props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Cần sửa lại mối nối');
  expect(review().props.accessibilityState).toMatchObject({ disabled: false });
});

test('a dispute resolution needs a slide confirmation and sends the outcome with no money', async () => {
  const onResolve = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine()], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Yêu cầu thợ chỉnh sửa lại'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Cần sửa lại mối nối');
  expect(screen.queryByLabelText('Số tiền giảm giá (₫, không bắt buộc)')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  expect(onResolve).not.toHaveBeenCalled();
  await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await waitFor(() => expect(onResolve).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'c1' }), { outcome: 'revision_requested', note: 'Cần sửa lại mối nối', refundMinor: 0, adjustmentMinor: 0 }));
});

test('accepting a dispute may carry a price adjustment and never a refund', async () => {
  const onResolve = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine()], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Ghi nhận công việc đã hoàn thành'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Chấp nhận có giảm giá');
  await fireEvent.changeText(screen.getByLabelText('Số tiền giảm giá (₫, không bắt buộc)'), '50000');
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await waitFor(() => expect(onResolve).toHaveBeenCalledWith(expect.anything(), { outcome: 'accepted', note: 'Chấp nhận có giảm giá', refundMinor: 0, adjustmentMinor: 50000 }));
});

test('resolving a warranty case may carry a refund request and never an adjustment', async () => {
  const onResolve = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine({ kind: 'aftercare', jobStage: 'completed' })], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Ghi nhận đã xử lý bảo hành'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Hoàn một phần');
  await fireEvent.changeText(screen.getByLabelText('Số tiền hoàn lại (₫, không bắt buộc)'), '20000');
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  expect(screen.getByText(/20\.000 ₫\. Kết quả được gửi cho khách, không thể hoàn tác\. Tiền chỉ được ghi nhận khi nhà cung cấp thanh toán xác nhận/)).toBeTruthy();
  await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await waitFor(() => expect(onResolve).toHaveBeenCalledWith(expect.anything(), { outcome: 'resolved', note: 'Hoàn một phần', refundMinor: 20000, adjustmentMinor: 0 }));
});

test('declining a warranty case shows no money field', async () => {
  await render(screenFor([mine({ kind: 'aftercare' })]));
  await fireEvent.press(screen.getByLabelText('Không chấp nhận bảo hành'));
  expect(screen.queryByLabelText(/Số tiền/)).toBeNull();
});

test('an amount that is not whole dong blocks the review', async () => {
  await render(screenFor([mine({ kind: 'aftercare' })]));
  await fireEvent.press(screen.getByLabelText('Ghi nhận đã xử lý bảo hành'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Hoàn');
  await fireEvent.changeText(screen.getByLabelText('Số tiền hoàn lại (₫, không bắt buộc)'), '12,5');
  expect(screen.getByText('Nhập số nguyên đồng, không có dấu cách hoặc ký tự khác.')).toBeTruthy();
  expect(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước').props.accessibilityState).toMatchObject({ disabled: true });
});

test('going back from the review sends nothing', async () => {
  const onResolve = jest.fn();
  await render(screenFor([mine()], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Yêu cầu thợ chỉnh sửa lại'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'ok');
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  await fireEvent.press(screen.getByLabelText('Chưa ghi nhận kết quả'));
  expect(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước')).toBeTruthy();
  expect(onResolve).not.toHaveBeenCalled();
});

test('a refused resolution shows a plain message and leaves the case actionable', async () => {
  const onResolve = jest.fn().mockRejectedValue(new WorkflowError('forbidden'));
  await render(screenFor([mine({ kind: 'aftercare' })], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Ghi nhận đã xử lý bảo hành'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Hoàn');
  await fireEvent.changeText(screen.getByLabelText('Số tiền hoàn lại (₫, không bắt buộc)'), '20000');
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await screen.findByText('Bạn không thể thực hiện việc này với yêu cầu hiện tại.');
  expect(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước')).toBeTruthy();
});

test('an uncertain result is never reported as done', async () => {
  const onResolve = jest.fn().mockRejectedValue(new Error('offline'));
  await render(screenFor([mine()], { onResolve }));
  await fireEvent.press(screen.getByLabelText('Yêu cầu thợ chỉnh sửa lại'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'ok');
  await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
  await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await screen.findByText(/Chưa rõ thao tác đã hoàn tất chưa/);
});

test('escalation needs a note and a slide confirmation', async () => {
  const onEscalate = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine()], { onEscalate }));
  await fireEvent.press(screen.getByLabelText('Chuyển cấp cao hồ sơ Vẫn còn rò nước'));
  await fireEvent(screen.getByLabelText('Xác nhận chuyển cấp cao hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  expect(onEscalate).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Cần quản lý quyết định');
  await fireEvent(screen.getByLabelText('Xác nhận chuyển cấp cao hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await waitFor(() => expect(onEscalate).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'c1' }), 'Cần quản lý quyết định'));
});

test('an escalation note longer than the server accepts cannot be confirmed', async () => {
  const onEscalate = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine()], { onEscalate }));
  await fireEvent.press(screen.getByLabelText('Chuyển cấp cao hồ sơ Vẫn còn rò nước'));
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'x'.repeat(501));
  await fireEvent(screen.getByLabelText('Xác nhận chuyển cấp cao hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  expect(onEscalate).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'x'.repeat(500));
  await fireEvent(screen.getByLabelText('Xác nhận chuyển cấp cao hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
  await waitFor(() => expect(onEscalate).toHaveBeenCalledTimes(1));
});

test('a claimed case can be returned to the queue', async () => {
  const onRelease = jest.fn().mockResolvedValue(undefined);
  await render(screenFor([mine()], { onRelease }));
  await fireEvent.press(screen.getByLabelText('Trả lại hồ sơ Vẫn còn rò nước'));
  await waitFor(() => expect(onRelease).toHaveBeenCalledWith(expect.objectContaining({ caseId: 'c1' })));
});

test('the audit trail is loaded on demand and can be hidden again', async () => {
  const onAudit = jest.fn().mockResolvedValue([
    { event: 'opened', actorId: 'customer-1', detail: {}, createdAt: '2026-11-13T09:00:00.000Z' },
    { event: 'refund_requested', actorId: 'operator-1', detail: { amount_minor: 20000 }, createdAt: '2026-11-13T09:50:00.000Z' },
  ]);
  await render(screenFor([openCase()], { onAudit }));
  expect(onAudit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Xem nhật ký hồ sơ Vẫn còn rò nước'));
  await screen.findByText('Hồ sơ được mở');
  expect(screen.getByText(/Ghi nhận yêu cầu hoàn tiền · 20\.000 ₫/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Ẩn nhật ký hồ sơ Vẫn còn rò nước'));
  expect(screen.queryByText('Hồ sơ được mở')).toBeNull();
});

test('a failed audit read shows a message instead of an empty trail', async () => {
  const onAudit = jest.fn().mockRejectedValue(new WorkflowError('forbidden'));
  await render(screenFor([openCase()], { onAudit }));
  await fireEvent.press(screen.getByLabelText('Xem nhật ký hồ sơ Vẫn còn rò nước'));
  await screen.findByText('Bạn không thể thực hiện việc này với yêu cầu hiện tại.');
  expect(screen.queryByText('Chưa có nhật ký')).toBeNull();
});

describe('the connected section', () => {
  const signalOf = () => expect.any(AbortSignal);

  test('it reads the queue and claims with a stable key that is reused after a failure', async () => {
    jest.mocked(readOperatorServiceCases).mockResolvedValue([openCase()]);
    jest.mocked(claimOperatorServiceCase).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    await render(<OperatorCaseDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Nhận xử lý hồ sơ Vẫn còn rò nước');
    await fireEvent.press(screen.getByLabelText('Nhận xử lý hồ sơ Vẫn còn rò nước'));
    await screen.findByText(/Chưa rõ thao tác đã hoàn tất chưa/);
    await fireEvent.press(screen.getByLabelText('Nhận xử lý hồ sơ Vẫn còn rò nước'));
    await waitFor(() => expect(claimOperatorServiceCase).toHaveBeenCalledTimes(2));
    const [first, second] = jest.mocked(claimOperatorServiceCase).mock.calls;
    expect(first?.[2]).toBe(second?.[2]);
    expect(claimOperatorServiceCase).toHaveBeenLastCalledWith('operator-1', 'c1', expect.any(String), signalOf());
    await waitFor(() => expect(readOperatorServiceCases).toHaveBeenCalledTimes(2));
  });

  test('a resolution uses a fresh key for different content and the same key for a retry', async () => {
    jest.mocked(readOperatorServiceCases).mockResolvedValue([mine({ kind: 'aftercare' })]);
    jest.mocked(resolveOperatorServiceCase).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    await render(<OperatorCaseDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Ghi nhận đã xử lý bảo hành');
    await fireEvent.press(screen.getByLabelText('Ghi nhận đã xử lý bảo hành'));
    await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Hoàn');
    await fireEvent.press(screen.getByLabelText('Xem lại kết quả hồ sơ Vẫn còn rò nước'));
    await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
    await screen.findByText(/Chưa rõ thao tác đã hoàn tất chưa/);
    await fireEvent(screen.getByLabelText('Xác nhận kết quả hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
    await waitFor(() => expect(resolveOperatorServiceCase).toHaveBeenCalledTimes(2));
    const [first, second] = jest.mocked(resolveOperatorServiceCase).mock.calls;
    expect(first?.[3]).toBe(second?.[3]);
    expect(first?.[2]).toEqual({ outcome: 'resolved', note: 'Hoàn', refundMinor: 0, adjustmentMinor: 0 });
  });

  test('release, escalate and audit call the repository for the signed-in operator', async () => {
    jest.mocked(readOperatorServiceCases).mockResolvedValue([mine()]);
    jest.mocked(releaseOperatorServiceCase).mockResolvedValue(undefined);
    jest.mocked(escalateOperatorServiceCase).mockResolvedValue(undefined);
    jest.mocked(readOperatorCaseAudit).mockResolvedValue([]);
    await render(<OperatorCaseDeskSection onBack={() => undefined} />);
    await screen.findByLabelText('Trả lại hồ sơ Vẫn còn rò nước');
    await fireEvent.press(screen.getByLabelText('Xem nhật ký hồ sơ Vẫn còn rò nước'));
    await waitFor(() => expect(readOperatorCaseAudit).toHaveBeenCalledWith('operator-1', 'c1', signalOf()));
    await fireEvent.press(screen.getByLabelText('Chuyển cấp cao hồ sơ Vẫn còn rò nước'));
    await fireEvent.changeText(screen.getByLabelText('Ghi chú xử lý hồ sơ Vẫn còn rò nước'), 'Cấp cao');
    await fireEvent(screen.getByLabelText('Xác nhận chuyển cấp cao hồ sơ Vẫn còn rò nước'), 'accessibilityAction', activate);
    await waitFor(() => expect(escalateOperatorServiceCase).toHaveBeenCalledWith('operator-1', 'c1', 'Cấp cao', expect.any(String), signalOf()));
    await fireEvent.press(screen.getByLabelText('Trả lại hồ sơ Vẫn còn rò nước'));
    await waitFor(() => expect(releaseOperatorServiceCase).toHaveBeenCalledWith('operator-1', 'c1', signalOf()));
  });

  test('a refused queue read shows the failure with a reload', async () => {
    jest.mocked(readOperatorServiceCases).mockRejectedValue(new WorkflowError('forbidden'));
    await render(<OperatorCaseDeskSection onBack={() => undefined} />);
    await screen.findByText('Không mở được hồ sơ');
    jest.mocked(readOperatorServiceCases).mockResolvedValue([]);
    await act(async () => { fireEvent.press(screen.getByLabelText('Tải lại')); });
    await screen.findByText('Không có hồ sơ nào đang chờ');
  });
});
