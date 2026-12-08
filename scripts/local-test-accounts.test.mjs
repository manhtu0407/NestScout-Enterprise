import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { deactivateRunAccounts, evaluatePreflight, expiredRuns, findUser, parseAcceptancePlan, parseScenarioServices, retainedRequestAudit, validateRun, testAccounts, withAccountLock, workerProfileSql, workerReadinessSql } from './local-test-accounts.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withLocalLock } from './supabase-local.mjs';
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

test('cleanup recognizes only verified cancelled unassigned approval-key requests as retained audit', () => {
  const run = { id: randomUUID() };
  const customer = randomUUID();
  const database = (requests, verified_cancelled) => ({ query(sql) {
    assert.ok(sql.startsWith('select'));
    for (const condition of ['r.cancelled_at is not null', 'a.id=r.submission_key', "a.outcome='succeeded'", "a.result->>'resource_id'=r.id::text",
      'j.request_id=r.id', run.id, customer]) assert.ok(sql.includes(condition));
    return JSON.stringify({ requests, verified_cancelled });
  } });
  assert.equal(retainedRequestAudit(database(2, 2), customer, run), 2);
  assert.throws(() => retainedRequestAudit(database(2, 1), customer, run), /cleanup stopped/);
});

test('cleanup deactivates verified accounts together before resource cleanup can stop', () => {
  const id = randomUUID();
  const accounts = ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid` }));
  const run = { id, accounts };
  const userIds = accounts.map(() => randomUUID());
  const queries = [];
  let ownershipMismatch = false;
  let paused = false;
  const database = { query(sql) {
    queries.push(sql);
    const index = accounts.findIndex(account => sql.includes(account.email));
    if (index >= 0) return JSON.stringify([{ id: userIds[index], role: accounts[index].role,
      owner: ownershipMismatch && index === 2 ? randomUUID() : id }]);
    assert.match(sql, /delete from auth\.sessions s using matching/);
    assert.match(sql, /set accepting_jobs=false from matching/);
    assert.match(sql, /and m\.role='worker'/);
    assert.match(sql, /count\(\*\) from matching\)=3/);
    assert.ok(userIds.every(user => sql.includes(user)));
    const result = { matched: 3, sessions_revoked: paused ? 0 : 3, workers_paused: paused ? 0 : 1 };
    paused = true;
    return JSON.stringify(result);
  } };
  assert.deepEqual(deactivateRunAccounts(database, run), { sessions_revoked: 3, workers_paused: 1 });
  assert.deepEqual(deactivateRunAccounts(database, run), { sessions_revoked: 0, workers_paused: 0 });
  assert.equal(queries.length, 8);
  ownershipMismatch = true;
  assert.throws(() => deactivateRunAccounts(database, run), /ownership mismatch/);
  assert.equal(queries.length, 11);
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

test('Canary records bind the exact project', () => {
  const identity = { environment: 'hosted-canary', id: canary.ref, branch: 'refs/heads/test', endpoints: { 'rest.http': { url: canary.origin } } };
  const id = randomUUID();
  const run = { id, root, stack: canary.ref, branch: identity.branch, origin: canary.origin, expires: new Date(Date.now() + 60000).toISOString(),
    accounts: ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: randomUUID() })) };
  assert.equal(validateRun(run, identity), run);
  assert.throws(() => validateRun(run, { ...identity, id: 'axpdymbusiwxfzurfclg' }));
  assert.throws(() => validateRun(run, { ...identity, endpoints: { 'rest.http': { url: 'https://axpdymbusiwxfzurfclg.supabase.co' } } }));
});

function acceptanceFixture(overrides = {}) {
  const id = randomUUID();
  const run = { id, expires: new Date(Date.now() + 86400000).toISOString(), workers: parseScenarioServices('aircon,water'),
    accounts: ['customer', 'worker', 'worker_replacement', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: randomUUID() })) };
  const ids = Object.fromEntries(run.accounts.map(account => [account.role, randomUUID()]));
  const worker = role => ({ sessions: 1, grant_active: true, fixture_eligible: true, operationally_eligible: true, dispatchable: true,
    profile: { service_ids: ['aircon', 'water'], listed: true, accepting_jobs: true }, ...overrides[role] });
  const snapshot = { admin: { grant: true, totp: true, aal2_sessions: 1 }, case_families: ['air_conditioning', 'plumbing'], open_windows: 0, functions: { reviewer: true, preflights: true, recovery: true },
    users: run.accounts.map(account => ({ id: ids[account.role], email: account.email, run: id, sessions: 1, anonymous: false, consent: true,
      role: account.role === 'worker_replacement' ? 'worker' : account.role, ...(account.role.startsWith('worker') ? worker(account.role) : {}),
      ...(account.role === 'operator' ? { operator_until: new Date(Date.now() + 86400000).toISOString() } : {}), ...overrides[account.role] })) };
  const reviewers = Object.fromEntries(['aircon', 'water'].map(service => [service, { first: ids.worker, second: ids.worker_replacement }]));
  return { run, snapshot, reviewers };
}

const acceptancePlan = parseAcceptancePlan(['3', '80', '12', '200000']);
const acceptanceRepository = { head: 'a'.repeat(40), clean: true };
const failedChecks = outcome => outcome.checks.filter(check => check.status === 'FAIL').map(check => check.name);

test('acceptance runs validate four accounts, scenario services and the provider window plan', () => {
  const { run } = acceptanceFixture();
  const identity = { id: 'a'.repeat(64), branch: 'refs/heads/test', endpoints: { 'rest.http': { url: 'http://127.0.0.1:54321' } } };
  const bound = { ...run, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url };
  assert.equal(validateRun(bound, identity), bound);
  assert.throws(() => validateRun({ ...bound, accounts: bound.accounts.filter(account => account.role !== 'worker_replacement') }, identity), /Invalid run accounts/);
  assert.throws(() => validateRun({ ...bound, workers: { worker: bound.workers.worker } }, identity), /Invalid Worker scenario/);
  assert.throws(() => parseScenarioServices('aircon,aircon'));
  assert.throws(() => parseScenarioServices('carpentry'));
  assert.deepEqual(parseAcceptancePlan(['3', '80', '12', '200000']), { bookings: 3, maxCalls: 80, searches: 12, capMicroUsd: 200000 });
  assert.throws(() => parseAcceptancePlan(['3', '74', '12', '200000']));
  assert.throws(() => parseAcceptancePlan(['3', '80', '11', '200000']));
  assert.throws(() => parseAcceptancePlan(['1', '80', '12', '200000']));
});

test('acceptance preflight passes only when every role, Worker, reviewer path, Admin and candidate check holds', () => {
  const ready = acceptanceFixture();
  const outcome = evaluatePreflight(ready.snapshot, ready.reviewers, ready.run, acceptancePlan, acceptanceRepository);
  assert.equal(outcome.status, 'PASS');
  assert.equal(outcome.head, acceptanceRepository.head);
  const cases = [
    ['customer', { customer: { consent: false } }],
    ['sessions', { worker_replacement: { sessions: 0 } }],
    ['worker:worker', { worker: { profile: { service_ids: ['aircon'], listed: true, accepting_jobs: true } } }],
    ['worker:worker_replacement', { worker_replacement: { profile: { service_ids: ['aircon', 'water'], listed: false, accepting_jobs: true } } }],
    ['worker:worker', { worker: { dispatchable: false } }],
    ['worker:worker_replacement', { worker_replacement: { fixture_eligible: false } }],
    ['admin', { operator: { operator_until: new Date(Date.now() + 60000).toISOString() } }]
  ];
  for (const [name, overrides] of cases) {
    const broken = acceptanceFixture(overrides);
    const result = evaluatePreflight(broken.snapshot, broken.reviewers, broken.run, acceptancePlan, acceptanceRepository);
    assert.equal(result.status, 'FAIL', name);
    assert.ok(failedChecks(result).includes(name), name);
  }
});

test('acceptance preflight fails when reviewer selection, case knowledge, candidate state or window state is not ready', () => {
  const { run, snapshot, reviewers } = acceptanceFixture();
  const evaluate = (nextSnapshot, nextReviewers, repository = acceptanceRepository, nextRun = run) => evaluatePreflight(nextSnapshot, nextReviewers, nextRun, acceptancePlan, repository);
  const swapped = Object.fromEntries(Object.entries(reviewers).map(([service, pair]) => [service, { first: pair.second, second: pair.first }]));
  assert.deepEqual(failedChecks(evaluate(snapshot, swapped)), []);
  assert.deepEqual(failedChecks(evaluate(snapshot, { ...reviewers, water: { first: reviewers.water.first, second: randomUUID() } })), ['reviewer_selection']);
  for (const admin of [{ grant: false, totp: true, aal2_sessions: 1 }, { grant: true, totp: false, aal2_sessions: 1 }, { grant: true, totp: true, aal2_sessions: 0 }, null]) {
    assert.deepEqual(failedChecks(evaluate({ ...snapshot, admin }, reviewers)), ['admin_dashboard']);
  }
  assert.deepEqual(failedChecks(evaluate(snapshot, { ...reviewers, water: { first: null, second: null } })), ['reviewer_selection']);
  assert.deepEqual(failedChecks(evaluate(snapshot, { ...reviewers, water: { first: reviewers.water.first, second: reviewers.water.first } })), ['reviewer_selection']);
  assert.ok(failedChecks(evaluate({ ...snapshot, case_families: ['air_conditioning'] }, reviewers)).includes('service_compatibility'));
  assert.deepEqual(failedChecks(evaluate(snapshot, reviewers, { ...acceptanceRepository, clean: false })), ['candidate']);
  assert.deepEqual(failedChecks(evaluate({ ...snapshot, functions: { ...snapshot.functions, reviewer: false } }, reviewers)), ['candidate']);
  assert.deepEqual(failedChecks(evaluate({ ...snapshot, open_windows: 1 }, reviewers)), ['provider_window']);
  assert.ok(failedChecks(evaluate(snapshot, reviewers, acceptanceRepository, { ...run, workers: undefined })).includes('run_scenario'));
  assert.ok(failedChecks(evaluate(snapshot, reviewers, acceptanceRepository, { ...run, expires: new Date(Date.now() + 60000).toISOString() })).includes('run_scenario'));
});

test('Worker scenario SQL saves the profile and checks readiness in a separate statement', () => {
  const user = randomUUID();
  const spec = parseScenarioServices('aircon,water').worker;
  const save = workerProfileSql(user, 'worker', spec);
  assert.match(save, /^insert into public\.worker_public_profiles/);
  assert.match(save, /array\['aircon','water'\]::text\[\]/);
  assert.doesNotMatch(save, /worker_operationally_eligible|fixture_worker_dispatchable/);
  assert.match(workerReadinessSql(user), /worker_operationally_eligible[\s\S]*fixture_worker_dispatchable/);
  assert.throws(() => workerProfileSql('not-a-uuid', 'worker', spec));
  assert.throws(() => workerReadinessSql('not-a-uuid'));
});
