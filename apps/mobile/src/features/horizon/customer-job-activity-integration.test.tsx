import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { decideScope, openAftercare, type CustomerActivity } from '@/features/shared';
import { deviceStorage } from '@/lib/device-storage';

import { RequestsScreen, type ServiceRequest } from './requests-screen';

jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000123' }));
jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));
jest.mock('@/features/shared/customer-activity-repository', () => ({ ...jest.requireActual('@/features/shared/customer-activity-repository'), decideScope: jest.fn(), openAftercare: jest.fn() }));

const request: ServiceRequest = { id: 'request-1', title: 'Sửa vòi', service: 'plumbing', meta: 'Hôm nay', status: 'Đang làm', stage: 'active', step: 4, nextAction: 'Theo dõi công việc', description: 'Vòi bị rò', createdLabel: 'Hôm nay' };
const activity = (stage: string): CustomerActivity => ({ jobs: [{ id: 'job-1', request_id: request.id, stage, version: 7 }], submissions: [], cases: [], changes: [], reports: [], pauses: [] });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(deviceStorage.getItem).mockResolvedValue(null);
  jest.mocked(deviceStorage.setItem).mockResolvedValue();
  jest.mocked(deviceStorage.removeItem).mockResolvedValue();
});

test('a customer can review a fixture scope but cannot approve its unverified price', async () => {
  const data = activity('working');
  data.changes.push({ id: 'scope-1', job_id: 'job-1', sequence: 3, old_scope: 'Sửa vòi', old_amount_minor: 100000, new_scope: 'Thay vòi', new_amount_minor: 150000, currency: 'VND', rationale: 'Cần thay', basis: 'local_fixture', decision: 'pending' });
  const onRefresh = jest.fn();
  await render(<RequestsScreen requests={[request]} focusId={request.id} onBack={jest.fn()} activity={{ userId: 'customer-1', data, onRefresh }} />);
  expect(screen.getByText(/Thay đổi phạm vi thử nghiệm 3/)).toBeTruthy();
  expect(screen.getByText(/chênh lệch 50\.000 ₫/)).toBeTruthy();
  expect(screen.getByText(/Chưa có giá chính thức đã xác minh/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đồng ý phạm vi' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Đồng ý phạm vi' }));
  expect(decideScope).not.toHaveBeenCalled();
  expect(onRefresh).not.toHaveBeenCalled();
});

test('a customer sees labour and every material line and can approve them on arrival', async () => {
  const data = activity('arrived');
  data.changes.push({ id: 'scope-1', job_id: 'job-1', sequence: 1, old_scope: 'Sửa vòi', old_amount_minor: 100000, new_scope: 'Thay vòi', new_amount_minor: 1000000, currency: 'VND', rationale: 'Vòi nứt', basis: 'worker_itemized', decision: 'pending',
    labour_minor: 600000, materials: [{ position: 1, name: 'Vòi inox', quantity: 2, unit_price_minor: 200000, amount_minor: 400000, receipt_path: null }] });
  jest.mocked(decideScope).mockResolvedValue();
  const onRefresh = jest.fn();
  await render(<RequestsScreen requests={[request]} focusId={request.id} onBack={jest.fn()} activity={{ userId: 'customer-1', data, onRefresh }} />);
  expect(screen.getByLabelText('Tiền công 600.000 ₫')).toBeTruthy();
  expect(screen.getByLabelText('Vòi inox · 2 × 200.000 ₫ 400.000 ₫')).toBeTruthy();
  expect(screen.queryByText(/Chưa có giá chính thức đã xác minh/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Đồng ý phạm vi' }));
  await waitFor(() => expect(decideScope).toHaveBeenCalledWith('customer-1', 'scope-1', 7, 1, 'approved', expect.any(AbortSignal)));
});

test('aftercare retries an uncertain result using the same saved operation key', async () => {
  const data = activity('completed');
  jest.mocked(openAftercare).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce();
  await render(<RequestsScreen requests={[{ ...request, stage: 'done' }]} focusId={request.id} onBack={jest.fn()} activity={{ userId: 'customer-1', data, onRefresh: jest.fn() }} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi yêu cầu hỗ trợ' })).toBeEnabled());
  await fireEvent.changeText(screen.getByLabelText('Nội dung yêu cầu hỗ trợ'), 'Vòi lại bị rò');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi yêu cầu hỗ trợ' }));
  await screen.findByText(/Chưa rõ kết quả. Kiểm tra trước khi thử lại/);
  await fireEvent.press(screen.getByRole('button', { name: 'Thử gửi lại yêu cầu hỗ trợ' }));
  await waitFor(() => expect(openAftercare).toHaveBeenCalledTimes(2));
  const [first, second] = jest.mocked(openAftercare).mock.calls;
  expect(first?.[2]).toBe('00000000-0000-4000-8000-000000000123');
  expect(second?.[2]).toBe(first?.[2]);
});

test('a safety pause remains blocked in the customer request', async () => {
  const data = activity('paused');
  data.pauses.push({ job_id: 'job-1', category: 'safety_concern', resume_requested: false, safety_cleared: false });
  await render(<RequestsScreen requests={[request]} focusId={request.id} onBack={jest.fn()} activity={{ userId: 'customer-1', data, onRefresh: jest.fn() }} />);
  expect(screen.getByText(/tạm dừng vì lo ngại an toàn/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Đồng ý làm tiếp' })).toBeNull();
});
