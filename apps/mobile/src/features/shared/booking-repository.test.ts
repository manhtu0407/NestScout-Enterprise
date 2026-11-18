import { consentToServiceDeposit, prepareServiceDeposit, readCustomerBookingStatus, readCustomerSettlementStatus, readDepositTerms } from './booking-repository';
import { WorkflowError } from './workflow-error';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

const signal = new AbortController().signal;
const hash = 'b'.repeat(64);
const key = '44444444-4444-4444-8444-444444444444';

function respond(body: unknown, status = 200) {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: status < 400, status, json: async () => body, clone() { return this; } } as unknown as Response);
}

function status(overrides: Record<string, unknown> = {}) {
  return {
    request_id: 'r1', hold_id: 'h1', hold_state: 'held', quote_version: 1, amount_minor: 600000, currency: 'VND', hold_expires_at: '2026-11-16T12:00:00.000Z',
    intent_id: null, intent_status: null, deposit_minor: null, consented_at: null, collected_minor: 0, refund_requested_minor: 0, refund_succeeded_minor: 0,
    phase: 'awaiting_deposit_terms', payment_failure_count: 0, last_payment_failure_at: null, ...overrides,
  };
}

const terms = (overrides: Record<string, unknown> = {}) => ({
  id: 'i1', status: 'awaiting_provider', amount_minor: 180000, currency: 'VND', expires_at: '2026-11-16T12:00:00.000Z', payable: false, consented: false,
  refund_terms_version: null, refund_terms: null, terms_hash: hash, ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

test('booking status rows are read through the customer RPC and validated', async () => {
  respond([status()]);
  await expect(readCustomerBookingStatus('customer-a', signal)).resolves.toHaveLength(1);
  expect(jest.mocked(global.fetch).mock.calls[0]?.[0]).toBe('http://127.0.0.1:54321/rest/v1/rpc/customer_booking_status');
  respond([status({ phase: 'paid_in_full' })]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
  respond([status({ collected_minor: -1 })]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
  respond([status({ payment_failure_count: -1 })]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
  respond([status({ payment_failure_count: 1.5 })]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
  respond([status({ last_payment_failure_at: 'not a time' })]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
  const withoutCount = Object.fromEntries(Object.entries(status()).filter(([key]) => key !== 'payment_failure_count'));
  respond([withoutCount]);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toThrow('Invalid booking status response');
});

test('a backend without the booking functions is an error, never an empty booking list', async () => {
  respond({ code: 'PGRST202' }, 404);
  await expect(readCustomerBookingStatus('customer-a', signal)).rejects.toBeInstanceOf(WorkflowError);
  respond({ code: 'PGRST202' }, 404);
  await expect(readCustomerSettlementStatus('customer-a', signal)).rejects.toBeInstanceOf(WorkflowError);
  respond({ code: '42501', message: 'x' }, 403);
  await expect(readCustomerSettlementStatus('customer-a', signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('settlement rows must state that nothing is payable', async () => {
  const row = {
    job_id: 'j1', request_id: 'r1', status: 'awaiting_balance', agreed_minor: 600000, deposit_credit_minor: 180000, balance_due_minor: 420000,
    balance_collected_minor: 0, currency: 'VND', refund_requested_minor: 0, refund_succeeded_minor: 0, payable: false,
  };
  respond([row]);
  await expect(readCustomerSettlementStatus('customer-a', signal)).resolves.toHaveLength(1);
  respond([{ ...row, payable: true }]);
  await expect(readCustomerSettlementStatus('customer-a', signal)).rejects.toThrow('Invalid settlement status response');
});

test('deposit preparation, terms and consent carry exact identifiers and reject a payable response', async () => {
  respond({ id: 'i1', payable: false });
  await expect(prepareServiceDeposit('customer-a', 'h1', signal)).resolves.toBe('i1');
  expect(JSON.parse(String(jest.mocked(global.fetch).mock.calls[0]?.[1]?.body))).toEqual({ p_hold_id: 'h1' });
  respond({ id: 'i1', payable: true });
  await expect(prepareServiceDeposit('customer-a', 'h1', signal)).rejects.toThrow('Invalid deposit response');
  respond(terms());
  await expect(readDepositTerms('customer-a', 'i1', signal)).resolves.toMatchObject({ terms_hash: hash });
  respond(terms({ consented: true }));
  await consentToServiceDeposit('customer-a', 'i1', hash, key, signal);
  expect(JSON.parse(String(jest.mocked(global.fetch).mock.calls[3]?.[1]?.body))).toEqual({ p_intent_id: 'i1', p_terms_hash: hash, p_key: key });
  respond(terms({ payable: true }));
  await expect(readDepositTerms('customer-a', 'i1', signal)).rejects.toThrow('Invalid deposit response');
  respond(terms({ terms_hash: 'short' }));
  await expect(readDepositTerms('customer-a', 'i1', signal)).rejects.toThrow('Invalid deposit response');
});
