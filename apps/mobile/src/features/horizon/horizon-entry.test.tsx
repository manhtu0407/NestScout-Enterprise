import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { KaelEvent, KaelTurnOutcome, KaelTurnRequest } from '@/features/shared';
import { loadKaelConversation, streamKaelTurn, useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';

import { HorizonEntry, HorizonRoute } from './horizon-entry';
import { useKaelAutonomy } from './kael-autonomy';
import * as kaelHome from './kael-home-screen';

const mockAccess = {
  phase: 'client', identity: 'verified', userId: 'customer-a', horizonDraft: null, notice: null as 'worker_unverified' | null, pendingMode: null,
  updateHorizonDraft: jest.fn(), clearHorizonDraft: jest.fn(), dismissNotice: jest.fn(), prepareHorizonDraftTransfer: jest.fn(),
  setIntent: jest.fn(), switchMode: jest.fn(), cancelModeRequest: jest.fn(),
};

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess, EntryRedirect: () => null }));
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: {} }) }));
let mockTap: (destination: string, focus?: string) => void;
jest.mock('./device-push', () => ({
  useDevicePush: (_user: string, open: typeof mockTap) => { mockTap = open; },
}));
const mockPush = jest.fn();
const mockFocused = new Set<() => void | (() => void)>();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(() => {
    mockFocused.add(effect);
    const leave = effect();
    return () => {
      mockFocused.delete(effect);
      leave?.();
    };
  }, [effect]),
}));
const mockConsent = { status: 'ready', granted: true };
const mockSetConsent = jest.fn();
const mockMarkRequired = jest.fn();
jest.mock('./use-ai-consent', () => ({ useAiConsent: () => ({ ...mockConsent, set: mockSetConsent, markRequired: mockMarkRequired }) }));
let mockRequestsLoading = false;
const mockRefreshRequests = jest.fn();
jest.mock('./use-customer-data', () => ({
  useCustomerData: jest.fn(() => ({
    data: { requests: [], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: mockRequestsLoading ? 'loading' : 'ready', loaded: !mockRequestsLoading, refresh: mockRefreshRequests, togglePin: jest.fn(),
  })),
}));
jest.mock('./use-worker-data', () => ({
  useWorkerData: jest.fn(() => ({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], notifications: [] },
    status: 'idle', loaded: false, refresh: jest.fn(), performProfile: jest.fn(),
  })),
}));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), streamKaelTurn: jest.fn(), loadKaelConversation: jest.fn(), useGlassAccessibility: jest.fn(jest.requireActual('@/features/shared').useGlassAccessibility) }));
jest.mock('./kael-autonomy', () => ({ ...jest.requireActual('./kael-autonomy'), useKaelAutonomy: jest.fn(jest.requireActual('./kael-autonomy').useKaelAutonomy) }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
});

const runId = '11111111-1111-4111-8111-111111111111';
const conversation = '22222222-2222-4222-8222-222222222222';
const taskId = '55555555-5555-4555-8555-555555555555';
const approvalId = '66666666-6666-4666-8666-666666666666';
const farFuture = new Date(Date.now() + 600_000).toISOString();

type Body = Record<string, unknown> & { type: KaelEvent['type'] };
const started: Body = { type: 'run_started', conversation_id: conversation, request_id: 'r', replayed: false };
const task = (status: string): Body => ({ type: 'task_updated', task: { id: taskId, title: 'Sửa vòi nước', kind: 'service_request', status, version: 1, summary: '' } });
const approval: Body = { type: 'approval_required', approval: { id: approvalId, task_id: taskId, tool: 'service_request_submit', summary: 'Gửi yêu cầu dịch vụ', details: { 'Địa điểm': 'Quận 7' }, fingerprint: 'a'.repeat(64), kind: 'confirm', expires_at: farFuture } };
const submitted = (outcome: string): Body => ({ type: 'tool_completed', call_id: 'call-submit', tool: 'service_request_submit', outcome, label: 'Gửi' });
const completed = (text: string): Body => ({ type: 'run_completed', text });

