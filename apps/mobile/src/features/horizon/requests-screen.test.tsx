import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { RequestsScreen, type ServiceRequest } from './requests-screen';
import { listenForSwipes, swipe } from '@/testing/swipe';
import { requestStateImages, serviceIconImage } from './sidebar-icon-assets';

const awaiting: ServiceRequest = {
  id: 'request-1', service: 'electric', meta: 'Gửi 7 phút trước', title: 'Kiểm tra bình nóng lạnh', status: 'Chờ bạn nghiệm thu', stage: 'waiting', step: 5, nextAction: 'Xem kết quả thợ gửi và quyết định nghiệm thu.',
  description: 'Bình nóng lạnh rò điện', createdLabel: '7 phút trước', pendingSubmission: { id: 'submission-1', evidence: 'Đã thay gioăng và dây tiếp địa', jobVersion: 3 },
};

test('the initial description remains distinct from the selected visit', async () => {
  const request = { ...awaiting, description: 'Hẹn tối ngày 30/12', preferredVisitAt: '2027-01-02T11:00:00Z' };
  await render(<RequestsScreen requests={[request]} focusId={request.id} onBack={jest.fn()} />);
  expect(screen.getByText('Mô tả ban đầu')).toBeTruthy();
  expect(screen.getByText(request.description)).toBeTruthy();
  expect(screen.getByText(/02\/01/)).toBeTruthy();
});

test('a locked pricing proposal is visible with its unlock step and does not ask the Customer to decide', async () => {
  const pending: ServiceRequest = { ...awaiting, step: 0, status: 'Đề xuất giá đang tạm khoá', nextAction: 'Bật chia sẻ dữ liệu với Kael.',
    quoteCount: 1, unverifiedProposal: true, pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[pending]} onViewQuotes={jest.fn()} />);
  expect(screen.getByLabelText('Bước 1/6 · Đã gửi')).toBeTruthy();
  expect(screen.getByText('Đề xuất giá')).toBeTruthy();
  expect(screen.getByText('Bật chia sẻ dữ liệu với Kael.')).toBeTruthy();
  expect(screen.queryByText('Việc của bạn')).toBeNull();
});

test('only a request awaiting acceptance offers a direct way to its result and the decision panel', async () => {
  const onDecideSubmission = jest.fn().mockResolvedValue(undefined);
  const plain: ServiceRequest = { ...awaiting, id: 'request-3', title: 'Sửa quạt trần', pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[awaiting, plain]} onDecideSubmission={onDecideSubmission} onAskKael={jest.fn()} />);
  expect(screen.queryByLabelText('Xem kết quả và nghiệm thu Sửa quạt trần')).toBeNull();
  expect(screen.queryByLabelText('Nghiệm thu công việc')).toBeNull();
  expect(screen.getAllByText('Việc của bạn')).toHaveLength(1);
  await fireEvent.press(screen.getByLabelText('Xem kết quả và nghiệm thu Kiểm tra bình nóng lạnh'));
  expect(screen.getByText('Đã thay gioăng và dây tiếp địa')).toBeTruthy();
  expect(screen.getByLabelText('Nghiệm thu công việc')).toBeTruthy();
  expect(screen.queryByLabelText('Xem kết quả và nghiệm thu Kiểm tra bình nóng lạnh')).toBeNull();
});

test('a new price from the worker offers a direct way to read and decide it', async () => {
  const priced: ServiceRequest = { ...awaiting, stage: 'active', step: 4, status: 'Thợ gửi báo giá mới', awaitingScope: true, pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[priced]} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Đang làm, 1' }));
  expect(screen.getByText('Việc của bạn')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Xem báo giá mới của Kiểm tra bình nóng lạnh'));
  expect(screen.queryByLabelText('Xem báo giá mới của Kiểm tra bình nóng lạnh')).toBeNull();
});

test('a worker waiting to go on shows as the next step and opens the order from the card', async () => {
  const paused: ServiceRequest = { ...awaiting, stage: 'active', step: 4, status: 'Thợ xin làm tiếp', awaitingResume: true, pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[paused]} />);
  await fireEvent.press(screen.getByRole('tab', { name: 'Đang làm, 1' }));
  expect(screen.getByText('Việc của bạn')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Xem và đồng ý làm tiếp Kiểm tra bình nóng lạnh'));
  expect(screen.getByText('Thông tin yêu cầu')).toBeTruthy();
});

test('the progress bar names the current step and opens the full step list on its own', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[awaiting]} />);
  expect(screen.queryByText('Ghép thợ')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Bước 6/6 · Nghiệm thu'));
  expect(screen.getByText('Ghép thợ')).toBeTruthy();
  expect(screen.getByLabelText('Bước 6/6 · Nghiệm thu').props.accessibilityState).toMatchObject({ expanded: true });
  expect(screen.queryByText('Thông tin yêu cầu')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Bước 6/6 · Nghiệm thu'));
  expect(screen.queryByText('Ghép thợ')).toBeNull();
});

