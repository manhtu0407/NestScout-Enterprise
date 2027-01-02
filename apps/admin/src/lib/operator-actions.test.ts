import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AdminClient } from './client';
import { ReadError } from './data.ts';
import { loadQueue, type OperatorAction, type Queue } from './operator-queues.ts';
import { draftError, operatorContext, submitOperation, staleMessage, unknownMessage, type Draft, type Operation } from './operator-actions.ts';

const original = process.env.NEXT_PUBLIC_ADMIN_TARGET;
beforeEach(() => { process.env.NEXT_PUBLIC_ADMIN_TARGET = 'canary'; });
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_ADMIN_TARGET;
  else process.env.NEXT_PUBLIC_ADMIN_TARGET = original;
});

const at = '2026-12-31T08:00:00Z';
const future = '2099-01-01T00:00:00Z';
const signal = new AbortController().signal;
const aftercare = { case_id: 'c', job_id: 'j', kind: 'aftercare', opened_at: at, job_stage: 'completed', claimed_by_me: true,
  claimed_by_other: false, claim_expires_at: future, escalated_at: null, reason: 'Hậu mãi' };
const dispute = { ...aftercare, kind: 'dispute', job_stage: 'submitted' };
const escalation = { escalation_id: 'e', job_id: 'j', request_id: '12345678-1234-1234-1234-123456789abc', created_at: at,
  status: 'reviewing', job_stage: 'assigned', review_state: 'mine', review_expires_at: future, takeover_count: 0 };
const payout = { payout_id: 'p', job_id: 'j', settlement_id: 's', status: 'requested', gross_minor: 100000, fee_minor: 4000,
  amount_minor: 96000, requested_by_me: false, created_at: at };
const refund = { kind: 'refund_requested', subject_id: 'r', intent_id: 'i', amount_minor: 8000, status: 'requested', created_at: at };
const settlement = { settlement_id: 's', job_id: 'j', agreed_minor: 120000, clawback_minor: 20000, closed_at: at, eligible_at: at,
  open_case: false, payout_enabled: true, hold_elapsed: true };

async function setup(source: Queue, row: object) {
  const writes: [string, unknown][] = [];
  const state = {
    rows: [row], actor: 'operator', admin: true, expires: future, result: null as unknown,
    error: null as { code: string; message: string } | null,
  };
  const client = {
    auth: { async getSession() { return { data: { session: { user: { id: state.actor } } } }; } },
    rpc(name: string, args?: unknown) {
      return {
        select() { return this; }, eq() { return this; },
        async abortSignal(input: AbortSignal) {
          assert.equal(input, signal);
          if (name === 'admin_access') return { data: state.admin };
          if (name === 'operator_access') return { data: [{ expires_at: state.expires, open_cases: 1 }] };
          if (name === source) return { data: state.rows };
          writes.push([name, args]);
          return { data: state.result, error: state.error };
        },
      };
    },
  } as unknown as AdminClient;
  const rows = await loadQueue(client, source, signal);
  assert.ok(Array.isArray(rows) && rows[0]);
  const item = rows[0];
  const op = (action: OperatorAction, fields?: Partial<Draft>): Operation => ({
    item, source, key: 'same-key', actor: 'operator', draft: { action, note: '', amount: '', workerFault: false, ...fields },
  });
  const submit = (action: OperatorAction, fields?: Partial<Draft>) => submitOperation(client, op(action, fields), signal);
  return { state, client, item, submit, writes, op };
}

test('Canary only, admin and operator grants and the same session are required for writes', async () => {
  const { state, client, submit, writes } = await setup('operator_pending_worker_payouts', payout);
  process.env.NEXT_PUBLIC_ADMIN_TARGET = 'production';
  await assert.rejects(submit('approve_payout'), /Canary/);
  await assert.rejects(operatorContext(client, 'operator_pending_worker_payouts', 'p', signal), /Canary/);
  process.env.NEXT_PUBLIC_ADMIN_TARGET = 'canary';
  state.admin = false;
  await assert.rejects(submit('approve_payout'), ReadError);
  state.admin = true;
  state.expires = at;
  await assert.rejects(submit('approve_payout'), /quyền điều phối/);
  state.expires = future;
  state.actor = 'other';
  await assert.rejects(submit('approve_payout'), ReadError);
  assert.deepEqual(writes, []);
});

