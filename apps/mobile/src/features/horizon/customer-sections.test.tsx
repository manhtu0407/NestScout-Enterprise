import { requestServiceCategory } from './request-views';
import { deviceStorage } from '@/lib/device-storage';
import { readPreview, shareRequestPreview, subscribeRequestPreview } from './request-preview';
import { Linking } from 'react-native';
import { renderHook, act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WorkflowError, recordConsent, setPreferredVisit, submitSupportRequest, type DispatchSummary } from '@/features/shared';
import { authenticatedRequest } from '@/lib/authenticated-rest';

import type { CustomerData, CustomerDataController } from './use-customer-data';
import { forgetCustomerData, rememberCustomerData } from './customer-cache';
import { CustomerSection } from './customer-sections';
import { useCustomerData } from './use-customer-data';
import { setDevicePush, useDevicePush } from './device-push';
import { ArrivalPanel } from './arrival-panel';
import { QuotesScreen } from './quotes-screen';
import { sampleQuotes } from './content';

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));
let mockAccess: Record<string, unknown> = { identity: 'verified', userId: 'user-1', phase: 'client' };
jest.mock('./use-customer-data', () => ({ useCustomerData: jest.fn() }));
jest.mock('@/lib/authenticated-rest', () => ({ ...jest.requireActual('@/lib/authenticated-rest'), authenticatedRequest: jest.fn(), readSignInMethods: jest.fn(async () => ({ email: 'minh@example.test', providers: ['email', 'google'] })) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
jest.mock('./use-ai-consent', () => ({ useAiConsent: () => ({ status: 'ready', granted: false, set: mockSetAiConsent }) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000123' }));
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
const mockPick = jest.fn();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...args: unknown[]) => mockPick(...args) }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), submitSupportRequest: jest.fn(), setPreferredVisit: jest.fn(), recordConsent: jest.fn() }));

const mockSetAiConsent = jest.fn();
const mockPermission = jest.fn();
const mockRemove = jest.fn();
const mockClearResponse = jest.fn();
test('arrival feedback reloads after a failed request and confirmation stops the prompts', async () => {
  const events = [{ kind: 'arrived', at: '2026-12-25T00:00:00Z' }];
  const request = jest.mocked(authenticatedRequest);
  request.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ active: true, visit: 'visit-id', prior: [], events, actions: ['met', 'unseen'] }) } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ active: true, visit: 'visit-id', prior: [], events: [...events, { ...events[0], kind: 'met' }], actions: [] }) } as Response);
  await render(<ArrivalPanel jobId="job" userId="client" waiting />);
  await fireEvent.press(await screen.findByLabelText('Thử lại'));
  await fireEvent.press(await screen.findByLabelText('Đã gặp thợ'));
  expect(await screen.findByText(/Khách xác nhận đã gặp thợ/)).toBeTruthy();
  expect(screen.queryByText('Tôi chưa thấy thợ')).toBeNull();
  expect(request).toHaveBeenLastCalledWith('client', 'rpc/job_arrival', expect.objectContaining({ body: JSON.stringify({ p_job: 'job', p_action: 'met', p_visit: 'visit-id' }) }));
});

test('a closed visit retains history without asking for a meeting after work starts', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValueOnce({
    ok: true, json: async () => ({
      active: false, visit: 'visit-id', prior: [], events: [{ kind: 'arrived', at: '2026-12-25T00:00:00Z' }], actions: [],
    }),
  } as Response);
  await render(<ArrivalPanel jobId="job" userId="client" waiting />);
  expect(await screen.findByText(/· Thợ đã đến nơi/)).toBeTruthy();
  expect(screen.queryByText('Bạn đã gặp thợ chưa?')).toBeNull();
});

const mockResponse = { notification: { request: { content: { data: { delivery: 'unique', destination: 'worker-offers' } } } } };
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: () => mockPermission(),
  getLastNotificationResponse: () => mockResponse,
  clearLastNotificationResponse: () => mockClearResponse(),
  addPushTokenListener: () => ({ remove: mockRemove }),
  addNotificationResponseReceivedListener: (handle: (response: typeof mockResponse) => void) => {
    handle(mockResponse);
    return { remove: mockRemove };
  },
  getExpoPushTokenAsync: async () => ({ data: 'ExpoPushToken[device]' }),
}));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ easConfig: { projectId: 'test' } }));

test('a cold-start tap and its duplicate callback open one screen and release both listeners', async () => {
  const open = jest.fn();
  const view = await renderHook(() => useDevicePush('user-1', open));
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith('worker-offers');
  expect(mockClearResponse).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(mockRemove).toHaveBeenCalledTimes(2);
});

test('device registration requires system permission and persists consent before binding the token', async () => {
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  mockPermission.mockResolvedValueOnce({ granted: false, canAskAgain: false });
  await expect(setDevicePush('user-1', true)).rejects.toThrow('Permission required');
  expect(open).toHaveBeenCalled();
  open.mockRestore();
  mockPermission.mockResolvedValueOnce({ granted: true });
  const request = jest.mocked(authenticatedRequest);
  jest.mocked(recordConsent).mockImplementation(jest.requireActual('@/features/shared').recordConsent);
  request.mockClear();
  request.mockResolvedValue({ ok: true, json: async () => '2026-12-26T00:00:00Z' } as Response);
  await setDevicePush('user-1', true);
  await setDevicePush('user-1', false);
  expect(request.mock.calls.map(call => call[1])).toEqual(['rpc/set_consent', 'rpc/register_push_token', 'rpc/set_consent']);
  request.mockReset();
  jest.mocked(recordConsent).mockReset();
});

const empty: CustomerData = {
  requests: [], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, photos: new Map(), savedWorkers: [], settings: null, phone: '', jobWorkers: [], dispatch: new Map(),
  activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] },
};

function controller(overrides: Partial<CustomerDataController> = {}): CustomerDataController {
  return {
    data: empty, status: 'ready', loaded: true, refresh: jest.fn(), togglePin: jest.fn(), decideQuote: jest.fn(),
    markRead: jest.fn(), saveProfile: jest.fn(), removeSavedWorker: jest.fn(), saveSettings: jest.fn(), clearChatHistory: jest.fn(), changeAvatar: jest.fn(), clearAvatar: jest.fn(), setWorkerSaved: jest.fn(), reviewJob: jest.fn(), retryDispatch: jest.fn(), reassignRequest: jest.fn(), escalateRequest: jest.fn(), classifyRequest: jest.fn(), cancelServiceRequest: jest.fn(), prepareDeposit: jest.fn(), loadDepositTerms: jest.fn(), consentDeposit: jest.fn(), ...overrides,
  };
}

