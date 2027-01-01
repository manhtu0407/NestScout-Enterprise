import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { loadKaelConversation } from '@/features/shared';
import { useTrailActions } from '@/features/onboarding';
import { welcomeGuides } from '@/features/onboarding/trail-stops';

import { HorizonEntry } from './horizon-entry';
import { TrailHost } from './trail-host';
import { useWorkerData } from './use-worker-data';

const mockAccess = {
  phase: 'client', identity: 'verified', userId: 'customer-a', horizonDraft: null, notice: null, pendingMode: null,
  updateHorizonDraft: jest.fn(), clearHorizonDraft: jest.fn(), dismissNotice: jest.fn(), prepareHorizonDraftTransfer: jest.fn(),
  setIntent: jest.fn(), switchMode: jest.fn(), cancelModeRequest: jest.fn(),
};

const mockService = {
  evaluate: jest.fn(),
  progress: jest.fn(),
  conclude: jest.fn(),
};

const mockPush = jest.fn();

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess, EntryRedirect: () => null }));
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: {} }) }));
jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, dismissTo: jest.fn() }), usePathname: () => '/', useGlobalSearchParams: () => ({}), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
const mockConsent = { status: 'ready', granted: true };
const mockGrant = jest.fn();
jest.mock('./use-ai-consent', () => ({ useAiConsent: () => ({ ...mockConsent, set: mockGrant, markRequired: jest.fn() }) }));
jest.mock('./use-customer-data', () => ({
  useCustomerData: jest.fn(() => ({
    data: { requests: [], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: 'ready', loaded: true, refresh: jest.fn(), togglePin: jest.fn(),
  })),
}));
jest.mock('./use-worker-data', () => ({
  useWorkerData: jest.fn(() => ({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], notifications: [] },
    status: 'idle', loaded: false, refresh: jest.fn(), performProfile: jest.fn(),
  })),
}));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), streamKaelTurn: jest.fn(), loadKaelConversation: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
});

jest.setTimeout(20000);

const measure = jest.fn();
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function HelpRow() {
  const actions = useTrailActions();
  return <Pressable accessibilityLabel="Hướng dẫn dùng Kael" onPress={() => actions?.replay('kael')}/>;
}

const renderEntry = () => render(<SafeAreaProvider initialMetrics={metrics}><TrailHost><HorizonEntry/><HelpRow/></TrailHost></SafeAreaProvider>);

async function elapse(milliseconds: number) {
  for (let left = milliseconds; left > 0; left -= 100) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(left, 100)); });
}

async function placeLayer() {
  const layer = screen.queryByTestId('trail-layer');
  if (layer !== null) await fireEvent(layer, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
  await elapse(1500);
}

async function openHome() {
  await renderEntry();
  await elapse(2100);
  await placeLayer();
}

async function press(label: string) {
  await fireEvent.press(screen.getByLabelText(label));
  await elapse(1500);
}

beforeAll(() => {
  Object.assign(View.prototype, { measureInWindow: measure });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  measure.mockImplementation((callback: (x: number, y: number, width: number, height: number) => void) => callback(20, 700, 300, 60));
  mockConsent.status = 'ready';
  mockConsent.granted = true;
  mockAccess.phase = 'client';
  mockAccess.userId = 'customer-a';
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  jest.mocked(loadKaelConversation).mockResolvedValue({ conversationId: null, busy: false, messages: [], tasks: [], approvals: [] });
});

afterEach(() => {
  jest.useRealTimers();
});

function readyWorker() {
  mockAccess.phase = 'worker';
  mockAccess.userId = 'pro-a';
  (useWorkerData as jest.Mock).mockReturnValue({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], notifications: [] },
    status: 'ready', loaded: true, refresh: jest.fn(), performProfile: jest.fn(),
  });
}

