import { decideSubmission } from './customer-activity-repository';
import { signoffEvents } from './signoff-events';
import { readCustomerJobSignoffs, signJobCompletion } from './signoff-repository';
import { WorkflowError } from './workflow-error';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

const signal = new AbortController().signal;

function respond(body: unknown, status = 200) {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: status < 400, status, json: async () => body, clone() { return this; } } as unknown as Response);
}

const row = (overrides: Record<string, unknown> = {}) => ({
  job_id: 'j1', request_id: 'r1', request_summary: 'Sửa vòi nước', state: 'awaiting', opened_at: '2026-12-01T09:00:00.000Z',
  expires_at: '2026-12-01T09:10:00.000Z', signed_at: null, server_now: '2026-12-01T09:01:00.000Z', ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

test('signature windows are read through the customer RPC and validated', async () => {
  respond([row(), row({ job_id: 'j2', state: 'signed', signed_at: '2026-12-01T09:02:00.000Z' })]);
  await expect(readCustomerJobSignoffs('customer-a', signal)).resolves.toHaveLength(2);
  expect(jest.mocked(global.fetch).mock.calls[0]?.[0]).toBe('http://127.0.0.1:54321/rest/v1/rpc/customer_job_signoffs');
});

test.each([
  ['an unknown state', { state: 'pending' }],
  ['no server time', { server_now: null }],
  ['an unreadable deadline', { expires_at: 'soon' }],
  ['no job', { job_id: '' }],
  ['no summary', { request_summary: null }],
])('a window with %s is refused', async (_label, overrides) => {
  respond([row(overrides)]);
  await expect(readCustomerJobSignoffs('customer-a', signal)).rejects.toThrow('Invalid signature window response');
});

test('a project without the signature feature reads as unavailable rather than failing', async () => {
  respond({ code: 'PGRST202', message: 'not found' }, 404);
  await expect(readCustomerJobSignoffs('customer-a', signal)).resolves.toBeNull();
});

test('other read failures are reported', async () => {
  respond({ code: '42501', message: 'permission denied' }, 403);
  await expect(readCustomerJobSignoffs('customer-a', signal)).rejects.toMatchObject({ failure: 'forbidden' });
});

test('signing sends the job and the strokes', async () => {
  respond({ job_id: 'j1', state: 'signed', signed_at: '2026-12-01T09:02:00.000Z' });
  await expect(signJobCompletion('customer-a', 'j1', [[[1, 2], [30, 40]]], signal)).resolves.toBeUndefined();
  const [url, options] = jest.mocked(global.fetch).mock.calls[0] ?? [];
  expect(url).toBe('http://127.0.0.1:54321/rest/v1/rpc/sign_job_completion');
  expect(options?.body).toBe(JSON.stringify({ p_job_id: 'j1', p_strokes: [[[1, 2], [30, 40]]] }));
});

test('a signature confirmed for another job is not accepted as success', async () => {
  respond({ job_id: 'j9', state: 'signed', signed_at: '2026-12-01T09:02:00.000Z' });
  await expect(signJobCompletion('customer-a', 'j1', [[[1, 2], [30, 40]]], signal)).rejects.toThrow('Invalid signature response');
});

test('a late signature is reported as expired', async () => {
  respond({ code: '22023', message: 'signature expired' }, 400);
  const failure = await signJobCompletion('customer-a', 'j1', [[[1, 2], [30, 40]]], signal).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(WorkflowError);
  expect(failure).toMatchObject({ failure: 'expired' });
});

test.each([
  ['accepted', 1],
  ['revision_requested', 0],
  ['disputed', 0],
] as const)('deciding %s announces accepted work %i time(s)', async (decision, times) => {
  const heard = jest.fn();
  const stop = signoffEvents.subscribe(heard);
  respond('decision-1');
  await decideSubmission('customer-a', 's1', 1, decision, decision === 'accepted' ? null : 'Lý do', signal);
  stop();
  expect(heard).toHaveBeenCalledTimes(times);
  if (times > 0) expect(heard).toHaveBeenCalledWith({ type: 'work-accepted' });
});

test('a refused decision announces nothing and a removed listener stays quiet', async () => {
  const heard = jest.fn();
  const stop = signoffEvents.subscribe(heard);
  respond({ code: '42501', message: 'denied' }, 403);
  await expect(decideSubmission('customer-a', 's1', 1, 'accepted', null, signal)).rejects.toBeInstanceOf(WorkflowError);
  stop();
  signoffEvents.emit({ type: 'work-accepted' });
  expect(heard).not.toHaveBeenCalled();
});
