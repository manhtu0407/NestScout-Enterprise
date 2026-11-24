import assert from 'node:assert/strict';
import test from 'node:test';
import { testCounts, testEnvironment } from './collect-test-evidence.mjs';

test('evidence counts distinguish missing summaries and skipped tests', () => {
  assert.deepEqual(testCounts('ℹ tests 3\nℹ pass 2\nℹ fail 0\nℹ skipped 1\n'), { tests: 3, passed: 2, failed: 0, skipped: 1 });
  assert.deepEqual(testCounts('no summary'), { tests: null, passed: null, failed: null, skipped: null });
});

test('the evidence subprocess does not inherit credential-shaped variables', () => {
  const env = testEnvironment({ PATH: 'safe', GH_TOKEN: 'hidden', CUSTOM_PASSWORD: 'hidden', SUPABASE_URL: 'hidden', API_KEY: 'hidden' });
  assert.equal(env.PATH, 'safe');
  for (const name of ['GH_TOKEN', 'CUSTOM_PASSWORD', 'SUPABASE_URL', 'API_KEY']) assert.equal(env[name], undefined);
});
