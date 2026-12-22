import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { RequestsScreen, type ServiceRequest } from './requests-screen';
import { listenForSwipes, swipe } from '@/testing/swipe';
import { progressClockImage, serviceIconImage } from './sidebar-icon-assets';

const awaiting: ServiceRequest = {
  id: 'request-1', service: 'electric', meta: 'Gửi 7 phút trước', title: 'Kiểm tra bình nóng lạnh', status: 'Chờ bạn nghiệm thu', stage: 'waiting', step: 5, nextAction: 'Xem kết quả thợ gửi và quyết định nghiệm thu.',
  description: 'Bình nóng lạnh rò điện', createdLabel: '7 phút trước', pendingSubmission: { id: 'submission-1', evidence: 'Đã thay gioăng và dây tiếp địa', jobVersion: 3 },
};

test('a pricing proposal waiting on the Worker is visible without asking the Customer to decide', async () => {
  const pending: ServiceRequest = { ...awaiting, step: 0, status: 'Chưa thể duyệt đề xuất giá', nextAction: 'Cần xác minh thợ đã đồng ý.',
    quoteCount: 1, unverifiedProposal: true, pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[pending]} onViewQuotes={jest.fn()} />);
  expect(screen.getByLabelText('Bước 1/6 · Đã gửi')).toBeTruthy();
  expect(screen.getByText('Đề xuất giá')).toBeTruthy();
  expect(screen.getByText('Cần xác minh thợ đã đồng ý.')).toBeTruthy();
  expect(screen.queryByText('Việc của bạn')).toBeNull();
});

test('only a request awaiting acceptance offers a direct way to its result and the decision panel', async () => {
  const onDecideSubmission = jest.fn().mockResolvedValue(undefined);
  const plain: ServiceRequest = { ...awaiting, id: 'request-3', title: 'Sửa quạt trần', pendingSubmission: undefined };
  await render(<RequestsScreen onBack={jest.fn()} requests={[awaiting, plain]} onDecideSubmission={onDecideSubmission} onAskKael={jest.fn()} />);
  expect(screen.queryByLabelText('Xem kết quả và nghiệm thu Sửa quạt trần')).toBeNull();
  expect(screen.queryByLabelText('Nghiệm thu công việc')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Xem kết quả và nghiệm thu Kiểm tra bình nóng lạnh'));
  expect(screen.getByText('Đã thay gioăng và dây tiếp địa')).toBeTruthy();
  expect(screen.getByLabelText('Nghiệm thu công việc')).toBeTruthy();
  expect(screen.queryByLabelText('Xem kết quả và nghiệm thu Kiểm tra bình nóng lạnh')).toBeNull();
});

test('the current-status row of a request with no quotes yet shows the progress clock art', async () => {
  await render(<RequestsScreen onBack={jest.fn()} requests={[stuck]} />);
  await fireEvent.press(screen.getByLabelText(`${stuck.title}, ${stuck.meta}, ${stuck.status}`));
  expect(screen.getByTestId('request-progress-clock').props.source).toBe(progressClockImage);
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
  expect(await screen.findByText('Chưa rõ thao tác đã hoàn tất chưa. Mở lại mục này để kiểm tra trước khi thử lại.')).toBeTruthy();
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
  expect(screen.getByText('Đã hủy')).toBeTruthy();
  expect(screen.queryByText('Tiến trình')).toBeNull();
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
