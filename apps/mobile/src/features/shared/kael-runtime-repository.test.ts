import { kaelImageUploadNotice, loadKaelConversation, streamKaelTurn, uploadKaelImage, type KaelTurnRequest } from './kael-runtime-repository';
import type { KaelEvent } from './kael-events';
import { ConfigError } from '@/lib/config';

const mockGetSession = jest.fn();
const mockLoadConfig = jest.fn(() => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
const mockManipulate = jest.fn();
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: (...args: unknown[]) => mockManipulate(...args) }, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => {
  class ConfigError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ConfigError';
    }
  }
  return { loadConfig: () => mockLoadConfig(), ConfigError };
});

const runId = '11111111-1111-4111-8111-111111111111';
const conversation = '22222222-2222-4222-8222-222222222222';
const request: KaelTurnRequest = { requestId: '33333333-3333-4333-8333-333333333333', conversationId: null, mode: 'client', action: { type: 'message', text: 'Xin chào' } };
const line = (seq: number, body: Record<string, unknown>, run = runId) => `${JSON.stringify({ v: 1, run_id: run, seq, ...body })}\n`;

function streamed(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  let index = 0;
  const cancel = jest.fn(async () => undefined);
  const body = { getReader: () => ({ read: async () => (index < chunks.length ? { value: encoder.encode(chunks[index++]), done: false } : { value: undefined, done: true }), cancel }) };
  const response = { ok: status >= 200 && status < 300, status, body, json: async () => JSON.parse(chunks.join('')) } as unknown as Response;
  return { fetcher: jest.fn(async () => response), cancel };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadConfig.mockReturnValue({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' });
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
});

test('posts the turn to the Kael function with the session token and streams ordered events to completion', async () => {
  const all = line(1, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: false })
    + line(2, { type: 'message_delta', text: 'Chào ' }) + line(3, { type: 'message_delta', text: 'bạn' }) + line(4, { type: 'run_completed', text: 'Chào bạn' });
  const { fetcher, cancel } = streamed([all.slice(0, 50), all.slice(50, 140), all.slice(140)]);
  const events: KaelEvent[] = [];
  const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher);
  expect(outcome).toEqual({ kind: 'terminal', event: expect.objectContaining({ type: 'run_completed', text: 'Chào bạn' }) });
  expect(events.map(event => event.type)).toEqual(['run_started', 'message_delta', 'message_delta', 'run_completed']);
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
  expect(url).toBe('http://127.0.0.1:54321/functions/v1/kael');
  expect(init.headers.Authorization).toBe('Bearer token-a');
  expect(JSON.parse(init.body)).toEqual({ request_id: request.requestId, conversation_id: null, mode: 'client', action: { type: 'message', text: 'Xin chào' }, features: ['photo_request'] });
  const worker = streamed([all]);
  await streamKaelTurn('customer-a', { ...request, mode: 'worker' }, () => undefined, new AbortController().signal, worker.fetcher);
  expect(JSON.parse((worker.fetcher.mock.calls[0] as unknown as [string, { body: string }])[1].body)).not.toHaveProperty('features');
  expect(cancel).toHaveBeenCalled();
});

test('uploads image bytes before returning the bound media id', async () => {
  const blob = new Blob(['real image bytes'], { type: 'image/png' });
  const fetcher = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ ok: true, blob: async () => blob } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: runId }) } as Response);
  try {
    await expect(uploadKaelImage('customer-a', { uri: 'file:///fixture.png', mimeType: 'image/png' }, request.requestId, conversation, new AbortController().signal)).resolves.toBe(runId);
    expect(fetcher.mock.calls[1]![1]).toMatchObject({ body: blob, headers: expect.objectContaining({ 'x-kael-request-id': request.requestId, 'x-kael-conversation-id': conversation, 'x-kael-operation': 'media-upload' }) });
  } finally { fetcher.mockRestore(); }
});