test('case claim, senior escalation, release and expiry follow the server lease', async () => {
  const open = await setup('operator_open_service_cases', { ...aftercare, claimed_by_me: false, claim_expires_at: null });
  assert.deepEqual(open.item.actions, ['claim']);
  assert.equal((await operatorContext(open.client, 'operator_open_service_cases', 'c', signal)).description, 'Hậu mãi');
  open.state.result = { case_id: 'c', claimed_until: future };
  await open.submit('claim');
  assert.deepEqual(open.writes, [['operator_claim_service_case', { p_case_id: 'c', p_key: 'same-key' }]]);
  const held = await setup('operator_open_service_cases', { ...aftercare, claimed_by_me: false, claimed_by_other: true });
  assert.deepEqual(held.item.actions, []);
  const expired = await setup('operator_open_service_cases', { ...aftercare, claim_expires_at: at });
  await assert.rejects(expired.submit('release'), { message: staleMessage });
  assert.equal(expired.writes.length, 0);
  const mine = await setup('operator_open_service_cases', aftercare);
  await assert.rejects(mine.submit('escalate', { note: 'x'.repeat(501) }));
  mine.state.result = { case_id: 'c', escalated: true };
  await mine.submit('escalate', { note: ' kiểm tra ' });
  assert.deepEqual(mine.writes[0], ['operator_escalate_service_case', { p_case_id: 'c', p_key: 'same-key', p_note: 'kiểm tra' }]);
  const senior = await setup('operator_open_service_cases', { ...aftercare, escalated_at: at });
  assert.ok(!senior.item.actions.includes('escalate'));
  senior.state.result = false;
  await assert.rejects(senior.submit('release'), { message: staleMessage });
  senior.state.result = true;
  await senior.submit('release');
  assert.deepEqual(senior.writes[1], ['operator_release_service_case', { p_case_id: 'c' }]);
});

test('dispute discounts and warranty refunds never cross fields or outcomes', async () => {
  for (const action of ['accepted', 'revision_requested', 'resolved', 'declined'] as const) {
    const warranty = action === 'resolved' || action === 'declined';
    const testCase = await setup('operator_open_service_cases', warranty ? aftercare : dispute);
    const money = action === 'resolved' || action === 'accepted';
    const note = 'ghi nhận';
    testCase.state.result = { case_id: 'c', outcome: action, adjustment_minor: action === 'accepted' ? 12000 : 0,
      refund_id: action === 'resolved' ? 'r' : null };
    await assert.rejects(testCase.submit(warranty ? 'accepted' : 'resolved', { note }));
    await assert.rejects(testCase.submit(action, { note: ' ' }));
    await assert.rejects(testCase.submit(action, { note: 'x'.repeat(2001) }));
    if (action !== 'resolved') await assert.rejects(testCase.submit(action, { note, workerFault: true }));
    if (!money) await assert.rejects(testCase.submit(action, { note, amount: '1' }));
    for (const amount of ['-1', '1.5', '1e3', '1234567890123']) {
      assert.ok(draftError(testCase.item, testCase.op(action, { note, amount }).draft));
    }
    await testCase.submit(action, { note: ' ' + note, amount: money ? '12000' : '', workerFault: action === 'resolved' });
    assert.deepEqual(testCase.writes, [['operator_resolve_service_case', {
      p_case_id: 'c', p_key: 'same-key', p_outcome: action, p_note: note,
      p_refund_minor: action === 'resolved' ? 12000 : 0, p_adjustment_minor: action === 'accepted' ? 12000 : 0,
      ...(action === 'resolved' ? { p_worker_fault: true } : {}),
    }]]);
  }
});

test('only the current reviewer can resolve an escalation and stale cases allow takeover', async () => {
  for (const state of ['unclaimed', 'held', 'stale', 'mine']) {
    const entry = await setup('operator_escalation_queue', { ...escalation, review_state: state, status: state === 'unclaimed' ? 'open' : 'reviewing' });
    if (state === 'held') assert.deepEqual(entry.item.actions, []);
    else if (state === 'mine') {
      for (const action of ['proceed', 'replace_worker', 'dismiss'] as const) {
        entry.state.result = { outcome: 'resolved', resolution: action };
        await entry.submit(action);
        assert.deepEqual(entry.writes.at(-1), ['resolve_service_escalation', { p_escalation_id: 'e', p_key: 'same-key', p_resolution: action, p_note: '' }]);
      }
    } else {
      entry.state.result = { outcome: state === 'stale' ? 'taken_over' : 'reviewing' };
      await entry.submit(state === 'stale' ? 'takeover' : 'review');
      assert.deepEqual(entry.writes[0], ['review_service_escalation', { p_escalation_id: 'e', p_key: 'same-key' }]);
    }
  }
});

