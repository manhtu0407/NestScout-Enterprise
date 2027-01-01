import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { authenticatedRequest } from '@/lib/authenticated-rest';
import { readCurrentPosition } from '@/lib/current-position';

import { KaelApprovalCard, KaelTaskList, KaelRunActivity, kaelTaskOutcome } from './kael-run-panels';
import { areaNamedIn } from './request-place';

jest.mock('@/lib/authenticated-rest', () => ({ ...jest.requireActual('@/lib/authenticated-rest'), authenticatedRequest: jest.fn() }));
jest.mock('@/lib/current-position', () => ({ ...jest.requireActual('@/lib/current-position'), readCurrentPosition: jest.fn() }));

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

test('the approval card shows exactly what will be submitted and lets the user decline', async () => {
  const onDecide = jest.fn();
  await render(<KaelApprovalCard approval={approval} disabled={false} onDecide={onDecide}/>);
  expect(screen.getByText('Máy lạnh rò nước')).toBeTruthy();
  expect(screen.getByText('Quận 3')).toBeTruthy();
  expect(screen.getByText('Chưa gửi cho đến khi bạn xác nhận.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Không thực hiện'));
  expect(onDecide).toHaveBeenCalledWith(approval, false);
});

test('the card keeps one reading order whichever order the saved copy returns the rows in', async () => {
  const saved = { 'Mô tả': 'Tủ lạnh hết lạnh', 'Báo giá': 'Chưa có báo giá', 'Địa điểm': '25 Lý Thường Kiệt', 'Danh mục dịch vụ': 'Dịch vụ khác', 'Thời gian mong muốn': '15:00 Thứ Tư' };
  const view = await render(<KaelApprovalCard approval={{ ...approval, details: saved }} disabled={false} onDecide={jest.fn()}/>);
  const drawn = JSON.stringify(view.toJSON());
  const places = ['Mô tả', 'Danh mục dịch vụ', 'Địa điểm', 'Thời gian mong muốn', 'Báo giá'].map(label => drawn.indexOf(`"${label}"`));
  expect(places.every(place => place > 0)).toBe(true);
  expect(places).toEqual([...places].sort((first, second) => first - second));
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

test('a finished task says what Kael did, never that the home job itself is done', async () => {
  await render(<KaelTaskList tasks={[
    { id: '1', title: 'Chuẩn bị báo giá', kind: 'service_request', status: 'completed', version: 3, summary: 'Đã có đề xuất giá, chờ khách chấp nhận rồi mới tìm thợ. Chưa đặt lịch.' },
    { id: '5', title: 'Vòi sen chảy yếu', kind: 'service_request', status: 'completed', version: 3, summary: 'Đã gửi yêu cầu dịch vụ; chưa có thợ hay lịch hẹn được xác nhận' },
    { id: '2', title: 'Vòi sen vẫn yếu', kind: 'workflow_action', status: 'completed', version: 4, summary: 'Đã yêu cầu thợ sửa lại' },
    { id: '3', title: 'Dời lịch', kind: 'workflow_action', status: 'completed', version: 4, summary: 'Đã gửi đề nghị thay đổi; chờ bên kia phản hồi, chưa có thay đổi nào có hiệu lực' },
    { id: '4', title: 'Rút đề nghị', kind: 'workflow_action', status: 'completed', version: 4, summary: 'Đề nghị không còn ở trạng thái chờ' },
  ]}/>);
  await fireEvent.press(screen.getByLabelText('Xem 4 việc đã kết thúc'));
  expect(screen.getByLabelText('Chuẩn bị báo giá: Đã có đề xuất giá')).toBeTruthy();
  expect(screen.getByLabelText('Vòi sen chảy yếu: Yêu cầu đã gửi')).toBeTruthy();
  expect(screen.getByLabelText('Vòi sen vẫn yếu: Đã yêu cầu thợ sửa lại')).toBeTruthy();
  expect(screen.getByLabelText('Dời lịch: Đã gửi đề nghị thay đổi')).toBeTruthy();
  expect(screen.getByLabelText('Rút đề nghị: Đã xong')).toBeTruthy();
});

const pictureOf = (label: string) => JSON.stringify(screen.getByLabelText(label).queryAll(node => node.props.source !== undefined).map(node => node.props.source));

test('every task status has its own picture, and what needs the user never looks like what is finished', async () => {
  const statuses = ['pending', 'running', 'waiting_for_input', 'waiting_for_approval', 'paused', 'completed', 'failed', 'cancelled'] as const;
  await render(<KaelTaskList tasks={statuses.map(status => ({ id: status, title: status, kind: 'service_request' as const, status, version: 1, summary: '' }))}/>);
  const pictures = statuses.map(status => pictureOf(`${status}: ${kaelTaskOutcome({ kind: 'service_request', status, summary: '' })}`));
  expect(pictures).not.toContain('[]');
  expect(new Set(pictures).size).toBe(statuses.length);
});

test('finished tasks fold into one line so what needs the user stays in view, and the latest result stays visible', async () => {
  const done = ['Đơn cũ 1', 'Đơn cũ 2', 'Đơn cũ 3', 'Vừa gửi xong'].map((title, index) => ({ id: `${index}`, title, kind: 'workflow_action' as const, status: 'completed' as const, version: 3, summary: '' }));
  const waiting = { id: 'w', title: 'Gửi yêu cầu thợ sửa lại', kind: 'workflow_action' as const, status: 'waiting_for_approval' as const, version: 2, summary: '' };
  const view = await render(<KaelTaskList tasks={[...done.slice(0, 3), waiting, ...done.slice(3)]}/>);
  expect(screen.getByLabelText('Gửi yêu cầu thợ sửa lại: Chờ bạn xác nhận')).toBeTruthy();
  expect(screen.getByLabelText('Vừa gửi xong: Đã xong')).toBeTruthy();
  expect(screen.queryByLabelText('Đơn cũ 1: Đã xong')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Xem 3 việc đã kết thúc'));
  expect(screen.getByLabelText('Đơn cũ 1: Đã xong')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Thu gọn việc đã kết thúc'));
  expect(screen.queryByLabelText('Đơn cũ 1: Đã xong')).toBeNull();
  await view.rerender(<KaelTaskList tasks={done.slice(2)}/>);
  expect(screen.getByLabelText('Đơn cũ 3: Đã xong')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

test('a long task title is never cut and the picture follows the status as it changes', async () => {
  const title = 'Tìm thợ sửa vòi nước bị rỉ ở bồn rửa bếp và kiểm tra lại toàn bộ đường ống dưới tủ';
  const task = { id: '1', title, kind: 'service_request' as const, version: 2, summary: '' };
  const view = await render(<KaelTaskList tasks={[{ ...task, status: 'waiting_for_input' }]}/>);
  expect(screen.getByText(title).props.numberOfLines).toBeUndefined();
  const waiting = pictureOf(`${title}: Cần thêm thông tin`);
  await view.rerender(<KaelTaskList tasks={[{ ...task, kind: 'workflow_action', status: 'waiting_for_input', summary: 'Hệ thống chưa thực hiện thao tác; chưa có gì thay đổi' }]}/>);
  expect(screen.getByLabelText(`${title}: Chưa thực hiện được`)).toBeTruthy();
  const stopped = { ...task, status: 'waiting_for_input' as const, summary: 'Bạn đã dừng bước gửi; bản nháp vẫn được giữ' };
  await view.rerender(<KaelTaskList tasks={[{ ...stopped, kind: 'workflow_action' }]}/>);
  expect(pictureOf(`${title}: Đã dừng theo ý bạn`)).not.toBe(waiting);
  await view.rerender(<KaelTaskList tasks={[stopped]}/>);
  expect(pictureOf(`${title}: Cần thêm thông tin`)).toBe(waiting);
  await view.rerender(<KaelTaskList tasks={[{ ...task, status: 'completed' }]}/>);
  expect(pictureOf(`${title}: Yêu cầu đã gửi`)).not.toBe(waiting);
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
    { id: '5', tool: 'ask_user_choice', label: 'Đang kiểm tra số lượng', outcome: 'denied', reason: 'quantity_already_given' },
    { id: '6', tool: 'service_request_draft', label: 'Đang lưu nháp', outcome: 'denied', reason: 'invalid_arguments' },
  ]}/>);
  expect(screen.getAllByText('Xem yêu cầu của bạn')).toHaveLength(1);
  expect(screen.queryByText('Chưa được')).toBeNull();
  expect(screen.getByText('Không được phép')).toBeTruthy();
  expect(screen.getByText('Đã có số lượng')).toBeTruthy();
  expect(screen.getByText('Thông tin chưa hợp lệ')).toBeTruthy();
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

const areas = [{ code: 'hcm-quan-1', label: 'Quận 1' }, { code: 'hcm-quan-3', label: 'Quận 3' }, { code: 'hcm-quan-12', label: 'Quận 12' }, { code: 'hcm-tan-phu', label: 'Tân Phú' }];
const answer = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body } as Response);
const prepared = () => jest.mocked(authenticatedRequest).mock.calls.filter(([, path]) => path === 'rpc/prepare_request_place').map(([, , init]) => JSON.parse(String(init?.body)) as unknown);
const slide = async () => { await act(async () => { fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }); }); };

function serveAreas(prepare: () => Response = () => answer(200, true)) {
  jest.mocked(authenticatedRequest).mockReset();
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => (path === 'rpc/prepare_request_place' ? prepare() : answer(200, areas)));
}

test('the district named in the address is chosen and saved with the position before the request is approved', async () => {
  serveAreas();
  jest.mocked(readCurrentPosition).mockResolvedValue({ status: 'found', position: { latitude: 10.77, longitude: 106.69 } });
  const onDecide = jest.fn(() => { expect(prepared()).toHaveLength(1); });
  await render(<KaelApprovalCard approval={approval} userId="customer" disabled={false} onDecide={onDecide}/>);
  expect(await screen.findByLabelText('Đổi quận, huyện')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Tìm thợ gần chỗ tôi')); });
  expect(await screen.findByText(/Đã có vị trí/)).toBeTruthy();
  await slide();
  expect(prepared()).toEqual([{ p_submission_key: approval.id, p_area_code: 'hcm-quan-3', p_latitude: 10.77, p_longitude: 106.69 }]);
  expect(onDecide).toHaveBeenCalledWith(approval, true);
});

test('an address without a known district cannot be sent until one is chosen, and a refused position is not sent', async () => {
  serveAreas();
  jest.mocked(readCurrentPosition).mockResolvedValue({ status: 'denied' });
  const onDecide = jest.fn();
  await render(<KaelApprovalCard approval={{ ...approval, details: { 'Địa điểm': '12 Lê Lợi' } }} userId="customer" disabled={false} onDecide={onDecide}/>);
  await screen.findByLabelText('Quận 12');
  await slide();
  expect(onDecide).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Quận 12'));
  await act(async () => { fireEvent.press(screen.getByLabelText('Tìm thợ gần chỗ tôi')); });
  expect(await screen.findByText(/Chưa được phép dùng vị trí/)).toBeTruthy();
  await slide();
  expect(prepared()).toEqual([{ p_submission_key: approval.id, p_area_code: 'hcm-quan-12' }]);
  expect(onDecide).toHaveBeenCalledTimes(1);
});

test('a district that could not be saved keeps the request unsent and can be tried again', async () => {
  let attempts = 0;
  serveAreas(() => { attempts += 1; return attempts === 1 ? answer(503, {}) : answer(200, true); });
  const onDecide = jest.fn();
  await render(<KaelApprovalCard approval={approval} userId="customer" disabled={false} onDecide={onDecide}/>);
  await screen.findByLabelText('Đổi quận, huyện');
  await slide();
  expect(await screen.findByText(/Chưa lưu được khu vực/)).toBeTruthy();
  expect(onDecide).not.toHaveBeenCalled();
  await slide();
  await waitFor(() => expect(onDecide).toHaveBeenCalledTimes(1));
});

test('a chosen district is kept when the same confirmation comes back after a failed send', async () => {
  serveAreas();
  const returning = { ...approval, id: '77777777-7777-4777-8777-777777777777' };
  const view = await render(<KaelApprovalCard key="first" approval={returning} userId="customer" disabled={false} onDecide={jest.fn()}/>);
  await fireEvent.press(await screen.findByLabelText('Đổi quận, huyện'));
  await fireEvent.press(screen.getByLabelText('Quận 12'));
  await view.rerender(<KaelApprovalCard key="second" approval={returning} userId="customer" disabled={false} onDecide={jest.fn()}/>);
  await screen.findByLabelText('Đổi quận, huyện');
  await slide();
  expect(prepared()).toEqual([{ p_submission_key: returning.id, p_area_code: 'hcm-quan-12' }]);
});

test('a backend without districts keeps the confirmation as it was', async () => {
  jest.mocked(authenticatedRequest).mockReset();
  jest.mocked(authenticatedRequest).mockResolvedValue(answer(404, {}));
  const onDecide = jest.fn();
  await render(<KaelApprovalCard approval={approval} userId="customer" disabled={false} onDecide={onDecide}/>);
  await slide();
  expect(screen.queryByText(/quận, huyện/i)).toBeNull();
  expect(onDecide).toHaveBeenCalledWith(approval, true);
  expect(prepared()).toEqual([]);
});

test('a district is read from an address only when it is unambiguous', () => {
  expect(areaNamedIn(areas, '5 Lê Lợi, Quận 1')).toBe('hcm-quan-1');
  expect(areaNamedIn(areas, '5 Hà Huy Giáp, Q12')).toBe('hcm-quan-12');
  expect(areaNamedIn(areas, 'Phường Tân Phú, Quận 3')).toBeNull();
  expect(areaNamedIn(areas, '3 Nguyễn Huệ')).toBeNull();
});
