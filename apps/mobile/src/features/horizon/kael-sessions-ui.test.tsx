import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { KaelEvent, KaelSession, KaelTurnRequest } from '@/features/shared';
import { deleteKaelSession, KaelSessionError, listKaelSessions, loadKaelConversation, loadPendingRequest, openKaelConversation, renameKaelSession, setKaelSessionArchived, setKaelSessionPinned, streamKaelTurn, uploadKaelImage } from '@/features/shared';

import { HorizonEntry } from './horizon-entry';
import { handOffServiceEntry, handOffToKael } from './kael-handoff';
import { serviceEntryKeptNotice } from './service-entry';

const mockAccess = {
  phase: 'client', identity: 'verified', userId: 'customer-a', horizonDraft: null, notice: null, pendingMode: null,
  updateHorizonDraft: jest.fn(), clearHorizonDraft: jest.fn(), dismissNotice: jest.fn(), prepareHorizonDraftTransfer: jest.fn(),
  setIntent: jest.fn(), switchMode: jest.fn(), cancelModeRequest: jest.fn(),
};
const mockPush = jest.fn();

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess, EntryRedirect: () => null }));
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: {} }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
jest.mock('./use-ai-consent', () => ({ useAiConsent: () => ({ status: 'ready', granted: true, set: jest.fn() }) }));
jest.mock('./use-customer-data', () => ({
  useCustomerData: jest.fn(() => ({
    data: { requests: [{ id: 'request-1', description: 'Yêu cầu dịch vụ không phải phiên', location: '', created_at: '2026-11-09T08:00:00.000Z' }], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: 'ready', loaded: true, refresh: jest.fn(), togglePin: jest.fn(),
  })),
}));
jest.mock('./use-worker-data', () => ({
  useWorkerData: jest.fn(() => ({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], notifications: [] },
    status: 'idle', loaded: false, refresh: jest.fn(), performProfile: jest.fn(),
  })),
}));
jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  streamKaelTurn: jest.fn(), uploadKaelImage: jest.fn(), loadKaelConversation: jest.fn(), openKaelConversation: jest.fn(), listKaelSessions: jest.fn(), loadPendingRequest: jest.fn(),
  renameKaelSession: jest.fn(), setKaelSessionPinned: jest.fn(), setKaelSessionArchived: jest.fn(), deleteKaelSession: jest.fn(),
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
});

jest.setTimeout(20000);

const sessionA = '22222222-2222-4222-8222-222222222222';
const sessionB = '33333333-3333-4333-8333-333333333333';
const runId = '11111111-1111-4111-8111-111111111111';
const snapshot = (id: string | null, texts: string[]) => ({
  conversationId: id, busy: false, tasks: [], approvals: [],
  messages: texts.map((text, index) => ({ id: `4444444${index}-4444-4444-8444-444444444444`, role: index % 2 === 0 ? 'user' as const : 'assistant' as const, text, incomplete: false })),
});
const row = (id: string, title: string, extra: Partial<KaelSession> = {}): KaelSession => ({ id, title, preview: 'Đã ghi nhận', updatedAt: new Date().toISOString(), pinned: false, archived: false, ...extra });

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderEntry = () => render(<SafeAreaProvider initialMetrics={metrics}><HorizonEntry/></SafeAreaProvider>);
const mockList = jest.mocked(listKaelSessions);
const mockPending = jest.mocked(loadPendingRequest);
const mockOpen = jest.mocked(openKaelConversation);
const mockLoad = jest.mocked(loadKaelConversation);
const mockStream = jest.mocked(streamKaelTurn);

function scripted(requests: KaelTurnRequest[], conversation: string) {
  mockStream.mockImplementation(async (_user, request, onEvent) => {
    requests.push(request);
    const events = [
      { type: 'run_started', conversation_id: conversation, request_id: 'r', replayed: false },
      { type: 'run_completed', text: 'Đã nhận.' },
    ];
    events.forEach((body, index) => onEvent({ ...body, v: 1, run_id: runId, seq: index + 1 } as KaelEvent));
    return { kind: 'terminal', event: { ...events[1], v: 1, run_id: runId, seq: 2 } } as never;
  });
}

