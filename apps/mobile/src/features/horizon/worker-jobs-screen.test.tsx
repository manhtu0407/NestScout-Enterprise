import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WorkflowError } from '@/features/shared';

import { SampleWorkerJobsScreen } from './sample-worker-jobs-screen';
import { sampleWorkerBadges, sampleWorkerJobs, workerBadgesFor, workerJobStageForSidebarId, workerJobStages, type WorkerPerform } from './worker-jobs';
import { WorkerJobsScreen } from './worker-jobs-screen';

const offerJob = 'Sửa vòi nước bồn rửa';
const assignedJob = 'Sửa ống thoát nước nhà tắm';
const activeJob = 'Thay ổ khoá cửa chính';
const pausedJob = 'Sơn lại tường phòng ngủ';
const correctionJob = 'Máy lạnh không mát';

test('every worker sidebar entry in the work group opens its own stage', () => {
  expect(workerJobStageForSidebarId('worker-offers')).toBe('offer');
  expect(workerJobStageForSidebarId('worker-assigned')).toBe('assigned');
  expect(workerJobStageForSidebarId('worker-active')).toBe('active');
  expect(workerJobStageForSidebarId('worker-review')).toBe('review');
  expect(workerJobStageForSidebarId('worker-history')).toBe('done');
  expect(workerJobStageForSidebarId('worker-quotes')).toBeNull();
  expect(workerJobStageForSidebarId('worker-earnings')).toBeNull();
});

test('sidebar badges follow the sample jobs that need the worker to act', () => {
  expect(sampleWorkerBadges['worker-offers']).toBe(sampleWorkerJobs.filter(job => job.stage === 'offer').length);
  expect(sampleWorkerBadges['worker-assigned']).toBe(sampleWorkerJobs.filter(job => job.stage === 'assigned').length);
  expect(sampleWorkerBadges['worker-review']).toBe(1);
});

test('the tabs show the number of sample jobs per stage and open on the requested one', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  for (const info of workerJobStages) {
    const count = sampleWorkerJobs.filter(job => job.stage === info.stage).length;
    expect(screen.getByLabelText([info.label, String(count), info.note].filter(Boolean).join(', '))).toBeTruthy();
  }
  expect(screen.getByLabelText('Đã nhận, 2').props.accessibilityState.selected).toBe(true);
  expect(screen.getByText('Bước 2/3 · Đang đến')).toBeTruthy();
});

test('the deposit tab stays visible and is marked as coming soon', async () => {
  await render(<WorkerJobsScreen initialStage="offer" jobs={[]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByLabelText('Chờ khách cọc, 0, Sắp ra mắt')).toBeTruthy();
  expect(screen.getByText('Sắp ra mắt')).toBeTruthy();
});

test('a stage without jobs says so instead of showing an empty list', async () => {
  await render(<WorkerJobsScreen initialStage="offer" jobs={[]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText('Chưa có lời mời nhận việc')).toBeTruthy();
});

test('a fixture invitation withholds its price and offers no way to quote', async () => {
  await render(<SampleWorkerJobsScreen initialStage="offer" onBack={jest.fn()} />);
  expect(screen.getAllByText('Giá chưa xác minh')).toHaveLength(5);
  expect(screen.queryByLabelText(/báo giá/i)).toBeNull();
  expect(screen.queryByPlaceholderText(/giá/i)).toBeNull();
});

test('sample invitation acceptance stays disabled and cannot fabricate an assignment', async () => {
  await render(<SampleWorkerJobsScreen initialStage="offer" onBack={jest.fn()} />);
  const accept = screen.getByLabelText(`Nhận việc ${offerJob}`);
  expect(accept.props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent(accept, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(screen.queryByText('Đã nhận việc. Xem trong mục Đã nhận.')).toBeNull();
  expect(screen.getByLabelText('Đã nhận, 2')).toBeTruthy();
});

test('declining an invitation removes it from the list', async () => {
  await render(<SampleWorkerJobsScreen initialStage="offer" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Từ chối ${offerJob}`));
  await waitFor(() => expect(screen.getByText('Đã từ chối lời mời này.')).toBeTruthy());
  expect(screen.queryByText(offerJob)).toBeNull();
  expect(screen.getByLabelText('Việc mới, 4')).toBeTruthy();
});

test('an assigned job goes through the journey and then starts work', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Đã đến nơi, ${assignedJob}`));
  await waitFor(() => expect(screen.getByText('Đã cập nhật: Đã đến nơi.')).toBeTruthy());
  await fireEvent.press(screen.getByLabelText(`Bắt đầu làm, ${assignedJob}`));
  await waitFor(() => expect(screen.getByLabelText('Đã nhận, 1')).toBeTruthy());
  expect(screen.getByLabelText('Đang làm, 3')).toBeTruthy();
});

test('reporting a delay asks for details and is recorded once without promising a fee or schedule change', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Báo chậm ${assignedJob}`));
  await fireEvent.press(screen.getByLabelText('Gửi: Báo chậm'));
  expect(screen.getByText('Hãy ghi rõ nội dung cần báo.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Nội dung báo'), 'Kẹt xe, đến trễ khoảng 15 phút');
  await fireEvent.press(screen.getByLabelText('Gửi: Báo chậm'));
  await waitFor(() => expect(screen.getByText('Đã ghi nhận báo chậm. Không có khoản phí hay thay đổi lịch tự động.')).toBeTruthy());
  expect(screen.getByLabelText(`Báo chậm ${assignedJob}`).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByText('Đã báo chậm')).toBeTruthy();
});

test('pausing needs the customer to agree before work continues', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Tạm dừng ${activeJob}`));
  await fireEvent.press(screen.getByLabelText(`Tạm dừng thông thường ${activeJob}`));
  await waitFor(() => expect(screen.getByLabelText(`Xin làm tiếp ${activeJob}`)).toBeTruthy());
  await fireEvent.press(screen.getByLabelText(`Xin làm tiếp ${activeJob}`));
  await waitFor(() => expect(screen.getByText('Đã gửi yêu cầu làm tiếp. Chờ khách đồng ý.')).toBeTruthy());
  expect(screen.getByLabelText(`Chờ khách đồng ý ${activeJob}`).props.accessibilityState.disabled).toBe(true);
});