test('a large phone photo is shrunk on the device before a scene upload', async () => {
  const saveAsync = jest.fn(async () => ({ uri: 'file:///small.jpg', width: 1120, height: 840 }));
  mockManipulate.mockReturnValue({ renderAsync: async () => ({ saveAsync }) });
  const small = new Blob(['small'], { type: 'image/jpeg' });
  const fetcher = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ ok: true, blob: async () => small } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: runId, width: 1120, height: 840 }) } as Response);
  try {
    await expect(uploadKaelImage('customer-a', { uri: 'file:///12mp.heic', mimeType: 'image/heic', fileSize: 9 * 1024 * 1024 }, request.requestId, conversation, new AbortController().signal, true)).resolves.toBe(runId);
    expect(mockManipulate).toHaveBeenCalledWith('file:///12mp.heic', { maxWidth: 1120, maxHeight: 1120 });
    expect(saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.85 });
    expect(fetcher.mock.calls[0]![0]).toBe('file:///small.jpg');
    expect(fetcher.mock.calls[1]![1]).toMatchObject({ body: small, headers: expect.objectContaining({ 'x-kael-operation': 'photo-upload' }) });
  } finally { fetcher.mockRestore(); }
});

test('the preview routes image uploads, image turns and text through the official endpoint', async () => {
  const blob = new Blob(['image bytes'], { type: 'image/png' });
  const upload = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ ok: true, blob: async () => blob } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: runId }) } as Response);
  try {
    await uploadKaelImage('customer-a', { uri: 'file:///fixture.png', mimeType: 'image/png' }, request.requestId, null, new AbortController().signal);
    expect(upload.mock.calls[1]![0]).toBe('http://127.0.0.1:54321/functions/v1/kael');
  } finally { upload.mockRestore(); }
  const events = line(1, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: false })
    + line(2, { type: 'run_completed', text: 'Đã nhận.' });
  const image = streamed([events]);
  const imageRequest: KaelTurnRequest = { ...request, action: { type: 'message', text: 'Xem ảnh', media_id: runId } };
  await streamKaelTurn('customer-a', imageRequest, () => undefined, new AbortController().signal, image.fetcher);
  expect((image.fetcher.mock.calls[0] as unknown as [string])[0]).toBe('http://127.0.0.1:54321/functions/v1/kael');
  const text = streamed([events]);
  await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, text.fetcher);
  expect((text.fetcher.mock.calls[0] as unknown as [string])[0]).toBe('http://127.0.0.1:54321/functions/v1/kael');
});

test('the official endpoint refuses image admission for an unauthorized account', async () => {
  const fetcher = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['image bytes'], { type: 'image/png' }) } as Response)
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'invalid_request' } }), { status: 403 }));
  try {
    await expect(uploadKaelImage('customer-a', { uri: 'file:///fixture.png', mimeType: 'image/png' },
      request.requestId, null, new AbortController().signal)).rejects.toMatchObject({ reason: 'access' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { fetcher.mockRestore(); }
});

test('rejects unsupported image types before reading or uploading', async () => {
  const fetcher = jest.spyOn(global, 'fetch');
  try {
    await expect(uploadKaelImage('customer-a', { uri: 'file:///fixture.gif', mimeType: 'image/gif' }, request.requestId, null, new AbortController().signal)).rejects.toMatchObject({ reason: 'validation' });
    expect(fetcher).not.toHaveBeenCalled();
  } finally { fetcher.mockRestore(); }
});

test.each([
  [404, { code: 'NOT_FOUND' }, 'routing'],
  [503, { error: { code: 'provider_unavailable' } }, 'routing'],
  [403, { error: { code: 'consent_required' } }, 'consent'],
  [413, {}, 'validation'],
  [503, { error: { code: 'internal', message: 'private upstream details' } }, 'unavailable'],
])('sanitizes an image upload error with HTTP %s', async (status, payload, reason) => {
  const blob = new Blob(['image bytes'], { type: 'image/png' });
  const fetcher = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ ok: true, blob: async () => blob } as Response)
    .mockResolvedValueOnce({ ok: false, status, json: async () => payload } as Response);
  try {
    const error = await uploadKaelImage('customer-a', { uri: 'file:///fixture.png', mimeType: 'image/png' },
      request.requestId, null, new AbortController().signal).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ reason });
    expect(kaelImageUploadNotice(error)).not.toContain('private upstream details');
  } finally { fetcher.mockRestore(); }
});