async function openSidebar() {
  await act(async () => { fireEvent.press(screen.getByLabelText('Mở menu')); });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess.horizonDraft = null;
  mockPending.mockResolvedValue(null);
  mockLoad.mockResolvedValue(snapshot(sessionA, ['Sửa vòi nước', 'Đã ghi nhận vòi nước']));
  mockList.mockResolvedValue([row(sessionA, 'Sửa vòi nước'), row(sessionB, 'Vệ sinh sofa', { pinned: true })]);
  mockOpen.mockImplementation(async (_user, _mode, id) => (id === sessionB ? snapshot(sessionB, ['Vệ sinh sofa', 'Đã ghi nhận sofa']) : snapshot(sessionA, ['Sửa vòi nước', 'Đã ghi nhận vòi nước'])));
});

test('an image and its text leave the composer while upload is pending and return if upload fails', async () => {
  const image = { uri: 'file:///photo.png', mimeType: 'image/png' };
  Object.assign(mockAccess, { horizonDraft: { text: 'Đây là ảnh gì?', images: [image] } });
  let rejectUpload!: (error: Error) => void;
  jest.mocked(uploadKaelImage).mockImplementation(() => new Promise((_resolve, reject) => { rejectUpload = reject; }));
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByDisplayValue('Đây là ảnh gì?')).toBeTruthy();
  expect(screen.getByLabelText('Xóa ảnh 1')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Gửi'));
  await waitFor(() => expect(screen.queryByDisplayValue('Đây là ảnh gì?')).toBeNull());
  expect(screen.queryByLabelText('Xóa ảnh 1')).toBeNull();
  expect(screen.getByText('Đây là ảnh gì?')).toBeTruthy();
  await act(async () => { rejectUpload(new Error('upload failed')); });
  await waitFor(() => expect(screen.getByDisplayValue('Đây là ảnh gì?')).toBeTruthy());
  expect(screen.getByLabelText('Xóa ảnh 1')).toBeTruthy();
});

test('an admitted image does not clear a new draft typed during upload', async () => {
  Object.assign(mockAccess, { horizonDraft: { text: 'Ảnh trước', images: [{ uri: 'file:///photo.png', mimeType: 'image/png' }] } });
  let finishUpload!: (id: string) => void;
  jest.mocked(uploadKaelImage).mockImplementation(() => new Promise(resolve => { finishUpload = resolve; }));
  scripted([], sessionA);
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(screen.getByLabelText('Gửi'));
  await waitFor(() => expect(uploadKaelImage).toHaveBeenCalledTimes(1));
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Tin tiếp theo');
  await act(async () => { finishUpload('66666666-6666-4666-8666-666666666666'); });
  expect(screen.getByDisplayValue('Tin tiếp theo')).toBeTruthy();
  expect(screen.queryByLabelText('Xóa ảnh 1')).toBeNull();
  expect(mockAccess.clearHorizonDraft).not.toHaveBeenCalled();
});

test('the sidebar history is the list of real conversations, never service requests', async () => {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(/^Vệ sinh sofa, /)).toBeTruthy());
  expect(screen.getByLabelText(/^Sửa vòi nước, /)).toBeTruthy();
  expect(screen.queryByText(/Yêu cầu dịch vụ không phải phiên/)).toBeNull();
  expect(mockList).toHaveBeenCalledWith('customer-a', 'client', { search: '', archived: false, limit: 50 }, expect.any(AbortSignal));
});

test('choosing a session loads that conversation by id and the next message continues it', async () => {
  const requests: KaelTurnRequest[] = [];
  scripted(requests, sessionB);
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Đã ghi nhận vòi nước')).toBeTruthy();
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(/^Vệ sinh sofa, /)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /)); });
  await waitFor(() => expect(screen.getByText('Đã ghi nhận sofa')).toBeTruthy());
  expect(screen.queryByText('Đã ghi nhận vòi nước')).toBeNull();
  expect(mockOpen).toHaveBeenCalledWith('customer-a', 'client', sessionB, expect.any(AbortSignal));
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Thêm ghế bọc da');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  expect(requests[0]?.conversationId).toBe(sessionB);
});

test('a new session starts blank, creates its conversation only when a message is sent, and never carries the other session draft', async () => {
  const requests: KaelTurnRequest[] = [];
  scripted(requests, '55555555-5555-4555-8555-555555555555');
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Nháp của phiên A');
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  expect(screen.queryByText('Đã ghi nhận vòi nước')).toBeNull();
  expect(mockStream).not.toHaveBeenCalled();
  expect(screen.queryByDisplayValue('Nháp của phiên A')).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Tin của phiên mới');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  expect(requests[0]?.conversationId).toBeNull();
  expect(requests[0]?.action).toEqual({ type: 'message', text: 'Tin của phiên mới' });
  expect(requests).toHaveLength(1);
});

