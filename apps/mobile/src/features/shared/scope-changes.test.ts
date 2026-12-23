import { authenticatedRequest } from '@/lib/authenticated-rest';

import { canApproveScope, readScopeChanges } from './scope-changes';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedRequest: jest.fn() }));

const jobId = '50000000-0000-4000-8000-000000000001';
const signal = new AbortController().signal;
const scopeChange = {
  id: '60000000-0000-4000-8000-000000000001', job_id: jobId, sequence: 2,
  old_scope: 'Repair', old_amount_minor: 100000, new_scope: 'Replace', new_amount_minor: 150000,
  currency: 'VND', rationale: 'Part is damaged', basis: 'local_fixture', decision: 'pending',
};

beforeEach(() => jest.clearAllMocks());

test('reads fixture scope basis and leaves production pricing unverified', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [scopeChange] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).resolves.toEqual([{ ...scopeChange, productionPriceVerified: false }]);
  expect(authenticatedRequest).toHaveBeenCalledWith(
    'user-1',
    expect.stringContaining('basis'),
    { signal },
  );
});

test.each([
  ['a missing basis', { ...scopeChange, basis: undefined }],
])('rejects %s instead of treating it as verified production pricing', async (_label, row) => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [row] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).rejects.toThrow('Invalid scope changes');
});

const itemized = { ...scopeChange, basis: 'worker_itemized', labour_minor: 100000, new_amount_minor: 150000, materials: [
  { position: 2, name: 'Keo', quantity: 1, unit_price_minor: 20000, amount_minor: 20000, receipt_path: null },
  { position: 1, name: 'Ống nước', quantity: 3, unit_price_minor: 10000, amount_minor: 30000, receipt_path: 'worker/change/a.jpg' },
] };

test('itemized terms arrive in order and can be approved, while other unverified prices cannot', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [itemized, scopeChange] } as Response);
  const [terms, fixture] = await readScopeChanges('user-1', [jobId], signal);
  expect(terms?.materials?.map(item => item.position)).toEqual([1, 2]);
  expect([terms, fixture].map(change => change && canApproveScope(change))).toEqual([true, false]);
});

test('itemized terms whose lines do not add up to the total are refused', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [{ ...itemized, new_amount_minor: 160000 }] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).rejects.toThrow('Invalid scope changes');
});

test('a server without material records still serves earlier scope changes', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValueOnce({ ok: false, status: 400 } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => [scopeChange] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).resolves.toHaveLength(1);
  expect(jest.mocked(authenticatedRequest).mock.calls[1]?.[1]).not.toContain('materials');
});

test('keeps an unknown price basis visible but unverified', async () => {
  const row = { ...scopeChange, basis: 'production_catalog' };
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [row] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).resolves.toEqual([{ ...row, productionPriceVerified: false }]);
});