const snapshotBody = {
  conversation_id: conversation,
  busy: false,
  messages: [{ id: '44444444-4444-4444-8444-444444444444', role: 'user', content: 'Sửa máy lạnh', status: 'complete' }],
  tasks: [{ id: '55555555-5555-4555-8555-555555555555', title: 'Sửa máy lạnh', kind: 'service_request', status: 'waiting_for_approval', version: 3, summary: '' }],
  approvals: [{ id: '66666666-6666-4666-8666-666666666666', task_id: '55555555-5555-4555-8555-555555555555', tool: 'service_request_submit', summary: 'Gửi yêu cầu dịch vụ', details: { 'Mô tả': 'Rò nước' }, fingerprint: 'a'.repeat(64), kind: 'confirm', expires_at: '2026-11-03T04:00:00+00:00' }],
};

test('recovers the current conversation through the account-scoped read contract only', async () => {
  const request = jest.fn(async () => ({ ok: true, status: 200, json: async () => snapshotBody }) as unknown as Response);
  const snapshot = await loadKaelConversation('customer-a', 'worker', new AbortController().signal, request);
  expect(request).toHaveBeenCalledWith('customer-a', 'rpc/kael_conversation_state', expect.objectContaining({ method: 'POST', body: JSON.stringify({ p_mode: 'worker' }) }));
  expect(snapshot.conversationId).toBe(conversation);
  expect(snapshot.messages).toEqual([{ id: '44444444-4444-4444-8444-444444444444', role: 'user', text: 'Sửa máy lạnh', incomplete: false }]);
  expect(snapshot.approvals[0]?.details).toEqual({ 'Mô tả': 'Rò nước' });
  const reconcile = { ...snapshotBody.approvals[0], kind: 'reconcile', expires_at: null };
  const uncertain = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ...snapshotBody, approvals: [reconcile] }) }) as unknown as Response);
  expect((await loadKaelConversation('customer-a', 'client', new AbortController().signal, uncertain)).approvals).toEqual([expect.objectContaining({ kind: 'reconcile', expires_at: null, id: reconcile.id })]);
});

test('an open photo request and the scene photos already sent are recovered with the conversation', async () => {
  const photos = [runId, conversation];
  const box = { id: '77777777-7777-4777-8777-777777777777', task_id: snapshotBody.tasks[0]!.id, prompt: 'Cho mình xem ảnh nhé', hint: 'Một ảnh toàn cảnh', max: 3 };
  const respond = (body: unknown) => jest.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response);
  const load = (body: unknown) => loadKaelConversation('customer-a', 'client', new AbortController().signal, respond(body));
  const sent = { ...snapshotBody.messages[0], media_id: photos[0], media_ids: photos };
  const snapshot = await load({ ...snapshotBody, messages: [sent], photo_request: box });
  expect(snapshot.photoRequest).toEqual({ id: box.id, taskId: box.task_id, prompt: box.prompt, hint: box.hint, max: 3 });
  expect(snapshot.messages[0]).toMatchObject({ mediaId: photos[0], mediaIds: photos });
  await expect(load({ ...snapshotBody, photo_request: { ...box, max: 4 } })).rejects.toThrow('outside the contract');
  await expect(load({ ...snapshotBody, messages: [{ ...sent, media_ids: [...photos, box.id, box.task_id] }] })).rejects.toThrow('outside the contract');
});

test('an unreadable or out-of-contract recovery is an error, never an empty conversation', async () => {
  const failing = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response);
  await expect(loadKaelConversation('customer-a', 'client', new AbortController().signal, failing)).rejects.toThrow('HTTP 401');
  const malformed = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ...snapshotBody, approvals: [{ ...snapshotBody.approvals[0], fingerprint: 'short' }] }) }) as unknown as Response);
  await expect(loadKaelConversation('customer-a', 'client', new AbortController().signal, malformed)).rejects.toThrow('outside the contract');
});