test('an unsent draft stays with its own session across another session and back, and every new chat is blank', async () => {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Nháp của phiên A');
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  expect(screen.queryByDisplayValue('Nháp của phiên A')).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Nháp chat mới');
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(/^Vệ sinh sofa, /)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /)); });
  await waitFor(() => expect(screen.getByText('Đã ghi nhận sofa')).toBeTruthy());
  expect(screen.queryByDisplayValue('Nháp của phiên A')).toBeNull();
  expect(screen.queryByDisplayValue('Nháp chat mới')).toBeNull();
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Sửa vòi nước, /)); });
  await waitFor(() => expect(screen.getByText('Đã ghi nhận vòi nước')).toBeTruthy());
  expect(screen.getByDisplayValue('Nháp của phiên A')).toBeTruthy();
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  expect(screen.queryByDisplayValue('Nháp chat mới')).toBeNull();
  expect(screen.queryByDisplayValue('Nháp của phiên A')).toBeNull();
  expect(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?').props.value).toBe('');
});

test('tapping New in a chat that is already new clears its unsent text instead of restoring it', async () => {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Chưa gửi trong chat mới');
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  expect(screen.queryByDisplayValue('Chưa gửi trong chat mới')).toBeNull();
  expect(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?').props.value).toBe('');
  expect(mockAccess.clearHorizonDraft).toHaveBeenCalled();
});

test('a new request question never absorbs unsent text or discards a photo in a new chat', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  Object.assign(mockAccess, { horizonDraft: { text: 'Nháp riêng', images: [{ uri: 'file:///photo.png', mimeType: 'image/png' }] } });
  handOffToKael('Đơn này thế nào?', { fresh: true });
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByDisplayValue('Nháp riêng')).toBeTruthy();
  expect(screen.getByLabelText('Xóa ảnh 1')).toBeTruthy();
  expect(screen.getByText('Gửi hoặc xoá tin nháp trước nhé.')).toBeTruthy();
  expect(mockStream).not.toHaveBeenCalled();
});

test('a service handoff lands in a fresh session instead of the open conversation', async () => {
  handOffToKael('Tôi cần vệ sinh sofa', { fresh: true });
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByDisplayValue('Tôi cần vệ sinh sofa')).toBeTruthy();
  expect(screen.queryByText('Đã ghi nhận vòi nước')).toBeNull();
  expect(mockStream).not.toHaveBeenCalled();
});

test('a failed open is reported with a retry that does not silently start another conversation', async () => {
  mockOpen.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(snapshot(sessionB, ['Vệ sinh sofa', 'Đã ghi nhận sofa']));
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(/^Vệ sinh sofa, /)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /)); });
  await waitFor(() => expect(screen.getByText(/Chưa mở được cuộc trò chuyện/)).toBeTruthy());
  await fireEvent.changeText(screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), 'Tin này không được tạo phiên mới');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  expect(mockStream).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByLabelText('Thử mở lại cuộc trò chuyện')); });
  await waitFor(() => expect(screen.getByText('Đã ghi nhận sofa')).toBeTruthy());
});

test('typing a name searches conversations on the server', async () => {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await waitFor(() => expect(mockList).toHaveBeenCalled());
  mockList.mockResolvedValue([row(sessionB, 'Vệ sinh sofa')]);
  await act(async () => { fireEvent.press(screen.getByLabelText('Tìm kiếm')); });
  await fireEvent.changeText(screen.getByLabelText('Tìm cuộc trò chuyện và mục trong menu'), 'sofa');
  await waitFor(() => expect(mockList).toHaveBeenLastCalledWith('customer-a', 'client', { search: 'sofa', archived: false, limit: 50 }, expect.any(AbortSignal)));
  await waitFor(() => expect(screen.queryByLabelText(/^Sửa vòi nước, /)).toBeNull());
});

test('empty and failed lists are stated, and failure offers a retry', async () => {
  mockList.mockResolvedValueOnce([]);
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await waitFor(() => expect(screen.getByText(/Chưa có cuộc trò chuyện nào/)).toBeTruthy());
  mockList.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([row(sessionA, 'Sửa vòi nước')]);
  await act(async () => { fireEvent.press(screen.getByLabelText('Xem cuộc trò chuyện đã lưu trữ')); });
  await waitFor(() => expect(screen.getByText(/Chưa tải được danh sách/)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText('Thử tải lại danh sách cuộc trò chuyện')); });
  await waitFor(() => expect(screen.getByLabelText(/^Sửa vòi nước, /)).toBeTruthy());
  expect(mockList).toHaveBeenLastCalledWith('customer-a', 'client', { search: '', archived: true, limit: 50 }, expect.any(AbortSignal));
});

