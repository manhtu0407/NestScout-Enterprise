import { fireEvent, render, screen } from '@testing-library/react-native';

import { KaelApprovalCard, KaelTaskList, KaelRunActivity } from './kael-run-panels';

afterEach(() => { jest.useRealTimers(); });

const approval = {
  id: '66666666-6666-4666-8666-666666666666',
  task_id: '55555555-5555-4555-8555-555555555555',
  tool: 'service_request_submit',
  summary: 'Gửi yêu cầu dịch vụ',
  details: { 'Mô tả': 'Máy lạnh rò nước', 'Địa điểm': 'Quận 3' },
  fingerprint: 'a'.repeat(64),
  kind: 'confirm' as const,
  expires_at: '2026-11-03T04:00:00Z',
};

afterEach(() => jest.useRealTimers());

test('the approval card shows exactly what will be submitted and lets the user decline', async () => {
  const onDecide = jest.fn();
  await render(<KaelApprovalCard approval={approval} disabled={false} onDecide={onDecide}/>);
  expect(screen.getByText('Máy lạnh rò nước')).toBeTruthy();
  expect(screen.getByText('Quận 3')).toBeTruthy();
  expect(screen.getByText('Chưa gửi cho đến khi bạn xác nhận.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Không thực hiện'));
  expect(onDecide).toHaveBeenCalledWith(approval, false);
});

test('an uncertain confirmed submission is offered as a check of that same request, never as a new confirmation', async () => {
  const onDecide = jest.fn();
  const reconcile = { ...approval, kind: 'reconcile' as const, expires_at: null };
  await render(<KaelApprovalCard approval={reconcile} disabled={false} onDecide={onDecide}/>);
  expect(screen.getByLabelText('Cần kiểm tra lại: Gửi yêu cầu dịch vụ')).toBeTruthy();
  expect(screen.getByText('Máy lạnh rò nước')).toBeTruthy();
  expect(screen.getByText(/Kiểm tra lại không gửi trùng/)).toBeTruthy();
  expect(screen.getByText(/Bạn không cần xác nhận lại/)).toBeTruthy();
  expect(screen.queryByText(/mã gửi/)).toBeNull();
  expect(screen.queryByText('Trượt để xác nhận')).toBeNull();
  expect(screen.queryByLabelText('Không thực hiện')).toBeNull();
  expect(screen.queryByText('Chưa gửi cho đến khi bạn xác nhận.')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Kiểm tra lại Gửi yêu cầu dịch vụ'));
  expect(onDecide).toHaveBeenCalledWith(reconcile, true);
});

test('task rows name each task and its real status', async () => {
  await render(<KaelTaskList tasks={[
    { id: '1', title: 'Sửa máy lạnh', kind: 'service_request', status: 'waiting_for_input', version: 2, summary: '' },
    { id: '2', title: 'Soạn tin nhắn', kind: 'writing', status: 'paused', version: 1, summary: '' },
  ]}/>);
  expect(screen.getByLabelText('Sửa máy lạnh: Cần thêm thông tin')).toBeTruthy();
  expect(screen.getByLabelText('Soạn tin nhắn: Tạm dừng')).toBeTruthy();
});

test('a task being processed shows the activity instead of its stored status, without changing other rows', async () => {
  await render(<KaelTaskList processingTaskId="1" processingLabel="Đang gửi yêu cầu dịch vụ" tasks={[
    { id: '1', title: 'Sửa máy lạnh', kind: 'service_request', status: 'waiting_for_approval', version: 2, summary: '' },
    { id: '2', title: 'Soạn tin nhắn', kind: 'writing', status: 'paused', version: 1, summary: '' },
  ]}/>);
  expect(screen.getByLabelText('Sửa máy lạnh: Đang gửi yêu cầu dịch vụ')).toBeTruthy();
  expect(screen.getByLabelText('Soạn tin nhắn: Tạm dừng')).toBeTruthy();
});

test('a stored running task with no active run is shown as waiting for the user, not as working', async () => {
  const tasks = [{ id: '1', title: 'Sửa vòi nước', kind: 'service_request' as const, status: 'running' as const, version: 2, summary: '' }];
  const view = await render(<KaelTaskList tasks={tasks} idle/>);
  expect(screen.getByLabelText('Sửa vòi nước: Đang chờ bạn nhắn tiếp')).toBeTruthy();
  await view.rerender(<KaelTaskList tasks={tasks} idle={false}/>);
  expect(screen.getByLabelText('Sửa vòi nước: Đang thực hiện')).toBeTruthy();
});

test('a task being processed while idle is not relabelled, and a pending task keeps its own status', async () => {
  const tasks = [
    { id: '1', title: 'Sửa vòi nước', kind: 'service_request' as const, status: 'running' as const, version: 2, summary: '' },
    { id: '2', title: 'Soạn tin nhắn', kind: 'writing' as const, status: 'pending' as const, version: 1, summary: '' },
  ];
  await render(<KaelTaskList tasks={tasks} idle processingTaskId="1" processingLabel="Đang gửi yêu cầu dịch vụ"/>);
  expect(screen.getByLabelText('Sửa vòi nước: Đang gửi yêu cầu dịch vụ')).toBeTruthy();
  expect(screen.getByLabelText('Soạn tin nhắn: Chờ bắt đầu')).toBeTruthy();
});

test('the running log keeps the latest outcome per tool and never shows an unfinished or refused step as done', async () => {
  jest.useFakeTimers();
  await render(<KaelRunActivity label="Đang tra cứu thông tin" steps={[
    { id: '1', tool: 'customer_requests', label: 'Đang xem yêu cầu của bạn', outcome: 'failed' },
    { id: '2', tool: 'customer_requests', label: 'Đang xem yêu cầu của bạn', outcome: 'succeeded' },
    { id: '3', tool: 'task_create', label: 'Đang ghi nhận việc cần làm', outcome: 'denied' },
    { id: '4', tool: 'web_search', label: 'Đang tra cứu thông tin', outcome: null },
  ]}/>);
  expect(screen.getAllByText('Xem yêu cầu của bạn')).toHaveLength(1);
  expect(screen.queryByText('Chưa được')).toBeNull();
  expect(screen.getByText('Không được phép')).toBeTruthy();
  expect(screen.queryByText('Tra cứu thông tin')).toBeNull();
  expect(screen.getByLabelText('Đang tra cứu thông tin')).toBeTruthy();
});

test('a task whose confirmation is gone never says it is still waiting for the user to confirm', async () => {
  const tasks = [{ id: approval.task_id, title: 'Sửa vòi nước', kind: 'service_request' as const, status: 'waiting_for_approval' as const, version: 2, summary: '' }];
  const view = await render(<KaelTaskList tasks={tasks} approvals={[approval]} idle/>);
  expect(screen.getByLabelText('Sửa vòi nước: Chờ bạn xác nhận')).toBeTruthy();
  await view.rerender(<KaelTaskList tasks={tasks} approvals={[]} idle/>);
  expect(screen.getByLabelText('Sửa vòi nước: Cần chuẩn bị lại')).toBeTruthy();
});

test('a task whose submission is uncertain asks for a check, not for another message', async () => {
  const tasks = [{ id: approval.task_id, title: 'Sửa vòi nước', kind: 'service_request' as const, status: 'running' as const, version: 2, summary: '' }];
  await render(<KaelTaskList tasks={tasks} approvals={[{ ...approval, kind: 'reconcile', expires_at: null }]} idle/>);
  expect(screen.getByLabelText('Sửa vòi nước: Chưa rõ kết quả')).toBeTruthy();
});
