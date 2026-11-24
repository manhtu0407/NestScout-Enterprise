import assert from 'node:assert/strict';
import test from 'node:test';
import { testCounts } from './collect-test-evidence.mjs';

test('evidence counts distinguish missing summaries and skipped tests', () => {
  assert.deepEqual(testCounts('ℹ tests 3\nℹ pass 2\nℹ fail 0\nℹ skipped 1\n'), { tests: 3, passed: 2, failed: 0, skipped: 1 });
  assert.deepEqual(testCounts('no summary'), { tests: null, passed: null, failed: null, skipped: null });
});