async function openMenuFor(titlePattern: RegExp) {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(titlePattern)).toBeTruthy());
  await act(async () => { fireEvent(screen.getByLabelText(titlePattern), 'longPress'); });
}

test('rename, pin and archive call the owner-scoped functions and refresh the list', async () => {
  jest.mocked(renameKaelSession).mockResolvedValue('Sửa vòi bếp');
  jest.mocked(setKaelSessionPinned).mockResolvedValue(undefined);
  jest.mocked(setKaelSessionArchived).mockResolvedValue(undefined);
  await openMenuFor(/^Sửa vòi nước, /);
  await act(async () => { fireEvent.press(screen.getByLabelText('Đổi tên')); });
  await fireEvent.changeText(screen.getByLabelText('Tên cuộc trò chuyện'), 'Sửa vòi bếp');
  await act(async () => { fireEvent.press(screen.getByLabelText('Lưu tên')); });
  await waitFor(() => expect(renameKaelSession).toHaveBeenCalledWith('customer-a', sessionA, 'Sửa vòi bếp', expect.any(AbortSignal)));
  await act(async () => { fireEvent(screen.getByLabelText(/^Sửa vòi nước, /), 'longPress'); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Ghim')); });
  await waitFor(() => expect(setKaelSessionPinned).toHaveBeenCalledWith('customer-a', sessionA, true, expect.any(AbortSignal)));
  await act(async () => { fireEvent(screen.getByLabelText(/^Sửa vòi nước, /), 'longPress'); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Lưu trữ')); });
  await waitFor(() => expect(setKaelSessionArchived).toHaveBeenCalledWith('customer-a', sessionA, true, expect.any(AbortSignal)));
  await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThanOrEqual(3));
});

test('delete asks for confirmation first, then removes the conversation at once', async () => {
  jest.mocked(deleteKaelSession).mockResolvedValue(undefined);
  await openMenuFor(/^Sửa vòi nước, /);
  await act(async () => { fireEvent.press(screen.getByLabelText('Xóa')); });
  expect(deleteKaelSession).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByLabelText('Xác nhận xóa cuộc trò chuyện')); });
  await waitFor(() => expect(deleteKaelSession).toHaveBeenCalledWith('customer-a', sessionA, expect.any(AbortSignal)));
  await waitFor(() => expect(screen.queryByText('Đã ghi nhận vòi nước')).toBeNull());
});

test('a refused delete brings the conversation back into the list', async () => {
  jest.mocked(deleteKaelSession).mockRejectedValue(new KaelSessionError('effect_unresolved'));
  await openMenuFor(/^Sửa vòi nước, /);
  await act(async () => { fireEvent.press(screen.getByLabelText('Xóa')); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Xác nhận xóa cuộc trò chuyện')); });
  await waitFor(() => expect(deleteKaelSession).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByText('Đã ghi nhận vòi nước')).toBeTruthy());
});

const plumbingOpening = 'Kael ơi, mình đang gặp vấn đề về nước ở nhà. Bạn giúp mình nhé.';
const airconOpening = 'Kael ơi, mình cần hỗ trợ về máy lạnh. Bạn tư vấn giúp mình nhé.';
const composer = () => screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?');

async function chooseService(title: string) {
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText(title)); });
  await act(async () => { await Promise.resolve(); });
}

test('every service entry fills the Kael composer instead of opening a form, and sends nothing', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await openSidebar();
  const titles = ['Sửa điện', 'Sửa nước', 'Máy lạnh', 'Vệ sinh nhà', 'Vệ sinh sofa', 'Lắp đặt & sửa chữa nhỏ', 'Dịch vụ khác'];
  for (const title of titles) expect(screen.getByLabelText(title)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Máy lạnh')); });
  await act(async () => { await Promise.resolve(); });
  expect(composer().props.value).toBe(airconOpening);
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockStream).not.toHaveBeenCalled();
  expect(mockAccess.updateHorizonDraft).toHaveBeenLastCalledWith('customer-a', { text: airconOpening, images: [] });
  await chooseService('Máy lạnh');
  expect(composer().props.value).toBe(airconOpening);
  await chooseService('Sửa nước');
  expect(composer().props.value).toBe(plumbingOpening);
  expect(mockStream).not.toHaveBeenCalled();
});