jest.setTimeout(20000);

const mockStream = jest.mocked(streamKaelTurn);
const mockLoad = jest.mocked(loadKaelConversation);

function emit(onEvent: (event: KaelEvent) => void, bodies: Body[]): KaelTurnOutcome {
  bodies.forEach((body, index) => onEvent({ ...body, v: 1, run_id: runId, seq: index + 1 } as KaelEvent));
  const last = bodies.at(-1)!;
  return { kind: 'terminal', event: { ...last, v: 1, run_id: runId, seq: bodies.length } } as KaelTurnOutcome;
}

function script(...turns: Body[][]) {
  const requests: KaelTurnRequest[] = [];
  mockStream.mockImplementation(async (_user, request, onEvent) => {
    requests.push(request);
    return emit(onEvent, turns.shift() ?? [started, completed('')]);
  });
  return requests;
}

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderEntry = () => render(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);

async function say(text: string) {
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), text);
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useKaelAutonomy).mockImplementation(jest.requireActual('./kael-autonomy').useKaelAutonomy);
  jest.mocked(useGlassAccessibility).mockImplementation(jest.requireActual('@/features/shared').useGlassAccessibility);
  mockConsent.status = 'ready';
  mockConsent.granted = true;
  mockSetConsent.mockResolvedValue(undefined);
  mockLoad.mockResolvedValue({ conversationId: null, busy: false, messages: [], tasks: [], approvals: [] });
});

test('a first menu visit keeps the initial read and opens requests once the list is available', async () => {
  mockRequestsLoading = true;
  const view = await renderEntry();
  try {
    await fireEvent.press(await screen.findByLabelText('Mở menu', {}, { timeout: 6000 }));
    expect(mockRefreshRequests).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Yêu cầu của tôi'));
    expect(mockPush).not.toHaveBeenCalledWith('/requests');
    mockRequestsLoading = false;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/requests'));
  } finally {
    mockRequestsLoading = false;
    await view.unmount();
  }
});

