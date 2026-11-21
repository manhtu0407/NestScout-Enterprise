import { fireEvent, render, screen } from '@testing-library/react-native';

import { ConfirmationGestureScope } from './confirmation-gesture-scope';
import { sampleQuotes } from './content';
import { KaelApprovalCard } from './kael-run-panels';
import { OperatorFinanceDeskScreen } from './operator-finance-desk';
import { QuotesScreen } from './quotes-screen';
import { SlideToConfirm } from './slide-to-confirm';
import { sampleWorkerJobs } from './worker-jobs';
import { WorkerJobsScreen } from './worker-jobs-screen';

const mockSetOptions = jest.fn();
const mockNavigation = { setOptions: mockSetOptions };
jest.mock('expo-router', () => ({ useNavigation: () => mockNavigation }));

const slider = (label: string, disabled = false) => <SlideToConfirm key={label} label={label} accessibilityLabel={label} disabled={disabled} onConfirm={jest.fn()} />;
const options = (enabled: boolean | undefined) => ({ gestureEnabled: enabled, fullScreenGestureEnabled: enabled });

beforeEach(() => mockSetOptions.mockClear());

test('a route keeps native back gestures disabled until its final active slider is removed', async () => {
  const view = await render(<ConfirmationGestureScope>{slider('Customer')}{slider('Operator')}</ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  mockSetOptions.mockClear();
  await view.rerender(<ConfirmationGestureScope>{slider('Operator')}</ConfirmationGestureScope>);
  expect(mockSetOptions).not.toHaveBeenCalledWith(options(undefined));
  await view.rerender(<ConfirmationGestureScope>{slider('Operator', true)}</ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await view.rerender(<ConfirmationGestureScope>{slider('Worker')}</ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await view.unmount();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('a route with no active confirmation retains default navigation options', async () => {
  await render(<ConfirmationGestureScope>{slider('Kael', true)}</ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  expect(mockSetOptions).not.toHaveBeenCalledWith(options(false));
});

test('a real Kael approval card locks the route until it is replaced by reconciliation', async () => {
  const approval = { id: 'approval', task_id: 'task', tool: 'service_request_submit', summary: 'Gửi yêu cầu', details: {}, fingerprint: 'a'.repeat(64), kind: 'confirm' as const, expires_at: null };
  const view = await render(<ConfirmationGestureScope><KaelApprovalCard approval={approval} disabled={false} onDecide={jest.fn()} /></ConfirmationGestureScope>);
  expect(screen.getByLabelText('Xác nhận Gửi yêu cầu')).toBeTruthy();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await view.rerender(<ConfirmationGestureScope><KaelApprovalCard approval={{ ...approval, kind: 'reconcile' }} disabled={false} onDecide={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('customer quote review restores route gestures when the confirmation panel closes', async () => {
  await render(<ConfirmationGestureScope><QuotesScreen items={sampleQuotes.slice(1, 2)} onBack={jest.fn()} onDecide={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await fireEvent.press(screen.getByLabelText('Xem và chấp nhận báo giá phiên bản 2'));
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await fireEvent.press(screen.getByLabelText('Quay lại, chưa chấp nhận'));
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('a worker invitation locks its route until the invitation disappears', async () => {
  const perform = jest.fn();
  const view = await render(<ConfirmationGestureScope><WorkerJobsScreen initialStage="offer" jobs={sampleWorkerJobs.slice(0, 1)} perform={perform} onBack={jest.fn()} /></ConfirmationGestureScope>);
  expect(screen.getByLabelText('Nhận việc Sửa vòi nước bồn rửa')).toBeTruthy();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await view.rerender(<ConfirmationGestureScope><WorkerJobsScreen initialStage="offer" jobs={[]} perform={perform} onBack={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('an operator payout confirmation locks its route only while actionable', async () => {
  const payout = { payoutId: 'p1', settlementId: 's1', jobId: 'j1', status: 'requested' as const, grossMinor: 300000, feeMinor: 30000, amountMinor: 270000, requestedByMe: false, createdAt: '2026-11-13T09:00:00Z' };
  const actions = { onBack: jest.fn(), onRefresh: jest.fn(), onApproveRefund: jest.fn(), onApprovePayout: jest.fn().mockResolvedValue(undefined), onRequestPayout: jest.fn() };
  const view = await render(<ConfirmationGestureScope><OperatorFinanceDeskScreen exceptions={[]} payouts={[payout]} settlements={[]} loaded failure={null} now={new Date()} {...actions} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await fireEvent(screen.getByLabelText('Duyệt chi trả 270.000 ₫'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(actions.onApprovePayout).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});
