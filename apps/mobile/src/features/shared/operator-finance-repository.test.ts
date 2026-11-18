import {
  approveServiceRefund, approveWorkerPayout, readFinanceExceptions, readPayableSettlements, readPendingWorkerPayouts, requestWorkerPayout,
} from './operator-finance-repository';
import { WorkflowError } from './workflow-error';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

const id = '11111111-1111-4111-8111-111111111111';
const job = '44444444-4444-4444-8444-444444444444';
const key = '33333333-3333-4333-8333-333333333333';
const signal = new AbortController().signal;

function respond(body: unknown, ok = true, status = 200) {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok, status, json: async () => body } as Response);
}

function sentBody(index = 0): Record<string, unknown> {
  return JSON.parse(String(jest.mocked(global.fetch).mock.calls[index]?.[1]?.body));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'operator-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

const exception = (overrides: Record<string, unknown> = {}) => ({
  kind: 'refund_requested', subject_id: id, intent_id: job, amount_minor: 50000, status: 'requested', created_at: '2026-11-13T09:00:00.000Z', ...overrides,
});

const payout = (overrides: Record<string, unknown> = {}) => ({
  payout_id: id, settlement_id: job, job_id: job, status: 'requested', gross_minor: 300000, fee_minor: 30000, amount_minor: 270000, requested_by_me: false,
  created_at: '2026-11-13T09:00:00.000Z', ...overrides,
});

const payable = (overrides: Record<string, unknown> = {}) => ({
  settlement_id: id, job_id: job, agreed_minor: 300000, clawback_minor: 0, closed_at: '2026-11-10T09:00:00.000Z', eligible_at: '2026-11-12T09:00:00.000Z',
  hold_elapsed: true, open_case: false, payout_enabled: true, ...overrides,
});

test('finance exceptions are read through the operator function and mapped', async () => {
  respond([exception(), exception({ kind: 'unmatched_payment', intent_id: null, status: 'unmatched' })]);
  await expect(readFinanceExceptions('operator-a', signal)).resolves.toEqual([
    { kind: 'refund_requested', subjectId: id, intentId: job, amountMinor: 50000, status: 'requested', createdAt: '2026-11-13T09:00:00.000Z' },
    { kind: 'unmatched_payment', subjectId: id, intentId: null, amountMinor: 50000, status: 'unmatched', createdAt: '2026-11-13T09:00:00.000Z' },
  ]);
  expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:54321/rest/v1/rpc/operator_finance_exceptions', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer token-a' }) }));
});

test('a failed balance collection is mapped instead of failing the whole finance read', async () => {
  respond([exception({ kind: 'balance_failed', intent_id: null, amount_minor: 120000, status: 'balance_failed' }), exception()]);
  await expect(readFinanceExceptions('operator-a', signal)).resolves.toEqual([
    { kind: 'balance_failed', subjectId: id, intentId: null, amountMinor: 120000, status: 'balance_failed', createdAt: '2026-11-13T09:00:00.000Z' },
    { kind: 'refund_requested', subjectId: id, intentId: job, amountMinor: 50000, status: 'requested', createdAt: '2026-11-13T09:00:00.000Z' },
  ]);
});

test('a failed deposit payment is a known exception kind and does not break the desk', async () => {
  respond([exception({ kind: 'deposit_payment_failed', status: 'failure_recorded' }), exception({ kind: 'unmatched_payment', intent_id: null, status: 'unmatched' })]);
  const rows = await readFinanceExceptions('operator-a', signal);
  expect(rows.map(row => row.kind)).toEqual(['deposit_payment_failed', 'unmatched_payment']);
});

test('a refund created after a successful payout is a known exception kind', async () => {
  respond([exception({ kind: 'worker_clawback_required', status: 'requested' })]);
  const rows = await readFinanceExceptions('operator-a', signal);
  expect(rows.map(row => row.kind)).toEqual(['worker_clawback_required']);
});

test.each([
  ['a row that is not an object', 'row'],
  ['an unknown kind', exception({ kind: 'refund_succeeded' })],
  ['a negative amount', exception({ amount_minor: -1 })],
  ['a missing subject', exception({ subject_id: '' })],
  ['an invalid time', exception({ created_at: 'x' })],
  ['a non-text status', exception({ status: 3 })],
])('%s is rejected as an invalid finance row', async (_label, bad) => {
  respond([bad]);
  await expect(readFinanceExceptions('operator-a', signal)).rejects.toThrow('Invalid finance response');
});