test('only eligible settlements can request payment and the server calculates fees', async () => {
  for (const change of [{ open_case: true }, { hold_elapsed: false }, { eligible_at: null }, { payout_enabled: false }, { clawback_minor: 120000 }]) {
    const blocked = await setup('operator_payable_settlements', { ...settlement, ...change });
    assert.deepEqual(blocked.item.actions, []);
  }
  const entry = await setup('operator_payable_settlements', settlement);
  entry.state.result = { status: 'requested', id: 'p', amount_minor: 96000, fee_minor: 4000 };
  await assert.rejects(entry.submit('request_payout', { note: '' }));
  await entry.submit('request_payout', { note: ' chi trả ' });
  assert.deepEqual(entry.writes, [['operator_request_worker_payout', { p_settlement_id: 's', p_key: 'same-key', p_note: 'chi trả' }]]);
});

test('financial approvals reject self, changed terms, stale requests and unconfirmed receipts', async () => {
  const self = await setup('operator_pending_worker_payouts', { ...payout, requested_by_me: true });
  await assert.rejects(self.submit('approve_payout'));
  assert.equal(self.writes.length, 0);
  const p = await setup('operator_pending_worker_payouts', payout);
  p.state.rows = [{ ...payout, fee_minor: 5000, amount_minor: 95000 }];
  await assert.rejects(p.submit('approve_payout'), { message: staleMessage });
  assert.equal(p.writes.length, 0);
  p.state.rows = [payout];
  p.state.result = { id: 'p', status: 'failed', void_reason: 'terms_changed' };
  await assert.rejects(p.submit('approve_payout'), /điều kiện quyết toán/i);
  p.state.result = { id: 'p', status: 'approved', amount_minor: 96000 };
  assert.match(await p.submit('approve_payout'), /chờ nhà cung cấp/);
  assert.deepEqual(p.writes.at(-1), ['approve_worker_payout', { p_payout_id: 'p' }]);
  const r = await setup('operator_finance_exceptions', refund);
  r.state.error = { code: '42501', message: 'second approver required' };
  await assert.rejects(r.submit('approve_refund'), /không được tự duyệt/);
  r.state.error = null;
  r.state.result = { id: 'r', status: 'approved', amount_minor: 8001 };
  await assert.rejects(r.submit('approve_refund'), { message: unknownMessage });
  r.state.result = { id: 'r', status: 'approved', amount_minor: 8000 };
  assert.match(await r.submit('approve_refund'), /chờ nhà cung cấp/);
  assert.deepEqual(r.writes.at(-1), ['approve_service_refund', { p_refund_id: 'r' }]);
  r.state.rows = [];
  await assert.rejects(r.submit('approve_refund'), { message: staleMessage });
  const done = await setup('operator_finance_exceptions', { ...refund, status: 'approved', kind: 'refund_approved' });
  assert.deepEqual(done.item.actions, []);
});

test('Inconsistent or incomplete financial receipts never confirm a user-visible success', async () => {
  const warranty = await setup('operator_open_service_cases', aftercare);
  warranty.state.result = { case_id: 'c', outcome: 'resolved', adjustment_minor: 0, refund_id: null };
  await assert.rejects(warranty.submit('resolved', { note: 'reviewed', amount: '100' }), { message: unknownMessage });
  const adjustment = await setup('operator_open_service_cases', dispute);
  adjustment.state.result = { case_id: 'c', outcome: 'accepted', adjustment_minor: 99, refund_id: null };
  await assert.rejects(adjustment.submit('accepted', { note: 'reviewed', amount: '100' }), { message: unknownMessage });
  const entry = await setup('operator_payable_settlements', settlement);
  entry.state.result = { status: 'requested', id: 'p', amount_minor: 95000, fee_minor: 4000 };
  await assert.rejects(entry.submit('request_payout', { note: 'reviewed' }), { message: unknownMessage });
  entry.state.result = { status: 'requested', id: 'p' };
  await assert.rejects(entry.submit('request_payout', { note: 'reviewed' }), { message: unknownMessage });
});