test('a stream that ends without a terminal event is interrupted, never completed', async () => {
  const { fetcher } = streamed([line(1, { type: 'message_delta', text: 'Đang' })]);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, fetcher)).resolves.toEqual({ kind: 'interrupted' });
});

test('duplicate sequence numbers are ignored and events from another run stop the stream', async () => {
  const events: KaelEvent[] = [];
  const duplicate = streamed([line(1, { type: 'message_delta', text: 'a' }) + line(1, { type: 'message_delta', text: 'a' }) + line(2, { type: 'run_completed', text: 'a' })]);
  await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, duplicate.fetcher);
  expect(events.filter(event => event.type === 'message_delta')).toHaveLength(1);
  const foreign = streamed([line(1, { type: 'message_delta', text: 'a' }) + line(2, { type: 'run_completed', text: 'x' }, '44444444-4444-4444-8444-444444444444')]);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, foreign.fetcher)).resolves.toEqual({ kind: 'interrupted' });
  const malformed = streamed([line(1, { type: 'message_delta', text: 'a' }) + '{"v":1,"type":"run_completed"}\n']);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, malformed.fetcher)).resolves.toEqual({ kind: 'interrupted' });
});

test('server refusals surface the server message, and unreadable refusals stay honest', async () => {
  const busy = streamed([JSON.stringify({ error: { code: 'busy', message: 'Kael vẫn đang xử lý.', retryable: true } })], 409);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, busy.fetcher))
    .resolves.toEqual({ kind: 'refused', code: 'busy', message: 'Kael vẫn đang xử lý.', retryable: true });
  const opaque = streamed(['<html>'], 502);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, opaque.fetcher))
    .resolves.toEqual(expect.objectContaining({ kind: 'refused', code: 'provider_unavailable', message: expect.stringContaining('HTTP 502') }));
});

test('a saturated durable backend remains a retryable refusal in the mobile client', async () => {
  const saturated = streamed(['{"error":{"code":"rate_limited","message":"Kael đang quá tải.","retryable":true}}'], 429);
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, saturated.fetcher))
    .resolves.toEqual({ kind: 'refused', code: 'rate_limited', message: 'Kael đang quá tải.', retryable: true });
});

test('invalid TestFlight config and Auth are definite refusals while network failures remain recoverable', async () => {
  mockLoadConfig.mockImplementationOnce(() => { throw new ConfigError('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL is required.'); });
  const config = await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, jest.fn());
  expect(config).toEqual(expect.objectContaining({ kind: 'refused', code: 'provider_unavailable', message: expect.stringContaining('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL') }));

  mockGetSession.mockResolvedValueOnce({ data: { session: null }, error: null });
  const auth = await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, jest.fn());
  expect(auth).toEqual(expect.objectContaining({ kind: 'refused', code: 'unauthenticated', message: expect.stringContaining('Supabase Auth') }));

  const disconnected = await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal,
    jest.fn(async () => { throw new TypeError('Network request failed'); }), []);
  expect(disconnected).toEqual({ kind: 'interrupted' });
});

test('a fetch failure before response headers is an unknown server outcome, not a refusal', async () => {
  const fetcher = jest.fn(async () => { throw new TypeError('Network request failed'); });
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, fetcher, []))
    .resolves.toEqual({ kind: 'interrupted' });
  expect(fetcher).toHaveBeenCalledTimes(1);

  const response = { ok: true, status: 200, body: null } as unknown as Response;
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, jest.fn(async () => response)))
    .resolves.toEqual({ kind: 'interrupted' });
});

