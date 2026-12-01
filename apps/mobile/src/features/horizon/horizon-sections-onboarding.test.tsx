import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { TextInput } from 'react-native';

import { journeyGuides, takeOnboardingReplay } from '@/features/onboarding';

import { SectionRoute } from './horizon-sections';

const mockAccess = { identity: 'verified', userId: 'customer-a', phase: 'client', workerStatus: 'none' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));

jest.mock('./use-customer-data', () => ({
  useCustomerData: () => ({
    data: { requests: [], quotes: [], savedWorkers: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, settings: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: 'ready', loaded: true, refresh: jest.fn(),
  }),
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

function Home() {
  return <TextInput accessibilityLabel="Draft" />;
}

const replayLabel = 'Xem lại hướng dẫn làm quen, Giới thiệu nhanh cách dùng NestScout và Kael';

function mount() {
  return renderRouter({ index: Home, section: SectionRoute }, { initialUrl: '/' });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  mockAccess.phase = 'client';
  mockAccess.workerStatus = 'none';
  takeOnboardingReplay();
  mockAccess.identity = 'verified';
  mockAccess.userId = 'customer-a';
});

test('replaying the tour from Help goes back to home and leaves a replay request for it', async () => {
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id: 'help' } }));
  await fireEvent.press(screen.getByLabelText(replayLabel));
  expect(screen).toHavePathname('/');
  expect(takeOnboardingReplay()).toBe(true);
  expect(takeOnboardingReplay()).toBe(false);
});

test('a guest is not offered the replay', async () => {
  mockAccess.identity = 'unverified';
  mockAccess.userId = '';
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id: 'help' } }));
  expect(screen.getByText('Trợ giúp')).toBeTruthy();
  expect(screen.queryByLabelText(replayLabel)).toBeNull();
  expect(takeOnboardingReplay()).toBe(false);
});

afterEach(() => {
  jest.useRealTimers();
});

async function elapse(milliseconds: number) {
  await act(async () => { jest.advanceTimersByTime(milliseconds); });
}

async function openSection(id: string) {
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id } }));
  await elapse(1000);
}

test.each(['requests', 'quotes', 'saved', 'notifications', 'settings'])('the %s screen opens without a self-starting guide card', async id => {
  await openSection(id);
  expect(mockService.evaluate).not.toHaveBeenCalled();
  expect(mockService.conclude).not.toHaveBeenCalled();
  expect(screen.queryByTestId('screen-guide')).toBeNull();
  expect(screen.queryByLabelText('Để sau')).toBeNull();
});

test('Help lists the detailed guides and a customer link from the customer guide opens Quotes without another guide card', async () => {
  await openSection('help');
  await fireEvent.press(screen.getByText(journeyGuides.client.title.vi));
  const index = journeyGuides.client.steps.findIndex(step => step.id === 'quotes');
  for (let count = 0; count < index; count += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
  await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
  await elapse(1000);
  expect(screen.getByText('Báo giá', { exact: true })).toBeTruthy();
  expect(screen.queryByTestId('screen-guide')).toBeNull();
  expect(screen.queryByLabelText(`Hướng dẫn: ${journeyGuides.client.title.vi}`)).toBeNull();
  expect(mockService.evaluate).not.toHaveBeenCalled();
  expect(mockService.conclude).not.toHaveBeenCalled();
  expect(mockService.progress).not.toHaveBeenCalled();
});

test('Help tells an account without service pro access that the service pro guide needs it', async () => {
  await openSection('help');
  expect(screen.getByText(`${journeyGuides.worker.summary.vi} · Cần quyền Thợ để dùng`)).toBeTruthy();
});
