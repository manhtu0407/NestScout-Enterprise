import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { authenticatedRequest } from '@/lib/authenticated-rest';
import { loadConfig } from '@/lib/config';
import { formatMoney } from './content';
import type { WorkerData, WorkerDataController } from './use-worker-data';
import { useWorkerData } from './use-worker-data';
import { WorkerSection, isWorkerSection } from './worker-sections';

const mockAccess = jest.fn();
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess() }));
jest.mock('./use-worker-data', () => ({ useWorkerData: jest.fn() }));
jest.mock('@/lib/authenticated-rest', () => ({ ...jest.requireActual('@/lib/authenticated-rest'), authenticatedRequest: jest.fn() }));
jest.mock('@/lib/config', () => ({ ...jest.requireActual('@/lib/config'), loadConfig: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000123' }));

const empty: WorkerData = { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], payout: null, notifications: [] };
const previewCard = { kind: 'offer' as const, ref_id: 'invite-1', title: 'Sửa vòi nước', description: 'Sửa vòi nước bị rò', photo_count: 1, location: '', customer_label: '', updated_at: null };
const previewOffer = { invitation_id: 'invite-1', quote_id: 'q', quote_version: 1, scope: 'Sửa vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: '2099-01-01T00:00:00Z', basis: 'local_fixture' };

function controller(overrides: Partial<WorkerDataController> = {}): WorkerDataController {
  return { data: empty, status: 'ready', loaded: true, refresh: jest.fn(), perform: jest.fn(), performProfile: jest.fn(), performPayout: jest.fn(), markRead: jest.fn().mockResolvedValue(undefined), ...overrides };
}

function acceptedJob(acceptedAt: string, completedOn: string) {
  return { job_id: 'j1', title: 'Sửa vòi', amount_minor: 450000, currency: 'VND', accepted_at: acceptedAt, completed_on: completedOn };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess.mockReturnValue({ identity: 'verified', userId: 'worker-1', phase: 'worker' });
});

test('the job and profile entries are worker data sections', () => {
  for (const id of ['worker-offers', 'worker-holding', 'worker-assigned', 'worker-active', 'worker-review', 'worker-history', 'worker-profile', 'worker-areas', 'worker-reviews', 'worker-earnings', 'worker-payout', 'worker-notifications']) expect(isWorkerSection(id)).toBe(true);
  for (const id of ['worker-kael', 'requests', undefined]) expect(isWorkerSection(id)).toBe(false);
});

test('a client or guest session never loads worker data', async () => {
  mockAccess.mockReturnValue({ identity: 'verified', userId: 'client-1', phase: 'client' });
  jest.mocked(useWorkerData).mockReturnValue(controller());
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(jest.mocked(useWorkerData)).toHaveBeenCalledWith(null);
  expect(screen.getByText('Chỉ dành cho Thợ')).toBeTruthy();
});

test('data that has not loaded shows a loading state', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ loaded: false, status: 'loading' }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText('Đang tải')).toBeTruthy();
});

