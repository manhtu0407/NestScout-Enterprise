import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdminClient } from './client';
import { findCashRefund, loadDebtCollections, loadFinanceSummary, loadJourneys, postCashRefund, ReadError, verifyAuthenticatorCode } from './data.ts';

type Result = { data: unknown; error: { code: string } | null; status: number };
const missing: Result = { data: null, error: { code: 'PGRST202' }, status: 404 };
const rows: Result = { data: [{ id: 'request' }], error: null, status: 200 };

function backend(results: Record<string, Result>) {
  const calls: [string, Record<string, unknown>][] = [];
  const client = { rpc: (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    return { abortSignal: async () => results[name] };
  } } as unknown as AdminClient;
  return { calls, load: (reference = '') => loadJourneys(client, 'all', null, 0, new AbortController().signal, { from: '', to: '' }, reference) };
}

test('journeys use the reference-aware read when the backend provides it', async () => {
  const { calls, load } = backend({ admin_journeys_with_references: rows });
  assert.deepEqual(await load('NS-AAAA-BBBB-CCCC'), rows.data);
  assert.deepEqual(calls, [['admin_journeys_with_references', { p_status: 'all', p_offset: 0, p_reference: 'NS-AAAA-BBBB-CCCC' }]]);
});

test('a backend without order references lists journeys but never answers a reference search', async () => {
  const listed = backend({ admin_journeys_with_references: missing, admin_journeys: rows });
  assert.deepEqual(await listed.load(), rows.data);
  assert.deepEqual(listed.calls.map(([name]) => name), ['admin_journeys_with_references', 'admin_journeys']);

  const searched = backend({ admin_journeys_with_references: missing, admin_journeys: rows });
  assert.equal(await searched.load('NS-AAAA-BBBB-CCCC'), null);
  assert.equal(searched.calls.length, 1);
});

test('a denied or failed journey read is not retried on the older read', async () => {
  for (const [code, status, denied] of [['42501', 403, true], ['XX000', 500, false]] as const) {
    const { calls, load } = backend({ admin_journeys_with_references: { data: null, error: { code }, status }, admin_journeys: rows });
    await assert.rejects(load(), (error: unknown) => error instanceof ReadError && error.denied === denied);
    assert.equal(calls.length, 1);
  }
});

function financeClient(results: Record<string, Result>) {
  return { rpc: (name: string) => ({ abortSignal: async () => results[name] }) } as unknown as AdminClient;
}

test('an administrator without reconciliation rights keeps the summary and loses only the ledger tools', async () => {
  const signal = new AbortController().signal;
  const denied: Result = { data: null, error: { code: '42501' }, status: 403 };
  const client = financeClient({ admin_finance_summary: { data: { gmv: '0' }, error: null, status: 200 }, admin_finance_debt_collections: denied });
  const level = (currentLevel: string, nextLevel: string) => Object.assign(client, { auth: { mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel, nextLevel } }) } } });
  assert.deepEqual(await loadFinanceSummary(client, false, signal), { gmv: '0' });
  assert.deepEqual(await loadDebtCollections(level('aal1', 'aal2'), signal), { access: 'code_required', items: [] });
  assert.deepEqual(await loadDebtCollections(level('aal1', 'aal1'), signal), { access: 'restricted', items: [] });
  assert.deepEqual(await loadDebtCollections(level('aal2', 'aal2'), signal), { access: 'restricted', items: [] });
  assert.deepEqual(await loadDebtCollections(financeClient({ admin_finance_debt_collections: missing }), signal), { access: 'unavailable', items: [] });
  await assert.rejects(loadFinanceSummary(financeClient({ admin_finance_summary: denied }), false, signal), (error: unknown) => error instanceof ReadError && error.denied);
  assert.equal(await loadFinanceSummary(financeClient({ admin_finance_summary: missing }), false, signal), null);
});

test('a cash refund is offered only for the exact order code and its settled cash basis', async () => {
  const journeys: Result = { data: [{ id: 'r', order_reference: 'NS-AAAA-BBBB-CCCC', job_id: 'job' }], error: null, status: 200 };
  const basis = { commission: '90000', discount: '0', labour: '600000', payable: '1000000' };
  const settled = financeClient({ admin_journeys_with_references: journeys, admin_finance_cash_refund_basis: { data: basis, error: null, status: 200 } });
  assert.deepEqual(await findCashRefund(settled, 'ns-aaaa-bbbb-cccc'), { job: 'job', ...basis });
  assert.equal(await findCashRefund(settled, 'NS-AAAA'), null);
  assert.equal(await findCashRefund(financeClient({ admin_journeys_with_references: journeys, admin_finance_cash_refund_basis: { data: null, error: null, status: 200 } }), 'NS-AAAA-BBBB-CCCC'), null);
});

test('only a verified authenticator with an accepted code opens the money tools', async () => {
  const client = (totp: object[], error: object | null) => ({ auth: { mfa: { listFactors: async () => ({ data: { totp } }), challengeAndVerify: async () => ({ error }) } } }) as unknown as AdminClient;
  assert.equal(await verifyAuthenticatorCode(client([{ id: 'f', status: 'verified' }], null), '123456'), 'verified');
  assert.equal(await verifyAuthenticatorCode(client([{ id: 'f', status: 'verified' }], {}), '123456'), 'rejected');
  assert.equal(await verifyAuthenticatorCode(client([{ id: 'f', status: 'unverified' }], null), '123456'), 'no_factor');
});

test('a refused cash refund is reported as a failure', async () => {
  const client = (result: object) => ({ functions: { invoke: async () => result } }) as unknown as AdminClient;
  assert.equal(await postCashRefund(client({ data: { refund: '1', returned: '15000' }, error: null }), 'job', '100000', '100000', 'Hoàn'), '15000');
  await assert.rejects(postCashRefund(client({ data: null, error: new Error('409') }), 'job', '1', '1', 'Hoàn'), ReadError);
});