test('a new customer is offered the guide over the real home and stays free to decline', async () => {
  await openHome();
  expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', welcomeGuides.client, expect.any(AbortSignal));
  expect(screen.getByText('Để Kael dẫn bạn đi nhé!')).toBeTruthy();
  expect(screen.getByLabelText('Nhắn Kael')).toBeTruthy();
  await press('Để sau');
  expect(screen.queryByText('Để Kael dẫn bạn đi nhé!')).toBeNull();
  expect(mockService.conclude).toHaveBeenCalledWith('customer-a', welcomeGuides.client, 'skipped');
});

test('an account the service does not name sees the home alone', async () => {
  mockService.evaluate.mockResolvedValue({ show: false });
  await openHome();
  expect(screen.queryByTestId('trail-tip')).toBeNull();
  expect(screen.getByLabelText('Nhắn Kael')).toBeTruthy();
});

test('focusing the real message box moves the guide out of the way and on to the next control', async () => {
  await openHome();
  await press('Đi thôi');
  expect(screen.getByText('Kể việc ở đây')).toBeTruthy();
  const box = screen.getByLabelText('Nhắn Kael');
  await fireEvent(box, 'focus');
  await elapse(1500);
  expect(screen.queryByTestId('trail-tip')).toBeNull();
  await fireEvent(box, 'blur');
  await elapse(1500);
  expect(screen.getByText('Gửi kèm một tấm ảnh')).toBeTruthy();
});

test('when AI sharing is not yet on, the guide leads to the real switch and never turns it on', async () => {
  mockConsent.granted = false;
  await openHome();
  await press('Đi thôi');
  await press('Tiếp');
  await press('Tiếp');
  expect(screen.getByText('Bạn cho phép thì Kael mới trả lời.')).toBeTruthy();
  await press('Tiếp');
  expect(mockPush).toHaveBeenCalledWith('/me');
  expect(mockGrant).not.toHaveBeenCalled();
});

test('the menu stop opens the real menu and points inside it', async () => {
  await openHome();
  await press('Đi thôi');
  await press('Tiếp');
  await press('Tiếp');
  expect(screen.queryByText('Hoạt động')).toBeNull();
  await press('Tiếp');
  expect(screen.getByText('Hoạt động')).toBeTruthy();
  expect(mockService.progress).toHaveBeenLastCalledWith('customer-a', welcomeGuides.client, 6);
  expect(mockService.conclude).not.toHaveBeenCalled();
});

test('the road about Kael points at the real message box and the real way-of-working button, and changes nothing', async () => {
  mockService.evaluate.mockResolvedValue({ show: false });
  await openHome();
  await press('Hướng dẫn dùng Kael');
  await placeLayer();
  expect(screen.getByText('Làm quen với Kael nhé!')).toBeTruthy();
  await press('Đi thôi');
  expect(screen.getByText('Nhắn Kael ở đây')).toBeTruthy();
  expect(screen.getByTestId('trail-ring')).toBeTruthy();
  const mode = screen.getByLabelText(/Chế độ Kael/).props.accessibilityLabel;
  await press('Tiếp');
  expect(screen.getByText('Chọn cách Kael làm việc')).toBeTruthy();
  expect(screen.getByTestId('trail-ring')).toBeTruthy();
  expect(screen.getByLabelText(/Chế độ Kael/).props.accessibilityLabel).toBe(mode);
  await press('Bỏ qua');
  expect(screen.queryByTestId('trail-tip')).toBeNull();
  expect(mockService.progress).not.toHaveBeenCalled();
  expect(mockService.conclude).not.toHaveBeenCalled();
});

test('a new worker is led by the worker road, stored under the worker guide', async () => {
  readyWorker();
  await openHome();
  expect(mockService.evaluate).toHaveBeenCalledWith('pro-a', welcomeGuides.worker, expect.any(AbortSignal));
  await press('Đi thôi');
  expect(screen.getByText('Hồ sơ, việc và tiền đều ở đây.')).toBeTruthy();
  await press('Bỏ qua');
  expect(mockService.conclude).toHaveBeenCalledWith('pro-a', welcomeGuides.worker, 'skipped');
});