test('a changed session or cancelled request never reports success', async () => {
  const { fetcher } = streamed([line(1, { type: 'run_completed', text: 'x' })]);
  await expect(streamKaelTurn('customer-b', request, () => undefined, new AbortController().signal, fetcher)).resolves.toMatchObject({
    kind: 'refused', code: 'unauthenticated', message: expect.stringContaining('đăng nhập lại'), retryable: false,
  });
  expect(fetcher).not.toHaveBeenCalled();
  const controller = new AbortController();
  controller.abort();
  await expect(streamKaelTurn('customer-a', request, () => undefined, controller.signal, fetcher)).resolves.toEqual({ kind: 'cancelled' });
});

describe('stream sequence integrity', () => {
  const start = line(1, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: false });
  const run = async (chunks: string[]) => {
    const events: KaelEvent[] = [];
    const { fetcher, cancel } = streamed(chunks);
    const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher);
    return { outcome, events, cancel };
  };

  test('accepts a contiguous sequence from 1 to a terminal event', async () => {
    const { outcome, events } = await run([start + line(2, { type: 'message_delta', text: 'a' }) + line(3, { type: 'run_completed', text: 'a' })]);
    expect(outcome.kind).toBe('terminal');
    expect(events.map(event => event.seq)).toEqual([1, 2, 3]);
  });

  test('a closed photo box is an event of its own and a malformed one still interrupts', async () => {
    const closing = (photo_request: unknown) => run([start + line(2, { type: 'photo_request', photo_request }) + line(3, { type: 'run_completed', text: 'a' })]);
    const closed = await closing(null);
    expect(closed.outcome.kind).toBe('terminal');
    expect(closed.events[1]).toMatchObject({ type: 'photo_request', photoRequest: null });
    expect((await closing({})).outcome).toEqual({ kind: 'interrupted' });
  });

  test('a stream that does not start at sequence 1 is interrupted before any event is delivered', async () => {
    const { outcome, events } = await run([line(2, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: false }) + line(3, { type: 'run_completed', text: 'a' })]);
    expect(outcome).toEqual({ kind: 'interrupted' });
    expect(events).toEqual([]);
  });

  test('a skipped sequence number is an interruption and never reaches the terminal handler', async () => {
    const { outcome, events, cancel } = await run([start + line(2, { type: 'message_delta', text: 'a' }) + line(4, { type: 'run_completed', text: 'a' })]);
    expect(outcome).toEqual({ kind: 'interrupted' });
    expect(events.map(event => event.seq)).toEqual([1, 2]);
    expect(events.some(event => event.type === 'run_completed')).toBe(false);
    expect(cancel).toHaveBeenCalled();
  });

  test('a skipped approval event is never inferred from the events that follow it', async () => {
    const { outcome, events } = await run([start + line(3, { type: 'tool_completed', call_id: 'approval:x', tool: 'service_request_submit', outcome: 'succeeded', label: 'x' }) + line(4, { type: 'run_completed', text: 'Đã gửi' })]);
    expect(outcome).toEqual({ kind: 'interrupted' });
    expect(events.map(event => event.type)).toEqual(['run_started']);
  });

  test('legitimate duplicates and replays of old events are ignored while the stream continues', async () => {
    const { outcome, events } = await run([start + line(2, { type: 'message_delta', text: 'a' }) + line(2, { type: 'message_delta', text: 'a' }) + line(1, { type: 'message_delta', text: 'old' }) + line(3, { type: 'run_completed', text: 'a' })]);
    expect(outcome.kind).toBe('terminal');
    expect(events.map(event => event.seq)).toEqual([1, 2, 3]);
  });

  test('truncated final lines and missing terminal events are interruptions', async () => {
    const truncated = line(2, { type: 'run_completed', text: 'a' }).trim();
    expect((await run([start + truncated.slice(0, 20)])).outcome).toEqual({ kind: 'interrupted' });
    const unterminated = await run([start + truncated]);
    expect(unterminated.outcome).toEqual({ kind: 'interrupted' });
    expect(unterminated.events.map(event => event.type)).toEqual(['run_started']);
    expect((await run([start + line(2, { type: 'message_delta', text: 'a' })])).outcome).toEqual({ kind: 'interrupted' });
  });

  test('malformed events and a changed run identity stop the stream without a terminal event', async () => {
    const other = '44444444-4444-4444-8444-444444444444';
    expect((await run([start + '{"v":1,"seq":2,"run_id":"x"}\n'])).outcome).toEqual({ kind: 'interrupted' });
    expect((await run([start + line(2, { type: 'run_completed', text: 'a' }, other)])).outcome).toEqual({ kind: 'interrupted' });
    expect((await run([start + line(0, { type: 'message_delta', text: 'a' })])).outcome).toEqual({ kind: 'interrupted' });
  });
});