test('the arrival alert opens its specific customer request', async () => {
  const view = await renderEntry();
  try {
    await act(async () => mockTap('requests', 'focus-id'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/requests', params: { focus: 'focus-id' } });
  } finally {
    await view.unmount();
  }
});

test('a message sent while Kael is replying stays in the box and the wait notice leaves with the reply', async () => {
  jest.mocked(useGlassAccessibility).mockReturnValue({ reduceMotion: true, reduceTransparency: false, increaseContrast: false });
  let finish: () => void = () => undefined;
  mockStream.mockImplementationOnce((_user, _request, onEvent) => {
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    return new Promise<KaelTurnOutcome>(resolve => {
      finish = () => {
        const last = { type: 'run_completed' as const, text: 'Xong rồi.', v: 1 as const, run_id: runId, seq: 2 };
        onEvent(last);
        resolve({ kind: 'terminal', event: last });
      };
    });
  });
  const view = await renderEntry();
  try {
    await say('Máy lạnh nhà mình chảy nước');
    await say('À, phòng khách nhé');
    expect(screen.getByText('Kael đang trả lời. Đợi một chút nhé.')).toBeTruthy();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByText('Kael đang trả lời. Đợi một chút nhé.')).toBeNull());
    expect(screen.getByDisplayValue('À, phòng khách nhé')).toBeTruthy();
    expect(mockStream).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});

test.each(['worker-offers', 'worker-notifications'])('a %s push waits for role verification before leaving client mode', async destination => {
  const view = await renderEntry();
  try {
    Object.assign(mockAccess, { pendingMode: 'worker' });
    await act(async () => mockTap(destination));
    expect(mockAccess.switchMode).toHaveBeenCalledWith('worker');
    expect(mockPush).not.toHaveBeenCalled();
    Object.assign(mockAccess, { pendingMode: null, phase: 'worker' });
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/section', params: { id: destination } });
  } finally {
    Object.assign(mockAccess, { pendingMode: null, phase: 'client' });
  }
});

const drawnIn = (notice: string) => screen.getByTestId(notice).queryAll(node => node.type === 'RNSVGSvgView').map(node => {
  let owner = node.parent;
  while (owner !== null && owner.props.accessibilityLabel === undefined) owner = owner.parent;
  return owner?.props.accessibilityLabel;
});

test('a pending confirmation shows the attention banner in words only, with the approval card, and nothing is reported as sent', async () => {
  script([started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')]);
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  expect(screen.getByLabelText(/^Chờ bạn xác nhận\. Yêu cầu chưa gửi\. Trượt để xác nhận/)).toBeTruthy();
  expect(drawnIn('kael-attention-notice')).toEqual([]);
  expect(screen.getByLabelText('Cần xác nhận: Gửi yêu cầu dịch vụ')).toBeTruthy();
  expect(screen.queryByText('Đã gửi yêu cầu')).toBeNull();
});

test('the conversation menu opens above a waiting confirmation banner and drops back when it closes', async () => {
  script([started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')]);
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  const pages = () => StyleSheet.flatten(screen.getByTestId('chat-pages').props.style).zIndex ?? 0;
  expect(pages()).toBeLessThan(horizonLayout.kaelAttention.layer);
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(screen.getByLabelText('Menu cuộc trò chuyện')).toBeTruthy();
  expect(pages()).toBeGreaterThan(horizonLayout.kaelAttention.layer);
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(pages()).toBeLessThan(horizonLayout.kaelAttention.layer);
});

test('without AI sharing consent no card is shown and the message is not sent, pointing to Settings › Privacy', async () => {
  mockConsent.granted = false;
  const requests = script([started, completed('unused')]);
  await renderEntry();
  expect(screen.queryByTestId('kael-consent-card')).toBeNull();
  expect(screen.queryByLabelText('Cho phép và bắt đầu')).toBeNull();
  await say('Nhờ Kael giúp tôi');
  expect(requests).toHaveLength(0);
  expect(screen.getByText(/Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư/)).toBeTruthy();
  expect(mockSetConsent).not.toHaveBeenCalled();
});

test('the worker flow shows no consent card and still refuses to send without consent', async () => {
  mockAccess.phase = 'worker';
  mockConsent.granted = false;
  const requests = script([started, completed('unused')]);
  await renderEntry();
  expect(screen.queryByTestId('kael-consent-card')).toBeNull();
  await say('Nhờ Kael giúp tôi');
  expect(requests).toHaveLength(0);
  mockAccess.phase = 'client';
});

test('the hint that comes with a finished reply shows faintly in the message box and is not sent', async () => {
  const requests = script([started, { type: 'run_completed', text: 'Xin chào.', suggestion: 'Tìm thợ giúp tôi' }]);
  await renderEntry();
  await say('Nhờ Kael giúp tôi');
  expect(screen.getByTestId('composer-placeholder', { includeHiddenElements: true }).props.children).toBe('Tìm thợ giúp tôi');
  expect(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?').props.value).toBe('');
  expect(requests).toHaveLength(1);
});

test.each([
  ['a mode is being saved', { ready: true, saving: true, failed: false }, false],
  ['the saved mode is still loading', { ready: false, saving: false, failed: false }, true],
])('while %s the mode chip is locked only if its value is unknown', async (_label, status, disabled) => {
  jest.mocked(useKaelAutonomy).mockReturnValue({ value: 'ask', choose: jest.fn(), ...status });
  await renderEntry();
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Vòi nước');
  expect(screen.getByLabelText(/Chế độ Kael/).props.accessibilityState).toMatchObject({ disabled });
});

test('a verified submission shows the receipt banner, which can be dismissed, and never claims a booking', async () => {
  script([started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')], [started, submitted('succeeded'), task('completed'), completed('Đã gửi yêu cầu.')]);
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  await act(async () => { fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }); });
  expect(await screen.findByText('Đã gửi yêu cầu')).toBeTruthy();
  expect(screen.getByText(/Chưa có thợ hay lịch hẹn/)).toBeTruthy();
  expect(screen.queryByLabelText(/^Chờ bạn xác nhận\./)).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('Đóng')); });
  await waitFor(() => expect(screen.queryByText('Đã gửi yêu cầu')).toBeNull());
});

test('a verified receipt stays visible while another task still awaits confirmation', async () => {
  const otherTask: Body = { type: 'task_updated', task: { ...(task('waiting_for_approval').task as object), id: '55555555-5555-4555-8555-555555555556', title: 'Sửa ổ điện' } };
  const otherApproval: Body = { type: 'approval_required', approval: { ...(approval.approval as object), id: '66666666-6666-4666-8666-666666666667', task_id: '55555555-5555-4555-8555-555555555556', summary: 'Gửi yêu cầu điện' } };
  script([started, task('waiting_for_approval'), approval, otherTask, otherApproval, completed('Bạn xác nhận từng yêu cầu nhé.')], [started, submitted('succeeded'), task('completed'), completed('Đã gửi yêu cầu vòi nước.')]);
  await renderEntry();
  await say('Nhờ Kael chuẩn bị hai yêu cầu');
  await act(async () => { fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }); });
  expect(await screen.findByText('Đã gửi yêu cầu')).toBeTruthy();
  expect(screen.getByLabelText('Cần xác nhận: Gửi yêu cầu điện')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Đóng')); });
  await waitFor(() => expect(screen.getByLabelText(/^Chờ bạn xác nhận\. Yêu cầu chưa gửi/)).toBeTruthy());
  expect(screen.getByLabelText('Cần xác nhận: Gửi yêu cầu điện')).toBeTruthy();
  expect(screen.queryByText(/Chưa có gì được gửi/)).toBeNull();
});

test('run_completed without a verified submit event never produces the success banner', async () => {
  script([started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')], [started, completed('Đã xử lý.')]);
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  await act(async () => { fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }); });
  expect(screen.queryByText('Đã gửi yêu cầu')).toBeNull();
});

test('a card answered on another screen is gone when the customer comes back to the conversation', async () => {
  script([started, task('waiting_for_approval'), approval, completed('Bạn xác nhận giúp mình.')]);
  const view = await renderEntry();
  try {
    await say('Sửa vòi nước');
    expect(await screen.findByText('Quận 7')).toBeOnTheScreen();
    mockLoad.mockResolvedValue({ conversationId: conversation, busy: false, messages: [], tasks: [], approvals: [] });
    await act(async () => { mockFocused.forEach(effect => effect()); });
    expect(screen.queryByText('Quận 7')).not.toBeOnTheScreen();
  } finally {
    await view.unmount();
  }
});

test('an uncertain submission asks for a check of the same request instead of reporting success', async () => {
  const reconcile: Body = { type: 'approval_required', approval: { ...(approval.approval as object), kind: 'reconcile', expires_at: null } };
  const requests = script(
    [started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')],
    [started, submitted('uncertain'), task('waiting_for_approval'), reconcile, completed('Chưa rõ kết quả.')],
  );
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  await act(async () => { fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } }); });
  expect(await screen.findByText('Cần kiểm tra lại')).toBeTruthy();
  expect(screen.queryByText('Đã gửi yêu cầu')).toBeNull();
  expect(requests).toHaveLength(2);
  await act(async () => { fireEvent.press(screen.getByLabelText('Kiểm tra lại Gửi yêu cầu dịch vụ')); });
  expect(requests[2]?.action).toEqual({ type: 'reconcile', approval_id: approvalId, fingerprint: 'a'.repeat(64) });
});