test('a safety pause is final and offers no way to resume', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Tạm dừng ${activeJob}`));
  await fireEvent.press(screen.getByLabelText(`Tạm dừng vì an toàn ${activeJob}`));
  await waitFor(() => expect(screen.getByLabelText(`Không thể làm tiếp ${activeJob}`)).toBeTruthy());
  expect(screen.queryByLabelText(`Xin làm tiếp ${activeJob}`)).toBeNull();
});

test('a paused job cannot be submitted until work resumes', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  expect(screen.getByText('Việc đang tạm dừng. Cần khách đồng ý thì mới làm tiếp.')).toBeTruthy();
  expect(screen.queryByLabelText(`Nộp kết quả ${pausedJob}`)).toBeNull();
  expect(screen.getByLabelText(`Xin làm tiếp ${pausedJob}`)).toBeTruthy();
});

test('submitting the work needs a description and then waits for the customer', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Nộp kết quả ${activeJob}`));
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  expect(screen.getByText('Hãy mô tả công việc đã làm, tối đa 4000 ký tự.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Kết quả công việc'), 'Đã thay ổ khoá mới và thử chìa 3 lần');
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  await waitFor(() => expect(screen.getByLabelText('Đang làm, 1')).toBeTruthy());
  expect(screen.getByLabelText('Chờ duyệt, 3')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chờ duyệt, 3'));
  expect(screen.getByText(activeJob)).toBeTruthy();
});