const request = { id: 'r1', description: 'Sửa vòi nước', location: '', created_at: new Date().toISOString() };

beforeAll(function loadNativeScrollView() {
  void jest.requireActual<typeof import('react-native')>('react-native').ScrollView;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess = { identity: 'verified', userId: 'user-1', phase: 'client' };
  mockSetAiConsent.mockResolvedValue(undefined);
});

test('a signed-in user whose identity is still being checked sees tabs, then a true guest sees sign-in required', async () => {
  jest.mocked(useCustomerData).mockReturnValue(controller({ loaded: false, status: 'loading' }));
  mockAccess = { identity: 'unverified', identityPending: true, userId: 'user-1', phase: 'resolving' };
  const view = await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText('Cần đăng nhập')).toBeNull();
  mockAccess = { identity: 'unverified', identityPending: false, userId: null, phase: 'guest' };
  await view.rerender(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByText('Cần đăng nhập')).toBeTruthy();
});

test('My requests keeps back navigation without the list refresh action', async () => {
  const onBack = jest.fn();
  jest.mocked(useCustomerData).mockReturnValue(controller({}));
  await render(<CustomerSection id="requests" onBack={onBack} onNavigate={() => undefined} />);
  expect(screen.getByText('Yêu cầu của tôi')).toBeTruthy();
  expect(screen.queryByLabelText('Tải lại danh sách')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Quay về'));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('a failed first load offers a reload', async () => {
  const refresh = jest.fn();
  jest.mocked(useCustomerData).mockReturnValue(controller({ loaded: false, status: 'error', refresh }));
  await render(<CustomerSection id="quotes" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại' }));
  expect(refresh).toHaveBeenCalled();
});

test('a verified Production Customer retains request activity without finance calls', async () => {
  const savedTarget = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
  process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = 'app-store';
  try {
    jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request],
      activity: { ...empty.activity, jobs: [
        { id: 'j1', request_id: 'r1', stage: 'assigned', version: 1 },
        { id: 'j2', request_id: 'r1', stage: 'completed', version: 1 },
      ] },
    } }));
    await render(<CustomerSection id="requests" focusId="r1" onBack={() => undefined} onNavigate={() => undefined} />);
    expect(screen.getAllByText('Phạm vi và hỗ trợ công việc')).toHaveLength(2);
    expect(jest.mocked(authenticatedRequest).mock.calls.map(([, path]) => path).filter(path => path.includes('finance_'))).toEqual([]);
  } finally {
    if (savedTarget === undefined) delete process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
    else process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = savedTarget;
  }
});

test('returning to requests shows the last verified tabs and cards before enabling actions', async () => {
  const data = { ...empty, requests: [request] };
  rememberCustomerData('user-1', 'requests', data, null);
  try {
    jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...data, requestDetailsPending: true } }));
    const props = { id: 'requests' as const, onBack: jest.fn(), onNavigate: jest.fn(), onAskKael: jest.fn() };
    const view = await render(<CustomerSection {...props} />);
    expect(screen.getByLabelText('Đang chờ, 1')).toBeTruthy();
    expect(screen.getByText('Sửa vòi nước')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Sửa vòi nước/ })).toBeDisabled();
    expect(screen.getByLabelText('Hỏi Kael về Sửa vòi nước')).toBeDisabled();
    await fireEvent.press(screen.getByLabelText('Đang làm, 0'));
    expect(screen.getByText('Chưa có việc đang làm')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Đang chờ, 1'));
    expect(screen.getByLabelText('Bước 1/6 · Đã gửi')).toBeDisabled();
    expect(screen.queryByText('Hủy yêu cầu')).toBeNull();
    jest.mocked(useCustomerData).mockReturnValue(controller({ data }));
    await view.rerender(<CustomerSection {...props} />);
    expect(screen.getByRole('button', { name: /^Sửa vòi nước/ })).toBeEnabled();
  } finally {
    forgetCustomerData();
  }
});

test('a new web tab accepts only recent previews from its owner and ignores late older responses', () => {
  const channels: { name: string; onmessage?: (event: { data: string }) => void; postMessage: jest.Mock; close: jest.Mock }[] = [];
  const storage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
  const broadcast = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  const getItem = jest.fn();
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem } });
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: class {
    postMessage = jest.fn();
    close = jest.fn();
    readonly name: string;
    constructor(name: string) { this.name = name; channels.push(this); }
  } });
  try {
    const show = jest.fn();
    const stop = shareRequestPreview('owner');
    const close = subscribeRequestPreview('owner', 'vi', show);
    const [source, receiver] = channels;
    expect(receiver!.name).toBe(source!.name);
    expect(receiver!.postMessage).toHaveBeenCalledWith('read');
    const value = (owner: string, age: number) => JSON.stringify({
      owner, saved: Date.now() - age, target: process.env.EXPO_PUBLIC_NESTSCOUT_TARGET ?? 'local',
      rows: [{ id: request.id, title: request.description, created: request.created_at, service: requestServiceCategory(request.description),
        stage: 'waiting', step: 1, status: 'Đã gửi', nextAction: '', dispatch: { canCancel: true } }],
    });
    for (const invalid of ['{', value('other', 1000), value('owner', 16 * 60_000)]) {
      getItem.mockReturnValue(invalid);
      source!.onmessage!({ data: 'read' });
      receiver!.onmessage!({ data: invalid });
    }
    expect(source!.postMessage).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    const recent = value('owner', 1000);
    getItem.mockReturnValue(recent);
    source!.onmessage!({ data: 'read' });
    expect(source!.postMessage).toHaveBeenCalledWith(recent);
    receiver!.onmessage!({ data: recent });
    receiver!.onmessage!({ data: value('owner', 60_000) });
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0][0]).toMatchObject({ title: request.description });
    expect(show.mock.calls[0][0][0]).not.toHaveProperty('dispatch');
    stop?.();
    close?.();
    expect(channels.every(channel => channel.close.mock.calls.length === 1)).toBe(true);
  } finally {
    if (storage) Object.defineProperty(window, 'sessionStorage', storage);
    else Reflect.deleteProperty(window, 'sessionStorage');
    if (broadcast) Object.defineProperty(globalThis, 'BroadcastChannel', broadcast);
    else Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  }
});

