import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { loadKaelConversation, streamKaelTurn } from '@/features/shared';

import { HorizonEntry } from './horizon-entry';

const mockAccess = {
  phase: 'client', identity: 'verified', userId: 'customer-a', horizonDraft: null, notice: null, pendingMode: null,
  updateHorizonDraft: jest.fn(), clearHorizonDraft: jest.fn(), dismissNotice: jest.fn(), prepareHorizonDraftTransfer: jest.fn(),
  setIntent: jest.fn(), switchMode: jest.fn(), cancelModeRequest: jest.fn(),
};

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess, EntryRedirect: () => null }));
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: {} }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
jest.mock('./use-ai-consent', () => ({ useAiConsent: () => ({ status: 'ready', granted: true, set: jest.fn(), markRequired: jest.fn() }) }));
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
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));

jest.setTimeout(20000);

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderEntry = () => render(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
const composer = () => screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?');
const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadKaelConversation).mockResolvedValue({ conversationId: null, busy: false, messages: [], tasks: [], approvals: [] });
  jest.mocked(streamKaelTurn).mockResolvedValue({ kind: 'cancelled' });
});

afterEach(() => jest.restoreAllMocks());

test('typing is coalesced instead of pushed into the access context on every keystroke, and the final text lands', async () => {
  await renderEntry();
  const started = Date.now();
  let typed = '';
  for (let index = 0; index < 20; index += 1) {
    typed += 'a';
    await fireEvent.changeText(composer(), typed);
  }
  const elapsed = Date.now() - started;
  await pause(450);
  const calls = mockAccess.updateHorizonDraft.mock.calls;
  expect(calls.length).toBeGreaterThanOrEqual(1);
  expect(calls.length).toBeLessThanOrEqual(Math.ceil(elapsed / 250) + 1);
  expect(calls.length).toBeLessThan(20);
  expect(calls.at(-1)).toEqual(['customer-a', { text: typed, images: [] }]);
});

test('leaving the screen saves the pending draft immediately', async () => {
  const view = await renderEntry();
  await fireEvent.changeText(composer(), 'Bản nháp chưa lưu');
  expect(mockAccess.updateHorizonDraft).not.toHaveBeenCalled();
  await view.unmount();
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledWith('customer-a', { text: 'Bản nháp chưa lưu', images: [] });
});

test('sending the app to the background saves the pending draft immediately', async () => {
  let onChange: (state: string) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
    onChange = handler;
    return { remove: jest.fn() };
  }) as never);
  await renderEntry();
  await fireEvent.changeText(composer(), 'Nháp trước khi thoát app');
  await act(async () => onChange('background'));
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledWith('customer-a', { text: 'Nháp trước khi thoát app', images: [] });
});

test('a sent message clears the draft and the pending write is never replayed over it', async () => {
  await renderEntry();
  await fireEvent.changeText(composer(), 'Đã gửi rồi');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  expect(mockAccess.clearHorizonDraft).toHaveBeenCalledWith('customer-a');
  await pause(450);
  expect(mockAccess.updateHorizonDraft).not.toHaveBeenCalled();
});

test('typing right after a send is saved on leave and the sent text is never saved again', async () => {
  const view = await renderEntry();
  await fireEvent.changeText(composer(), 'Tin đã gửi');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  await fireEvent.changeText(composer(), 'Tin tiếp theo');
  await view.unmount();
  const saved = mockAccess.updateHorizonDraft.mock.calls.map(call => (call[1] as { text: string }).text);
  expect(saved).toEqual(['Tin tiếp theo']);
  expect(mockAccess.clearHorizonDraft).toHaveBeenCalledTimes(1);
  expect(mockAccess.clearHorizonDraft.mock.invocationCallOrder[0]).toBeLessThan(mockAccess.updateHorizonDraft.mock.invocationCallOrder[0] ?? 0);
});

test('the app becoming active again does not flush and later edits are still coalesced after a background flush', async () => {
  let onChange: (state: string) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
    onChange = handler;
    return { remove: jest.fn() };
  }) as never);
  await renderEntry();
  await fireEvent.changeText(composer(), 'một');
  await act(async () => onChange('active'));
  expect(mockAccess.updateHorizonDraft).not.toHaveBeenCalled();
  await act(async () => onChange('inactive'));
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(composer(), 'một hai');
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledTimes(1);
  await pause(350);
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledTimes(2);
  expect(mockAccess.updateHorizonDraft).toHaveBeenLastCalledWith('customer-a', { text: 'một hai', images: [] });
});

test('an edit made as one account is saved under that account even if the screen is left after the account changed', async () => {
  const view = await renderEntry();
  await fireEvent.changeText(composer(), 'Của tài khoản A');
  mockAccess.userId = 'customer-b';
  await view.unmount();
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledTimes(1);
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledWith('customer-a', { text: 'Của tài khoản A', images: [] });
  mockAccess.userId = 'customer-a';
});

test('an edit pending when the account signs out and back in as the same account is not resurrected', async () => {
  const view = await renderEntry();
  await fireEvent.changeText(composer(), 'Nháp trước khi đăng xuất');
  mockAccess.userId = null as never;
  await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
  mockAccess.userId = 'customer-a';
  await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
  await pause(450);
  await view.unmount();
  expect(mockAccess.updateHorizonDraft).not.toHaveBeenCalledWith('customer-a', expect.objectContaining({ text: 'Nháp trước khi đăng xuất' }));
  expect(mockAccess.updateHorizonDraft).not.toHaveBeenCalledWith(null, expect.anything());
});

test('typing after an account change is saved under the new account and not cancelled by the change', async () => {
  const view = await renderEntry();
  await fireEvent.changeText(composer(), 'Của A');
  mockAccess.userId = 'customer-b';
  await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
  await fireEvent.changeText(composer(), 'Của B');
  await view.unmount();
  mockAccess.userId = 'customer-a';
  expect(mockAccess.updateHorizonDraft.mock.calls.map(call => call[0])).toEqual(['customer-b']);
  expect(mockAccess.updateHorizonDraft).toHaveBeenCalledWith('customer-b', { text: 'Của B', images: [] });
});
