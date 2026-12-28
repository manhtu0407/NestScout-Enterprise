import { fireEvent, render, screen } from '@testing-library/react-native';

import { ConfirmationGestureScope } from './confirmation-gesture-scope';
import { sampleQuotes } from './content';
import { CommunityRoute, MeRoute, RequestsRoute, SectionRoute } from './horizon-scoped-routes';
import { KaelApprovalCard } from './kael-run-panels';
import { OperatorFinanceDeskScreen } from './operator-finance-desk';
import { QuotesScreen } from './quotes-screen';
import { RequestsScreen } from './requests-screen';
import { SlideToConfirm } from './slide-to-confirm';
import { sampleWorkerJobs } from './worker-jobs';
import { WorkerJobsScreen } from './worker-jobs-screen';

const mockSetOptions = jest.fn();
const mockNavigation = { setOptions: mockSetOptions };
jest.mock('expo-router', () => ({ useNavigation: () => mockNavigation }));
jest.mock('./horizon-entry', () => ({ HorizonRoute: () => null }));
jest.mock('./horizon-sections', () => ({ RequestsRoute: () => null, SectionRoute: () => null }));
jest.mock('./community-route', () => ({ CommunityRoute: () => null }));
jest.mock('./me-route', () => ({ MeRoute: () => null }));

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

test('a page that answers its own swipes keeps the system back gesture off, with or without a confirmation', async () => {
  const view = await render(<ConfirmationGestureScope ownsSwipe>{slider('Customer')}</ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  mockSetOptions.mockClear();
  await view.rerender(<ConfirmationGestureScope ownsSwipe>{slider('Customer', true)}</ConfirmationGestureScope>);
  expect(mockSetOptions).not.toHaveBeenCalledWith(options(undefined));
});

test('the Community and Me tabs answer their own swipes, so the system never starts a second page change under the finger', async () => {
  await render(<CommunityRoute />);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  mockSetOptions.mockClear();
  await render(<MeRoute />);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
});

test('pages opened on top keep the system back gesture', async () => {
  await render(<SectionRoute />);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await render(<RequestsRoute />);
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

test('fixture quote review remains visible but never locks the route for acceptance', async () => {
  await render(<ConfirmationGestureScope><QuotesScreen items={sampleQuotes.slice(1, 2)} onBack={jest.fn()} onDecide={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 2'));
  expect(screen.getByText('Chấp nhận đang khoá')).toBeTruthy();
  expect(screen.queryByLabelText(/Xác nhận chấp nhận báo giá/)).toBeNull();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await fireEvent.press(screen.getByLabelText('Quay lại, chưa chấp nhận'));
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('a fixture Worker invitation stays visible and blocked without locking its route', async () => {
  const perform = jest.fn();
  const view = await render(<ConfirmationGestureScope><WorkerJobsScreen initialStage="offer" jobs={sampleWorkerJobs.slice(0, 1)} perform={perform} onBack={jest.fn()} /></ConfirmationGestureScope>);
  expect(screen.getByLabelText('Nhận việc Sửa vòi nước bồn rửa').props.accessibilityState).toMatchObject({ disabled: true });
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await view.rerender(<ConfirmationGestureScope><WorkerJobsScreen initialStage="offer" jobs={[]} perform={perform} onBack={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
});

test('an active Customer cancellation confirmation locks the route then restores swipe-back on close', async () => {
  const request = {
    id: 'request-1', title: 'Outlet repair', service: 'electric' as const, meta: 'Sent today', status: 'Waiting for a worker', stage: 'waiting' as const,
    step: 3, nextAction: 'No worker has accepted yet.', description: 'Repair a burned outlet', createdLabel: 'Today',
    dispatch: { canRetry: false, canCancel: true },
  };
  const view = await render(<ConfirmationGestureScope><RequestsScreen requests={[request]} onBack={jest.fn()} onRetryDispatch={jest.fn()} onCancelRequest={jest.fn()} /></ConfirmationGestureScope>);
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await fireEvent.press(screen.getByLabelText('Hủy yêu cầu Outlet repair'));
  expect(screen.getByLabelText('Xác nhận hủy yêu cầu Outlet repair')).toBeTruthy();
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(false));
  await fireEvent.press(screen.getByLabelText('Giữ yêu cầu, không hủy'));
  expect(mockSetOptions).toHaveBeenLastCalledWith(options(undefined));
  await view.unmount();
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