test('a cold launch restores only recent cards of the verified owner and keeps actions locked', async () => {
  let stored: string | null = null;
  const save = jest.spyOn(deviceStorage, 'setItem').mockImplementation(async (_, value) => { stored = value; });
  const read = jest.spyOn(deviceStorage, 'getItem').mockImplementation(async () => stored);
  const remove = jest.spyOn(deviceStorage, 'removeItem').mockImplementation(async () => { stored = null; });
  try {
    rememberCustomerData('user-1', 'requests', { ...empty, requests: [{ ...request, location: 'private address' }] }, null);
    expect(stored).not.toContain('private address');
    expect(await readPreview('other', 'vi')).toEqual([]);
    jest.mocked(useCustomerData).mockReturnValue(controller({ loaded: false, status: 'loading' }));
    const props = { id: 'requests' as const, onBack: jest.fn(), onNavigate: jest.fn() };
    mockAccess = { identity: 'unverified', userId: null, phase: 'bootstrapping' };
    const view = await render(<CustomerSection {...props} />);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.queryByText('Sửa vòi nước')).toBeNull();
    mockAccess = { identity: 'verified', userId: 'user-1', phase: 'client' };
    await view.rerender(<CustomerSection {...props} />);
    expect(await screen.findByRole('button', { name: /^Sửa vòi nước/ })).toBeDisabled();
    expect(screen.getByLabelText('Đang chờ, 1')).toBeTruthy();
    stored = JSON.stringify({ ...JSON.parse(stored ?? '{}'), saved: Date.now() - 16 * 60_000 });
    expect(await readPreview('user-1', 'vi')).toEqual([]);
    stored = '{';
    expect(await readPreview('user-1', 'vi')).toEqual([]);
    forgetCustomerData();
    expect(stored).toBeNull();
  } finally {
    save.mockRestore();
    read.mockRestore();
    remove.mockRestore();
  }
});

test('a direct launch waits for real counts without rendering placeholder cards and keeps retry on failure', async () => {
  const refresh = jest.fn();
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], requestDetailsPending: true } }));
  const view = await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByLabelText('Đang chờ')).toBeTruthy();
  expect(screen.queryByText('Chưa có yêu cầu đang chờ')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByLabelText('Đang tải yêu cầu')).toBeNull();
  expect(screen.queryByText('Đang tải trạng thái yêu cầu')).toBeNull();
  expect(screen.queryByText('Chưa xác minh được trạng thái')).toBeNull();
  expect(screen.queryByText('Đang chờ báo giá')).toBeNull();
  expect(screen.queryByText('Không có yêu cầu nào')).toBeNull();
  jest.mocked(useCustomerData).mockReturnValue(controller({ status: 'error', refresh, data: { ...empty, requests: [request], requestDetailsUnavailable: true } }));
  await view.rerender(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByText('Sửa vòi nước')).toBeTruthy();
  expect(screen.getByText('Không tải được trạng thái yêu cầu')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại' }));
  expect(refresh).toHaveBeenCalled();
});

test('site photos head the request card before it is opened, and the details say what Kael saw', async () => {
  const headers = { apikey: 'key', Authorization: 'Bearer token' };
  const photos = new Map([['r1', [{ uri: 'https://x/request-photos/u/r1/a.jpg', headers }, { uri: 'https://x/request-photos/u/r1/b.jpg', headers }]]]);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [{ ...request, photo_note: 'Vòi bếp rỉ ở chân vòi.' }], photos } }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByLabelText('Ảnh hiện trường 1/2, Sửa vòi nước').props.source).toEqual({ uri: 'https://x/request-photos/u/r1/a.jpg', headers });
  expect(screen.getByLabelText('Ảnh hiện trường 2/2, Sửa vòi nước').props.source).toBeUndefined();
  await fireEvent(screen.getByTestId('scene-photos'), 'scrollBeginDrag');
  expect(screen.getByLabelText('Ảnh hiện trường 2/2, Sửa vòi nước').props.source).toEqual({ uri: 'https://x/request-photos/u/r1/b.jpg', headers });
  expect(screen.queryByText('Vòi bếp rỉ ở chân vòi.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Sửa vòi nước,/ }));
  expect(screen.getByText('2 ảnh')).toBeTruthy();
  expect(screen.getByText('Kael thấy trong ảnh')).toBeTruthy();
  expect(screen.getByText('Vòi bếp rỉ ở chân vòi.')).toBeTruthy();
});

test('a site photo that failed to load is tried again after the requests reload', async () => {
  const headers = { apikey: 'key', Authorization: 'Bearer token' };
  const load = () => jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], photos: new Map([['r1', [{ uri: 'https://x/request-photos/u/r1/a.jpg', headers }]]]) } }));
  const section = () => <CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />;
  load();
  await render(section());
  await fireEvent(screen.getByLabelText('Ảnh hiện trường 1/1, Sửa vòi nước'), 'error');
  expect(screen.queryByTestId('scene-photos')).toBeNull();
  load();
  await screen.rerender(section());
  expect(screen.getByLabelText('Ảnh hiện trường 1/1, Sửa vòi nước')).toBeTruthy();
});

test('an unread notification is marked read when opened and leads to its request', async () => {
  const markRead = jest.fn().mockResolvedValue(undefined);
  const onNavigate = jest.fn();
  const notification = { id: 'n1', kind: 'quote_received' as const, request_id: 'r1', title: 'Báo giá mới', body: 'Nội dung', created_at: new Date().toISOString(), read_at: null };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], notifications: [notification] }, markRead }));
  await render(<CustomerSection id="notifications" onBack={() => undefined} onNavigate={onNavigate} />);
  await fireEvent.press(screen.getByText('Báo giá mới'));
  expect(markRead).toHaveBeenCalledWith(['n1']);
  expect(onNavigate).toHaveBeenCalledWith('requests', 'r1');
});

const storedProfile = { display_name: 'Minh', email: '', address: '', avatar_path: '', updated_at: '2026-11-02T10:00:00Z' };

