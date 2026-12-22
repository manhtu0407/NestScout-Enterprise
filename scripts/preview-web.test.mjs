import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import test from 'node:test';
import { canary, parseCanaryQueryOutput, assertCanaryUrl, validateCanaryProject, previewProcessEnvironment, canaryKeys, validateCanaryAdminKey } from './canary-environment.mjs';
import { adminEnvironment, assertPreviewPortAvailable, previewEnvironment, previewPort } from './preview-web.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';

const configured = { NESTSCOUT_CANARY_URL: canary.origin, NESTSCOUT_CANARY_PUBLISHABLE_KEY: 'sb_publishable_canary' };

test('development Preview defaults to 8086 and rejects the reserved Production port', () => {
  assert.equal(previewPort(), 8086);
  for (const port of ['8086', '8087', '65535']) assert.equal(previewPort(port), Number(port));
  for (const port of ['0', '8081', '8085', '65536', '8086;cmd', '-1', '']) assert.throws(() => previewPort(port));
});

test('Preview selects the pinned Canary and filters inherited credentials and dotenv overrides', () => {
  const env = previewEnvironment('hosted-canary', { ...configured, PATH: 'x', EXPO_PUBLIC_SUPABASE_URL: 'production', SUPABASE_ACCESS_TOKEN: 'private' });
  assert.equal(env.EXPO_PUBLIC_NESTSCOUT_TARGET, 'hosted-canary');
  assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, canary.origin);
  assert.equal(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, configured.NESTSCOUT_CANARY_PUBLISHABLE_KEY);
  assert.equal(env.PATH, 'x');
  assert.equal(env.CI, '1');
  assert.equal(env.BROWSER, 'none');
  const opened = previewEnvironment('hosted-canary', { ...configured, PATH: 'x', BROWSER: 'other', CI: '1' }, { open: true });
  assert.equal(opened.CI, undefined);
  assert.equal(opened.BROWSER, undefined);
  assert.equal(opened.EXPO_PUBLIC_SUPABASE_URL, canary.origin);
  assert.equal(opened.EXPO_NO_DOTENV, '1');
  assert.equal(env.EXPO_NO_DOTENV, '1');
  assert.equal(env.SUPABASE_ACCESS_TOKEN, undefined);
  assert.equal(previewEnvironment('hosted-canary', { ...configured, EXPO_PUBLIC_KAEL_SYNC_CANDIDATE: '1' }).EXPO_PUBLIC_KAEL_SYNC_CANDIDATE, undefined);
  assert.equal(previewEnvironment('hosted-canary', { ...configured, NESTSCOUT_CANARY_KAEL_SYNC_CANDIDATE: '1' }).EXPO_PUBLIC_KAEL_SYNC_CANDIDATE, '1');
  for (const mode of ['local', 'production', 'design', 'toString']) assert.throws(() => previewEnvironment(mode, configured));
});

test('Canary configuration rejects missing values, Production, lookalikes and privileged credentials', () => {
  const project = { ref: canary.ref, name: 'NestScout-Canary', organization_id: canary.organization, region: canary.region, status: 'ACTIVE_HEALTHY', database: { host: 'db.' + canary.ref + '.supabase.co' } };
  assert.equal(validateCanaryProject(project), project);
  for (const changed of [{ ref: 'axpdymbusiwxfzurfclg' }, { organization_id: 'other' }, { status: 'INACTIVE' }, { database: { host: 'production' } }]) assert.throws(() => validateCanaryProject({ ...project, ...changed }));
  for (const url of [undefined, 'https://axpdymbusiwxfzurfclg.supabase.co', canary.origin + '.example.org', canary.origin + '/']) {
    assert.throws(() => canaryKeys(false, { ...configured, NESTSCOUT_CANARY_URL: url }));
  }
  for (const key of [undefined, '', 'sb_secret_x', 'eyJhbGciOi']) assert.throws(() => canaryKeys(false, { ...configured, NESTSCOUT_CANARY_PUBLISHABLE_KEY: key }));
  assert.equal(assertCanaryUrl(canary.origin + '/auth/v1', '/auth/v1'), canary.origin + '/auth/v1');
  assert.deepEqual(previewProcessEnvironment({ PATH: 'x', SUPABASE_ACCESS_TOKEN: 'private', AWS_ACCESS_KEY_ID: 'private', NODE_OPTIONS: '--require malicious' }), { PATH: 'x' });
  const admin = claims => 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature';
  const claims = { role: 'service_role', ref: canary.ref, exp: Math.floor(Date.now() / 1000) + 3600 };
  assert.equal(validateCanaryAdminKey(admin(claims)), admin(claims));
  for (const changed of [{ ref: 'axpdymbusiwxfzurfclg' }, { role: 'anon' }, { exp: 0 }]) assert.throws(() => validateCanaryAdminKey(admin({ ...claims, ...changed })));
});

test('each Admin launcher pins its own backend, port and publishable key', () => {
  const source = { ...configured, NESTSCOUT_PRODUCTION_PUBLISHABLE_KEY: 'sb_publishable_production', PATH: 'x',
    NEXT_PUBLIC_ADMIN_TARGET: 'local', NEXT_PUBLIC_ADMIN_SUPABASE_URL: 'http://127.0.0.1:1', SUPABASE_ACCESS_TOKEN: 'private' };
  for (const [mode, target, port, key] of [['admin-canary', 'canary', 8088, 'sb_publishable_canary'], ['admin-production', 'production', 8084, 'sb_publishable_production']]) {
    const launch = adminEnvironment(mode, source);
    assert.equal(launch.port, port);
    assert.equal(launch.env.NEXT_PUBLIC_ADMIN_TARGET, target);
    assert.equal(launch.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL, hostedTargets[target].origin);
    assert.equal(launch.env.NEXT_PUBLIC_ADMIN_SUPABASE_KEY, key);
    assert.equal(launch.env.PATH, 'x');
    assert.equal(launch.env.SUPABASE_ACCESS_TOKEN, undefined);
  }
  for (const key of ['', 'sb_secret_x', 'eyJhbGciOi']) {
    assert.throws(() => adminEnvironment('admin-production', { NESTSCOUT_PRODUCTION_PUBLISHABLE_KEY: key }));
  }
  for (const mode of ['admin-local', 'production', 'hosted-canary', 'toString']) assert.throws(() => adminEnvironment(mode, source));
});

test('an occupied Preview port fails instead of falling back', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    assert.ok(port >= 8086);
    await assert.rejects(assertPreviewPortAvailable(port), /unavailable/);
    await assert.rejects(async () => assertPreviewPortAvailable(8085), /reserved/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('Canary SQL command tags are distinct from JSON rows and errors remain failures', () => {
  assert.deepEqual(parseCanaryQueryOutput('DELETE 3\n'), []);
  assert.deepEqual(parseCanaryQueryOutput('UPDATE 0\n'), []);
  assert.deepEqual(parseCanaryQueryOutput('[{"value": 1}]'), [{ value: 1 }]);
  for (const result of ['ERROR: denied', 'DELETE unknown', '{"error":"denied"}', '']) assert.throws(() => parseCanaryQueryOutput(result));
});