test('a failed run after a verified one does not keep the earlier success banner', async () => {
  script(
    [started, submitted('succeeded'), completed('Đã gửi.')],
    [started, { type: 'run_failed', code: 'provider_error', message: 'Kael chưa trả lời được.', retryable: true }],
  );
  await renderEntry();
  await say('Gửi yêu cầu');
  expect(await screen.findByText('Đã gửi yêu cầu')).toBeTruthy();
  await say('Gửi thêm một yêu cầu nữa');
  await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('Đã gửi yêu cầu')).toBeNull());
  expect((await screen.findAllByText('Kael gặp trục trặc. Thử lại nhé.')).length).toBeGreaterThan(0);
});

test('while the approved submission is in flight the task row shows the activity instead of a stored status', async () => {
  jest.mocked(useGlassAccessibility).mockReturnValue({ reduceMotion: true, reduceTransparency: false, increaseContrast: false });
  let finish: () => void = () => undefined;
  const requests: KaelTurnRequest[] = [];
  mockStream.mockImplementationOnce(async (_user, request, onEvent) => {
    requests.push(request);
    return emit(onEvent, [started, task('waiting_for_approval'), approval, completed('Bạn xác nhận nhé.')]);
  });
  mockStream.mockImplementationOnce((_user, request, onEvent) => {
    requests.push(request);
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    onEvent({ type: 'tool_started', call_id: 'call-submit', tool: 'service_request_submit', label: 'Đang gửi yêu cầu dịch vụ', v: 1, run_id: runId, seq: 2 });
    return new Promise<KaelTurnOutcome>(resolve => {
      finish = () => {
        const last = { type: 'run_completed' as const, text: 'Đã xử lý.', v: 1 as const, run_id: runId, seq: 3 };
        onEvent(last);
        resolve({ kind: 'terminal', event: last });
      };
    });
  });
  await renderEntry();
  await say('Nhờ Kael tạo yêu cầu sửa vòi nước');
  expect(screen.getByLabelText('Sửa vòi nước: Chờ bạn xác nhận')).toBeTruthy();
  try {
    await fireEvent(screen.getByLabelText('Xác nhận Gửi yêu cầu dịch vụ'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(await screen.findByLabelText('Sửa vòi nước: Đang gửi yêu cầu dịch vụ')).toBeTruthy();
    expect(requests[1]?.action.type).toBe('approve');
    await waitFor(() => expect(screen.queryByLabelText(/^Chờ bạn xác nhận\./)).toBeNull());
  } finally {
    await act(async () => { finish(); });
  }
  await waitFor(() => expect(screen.queryByLabelText('Sửa vòi nước: Đang gửi yêu cầu dịch vụ')).toBeNull());
});

test('a server consent_required refusal for a client that believed consent was granted raises the consent card path', async () => {
  mockStream.mockImplementationOnce(async () => ({ kind: 'refused', code: 'consent_required', message: 'Bạn cần đồng ý chia sẻ dữ liệu với AI trong Kael trước khi tiếp tục.', retryable: false }));
  await renderEntry();
  expect(mockMarkRequired).not.toHaveBeenCalled();
  await say('Nhờ Kael giúp tôi');
  expect(mockStream).toHaveBeenCalledTimes(1);
  expect(mockMarkRequired).toHaveBeenCalled();
});

test('an account notice pushes the conversation down by its measured height, which is released once the notice has left so the next one starts clean', async () => {
  jest.useFakeTimers();
  mockAccess.notice = 'worker_unverified';
  const home = jest.spyOn(kaelHome, 'KaelHomeScreen');
  const element = <SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>;
  const view = await render(element);
  try {
    await fireEvent(screen.getByTestId('horizon-account-notice'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 56 } } });
    expect(home.mock.lastCall?.[0].topInset).toBe(56);
    expect(drawnIn('horizon-account-notice')).toEqual(['Đóng thông báo']);
    mockAccess.notice = null;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
    expect(home.mock.lastCall?.[0].topInset).toBe(56);
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(home.mock.lastCall?.[0].topInset).toBe(0);
  } finally {
    await view.unmount();
    home.mockRestore();
    mockAccess.notice = null;
    jest.useRealTimers();
  }
});

