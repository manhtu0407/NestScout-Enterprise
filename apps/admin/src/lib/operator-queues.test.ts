import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdminClient } from './client';
import { loadCaseHistory, loadQueue, queueSize, type Queue } from './operator-queues.ts';
import { ReadError } from './data.ts';

const signal = new AbortController().signal;
const at = '2026-12-31T17:05:00Z';

function backend(data: unknown, status = 200, code?: string) {
  const calls: unknown[] = [];
  const client = { rpc(name: string, args?: unknown) {
    calls.push([name, args]);
    return {
      select(fields: string) { calls.push(fields); return this; },
      async abortSignal(input: AbortSignal) {
        assert.equal(input, signal);
        return { data, status, error: code ? { code } : null };
      },
    };
  } } as unknown as AdminClient;
  return { calls, client };
}

async function single(name: Queue, row: unknown) {
  const { client, calls } = backend([row]);
  const result = await loadQueue(client, name, signal);
  assert.deepEqual(calls[0], [name, undefined]);
  assert.ok(Array.isArray(result) && result[0]);
  return result[0];
}

test('optional operator access, empty results and invalid sessions are distinct', async () => {
  const read = (status: number, code?: string) => loadQueue(backend([], status, code).client, 'operator_finance_exceptions', signal);
  assert.deepEqual(await read(200), []);
  assert.equal(await read(403, '42501'), 'restricted');
  assert.equal(await read(404, 'PGRST202'), 'unavailable');
  await assert.rejects(read(401, 'PGRST301'), error => error instanceof ReadError && error.denied);
  await assert.rejects(read(500, 'timeout'), error => error instanceof ReadError && !error.denied);
});

test('payouts reconcile fee and net and reject unsafe or negative amounts', async () => {
  const row = { payout_id: 'p', settlement_id: 's', job_id: 'j', status: 'approved', gross_minor: 100000,
    amount_minor: 95000, fee_minor: 5000, requested_by_me: false, created_at: at };
  const payout = await single('operator_pending_worker_payouts', row);
  assert.equal(payout.status, '95.000 ₫');
  assert.equal(payout.fields['Phí'], '5.000 ₫');
  for (const fee_minor of [4000, -1, NaN, 5000.1, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(single('operator_pending_worker_payouts', { ...row, fee_minor }), ReadError);
  }
});

test('settlements use server hold state and deduct clawbacks before fees', async () => {
  const row = { settlement_id: 's', job_id: 'j', eligible_at: at, closed_at: at, payout_enabled: true,
    open_case: false, hold_elapsed: false, agreed_minor: 90000, clawback_minor: 10000 };
  const read = (changes: object) => single('operator_payable_settlements', { ...row, ...changes });
  assert.equal((await read({})).status, '80.000 ₫ trước phí');
  assert.equal((await read({})).title, 'Đang giữ tiền');
  assert.equal((await read({ eligible_at: null, hold_elapsed: null })).title, 'Chưa cấu hình thời gian giữ tiền');
  assert.equal((await read({ open_case: true })).title, 'Còn hồ sơ chưa xử lý');
  assert.equal((await read({ payout_enabled: false })).title, 'Chưa bật chi trả');
  assert.equal((await read({ clawback_minor: 92000 })).status, '0 ₫ trước phí');
});

test('finance exceptions retain refund type and linked payment', async () => {
  const row = { kind: 'refund_failed', subject_id: 'r', amount_minor: 3000, intent_id: 'i', status: 'failed', created_at: at };
  const result = await single('operator_finance_exceptions', row);
  assert.equal(result.title, 'Hoàn tiền thất bại');
  assert.equal(result.fields['Mã thanh toán'], 'i');
  await assert.rejects(single('operator_finance_exceptions', { ...row, kind: 'other' }), ReadError);
});

test('case ownership is consistent and history omits private event details', async () => {
  const row = { kind: 'aftercare', case_id: 'c', job_id: 'j', job_stage: 'completed', claimed_by_me: true,
    claimed_by_other: false, claim_expires_at: at, opened_at: at, escalated_at: null };
  assert.equal((await single('operator_open_service_cases', row)).status, 'Bạn đang xử lý');
  await assert.rejects(single('operator_open_service_cases', { ...row, claimed_by_other: true }), ReadError);
  const { calls, client } = backend([{ event: 'opened', created_at: at }]);
  const events = await loadCaseHistory(client, 'c', signal);
  assert.deepEqual(calls, [['operator_case_audit', { p_case_id: 'c' }], 'event,created_at']);
  assert.ok(Array.isArray(events) && events[0]?.title === 'Mở hồ sơ');
});

test('escalations only link to a valid request and exclude location and notes', async () => {
  const row = { escalation_id: 'e', job_id: 'j', job_stage: null, request_id: '12345678-1234-1234-1234-123456789abc',
    status: 'open', review_state: 'unclaimed', created_at: at, takeover_count: 0, review_expires_at: null, location: 'private', note: 'private' };
  const result = await single('operator_escalation_queue', row);
  assert.equal(result.request, row.request_id);
  assert.ok(!JSON.stringify(result).includes('private'));
  await assert.rejects(single('operator_escalation_queue', { ...row, request_id: '../' }), ReadError);
});

test('pinned counts request only identifiers and distinguish caps, missing access and invalid sessions', async () => {
  const queue = 'operator_escalation_queue';
  const { client, calls } = backend(Array.from({ length: 100 }, () => ({})));
  assert.equal(await queueSize(client, queue, signal), '100+');
  assert.deepEqual(calls, [[queue, undefined], 'escalation_id']);
  const count = (status: number, code?: string) => queueSize(backend([], status, code).client, queue, signal);
  assert.equal(await count(200), '0');
  assert.equal(await count(403, '42501'), 'restricted');
  assert.equal(await count(404, 'PGRST202'), 'unavailable');
  await assert.rejects(count(401, 'PGRST301'), (error: unknown) => error instanceof ReadError && error.denied);
  await assert.rejects(count(500, 'unknown'), (error: unknown) => error instanceof ReadError && !error.denied);
});