test('a job card arriving at 100 ms renders before the snapshot completes at 1000 ms', async () => {
  jest.useFakeTimers();
  try {
    const start = Date.now();
    const section = () => <WorkerSection id="worker-offers" onBack={() => undefined} />;
    const perform = jest.fn();
    const show = (data: WorkerData) => jest.mocked(useWorkerData).mockReturnValue(controller({ data, perform }));
    show({ ...empty, pending: ['snapshot', 'cards'] });
    const view = await render(section());
    expect(screen.queryByText(previewCard.title)).toBeNull();
    let firstVisible: number | null = null;
    await act(async () => { jest.advanceTimersByTime(100); });
    show({ ...empty, cards: [previewCard], pending: ['snapshot'] });
    await view.rerender(section());
    if (screen.queryByText(previewCard.title)) firstVisible = Date.now() - start;
    expect(screen.queryByLabelText('Từ chối Sửa vòi nước')).toBeNull();
    await act(async () => { jest.advanceTimersByTime(900); });
    show({ ...empty, cards: [previewCard], snapshot: { ...empty.snapshot, offers: [previewOffer] } });
    await view.rerender(section());
    if (screen.queryByText(previewCard.title)) firstVisible ??= Date.now() - start;
    expect(screen.getByLabelText('Từ chối Sửa vòi nước')).toBeTruthy();
    expect(firstVisible).toBe(100);
    expect(perform).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('a stalled card source shows the verified offer scope without actions or an empty state', async () => {
  const data: WorkerData = { ...empty, snapshot: { ...empty.snapshot, offers: [previewOffer] }, pending: ['cards'] };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText(previewOffer.scope)).toBeTruthy();
  expect(screen.getByText('Đang tải')).toBeTruthy();
  expect(screen.queryByText('Chưa có lời mời nhận việc')).toBeNull();
  expect(screen.queryByLabelText(`Từ chối ${previewOffer.scope}`)).toBeNull();
});

test('inconsistent activity offers retry and keeps the independent summary read-only', async () => {
  const refresh = jest.fn();
  const data: WorkerData = { ...empty, cards: [previewCard], unavailable: ['snapshot'], snapshotChanged: true };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data, refresh }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText('Dữ liệu vừa thay đổi')).toBeTruthy();
  expect(screen.getByText(previewCard.title)).toBeTruthy();
  expect(screen.queryByLabelText(`Từ chối ${previewCard.title}`)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại' }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('a failed first load offers a reload', async () => {
  const refresh = jest.fn();
  jest.mocked(useWorkerData).mockReturnValue(controller({ loaded: false, status: 'error', refresh }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại' }));
  expect(refresh).toHaveBeenCalled();
});

test('an invitation from the server opens in its own tab and carries no sample footnote', async () => {
  const offer = { invitation_id: 'invite-1', quote_id: 'q', quote_version: 1, scope: 'Sửa vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: new Date(Date.now() + 3_600_000).toISOString(), basis: 'local_fixture' };
  const card = { kind: 'offer' as const, ref_id: 'invite-1', title: 'Sửa vòi nước', description: 'Sửa vòi nước\nBị rò', photo_count: 1, location: '', customer_label: '', updated_at: null };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { snapshot: { ...empty.snapshot, offers: [offer] }, cards: [card], profile: null, earnings: [], payout: null, notifications: [] } }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText('Sửa vòi nước')).toBeTruthy();
  expect(screen.getByText('Địa chỉ hiện sau khi nhận việc')).toBeTruthy();
  expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
});

test('declining forwards the invitation id to the data controller', async () => {
  const perform = jest.fn().mockResolvedValue('Đã từ chối lời mời này.');
  const offer = { invitation_id: 'invite-1', quote_id: 'q', quote_version: 1, scope: 'Sửa vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: new Date(Date.now() + 3_600_000).toISOString(), basis: 'local_fixture' };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { snapshot: { ...empty.snapshot, offers: [offer] }, cards: [], profile: null, earnings: [], payout: null, notifications: [] }, perform }));
  await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Từ chối Sửa vòi'));
  expect(perform).toHaveBeenCalledWith('invite-1', { type: 'decline' });
});

test('a profile entry offers the creation form when the worker has no profile', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller());
  await render(<WorkerSection id="worker-profile" onBack={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Tạo hồ sơ nghề'));
  expect(screen.getByLabelText('Lưu hồ sơ nghề')).toBeTruthy();
  expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
});

test('a saved profile from the server fills the areas tab and saves through the hook', async () => {
  const performProfile = jest.fn().mockResolvedValue('Đã lưu khu vực và dịch vụ nhận.');
  const record = {
    profile_id: 'p1', display_name: 'Minh Anh', trade: 'Thợ điện nước', area: 'Quận 7', experience_years: 6, skills: ['Thay vòi'], about: 'Giới thiệu', radius_km: 5,
    accepting_jobs: true, service_ids: ['water'], listed: false, certificates: [], review_count: 0, rating_average: 0, completed_jobs: 0, strengths: [], reviews: [], documents: [], missing_items: [],
  };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, profile: record }, performProfile }));
  await render(<WorkerSection id="worker-areas" onBack={() => undefined} />);
  expect(screen.getByText('Dịch vụ nhận · 1/6')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Bán kính 3 km'));
  expect(performProfile).toHaveBeenCalledWith({ type: 'coverage', radiusKm: 3, serviceIds: ['water'] });
});

