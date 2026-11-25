import assert from 'node:assert/strict';
import test from 'node:test';
import { testCounts, testEnvironment } from './collect-test-evidence.mjs';

test('evidence counts distinguish missing summaries and skipped tests', () => {
  assert.deepEqual(testCounts('ℹ tests 3\nℹ pass 2\nℹ fail 0\nℹ skipped 1\n'), { tests: 3, passed: 2, failed: 0, skipped: 1 });
  assert.deepEqual(testCounts('no summary'), { tests: null, passed: null, failed: null, skipped: null });
});

test('the evidence subprocess does not inherit credential-shaped variables', () => {
  const env = testEnvironment({ PATH: 'safe', GH_TOKEN: 'hidden', CUSTOM_PASSWORD: 'hidden', SUPABASE_URL: 'hidden', API_KEY: 'hidden', CUSTOM_KEY: 'hidden', NODE_OPTIONS: 'hidden', npm_config_node_options: 'hidden' });
  assert.equal(env.PATH, 'safe');
  for (const name of ['GH_TOKEN', 'CUSTOM_PASSWORD', 'SUPABASE_URL', 'API_KEY', 'CUSTOM_KEY', 'NODE_OPTIONS', 'npm_config_node_options']) assert.equal(env[name], undefined);
});


test('aggregate evidence sums Node and Jest summaries and refuses an incomplete summary', () => {
  const node = 'ℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ skipped 0\n';
  assert.deepEqual(testCounts(node + node + 'Tests:       2 passed, 2 total\n'), { tests: 8, passed: 8, failed: 0, skipped: 0 });
  assert.deepEqual(testCounts('Files=2, Tests=12,  1 wallclock secs\nResult: PASS\n'), { tests: 12, passed: 12, failed: 0, skipped: 0 });
  assert.deepEqual(testCounts('Tests: 1 failed, 2 passed, 1 skipped, 4 total\n'), { tests: 4, passed: 2, failed: 1, skipped: 1 });
  assert.equal(testCounts(node + 'ℹ tests 2\nℹ pass 2\n').tests, null);
});