function replyOf(chunks: string[], options: { durable?: boolean; status?: number } = {}) {
  const { durable = true, status = 200 } = options;
  const encoder = new TextEncoder();
  let index = 0;
  const body = {
    getReader: () => ({
      read: async () => (index < chunks.length ? { value: encoder.encode(chunks[index++]), done: false } : { value: undefined, done: true }),
      cancel: async () => undefined,
    }),
  };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (durable && name === 'x-kael-runtime' ? 'durable' : null) },
    body,
    json: async () => JSON.parse(chunks.join('')),
  } as unknown as Response;
}

const started = line(1, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: false });
const replayedStart = line(1, { type: 'run_started', conversation_id: conversation, request_id: request.requestId, replayed: true });
const firstDelta = line(2, { type: 'message_delta', text: 'Chào ' });
const secondDelta = line(3, { type: 'message_delta', text: 'bạn' });
const completed = line(4, { type: 'run_completed', text: 'Chào bạn' });

test('a durable run that loses its connection is reattached by request id and each event is delivered once', async () => {
  const fetcher = jest.fn()
    .mockResolvedValueOnce(replyOf([started + firstDelta]))
    .mockResolvedValueOnce(replyOf([replayedStart + firstDelta + secondDelta + completed]));
  const events: KaelEvent[] = [];
  const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher, [0, 0]);
  expect(outcome).toEqual({ kind: 'terminal', event: expect.objectContaining({ type: 'run_completed', text: 'Chào bạn' }) });
  expect(events.map(event => `${event.seq}:${event.type}`)).toEqual(['1:run_started', '2:message_delta', '3:message_delta', '4:run_completed']);
  expect(fetcher).toHaveBeenCalledTimes(2);
  const bodies = fetcher.mock.calls.map(call => JSON.parse((call[1] as { body: string }).body));
  expect(bodies[1]).toEqual(bodies[0]);
});

test('a durable run is reattached through a transient busy answer while another process takes it over', async () => {
  const busy = replyOf([JSON.stringify({ error: { code: 'busy', message: 'Kael đang xử lý yêu cầu trước đó.', retryable: true } })], { status: 409 });
  const fetcher = jest.fn()
    .mockResolvedValueOnce(replyOf([started + firstDelta]))
    .mockResolvedValueOnce(busy)
    .mockResolvedValueOnce(replyOf([replayedStart + firstDelta + secondDelta + completed]));
  const outcome = await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, fetcher, [0, 0, 0]);
  expect(outcome.kind).toBe('terminal');
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('reconnection is bounded and ends interrupted when the run never comes back', async () => {
  const fetcher = jest.fn(async () => replyOf([started + firstDelta]));
  const events: KaelEvent[] = [];
  const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher, [0, 0]);
  expect(outcome).toEqual({ kind: 'interrupted' });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(events).toHaveLength(2);
});

test('a first busy answer is reported at once and a legacy run is never replayed by the client', async () => {
  const busy = jest.fn(async () => replyOf([JSON.stringify({ error: { code: 'busy', message: 'Kael đang xử lý yêu cầu trước đó.', retryable: true } })], { status: 409 }));
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, busy, [0, 0])).resolves.toEqual({
    kind: 'refused', code: 'busy', message: 'Kael đang xử lý yêu cầu trước đó.', retryable: true,
  });
  expect(busy).toHaveBeenCalledTimes(1);
  const legacy = jest.fn(async () => replyOf([started + firstDelta], { durable: false }));
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, legacy, [0, 0])).resolves.toEqual({ kind: 'interrupted' });
  expect(legacy).toHaveBeenCalledTimes(1);
});

