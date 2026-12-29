import { readOrderReference, readQuotes, readRequests, submitRequest } from './service-request-repository';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

test('rejects a changed session before issuing a request', async () => {
  await expect(submitRequest('customer-b', 'key', 'Repair', new AbortController().signal)).rejects.toThrow('Session changed or unavailable');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a cancelled session lookup never starts a mutation', async () => {
  let finish: (value: unknown) => void = () => undefined;
  mockGetSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  const result = submitRequest('customer-a', 'key', 'Repair', controller.signal);
  controller.abort();
  finish({ data: { session: { user: { id: 'customer-a' }, access_token: 'token-a' } }, error: null });
  await expect(result).rejects.toThrow('Session changed or unavailable');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a submission carries the captured account token and immutable key', async () => {
  jest.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => 'request-id' } as Response);
  await expect(submitRequest('customer-a', 'operation-key', 'Repair', new AbortController().signal)).resolves.toBe('request-id');
  expect(global.fetch).toHaveBeenCalledWith(
    'http://127.0.0.1:54321/rest/v1/rpc/submit_service_request',
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer token-a' }),
      body: JSON.stringify({ p_submission_key: 'operation-key', p_description: 'Repair', p_location: '' }),
    }),
  );
});

test('a submission carries the location when one is given', async () => {
  jest.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => 'request-id' } as Response);
  await submitRequest('customer-a', 'operation-key', 'Repair', new AbortController().signal, '12 Nguyễn Huệ');
  expect(global.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    body: JSON.stringify({ p_submission_key: 'operation-key', p_description: 'Repair', p_location: '12 Nguyễn Huệ' }),
  }));
});

test('a submission carries the dispatch service when one is given', async () => {
  jest.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => 'request-id' } as Response);
  await submitRequest('customer-a', 'operation-key', 'Repair', new AbortController().signal, '12 Nguyễn Huệ', 'water');
  expect(global.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    body: JSON.stringify({ p_submission_key: 'operation-key', p_description: 'Repair', p_location: '12 Nguyễn Huệ', p_service_id: 'water' }),
  }));
});

test('the order code of a sent request is read by its id, and a missing row is an error', async () => {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: async () => [{ order_reference: 'NS-7K4M-9Q2D-3C5F' }] } as Response);
  await expect(readOrderReference('customer-a', 'request-id', new AbortController().signal)).resolves.toBe('NS-7K4M-9Q2D-3C5F');
  expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:54321/rest/v1/service_requests?select=order_reference&id=eq.request-id', expect.anything());
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: async () => [] } as unknown as Response);
  await expect(readOrderReference('customer-a', 'request-id', new AbortController().signal)).rejects.toThrow('Invalid order reference response');
});

test('a request without a location string is rejected', async () => {
  jest.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => [{ id: 'r1', description: 'x', created_at: '2026-11-02' }] } as Response);
  await expect(readRequests('customer-a', new AbortController().signal)).rejects.toThrow('Invalid request response');
});

test('rejects malformed projections instead of displaying them', async () => {
  jest.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => [{ id: 4 }] } as Response);
  await expect(readRequests('customer-a', new AbortController().signal)).rejects.toThrow('Invalid request response');
});

test('a quote without a source field is rejected and a fixture quote is accepted', async () => {
  const quote = { id: 'quote-a', request_id: 'request-a', version: 1, scope: 'Fixture', amount_minor: 100, currency: 'VND', expires_at: '2027-01-01', accepted_at: null, rejected_at: null };
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: async () => [quote] } as Response);
  await expect(readQuotes('customer-a', new AbortController().signal)).rejects.toThrow('Invalid quote response');
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: async () => [{ ...quote, basis: 'local_fixture' }] } as Response);
  await expect(readQuotes('customer-a', new AbortController().signal)).resolves.toHaveLength(1);
  const requested = String(jest.mocked(global.fetch).mock.calls[1]?.[0]);
  expect(requested).toContain('basis');
});

test('a price issued by staff is trusted only after the server confirms it is still open', async () => {
  const quote = { id: 'quote-a', request_id: 'request-a', version: 1, scope: 'Fixture', amount_minor: 100, currency: 'VND', expires_at: '2027-01-01', accepted_at: null, rejected_at: null, basis: 'staff_quote' };
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, json: async () => [quote] } as Response).mockResolvedValueOnce({ ok: true, json: async () => false } as Response);
  await expect(readQuotes('customer-a', new AbortController().signal)).resolves.toMatchObject([{ productionPriceVerified: false }]);
});
