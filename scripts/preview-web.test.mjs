import assert from 'node:assert/strict';
import test from 'node:test';
import { canary, canaryCli, parseCanaryQueryOutput, assertCanaryUrl, validateCanaryProject, previewProcessEnvironment } from './canary-environment.mjs';
import { previewEnvironment, previewPort, previews } from './preview-web.mjs';

const stack = () => ({ origin: 'http://127.0.0.1:54321', key: 'sb_publishable_local' });

test('the local preview keeps its documented port', () => {
  assert.deepEqual(previews, { local: { port: 8085 }, 'hosted-canary': { port: 8087 } });
  assert.equal(previewPort(), 8085);
  assert.equal(previewPort(undefined, 'hosted-canary'), 8087);
  assert.equal(previewPort('8086'), 8086);
  for (const port of ['0', '1023', '65536', '8085;cmd', '-1', '']) assert.throws(() => previewPort(port));
});

test('the local preview targets the local stack with its publishable key only', () => {
  const env = previewEnvironment('local', { PATH: 'x' }, stack);
  assert.equal(env.EXPO_PUBLIC_NESTSCOUT_TARGET, 'local');
  assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:54321');
  assert.equal(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'sb_publishable_local');
  assert.equal(env.PATH, 'x');
  assert.equal(env.BROWSER, 'none');
  assert.equal(env.CI, '1');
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


test('Canary identity rejects Production and altered endpoint or organization metadata', () => {
  const project = { ref: canary.ref, name: 'NestScout-Canary', organization_id: canary.organization, region: canary.region, status: 'ACTIVE_HEALTHY', database: { host: `db.${canary.ref}.supabase.co` } };
  assert.equal(validateCanaryProject(project), project);
  assert.equal(assertCanaryUrl(canary.origin + '/auth/v1', '/auth/v1'), canary.origin + '/auth/v1');
  for (const changed of [{ ref: 'axpdymbusiwxfzurfclg' }, { organization_id: 'other' }, { status: 'INACTIVE' }, { database: { host: 'production' } }]) assert.throws(() => validateCanaryProject({ ...project, ...changed }));
  for (const url of ['https://axpdymbusiwxfzurfclg.supabase.co', canary.origin + '.example.org', canary.origin + '/']) assert.throws(() => assertCanaryUrl(url));
  assert.deepEqual(previewProcessEnvironment({ PATH: 'x', SUPABASE_ACCESS_TOKEN: 'private', EXPO_PUBLIC_SUPABASE_URL: 'production', AWS_ACCESS_KEY_ID: 'private', NODE_OPTIONS: '--require malicious' }), { PATH: 'x' });
});


test('Canary SQL command tags are distinct from JSON rows and errors remain failures', () => {
  assert.deepEqual(parseCanaryQueryOutput('DELETE 3\n'), []);
  assert.deepEqual(parseCanaryQueryOutput('UPDATE 0\n'), []);
  assert.deepEqual(parseCanaryQueryOutput('[{"value": 1}]'), [{ value: 1 }]);
  for (const result of ['ERROR: denied', 'DELETE unknown', '{"error":"denied"}', '']) assert.throws(() => parseCanaryQueryOutput(result));
  assert.throws(() => canaryCli(['projects', 'api-keys', '--project-ref', 'axpdymbusiwxfzurfclg']), /Unapproved/);
  assert.throws(() => canaryCli(['projects', 'delete', '--project-ref', canary.ref]), /Unapproved/);
});
