import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import * as ImagePicker from 'expo-image-picker';

import { WorkflowError } from '@/features/shared';

import { listenForSwipes, swipe } from '@/testing/swipe';

import { SampleWorkerJobsScreen } from './sample-worker-jobs-screen';
import { sampleWorkerBadges, sampleWorkerJobs, workerBadgesFor, workerJobStageForSidebarId, workerJobStages, type WorkerPerform } from './worker-jobs';
import { MaterialReceipts } from './material-receipts';
import { WorkerJobsScreen } from './worker-jobs-screen';

let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${++mockKeys}` }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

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
  expect(workerBadgesFor([])).toEqual({ 'worker-offers': 0, 'worker-assigned': 0, 'worker-review': 0 });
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

test('live data with no jobs says so, keeps the deposit tab marked as coming soon and carries no sample footnote', async () => {
  await render(<WorkerJobsScreen initialStage="offer" jobs={[]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText('Chưa có lời mời nhận việc')).toBeTruthy();
  expect(screen.getByLabelText('Chờ khách cọc, 0, Sắp ra mắt')).toBeTruthy();
  expect(screen.getByText('Sắp ra mắt')).toBeTruthy();
  expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
});

test('a fixture invitation withholds its price, offers no way to quote and cannot fabricate an assignment', async () => {
  await render(<SampleWorkerJobsScreen initialStage="offer" onBack={jest.fn()} />);
  expect(screen.getAllByText('Giá chưa xác minh')).toHaveLength(5);
  expect(screen.queryByLabelText(/báo giá/i)).toBeNull();
  expect(screen.queryByPlaceholderText(/giá/i)).toBeNull();
  const accept = screen.getByLabelText(`Nhận việc ${offerJob}`);
  expect(accept.props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent(accept, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(screen.queryByText('Đã nhận việc. Xem trong mục Đã nhận.')).toBeNull();
  expect(screen.getByLabelText('Đã nhận, 2')).toBeTruthy();
});

test('the complete accepted scope is readable before taking a staff-priced job', async () => {
  const acceptedScope = 'Chỉ kiểm tra, không gồm sửa chữa hoặc linh kiện.';
  const jobs = sampleWorkerJobs.filter(job => job.stage === 'offer').slice(0, 1)
    .map(job => ({ ...job, priceBasis: 'staff_quote', productionPriceVerified: true, acceptedScope, preferredVisitLabel: '18:00, 02/01' }));
  await render(<WorkerJobsScreen initialStage="offer" jobs={jobs} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText(acceptedScope).props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Mô tả ban đầu')).toBeTruthy();
  expect(screen.getByText(/18:00, 02\/01/)).toBeTruthy();
  expect(screen.getByLabelText(`Nhận việc ${offerJob}`)).toBeTruthy();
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

test('a paused job cannot be submitted until work resumes and a job that reached the customer cannot be released', async () => {
  await render(<SampleWorkerJobsScreen initialStage="active" onBack={jest.fn()} />);
  expect(screen.queryByLabelText(`Rút khỏi việc ${activeJob}`)).toBeNull();
  expect(screen.getByText('Cần khách đồng ý mới làm tiếp.')).toBeTruthy();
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
  expect(screen.getByText('Quận 7, TP. Hồ Chí Minh')).toBeTruthy();
  expect(screen.getByText('Anh Dũng')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Nộp lại ${correctionJob}`));
  await fireEvent.changeText(screen.getByLabelText('Kết quả công việc'), 'Đã chụp thêm ảnh dàn lạnh');
  await fireEvent.press(screen.getByLabelText('Gửi: Mô tả công việc đã làm'));
  await waitFor(() => expect(screen.getByText('Đã nộp kết quả. Chờ khách duyệt.')).toBeTruthy());
  expect(screen.queryByText(/Khách nhờ chụp thêm ảnh dàn lạnh/)).toBeNull();
  expect(screen.queryByLabelText(`Nộp lại ${correctionJob}`)).toBeNull();
});