test('a customer with an unsent or uncertain intake submission is sent to the recovery form instead of a prefill', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  mockPending.mockResolvedValue({ key: 'k1', description: 'Vòi nước rò', location: 'Quận 1' });
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await chooseService('Sửa nước');
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/service', params: { category: 'plumbing' } });
  expect(composer().props.value).toBe('');
});

test('the customer can rewrite the prefilled message and only their own words are sent', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  const requests: KaelTurnRequest[] = [];
  scripted(requests, '66666666-6666-4666-8666-666666666666');
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await chooseService('Sửa nước');
  await fireEvent.changeText(composer(), 'Mình muốn luyện tiếng Trung.');
  await act(async () => { fireEvent.press(screen.getByLabelText('Gửi')); });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.action).toEqual({ type: 'message', text: 'Mình muốn luyện tiếng Trung.' });
});

test('an unsent message typed before choosing a service is kept, not overwritten or merged', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await fireEvent.changeText(composer(), 'Câu hỏi đang soạn dở');
  await chooseService('Sửa điện');
  expect(composer().props.value).toBe('Câu hỏi đang soạn dở');
  expect(screen.getByText(serviceEntryKeptNotice.vi)).toBeTruthy();
  expect(mockStream).not.toHaveBeenCalled();
});

test('a service chosen during a saved conversation starts a separate chat and the old draft returns with its session', async () => {
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Đã ghi nhận vòi nước')).toBeTruthy();
  await fireEvent.changeText(composer(), 'Nháp trong phiên vòi nước');
  await chooseService('Vệ sinh sofa');
  expect(screen.queryByText('Đã ghi nhận vòi nước')).toBeNull();
  expect(composer().props.value).toBe('Kael ơi, mình muốn tìm dịch vụ vệ sinh sofa. Bạn tư vấn giúp mình nhé.');
  await openSidebar();
  await waitFor(() => expect(screen.getByLabelText(/^Sửa vòi nước, /)).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Sửa vòi nước, /)); });
  await waitFor(() => expect(screen.getByText('Đã ghi nhận vòi nước')).toBeTruthy());
  expect(composer().props.value).toBe('Nháp trong phiên vòi nước');
  expect(mockStream).not.toHaveBeenCalled();
});

test('the old service link hands the category to Kael as a prefill on arrival', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  handOffServiceEntry('other');
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  expect(composer().props.value).toBe('Kael ơi, mình cần hỗ trợ một việc tại nhà nhưng chưa biết chọn dịch vụ nào. Bạn giúp mình nhé.');
  expect(mockStream).not.toHaveBeenCalled();
});

test('starting a normal new chat after choosing a service does not carry the service message', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  await renderEntry();
  await act(async () => { await Promise.resolve(); });
  await chooseService('Sửa nước');
  await openSidebar();
  await act(async () => { fireEvent.press(screen.getByLabelText('New')); });
  expect(composer().props.value).toBe('');
});

test('a service hand-off is ignored in Worker mode so no customer flow starts there', async () => {
  mockLoad.mockResolvedValue(snapshot(null, []));
  mockAccess.phase = 'worker';
  try {
    handOffServiceEntry('plumbing');
    await renderEntry();
    await act(async () => { await Promise.resolve(); });
    expect(composer().props.value).toBe('');
    expect(mockStream).not.toHaveBeenCalled();
  } finally {
    mockAccess.phase = 'client';
  }
});

test('a service pro loads, opens and pins only their service pro conversations', async () => {
  mockAccess.phase = 'worker';
  mockAccess.userId = 'worker-a';
  try {
    jest.mocked(setKaelSessionPinned).mockResolvedValue(undefined);
    await renderEntry();
    await act(async () => { await Promise.resolve(); });
    expect(mockList).not.toHaveBeenCalled();
    await openSidebar();
    await waitFor(() => expect(screen.getByLabelText(/^Sửa vòi nước, /)).toBeTruthy());
    expect(mockList.mock.calls.every(call => call[0] === 'worker-a' && call[1] === 'worker')).toBe(true);
    await act(async () => { fireEvent(screen.getByLabelText(/^Sửa vòi nước, /), 'longPress'); });
    await act(async () => { fireEvent.press(screen.getByLabelText('Ghim')); });
    await waitFor(() => expect(setKaelSessionPinned).toHaveBeenCalledWith('worker-a', sessionA, true, expect.any(AbortSignal)));
    await act(async () => { fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /)); });
    await waitFor(() => expect(mockOpen).toHaveBeenCalledWith('worker-a', 'worker', sessionB, expect.any(AbortSignal)));
  } finally {
    mockAccess.phase = 'client';
    mockAccess.userId = 'customer-a';
  }
});