test('a server consent refusal leads to the privacy settings, and once sharing is on the same message can be sent again', async () => {
  mockStream.mockResolvedValueOnce({ kind: 'refused', code: 'consent_required', message: '', retryable: false });
  mockMarkRequired.mockImplementationOnce(() => { mockConsent.granted = false; });
  const view = await renderEntry();
  await say('Nhờ Kael giúp tôi');
  const entry = () => <SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>;
  await view.rerender(entry());
  await fireEvent.press(await screen.findByText('Mở Cài đặt'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/section', params: { id: 'security' } });
  expect(mockStream).toHaveBeenCalledTimes(1);
  mockConsent.granted = true;
  await view.rerender(entry());
  mockStream.mockImplementationOnce(async (_user, _request, onEvent) => emit(onEvent, [started, completed('Đã nhận.')]));
  await act(async () => { fireEvent.press(screen.getByText('Thử lại')); });
  await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(2));
  expect(mockStream.mock.calls[1]?.[1].action).toEqual({ type: 'message', text: 'Nhờ Kael giúp tôi' });
  await fireEvent(await screen.findByTestId('kael-reply-text'), 'responderRelease');
  expect(screen.getByText('Đã nhận.')).toBeTruthy();
});

describe('opening the app', () => {
  const settled = { ...mockAccess };
  const route = () => <SafeAreaProvider initialMetrics={metrics}><HorizonRoute/></SafeAreaProvider>;
  const home = () => screen.queryByTestId('horizon-home');
  const composer = () => screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?');

  afterEach(() => { Object.assign(mockAccess, settled); });

  test.each([
    ['a new guest', { phase: 'guest', identity: 'unverified', userId: null }],
    ['a signed-in customer', { phase: 'client', identity: 'verified', userId: 'customer-a' }],
    ['a signed-in worker', { phase: 'worker', identity: 'verified', userId: 'worker-a' }],
  ])('%s sees the opening at once and the same screen carries on once the account is known', async (_, account) => {
    Object.assign(mockAccess, { phase: 'bootstrapping', identity: 'unverified', userId: null });
    const view = await render(route());
    expect(home()?.props).toMatchObject({ pointerEvents: 'none', 'aria-busy': true });
    expect(mockLoad).not.toHaveBeenCalled();
    await fireEvent.changeText(composer(), 'Máy lạnh kêu to');
    Object.assign(mockAccess, { phase: account.userId === null ? 'bootstrapping' : 'resolving', userId: account.userId });
    await view.rerender(route());
    expect(home()).toBeTruthy();
    expect(mockLoad).not.toHaveBeenCalled();
    Object.assign(mockAccess, account);
    await view.rerender(route());
    expect(home()?.props).toMatchObject({ pointerEvents: 'auto', 'aria-busy': false });
    expect(composer().props.value).toBe('Máy lạnh kêu to');
    expect(mockLoad).toHaveBeenCalledTimes(account.userId === null ? 0 : 1);
  });

  test('a later account check hides the earlier account, and another account starts from an empty screen', async () => {
    const view = await render(route());
    await fireEvent.changeText(composer(), 'Riêng của khách A');
    Object.assign(mockAccess, { phase: 'resolving', identity: 'unverified', userId: 'customer-b' });
    await view.rerender(route());
    expect(home()).toBeNull();
    Object.assign(mockAccess, { phase: 'client', identity: 'verified' });
    await view.rerender(route());
    expect(composer().props.value).toBe('');
  });

  test('a draft that still needs its owner verified is not opened early', async () => {
    Object.assign(mockAccess, { phase: 'resolving', identity: 'unverified', horizonDraftLocked: true });
    await render(route());
    expect(home()).toBeNull();
    Object.assign(mockAccess, { horizonDraftLocked: false });
  });
});