test('a labour and material proposal validates every line, shows the total and sends the itemized terms', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Đã gửi đề xuất đổi phạm vi. Chờ khách quyết định.');
  const active = sampleWorkerJobs.filter(job => job.id === 'job-a1');
  await render(<WorkerJobsScreen initialStage="active" jobs={active} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Đề xuất đổi phạm vi ${activeJob}`));
  await fireEvent.changeText(screen.getByLabelText('Phần việc cần làm'), 'Thay cả ổ khoá và tay nắm');
  await fireEvent.changeText(screen.getByLabelText('Tiền công (VND)'), '12abc');
  await fireEvent.changeText(screen.getByLabelText('Lý do'), 'Tay nắm cũng hỏng');
  await fireEvent.press(screen.getByLabelText('Gửi đề xuất cho khách'));
  expect(screen.getByText('Nhập phần việc cần làm, tiền công (chỉ chữ số) và lý do.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Tiền công (VND)'), '600000');
  await fireEvent.press(screen.getByLabelText('Thêm vật tư'));
  await fireEvent.changeText(screen.getByLabelText('Tên vật tư 1'), 'Tay nắm');
  await fireEvent.press(screen.getByLabelText('Gửi đề xuất cho khách'));
  expect(screen.getByText('Mỗi món vật tư cần có tên, số lượng và đơn giá.')).toBeTruthy();
  expect(perform).not.toHaveBeenCalled();
  expect(screen.queryByText(/cần có ảnh hóa đơn/)).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Số lượng 1'), '2');
  await fireEvent.changeText(screen.getByLabelText('Đơn giá 1 (VND)'), '200000');
  expect(screen.getByLabelText(/^Tổng khách trả 1\.000\.000/)).toBeTruthy();
  expect(screen.getByText(/cần có ảnh hóa đơn/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Gửi đề xuất cho khách'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith('job-a1', { type: 'propose', scope: 'Thay cả ổ khoá và tay nắm', labour: 600000,
    materials: [{ name: 'Tay nắm', quantity: 2, unit_price: 200000 }], rationale: 'Tay nắm cũng hỏng', key: `key-${mockKeys}` }));
});

test('a sent quote stays visible on the job until the customer decides', async () => {
  const active = sampleWorkerJobs.filter(job => job.id === 'job-a1').map(job => ({ ...job, canPropose: false, proposedMinor: 1000000 }));
  await render(<WorkerJobsScreen initialStage="active" jobs={active} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText(/^Đã gửi báo giá 1\.000\.000.* Đang chờ khách đồng ý\.$/)).toBeTruthy();
});

test('a receipt photo is attached only to the material lines the worker left selected', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Đã thêm ảnh hóa đơn.');
  const line = (position: number, name: string) => ({ position, name, quantity: 1, unit_price_minor: 100000, amount_minor: 100000, receipt_path: null });
  const active = sampleWorkerJobs.filter(job => job.id === 'job-a1').map(job => ({ ...job, materials: { changeId: 'change-1', lines: [line(1, 'Ổ khoá'), line(2, 'Tay nắm')] } }));
  const pick = jest.mocked(ImagePicker.launchImageLibraryAsync);
  pick.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file://a.gif', mimeType: 'image/gif', width: 1, height: 1 }] })
    .mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file://a.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }] });
  await render(<WorkerJobsScreen initialStage="active" jobs={active} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Ảnh này có Tay nắm' }));
  await fireEvent.press(screen.getByLabelText(`Thêm ảnh hóa đơn cho ${activeJob}`));
  await screen.findByText('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
  expect(perform).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText(`Thêm ảnh hóa đơn cho ${activeJob}`));
  await waitFor(() => expect(perform).toHaveBeenCalledWith('job-a1', { type: 'receipt', changeId: 'change-1', positions: [1], file: { uri: 'file://a.jpg', mimeType: 'image/jpeg' } }));
});

test('once the customer has opened the checkout a missing receipt is stated but can no longer be added', async () => {
  const lines = [{ position: 1, name: 'Vòi inox', quantity: 1, unit_price_minor: 400000, amount_minor: 400000, receipt_path: null }];
  await render(<MaterialReceipts closed title={activeJob} changeId="change-1" materials={lines} busy={false} onRun={jest.fn()} onInvalid={jest.fn()} />);
  expect(screen.getByLabelText(/^Vòi inox · 1 × 400\.000.* · Thiếu ảnh 400\.000/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByLabelText(`Thêm ảnh hóa đơn cho ${activeJob}`)).toBeNull();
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
  await waitFor(() => expect(screen.getByText('Chưa rõ kết quả. Kiểm tra trước khi thử lại.')).toBeTruthy());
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
  await waitFor(() => expect(screen.getByText('Thông tin vừa thay đổi. Kiểm tra lại nhé.')).toBeTruthy());
  expect(screen.getByText(offerJob)).toBeTruthy();
});

test('sample finished work says it is sample and that no real payment exists yet', async () => {
  await render(<SampleWorkerJobsScreen initialStage="done" onBack={jest.fn()} />);
  expect(screen.getByText(/Dữ liệu mẫu/)).toBeTruthy();
  expect(screen.getAllByText('Tiền đã về chưa? Xem ở Rút tiền.')).toHaveLength(1);
});

test('a finished job keeps its visit record and its payment as two separate blocks', async () => {
  const complaints = jest.spyOn(console, 'error').mockImplementation(() => {});
  await render(<WorkerJobsScreen initialStage="done" jobs={sampleWorkerJobs} perform={jest.fn()} onBack={jest.fn()} financeEnabled jobChanges={{ userId: 'worker-1', api: { read: jest.fn(), request: jest.fn(), decide: jest.fn() } }} />);
  expect(complaints.mock.calls.filter(([message]) => String(message).includes('two children with the same key'))).toEqual([]);
  complaints.mockRestore();
});

test('the payout hint on finished work opens the payout page', async () => {
  const onOpenPayout = jest.fn();
  await render(<WorkerJobsScreen initialStage="done" jobs={sampleWorkerJobs} perform={jest.fn()} onBack={jest.fn()} onOpenPayout={onOpenPayout} />);
  await fireEvent.press(screen.getByLabelText('Xem ở Rút tiền'));
  expect(onOpenPayout).toHaveBeenCalledTimes(1);
});

test('a worker who has not arrived can step back from a job and give a reason', async () => {
  await render(<SampleWorkerJobsScreen initialStage="assigned" onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc ${assignedJob}`));
  expect(screen.getByText('Vì sao bạn rút khỏi việc?')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc vì trùng lịch ${assignedJob}`));
  await waitFor(() => expect(screen.getByText('Đã rút khỏi việc này. Việc được mời cho thợ khác.')).toBeTruthy());
  expect(screen.queryByLabelText(`Rút khỏi việc ${assignedJob}`)).toBeNull();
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
  expect(screen.getByText(/Lời mời dùng giá thử,/)).toBeTruthy();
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
  await waitFor(() => expect(screen.getByText(/nhận đủ số việc/)).toBeTruthy());
  await waitFor(() => expect(screen.getByLabelText(`Nhận việc ${offerJob}`).props.accessibilityState).toMatchObject({ busy: false }));
  await fireEvent(screen.getByLabelText(`Nhận việc ${offerJob}`), 'accessibilityAction', activate);
  await fireEvent(screen.getByLabelText(`Nhận việc ${offerJob}`), 'accessibilityAction', activate);
  await waitFor(() => expect(perform).toHaveBeenCalledTimes(2));
});

test('a paused job offers a step back only when the worker had not arrived', async () => {
  const perform = jest.fn<ReturnType<WorkerPerform>, Parameters<WorkerPerform>>().mockResolvedValue('Đã rút khỏi việc này. Việc được mời cho thợ khác.');
  const onSite = sampleWorkerJobs.filter(job => job.id === 'job-a2');
  const paused = onSite.map(job => ({ ...job, canRelease: true }));
  expect(paused).toHaveLength(1);
  const view = await render(<WorkerJobsScreen initialStage="active" jobs={onSite} perform={perform} onBack={jest.fn()} />);
  expect(screen.queryByLabelText(`Rút khỏi việc ${pausedJob}`)).toBeNull();
  await view.rerender(<WorkerJobsScreen initialStage="active" jobs={paused} perform={perform} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc ${pausedJob}`));
  await fireEvent.press(screen.getByLabelText(`Rút khỏi việc vì lý do khác ${pausedJob}`));
  await waitFor(() => expect(perform).toHaveBeenCalledWith('job-a2', expect.objectContaining({ type: 'release', reason: 'other' })));
});