test('a correction request shows the customer note and can be resubmitted', async () => {
  await render(<SampleWorkerJobsScreen initialStage="review" onBack={jest.fn()} />);
  expect(screen.getByText(/Khách nhờ chụp thêm ảnh dàn lạnh/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Nộp lại ${correctionJob}`));
  await fireEvent.changeText(screen.getByLabelText('Kết quả công việc'), 'Đã chụp thêm ảnh dàn lạnh');
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  await waitFor(() => expect(screen.getByText('Đã nộp kết quả. Chờ khách duyệt.')).toBeTruthy());
  expect(screen.queryByText(/Khách nhờ chụp thêm ảnh dàn lạnh/)).toBeNull();
  expect(screen.queryByLabelText(`Nộp lại ${correctionJob}`)).toBeNull();
});

test('a scope proposal validates every field and stays visible while production pricing is unavailable', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Đã gửi đề xuất đổi phạm vi. Chờ khách quyết định.');
  const active = sampleWorkerJobs.filter(job => job.id === 'job-a1');
  await render(<WorkerJobsScreen initialStage="active" jobs={active} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Đề xuất đổi phạm vi ${activeJob}`));
  expect(screen.getByText(/backend hiện chỉ ghi nhận thay đổi phạm vi với giá thử nghiệm/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Phạm vi mới'), 'Thay cả ổ khoá và tay nắm');
  await fireEvent.changeText(screen.getByLabelText('Tổng tiền mới (VND)'), '12abc');
  await fireEvent.changeText(screen.getByLabelText('Lý do thay đổi'), 'Tay nắm cũng hỏng');
  await fireEvent.press(screen.getByLabelText('Kiểm tra điều kiện gửi: Đề xuất đổi phạm vi hoặc giá'));
  expect(screen.getByText('Nhập phạm vi mới, số tiền (chỉ chữ số) và lý do thay đổi.')).toBeTruthy();
  expect(perform).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Tổng tiền mới (VND)'), '850000');
  await fireEvent.press(screen.getByLabelText('Kiểm tra điều kiện gửi: Đề xuất đổi phạm vi hoặc giá'));
  expect(screen.getAllByText(/Chưa thể gửi: backend hiện chỉ ghi nhận thay đổi phạm vi với giá thử nghiệm/)).not.toHaveLength(0);
  expect(screen.getByLabelText('Phạm vi mới').props.value).toBe('Thay cả ổ khoá và tay nắm');
  expect(perform).not.toHaveBeenCalled();
});

test('a failed submission keeps the form open and retries with the same key', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>()
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce('Đã nộp kết quả. Chờ khách duyệt.');
  const active = sampleWorkerJobs.filter(job => job.id === 'job-a1');
  await render(<WorkerJobsScreen initialStage="active" jobs={active} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Nộp kết quả ${activeJob}`));
  await fireEvent.changeText(screen.getByLabelText('Kết quả công việc'), 'Đã thay ổ khoá mới');
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  await waitFor(() => expect(screen.getByText('Chưa rõ thao tác đã hoàn tất chưa. Mở lại mục này để kiểm tra trước khi thử lại.')).toBeTruthy());
  expect(screen.getByLabelText('Kết quả công việc').props.value).toBe('Đã thay ổ khoá mới');
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  await waitFor(() => expect(perform).toHaveBeenCalledTimes(2));
  const first = perform.mock.calls[0]?.[1];
  const second = perform.mock.calls[1]?.[1];
  expect(first).toMatchObject({ type: 'submit' });
  expect(second).toEqual(first);
});

test('a refused command shows a definitive message without closing the screen', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockRejectedValue(new WorkflowError('stale'));
  const offers = sampleWorkerJobs.filter(job => job.id === 'job-o1');
  await render(<WorkerJobsScreen initialStage="offer" jobs={offers} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Từ chối ${offerJob}`));
  await waitFor(() => expect(screen.getByText('Thông tin vừa thay đổi. Hãy kiểm tra lại trước khi thử tiếp.')).toBeTruthy());
  expect(screen.getByText(offerJob)).toBeTruthy();
});

test('live data carries no sample footnote', async () => {
  await render(<WorkerJobsScreen initialStage="done" jobs={[]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
});

test('sample data says it is sample', async () => {
  await render(<SampleWorkerJobsScreen initialStage="done" onBack={jest.fn()} />);
  expect(screen.getByText(/Dữ liệu mẫu/)).toBeTruthy();
});

test('badges count offers, assigned jobs and corrections only', () => {
  expect(workerBadgesFor([])).toEqual({ 'worker-offers': 0, 'worker-assigned': 0, 'worker-review': 0 });
});

test('finished work states that no real payment exists yet', async () => {
  await render(<SampleWorkerJobsScreen initialStage="done" onBack={jest.fn()} />);
  expect(screen.getAllByText('Nghiệm thu chưa xác nhận thanh toán. Xem trạng thái quyết toán ở mục Rút tiền.')).toHaveLength(3);
});

test('back and ask-Kael actions are forwarded to the host screen', async () => {
  const onBack = jest.fn();
  const onAskKael = jest.fn();
  await render(<SampleWorkerJobsScreen initialStage="review" onBack={onBack} onAskKael={onAskKael} />);
  await fireEvent.press(screen.getByLabelText('Quay về'));
  expect(onBack).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText(`Hỏi Kael về ${correctionJob}`));
  expect(onAskKael).toHaveBeenCalledTimes(1);
});

test('a worker who has not arrived can step back from a job and give a reason', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc ${assignedJob}`));
  expect(screen.getByText('Vì sao bạn rút khỏi việc?')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc vì trùng lịch ${assignedJob}`));
  await waitFor(() => expect(screen.getByText('Đã rút khỏi việc này. Việc được mời cho thợ khác.')).toBeTruthy());
  expect(screen.queryByLabelText(`Rút khỏi việc ${assignedJob}`)).toBeNull();
});

