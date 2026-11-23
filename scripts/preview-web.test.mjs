import assert from 'node:assert/strict';
import test from 'node:test';
import { previewEnvironment, previews } from './preview-web.mjs';

const stack = () => ({ origin: 'http://127.0.0.1:54321', key: 'sb_publishable_local' });

test('the local preview keeps its documented port', () => {
  assert.deepEqual(previews, { local: { port: 8085 }, canary: { port: 8085 } });
});

test('the local preview targets the local stack with its publishable key only', () => {
  const env = previewEnvironment('local', { PATH: 'x' }, stack);
  assert.equal(env.EXPO_PUBLIC_NESTSCOUT_TARGET, 'local');
  assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
  assert.equal(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'sb_publishable_local');
  assert.equal(env.PATH, 'x');
  assert.equal(env.BROWSER, 'none');
  assert.equal(env.CI, '1');
  assert.equal(env.EXPO_PUBLIC_KAEL_VISION_CANARY, '');
});

test('the canary Preview uses an explicit hosted origin and publishable key without touching the local stack', () => {
  const env = previewEnvironment('canary', { EXPO_PUBLIC_SUPABASE_URL: 'https://preview.example.test', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture' }, () => assert.fail('local stack must not be accessed'));
  assert.equal(env.EXPO_PUBLIC_NESTSCOUT_TARGET, 'kael-hosted-preview');
  assert.equal(env.EXPO_PUBLIC_KAEL_VISION_CANARY, 'enabled');
  for (const source of [{}, { EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' },
    { EXPO_PUBLIC_SUPABASE_URL: 'https://preview.example.test', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_x' }]) {
    assert.throws(() => previewEnvironment('canary', source, stack));
  }
});

test('the local preview refuses a key that is not publishable', () => {
  for (const key of [undefined, '', 'sb_secret_x', 'eyJhbGciOi']) {
    assert.throws(() => previewEnvironment('local', {}, () => ({ origin: 'http://127.0.0.1:54321', key })), /publishable key is unavailable/);
  }
});

test('an unknown preview is rejected', () => {
  assert.throws(() => previewEnvironment('design', {}, stack), /Unknown preview "design"/);
  assert.throws(() => previewEnvironment('toString', {}, stack), /Unknown preview "toString"/);
});
