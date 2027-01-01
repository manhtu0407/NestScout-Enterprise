import { act, renderHook } from '@testing-library/react-native';

import type { KaelConversationSnapshot, KaelEvent, KaelMode, KaelTurnOutcome, KaelTurnRequest } from '@/features/shared';
import { streamKaelTurn } from '@/features/shared/kael-runtime-repository';

import { useKaelConversation } from './use-kael-conversation';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
  ConfigError: class ConfigError extends Error {},
}));
jest.mock('@/lib/supabase-client', () => ({
  getSupabaseClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null }) },
  }),
}));
jest.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
});

const runId = '11111111-1111-4111-8111-111111111111';
const conversation = '22222222-2222-4222-8222-222222222222';
const taskId = '55555555-5555-4555-8555-555555555555';
const approvalId = '66666666-6666-4666-8666-666666666666';

type Body = Record<string, unknown> & { type: KaelEvent['type'] };
function scriptedStreamer(scripts: { events: Body[]; outcome?: KaelTurnOutcome }[]) {
  const requests: KaelTurnRequest[] = [];
  const streamer = jest.fn(async (_userId: string, request: KaelTurnRequest, onEvent: (event: KaelEvent) => void) => {
    requests.push(request);
    const script = scripts.shift() ?? { events: [] };
    script.events.forEach((body, index) => onEvent({ ...body, v: 1, run_id: runId, seq: index + 1 } as KaelEvent));
    const last = script.events.at(-1);
    return script.outcome ?? (last && (last.type === 'run_completed' || last.type === 'run_failed')
      ? { kind: 'terminal', event: { ...last, v: 1, run_id: runId, seq: script.events.length } } as KaelTurnOutcome
      : { kind: 'interrupted' } as KaelTurnOutcome);
  });
  return { streamer, requests };
}

const started = { type: 'run_started' as const, conversation_id: conversation, request_id: 'r', replayed: false };
const task = (status: string) => ({ type: 'task_updated' as const, task: { id: taskId, title: 'Sửa máy lạnh', kind: 'service_request', status, version: 1, summary: '' } });
const later = new Date(Date.now() + 600_000).toISOString();
const approval = { id: approvalId, task_id: taskId, tool: 'service_request_submit', summary: 'Gửi yêu cầu dịch vụ', details: { 'Địa điểm': 'Quận 3' }, fingerprint: 'a'.repeat(64), kind: 'confirm' as const, expires_at: later };
const empty: KaelConversationSnapshot = { conversationId: null, busy: false, messages: [], tasks: [], approvals: [] };
const emptyLoader = jest.fn(async () => empty);

test('uploads an image and binds the same request id to an image-only turn', async () => {
  const { streamer, requests } = scriptedStreamer([{ events: [started, { type: 'run_completed', text: 'Đã xem.' }] }]);
  const uploader = jest.fn(async (_userId: string, _image: unknown, _requestId: string, _conversationId: string | null, _signal: AbortSignal) => '33333333-3333-4333-8333-333333333333');
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, undefined, undefined, uploader));
  let accepted = false;
  await act(async () => { accepted = await result.current.sendImage('', { uri: 'file:///photo.png', mimeType: 'image/png' }); });
  expect(accepted).toBe(true);
  expect(requests[0]?.action).toEqual({ type: 'message', text: '', media_id: '33333333-3333-4333-8333-333333333333' });
  expect(uploader.mock.calls[0]?.[2]).toBe(requests[0]?.requestId);
});

test('reports an image message as accepted once the server admits it, before the reply finishes', async () => {
  let finish: () => void = () => undefined;
  const streamer = jest.fn(async (_userId: string, _request: KaelTurnRequest, onEvent: (event: KaelEvent) => void) => {
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    await new Promise<void>(resolve => { finish = resolve; });
    const event = { type: 'run_completed', text: 'Đã xem.', v: 1, run_id: runId, seq: 2 } as KaelEvent;
    onEvent(event);
    return { kind: 'terminal', event } as KaelTurnOutcome;
  });
  const uploader = jest.fn(async () => '33333333-3333-4333-8333-333333333333');
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, undefined, undefined, uploader));
  let accepted: boolean | null = null;
  let sending: Promise<boolean> = Promise.resolve(false);
  await act(async () => {
    sending = result.current.sendImage('Đây là ảnh gì?', { uri: 'file:///photo.png', mimeType: 'image/png' });
    void sending.then(value => { accepted = value; });
  });
  expect(result.current.running).toBe(true);
  expect(accepted).toBe(true);
  await act(async () => { finish(); await sending; });
  expect(result.current.running).toBe(false);
});

test('labels a failed image as unconfirmed and retries with its original request identity', async () => {
  const { streamer } = scriptedStreamer([]);
  const uploader = jest.fn(async (_userId: string, _image: unknown, _requestId: string, _conversationId: string | null, _signal: AbortSignal) => {
    throw new Error('unavailable');
  });
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, undefined, undefined, uploader));
  let accepted = true;
  await act(async () => { accepted = await result.current.sendImage('Kiểm tra giúp', { uri: 'file:///photo.png', mimeType: 'image/png' }); });
  expect(accepted).toBe(false);
  expect(streamer).not.toHaveBeenCalled();
  expect(result.current.messages).toEqual([expect.objectContaining({
    text: 'Kiểm tra giúp', localImageUri: 'file:///photo.png', imageDelivery: 'unconfirmed',
  })]);
  expect(result.current.notice).toContain('Kael chưa nhận được ảnh');
  await act(async () => { await result.current.sendImage('Kiểm tra giúp', { uri: 'file:///photo.png', mimeType: 'image/png' }); });
  expect(uploader.mock.calls[1]?.[2]).toBe(uploader.mock.calls[0]?.[2]);
  expect(result.current.messages).toHaveLength(1);
});

test('keeps an unconfirmed image after reloading an existing conversation and reuses its admitted upload', async () => {
  const { streamer, requests } = scriptedStreamer([
    { events: [] },
    { events: [started, { type: 'run_completed', text: 'Ảnh có hình tròn.' }] },
  ]);
  const snapshot = { ...empty, conversationId: conversation };
  const loader = jest.fn(async () => snapshot);
  const uploader = jest.fn(async () => '33333333-3333-4333-8333-333333333333');
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader, undefined, undefined, uploader));
  const image = { uri: 'file:///photo.png', mimeType: 'image/png' };
  await act(async () => { expect(await result.current.sendImage('Đây là gì?', image)).toBe(false); });
  expect(result.current.messages).toEqual([expect.objectContaining({
    localImageUri: image.uri, imageDelivery: 'unconfirmed', text: 'Đây là gì?',
  })]);
  await act(async () => { expect(await result.current.sendImage('Đây là gì?', image)).toBe(true); });
  expect(uploader).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(result.current.messages.filter(message => message.role === 'user')).toHaveLength(1);
});

test('does not send a completed upload after the account changes', async () => {
  const { streamer } = scriptedStreamer([]);
  let complete: (id: string) => void = () => undefined;
  const uploader = jest.fn(() => new Promise<string>(resolve => { complete = resolve; }));
  const { result, rerender } = await renderHook(({ id }: { id: string }) => useKaelConversation(id, 'client', streamer, emptyLoader, undefined, undefined, uploader), { initialProps: { id: 'customer-a' } });
  let sending: Promise<boolean> = Promise.resolve(true);
  await act(async () => { sending = result.current.sendImage('Ảnh', { uri: 'file:///photo.png', mimeType: 'image/png' }); });
  await act(async () => { rerender({ id: 'customer-b' }); });
  await act(async () => { complete('33333333-3333-4333-8333-333333333333'); expect(await sending).toBe(false); });
  expect(streamer).not.toHaveBeenCalled();
  expect(result.current.messages).toEqual([]);
});