test('profile entries show the profile title while loading', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ loaded: false, status: 'loading' }));
  await render(<WorkerSection id="worker-profile" onBack={() => undefined} />);
  expect(screen.getByText('Hồ sơ nghề')).toBeTruthy();
  expect(screen.getByText('Đang tải')).toBeTruthy();
});

test.each([
  ['early on the first of a month, while UTC is still in the old month', '2026-11-30T23:30:00Z', '2026-12-01'],
  ['just after Vietnam midnight on the first', '2026-11-30T17:00:30Z', '2026-12-01'],
  ['late on the last night of a month', '2026-11-30T16:59:00Z', '2026-11-30'],
  ['in the middle of a day', '2026-11-18T05:00:00Z', '2026-11-18'],
])('the earnings entries open from the worker projection and never show sample data %s', async (_when, instant, vietnamDay) => {
  jest.useFakeTimers().setSystemTime(new Date(instant));
  try {
    jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, earnings: [acceptedJob(instant, vietnamDay)] } }));
    await render(<WorkerSection id="worker-earnings" onBack={() => undefined} />);
    expect(screen.getByText('Đã nghiệm thu hôm nay')).toBeTruthy();
    expect(screen.getByLabelText(`Đã nghiệm thu hôm nay ${formatMoney(450000, 'VND')}`)).toBeTruthy();
    expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
    expect(screen.getByText(/^Hôm nay · xem trạng thái thanh toán trong quyết toán$/)).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test('the payout entry shows an unknown balance even when work was accepted', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, earnings: [acceptedJob('2026-11-18T05:00:00Z', '2026-11-18')] } }));
  await render(<WorkerSection id="worker-payout" onBack={() => undefined} />);
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
  expect(screen.getByLabelText('Rút về ngân hàng, chưa mở').props.accessibilityState).toMatchObject({ disabled: true });
});

test.each([
  ['testflight', null, false, false],
  ['hosted-canary', { code: 'PGRST202' }, false, false],
  ['hosted-canary', null, false, false],
  ['hosted-canary', '2000-01-01T00:00:00Z', false, false],
  ['hosted-canary', { code: 'XX000' }, false, true],
  ['hosted-canary', '2099-01-01T00:00:00Z', true, false],
] as const)('Worker payout respects the deployment and scoped capability (%s, %p)', async (target, response, enabled, failed) => {
  const savedTarget = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
  process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = target;
  try {
    jest.mocked(loadConfig).mockReturnValue({ target, supabaseUrl: 'https://fixture.invalid', supabasePublishableKey: 'fixture' });
    jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => ({
      ok: path !== 'rpc/finance_participant_capability' || !response || typeof response === 'string',
      json: async () => path === 'rpc/finance_participant_capability' ? response : null,
    } as Response));
    jest.mocked(useWorkerData).mockReturnValue(controller());
    const view = await render(<WorkerSection id="worker-payout" onBack={() => undefined} />);
    const calls = () => jest.mocked(authenticatedRequest).mock.calls.map(([, path]) => path).filter(path => path.includes('finance_'));
    if (enabled) {
      await waitFor(() => expect(calls()).toContain('rpc/finance_worker_account'));
      mockAccess.mockReturnValue({ identity: 'verified', userId: 'worker-1', phase: 'client' });
      await view.rerender(<WorkerSection id="worker-payout" onBack={() => undefined} />);
      expect(screen.getByText('Chỉ dành cho Thợ')).toBeTruthy();
      expect(screen.queryByText('Tài khoản quyết toán')).toBeNull();
    } else {
      expect(screen.getByLabelText('Rút về ngân hàng, chưa mở')).toBeTruthy();
      expect(calls()).toEqual(target === 'testflight' ? [] : ['rpc/finance_participant_capability']);
      expect(Boolean(screen.queryByText('Không xác minh được quyền tài chính'))).toBe(failed);
    }
  } finally {
    if (savedTarget === undefined) delete process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
    else process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = savedTarget;
  }
});

