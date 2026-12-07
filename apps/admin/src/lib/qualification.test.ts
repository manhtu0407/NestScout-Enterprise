import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decisionVersion, decisionsFor, isQualificationDetail, isQualificationPage, isQualificationRows, needsReason } from './qualification.ts';

test('only a pending application can be decided, an approved worker suspended and a suspended worker reinstated or corrected', () => {
  assert.deepEqual(decisionsFor('pending_review'), ['approve', 'reject', 'request_correction']);
  assert.deepEqual(decisionsFor('approved'), ['suspend']);
  assert.deepEqual(decisionsFor('suspended'), ['reinstate', 'request_correction']);
  for (const status of ['incomplete', 'rejected'] as const) assert.deepEqual(decisionsFor(status), []);
});

test('a pending decision is bound to the submitted version and every non-approval needs a reason', () => {
  assert.equal(decisionVersion({ status: 'pending_review', profile_version: 5, submitted_version: 4 }), 4);
  assert.equal(decisionVersion({ status: 'approved', profile_version: 5, submitted_version: 4 }), 5);
  assert.equal(needsReason('approve'), false);
  for (const decision of ['reject', 'request_correction', 'suspend', 'reinstate'] as const) assert.equal(needsReason(decision), true);
});

test('malformed qualification responses are rejected', () => {
  assert.equal(isQualificationRows([{ worker_id: 'w', status: 'approved' }]), true);
  assert.equal(isQualificationRows([{ worker_id: 'w', status: 'owner' }]), false);
  assert.equal(isQualificationRows(null), false);
  assert.equal(isQualificationPage({ total: 51, next_offset: 50, items: [{ worker_id: 'w', status: 'approved' }] }), true);
  assert.equal(isQualificationPage({ total: 1, next_offset: null, items: [] }), true);
  assert.equal(isQualificationPage({ total: 1, items: [] }), false);
  assert.equal(isQualificationPage([{ worker_id: 'w', status: 'approved' }]), false);
  assert.equal(isQualificationDetail({ worker_id: 'w', status: 'approved', profile_version: 1, documents: [], certificates: [], history: [] }), true);
  assert.equal(isQualificationDetail({ worker_id: 'w', status: 'approved', profile_version: 1 }), false);
});