test('a text-only profile save sends the edited fields, leaves the stored avatar alone and closes the editor', async () => {
  const saveProfile = jest.fn().mockResolvedValue(undefined);
  const changeAvatar = jest.fn();
  const clearAvatar = jest.fn();
  const avatar = { uri: 'https://example.test/avatars/user-1/avatar?v=1', headers: { Authorization: 'Bearer t' } };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: { ...storedProfile, avatar_path: 'user-1/avatar' }, avatar }, saveProfile, changeAvatar, clearAvatar }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.changeText(screen.getByLabelText('Họ và tên'), 'Minh Anh');
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(saveProfile).toHaveBeenCalledWith({ display_name: 'Minh Anh', email: '', address: '' });
  await waitFor(() => expect(screen.queryByLabelText('Họ và tên')).toBeNull());
  expect(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' })).toBeTruthy();
  expect(changeAvatar).not.toHaveBeenCalled();
  expect(clearAvatar).not.toHaveBeenCalled();
});

test('fields left alone keep the values that arrived while the editor was open, and settings adopt a fresh read', async () => {
  const saveProfile = jest.fn().mockResolvedValue(undefined);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: storedProfile }, saveProfile }));
  const view = await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.changeText(screen.getByLabelText('Họ và tên'), 'Minh Anh');
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: { ...storedProfile, address: 'Quận 7' } }, saveProfile }));
  await view.rerender(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(saveProfile).toHaveBeenCalledWith({ display_name: 'Minh Anh', email: '', address: 'Quận 7' });
  await view.unmount();
  const settings = { push: true, quotes: true, messages: true, promotions: false, reduce_motion: false };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, settings } }));
  const page = await render(<CustomerSection id="settings" onBack={() => undefined} onNavigate={() => undefined} />);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, settings: { ...settings, promotions: true } } }));
  await page.rerender(<CustomerSection id="settings" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByRole('switch', { name: 'Ưu đãi và tin tức' }).props.accessibilityState).toMatchObject({ checked: true });
});

test('an optional bio and contact phone are saved, and a malformed phone blocks saving', async () => {
  const saveProfile = jest.fn().mockResolvedValue(undefined);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: storedProfile }, saveProfile }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.changeText(screen.getByLabelText('Mô tả'), ' Thích nhà gọn ');
  await fireEvent.changeText(screen.getByLabelText('Số điện thoại'), '12ab');
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(saveProfile).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Số điện thoại'), '0912 345 678');
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(saveProfile).toHaveBeenCalledWith({ display_name: 'Minh', email: '', address: '', bio: 'Thích nhà gọn', contact_phone: '0912345678' });
});

test('a discarded profile draft is not saved and does not return', async () => {
  const saveProfile = jest.fn();
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: storedProfile }, saveProfile }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.changeText(screen.getByLabelText('Họ và tên'), 'Tên khác');
  await fireEvent.press(screen.getByRole('button', { name: 'Đóng bảng chỉnh sửa' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Bỏ thay đổi' }));
  await waitFor(() => expect(screen.queryByLabelText('Họ và tên')).toBeNull());
  expect(saveProfile).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  expect(screen.getByLabelText('Họ và tên').props.value).toBe('Minh');
});

test('help sends feedback with a retry-stable key', async () => {
  jest.mocked(useCustomerData).mockReturnValue(controller());
  jest.mocked(submitSupportRequest).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('s1');
  await render(<CustomerSection id="help" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi, Góp ý cho NestScout'));
  await fireEvent.changeText(screen.getByLabelText('Nội dung phản hồi'), 'Tôi chưa nhận được mã.');
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi'));
  await screen.findByText(/Chưa gửi được/);
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi'));
  await screen.findByText(/Đã gửi phản hồi/);
  const keys = jest.mocked(submitSupportRequest).mock.calls.map(call => call[1]);
  expect(keys[0]).toBe(keys[1]);
  expect(submitSupportRequest).toHaveBeenCalledWith('user-1', keys[0], 'Phản hồi từ ứng dụng', 'Tôi chưa nhận được mã.', expect.anything());
});

const savedWorker = {
  profile_id: 'p1', display_name: 'Thợ Minh', trade: 'Thợ nước', area: 'Quận 7', experience_years: 8, skills: ['Sửa vòi'], service_areas: ['Quận 7'],
  saved_at: new Date().toISOString(), review_count: 0, rating_average: 0, completed_jobs: 0, strengths: [], reviews: [], basis: 'local_fixture',
};

test('a failed removal brings the worker back with a message and a retry removes it by profile id', async () => {
  const removeSavedWorker = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, savedWorkers: [savedWorker] }, removeSavedWorker }));
  await render(<CustomerSection id="saved" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Bỏ lưu Thợ Minh'));
  await screen.findByText(/Chưa bỏ lưu được/);
  expect(screen.getByText('Thợ Minh')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Bỏ lưu Thợ Minh'));
  await waitFor(() => expect(removeSavedWorker).toHaveBeenCalledTimes(2));
  expect(removeSavedWorker).toHaveBeenLastCalledWith('p1');
});

test('a settings change is saved over the stored settings and a failed save says so', async () => {
  const saveSettings = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
  const settings = { push: true, quotes: true, messages: true, promotions: false, reduce_motion: false };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, settings: { ...settings, quotes: false } }, saveSettings }));
  await render(<CustomerSection id="settings" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('switch', { name: 'Ưu đãi và tin tức' }));
  await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ ...settings, quotes: false, promotions: true }));
  await fireEvent.press(screen.getByRole('switch', { name: 'Ưu đãi và tin tức' }));
  expect(await screen.findByText('Chưa lưu được cài đặt. Kiểm tra kết nối rồi thử lại.')).toBeTruthy();
  expect(saveSettings).toHaveBeenCalledTimes(2);
});

test('a picked photo is uploaded as the avatar after the profile text is saved', async () => {
  const saveProfile = jest.fn().mockResolvedValue(undefined);
  const changeAvatar = jest.fn().mockResolvedValue(undefined);
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///new.jpg', mimeType: 'image/jpeg' }] });
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: storedProfile }, saveProfile, changeAvatar }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm ảnh đại diện' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() => expect(changeAvatar).toHaveBeenCalledWith({ uri: 'file:///new.jpg', mimeType: 'image/jpeg' }));
  expect(saveProfile).toHaveBeenCalled();
});

test('a photo of an unsupported type is not uploaded and the save reports failure', async () => {
  const changeAvatar = jest.fn();
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///new.gif', mimeType: 'image/gif' }] });
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, profile: storedProfile }, saveProfile: jest.fn().mockResolvedValue(undefined), changeAvatar }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm ảnh đại diện' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  expect(await screen.findByText(/Chưa lưu được/)).toBeTruthy();
  expect(changeAvatar).not.toHaveBeenCalled();
});

