import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canDecideConduct, isQualityReview } from './quality.ts';

const empty = { appeals: [], workers: [], low_ratings: [], customers: [], months: [], unsettled: [] };
const worker = { worker_id: 'w', display_name: null, points: 3, paused_until: null, review_required: false, events: [] };

test('points are kept only after an appeal and a settled decision is final', () => {
  assert.deepEqual(canDecideConduct({ points: 1, state: 'active' }), ['voided']);
  assert.deepEqual(canDecideConduct({ points: 2, state: 'appealed' }), ['voided', 'kept']);
  for (const state of ['voided', 'kept']) assert.deepEqual(canDecideConduct({ points: 2, state }), []);
  assert.deepEqual(canDecideConduct({ points: 0, state: 'active' }), []);
});

test('a quality review with a missing list or a malformed row is rejected', () => {
  assert.equal(isQualityReview(empty), true);
  assert.equal(isQualityReview({ ...empty, workers: [worker] }), true);
  assert.equal(isQualityReview({ ...empty, workers: [{ ...worker, events: null }] }), false);
  assert.equal(isQualityReview({ ...empty, workers: [{ ...worker, points: '3' }] }), false);
  assert.equal(isQualityReview({ ...empty, unsettled: undefined }), false);
  assert.equal(isQualityReview(null), false);
});
