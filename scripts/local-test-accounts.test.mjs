import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { expiredRuns, findUser, validateRun, testAccounts, withAccountLock } from './local-test-accounts.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withLocalLock } from './supabase-local.mjs';
import { expiryTaskDefinition, expiryTaskInvocation } from './test-account-expiry.mjs';
import { canary } from './canary-environment.mjs';
import { root } from './tool-path.mjs';

test('local account records reject production, mismatched ownership and expired runs', () => {
  const identity = { id: 'a'.repeat(64), branch: 'refs/heads/test', endpoints: { 'rest.http': { url: 'http://127.0.0.1:54321' } } };
  const id = randomUUID();
  const run = { id, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url,
    expires: new Date(Date.now() + 60000).toISOString(), accounts: ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: randomUUID() })) };
  assert.equal(validateRun(run, identity), run);
  assert.throws(() => validateRun({ ...run, stack: 'wrong' }, identity));
  assert.throws(() => validateRun({ ...run, accounts: run.accounts.slice(1) }, identity));
  assert.throws(() => validateRun({ ...run, expires: new Date(0).toISOString() }, identity));
  assert.throws(() => validateRun(run, { ...identity, endpoints: { 'rest.http': { url: 'https://axpdymbusiwxfzurfclg.supabase.co' } } }));
});

test('cleanup discovers only the matching run and role', () => {
  const id = randomUUID();
  const run = { id };
  const account = { role: 'worker', email: `test-${id}-worker@example.invalid` };
  const user = randomUUID();
  const database = rows => ({ query: () => JSON.stringify(rows) });
  assert.equal(findUser(database([{ id: user, owner: id, role: 'worker' }]), run, account), user);
  assert.equal(findUser(database([]), run, account), undefined);
  assert.throws(() => findUser(database([{ id: user, owner: randomUUID(), role: 'worker' }]), run, account));
  assert.throws(() => findUser(database([{ id: user, owner: id, role: 'operator' }]), run, account));
  assert.throws(() => findUser(database([{ id: user, owner: id, role: 'worker' }, { id: user, owner: id, role: 'worker' }]), run, account));
});


test('expiry sweep selects only expired records and rejects an invalid batch before cleanup', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const identity = { id: 'a'.repeat(64), branch: 'refs/heads/test', endpoints: { 'rest.http': { url: 'http://127.0.0.1:54321' } } };
  const makeRun = expires => {
    const id = randomUUID();
    return { id, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url, expires,
      accounts: ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: randomUUID() })) };
  };
  const expired = makeRun(new Date(now - 1).toISOString());
  const due = makeRun(new Date(now).toISOString());
  const active = makeRun(new Date(now + 1).toISOString());
  assert.deepEqual(expiredRuns([active, expired, due], identity, now), [expired.id, due.id]);
  assert.throws(() => expiredRuns([expired, { ...active, stack: 'different' }], identity, now));
  assert.throws(() => expiredRuns([expired], { ...identity, endpoints: { 'rest.http': { url: 'https://production.supabase.co' } } }, now));
});


test('account operations reject Production before discovery and serialize overlapping runs', async () => {
  await assert.rejects(testAccounts('create', undefined, 'production'), /Production testing is forbidden/);
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nestscout-account-lock-'));
  try {
    const order = [];
    const first = withLocalLock(async () => {
      order.push('first');
      await new Promise(resolve => setTimeout(resolve, 20));
      order.push('released');
    }, directory);
    const second = withAccountLock(() => order.push('second'), directory);
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first', 'released', 'second']);
  } finally { rmSync(directory, { recursive: true }); }
});

test('Canary records bind the exact project and expiry task identity stays scoped', () => {
  const identity = { environment: 'hosted-canary', id: canary.ref, branch: 'refs/heads/test', endpoints: { 'rest.http': { url: canary.origin } } };
  const id = randomUUID();
  const run = { id, root, stack: canary.ref, branch: identity.branch, origin: canary.origin, expires: new Date(Date.now() + 60000).toISOString(),
    accounts: ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: randomUUID() })) };
  assert.equal(validateRun(run, identity), run);
  assert.throws(() => validateRun(run, { ...identity, id: 'axpdymbusiwxfzurfclg' }));
  assert.throws(() => validateRun(run, { ...identity, endpoints: { 'rest.http': { url: 'https://axpdymbusiwxfzurfclg.supabase.co' } } }));
  const definition = expiryTaskDefinition('hosted-canary', identity.branch);
  assert.match(definition.args, /hosted-canary sweep$/);
  assert.notEqual(definition.name, expiryTaskDefinition('local', identity.branch).name);
  assert.notEqual(definition.name, expiryTaskDefinition('hosted-canary', 'another-branch').name);
  assert.throws(() => expiryTaskDefinition('production', identity.branch));
});

test('the expiry task isolates the hidden native child, both output streams and its exit status', () => {
  const script = expiryTaskInvocation('hosted-canary', 'refs/heads/test');
  assert.match(script, /Start-Process -FilePath/);
  assert.match(script, /-WindowStyle Hidden -Wait -PassThru/);
  assert.match(script, /-RedirectStandardOutput '[^']*test-account-expiry\.log'/);
  assert.match(script, /-RedirectStandardError '[^']*test-account-expiry\.stderr\.log'/);
  assert.match(script, /exit \$taskProcess\.ExitCode$/);
  assert.match(script, /hosted-canary sweep'/);
  assert.doesNotMatch(script, /\*>|\$LASTEXITCODE/);
  assert.throws(() => expiryTaskInvocation('production', 'refs/heads/test'));
});
