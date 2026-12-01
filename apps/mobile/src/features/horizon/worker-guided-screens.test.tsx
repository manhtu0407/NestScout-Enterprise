import { act, render, screen } from '@testing-library/react-native';

import { readWorkerSettlements } from '@/features/shared';

import type { WorkerData, WorkerDataController } from './use-worker-data';
import { useWorkerData } from './use-worker-data';
import { WorkerSection } from './worker-sections';

const mockAccess = { identity: 'verified', userId: 'worker-1', phase: 'worker', workerStatus: 'authorized' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));
jest.mock('./use-worker-data', () => ({ useWorkerData: jest.fn() }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), readWorkerSettlements: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000123' }));

const area = { width: 400, height: 800 };
const hidden = { includeHiddenElements: true };
const empty: WorkerData = { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], payout: null, notifications: [] };

const offer = { invitation_id: 'invite-1', quote_id: 'q', quote_version: 1, scope: 'Sửa vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: new Date(Date.now() + 3_600_000).toISOString(), basis: 'Báo giá' };
const offerCard = { kind: 'offer' as const, ref_id: 'invite-1', title: 'Sửa vòi nước', description: 'Sửa vòi nước\nBị rò', photo_count: 1, location: '', customer_label: '', updated_at: null };
const assigned = { job_id: 'job-1', stage: 'assigned' as const, version: 1, scope: 'Sửa ống thoát nước', amount_minor: 600000, currency: 'VND' as const };

const record = {
  profile_id: 'p1', display_name: 'Minh Anh', trade: 'Thợ điện nước', area: 'Quận 7', experience_years: 6, skills: ['Thay vòi'], about: 'Giới thiệu', radius_km: 5,
  accepting_jobs: true, service_ids: ['water'], listed: false, certificates: [], review_count: 0, rating_average: 0, completed_jobs: 0, strengths: [], reviews: [], documents: [], missing_items: [],
} as unknown as NonNullable<WorkerData['profile']>;


function controller(data: Partial<WorkerData> = {}, overrides: Partial<WorkerDataController> = {}): WorkerDataController {
  return { data: { ...empty, ...data }, status: 'ready', loaded: true, refresh: jest.fn(), perform: jest.fn(), performProfile: jest.fn(), performPayout: jest.fn(), markRead: jest.fn().mockResolvedValue(undefined), ...overrides } as WorkerDataController;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAccess.phase = 'worker';
  mockAccess.userId = 'worker-1';
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  jest.mocked(readWorkerSettlements).mockResolvedValue([]);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function elapse(milliseconds: number) {
  await act(async () => { jest.advanceTimersByTime(milliseconds); });
}

async function open(id: string, worker: WorkerDataController) {
  jest.mocked(useWorkerData).mockReturnValue(worker);
  await render(<WorkerSection id={id} onBack={jest.fn()} />);
  await elapse(3000);
}


test.each([
  ['worker-profile', { profile: record }],
  ['worker-areas', { profile: record }],
  ['worker-offers', { snapshot: { ...empty.snapshot, offers: [offer] }, cards: [offerCard] }],
  ['worker-holding', {}],
  ['worker-assigned', { snapshot: { ...empty.snapshot, jobs: [assigned] } }],
  ['worker-earnings', {}],
  ['worker-payout', {}],
] as const)('%s opens without a self-starting guide card', async (id, data) => {
  await open(id, controller(data as Partial<WorkerData>));
  expect(mockService.evaluate).not.toHaveBeenCalled();
  expect(mockService.conclude).not.toHaveBeenCalled();
  expect(screen.queryByTestId('screen-guide', hidden)).toBeNull();
  expect(screen.queryByLabelText('Để sau')).toBeNull();
});

test('populated offer and assigned-job lists keep their real work content without a guide', async () => {
  const worker = controller({ snapshot: { ...empty.snapshot, offers: [offer], jobs: [assigned] }, cards: [offerCard] });
  await open('worker-offers', worker);
  expect(screen.getByText('Sửa vòi nước', { exact: true })).toBeTruthy();
  expect(screen.queryByTestId('screen-guide')).toBeNull();
});

test('a held slot retains its operational warning without a guide', async () => {
  const held = { ...offer, basis: 'booking_hold' };
  await open('worker-holding', controller({ snapshot: { ...empty.snapshot, offers: [held] }, cards: [offerCard] }));
  expect(screen.getByText(/không bắt đầu di chuyển trước khi xác nhận đơn/)).toBeTruthy();
  expect(screen.queryByTestId('screen-guide')).toBeNull();
});

test('the offers screen still shows the offer itself', async () => {
  await open('worker-offers', controller({ snapshot: { ...empty.snapshot, offers: [offer] }, cards: [offerCard] }));
  expect(screen.getAllByText(/Sửa vòi nước/).length).toBeGreaterThan(0);
});

test.each(['loading', 'error'] as const)('the offers screen stays guide free when %s', async status => {
  await open('worker-offers', controller({}, { loaded: false, status }));
  expect(mockService.evaluate).not.toHaveBeenCalled();
  expect(screen.queryByTestId('screen-guide')).toBeNull();
});
