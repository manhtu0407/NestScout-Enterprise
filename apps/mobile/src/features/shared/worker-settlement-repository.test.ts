import { readWorkerSettlements } from './worker-settlement-repository';
import { WorkflowError } from './workflow-error';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

const jobId = '44444444-4444-4444-8444-444444444444';
const requestId = '22222222-2222-4222-8222-222222222222';
const signal = new AbortController().signal;

function row(overrides: Record<string, unknown> = {}) {
  return {
    job_id: jobId, request_id: requestId, status: 'closed', agreed_minor: 900000, currency: 'VND', customer_settled: true, payout_enabled: false,
    created_at: '2026-11-10T08:00:00.000Z', closed_at: '2026-11-11T08:00:00.000Z', payout_status: null, payout_amount_minor: null, payout_fee_minor: null,
    ...overrides,
  };
}

function respond(body: unknown, ok = true, status = 200) {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok, status, json: async () => body } as Response);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'worker-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

test('settlements are read from the Worker function and mapped without a payout', async () => {
  respond([row()]);
  await expect(readWorkerSettlements('worker-a', signal)).resolves.toEqual([{
    jobId, requestId, status: 'closed', agreedMinor: 900000, currency: 'VND', customerSettled: true, payoutEnabled: false,
    createdAt: '2026-11-10T08:00:00.000Z', closedAt: '2026-11-11T08:00:00.000Z', payout: null,
  }]);
  expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:54321/rest/v1/rpc/worker_settlement_status', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer token-a' }) }));
});

test('a payout is mapped with its amount and fee', async () => {
  respond([row({ payout_enabled: true, payout_status: 'succeeded', payout_amount_minor: 810000, payout_fee_minor: 90000 })]);
  const [settlement] = await readWorkerSettlements('worker-a', signal);
  expect(settlement?.payout).toEqual({ status: 'succeeded', amountMinor: 810000, feeMinor: 90000 });
  expect(settlement?.payoutEnabled).toBe(true);
});

test('an unfinished settlement has no close time and is not customer settled', async () => {
  respond([row({ status: 'awaiting_balance', customer_settled: false, closed_at: null })]);
  const [settlement] = await readWorkerSettlements('worker-a', signal);
  expect(settlement).toMatchObject({ status: 'awaiting_balance', customerSettled: false, closedAt: null });
});

test('no settlements is an empty list', async () => {
  respond([]);
  await expect(readWorkerSettlements('worker-a', signal)).resolves.toEqual([]);
});

test.each([
  ['a row that is not an object', 'row'],
  ['an unknown settlement status', row({ status: 'paid' })],
  ['a settled flag that disagrees with the status', row({ customer_settled: false })],
  ['a settled flag on an open settlement', row({ status: 'awaiting_balance' })],
  ['a negative price', row({ agreed_minor: -1 })],
  ['a fractional price', row({ agreed_minor: 10.5 })],
  ['an unknown currency', row({ currency: 'USD' })],
  ['a missing enabled flag', row({ payout_enabled: undefined })],
  ['an invalid creation time', row({ created_at: 'later' })],
  ['an unknown payout status', row({ payout_status: 'paid', payout_amount_minor: 1, payout_fee_minor: 0 })],
  ['a failed payout that the function hides', row({ payout_status: 'failed', payout_amount_minor: 1, payout_fee_minor: 0 })],
  ['a payout without an amount', row({ payout_status: 'requested' })],
  ['an amount without a payout', row({ payout_amount_minor: 5 })],
  ['a payout with a negative fee', row({ payout_status: 'requested', payout_amount_minor: 1, payout_fee_minor: -1 })],
])('%s is rejected as invalid', async (_label, bad) => {
  respond([bad]);
  await expect(readWorkerSettlements('worker-a', signal)).rejects.toThrow('Invalid settlement response');
});

test('a response that is not a list is rejected', async () => {
  respond({ rows: [] });
  await expect(readWorkerSettlements('worker-a', signal)).rejects.toThrow('Invalid settlement response');
});

test('a Worker without access is refused rather than shown an empty list', async () => {
  respond({ code: '42501', message: 'permission denied' }, false, 403);
  await expect(readWorkerSettlements('worker-a', signal)).rejects.toBeInstanceOf(WorkflowError);
});