test('worker notifications open from the worker data and jump to the matching tab', async () => {
  const notifications = [{ id: 'n1', kind: 'job_offered' as const, request_id: 'r1', title: 'Có việc mới', body: 'Việc “Sửa vòi” đang chờ bạn phản hồi.', created_at: new Date().toISOString(), read_at: null }];
  const markRead = jest.fn().mockResolvedValue(undefined);
  const onNavigate = jest.fn();
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, notifications }, markRead }));
  await render(<WorkerSection id="worker-notifications" onBack={() => undefined} onNavigate={onNavigate} />);
  await fireEvent.press(screen.getByText('Có việc mới'));
  expect(markRead).toHaveBeenCalledWith(['n1']);
  expect(onNavigate).toHaveBeenCalledWith('worker-offers');
});

test('a missing jobs source shows retry while payout remains available', async () => {
  const refresh = jest.fn();
  const data: WorkerData = { ...empty, unavailable: ['snapshot'] };
  jest.mocked(useWorkerData).mockReturnValue(controller({ data, refresh }));
  const view = await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại' }));
  expect(refresh).toHaveBeenCalled();
  await view.rerender(<WorkerSection id="worker-payout" onBack={() => undefined} />);
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
});

test('missing earnings does not hide payout or show fabricated totals', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, unavailable: ['earnings'] } }));
  const view = await render(<WorkerSection id="worker-earnings" onBack={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  expect(screen.queryByText('Đã nghiệm thu hôm nay')).toBeNull();
  await view.rerender(<WorkerSection id="worker-payout" onBack={() => undefined} />);
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
});

test('missing profile shows retry instead of an empty profile creation form', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, unavailable: ['profile'] } }));
  await render(<WorkerSection id="worker-profile" onBack={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  expect(screen.queryByLabelText('Tạo hồ sơ nghề')).toBeNull();
  expect(screen.queryByLabelText('Lưu hồ sơ nghề')).toBeNull();
});

test('missing notifications shows a retry state instead of an empty inbox', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, unavailable: ['notifications'] } }));
  await render(<WorkerSection id="worker-notifications" onBack={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tải lại' })).toBeTruthy();
});


test('a pending profile does not block worker jobs and does not appear as a missing profile', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, pending: ['profile'] } }));
  const view = await render(<WorkerSection id="worker-offers" onBack={() => undefined} />);
  expect(screen.queryByText('Đang tải')).toBeNull();
  await view.rerender(<WorkerSection id="worker-profile" onBack={() => undefined} />);
  expect(screen.getByText('Đang tải')).toBeTruthy();
  expect(screen.queryByLabelText('Tạo hồ sơ nghề')).toBeNull();
  expect(screen.queryByLabelText('Lưu hồ sơ nghề')).toBeNull();
});

test('a pending payout account does not hide settlement information or imply no account', async () => {
  jest.mocked(useWorkerData).mockReturnValue(controller({ data: { ...empty, pending: ['payout'] } }));
  await render(<WorkerSection id="worker-payout" onBack={() => undefined} />);
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
  expect(screen.getAllByText('Đang tải tài khoản nhận tiền').length).toBeGreaterThan(0);
  expect(screen.queryByText('Chưa liên kết')).toBeNull();
});