test('an order without a worker already shows its one order code, once', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...stuck, orderReference: 'NS-7K4M-9Q2D-3C5F' }]} />);
  expect(screen.queryByText('NS-7K4M-9Q2D-3C5F')).toBeNull();
  await fireEvent.press(screen.getByLabelText(`${stuck.title}, ${stuck.meta}, ${stuck.status}`));
  expect(screen.getAllByText('NS-7K4M-9Q2D-3C5F')).toHaveLength(1);
  expect(screen.getByText('Mã đơn')).toBeTruthy();
});

test('the current-status row of a request with no quotes yet shows the progress clock art', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} />);
  await fireEvent.press(screen.getByLabelText(`${stuck.title}, ${stuck.meta}, ${stuck.status}`));
  expect(screen.getByTestId('request-state-waiting').props.source).toBe(requestStateImages.waiting);
});

test('a finished order that is folded points to its payment and warranty', async () => {
  const done: ServiceRequest = { ...awaiting, stage: 'done', step: 6, status: 'Đã hoàn tất', pendingSubmission: undefined };
  const activity = { userId: 'user-1', financeEnabled: true, data: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] }, onRefresh: jest.fn() };
  await render(<RequestsScreen onBack={jest.fn()} requests={[done]} activity={activity} />);
  await fireEvent.press(screen.getByLabelText('Đã xong, 1'));
  expect(screen.getByText('Mở đơn để xem thanh toán và bảo hành.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`${done.title}, ${done.meta}, ${done.status}`));
  expect(screen.queryByText('Mở đơn để xem thanh toán và bảo hành.')).toBeNull();
});

test.each<[keyof typeof requestStateImages, Partial<ServiceRequest>]>([
  ['inspect', {}],
  ['quote', { step: 1, status: 'Có báo giá mới', quoteCount: 1, pendingSubmission: undefined }],
  ['quote', { step: 4, stage: 'active', status: 'Thợ gửi báo giá mới', awaitingScope: true, pendingSubmission: undefined }],
  ['inspect', { step: 4, stage: 'active', status: 'Thợ xin làm tiếp', awaitingResume: true, pendingSubmission: undefined }],
  ['waiting', { step: 0, status: 'Đề xuất giá đang tạm khoá', quoteCount: 1, unverifiedProposal: true, pendingSubmission: undefined }],
  ['done', { stage: 'done', step: 6, status: 'Đã hoàn tất', pendingSubmission: undefined }],
  ['cancelled', { stage: 'done', step: 0, status: 'Đã hủy yêu cầu', closed: 'cancelled', pendingSubmission: undefined }],
])('a request in the %s state shows only its own state art', async (state, patch) => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...awaiting, ...patch }]} focusId={awaiting.id} onDecideSubmission={jest.fn()} onViewQuotes={jest.fn()} />);
  expect(screen.getAllByTestId(/^request-state-/)).toHaveLength(1);
  expect(screen.getByTestId(`request-state-${state}`).props.source).toBe(requestStateImages[state]);
});

test('each request card shows the icon of its service', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[awaiting]} />);
  expect(screen.getByTestId('request-service-icon').props.source).toBe(serviceIconImage('electric'));
});

const stuck: ServiceRequest = {
  id: 'request-2', service: 'electric', meta: 'Gửi 1 giờ trước', title: 'Thay ổ cắm', status: 'Chưa có thợ phù hợp', stage: 'waiting', step: 3, nextAction: 'Chưa có thợ phù hợp với yêu cầu này.',
  description: 'Ổ cắm bị cháy', createdLabel: '1 giờ trước', dispatch: { canRetry: true, canCancel: true },
};
const activate = { nativeEvent: { actionName: 'activate' } };

test('a stuck request offers to invite workers again and to cancel, and shows the retry result', async () => {
  const onRetryDispatch = jest.fn().mockResolvedValue('Hiện chưa có thợ phù hợp để mời.');
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} onRetryDispatch={onRetryDispatch} onCancelRequest={jest.fn()} />);
  expect(screen.getByLabelText('Hủy yêu cầu Thay ổ cắm')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Thay ổ cắm'));
  expect(await screen.findByText('Hiện chưa có thợ phù hợp để mời.')).toBeTruthy();
});

test('the remaining retry budget is visible and a cooldown names the next allowed time and offers only to cancel', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...stuck, dispatch: { canRetry: true, canCancel: true, retriesLeft: 2 } }]} onRetryDispatch={jest.fn()} onCancelRequest={jest.fn()} />);
  expect(screen.getByText('Còn 2 lượt mời lại.')).toBeTruthy();
  await screen.unmount();
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...stuck, dispatch: { canRetry: false, canCancel: true, nextRetryAt: '2026-11-12T10:30:00.000Z' } }]} onRetryDispatch={jest.fn()} onCancelRequest={jest.fn()} />);
  expect(screen.getByText(/Bạn có thể mời thợ lại sau \d{2}:\d{2}\./)).toBeTruthy();
  expect(screen.queryByLabelText('Mời thợ lại cho Thay ổ cắm')).toBeNull();
  expect(screen.getByLabelText('Hủy yêu cầu Thay ổ cắm')).toBeTruthy();
});

