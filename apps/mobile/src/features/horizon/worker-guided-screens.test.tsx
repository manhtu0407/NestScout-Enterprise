import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, View } from 'react-native';

import { contextualGuides, guideChrome, journeyGuides } from '@/features/onboarding';
import { readWorkerSettlements, type WorkerSettlement } from '@/features/shared';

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
const chrome = guideChrome('vi');
const hidden = { includeHiddenElements: true };
const empty: WorkerData = { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], payout: null, notifications: [] };

const offer = { invitation_id: 'invite-1', quote_id: 'q', quote_version: 1, scope: 'Sửa vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: new Date(Date.now() + 3_600_000).toISOString(), basis: 'Báo giá' };
const offerCard = { kind: 'offer' as const, ref_id: 'invite-1', title: 'Sửa vòi nước', description: 'Sửa vòi nước\nBị rò', photo_count: 1, location: '', customer_label: '', updated_at: null };
const assigned = { job_id: 'job-1', stage: 'assigned' as const, version: 1, scope: 'Sửa ống thoát nước', amount_minor: 600000, currency: 'VND' as const };

const record = {
  profile_id: 'p1', display_name: 'Minh Anh', trade: 'Thợ điện nước', area: 'Quận 7', experience_years: 6, skills: ['Thay vòi'], about: 'Giới thiệu', radius_km: 5,
  accepting_jobs: true, service_ids: ['water'], listed: false, certificates: [], review_count: 0, rating_average: 0, completed_jobs: 0, strengths: [], reviews: [], documents: [], missing_items: [],
} as unknown as NonNullable<WorkerData['profile']>;

function settlement(payoutEnabled: boolean): WorkerSettlement {
  return { jobId: 'job-1', requestId: 'request-1', status: 'closed', agreedMinor: 600000, currency: 'VND', customerSettled: true, payoutEnabled, createdAt: '2026-11-01T00:00:00Z', closedAt: null, payout: null };
}

function controller(data: Partial<WorkerData> = {}, overrides: Partial<WorkerDataController> = {}): WorkerDataController {
  return { data: { ...empty, ...data }, status: 'ready', loaded: true, refresh: jest.fn(), perform: jest.fn(), performProfile: jest.fn(), performPayout: jest.fn(), markRead: jest.fn().mockResolvedValue(undefined), ...overrides } as WorkerDataController;
}

beforeAll(() => {
  Object.assign(View.prototype, {
    measureInWindow(this: { props?: { testID?: string } }, callback: (x: number, y: number, width: number, height: number) => void) {
      if (this.props?.testID === 'guide-spotlight-area') callback(0, 0, area.width, area.height);
      else callback(20, 120, 360, 100);
    },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAccess.phase = 'worker';
  mockAccess.userId = 'worker-1';
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  jest.mocked(readWorkerSettlements).mockResolvedValue([]);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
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
  const view = await render(<WorkerSection id={id} onBack={jest.fn()} />);
  await elapse(1000);
  if (screen.queryByTestId('guide-spotlight-area', hidden) !== null) {
    await fireEvent(screen.getByTestId('guide-spotlight-area', hidden), 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...area } } });
    await elapse(500);
  }
  return view;
}

const ring = () => screen.queryByTestId('guide-spotlight', hidden);
const next = async () => {
  await fireEvent.press(screen.getByLabelText('Tiếp'));
  await elapse(500);
};

describe('Worker profile and areas', () => {
  test.each(['worker-profile', 'worker-areas'])('%s rings the profile tabs when the profile is saved', async id => {
    await open(id, controller({ profile: record }));
    expect(mockService.evaluate).toHaveBeenCalledWith('worker-1', contextualGuides.readiness.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    expect(screen.getByText(contextualGuides.readiness.steps[0]!.copy.vi.title)).toBeTruthy();
  });

  test('still rings the tabs when the worker has no profile yet', async () => {
    await open('worker-profile', controller({ profile: null }));
    expect(ring()).not.toBeNull();
  });

  test('the Accepting-jobs step has no control on this screen, so it explains rather than highlights', async () => {
    await open('worker-profile', controller({ profile: record }));
    const online = contextualGuides.readiness.steps.findIndex(step => step.id === 'online');
    for (let press = 0; press < online; press += 1) await next();
    expect(ring()).toBeNull();
    expect(screen.queryByTestId('guide-target-note', hidden)).toBeNull();
    expect(screen.getByText(contextualGuides.readiness.steps[online]!.copy.vi.title)).toBeTruthy();
  });
});

describe('Worker offers and jobs', () => {
  test('a populated offers list rings the first offer', async () => {
    await open('worker-offers', controller({ snapshot: { ...empty.snapshot, offers: [offer] }, cards: [offerCard] }));
    expect(mockService.evaluate).toHaveBeenCalledWith('worker-1', contextualGuides.offers.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    expect(screen.queryByTestId('guide-target-note', hidden)).toBeNull();
  });

  test('an empty offers list shows no ring and says why', async () => {
    await open('worker-offers', controller());
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('accepted jobs ring the first job and an empty stage explains', async () => {
    const view = await open('worker-assigned', controller({ snapshot: { ...empty.snapshot, jobs: [assigned] } }));
    expect(mockService.evaluate).toHaveBeenCalledWith('worker-1', contextualGuides.jobs.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    await view.unmount();
    await open('worker-assigned', controller());
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });
});

describe('Worker holding', () => {
  const held = { ...offer, basis: 'booking_hold' };

  test('a held slot remains guided while QR deposit is described as upcoming', async () => {
    await open('worker-holding', controller({ snapshot: { ...empty.snapshot, offers: [held] }, cards: [offerCard] }));
    expect(mockService.evaluate).toHaveBeenCalledWith('worker-1', contextualGuides.offers.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    const hold = contextualGuides.offers.steps.findIndex(step => step.id === 'hold');
    for (let press = 0; press < hold; press += 1) await next();
    expect(screen.queryByText(chrome.upcoming)).toBeNull();
    expect(screen.getByText(/Đặt cọc bằng mã QR sắp ra mắt/)).toBeTruthy();
    expect(ring()).not.toBeNull();
  });

  test('with nothing held the screen explains and the guide does not pretend to highlight', async () => {
    await open('worker-holding', controller());
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });
});

describe('Worker earnings and payout', () => {
  test.each(['worker-earnings', 'worker-payout'])('%s rings the summary with and without data', async id => {
    await open(id, controller());
    expect(mockService.evaluate).toHaveBeenCalledWith('worker-1', contextualGuides.earnings.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
  });

  test('the payout step says the process is unconfirmed while settlements load, without a coming-soon badge', async () => {
    jest.mocked(readWorkerSettlements).mockReturnValue(new Promise(() => undefined));
    await open('worker-payout', controller());
    await next();
    expect(screen.getByText(contextualGuides.earnings.steps[1]!.copy.vi.body)).toBeTruthy();
    expect(screen.queryByText(chrome.upcoming)).toBeNull();
  });

  test('the payout step stays unconfirmed when settlements are unavailable', async () => {
    jest.mocked(readWorkerSettlements).mockRejectedValue(new Error('offline'));
    await open('worker-payout', controller());
    await next();
    expect(screen.queryByText(chrome.upcoming)).toBeNull();
    expect(screen.getByText(contextualGuides.earnings.steps[1]!.copy.vi.body)).toBeTruthy();
  });

  test('the payout step is upcoming when settlements exist and payout is off', async () => {
    jest.mocked(readWorkerSettlements).mockResolvedValue([settlement(false)]);
    await open('worker-payout', controller());
    await next();
    expect(screen.getByText(chrome.upcoming)).toBeTruthy();
  });

  test('the payout step uses the enabled wording, which still says the withdraw button is not open', async () => {
    jest.mocked(readWorkerSettlements).mockResolvedValue([settlement(true)]);
    await open('worker-payout', controller());
    await next();
    const step = journeyGuides.worker.steps.find(item => item.id === 'payout')!;
    expect(screen.getByText(step.readyCopy!.vi.body)).toBeTruthy();
    expect(screen.queryByText(chrome.upcoming)).toBeNull();
    expect(screen.getByLabelText('Rút về ngân hàng, chưa mở').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe('Worker guide lifecycle', () => {
  test.each([
    ['still loading', { loaded: false, status: 'loading' as const }],
    ['failed to load', { loaded: false, status: 'error' as const }],
  ])('no guide is shown while the data is %s', async (_label, state) => {
    await open('worker-offers', controller({}, state));
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-guide', hidden)).toBeNull();
  });

  test('a customer session on a worker section gets no worker guide', async () => {
    mockAccess.phase = 'client';
    await open('worker-offers', controller());
    expect(mockService.evaluate).not.toHaveBeenCalled();
  });

  test('leaving the screen mid-guide leaves no guide timer behind and records nothing', async () => {
    const worker = controller({ snapshot: { ...empty.snapshot, offers: [offer] }, cards: [offerCard] });
    mockService.evaluate.mockResolvedValue({ show: false });
    const plain = await open('worker-offers', worker);
    await plain.unmount();
    await elapse(3000);
    const baseline = jest.getTimerCount();
    mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
    const view = await open('worker-offers', worker);
    expect(ring()).not.toBeNull();
    const cleared = jest.spyOn(globalThis, 'clearInterval');
    await view.unmount();
    await elapse(3000);
    expect(cleared).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(baseline);
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('skipping on a worker screen records only that guide', async () => {
    await open('worker-offers', controller({ snapshot: { ...empty.snapshot, offers: [offer] }, cards: [offerCard] }));
    await fireEvent.press(screen.getByLabelText('Để sau'));
    await elapse(500);
    expect(mockService.conclude).toHaveBeenCalledTimes(1);
    expect(mockService.conclude).toHaveBeenCalledWith('worker-1', contextualGuides.offers.ref, 'skipped');
  });
});
