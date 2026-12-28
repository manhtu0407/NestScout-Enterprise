import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTrail, useTrailActions, type TrailFacts, type TrailRole } from '@/features/onboarding';
import { trails } from '@/features/onboarding/trail-stops';
import { readConsent, readWorkerSettlements, recordConsent } from '@/features/shared';

import { RequestsRoute, SectionRoute } from './horizon-sections';
import { MeRoute } from './me-route';
import { consumeSidebarReturn } from './sidebar-return';
import { TrailHost, useTrailHome } from './trail-host';

const mockAccess: Record<string, unknown> = {};
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };
const mockGuest = { ...mockService, retire: jest.fn() };
const mockTerms = { cleared: true };
const doors = { openMenu: jest.fn(), closeMenu: jest.fn(), openMe: jest.fn(), navigate: jest.fn() };
const drawn = { home: 0 };
const home: { facts: TrailFacts } = { facts: { consentNeeded: false, profileMissing: false } };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService, getGuestOnboardingService: () => mockGuest }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));
jest.mock('./terms-gate', () => ({ ...jest.requireActual('./terms-gate'), useTermsCleared: () => mockTerms.cleared }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), readConsent: jest.fn(), recordConsent: jest.fn(), readWorkerSettlements: jest.fn() }));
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

jest.setTimeout(20000);

function Home() {
  const trail = useTrail();
  const actions = useTrailActions();
  const [reported, setReported] = useState(home.facts);
  const facts = useMemo(() => reported, [reported]);
  useEffect(() => { drawn.home += 1; });
  const [menu, setMenu] = useState(false);
  useTrailHome(menu ? 'menu' : 'home', facts, doors);
  return <View>
    <Pressable accessibilityLabel="Đi" onPress={trail?.begin}/>
    <Pressable accessibilityLabel="Tiếp ở nhà" onPress={trail?.next}/>
    <Pressable accessibilityLabel="Đi đường về Kael" onPress={() => actions?.replay('kael')}/>
    <Pressable accessibilityLabel="Báo lại y như cũ" onPress={() => setReported(now => ({ ...now }))}/>
    <Pressable accessibilityLabel="Mở menu ở nhà" onPress={() => setMenu(true)}/>
    <View testID={`view-${trail?.view?.kind ?? 'none'}`}/>
  </View>;
}

async function elapse(milliseconds: number) {
  for (let left = milliseconds; left > 0; left -= 100) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(left, 100)); });
}

function signedInAs(role: TrailRole) {
  Object.assign(mockAccess, role === 'guest'
    ? { phase: 'guest', identity: 'unverified', userId: null, workerStatus: 'none', setIntent: jest.fn() }
    : { phase: role, identity: 'verified', userId: `${role}-a`, workerStatus: role === 'worker' ? 'authorized' : 'none', setIntent: jest.fn() });
}

async function startAt(role: TrailRole, stop: string, facts: Partial<TrailFacts> = {}) {
  signedInAs(role);
  home.facts = { consentNeeded: false, profileMissing: false, ...facts };
  mockService.evaluate.mockResolvedValue({ show: true, step: trails[role].stops.findIndex(({ id }) => id === stop) });
  await renderRouter({ _layout: () => <TrailHost><Stack/></TrailHost>, index: Home, me: MeRoute, requests: RequestsRoute, section: SectionRoute, phone: () => null }, { initialUrl: '/' });
  await elapse(100);
  await fireEvent.press(screen.getByLabelText('Đi'));
}

