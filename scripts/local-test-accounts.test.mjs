import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { findUser, validateRun } from './local-test-accounts.mjs';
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