test('holding stage shows waiting-for-deposit and lets Worker release the reservation', async () => {
  const perform = jest.fn(async () => 'Đã hủy giữ chỗ.');
  const hold = { ...sampleWorkerJobs[0]!, stage: 'holding' as const, stageLabel: 'Đang giữ chỗ, chờ khách xác nhận cọc' };
  await render(<WorkerJobsScreen initialStage="holding" jobs={[hold]} perform={perform} onBack={jest.fn()} />);
  expect(screen.getByText('Chưa được giao việc, đừng di chuyển vội.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(`Hủy giữ chỗ ${hold.title}`));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(hold.id, { type: 'releaseHold' }));
});

test('swiping walks the job stages, and a rightward swipe on the first stage goes back', async () => {
  const spy = listenForSwipes();
  const onBack = jest.fn();
  await render(<WorkerJobsScreen initialStage={workerJobStages[0]!.stage} jobs={[]} perform={jest.fn()} onBack={onBack} />);
  const selected = () => screen.getAllByRole('tab').findIndex(tab => tab.props.accessibilityState.selected);
  await swipe(screen.getByTestId('worker-jobs-pages'), -120, 0);
  expect(selected()).toBe(1);
  await swipe(screen.getByTestId('worker-jobs-pages'), 120, 0);
  expect(selected()).toBe(0);
  expect(onBack).not.toHaveBeenCalled();
  await swipe(screen.getByTestId('worker-jobs-pages'), 120, 0);
  expect(onBack).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

test('photos that cannot be opened leave the card compact, one by one', async () => {
  const [first] = sampleWorkerJobs;
  await render(<WorkerJobsScreen initialStage="offer" jobs={[{ ...first!, photos: [{ uri: 'site-1' }, { uri: 'site-2' }], photoNote: 'Vòi bếp rỉ ở chân vòi.' }]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText('Kael thấy trong ảnh')).toBeTruthy();
  expect(screen.getByText('Vòi bếp rỉ ở chân vòi.')).toBeTruthy();
  await fireEvent(screen.getByLabelText(`Ảnh hiện trường 1/2, ${offerJob}`), 'error');
  expect(screen.getByLabelText(`Ảnh hiện trường 1/1, ${offerJob}`).props.source).toEqual({ uri: 'site-2' });
  await fireEvent(screen.getByLabelText(`Ảnh hiện trường 1/1, ${offerJob}`), 'error');
  expect(screen.queryByLabelText(/Ảnh hiện trường/)).toBeNull();
  expect(screen.getByText(offerJob)).toBeTruthy();
});

test('an invitation does not repeat its title in the description', async () => {
  const [first] = sampleWorkerJobs;
  const view = await render(<WorkerJobsScreen initialStage="offer" jobs={[{ ...first!, description: `${offerJob}\nMong muốn: Chiều mai` }]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getAllByText(offerJob, { exact: false })).toHaveLength(1);
  expect(screen.getByText('Mong muốn: Chiều mai')).toBeTruthy();
  await view.rerender(<WorkerJobsScreen initialStage="offer" jobs={[{ ...first!, description: `${offerJob}, vòi bên trái` }]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByText(`${offerJob}, vòi bên trái`)).toBeTruthy();
});

test('site photos head an invitation when they are available, otherwise the card only says how many exist', async () => {
  const [first] = sampleWorkerJobs;
  const withPhotos = { ...first!, photos: [{ uri: 'site-1' }, { uri: 'site-2' }] };
  const view = await render(<WorkerJobsScreen initialStage="offer" jobs={[withPhotos]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.getByLabelText(`Ảnh hiện trường 1/2, ${offerJob}`).props.source).toEqual({ uri: 'site-1' });
  expect(screen.getByLabelText(`Ảnh hiện trường 2/2, ${offerJob}`).props.source).toBeUndefined();
  expect(screen.getByText('1/2')).toBeTruthy();
  expect(screen.queryByText('2 ảnh')).toBeNull();
  await view.rerender(<WorkerJobsScreen initialStage="offer" jobs={[first!]} perform={jest.fn()} onBack={jest.fn()} />);
  expect(screen.queryByLabelText(/Ảnh hiện trường/)).toBeNull();
  expect(screen.getByText('2 ảnh')).toBeTruthy();
});
