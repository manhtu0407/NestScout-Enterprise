import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';

import { useTrail } from '@/features/onboarding';
import { welcomeGuides } from '@/features/onboarding/trail-stops';

import { SectionRoute } from './horizon-sections';
import { takeKaelHandoff } from './kael-handoff';
import { TrailHost, useTrailHome } from './trail-host';

const mockAccess: Record<string, unknown> = {};
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };
const mockGuest = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn(), retire: jest.fn() };
const doors = { openMenu: jest.fn(), closeMenu: jest.fn(), openMe: jest.fn(), navigate: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService, getGuestOnboardingService: () => mockGuest }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => ({ ...mockAccess }) }));
jest.mock('./terms-gate', () => ({ ...jest.requireActual('./terms-gate'), useTermsCleared: () => true }));
jest.mock('./use-customer-data', () => ({
  useCustomerData: () => ({
    data: { requests: [], quotes: [], savedWorkers: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, settings: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: 'ready', loaded: true, refresh: jest.fn(),
  }),
}));
jest.mock('./use-worker-data', () => ({
  useWorkerData: () => ({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, qualification: null, earnings: [], payout: null, notifications: [] },
    status: 'ready', loaded: true, refresh: jest.fn(), perform: jest.fn(), performProfile: jest.fn(), performPayout: jest.fn(), markRead: jest.fn(),
  }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

function Home() {
  const trail = useTrail();
  useTrailHome('home', useMemo(() => ({ consentNeeded: false, profileMissing: false }), []), doors);
  const view = trail?.view ?? null;
  return <View>
    <Pressable accessibilityLabel="Đi" onPress={trail?.begin}/>
    <View testID={`view-${view?.kind === 'stop' ? view.stop.id : view?.kind ?? 'none'}`}/>
  </View>;
}

async function elapse(milliseconds: number) {
  await act(async () => { await jest.advanceTimersByTimeAsync(milliseconds); });
}

async function openSection(id: string) {
  await renderRouter({ _layout: () => <TrailHost><Stack/></TrailHost>, index: Home, section: SectionRoute }, { initialUrl: '/' });
  await elapse(100);
  await act(() => router.push({ pathname: '/section', params: { id } }));
  await elapse(1000);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  takeKaelHandoff();
  Object.assign(mockAccess, { identity: 'verified', userId: 'customer-a', phase: 'client', workerStatus: 'none', pendingMode: null, switchMode: jest.fn() });
  mockService.evaluate.mockResolvedValue({ show: false });
  mockGuest.evaluate.mockResolvedValue({ show: false });
  for (const write of [mockService.progress, mockService.conclude, mockGuest.progress, mockGuest.conclude, mockGuest.retire]) write.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

test.each([
  ['Hướng dẫn cho Khách hàng', 'client', 'tell'],
  ['Hướng dẫn cho Thợ', 'worker', 'open-menu-profile'],
  ['Hướng dẫn dùng Kael', 'worker', 'talk'],
] as const)('"%s" goes home and walks the real App for a %s who has seen it before', async (title, phase, stop) => {
  mockAccess.phase = phase;
  await openSection('help');
  await fireEvent.press(screen.getByText(title));
  await elapse(500);
  expect(screen).toHavePathname('/');
  expect(screen.getByTestId('view-start')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Đi'));
  expect(screen.getByTestId(`view-${stop}`)).toBeTruthy();
  expect(mockService.progress).not.toHaveBeenCalled();
  expect(mockService.conclude).not.toHaveBeenCalled();
});

test('the guide of the other role switches first, and starts only once the role has changed', async () => {
  await openSection('help');
  await fireEvent.press(screen.getByText('Hướng dẫn cho Thợ'));
  await elapse(500);
  expect(mockAccess.switchMode).toHaveBeenCalledWith('worker');
  expect(screen).toHavePathname('/section');
  mockAccess.phase = 'worker';
  await act(() => router.setParams({ sample: '1' }));
  await elapse(500);
  expect(screen).toHavePathname('/');
  expect(mockService.evaluate).toHaveBeenLastCalledWith('customer-a', welcomeGuides.worker, expect.any(AbortSignal));
  expect(screen.getByTestId('view-start')).toBeTruthy();
});

test('a guest walks the guest road again from Help', async () => {
  Object.assign(mockAccess, { identity: 'unverified', userId: null, phase: 'guest' });
  await openSection('help');
  expect(screen.queryByText('Hướng dẫn dùng Kael')).toBeNull();
  await fireEvent.press(screen.getByText('Hướng dẫn cho Khách'));
  await elapse(500);
  expect(screen).toHavePathname('/');
  expect(screen.getByTestId('view-start')).toBeTruthy();
  expect(mockGuest.conclude).not.toHaveBeenCalled();
});

test('asking Kael from Help goes home with the question ready in the box', async () => {
  await openSection('help');
  await fireEvent.press(screen.getByLabelText('Hỏi Kael, Trò chuyện'));
  await elapse(500);
  expect(screen).toHavePathname('/');
  expect(takeKaelHandoff()).toEqual({ prompt: 'Kael ơi, mình cần giúp khi dùng NestScout.', fresh: false });
});

test.each([
  ['client', 'requests'], ['client', 'quotes'], ['client', 'saved'], ['client', 'notifications'], ['client', 'settings'], ['client', 'help'],
  ['worker', 'worker-profile'], ['worker', 'worker-areas'], ['worker', 'worker-offers'], ['worker', 'worker-holding'], ['worker', 'worker-assigned'], ['worker', 'worker-earnings'], ['worker', 'worker-payout'],
] as const)('a new %s who opens %s first is not met by the start card there', async (phase, id) => {
  mockAccess.phase = phase;
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  await openSection(id);
  expect(screen.queryByTestId('trail-layer')).toBeNull();
  expect(mockService.conclude).not.toHaveBeenCalled();
  await act(() => router.back());
  await elapse(500);
  expect(screen.getByTestId('view-start')).toBeTruthy();
});