test('removing the stored avatar clears it on the account', async () => {
  const clearAvatar = jest.fn().mockResolvedValue(undefined);
  const avatar = { uri: 'https://example.test/avatars/user-1/avatar?v=1', headers: { Authorization: 'Bearer t' } };
  jest.mocked(useCustomerData).mockReturnValue(controller({
    data: { ...empty, profile: { ...storedProfile, avatar_path: 'user-1/avatar' }, avatar }, saveProfile: jest.fn().mockResolvedValue(undefined), clearAvatar,
  }));
  await render(<CustomerSection id="personal-info" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Xoá ảnh đại diện' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() => expect(clearAvatar).toHaveBeenCalled());
});

test('a guest gets app preferences in Settings without account notifications or privacy actions', async () => {
  mockAccess = { identity: 'unverified', identityPending: false, userId: null, phase: 'guest' };
  jest.mocked(useCustomerData).mockReturnValue(controller());
  await render(<CustomerSection id="settings" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByRole('button', { name: /^Ngôn ngữ/ })).toBeTruthy();
  expect(screen.queryByText('Cần đăng nhập')).toBeNull();
  expect(screen.queryByRole('switch', { name: 'Thông báo đẩy' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Quyền riêng tư,/ })).toBeNull();
});

test('Hỏi Kael is offered only with a Kael connection and hands the request context to Kael', async () => {
  const onAskKael = jest.fn();
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request] } }));
  const view = await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.queryByLabelText('Hỏi Kael về Sửa vòi nước')).toBeNull();
  await view.rerender(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} onAskKael={onAskKael} />);
  await fireEvent.press(screen.getByLabelText('Hỏi Kael về Sửa vòi nước'));
  expect(onAskKael).toHaveBeenCalledWith(expect.stringContaining('"Sửa vòi nước"'), { fresh: true });
});

test('a waiting request saves the preferred visit time through the owner command and reloads', async () => {
  const refresh = jest.fn();
  jest.mocked(setPreferredVisit).mockResolvedValue(null);
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [{ ...request, preferred_visit_at: '2099-01-02T08:00:00.000Z' }] }, refresh }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: /^Sửa vòi nước,/ }));
  expect(screen.getByText(/chưa phải lịch hẹn đã xác nhận$/)).toBeTruthy();
  expect(screen.queryByLabelText('Bỏ thời gian mong muốn')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Chọn thời gian mong muốn'));
  expect(screen.getByText(/^Đã lưu: /)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Bỏ thời gian mong muốn'));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(jest.mocked(setPreferredVisit).mock.calls[0]?.slice(0, 3)).toEqual(['user-1', 'r1', null]);
});

test('Terms remain readable without recording legal acceptance or AI consent', async () => {
  jest.mocked(useCustomerData).mockReturnValue(controller());
  await render(<CustomerSection id="settings" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByText('Điều khoản dịch vụ'));
  expect(await screen.findByText(/Bản dự thảo, chưa phải điều khoản phát hành chính thức/)).toBeTruthy();
  expect(screen.queryByText('Tôi đồng ý với phiên bản này')).toBeNull();
  expect(recordConsent).not.toHaveBeenCalled();
});

test('AI data sharing is a separate explicit privacy choice', async () => {
  jest.mocked(useCustomerData).mockReturnValue(controller());
  const onNavigate = jest.fn();
  const view = await render(<CustomerSection id="settings" onBack={() => undefined} onNavigate={onNavigate} />);
  expect(screen.queryByLabelText('Chia sẻ dữ liệu với Kael')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Quyền riêng tư,/ }));
  expect(onNavigate).toHaveBeenCalledWith('security');
  await view.rerender(<CustomerSection id="security" onBack={() => undefined} onNavigate={onNavigate} />);
  expect(await screen.findByText('minh@example.test')).toBeTruthy();
  expect(screen.getByText('Đã liên kết')).toBeTruthy();
  expect(screen.getAllByText('Chưa liên kết')).toHaveLength(2);
  expect(screen.getByText(/tin nhắn.*dịch vụ bên ngoài/)).toBeTruthy();
  expect(screen.getByText(/Tắt bất cứ lúc nào.*Kael sẽ không trả lời được/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chia sẻ dữ liệu với Kael'));
  expect(mockSetAiConsent).toHaveBeenCalledWith(true);
});

test('saved locations are deleted from the privacy section, and a failure can be tried again', async () => {
  jest.mocked(useCustomerData).mockReturnValue(controller());
  jest.mocked(authenticatedRequest).mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) } as Response).mockResolvedValueOnce({ ok: true, status: 200, json: async () => 2 } as Response);
  await render(<CustomerSection id="security" onBack={() => undefined} onNavigate={jest.fn()} />);
  await fireEvent.press(screen.getByText('Xóa vị trí đã lưu'));
  expect(await screen.findByText('Chưa xóa được. Bấm để thử lại.')).toBeTruthy();
  await fireEvent.press(screen.getByText('Xóa vị trí đã lưu'));
  expect(await screen.findByText('Không còn vị trí nào được lưu.')).toBeTruthy();
  expect(jest.mocked(authenticatedRequest).mock.calls.filter(([, path]) => path === 'rpc/forget_my_locations')).toHaveLength(2);
});

const acceptedQuote = { id: 'q1', request_id: 'r1', version: 1, scope: 'Thay vòi', amount_minor: 250000, currency: 'VND' as const, expires_at: '2099-01-01T00:00:00.000Z', basis: 'local_fixture', accepted_at: '2026-11-12T08:00:00.000Z', rejected_at: null };
const exhausted: DispatchSummary = { requestId: 'r1', state: 'exhausted', openInvites: 0, earliestExpiry: null, rounds: 3, canRetry: true, canCancel: true, canReclassify: false, canReassign: false, reassignAt: null, jobStage: null, canEscalate: false, escalateAt: null, escalatedAt: null, escalationStatus: null, escalationResolution: null, nextRetryAt: null, retriesLeft: 2, lastOutcome: 'invited' };
const activate = { nativeEvent: { actionName: 'activate' } };

function dispatchController(overrides: Partial<CustomerDataController> = {}) {
  return controller({ data: { ...empty, requests: [request], quotes: [acceptedQuote], dispatch: new Map([['r1', exhausted]]) }, ...overrides });
}

