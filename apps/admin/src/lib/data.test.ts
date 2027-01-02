import { moneyShare, supportProgress } from './chart-share.ts';
import { workerGroups } from './worker-groups.ts';
import { chartLimit, dailyRequests, dayCenter, loadDailyRequests, trendPath } from './daily-requests.ts';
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

test('Daily requests use Vietnam midnight and include zero days in the trailing average', () => {
  const now = Date.parse('2026-12-31T17:05:00Z');
  const points = dailyRequests(['2026-12-31T17:00:00Z', '2026-12-31T16:59:59Z'], now, 7);
  assert.deepEqual(points.slice(-3), [
    { date: '30/12', count: 0, average: 0 },
    { date: '31/12', count: 1, average: 1 / 3 },
    { date: '01/01', count: 1, average: 2 / 3 },
  ]);
});

test('A truncated page never plots a partial day or missing history as zero', () => {
  const points = dailyRequests(Array(26).fill('2026-12-29T05:00:00Z'), Date.parse('2027-01-01T03:00:00Z'), 14);
  assert.deepEqual(points.slice(-4).map(point => [point.count, point.average]), [[null, null], [0, null], [0, null], [0, 0]]);
});

test('Worker breakdown counts each visible row once, including incomplete profiles', () => {
  const rows = [{ area: ' Huế ', trade: 'Điện' }, { area: 'Huế', trade: null }, { area: null, trade: 'Điện' }];
  assert.deepEqual(workerGroups(rows, 'trade'), [['Điện', 2], ['Chưa cập nhật', 1]]);
  assert.deepEqual(workerGroups(rows, 'area'), [['Huế', 2], ['Chưa cập nhật', 1]]);
  assert.deepEqual(workerGroups([], 'trade'), []);
});

test('Financial charts distinguish zero activity from zero share and preserve large amounts', () => {
  assert.equal(moneyShare(BigInt(0), BigInt(0)), undefined);
  assert.equal(moneyShare(BigInt(-1), BigInt(3)), undefined);
  assert.equal(moneyShare(BigInt(0), BigInt(1)), 0);
  assert.equal(moneyShare(BigInt(1), BigInt(0)), 1);
  const amount = BigInt('9007199254740993');
  assert.equal(moneyShare(amount, amount * BigInt(3)), 0.25);
});

test('Trend passes through bar centers without flattening a steady slope', () => {
  const path = trendPath([0, 3, 6, 9]);
  const coordinates = path.slice(1).split(/[ ,C]+/).map(Number);
  assert.deepEqual(coordinates.filter((_, i) => i % 2 === 1), [0,1,2,3,4,5,6,7,8,9]);
});

test('Trend stays within adjacent readings, respects plateaus and breaks at missing days', () => {
  const values = [0, 0, 1, 1, 0, null, 1, 3, 5, 4, 2, 0];
  const path = trendPath(values);
  assert.equal(path.split('M').length - 1, 2);
  const segments = [...path.matchAll(/C([^CM]+)/g)];
  let index = 0;
  values.forEach((value, i) => {
    const previous = values[i - 1];
    if (value == null || previous == null) return;
    const segment = segments[index++]?.[1]?.trim().split(/[ ,]+/).map(Number);
    assert.ok(segment);
    assert.equal(segment[4], dayCenter(i, values.length));
    assert.equal(segment[5], value);
    for (const y of [segment[1], segment[3]]) {
      assert.ok(y !== undefined && y >= Math.min(value, previous) && y <= Math.max(value, previous));
    }
  });
  assert.equal(index, segments.length);
});

test('the 30-day chart includes previous days and counts each paginated request once', async () => {
  const at = '2026-12-31T17:05:00Z';
  const older = '2026-12-01T11:00:00Z';
  const items = Array.from({ length: 27 }, (_, i) => ({ id: String(i), created_at: i === 26 ? older : at }));
  const offsets: number[] = [];
  const client = { rpc(name: string, filters: { p_offset: number; p_from: string; p_to: string }) {
    assert.equal(name, 'admin_journeys_with_references');
    assert.equal(filters.p_from, '2026-12-01');
    assert.equal(filters.p_to, '2027-01-01');
    offsets.push(filters.p_offset);
    return { abortSignal: async () => ({ data: items.slice(filters.p_offset, filters.p_offset + 26), error: null }) };
  } } as unknown as AdminClient;
  const points = await loadDailyRequests(client, new AbortController().signal, Date.parse(at));
  assert.deepEqual(offsets, [0, 25]);
  assert.equal(points[0]?.average, 1 / 3);
  assert.equal(points.at(-1)?.count, 26);
  for (const period of [7, 14, 30]) {
    assert.deepEqual(points.slice(-period), dailyRequests(items.map(item => item.created_at), Date.parse(at), period, items.length));
  }
});

test('a busy day at the chart limit remains unknown and offset shifts cannot double-count orders', async () => {
  const created_at = '2027-01-01T00:05:00Z';
  const now = Date.parse(created_at);
  let shift = false;
  const client = { rpc(_name: string, filters: { p_offset: number }) {
    assert.ok(filters.p_offset < chartLimit);
    const data = Array.from({ length: 26 }, (_, i) => ({
      id: String(filters.p_offset + i + (shift && filters.p_offset ? 1 : 0)), created_at,
    }));
    return { abortSignal: async () => ({ data, error: null }) };
  } } as unknown as AdminClient;
  const signal = new AbortController().signal;
  const points = await loadDailyRequests(client, signal, now);
  assert.equal(points.at(-1)?.count, null);
  assert.equal(points.at(-1)?.average, null);
  shift = true;
  await assert.rejects(loadDailyRequests(client, signal, now), ReadError);
});

test('Support completion counts all decisions and excludes requests without a known state', () => {
  const rows = ['accepted', 'revision_requested', 'resolved', 'declined', 'escalated', 'open', 'reviewing', null].map(status => ({ status }));
  assert.deepEqual(supportProgress(rows), { done: 4, pending: 3, unknown: 1, share: 4 / 7 });
  assert.deepEqual(supportProgress([{ status: null }]), { done: 0, pending: 0, unknown: 1, share: undefined });
});
