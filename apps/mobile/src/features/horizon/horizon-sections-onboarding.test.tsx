import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { TextInput } from 'react-native';

import { contextualGuides, journeyGuides, takeOnboardingReplay } from '@/features/onboarding';

import { SectionRoute } from './horizon-sections';

const mockAccess = { identity: 'verified', userId: 'customer-a', phase: 'client', workerStatus: 'none' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));

jest.mock('./use-customer-data', () => ({
  useCustomerData: () => ({
    data: { requests: [], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, settings: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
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

test('the requests screen offers its guide once the data has loaded and remembers a skip', async () => {
  await openSection('requests');
  expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.requests.ref, expect.any(AbortSignal));
  expect(screen.getByText(contextualGuides.requests.steps[0]!.copy.vi.title)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Để sau'));
  await elapse(400);
  expect(mockService.conclude).toHaveBeenCalledWith('customer-a', contextualGuides.requests.ref, 'skipped');
  expect(screen.queryByTestId('screen-guide')).toBeNull();
});

test('the quotes screen has its own guide, separate from the requests guide', async () => {
  await openSection('quotes');
  expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.quotes.ref, expect.any(AbortSignal));
  expect(mockService.evaluate).not.toHaveBeenCalledWith('customer-a', contextualGuides.requests.ref, expect.anything());
});

test('a screen with a guide already seen stays clean', async () => {
  mockService.evaluate.mockResolvedValue({ show: false });
  await openSection('requests');
  expect(screen.queryByTestId('screen-guide')).toBeNull();
});

test('a screen without a guide never asks the service', async () => {
  await openSection('settings');
  expect(mockService.evaluate).not.toHaveBeenCalled();
});

test('the guide step link opens the screen it names without recording anything', async () => {
  await openSection('requests');
  await fireEvent.press(screen.getByLabelText('Mở Yêu cầu của tôi'));
  expect(mockService.conclude).not.toHaveBeenCalled();
});

test('Help lists the detailed guides and a customer link from the customer guide opens Quotes', async () => {
  await openSection('help');
  await fireEvent.press(screen.getByText(journeyGuides.client.title.vi));
  const index = journeyGuides.client.steps.findIndex(step => step.id === 'quotes');
  for (let count = 0; count < index; count += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
  await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
  await elapse(1000);
  expect(screen.getByLabelText(`Hướng dẫn: ${contextualGuides.quotes.title.vi}`)).toBeTruthy();
  expect(screen.queryByLabelText(`Hướng dẫn: ${journeyGuides.client.title.vi}`)).toBeNull();
  expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.quotes.ref, expect.any(AbortSignal));
  expect(mockService.evaluate).not.toHaveBeenCalledWith('customer-a', journeyGuides.client.ref, expect.anything());
  expect(mockService.conclude).not.toHaveBeenCalled();
  expect(mockService.progress).not.toHaveBeenCalled();
});

test('Help tells an account without service pro access that the service pro guide needs it', async () => {
  await openSection('help');
  expect(screen.getByText(`${journeyGuides.worker.summary.vi} · Cần quyền Thợ để dùng`)).toBeTruthy();
});