test('a connection lost before any response header is retried with the same request id, whichever runtime answers', async () => {
  for (const durable of [true, false]) {
    const fetcher = jest.fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(replyOf([started + firstDelta + secondDelta + completed], { durable }));
    const events: KaelEvent[] = [];
    const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher, [0, 0]);
    expect(outcome.kind).toBe('terminal');
    expect(events.map(event => event.seq)).toEqual([1, 2, 3, 4]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const bodies = fetcher.mock.calls.map(call => JSON.parse((call[1] as { body: string }).body));
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[1].request_id).toBe(request.requestId);
  }
});

test('retries before any response header are bounded and never turn into a refusal', async () => {
  const fetcher = jest.fn(async () => { throw new TypeError('Network request failed'); });
  await expect(streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, fetcher, [0, 0]))
    .resolves.toEqual({ kind: 'interrupted' });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('a legacy busy answer to a durable run is retried and never shown as the outcome', async () => {
  const legacyBusy = replyOf([started + line(2, { type: 'run_failed', code: 'busy', message: 'Kael đang xử lý.', retryable: true })], { durable: false });
  const fetcher = jest.fn()
    .mockResolvedValueOnce(replyOf([started + firstDelta + secondDelta]))
    .mockResolvedValueOnce(legacyBusy)
    .mockResolvedValueOnce(replyOf([replayedStart + firstDelta + secondDelta + completed]));
  const events: KaelEvent[] = [];
  const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher, [0, 0, 0]);
  expect(outcome).toEqual({ kind: 'terminal', event: expect.objectContaining({ type: 'run_completed', text: 'Chào bạn' }) });
  expect(events.map(event => `${event.seq}:${event.type}`)).toEqual(['1:run_started', '2:message_delta', '3:message_delta', '4:run_completed']);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('a legacy terminal answer to a durable run is delivered even though its sequence numbers restart', async () => {
  const legacyDone = replyOf([started + line(2, { type: 'run_completed', text: 'Chào bạn' })], { durable: false });
  const fetcher = jest.fn()
    .mockResolvedValueOnce(replyOf([started + firstDelta + secondDelta]))
    .mockResolvedValueOnce(legacyDone);
  const events: KaelEvent[] = [];
  const outcome = await streamKaelTurn('customer-a', request, event => events.push(event), new AbortController().signal, fetcher, [0]);
  expect(outcome).toEqual({ kind: 'terminal', event: expect.objectContaining({ type: 'run_completed', seq: 4 }) });
  expect(events.map(event => `${event.seq}:${event.type}`)).toEqual(['1:run_started', '2:message_delta', '3:message_delta', '4:run_completed']);
});

test('cancelling while waiting to reconnect stops without another request', async () => {
  const controller = new AbortController();
  const fetcher = jest.fn(async () => replyOf([started + firstDelta]));
  const pending = streamKaelTurn('customer-a', request, event => { if (event.seq === 2) controller.abort(); }, controller.signal, fetcher, [60000]);
  await expect(pending).resolves.toEqual({ kind: 'cancelled' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('the exact Gateway consent_required refusal reaches the client as a non-retryable consent code', async () => {
  const gatewayBody = { error: { code: 'consent_required', message: 'Bạn cần đồng ý chia sẻ dữ liệu với AI trong Kael trước khi tiếp tục. Tin nhắn chưa được gửi tới nhà cung cấp AI.', retryable: false } };
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
  const response = { ok: false, status: 403, body: null, json: async () => gatewayBody } as unknown as Response;
  const outcome = await streamKaelTurn('customer-a', request, () => undefined, new AbortController().signal, jest.fn(async () => response));
  expect(outcome).toEqual({ kind: 'refused', code: 'consent_required', message: gatewayBody.error.message, retryable: false });
});