test('a job that has reached the customer cannot be released', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  expect(screen.queryByLabelText(`Rút khỏi việc ${activeJob}`)).toBeNull();
});

test('fixture-priced Worker offers cannot invoke assignment even when a handler is present', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Assigned');
  const offers = sampleWorkerJobs.filter(job => job.id === 'job-o1').map(job => ({ ...job, priceBasis: 'local_fixture', productionPriceVerified: false }));
  await render(<WorkerJobsScreen initialStage="offer" jobs={offers} perform={perform} onBack={jest.fn()} />);
  const activate = { nativeEvent: { actionName: 'activate' } };
  const accept = screen.getByLabelText(`Nhận việc ${offerJob}`);
  expect(accept.props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText('Giá chưa xác minh')).toBeTruthy();
  expect(screen.queryByLabelText(/Giá khách đã chấp nhận \d/)).toBeNull();
  expect(screen.getByText(/Lời mời dùng giá thử nghiệm/)).toBeTruthy();
  await fireEvent(accept, 'accessibilityAction', activate);
  expect(perform).not.toHaveBeenCalled();
});

test('a verified-price Worker acceptance can retry after a definitive capacity refusal without duplicates', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>()
    .mockRejectedValueOnce(new WorkflowError('capacity'))
    .mockResolvedValueOnce('Đã nhận việc.');
  const offers = sampleWorkerJobs.filter(job => job.id === 'job-o1').map(job => ({ ...job, priceBasis: 'production_catalog', productionPriceVerified: true }));
  await render(<WorkerJobsScreen initialStage="offer" jobs={offers} perform={perform} onBack={jest.fn()} />);
  const accept = screen.getByLabelText(`Nhận việc ${offerJob}`);
  const activate = { nativeEvent: { actionName: 'activate' } };
  await fireEvent(accept, 'accessibilityAction', activate);
  await waitFor(() => expect(screen.getByText(/nhận đủ số việc cho phép/)).toBeTruthy());
  await waitFor(() => expect(screen.getByLabelText(`Nhận việc ${offerJob}`).props.accessibilityState).toMatchObject({ busy: false }));
  await fireEvent(screen.getByLabelText(`Nhận việc ${offerJob}`), 'accessibilityAction', activate);
  await fireEvent(screen.getByLabelText(`Nhận việc ${offerJob}`), 'accessibilityAction', activate);
  await waitFor(() => expect(perform).toHaveBeenCalledTimes(2));
});

test('a worker paused before arriving can step back from the paused job', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Đã rút khỏi việc này. Việc được mời cho thợ khác.');
  const paused = sampleWorkerJobs.filter(job => job.id === 'job-a2').map(job => ({ ...job, canRelease: true }));
  expect(paused).toHaveLength(1);
  await render(<WorkerJobsScreen initialStage="active" jobs={paused} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc ${pausedJob}`));
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc vì lý do khác ${pausedJob}`));
  await waitFor(() => expect(perform).toHaveBeenCalledWith('job-a2', expect.objectContaining({ type: 'release', reason: 'other' })));
});

test('a paused job that was already on site offers no way to step back', async () => {
  const paused = sampleWorkerJobs.filter(job => job.id === 'job-a2');
  await render(<WorkerJobsScreen initialStage="active" jobs={paused} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.queryByLabelText(`Rút khỏi việc ${pausedJob}`)).toBeNull();
});

test('holding stage shows waiting-for-deposit and lets Worker release the reservation', async () => {
  const perform = jest.fn(async () => 'Đã hủy giữ chỗ.');
  const hold = { ...sampleWorkerJobs[0]!, stage: 'holding' as const, stageLabel: 'Đang giữ chỗ, chờ khách xác nhận cọc' };
  await render(<WorkerJobsScreen initialStage="holding" jobs={[hold]} perform={perform} onBack={jest.fn()} />);
  expect(screen.getByText('Bạn đã đồng ý và đang giữ lịch. Chưa có công việc được giao; không bắt đầu di chuyển trước khi xác nhận đơn. Bạn có thể hủy giữ chỗ.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Hủy giữ chỗ ${hold.title}`));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(hold.id, { type: 'releaseHold' }));
});