const invitedResult = { outcome: 'invited' as const, state: 'searching' as const, canRetry: false, retriesLeft: 1, openInvites: 1, nextRetryAt: null };

test('a request without a service category asks for one and sends the owner command', async () => {
  const classifyRequest = jest.fn().mockResolvedValue(undefined);
  const needsService: DispatchSummary = { ...exhausted, state: 'needs_service', canRetry: false, canReclassify: true };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [acceptedQuote], dispatch: new Map([['r1', needsService]]) }, classifyRequest }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByText('Cần chọn loại dịch vụ')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chọn loại dịch vụ Máy lạnh cho Sửa vòi nước'));
  await waitFor(() => expect(classifyRequest).toHaveBeenCalledWith('r1', 'aircon'));
});

test('a request nobody accepted retries through the owner command and reports whether anyone was invited', async () => {
  const retryDispatch = jest.fn()
    .mockResolvedValueOnce({ ...invitedResult, outcome: 'no_eligible_worker', state: 'no_match', canRetry: true, openInvites: 0 })
    .mockResolvedValueOnce(invitedResult);
  jest.mocked(useCustomerData).mockReturnValue(dispatchController({ retryDispatch }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.getByText('Chưa có thợ nhận việc')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Sửa vòi nước'));
  expect(await screen.findByText('Chưa có thợ phù hợp. Thử lại sau ít phút hoặc hủy yêu cầu.')).toBeTruthy();
  expect(retryDispatch).toHaveBeenCalledWith('r1');
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Sửa vòi nước'));
  expect(await screen.findByText('Đã mời thêm thợ. Yêu cầu chỉ được giao khi có thợ xác nhận.')).toBeTruthy();
});

test('a refused retry and an uncertain retry each keep their classified message and are not retried automatically', async () => {
  const retryDispatch = jest.fn().mockRejectedValueOnce(new WorkflowError('rejected')).mockRejectedValueOnce(new WorkflowError('unknown'));
  jest.mocked(useCustomerData).mockReturnValue(dispatchController({ retryDispatch }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Sửa vòi nước'));
  expect(await screen.findByText('Bước này không còn khả dụng. Làm mới nhé.')).toBeTruthy();
  expect(retryDispatch).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText('Mời thợ lại cho Sửa vòi nước'));
  expect(await screen.findByText('Chưa rõ kết quả. Kiểm tra trước khi thử lại.')).toBeTruthy();
  expect(retryDispatch).toHaveBeenCalledTimes(2);
});

test('an expired quote keeps its classified message at the quote screen', async () => {
  const decideQuote = jest.fn().mockRejectedValue(new WorkflowError('expired'));
  const pendingQuote = { ...acceptedQuote, accepted_at: null };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [pendingQuote] }, decideQuote }));
  await render(<CustomerSection id="quotes" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Từ chối báo giá phiên bản 1'));
  await fireEvent.press(screen.getByLabelText('Xác nhận từ chối báo giá phiên bản 1'));
  expect(await screen.findByText('Báo giá đã hết hạn. Nhờ Kael báo giá lại nhé.')).toBeTruthy();
  expect(decideQuote).toHaveBeenCalledWith({ id: 'q1', version: 1 }, 'rejected');
});

test('a declined Kael price leads back to Kael for another one', async () => {
  const onAskKael = jest.fn();
  const declined = { ...acceptedQuote, basis: 'kael_evidence', accepted_at: null, rejected_at: '2026-08-20T09:00:00Z' };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [declined] } }));
  await render(<CustomerSection id="quotes" onBack={() => undefined} onNavigate={() => undefined} onAskKael={onAskKael} />);
  await fireEvent.press(screen.getByLabelText('Hỏi Kael về giá khác cho báo giá đã từ chối'));
  expect(onAskKael).toHaveBeenCalledWith('Mình đã từ chối báo giá phiên bản 1 cho "Sửa vòi nước". Kael báo giá lại giúp mình nhé.', { fresh: true });
});