async function arrive(path: Parameters<typeof router.push>[0]) {
  await act(async () => router.push(path));
  await elapse(100);
  await fireEvent(screen.getByTestId('trail-layer'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
  await elapse(1500);
}

const section = (id: string) => ({ pathname: '/section' as const, params: { id } });

beforeAll(() => {
  Object.assign(View.prototype, { measureInWindow: (report: (x: number, y: number, width: number, height: number) => void) => report(20, 300, 350, 60) });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  consumeSidebarReturn();
  mockTerms.cleared = true;
  for (const write of [mockService.progress, mockService.conclude, mockGuest.retire]) write.mockResolvedValue(undefined);
  jest.mocked(readConsent).mockResolvedValue(false);
  jest.mocked(recordConsent).mockResolvedValue(undefined as never);
  jest.mocked(readWorkerSettlements).mockResolvedValue([]);
});

afterEach(() => {
  jest.useRealTimers();
});

test.each([
  ['client', 'open-security', '/me', 'Vào Đăng nhập và bảo mật', { consentNeeded: true }],
  ['client', 'share', section('security'), 'Bạn bật, Kael mới trả lời', { consentNeeded: true }],
  ['client', 'stages', '/requests', 'Việc đi qua ba bước', {}],
  ['client', 'agree', section('quotes'), 'Bạn duyệt giá, thợ mới làm', {}],
  ['worker', 'create-profile', section('worker-profile'), 'Tạo hồ sơ nghề ở đây', { profileMissing: true }],
  ['worker', 'areas', section('worker-profile'), 'Chọn nơi bạn muốn làm', { profileMissing: true }],
  ['worker', 'job-stages', section('worker-offers'), 'Một việc đi từng bước', {}],
  ['worker', 'earnings', section('worker-earnings'), 'Xem tiền công mỗi ngày', {}],
  ['guest', 'sign-in', '/me', 'Cần thợ hay làm thợ?', {}],
] as const)('the real page holds the control of the %s stop %s', async (role, stop, path, title, facts) => {
  await startAt(role, stop, facts);
  await arrive(path);
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.getByTestId('trail-ring')).toBeTruthy();
});

test('only the person turns Kael on, with the real switch, and the guide thanks them', async () => {
  await startAt('client', 'share', { consentNeeded: true });
  await arrive(section('security'));
  expect(recordConsent).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('switch', { name: /Chia sẻ dữ liệu với Kael/ }));
  await elapse(1500);
  expect(recordConsent).toHaveBeenCalledTimes(1);
  expect(recordConsent).toHaveBeenCalledWith('client-a', 'ai_sharing', true, expect.any(String), expect.any(AbortSignal));
  expect(screen.getByText('Kael nghe bạn rồi!')).toBeTruthy();
});

test.each([
  [true, 'Công tắc luôn ở tay bạn'],
  [false, 'Bạn bật, Kael mới trả lời'],
])('the road about Kael ends at the real switch (Kael on: %s) and leaves it as it is', async (granted, title) => {
  jest.mocked(readConsent).mockResolvedValue(granted);
  await startAt('worker', 'open-menu-profile', { consentNeeded: !granted });
  await fireEvent.press(screen.getByLabelText('Đi đường về Kael'));
  await fireEvent.press(screen.getByLabelText('Đi'));
  await fireEvent.press(screen.getByLabelText('Tiếp ở nhà'));
  await fireEvent.press(screen.getByLabelText('Tiếp ở nhà'));
  await arrive('/me');
  expect(screen.getByText('Vào Đăng nhập và bảo mật')).toBeTruthy();
  await arrive(section('security'));
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.getByTestId('trail-ring')).toBeTruthy();
  expect(recordConsent).not.toHaveBeenCalled();
});

test('a guest who taps a sign-in button is done with the guide', async () => {
  await startAt('guest', 'sign-in');
  await arrive('/me');
  await fireEvent.press(screen.getByLabelText('Đăng nhập với vai trò Khách hàng'));
  await elapse(500);
  expect(screen).toHavePathname('/phone');
  expect(mockGuest.conclude).toHaveBeenCalledWith('guest', expect.anything(), 'completed');
});

test('nothing is offered before the terms are agreed to', async () => {
  mockTerms.cleared = false;
  await startAt('client', 'tell');
  expect(screen.getByTestId('view-none')).toBeTruthy();
  expect(mockService.conclude).not.toHaveBeenCalled();
});

test('a page the guide does not cover stays free of it', async () => {
  await startAt('client', 'stages');
  await act(async () => router.push(section('settings')));
  await elapse(1500);
  expect(screen.queryByTestId('trail-tip')).toBeNull();
});

test('at home the guide opens the menu and the Me tab through the home screen itself', async () => {
  await startAt('client', 'open-menu');
  await fireEvent.press(screen.getByLabelText('Tiếp ở nhà'));
  expect(doors.openMenu).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/');
});

test('reporting the same place and facts again does not redraw the app around the home screen', async () => {
  await startAt('client', 'open-menu');
  await elapse(1500);
  const before = drawn.home;
  await fireEvent.press(screen.getByLabelText('Báo lại y như cũ'));
  await elapse(200);
  expect(drawn.home - before).toBe(1);
});

test('inside the menu the guide opens a page the way the menu does', async () => {
  await startAt('client', 'open-requests');
  await fireEvent.press(screen.getByLabelText('Mở menu ở nhà'));
  await fireEvent.press(screen.getByLabelText('Tiếp ở nhà'));
  expect(doors.navigate).toHaveBeenCalledWith('requests');
  expect(screen).toHavePathname('/');
});

test('from a page the guide goes home and asks for the menu to be open there', async () => {
  await startAt('client', 'stages');
  await arrive('/requests');
  await fireEvent.press(screen.getByLabelText('Tiếp'));
  await elapse(500);
  expect(screen).toHavePathname('/');
  expect(consumeSidebarReturn()).toBe(true);
});