test('streams a reply, tracks tasks and approvals, and continues in the same conversation', async () => {
  const { streamer, requests } = scriptedStreamer([
    { events: [started, { type: 'tool_started', call_id: 'c', tool: 'task_create', label: 'Đang ghi nhận việc cần làm' }, task('waiting_for_approval'), { type: 'approval_required', approval }, { type: 'message_delta', text: 'Bạn xác nhận nhé.' }, { type: 'run_completed', text: 'Bạn xác nhận nhé.' }] },
    { events: [started, task('completed'), { type: 'message_delta', text: 'Đã gửi.' }, { type: 'run_completed', text: 'Đã gửi.' }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Gửi yêu cầu sửa máy lạnh'); });
  expect(result.current.messages.map(message => [message.role, message.text])).toEqual([['user', 'Gửi yêu cầu sửa máy lạnh'], ['assistant', 'Bạn xác nhận nhé.']]);
  expect(result.current.tasks[0]?.status).toBe('waiting_for_approval');
  expect(result.current.approvals).toHaveLength(1);
  expect(result.current.running).toBe(false);
  expect(requests[0]?.conversationId).toBeNull();
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  expect(requests[1]).toEqual(expect.objectContaining({ conversationId: conversation, action: { type: 'approve', approval_id: approvalId, fingerprint: 'a'.repeat(64) } }));
  expect(result.current.approvals).toHaveLength(0);
  expect(result.current.tasks[0]?.status).toBe('completed');
});

test('failures and interruptions are shown honestly and mark partial replies incomplete', async () => {
  const { streamer } = scriptedStreamer([
    { events: [started, { type: 'message_delta', text: 'Nguyên nhân là' }, { type: 'run_failed', code: 'incomplete_output', message: 'Phản hồi bị gián đoạn.', retryable: false }] },
    { events: [started, { type: 'message_delta', text: 'Đang' }] },
    { events: [], outcome: { kind: 'refused', code: 'provider_unavailable', message: 'Mô hình AI chưa được cấu hình.', retryable: false } },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Vì sao?'); });
  expect(result.current.notice).toBe('Câu trả lời chưa đầy đủ. Thử lại nhé.');
  expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Nguyên nhân là', incomplete: true }));
  await act(async () => { result.current.send('Tiếp'); });
  expect(result.current.notice).toMatch(/gián đoạn/);
  expect(result.current.messages.at(-1)?.incomplete).toBe(true);
  await act(async () => { result.current.send('Nữa'); });
  expect(result.current.notice).toBe('Kael chưa trả lời được. Thử lại sau nhé.');
  expect(result.current.notice).not.toContain('mô hình');
  expect(result.current.messages.filter(message => message.role === 'assistant')).toHaveLength(2);
});

test('a thrown stream failure is visible and releases the conversation for another send', async () => {
  const streamer = jest.fn(async () => { throw new TypeError('Network request failed'); });
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Xin chào'); });
  expect(result.current.running).toBe(false);
  expect(result.current.notice).toMatch(/Kael chưa nhận được tin nhắn/);
  await act(async () => { result.current.send('Thử lại'); });
  expect(streamer).toHaveBeenCalledTimes(2);
  expect(result.current.running).toBe(false);
});

test('a second message while a turn is streaming is refused instead of starting another stream', async () => {
  let finish!: (outcome: KaelTurnOutcome) => void;
  const streamer = jest.fn(() => new Promise<KaelTurnOutcome>(resolve => { finish = resolve; }));
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { void result.current.send('Tin đầu'); });
  expect(result.current.running).toBe(true);
  await act(async () => { result.current.send('Tin thứ hai'); });
  expect(streamer).toHaveBeenCalledTimes(1);
  expect(result.current.messages.filter(message => message.role === 'user').map(message => message.text)).toEqual(['Tin đầu']);
  await act(async () => { finish({ kind: 'interrupted' }); });
  expect(result.current.running).toBe(false);
});

test('guests cannot send, and switching mode starts a fresh conversation', async () => {
  const { streamer, requests } = scriptedStreamer([
    { events: [started, { type: 'run_completed', text: 'Chào' }] },
    { events: [{ ...started, conversation_id: '77777777-7777-4777-8777-777777777777' }, { type: 'run_completed', text: 'Chào thợ' }] },
  ]);
  const guest = await renderHook(() => useKaelConversation(null, 'client', streamer, emptyLoader));
  await act(async () => { guest.result.current.send('Xin chào'); });
  expect(streamer).not.toHaveBeenCalled();
  expect(guest.result.current.available).toBe(false);
  const { result, rerender } = await renderHook(({ mode }: { mode: 'client' | 'worker' }) => useKaelConversation('worker-a', mode, streamer, emptyLoader), { initialProps: { mode: 'client' } });
  await act(async () => { result.current.send('Xin chào'); });
  expect(result.current.messages).toHaveLength(2);
  await rerender({ mode: 'worker' });
  expect(result.current.messages).toHaveLength(0);
  await act(async () => { result.current.send('Lịch hôm nay'); });
  expect(requests[1]).toEqual(expect.objectContaining({ mode: 'worker', conversationId: null }));
});

const storedSnapshot: KaelConversationSnapshot = {
  conversationId: conversation,
  busy: false,
  messages: [
    { id: '88888888-8888-4888-8888-888888888881', role: 'user', text: 'Gửi yêu cầu sửa máy lạnh', incomplete: false },
    { id: '88888888-8888-4888-8888-888888888882', role: 'assistant', text: 'Bạn xác nhận trong ứng dụng nhé.', incomplete: false },
  ],
  tasks: [{ id: taskId, title: 'Sửa máy lạnh', kind: 'service_request', status: 'waiting_for_approval', version: 3, summary: '' }],
  approvals: [approval],
};

const submitted: KaelConversationSnapshot = { ...storedSnapshot, tasks: [{ ...storedSnapshot.tasks[0]!, status: 'completed', version: 4 }], approvals: [] };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('reopening Kael restores the signed-in account\'s conversation, tasks and still-pending confirmation', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(storedSnapshot).mockResolvedValue(submitted);
  const { streamer, requests } = scriptedStreamer([{ events: [started, task('completed'), { type: 'run_completed', text: 'Đã gửi.' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(loader).toHaveBeenCalledWith('customer-a', 'client', expect.any(AbortSignal));
  expect(result.current.conversationId).toBe(conversation);
  expect(result.current.messages.map(message => message.text)).toEqual(['Gửi yêu cầu sửa máy lạnh', 'Bạn xác nhận trong ứng dụng nhé.']);
  expect(result.current.tasks[0]?.status).toBe('waiting_for_approval');
  expect(result.current.approvals).toEqual([approval]);
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  expect(requests[0]).toEqual(expect.objectContaining({ conversationId: conversation, action: { type: 'approve', approval_id: approvalId, fingerprint: 'a'.repeat(64) } }));
  expect(result.current.approvals).toHaveLength(0);
});

test('reopening an unanswered text offers continuation without sending the original request twice', async () => {
  const loader = async () => ({ ...storedSnapshot, messages: storedSnapshot.messages.slice(0, 1), tasks: [], approvals: [] });
  const { streamer, requests } = scriptedStreamer([{ events: [started, { type: 'run_completed', text: 'Xong.' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.recovery?.kind).toBe('continue');
  expect(requests).toHaveLength(0);
  await act(async () => { await result.current.recover(); });
  expect(requests[0]?.action).toEqual({ type: 'message', text: 'Tiếp tục giúp tôi.' });
});

test('a late recovery from the previous account or mode is never shown under the next one', async () => {
  const pending = deferred<KaelConversationSnapshot>();
  const loader = jest.fn((userId: string, _mode: KaelMode) => (userId === 'customer-a' ? pending.promise : Promise.resolve(empty)));
  const { result, rerender } = await renderHook(({ userId }: { userId: string }) => useKaelConversation(userId, 'client', scriptedStreamer([]).streamer, loader), { initialProps: { userId: 'customer-a' } });
  await rerender({ userId: 'customer-b' });
  await act(async () => { pending.resolve(storedSnapshot); await pending.promise; });
  expect(result.current.messages).toHaveLength(0);
  expect(result.current.approvals).toHaveLength(0);
  expect(result.current.conversationId).toBeNull();
  expect(loader.mock.calls.map(call => call[0])).toEqual(['customer-a', 'customer-b']);
});

test('an interrupted turn is reconciled from stored state instead of being treated as complete', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>()
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ ...storedSnapshot, messages: [...storedSnapshot.messages], busy: false });
  const { streamer } = scriptedStreamer([{ events: [started, { type: 'message_delta', text: 'Bạn xác' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { result.current.send('Gửi yêu cầu sửa máy lạnh'); });
  await act(async () => { await Promise.resolve(); });
  expect(loader).toHaveBeenCalledTimes(2);
  expect(result.current.notice).toBeNull();
  expect(result.current.approvals).toEqual([approval]);
  expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Bạn xác nhận trong ứng dụng nhé.', incomplete: false }));
});

test('a failed recovery is reported, and starting a new conversation does not bring the old one back', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockRejectedValueOnce(new Error('offline'));
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', scriptedStreamer([]).streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.notice).toMatch(/Chưa tải lại được/);
  expect(result.current.messages).toHaveLength(0);
  await act(async () => { result.current.reset(); });
  expect(result.current.notice).toBeNull();
  expect(loader).toHaveBeenCalledTimes(1);
});

test('a confirmation is withdrawn from the screen once it expires', async () => {
  jest.useFakeTimers();
  try {
    const soon = { ...approval, expires_at: new Date(Date.now() + 1_000).toISOString() };
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', scriptedStreamer([]).streamer, jest.fn(async () => ({ ...storedSnapshot, approvals: [soon] }))));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.approvals).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(1_100); });
    expect(result.current.approvals).toHaveLength(0);
  } finally {
    jest.useRealTimers();
  }
});

const reconciliation = { ...approval, kind: 'reconcile' as const, expires_at: null };
const uncertainSnapshot: KaelConversationSnapshot = {
  ...storedSnapshot,
  tasks: [{ ...storedSnapshot.tasks[0]!, status: 'paused', version: 5 }],
  approvals: [reconciliation],
};

test('after a restart an uncertain confirmed submission returns as a check of the original approval, not a new confirmation', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(uncertainSnapshot).mockResolvedValue(submitted);
  const { streamer, requests } = scriptedStreamer([{ events: [started, task('completed'), { type: 'run_completed', text: 'Đã gửi yêu cầu dịch vụ.' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toEqual([reconciliation]);
  await act(async () => { result.current.decide(reconciliation, false); });
  expect(streamer).not.toHaveBeenCalled();
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  expect(requests).toEqual([expect.objectContaining({ conversationId: conversation, action: { type: 'reconcile', approval_id: approvalId, fingerprint: 'a'.repeat(64) } })]);
  expect(result.current.messages.some(message => message.role === 'user' && message.text === 'Kiểm tra lại: Gửi yêu cầu dịch vụ')).toBe(true);
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toHaveLength(0);
  expect(result.current.tasks[0]?.status).toBe('completed');
});

test('an uncertain result during the session replaces the confirmation with a check card that does not expire', async () => {
  jest.useFakeTimers();
  try {
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(storedSnapshot).mockResolvedValue(uncertainSnapshot);
    const { streamer } = scriptedStreamer([{ events: [started, task('paused'), { type: 'approval_required', approval: reconciliation }, { type: 'run_completed', text: 'Chưa xác định được.' }] }]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.approvals).toEqual([reconciliation]);
    await act(async () => { jest.advanceTimersByTime(3_600_000); });
    expect(result.current.approvals).toEqual([reconciliation]);
  } finally {
    jest.useRealTimers();
  }
});

test('a decision the server refuses without consuming the confirmation brings the card back', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValue(storedSnapshot);
  const { streamer } = scriptedStreamer([
    { events: [], outcome: { kind: 'refused', code: 'busy', message: 'Kael vẫn đang xử lý.', retryable: true } },
    { events: [started, { type: 'message_delta', text: 'Không khớp.' }, { type: 'run_failed', code: 'approval_invalid', message: 'Xác nhận không hợp lệ.', retryable: false }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.notice).toBe('Kael đang trả lời. Đợi một chút nhé.');
  expect(result.current.approvals).toEqual([approval]);
  await act(async () => { result.current.decide(result.current.approvals[0]!, false); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toEqual([approval]);
  expect(loader).toHaveBeenCalledTimes(3);
});

test('when the server cannot be reached after a refused decision, the same card is restored locally', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(storedSnapshot).mockRejectedValue(new Error('offline'));
  const { streamer } = scriptedStreamer([{ events: [], outcome: { kind: 'refused', code: 'internal', message: 'Không kết nối được với Kael.', retryable: true } }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toEqual([approval]);
});

const freshConversation = '99999999-9999-4999-8999-999999999999';

test('a check survives cancelling its Kael task and starting a new conversation, and runs from the fresh screen', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>()
    .mockResolvedValueOnce(uncertainSnapshot)
    .mockResolvedValue({ ...empty, conversationId: freshConversation });
  const { streamer, requests } = scriptedStreamer([
    { events: [started, task('cancelled'), { type: 'run_completed', text: 'Đã dừng theo dõi việc này.' }] },
    { events: [{ ...started, conversation_id: freshConversation }, { type: 'run_completed', text: 'Yêu cầu đã được hệ thống ghi nhận.' }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  await act(async () => { result.current.send('Thôi, hủy việc này'); });
  expect(result.current.tasks[0]?.status).toBe('cancelled');
  expect(result.current.approvals).toEqual([reconciliation]);
  await act(async () => { result.current.reset(); });
  expect(result.current.messages).toHaveLength(0);
  expect(result.current.tasks).toHaveLength(0);
  expect(result.current.conversationId).toBeNull();
  expect(result.current.approvals).toEqual([reconciliation]);
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  expect(requests[1]).toEqual(expect.objectContaining({ conversationId: null, action: { type: 'reconcile', approval_id: approvalId, fingerprint: 'a'.repeat(64) } }));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.conversationId).toBe(freshConversation);
  expect(result.current.approvals).toHaveLength(0);
});

test('a new conversation keeps only checks; pending confirmations stay with their own conversation', async () => {
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>()
    .mockResolvedValue({ ...storedSnapshot, approvals: [reconciliation, { ...approval, id: '77777777-7777-4777-8777-777777777771', task_id: '77777777-7777-4777-8777-777777777772' }] });
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', scriptedStreamer([]).streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toHaveLength(2);
  await act(async () => { result.current.reset(); });
  expect(result.current.approvals).toEqual([reconciliation]);
});

test('after a restart a check from an earlier conversation is offered in the newest one without its task', async () => {
  const newest = { ...empty, conversationId: freshConversation, messages: [{ id: '88888888-8888-4888-8888-888888888883', role: 'user' as const, text: 'Chào Kael', incomplete: false }], approvals: [reconciliation] };
  const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(newest).mockResolvedValue({ ...newest, approvals: [] });
  const { streamer, requests } = scriptedStreamer([{ events: [{ ...started, conversation_id: freshConversation }, { type: 'run_completed', text: 'Đã gửi yêu cầu dịch vụ.' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.conversationId).toBe(freshConversation);
  expect(result.current.tasks).toHaveLength(0);
  expect(result.current.approvals).toEqual([reconciliation]);
  await act(async () => { result.current.decide(reconciliation, true); });
  expect(requests[0]).toEqual(expect.objectContaining({ conversationId: freshConversation, action: { type: 'reconcile', approval_id: approvalId, fingerprint: 'a'.repeat(64) } }));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toHaveLength(0);
});

test('switching account never carries a kept check over to the next account', async () => {
  const loader = jest.fn((userId: string) => Promise.resolve(userId === 'customer-a' ? uncertainSnapshot : empty));
  const { result, rerender } = await renderHook(({ userId }: { userId: string }) => useKaelConversation(userId, 'client', scriptedStreamer([]).streamer, loader), { initialProps: { userId: 'customer-a' } });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toEqual([reconciliation]);
  await act(async () => { result.current.reset(); });
  expect(result.current.approvals).toEqual([reconciliation]);
  await rerender({ userId: 'customer-b' });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toHaveLength(0);
  expect(result.current.conversationId).toBeNull();
  await act(async () => { result.current.reset(); });
  expect(result.current.approvals).toHaveLength(0);
  expect(loader.mock.calls.map(call => call[0])).toEqual(['customer-a', 'customer-b']);
});

test('a refused approval is explained without marking its message as an incomplete reply', async () => {
  const { streamer } = scriptedStreamer([
    { events: [started, { type: 'message_delta', text: 'Xác nhận đã hết hạn.' }, { type: 'run_failed', code: 'approval_invalid', message: 'Xác nhận này không còn hợp lệ.', retryable: false }] },
  ]);
  const loader = jest.fn(async () => storedSnapshot);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
  expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Xác nhận đã hết hạn.' }));
  expect(result.current.messages.at(-1)?.incomplete).not.toBe(true);
  expect(result.current.notice).toBe('Xác nhận hết hiệu lực. Chưa có gì thay đổi.');
});

test('a failed save after a confirmed effect keeps the result uncertain and the partial receipt visible', async () => {
  const { streamer } = scriptedStreamer([
    { events: [started, { type: 'tool_completed', call_id: `approval:${approvalId}`, tool: 'service_request_submit', outcome: 'succeeded', label: 'Đã gửi yêu cầu dịch vụ' }, { type: 'message_delta', text: 'Yêu cầu đã được ghi nhận.' }, { type: 'run_failed', code: 'internal', message: 'Kael gặp trục trặc nên chưa xác nhận được kết quả.', retryable: true }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.decide(approval, true); });
  expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Yêu cầu đã được ghi nhận.', incomplete: true }));
  expect(result.current.notice).toBe('Chưa rõ kết quả. Kiểm tra trước khi thử lại.');
});

test('while an approval executes only the transient task marker is set, and task state is never rewritten by the client', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const streamer = jest.fn(async (_userId: string, _request: KaelTurnRequest, onEvent: (event: KaelEvent) => void) => {
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    onEvent({ type: 'tool_started', call_id: `approval:${approvalId}`, tool: 'service_request_submit', label: 'Đang gửi yêu cầu dịch vụ', v: 1, run_id: runId, seq: 2 } as KaelEvent);
    await gate;
    const done = { type: 'run_completed', text: 'Đã gửi.', v: 1, run_id: runId, seq: 3 } as KaelEvent;
    onEvent(done);
    return { kind: 'terminal', event: done } as KaelTurnOutcome;
  });
  const stableLoader = jest.fn(async () => storedSnapshot);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, stableLoader));
  await act(async () => { await Promise.resolve(); });
  const before = result.current.tasks[0]!;
  await act(async () => { result.current.decide(result.current.approvals[0]!, true); await Promise.resolve(); });
  expect(result.current.processingTaskId).toBe(taskId);
  expect(result.current.activity).toBe('Đang gửi yêu cầu dịch vụ');
  expect(result.current.tasks[0]).toEqual(before);
  await act(async () => { release(); await gate; await Promise.resolve(); await Promise.resolve(); });
  expect(result.current.processingTaskId).toBeNull();
  expect(result.current.tasks[0]).toEqual(before);
});

describe('recovery evidence is tied to the interrupted run, not to an earlier completed reply', () => {
  const stored = (id: number, role: 'user' | 'assistant', text: string, incomplete = false) => ({ id: `88888888-8888-4888-8888-8888888888${String(id).padStart(2, '0')}`, role, text, incomplete });
  const earlier = [stored(1, 'user', 'Câu hỏi đầu tiên'), stored(2, 'assistant', 'Trả lời câu đầu tiên.')];
  const firstSnapshot: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: earlier };
  const interruptedRun = [{ events: [started, { type: 'message_delta' as const, text: 'Đang trả' }] }];
  async function secondRun(text: string, restore: () => Promise<KaelConversationSnapshot>, scripts = interruptedRun) {
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(firstSnapshot).mockImplementation(restore);
    const { streamer } = scriptedStreamer([...scripts]);
    const hook = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { hook.result.current.send(text); });
    await act(async () => { await Promise.resolve(); });
    return { ...hook, loader, streamer };
  }

  const withSecond = (reply: ReturnType<typeof stored> | null, text = 'Câu hỏi thứ hai'): KaelConversationSnapshot => ({
    ...firstSnapshot,
    messages: [...earlier, stored(3, 'user', text), ...(reply ? [reply] : [])],
  });

  test('the earlier completed reply does not clear the warning when the interrupted run was never stored', async () => {
    const { result, streamer } = await secondRun('Câu hỏi thứ hai', async () => firstSnapshot);
    expect(result.current.messages.at(-1)?.role).toBe('assistant');
    expect(result.current.notice).toMatch(/Chưa rõ Kael đã trả lời xong/);
    expect(streamer).toHaveBeenCalledTimes(1);
  });

  test('a stored question without its reply keeps the interruption warning', async () => {
    const { result } = await secondRun('Câu hỏi thứ hai', async () => withSecond(null));
    expect(result.current.notice).toMatch(/chưa đầy đủ/);
  });

  test('a genuinely completed interrupted run is restored and the warning is cleared', async () => {
    const { result } = await secondRun('Câu hỏi thứ hai', async () => withSecond(stored(4, 'assistant', 'Trả lời câu thứ hai.')));
    expect(result.current.notice).toBeNull();
    expect(result.current.messages.map(message => message.text)).toEqual(['Câu hỏi đầu tiên', 'Trả lời câu đầu tiên.', 'Câu hỏi thứ hai', 'Trả lời câu thứ hai.']);
  });

  test('partial content of the interrupted run keeps the warning and the incomplete mark', async () => {
    const { result } = await secondRun('Câu hỏi thứ hai', async () => withSecond(stored(4, 'assistant', 'Trả lời dở', true)));
    expect(result.current.notice).toMatch(/chưa đầy đủ/);
    expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Trả lời dở', incomplete: true }));
  });

  test('failed restoration keeps the uncertainty even though an earlier reply was complete', async () => {
    const { result } = await secondRun('Câu hỏi thứ hai', async () => { throw new Error('offline'); });
    expect(result.current.notice).toMatch(/chưa tải lại được/);
    expect(result.current.messages.map(message => message.text)).toContain('Câu hỏi đầu tiên');
  });

  test('a busy backend keeps the still-running notice and later clears only with the run reply', async () => {
    let snapshot = { ...withSecond(null), busy: true };
    const { result } = await secondRun('Câu hỏi thứ hai', async () => snapshot);
    expect(result.current.notice).toMatch(/vẫn đang xử lý/);
    snapshot = { ...withSecond(stored(4, 'assistant', 'Trả lời câu thứ hai.')), busy: false };
    await act(async () => { result.current.refresh(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.notice).toBeNull();
  });

  test('a busy backend that later shows only the earlier reply never clears the warning', async () => {
    let snapshot = { ...firstSnapshot, busy: true };
    const { result } = await secondRun('Câu hỏi thứ hai', async () => snapshot);
    snapshot = { ...firstSnapshot, busy: false };
    await act(async () => { result.current.refresh(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.notice).toMatch(/Chưa rõ Kael đã trả lời xong/);
  });

  test('identical user messages in successive runs are told apart by position', async () => {
    const same = 'Câu hỏi đầu tiên';
    const missing = await secondRun(same, async () => firstSnapshot);
    expect(missing.result.current.notice).toMatch(/Chưa rõ Kael đã trả lời xong/);
    const stored2 = await secondRun(same, async () => withSecond(stored(4, 'assistant', 'Trả lời lần hai.'), same));
    expect(stored2.result.current.notice).toBeNull();
    const partial = await secondRun(same, async () => withSecond(stored(4, 'assistant', 'Dở', true), same));
    expect(partial.result.current.notice).toMatch(/chưa đầy đủ/);
  });

  test('an interrupted approval keeps its reconcile card with the original identity and never retries on its own', async () => {
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(storedSnapshot).mockResolvedValue({
      ...storedSnapshot,
      messages: [...storedSnapshot.messages, stored(3, 'user', 'Đồng ý thực hiện thao tác Kael đề xuất.'), stored(4, 'assistant', 'Chưa rõ kết quả.')],
      tasks: [{ ...storedSnapshot.tasks[0]!, status: 'paused', version: 5 }],
      approvals: [reconciliation],
    });
    const { streamer, requests } = scriptedStreamer([{ events: [started, { type: 'tool_started', call_id: `approval:${approvalId}`, tool: 'service_request_submit', label: 'Đang gửi yêu cầu dịch vụ' }] }]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.decide(result.current.approvals[0]!, true); });
    await act(async () => { await Promise.resolve(); });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.action).toEqual({ type: 'approve', approval_id: approvalId, fingerprint: 'a'.repeat(64) });
    expect(result.current.approvals).toEqual([reconciliation]);
    expect(result.current.approvals[0]!.id).toBe(approvalId);
    expect(result.current.tasks[0]!.status).toBe('paused');
    expect(streamer).toHaveBeenCalledTimes(1);
  });
});

describe('interruption recovery across the persisted 60-message window', () => {
  const text = 'Câu hỏi lặp lại';
  const stored = (index: number, role: 'user' | 'assistant', content: string, incomplete = false) => ({ id: `88888888-8888-4888-8888-${String(index).padStart(12, '0')}`, role, text: content, incomplete });
  const history = Array.from({ length: 60 }, (_, index) => stored(index + 1, index % 2 === 0 ? 'user' : 'assistant', index % 2 === 0 ? text : 'Trả lời trước.'));
  const initial: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: history };

  test.each(['complete', 'partial', 'missing'] as const)('a %s interrupted reply is classified after the history window shifts', async status => {
    const reply = status === 'missing' ? [] : [stored(62, 'assistant', 'Trả lời mới.', status === 'partial')];
    const snapshot = { ...initial, messages: [...history, stored(61, 'user', text), ...reply].slice(-60) };
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(initial).mockResolvedValue(snapshot);
    const { streamer } = scriptedStreamer([{ events: [started, { type: 'message_delta', text: 'Trả lời' }] }]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.send(text); await Promise.resolve(); });
    if (status === 'complete') expect(result.current.notice).toBeNull();
    else expect(result.current.notice).toMatch(/Kết nối bị gián đoạn/);
    expect(result.current.messages.at(-1)?.id).toBe(`stored-${snapshot.messages.at(-1)!.id}`);
    expect(streamer).toHaveBeenCalledTimes(1);
  });

  test('locally completed turns after the restored anchor retain their relative position', async () => {
    const snapshot = { ...initial, messages: [...history, stored(61, 'user', text), stored(62, 'assistant', 'Trả lời thứ 31.'), stored(63, 'user', text), stored(64, 'assistant', 'Trả lời thứ 32.')].slice(-60) };
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(initial).mockResolvedValue(snapshot);
    const { streamer } = scriptedStreamer([{ events: [started, { type: 'run_completed', text: 'Trả lời thứ 31.' }] }, { events: [started, { type: 'message_delta', text: 'Trả lời' }] }]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.send(text); });
    await act(async () => { result.current.send(text); await Promise.resolve(); });
    expect(result.current.notice).toBeNull();
    expect(result.current.messages.at(-1)?.text).toBe('Trả lời thứ 32.');
    expect(streamer).toHaveBeenCalledTimes(2);
  });

  test('an evicted anchor cannot match an unrelated completed reply with identical text', async () => {
    const snapshot = { ...initial, messages: [stored(100, 'user', text), stored(101, 'assistant', 'Trả lời khác.')] };
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockResolvedValueOnce(initial).mockResolvedValue(snapshot);
    const { streamer } = scriptedStreamer([{ events: [started] }]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.send(text); await Promise.resolve(); });
    expect(result.current.notice).toMatch(/Chưa rõ Kael đã trả lời xong/);
  });
});

describe('first turn interrupted before run_started', () => {
  const stored = (id: number, role: 'user' | 'assistant', text: string, incomplete = false) => ({ id: `99999999-9999-4999-8999-9999999999${String(id).padStart(2, '0')}`, role, text, incomplete });
  const text = 'Vòi nước bị rò, nhờ Kael tạo yêu cầu';
  const persisted = (reply: ReturnType<typeof stored> | null): KaelConversationSnapshot => ({ ...empty, conversationId: conversation, messages: [stored(1, 'user', text), ...(reply ? [reply] : [])] });
  const never = { events: [] as Body[], outcome: { kind: 'interrupted' } as KaelTurnOutcome };
  async function firstTurn(restore: () => Promise<KaelConversationSnapshot>, mount: () => Promise<KaelConversationSnapshot> = async () => empty) {
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockImplementationOnce(mount).mockImplementation(restore);
    const scripts = [never, { events: [started, { type: 'run_completed' as const, text: 'Xong.' }] }];
    const { streamer, requests } = scriptedStreamer(scripts);
    const hook = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { hook.result.current.send(text); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    return { ...hook, loader, streamer, requests };
  }

  const interruptedText = /Kết nối bị gián đoạn/;
  const unconfirmedText = /Chưa rõ Kael đã trả lời xong/;
  const undeliveredText = /Kael chưa nhận được tin nhắn/;
  const unverifiedText = /Mất kết nối, chưa tải lại được cuộc trò chuyện/;

  test('a backend-persisted first turn is rehydrated when the connection fails before response headers', async () => {
    let snapshot: KaelConversationSnapshot = empty;
    const fetcher = jest.fn(async () => {
      snapshot = persisted(stored(2, 'assistant', 'Tôi đã nhận được yêu cầu.'));
      throw new TypeError('Network request failed');
    });
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>().mockImplementation(async () => snapshot);
    const streamer = (userId: string, request: KaelTurnRequest, onEvent: (event: KaelEvent) => void, signal: AbortSignal) =>
      streamKaelTurn(userId, request, onEvent, signal, fetcher, []);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      result.current.send(text);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(result.current.conversationId).toBe(conversation);
    expect(result.current.messages.map(message => [message.role, message.text])).toEqual([
      ['user', text],
      ['assistant', 'Tôi đã nhận được yêu cầu.'],
    ]);
    expect(result.current.notice).toBeNull();
    expect(result.current.running).toBe(false);
  });

  test('an ambiguous streamer exception rehydrates before it can be classified as refused', async () => {
    const loader = jest.fn<Promise<KaelConversationSnapshot>, [string, KaelMode, AbortSignal]>()
      .mockResolvedValueOnce(empty)
      .mockResolvedValue(persisted(stored(2, 'assistant', 'Yêu cầu đã được xử lý.')));
    const streamer = jest.fn(async () => { throw new TypeError('Network request failed'); });
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      result.current.send(text);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(streamer).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(result.current.messages.map(message => [message.role, message.text])).toEqual([
      ['user', text],
      ['assistant', 'Yêu cầu đã được xử lý.'],
    ]);
    expect(result.current.notice).toBeNull();
  });

  test('restores a first message that the backend stored and answered, without a retry', async () => {
    const { result, streamer, loader } = await firstTurn(async () => persisted(stored(2, 'assistant', 'Đã ghi nhận yêu cầu.')));
    expect(result.current.notice).toBeNull();
    expect(result.current.conversationId).toBe(conversation);
    expect(result.current.messages.map(message => [message.role, message.text])).toEqual([['user', text], ['assistant', 'Đã ghi nhận yêu cầu.']]);
    expect(streamer).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('keeps the interruption warning when the first message was stored without its reply', async () => {
    const { result, streamer } = await firstTurn(async () => persisted(null));
    expect(result.current.notice).toMatch(interruptedText);
    expect(result.current.conversationId).toBe(conversation);
    expect(result.current.messages.map(message => message.text)).toEqual([text]);
    expect(streamer).toHaveBeenCalledTimes(1);
  });

  test('keeps a partial stored reply marked incomplete with the warning', async () => {
    const { result } = await firstTurn(async () => persisted(stored(2, 'assistant', 'Đang tr', true)));
    expect(result.current.notice).toMatch(interruptedText);
    expect(result.current.messages.at(-1)).toEqual(expect.objectContaining({ text: 'Đang tr', incomplete: true }));
  });

  test('a busy backend shows the still-running notice and never retries', async () => {
    const { result, streamer } = await firstTurn(async () => ({ ...persisted(null), busy: true }));
    expect(result.current.notice).toMatch(/vẫn đang xử lý/);
    expect(streamer).toHaveBeenCalledTimes(1);
  });

  test('an unavailable snapshot leaves an explicit unverified state and keeps the local message', async () => {
    const { result, streamer } = await firstTurn(async () => { throw new Error('offline'); });
    expect(result.current.notice).toMatch(unverifiedText);
    expect(result.current.messages.map(message => [message.role, message.text])).toEqual([['user', text]]);
    expect(result.current.conversationId).toBeNull();
    expect(streamer).toHaveBeenCalledTimes(1);
  });

  test('a stored conversation holding different text does not confirm the interrupted message', async () => {
    const other: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: [stored(1, 'user', 'Một câu hỏi khác'), stored(2, 'assistant', 'Trả lời khác.')] };
    const { result } = await firstTurn(async () => other);
    expect(result.current.notice).toMatch(undeliveredText);
    expect(result.current.messages.map(message => message.text)).toEqual([text]);
  });

  test('an earlier stored conversation with the same text is not mistaken for the interrupted run when the mount load failed', async () => {
    const old: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: [stored(1, 'user', text), stored(2, 'assistant', 'Trả lời cũ.')] };
    const { result } = await firstTurn(async () => old, async () => { throw new Error('offline'); });
    expect(result.current.notice).toMatch(unconfirmedText);
    expect(result.current.messages.map(message => message.text)).toEqual([text]);
  });

  test('no matching persisted message is reported as undelivered with the local message, and a later verification adopts the stored conversation instead of creating a second one', async () => {
    let snapshot: KaelConversationSnapshot = empty;
    const { result, requests, streamer } = await firstTurn(async () => snapshot);
    expect(result.current.notice).toMatch(undeliveredText);
    expect(result.current.messages.map(message => message.text)).toEqual([text]);
    expect(result.current.conversationId).toBeNull();
    snapshot = persisted(stored(2, 'assistant', 'Đã ghi nhận yêu cầu.'));
    await act(async () => { result.current.refresh(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.notice).toBeNull();
    expect(result.current.conversationId).toBe(conversation);
    expect(result.current.messages.map(message => message.text)).toEqual([text, 'Đã ghi nhận yêu cầu.']);
    expect(streamer).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    await act(async () => { result.current.send('Tiếp tục'); });
    expect(requests[1]?.conversationId).toBe(conversation);
  });
});

test('tool steps follow the running turn with their real outcome and restart with the next turn', async () => {
  const { streamer } = scriptedStreamer([
    { events: [started, { type: 'tool_started', call_id: 'c1', tool: 'web_search', label: 'Đang tra cứu thông tin' }, { type: 'tool_completed', call_id: 'c1', tool: 'web_search', outcome: 'unavailable', label: 'Đang tra cứu thông tin' }, { type: 'run_completed', text: 'Xong.' }] },
    { events: [started, { type: 'run_completed', text: 'Chào bạn.' }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Tra giúp tôi'); });
  expect(result.current.steps).toEqual([{ id: 'c1', tool: 'web_search', label: 'Đang tra cứu thông tin', outcome: 'unavailable' }]);
  await act(async () => { result.current.send('Cảm ơn'); });
  expect(result.current.steps).toEqual([]);
});

test('a Kael question is shown until the user answers, and the answer is sent as an ordinary message', async () => {
  const question = { id: '77777777-7777-4777-8777-777777777777', prompt: 'Thợ nên đến khi nào?', options: ['Sáng mai', 'Chiều mai'], date: true };
  const { streamer, requests } = scriptedStreamer([
    { events: [started, { type: 'question', question }, { type: 'run_completed', text: 'Bạn chọn giúp Kael nhé.' }] },
    { events: [started, { type: 'run_completed', text: 'Đã ghi nhận.' }] },
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Máy lạnh không mát'); });
  expect(result.current.question).toEqual(question);
  await act(async () => { result.current.send('Chiều mai'); });
  expect(requests[1]?.action).toEqual({ type: 'message', text: 'Chiều mai' });
  expect(result.current.question).toBeNull();
});

describe('the photo request box', () => {
  const box = { id: '77777777-7777-4777-8777-777777777777', taskId, prompt: 'Cho mình xem ảnh nhé', hint: '', max: 3 };
  const asked = { events: [started, task('waiting_for_input'), { type: 'photo_request' as const, photoRequest: box }, { type: 'run_completed' as const, text: 'Bạn gửi ảnh nhé.' }] };
  const photos = [{ mediaId: '33333333-3333-4333-8333-333333333331', uri: 'file:///1.jpg' }, { mediaId: '33333333-3333-4333-8333-333333333332', uri: 'file:///2.jpg' }];
  const open = async (scripts: Parameters<typeof scriptedStreamer>[0], loader: () => Promise<KaelConversationSnapshot> = emptyLoader) => {
    const { streamer, requests } = scriptedStreamer([asked, ...scripts]);
    const uploader = jest.fn(async (..._args: unknown[]) => photos[0]!.mediaId);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader, undefined, undefined, uploader));
    await act(async () => { result.current.send('Vòi bếp rỉ nước'); });
    expect(result.current.photoRequest).toEqual(box);
    return { result, requests, uploader };
  };

  test('stays open through an ordinary message and closes once the photos are admitted', async () => {
    const { result, requests, uploader } = await open([{ events: [started, { type: 'run_completed', text: 'Mình hiểu.' }] }, { events: [started, { type: 'run_completed', text: 'Mình thấy 1 vòi bếp.' }] }]);
    await act(async () => { result.current.send('Rỉ từ hôm qua'); });
    expect(result.current.photoRequest).toEqual(box);
    await act(async () => { await result.current.uploadPhoto({ uri: 'file:///1.jpg', mimeType: 'image/jpeg' }, new AbortController().signal); });
    expect(uploader).toHaveBeenCalledWith('customer-a', expect.objectContaining({ uri: 'file:///1.jpg' }), expect.any(String), conversation, expect.anything(), true);
    await act(async () => { await result.current.answerPhotos(box, photos); });
    expect(requests[2]?.action).toEqual({ type: 'photos', task_id: taskId, media_ids: photos.map(photo => photo.mediaId) });
    expect(result.current.photoRequest).toBeNull();
    expect(result.current.messages.at(-2)).toMatchObject({ role: 'user', text: 'Mình gửi 2 ảnh hiện trường.', mediaIds: photos.map(photo => photo.mediaId), localImageUris: photos.map(photo => photo.uri) });
  });

  test('a refused photo turn keeps the box and leaves no photo message behind', async () => {
    const { result } = await open([{ events: [], outcome: { kind: 'refused', code: 'provider_unavailable', message: 'Kael đang bận.', retryable: true } }]);
    await act(async () => { await result.current.answerPhotos(box, photos); });
    expect(result.current.photoRequest).toEqual(box);
    expect(result.current.messages.some(message => message.mediaIds !== undefined)).toBe(false);
    expect(result.current.notice).not.toBeNull();
  });

  test('skipping is its own action and a new request can follow the photos', async () => {
    const again = { ...box, id: '88888888-8888-4888-8888-888888888888' };
    const { result, requests } = await open([{ events: [started, { type: 'photo_request', photoRequest: again }, { type: 'run_completed', text: 'Ảnh hơi mờ.' }] }, { events: [started, { type: 'run_completed', text: 'Không sao.' }] }]);
    await act(async () => { await result.current.answerPhotos(box, photos); });
    expect(result.current.photoRequest).toEqual(again);
    await act(async () => { await result.current.answerPhotos(again, null); });
    expect(requests[2]?.action).toEqual({ type: 'photos_skip', task_id: taskId });
    expect(result.current.photoRequest).toBeNull();
  });

  test('closes when the customer turns the photos down in words', async () => {
    const { result } = await open([{ events: [started, task('running'), { type: 'photo_request', photoRequest: null }, { type: 'run_completed', text: 'Không sao, mình đi tiếp.' }] }]);
    await act(async () => { result.current.send('Mình không có ảnh'); });
    expect(result.current.photoRequest).toBeNull();
  });

  test('a photo turn that fails after it started recovers the server state', async () => {
    const recovered: KaelConversationSnapshot = { ...empty, conversationId: conversation, photoRequest: box, messages: [{ id: '44444444-4444-4444-8444-444444444444', role: 'user', text: 'Vòi bếp rỉ nước', incomplete: false }] };
    const loader = jest.fn(async () => empty);
    const { result } = await open([{ events: [started, { type: 'run_failed', code: 'internal', message: '', retryable: true }] }], loader);
    loader.mockImplementation(async () => recovered);
    await act(async () => { await result.current.answerPhotos(box, photos); });
    expect(result.current.photoRequest).toEqual(box);
  });
});

test('feedback targets a streamed reply by its run and a restored reply by its stored id', async () => {
  const feedback = jest.fn(async () => undefined);
  const storedId = '88888888-8888-4888-8888-888888888888';
  const loader = jest.fn(async () => ({ ...empty, conversationId: conversation, messages: [{ id: storedId, role: 'assistant' as const, text: 'Trước đó', incomplete: false }] }));
  const { streamer } = scriptedStreamer([{ events: [started, { type: 'message_delta', text: 'Mới' }, { type: 'run_completed', text: 'Mới' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader, feedback));
  await act(async () => { await Promise.resolve(); });
  const restored = result.current.messages.find(message => message.text === 'Trước đó');
  expect(restored?.storedId).toBe(storedId);
  await act(async () => { expect(await result.current.rate(restored!, 'up', null)).toBe(true); });
  expect(feedback).toHaveBeenLastCalledWith('customer-a', { messageId: storedId }, 'up', null, expect.anything());
  await act(async () => { result.current.send('Hỏi tiếp'); });
  const fresh = result.current.messages.at(-1)!;
  await act(async () => { await result.current.rate(fresh, 'down', 'too_long'); });
  expect(feedback).toHaveBeenLastCalledWith('customer-a', { runId }, 'down', 'too_long', expect.anything());
  const user = result.current.messages.find(message => message.role === 'user')!;
  await act(async () => { expect(await result.current.rate(user, 'up', null)).toBe(false); });
  feedback.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { expect(await result.current.rate(fresh, 'up', null)).toBe(false); });
});

const conversationB = '77777777-7777-4777-8777-777777777777';
const stored = (id: string, role: 'user' | 'assistant', text: string) => ({ id, role, text, incomplete: false });
const sessionA: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: [stored('a1111111-1111-4111-8111-111111111111', 'user', 'Sửa vòi nước'), stored('a2222222-2222-4222-8222-222222222222', 'assistant', 'Đã ghi nhận vòi nước')] };
const sessionB: KaelConversationSnapshot = { ...empty, conversationId: conversationB, messages: [stored('b1111111-1111-4111-8111-111111111111', 'user', 'Vệ sinh sofa'), stored('b2222222-2222-4222-8222-222222222222', 'assistant', 'Đã ghi nhận sofa')] };

test('opens a chosen session by id and continues the same conversation', async () => {
  const opener = jest.fn(async () => sessionB);
  const { streamer, requests } = scriptedStreamer([{ events: [{ ...started, conversation_id: conversationB }, { type: 'message_delta', text: 'Ok' }, { type: 'run_completed', text: 'Ok' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { await result.current.open(conversationB); });
  expect(opener).toHaveBeenCalledWith('customer-a', 'client', conversationB, expect.any(AbortSignal));
  expect(result.current.opening).toBeNull();
  expect(result.current.conversationId).toBe(conversationB);
  expect(result.current.messages.map(message => message.text)).toEqual(['Vệ sinh sofa', 'Đã ghi nhận sofa']);
  await act(async () => { result.current.send('Thêm ghế'); });
  expect(requests[0]?.conversationId).toBe(conversationB);
});

test('a new session starts empty and creates its conversation only on the first message', async () => {
  const opener = jest.fn(async () => sessionA);
  const { streamer, requests } = scriptedStreamer([{ events: [{ ...started, conversation_id: conversationB }, { type: 'run_completed', text: 'Chào' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { await result.current.open(conversation); });
  await act(async () => { result.current.reset(); });
  expect(result.current.conversationId).toBeNull();
  expect(result.current.messages).toEqual([]);
  expect(streamer).not.toHaveBeenCalled();
  await act(async () => { result.current.send('Việc mới'); });
  expect(requests[0]?.conversationId).toBeNull();
});

test('rapid switching keeps only the last chosen session and ignores the late reply', async () => {
  let releaseA: (value: KaelConversationSnapshot) => void = () => undefined;
  const slowA = new Promise<KaelConversationSnapshot>(resolve => { releaseA = resolve; });
  const opener = jest.fn(async (_user: string, _mode: KaelMode, id: string) => (id === conversation ? slowA : sessionB));
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', scriptedStreamer([]).streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { void result.current.open(conversation); });
  expect(result.current.opening).toEqual({ id: conversation, failed: false });
  await act(async () => { await result.current.open(conversationB); });
  await act(async () => { releaseA(sessionA); await slowA; });
  expect(result.current.conversationId).toBe(conversationB);
  expect(result.current.messages.map(message => message.text)).toEqual(['Vệ sinh sofa', 'Đã ghi nhận sofa']);
});

test('the previous session content is gone while the next one loads and sending is blocked', async () => {
  let release: (value: KaelConversationSnapshot) => void = () => undefined;
  const pending = new Promise<KaelConversationSnapshot>(resolve => { release = resolve; });
  const opener = jest.fn(async (_user: string, _mode: KaelMode, id: string) => (id === conversation ? sessionA : pending));
  const { streamer } = scriptedStreamer([]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { await result.current.open(conversation); });
  await act(async () => { void result.current.open(conversationB); });
  expect(result.current.messages).toEqual([]);
  await act(async () => { result.current.send('Không được gửi vào phiên khác'); });
  expect(streamer).not.toHaveBeenCalled();
  await act(async () => { release(sessionB); await pending; });
  expect(result.current.messages.map(message => message.text)).toEqual(['Vệ sinh sofa', 'Đã ghi nhận sofa']);
});

test('a failed open is reported, blocks sending, and retries the same session', async () => {
  const opener = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(sessionA);
  const { streamer } = scriptedStreamer([]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { await result.current.open(conversation); });
  expect(result.current.opening).toEqual({ id: conversation, failed: true });
  await act(async () => { result.current.send('Không tạo phiên mới ngầm'); });
  expect(streamer).not.toHaveBeenCalled();
  await act(async () => { result.current.retryOpen(); await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.opening).toBeNull();
  expect(result.current.conversationId).toBe(conversation);
});

test('opening another session keeps an unreconciled account check visible', async () => {
  const check = { ...approval, kind: 'reconcile' as const, expires_at: null };
  const opener = jest.fn(async () => ({ ...sessionB, approvals: [check] }));
  const loader = jest.fn(async () => ({ ...sessionA, approvals: [check] }));
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', scriptedStreamer([]).streamer, loader, jest.fn(), opener));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.approvals).toHaveLength(1);
  await act(async () => { await result.current.open(conversationB); });
  expect(result.current.approvals.map(item => item.kind)).toEqual(['reconcile']);
});

test('switching session mid-turn cancels only the local stream and does not leak the reply into the next session', async () => {
  let release: (outcome: KaelTurnOutcome) => void = () => undefined;
  const gate = new Promise<KaelTurnOutcome>(resolve => { release = resolve; });
  const streamer = jest.fn(async (_user: string, _request: KaelTurnRequest, onEvent: (event: KaelEvent) => void, signal: AbortSignal) => {
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    signal.addEventListener('abort', () => release({ kind: 'cancelled' }));
    return gate;
  });
  const opener = jest.fn(async () => sessionB);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { result.current.send('Đang chạy ở phiên A'); });
  expect(result.current.running).toBe(true);
  await act(async () => { await result.current.open(conversationB); });
  expect(result.current.running).toBe(false);
  expect(result.current.messages.map(message => message.text)).toEqual(['Vệ sinh sofa', 'Đã ghi nhận sofa']);
  expect(result.current.conversationId).toBe(conversationB);
});

test('a failed switch during a running turn leaves no running state, blocks sending, and retries into the chosen session', async () => {
  let release: (outcome: KaelTurnOutcome) => void = () => undefined;
  const gate = new Promise<KaelTurnOutcome>(resolve => { release = resolve; });
  const streamer = jest.fn(async (_user: string, _request: KaelTurnRequest, onEvent: (event: KaelEvent) => void, signal: AbortSignal) => {
    onEvent({ ...started, v: 1, run_id: runId, seq: 1 } as KaelEvent);
    signal.addEventListener('abort', () => release({ kind: 'cancelled' }));
    return gate;
  });
  const opener = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(sessionB);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader, jest.fn(), opener));
  await act(async () => { result.current.send('Đang chạy ở phiên A'); });
  expect(result.current.running).toBe(true);
  await act(async () => { await result.current.open(conversationB); });
  expect(result.current.opening).toEqual({ id: conversationB, failed: true });
  expect(result.current.running).toBe(false);
  expect(result.current.messages).toEqual([]);
  streamer.mockClear();
  await act(async () => { result.current.send('Không gửi vào phiên nào'); });
  expect(streamer).not.toHaveBeenCalled();
  await act(async () => { result.current.retryOpen(); await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.opening).toBeNull();
  expect(result.current.running).toBe(false);
  expect(result.current.conversationId).toBe(conversationB);
  expect(result.current.messages.map(message => message.text)).toEqual(['Vệ sinh sofa', 'Đã ghi nhận sofa']);
});

test('a server consent_required refusal raises the consent flag and the next send clears it', async () => {
  const { streamer } = scriptedStreamer([
    { events: [], outcome: { kind: 'refused', code: 'consent_required', message: 'Bạn cần đồng ý chia sẻ dữ liệu với AI trong Kael.', retryable: false } },
    { events: [started, { type: 'run_completed', text: 'Xin chào.' }] },
  ]);
  const loader = jest.fn(async () => storedSnapshot);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  await act(async () => { await Promise.resolve(); });
  await act(async () => { result.current.send('Xin chào'); });
  expect(result.current.consentRequired).toBe(true);
  expect(result.current.notice).toBe('Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư.');
  await act(async () => { result.current.send('Xin chào'); });
  expect(result.current.consentRequired).toBe(false);
});

test('the next-message hint lasts until the next send, a failure or a new conversation', async () => {
  const hinted = () => ({ events: [started, { type: 'run_completed' as const, text: 'Xong.', suggestion: 'Tìm thợ giúp tôi' }] });
  const { streamer } = scriptedStreamer([
    hinted(),
    { events: [started, { type: 'run_completed', text: 'Rồi.' }] },
    hinted(),
    { events: [started, { type: 'run_failed', code: 'provider_error', message: 'Lỗi.', retryable: true }] },
    hinted(),
  ]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  expect(result.current.suggestion).toBeNull();
  await act(async () => { result.current.send('Vòi nước bị rỉ'); });
  expect(result.current.suggestion).toBe('Tìm thợ giúp tôi');
  await act(async () => { result.current.send('Cảm ơn'); });
  expect(result.current.suggestion).toBeNull();
  await act(async () => { result.current.send('Hỏi tiếp'); });
  expect(result.current.suggestion).toBe('Tìm thợ giúp tôi');
  await act(async () => { result.current.send('Thêm nữa'); });
  expect(result.current.suggestion).toBeNull();
  await act(async () => { result.current.send('Lần nữa'); });
  expect(result.current.suggestion).toBe('Tìm thợ giúp tôi');
  await act(async () => { result.current.reset(); });
  expect(result.current.suggestion).toBeNull();
});

test('the hint is gone as soon as the next message is on its way', async () => {
  let finish: () => void = () => undefined;
  const { streamer } = scriptedStreamer([{ events: [started, { type: 'run_completed', text: 'Xong.', suggestion: 'Tìm thợ giúp tôi' }] }]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, emptyLoader));
  await act(async () => { result.current.send('Vòi nước bị rỉ'); });
  streamer.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ kind: 'cancelled' }); }));
  await act(async () => { result.current.send('Đang gửi'); });
  expect(result.current.running).toBe(true);
  expect(result.current.suggestion).toBeNull();
  await act(async () => { finish(); });
});

test('refreshing the cards drops a confirmation that was decided elsewhere and keeps one that is still open', async () => {
  const waiting = { id: taskId, title: 'Sửa máy lạnh', kind: 'service_request' as const, status: 'waiting_for_approval' as const, version: 3, summary: '' };
  const open: KaelConversationSnapshot = { ...empty, conversationId: conversation, tasks: [waiting], approvals: [approval] };
  const decidedElsewhere: KaelConversationSnapshot = { ...empty, conversationId: conversation, tasks: [{ ...waiting, status: 'completed', version: 4 }], approvals: [] };
  const loader = jest.fn(async () => open);
  const { streamer } = scriptedStreamer([]);
  const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
  expect(result.current.approvals).toHaveLength(1);
  await act(async () => { result.current.refreshCards(); });
  expect(result.current.approvals).toHaveLength(1);
  loader.mockImplementation(async () => decidedElsewhere);
  await act(async () => { result.current.refreshCards(); });
  expect(result.current.approvals).toHaveLength(0);
  expect(result.current.tasks[0]?.status).toBe('completed');
});

describe('recovering from a failed turn', () => {
  const failed = (code: string): Body => ({ type: 'run_failed', code, message: '', retryable: true });
  const refused = (code: 'rate_limited' | 'consent_required' | 'internal') => ({ events: [], outcome: { kind: 'refused' as const, code, message: '', retryable: true } });
  const done = { events: [started, { type: 'run_completed' as const, text: 'Xong.' }] };
  const render = async (scripts: Parameters<typeof scriptedStreamer>[0], loader: () => Promise<KaelConversationSnapshot> = emptyLoader) => {
    const { streamer, requests } = scriptedStreamer(scripts);
    const hook = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, loader));
    await act(async () => { await Promise.resolve(); });
    return { ...hook, requests };
  };

  test('retrying a refused message sends it again without leaving a second copy in the chat', async () => {
    const { result, requests } = await render([refused('rate_limited'), done]);
    await act(async () => { result.current.send('Vòi nước bị rỉ'); });
    expect(result.current.recovery?.kind).toBe('retry');
    await act(async () => { await result.current.recover(); });
    expect(requests.map(request => request.action)).toEqual([{ type: 'message', text: 'Vòi nước bị rỉ' }, { type: 'message', text: 'Vòi nước bị rỉ' }]);
    expect(result.current.messages.map(message => message.text)).toEqual(['Vòi nước bị rỉ', 'Xong.']);
    expect(result.current).toMatchObject({ notice: null, recovery: null });
  });

  test('a non-retryable allowance failure never prompts another paid call', async () => {
    const { result, requests } = await render([{ events: [started, { ...failed('budget_exhausted'), retryable: false }] }]);
    await act(async () => { result.current.send('Dọn vườn'); });
    expect(result.current.notice).toContain('giới hạn');
    expect(result.current.recovery).toBeNull();
    await act(async () => { await result.current.recover(); });
    expect(requests).toHaveLength(1);
  });

  test('a run that stopped at its limit is continued instead of repeating the question', async () => {
    const { result, requests } = await render([{ events: [started, failed('budget_exhausted')] }, done]);
    await act(async () => { result.current.send('Tạo yêu cầu'); });
    expect(result.current.recovery?.kind).toBe('continue');
    await act(async () => { await result.current.recover(); });
    expect(requests[1]?.action).toEqual({ type: 'message', text: 'Tiếp tục giúp tôi.' });
  });

  test('a failed confirmation is never offered as a resend', async () => {
    const { result, requests } = await render([{ events: [started, failed('provider_error')] }]);
    await act(async () => { result.current.decide(approval, true); });
    expect(result.current.notice).not.toBeNull();
    expect(result.current.recovery).toBeNull();
    await act(async () => { await result.current.recover(); });
    expect(requests).toHaveLength(1);
  });

  test('an unclear result is checked with the server first and can be resent only once the server does not have it', async () => {
    const loader = jest.fn(async () => empty);
    const { result, requests } = await render([refused('internal'), done], loader);
    await act(async () => { result.current.send('Vòi nước bị rỉ'); });
    expect(result.current.recovery?.kind).toBe('reload');
    loader.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { await result.current.recover(); });
    expect(result.current.recovery?.kind).toBe('reload');
    await act(async () => { await result.current.recover(); });
    expect(requests).toHaveLength(1);
    expect(result.current.recovery?.kind).toBe('retry');
    expect(result.current.messages.map(message => message.text)).toEqual(['Vòi nước bị rỉ']);
  });

  test.each([
    ['its first turn', empty],
    ['a stored conversation', { ...empty, conversationId: conversation }],
  ])('a run that started but is missing from the server in %s can only be checked again, never resent', async (_case, stored) => {
    const loader = jest.fn(async () => stored);
    const { result, requests } = await render([{ events: [started, failed('internal')] }], loader);
    await act(async () => { result.current.send('Vòi nước bị rỉ'); });
    await act(async () => { await result.current.recover(); });
    await act(async () => { await result.current.recover(); });
    expect(result.current.recovery?.kind).toBe('reload');
    expect(result.current.notice).not.toBeNull();
    expect(requests).toHaveLength(1);
  });

  test('checking an unclear result shows the stored reply and clears the warning', async () => {
    const answered: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: [{ id: '88888888-8888-4888-8888-888888888801', role: 'user', text: 'Vòi nước bị rỉ', incomplete: false }, { id: '88888888-8888-4888-8888-888888888802', role: 'assistant', text: 'Đã ghi nhận.', incomplete: false }] };
    const loader = jest.fn(async () => answered).mockResolvedValueOnce(empty);
    const { result, requests } = await render([{ events: [started, failed('internal')] }], loader);
    await act(async () => { result.current.send('Vòi nước bị rỉ'); });
    await act(async () => { await result.current.recover(); });
    expect(requests).toHaveLength(1);
    expect(result.current).toMatchObject({ notice: null, recovery: null });
    expect(result.current.messages.at(-1)?.text).toBe('Đã ghi nhận.');
  });

  const lost = { events: [] as Body[], outcome: { kind: 'interrupted' } as KaelTurnOutcome };
  const line = (id: number, role: 'user' | 'assistant', text: string) => ({ id: `88888888-8888-4888-8888-8888888888${String(id).padStart(2, '0')}`, role, text, incomplete: false });
  const history: KaelConversationSnapshot = { ...empty, conversationId: conversation, messages: [line(1, 'user', 'Vòi nước bị rỉ'), line(2, 'assistant', 'Kael đã ghi nhận.')] };

  test('a message lost before it reached the server stays in the chat and is resent under its first request identity', async () => {
    const { result, requests } = await render([lost, done], async () => history);
    await act(async () => { result.current.send('Vòi nước bị rỉ'); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.notice).toMatch(/Kael chưa nhận được tin nhắn/);
    expect(result.current.messages.map(message => message.text)).toEqual(['Vòi nước bị rỉ', 'Kael đã ghi nhận.', 'Vòi nước bị rỉ']);
    expect(result.current.recovery?.kind).toBe('retry');
    await act(async () => { await result.current.recover(); });
    expect(requests.map(request => request.requestId)).toEqual([requests[0]!.requestId, requests[0]!.requestId]);
    expect(result.current.messages.map(message => message.text)).toEqual(['Vòi nước bị rỉ', 'Kael đã ghi nhận.', 'Vòi nước bị rỉ', 'Xong.']);
    expect(result.current).toMatchObject({ notice: null, recovery: null });
  });

  test('a lost message survives checks made while offline and can be resent once the server answers', async () => {
    const loader = jest.fn(async () => history).mockResolvedValueOnce(history).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    const { result, requests } = await render([lost, done], loader);
    await act(async () => { result.current.send('Bồn cầu bị nghẹt'); });
    await act(async () => { await result.current.recover(); });
    expect(result.current.recovery?.kind).toBe('reload');
    expect(result.current.messages.at(-1)?.text).toBe('Bồn cầu bị nghẹt');
    await act(async () => { await result.current.recover(); });
    expect(result.current.recovery?.kind).toBe('retry');
    expect(requests).toHaveLength(1);
  });

  test('a message lost while an older conversation is open is checked against that conversation', async () => {
    const older = { ...history, conversationId: '33333333-3333-4333-8333-333333333333' };
    const opener = jest.fn(async () => older);
    const latest = jest.fn(async () => history);
    const feedback = jest.fn();
    const { streamer } = scriptedStreamer([lost]);
    const { result } = await renderHook(() => useKaelConversation('customer-a', 'client', streamer, latest, feedback, opener));
    await act(async () => { await result.current.open(older.conversationId); });
    await act(async () => { result.current.send('Bồn cầu bị nghẹt'); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(result.current.conversationId).toBe(older.conversationId);
    expect(result.current.recovery?.kind).toBe('retry');
    expect(result.current.messages.at(-1)?.text).toBe('Bồn cầu bị nghẹt');
  });

  test('a history that failed to load is loaded again on request', async () => {
    const loader = jest.fn(async () => empty).mockRejectedValueOnce(new Error('offline'));
    const { result } = await render([], loader);
    expect(result.current.recovery?.kind).toBe('reload');
    await act(async () => { await result.current.recover(); });
    expect(result.current).toMatchObject({ notice: null, recovery: null });
  });
});