test('a fixture quote remains reviewable but cannot call the acceptance RPC', async () => {
  const decideQuote = jest.fn();
  const pendingQuote = { ...acceptedQuote, accepted_at: null };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [pendingQuote] }, decideQuote }));
  const askKael = jest.fn();
  await render(<CustomerSection id="quotes" onBack={() => undefined} onNavigate={() => undefined} onAskKael={askKael} />);
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1'));
  expect(screen.getByText('Chấp nhận đang khoá')).toBeTruthy();
  expect(screen.getByText(/Báo giá thử, chưa thể chấp nhận/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Hỏi Kael về giá chính thức của báo giá này'));
  expect(askKael).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText(/Xác nhận chấp nhận báo giá|Giá báo 250/)).toBeNull();
  expect(screen.queryByText('Trượt để chấp nhận')).toBeNull();
  expect(screen.queryByText(/250[.]000/)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Quay lại, chưa chấp nhận'));
  expect(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1')).toBeTruthy();
  expect(decideQuote).not.toHaveBeenCalled();
});

test('a definitive rejection leaves a verified-price quote reviewable and preserves the decision error', async () => {
  const decideQuote = jest.fn().mockRejectedValue(new WorkflowError('forbidden'));
  const quote = { ...sampleQuotes[1]!, id: 'q-prod', requestId: 'r-prod', version: 1, status: 'pending' as const, basis: 'production_catalog', productionPriceVerified: true };
  await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={async (item, status) => { await decideQuote(item.id, status); }} />);
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1'));
  const accept = screen.getByLabelText(/Xác nhận chấp nhận báo giá/);
  const activate = { nativeEvent: { actionName: 'activate' } };
  expect(accept.props.accessibilityState).toMatchObject({ disabled: false });
  expect(screen.queryByText('Chấp nhận đang khoá')).toBeNull();
  await fireEvent(accept, 'accessibilityAction', activate);
  expect(await screen.findByText('Bạn không có quyền làm việc này.')).toBeTruthy();
  expect(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1')).toBeTruthy();
  expect(screen.queryByText('Đã chấp nhận')).toBeNull();
  expect(decideQuote).toHaveBeenCalledTimes(1);
  expect(decideQuote).toHaveBeenCalledWith('q-prod', 'accepted');
});

test('a Kael price is accepted before the search for a Worker, and withdrawn consent says how to unlock it', async () => {
  const onDecide = jest.fn().mockResolvedValue(undefined);
  const quote = { ...sampleQuotes[1]!, id: 'q-kael', requestId: 'r-kael', version: 1, status: 'pending' as const, basis: 'kael_evidence', productionPriceVerified: true };
  const view = await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={onDecide} />);
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1'));
  expect(screen.getByText(/Bạn chốt giá rồi hệ thống mới tìm thợ/)).toBeTruthy();
  await view.rerender(<QuotesScreen items={[{ ...quote, productionPriceVerified: false }]} onBack={jest.fn()} onDecide={onDecide} />);
  expect(screen.getByText(/Bật “Chia sẻ dữ liệu với Kael”/)).toBeTruthy();
  expect(screen.queryByLabelText(/Xác nhận chấp nhận báo giá/)).toBeNull();
  await view.rerender(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={onDecide} />);
  await fireEvent(screen.getByLabelText(/Xác nhận chấp nhận báo giá/), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  await waitFor(() => expect(onDecide).toHaveBeenCalledWith(quote, 'accepted'));
});

test('a staff price names its source, is accepted by the Customer and never sends a refused one to Kael', async () => {
  const onDecide = jest.fn().mockResolvedValue(undefined);
  const quote = { ...sampleQuotes[1]!, id: 'q-staff', requestId: 'r-staff', version: 1, status: 'pending' as const, basis: 'staff_quote', productionPriceVerified: true };
  const view = await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={onDecide} onAskKael={jest.fn()} />);
  expect(screen.getByText(/NestScout báo giá/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 1'));
  await fireEvent(screen.getByLabelText(/Xác nhận chấp nhận báo giá/), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  await waitFor(() => expect(onDecide).toHaveBeenCalledWith(quote, 'accepted'));
  await view.rerender(<QuotesScreen items={[{ ...quote, status: 'rejected' }]} onBack={jest.fn()} onDecide={onDecide} onAskKael={jest.fn()} />);
  expect(screen.getByText(/Nhân viên NestScout sẽ xem lại yêu cầu này/)).toBeTruthy();
  expect(screen.queryByText('Hỏi Kael về báo giá mới')).toBeNull();
});

test('cancelling needs a deliberate slide and then goes through the owner command', async () => {
  const cancelServiceRequest = jest.fn().mockResolvedValue(undefined);
  jest.mocked(useCustomerData).mockReturnValue(dispatchController({ cancelServiceRequest }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Hủy yêu cầu Sửa vòi nước'));
  expect(cancelServiceRequest).not.toHaveBeenCalled();
  const slider = screen.getByLabelText('Xác nhận hủy yêu cầu Sửa vòi nước');
  await fireEvent(slider, 'accessibilityAction', activate);
  await fireEvent(slider, 'accessibilityAction', activate);
  await waitFor(() => expect(cancelServiceRequest).toHaveBeenCalledWith('r1'));
});

const handover: DispatchSummary = { ...exhausted, state: 'assigned', canRetry: false, canCancel: false, canReassign: true, reassignAt: '2026-11-12T08:30:00.000Z' };

test('an assigned worker who has not arrived can be replaced only once the window opens and after a deliberate slide', async () => {
  const reassignRequest = jest.fn().mockResolvedValue(undefined);
  const assignedData = (summary: DispatchSummary) => ({ ...empty, requests: [request], quotes: [acceptedQuote], activity: { ...empty.activity, jobs: [{ id: 'j1', request_id: 'r1', stage: 'assigned', version: 1 }] }, dispatch: new Map([['r1', summary]]) });
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: assignedData({ ...handover, canReassign: false }), reassignRequest }));
  const view = await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('tab', { name: /^Đang làm/ }));
  expect(screen.getByText(/Nếu thợ chưa đến, bạn có thể mời thợ khác sau/)).toBeTruthy();
  expect(screen.queryByLabelText('Mời thợ khác cho Sửa vòi nước')).toBeNull();
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: assignedData(handover), reassignRequest }));
  await view.rerender(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByLabelText('Mời thợ khác cho Sửa vòi nước'));
  expect(reassignRequest).not.toHaveBeenCalled();
  const slider = screen.getByLabelText('Xác nhận mời thợ khác cho yêu cầu Sửa vòi nước');
  await fireEvent(slider, 'accessibilityAction', activate);
  await fireEvent(slider, 'accessibilityAction', activate);
  await waitFor(() => expect(reassignRequest).toHaveBeenCalledWith('r1'));
});

test('a cancelled request moves to the finished tab with a cancelled status', async () => {
  const cancelled: DispatchSummary = { ...exhausted, state: 'cancelled', canRetry: false, canCancel: false };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [acceptedQuote], dispatch: new Map([['r1', cancelled]]) } }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.queryByText('Sửa vòi nước')).toBeNull();
  await fireEvent.press(screen.getByRole('tab', { name: /^Đã xong/ }));
  expect(screen.getByText('Đã hủy yêu cầu')).toBeTruthy();
  expect(screen.queryByLabelText(/^(Bước|Đủ) /)).toBeNull();
  expect(screen.queryByLabelText('Mời thợ lại cho Sửa vòi nước')).toBeNull();
});

const onSite: DispatchSummary = { ...exhausted, state: 'assigned', canRetry: false, canCancel: false, jobStage: 'arrived', canEscalate: true, escalateAt: '2026-11-12T08:30:00.000Z' };

test('a worker on site without starting can be escalated only once the window opens, after a deliberate slide, and never replaced', async () => {
  const escalateRequest = jest.fn().mockResolvedValue(undefined);
  const onSiteData = (summary: DispatchSummary) => ({ ...empty, requests: [request], quotes: [acceptedQuote], activity: { ...empty.activity, jobs: [{ id: 'j1', request_id: 'r1', stage: 'arrived', version: 3 }] }, dispatch: new Map([['r1', summary]]) });
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: onSiteData({ ...onSite, canEscalate: false }), escalateRequest }));
  const view = await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('tab', { name: /^Đang làm/ }));
  expect(screen.getByText(/bạn có thể báo sự cố sau/)).toBeTruthy();
  expect(screen.queryByLabelText('Báo sự cố cho Sửa vòi nước')).toBeNull();
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: onSiteData(onSite), escalateRequest }));
  await view.rerender(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  expect(screen.queryByLabelText('Mời thợ khác cho Sửa vòi nước')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Báo sự cố cho Sửa vòi nước'));
  expect(escalateRequest).not.toHaveBeenCalled();
  const slider = screen.getByLabelText('Xác nhận báo sự cố cho yêu cầu Sửa vòi nước');
  await fireEvent(slider, 'accessibilityAction', activate);
  await fireEvent(slider, 'accessibilityAction', activate);
  await waitFor(() => expect(escalateRequest).toHaveBeenCalledWith('r1'));
});