test('a request that needs a service category offers the categories and not a retry', async () => {
  const onSetRequestService = jest.fn().mockResolvedValue(undefined);
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...stuck, dispatch: { canRetry: false, canCancel: true, canReclassify: true } }]} onRetryDispatch={jest.fn()} onSetRequestService={onSetRequestService} onCancelRequest={jest.fn()} />);
  expect(screen.queryByLabelText('Mời thợ lại cho Thay ổ cắm')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Chọn loại dịch vụ Điện cho Thay ổ cắm'));
  expect(onSetRequestService).toHaveBeenCalledWith(expect.objectContaining({ id: 'request-2' }), 'electric');
});

test('a request with no open action and a request without handlers show no dispatch controls', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[{ ...stuck, dispatch: { canRetry: false, canCancel: false } }]} onRetryDispatch={jest.fn()} onCancelRequest={jest.fn()} />);
  expect(screen.queryByLabelText(/Mời thợ lại|Hủy yêu cầu/)).toBeNull();
  await screen.unmount();
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} />);
  expect(screen.queryByLabelText(/Mời thợ lại|Hủy yêu cầu/)).toBeNull();
});

test('keeping the request after opening the cancel confirmation never cancels', async () => {
  const onCancelRequest = jest.fn().mockResolvedValue(undefined);
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} onRetryDispatch={jest.fn()} onCancelRequest={onCancelRequest} />);
  await fireEvent.press(screen.getByLabelText('Hủy yêu cầu Thay ổ cắm'));
  expect(screen.getByText('Trượt để hủy yêu cầu')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Giữ yêu cầu, không hủy'));
  expect(screen.queryByText('Trượt để hủy yêu cầu')).toBeNull();
  expect(screen.getByLabelText('Hủy yêu cầu Thay ổ cắm')).toBeTruthy();
  expect(onCancelRequest).not.toHaveBeenCalled();
});

test('a failed cancellation shows the reason and offers the slide again', async () => {
  const onCancelRequest = jest.fn().mockRejectedValueOnce(new Error('Thao tác này không khả dụng.')).mockResolvedValue(undefined);
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} onRetryDispatch={jest.fn()} onCancelRequest={onCancelRequest} />);
  await fireEvent.press(screen.getByLabelText('Hủy yêu cầu Thay ổ cắm'));
  await fireEvent(screen.getByLabelText('Xác nhận hủy yêu cầu Thay ổ cắm'), 'accessibilityAction', activate);
  expect(await screen.findByText('Chưa rõ kết quả. Kiểm tra trước khi thử lại.')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Xác nhận hủy yêu cầu Thay ổ cắm'), 'accessibilityAction', activate);
  await waitFor(() => expect(onCancelRequest).toHaveBeenCalledTimes(2));
});

test('a retry in flight cannot be sent twice', async () => {
  let finish: () => void = () => undefined;
  const onRetryDispatch = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} onRetryDispatch={onRetryDispatch} onCancelRequest={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Thay ổ cắm'));
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Thay ổ cắm'));
  expect(onRetryDispatch).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Đang mời…')).toBeTruthy();
  finish();
  await waitFor(() => expect(screen.queryByText('Đang mời…')).toBeNull());
});

test('a cancelled request reads as closed and offers no progress timeline', async () => {
  const cancelled: ServiceRequest = { ...stuck, status: 'Đã hủy yêu cầu', stage: 'done', step: 0, closed: 'cancelled', dispatch: undefined, nextAction: 'Bạn đã hủy yêu cầu này.' };
  await render(<RequestsScreen onBack={jest.fn()} requests={[cancelled]} focusId="request-2" onRetryDispatch={jest.fn()} onCancelRequest={jest.fn()} />);
  expect(screen.getByText('Đã hủy yêu cầu')).toBeTruthy();
  expect(screen.queryByLabelText(/^(Bước|Đủ) /)).toBeNull();
  expect(screen.queryByText('Ghép thợ')).toBeNull();
  expect(screen.queryByLabelText(/Mời thợ lại|Hủy yêu cầu/)).toBeNull();
});

test('swiping the list walks the status tabs, and a rightward swipe on the first tab goes back', async () => {
  const spy = listenForSwipes();
  const onBack = jest.fn();
  await render(<RequestsScreen onBack={onBack} requests={[awaiting]} />);
  const selected = () => screen.getAllByRole('tab').findIndex(tab => tab.props.accessibilityState.selected);
  const start = selected();
  await swipe(screen.getByTestId('requests-pages'), -120, 0);
  expect(selected()).toBe(start + 1);
  await swipe(screen.getByTestId('requests-pages'), 120, 0);
  expect(selected()).toBe(start);
  expect(onBack).not.toHaveBeenCalled();
  spy.mockRestore();
});
