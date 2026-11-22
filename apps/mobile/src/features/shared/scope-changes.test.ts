import { authenticatedRequest } from '@/lib/authenticated-rest';

import { readScopeChanges } from './scope-changes';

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

test('keeps an unknown price basis visible but unverified', async () => {
  const row = { ...scopeChange, basis: 'production_catalog' };
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => [row] } as Response);
  await expect(readScopeChanges('user-1', [jobId], signal)).resolves.toEqual([{ ...row, productionPriceVerified: false }]);
});