test.each<[string, Partial<DispatchSummary>, RegExp]>([
  ['waiting for the operator', { escalationStatus: 'open' }, /Thợ đã được báo và yêu cầu đang chờ xử lý/],
  ['in review', { escalationStatus: 'reviewing' }, /Đội hỗ trợ đang xem xét/],
  ['resolved to continue', { escalationStatus: 'resolved', escalationResolution: 'proceed' }, /Thợ sẽ tiếp tục công việc/],
  ['resolved as closed', { escalationStatus: 'resolved', escalationResolution: 'dismiss' }, /đóng, chưa cần xử lý thêm/],
])('a report %s tells the customer where it stands and offers no second report', async (_name, overrides, expected) => {
  const escalated: DispatchSummary = { ...onSite, canEscalate: false, escalateAt: null, escalatedAt: '2026-11-12T09:00:00.000Z', ...overrides };
  jest.mocked(useCustomerData).mockReturnValue(controller({ data: { ...empty, requests: [request], quotes: [acceptedQuote], activity: { ...empty.activity, jobs: [{ id: 'j1', request_id: 'r1', stage: 'arrived', version: 3 }] }, dispatch: new Map([['r1', escalated]]) } }));
  await render(<CustomerSection id="requests" onBack={() => undefined} onNavigate={() => undefined} />);
  await fireEvent.press(screen.getByRole('tab', { name: /^Đang làm/ }));
  expect(screen.getByText(expected)).toBeTruthy();
  expect(screen.queryByLabelText('Báo sự cố cho Sửa vòi nước')).toBeNull();
});

test('a catalog price the backend has not verified stays locked and says why', async () => {
  const onDecide = jest.fn();
  const quote = { ...sampleQuotes[1]!, status: 'pending' as const, basis: 'production_catalog', productionPriceVerified: false };
  await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={onDecide} />);
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 2'));
  expect(screen.getByText('Chấp nhận đang khoá')).toBeTruthy();
  expect(screen.getByText('Chưa thể chấp nhận vì giá này chưa được xác minh là giá chính thức.')).toBeTruthy();
  expect(screen.queryByLabelText(/Xác nhận chấp nhận báo giá/)).toBeNull();
  expect(onDecide).not.toHaveBeenCalled();
});

test('a verified price without a decision handler shows no stuck slider and does not blame the price', async () => {
  const quote = { ...sampleQuotes[1]!, status: 'pending' as const, basis: 'production_catalog', productionPriceVerified: true };
  await render(<QuotesScreen items={[quote]} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText('Xem chi tiết báo giá phiên bản 2'));
  expect(screen.getByText('Chưa cập nhật được. Mở lại mục này nhé.')).toBeTruthy();
  expect(screen.queryByLabelText(/Xác nhận chấp nhận báo giá/)).toBeNull();
  expect(screen.queryByText('Chấp nhận đang khoá')).toBeNull();
  expect(screen.queryByText(/Chưa thể chấp nhận báo giá/)).toBeNull();
});

test('a quote without a verified price says so instead of silently leaving the price out, and a verified one shows it', async () => {
  const quote = { ...sampleQuotes[1]!, status: 'pending' as const, basis: 'production_catalog', productionPriceVerified: false };
  const view = await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText('Chưa có giá chính thức')).toBeTruthy();
  expect(screen.queryByText(/450[.]000/)).toBeNull();
  await view.rerender(<QuotesScreen items={[{ ...quote, productionPriceVerified: true }]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText(/450[.]000/)).toBeTruthy();
  expect(screen.queryByText('Chưa có giá chính thức')).toBeNull();
});

test('a Kael quote that is already settled keeps its price or says it lapsed, and never asks for data sharing', async () => {
  const quote = { ...sampleQuotes[1]!, status: 'accepted' as const, basis: 'kael_evidence', productionPriceVerified: false };
  const view = await render(<QuotesScreen items={[quote]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText(/450[.]000/)).toBeTruthy();
  expect(screen.queryByText(/Chia sẻ dữ liệu với Kael/)).toBeNull();
  await view.rerender(<QuotesScreen items={[{ ...quote, status: 'rejected' }]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText('Giá không còn hiệu lực')).toBeTruthy();
  expect(screen.queryByText(/Chia sẻ dữ liệu với Kael|450[.]000/)).toBeNull();
  await view.rerender(<QuotesScreen items={[{ ...quote, status: 'pending', expired: true }]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText('Giá không còn hiệu lực')).toBeTruthy();
  expect(screen.queryByText(/Chia sẻ dữ liệu với Kael|450[.]000/)).toBeNull();
  await view.rerender(<QuotesScreen items={[{ ...quote, status: 'pending', expired: false }]} onBack={jest.fn()} onDecide={jest.fn()} />);
  expect(screen.getByText(/Chia sẻ dữ liệu với Kael/)).toBeTruthy();
});

test('declining a quote asks first, can be backed out of, and is sent once', async () => {
  let finish!: () => void;
  const onDecide = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  await render(<QuotesScreen items={[{ ...sampleQuotes[1]!, status: 'pending' }]} onBack={jest.fn()} onDecide={onDecide} />);
  await fireEvent.press(screen.getByLabelText('Từ chối báo giá phiên bản 2'));
  expect(screen.getByText('Từ chối báo giá này?')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Giữ lại báo giá'));
  expect(screen.queryByText('Từ chối báo giá này?')).toBeNull();
  expect(onDecide).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Từ chối báo giá phiên bản 2'));
  await act(async () => { void fireEvent.press(screen.getByLabelText('Xác nhận từ chối báo giá phiên bản 2')); });
  await act(async () => { void fireEvent.press(screen.getByLabelText('Xác nhận từ chối báo giá phiên bản 2')); });
  expect(onDecide).toHaveBeenCalledTimes(1);
  expect(onDecide).toHaveBeenCalledWith(expect.objectContaining({ id: 'q-1b' }), 'rejected');
  await act(async () => { finish(); });
});