test('pending payouts are mapped and their arithmetic must add up', async () => {
  respond([payout(), payout({ status: 'unknown', requested_by_me: true })]);
  const rows = await readPendingWorkerPayouts('operator-a', signal);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toEqual({ payoutId: id, settlementId: job, jobId: job, status: 'requested', grossMinor: 300000, feeMinor: 30000, amountMinor: 270000, requestedByMe: false, createdAt: '2026-11-13T09:00:00.000Z' });
  expect(rows[1]?.requestedByMe).toBe(true);
});

test.each([
  ['an amount that does not equal gross less fee', payout({ amount_minor: 1 })],
  ['a finished payout in the pending queue', payout({ status: 'succeeded' })],
  ['a failed payout in the pending queue', payout({ status: 'failed' })],
  ['a missing requester flag', payout({ requested_by_me: undefined })],
  ['a fractional fee', payout({ fee_minor: 0.5 })],
])('%s is rejected as an invalid payout row', async (_label, bad) => {
  respond([bad]);
  await expect(readPendingWorkerPayouts('operator-a', signal)).rejects.toThrow('Invalid payout response');
});

test('a settlement whose payout timing is not configured is mapped as not elapsed instead of failing the list', async () => {
  respond([payable({ eligible_at: null, hold_elapsed: null, payout_enabled: false })]);
  const rows = await readPayableSettlements('operator-a', signal);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ eligibleAt: null, holdElapsed: false, payoutEnabled: false });
});

test('payable settlements are mapped with their eligibility facts', async () => {
  respond([payable(), payable({ hold_elapsed: false, open_case: true, payout_enabled: false, clawback_minor: 20000 })]);
  const rows = await readPayableSettlements('operator-a', signal);
  expect(rows[0]).toEqual({ settlementId: id, jobId: job, agreedMinor: 300000, clawbackMinor: 0, closedAt: '2026-11-10T09:00:00.000Z', eligibleAt: '2026-11-12T09:00:00.000Z', holdElapsed: true, openCase: false, payoutEnabled: true });
  expect(rows[1]).toMatchObject({ holdElapsed: false, openCase: true, payoutEnabled: false, clawbackMinor: 20000 });
});

test.each([
  ['an invalid eligibility time', payable({ eligible_at: 'x' })],
  ['a missing hold flag', payable({ hold_elapsed: undefined })],
  ['a negative clawback', payable({ clawback_minor: -5 })],
  ['an invalid close time', payable({ closed_at: 'x' })],
])('%s is rejected as an invalid settlement row', async (_label, bad) => {
  respond([bad]);
  await expect(readPayableSettlements('operator-a', signal)).rejects.toThrow('Invalid settlement response');
});

test('an account without operator authority is refused rather than shown an empty queue', async () => {
  respond({ code: '42501', message: 'operator required' }, false, 403);
  await expect(readFinanceExceptions('operator-a', signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('a refund approval names the refund and needs the same refund back', async () => {
  respond({ id, status: 'approved', amount_minor: 50000 });
  await expect(approveServiceRefund('operator-a', id, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_refund_id: id });
  respond({ id: job, status: 'approved' });
  await expect(approveServiceRefund('operator-a', id, signal)).rejects.toThrow('Invalid refund response');
});

test('a refund approval by the requester is a definitive refusal', async () => {
  respond({ code: '42501', message: 'second approver required' }, false, 403);
  await expect(approveServiceRefund('operator-a', id, signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('a payout approval names the payout and needs the same payout back', async () => {
  respond({ id, status: 'approved', amount_minor: 270000 });
  await expect(approveWorkerPayout('operator-a', id, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_payout_id: id });
  respond({ id: job, status: 'approved' });
  await expect(approveWorkerPayout('operator-a', id, signal)).rejects.toThrow('Invalid payout response');
});

test('a payout request sends the keyed settlement and a trimmed note', async () => {
  respond({ id, status: 'requested', amount_minor: 270000, fee_minor: 30000, duplicate: false });
  await expect(requestWorkerPayout('operator-a', id, '  Release after acceptance ', key, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_settlement_id: id, p_key: key, p_note: 'Release after acceptance' });
});

test('a repeated payout request is accepted as a duplicate of the original', async () => {
  respond({ id, status: 'approved', amount_minor: 270000, duplicate: true });
  await expect(requestWorkerPayout('operator-a', id, 'Release', key, signal)).resolves.toBeUndefined();
});

test.each([
  ['an empty note', '  '],
  ['an overlong note', 'x'.repeat(501)],
])('a payout request with %s is refused before any request is sent', async (_label, note) => {
  await expect(requestWorkerPayout('operator-a', id, note, key, signal)).rejects.toThrow('Invalid payout request');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a payout request answer that is not a request is rejected', async () => {
  respond({ id, status: 'approved', duplicate: false });
  await expect(requestWorkerPayout('operator-a', id, 'Release', key, signal)).rejects.toThrow('Invalid payout response');
});
