import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { adoptAcceptance, parseChatPlan, runChatPreflight, adoptionFailures, deactivateRunAccounts, evaluatePreflight, parseAdoptionEmails, runPreflight, expiredRuns, findUser, parseAcceptancePlan, parseScenarioServices, retainedRequestAudit, validateRun, testAccounts, withAccountLock, workerProfileSql, workerReadinessSql } from './local-test-accounts.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
  const snapshot = { admin: { grant: true, password_sessions: 1 }, case_families: ['air_conditioning', 'plumbing'], open_windows: 0, functions: { reviewer: true, preflights: true, recovery: true },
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
  for (const admin of [{ grant: false, password_sessions: 1 }, { grant: true, password_sessions: 0 }, null]) {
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

test('the single-Customer chat preflight attests exactly that Customer within low limits and refuses anything else', () => {
  const user = { id: randomUUID(), anonymous: false, confirmed: true, banned: false, deleted: false, admin_identity: false, consent: true, browser_sessions: 1, programmatic_sessions: 0 };
  const plan = parseChatPlan(['8', '100000']);
  const attempt = (change = {}, repository = acceptanceRepository) => {
    const statements = [];
    const database = { query: sql => { statements.push(sql); return JSON.stringify({ user: { ...user, ...change.user }, preflights: true, open_windows: change.open_windows ?? 0 }); } };
    return { outcome: runChatPreflight(database, user.id, plan, true, repository), inserts: statements.filter(sql => sql.includes('insert into')) };
  };
  const ready = attempt();
  assert.equal(ready.outcome.attested, true);
  assert.equal(ready.inserts.length, 1);
  assert.ok(ready.inserts[0].includes(`array['${user.id}']::uuid[],8,1,100000`));
  const refusals = [attempt({ user: { admin_identity: true } }), attempt({ user: { consent: false } }), attempt({ user: { browser_sessions: 0 } }),
    attempt({ user: { programmatic_sessions: 1 } }), attempt({ open_windows: 1 }), attempt({}, { head: 'a'.repeat(40), clean: false })];
  assert.deepEqual(refusals.map(result => [result.outcome.attested, result.inserts.length]), refusals.map(() => [false, 0]));
  assert.throws(() => parseChatPlan(['11', '100000']));
  assert.throws(() => parseChatPlan(['8', '100001']));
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

const canaryIdentity = { id: canary.ref, environment: 'hosted-canary', branch: 'refs/heads/test', endpoints: { 'rest.http': { url: canary.origin } } };
const adoptedServices = parseScenarioServices('aircon,water');
const adoptedEmails = { customer: 'camp.customer@example.com', worker: 'camp.worker@example.com', worker_replacement: 'camp.worker2@example.com' };

function genuineUser(role, overrides = {}) {
  const worker = role !== 'customer';
  return { id: randomUUID(), email: adoptedEmails[role], created_at: new Date().toISOString(), anonymous: false, confirmed: true, banned: false, deleted: false,
    tagged: false, tag_run: null, tag_role: null, email_identity: true, other_identities: 0, browser_sessions: 1, programmatic_sessions: 0, admin_identity: false, fixture_rows: 0, finance_rows: 0,
    ...(worker ? { qualification: { status: 'approved', reviewed: true, decided_by: randomUUID(), profile_version: 2 }, submitted_by_worker: true, approved_by_admin: true,
      later_adverse: false, grant_active: true, operationally_eligible: true, dispatchable: true, profile: { service_ids: ['aircon', 'water'], listed: true, accepting_jobs: true } } : {}),
    ...overrides };
}

function foreignHolders(sql, list, foreign = 0) {
  const holders = sql.split("'foreign_tag_holders'")[1] ?? '';
  const tag = /raw_app_meta_data->>'test_run'='([0-9a-f-]{36})'/u.exec(holders)?.[1];
  if (!tag) return null;
  const subquery = holders.slice(0, holders.indexOf("'users'"));
  const excluded = /lower\(m\.email\) not in \(([^)]*)\)/u.exec(holders)?.[1].split(',').map(item => item.trim().replace(/^'|'$/gu, '')).sort();
  const expected = Object.values(adoptedEmails).map(email => email.toLowerCase()).sort();
  assert.deepEqual(excluded, expected);
  assert.deepEqual([...new Set(subquery.match(/'[^']*@[^']*'/gu) ?? [])].map(item => item.slice(1, -1).toLowerCase()).sort(), expected);
  return list.filter(user => user.tag_run === tag && !excluded.includes(user.email.toLowerCase())).length + foreign;
}

function adoptionDatabase(users) {
  const queries = [];
  const database = { queries, users, foreignMembers: 0, identity: canary.ref, query(sql) {
    queries.push(sql);
    if (sql.includes("'programmatic_sessions'")) return JSON.stringify({ foreign_tag_holders: foreignHolders(sql, users, database.foreignMembers), users: users.filter(user => sql.includes(`'${user.email}'`)) });
    const user = users.find(item => sql.includes(`email='${item.email}'`) || sql.includes(`id='${item.id}'`));
    return JSON.stringify(user ? [{ id: user.id, owner: user.tag_run, role: user.tag_role }] : []);
  } };
  return database;
}

function adoptionHarness(overrides = {}) {
  const users = Object.fromEntries(['customer', 'worker', 'worker_replacement'].map(role => [role, genuineUser(role, overrides[role])]));
  const database = adoptionDatabase(Object.values(users));
  const calls = { tag: [], untag: [], written: [], removed: [] };
  const options = { database, identity: canaryIdentity, workers: adoptedServices, emails: adoptedEmails, runs: [],
    tag: async (id, run, role) => { calls.tag.push([id, run, role]); const user = database.users.find(item => item.id === id); user.tag_run = run; user.tag_role = role; user.tagged = true; },
    untag: async id => { calls.untag.push(id); const user = database.users.find(item => item.id === id); user.tag_run = null; user.tag_role = null; user.tagged = false; },
    writeRun: run => calls.written.push(run), removeRun: id => calls.removed.push(id) };
  return { users, database, calls, options };
}

test('adoption accepts only three distinct exact addresses outside the fixture namespace', () => {
  assert.deepEqual(parseAdoptionEmails(Object.values(adoptedEmails)), adoptedEmails);
  for (const bad of [[], Object.values(adoptedEmails).slice(0, 2), [...Object.values(adoptedEmails), 'x@example.com'],
    ['a@example.com', 'a@example.com', 'b@example.com'], ['%@example.com', 'b@example.com', 'c@example.com'], ['*@example.com', 'b@example.com', 'c@example.com'],
    ['A@example.com', 'b@example.com', 'c@example.com'], ['a b@example.com', 'b@example.com', 'c@example.com'], ['a@example.invalid', 'b@example.com', 'c@example.com'],
    ['a@example.com,b@example.com', 'b@example.com', 'c@example.com'], ['a@example.com', 'b@example.com', 5]]) {
    assert.throws(() => parseAdoptionEmails(bad), /three distinct exact/);
  }
});

test('adoption evidence rejects every incomplete, unauthorized or fixture-backed identity', () => {
  const spec = adoptedServices.worker;
  assert.deepEqual(adoptionFailures(genuineUser('worker'), 'worker', spec), []);
  assert.deepEqual(adoptionFailures(genuineUser('customer'), 'customer'), []);
  const cases = [
    ['worker', { qualification: { status: 'pending_review', reviewed: false, decided_by: null, profile_version: 1 } }, 'qualification_approved'],
    ['worker', { qualification: { status: 'rejected', reviewed: false, decided_by: randomUUID(), profile_version: 1 } }, 'qualification_approved'],
    ['worker', { qualification: { status: 'suspended', reviewed: true, decided_by: randomUUID(), profile_version: 1 } }, 'qualification_approved'],
    ['worker', { qualification: null }, 'qualification_approved'],
    ['worker', { submitted_by_worker: false }, 'submitted_by_worker'],
    ['worker', { approved_by_admin: false }, 'approved_by_admin'],
    ['worker', { later_adverse: true }, 'no_later_adverse_decision'],
    ['worker', { grant_active: false }, 'grant_active'],
    ['worker', { fixture_rows: 1 }, 'no_fixture'],
    ['customer', { fixture_rows: 1 }, 'no_fixture'],
    ['customer', { finance_rows: 1 }, 'no_finance_rows'],
    ['worker', { finance_rows: 2 }, 'no_finance_rows'],
    ['worker', { operationally_eligible: false }, 'operationally_eligible'],
    ['worker', { dispatchable: false }, 'operationally_eligible'],
    ['worker', { profile: { service_ids: ['aircon'], listed: true, accepting_jobs: true } }, 'scenario_profile'],
    ['worker', { profile: { service_ids: ['aircon', 'water'], listed: true, accepting_jobs: false } }, 'scenario_profile'],
    ['worker', { profile: null }, 'scenario_profile'],
    ['customer', { anonymous: true }, 'human'], ['customer', { confirmed: false }, 'human'], ['worker', { banned: true }, 'human'], ['worker', { deleted: true }, 'human'],
    ['customer', { other_identities: 1 }, 'email_identity'], ['customer', { email_identity: false }, 'email_identity'],
    ['customer', { tagged: true, tag_run: randomUUID(), tag_role: 'customer' }, 'campaign_untagged'],
    ['worker', { browser_sessions: 0 }, 'client_session'], ['worker', { programmatic_sessions: 1 }, 'client_session'],
    ['customer', { admin_identity: true }, 'not_admin'], ['worker', { admin_identity: true }, 'not_admin'],
  ];
  for (const [role, overrides, expected] of cases) {
    assert.ok(adoptionFailures(genuineUser(role, overrides), role, role === 'customer' ? undefined : spec).includes(expected), `${role} ${expected}`);
  }
  assert.deepEqual(adoptionFailures(undefined, 'worker', spec), ['exists']);
  const owned = randomUUID();
  assert.deepEqual(adoptionFailures(genuineUser('worker', { tagged: true, tag_run: owned, tag_role: 'worker' }), 'worker', spec, owned), []);
  assert.ok(adoptionFailures(genuineUser('worker', { tagged: true, tag_run: owned, tag_role: 'customer' }), 'worker', spec, owned).includes('campaign_untagged'));
  assert.ok(adoptionFailures(genuineUser('worker', { tagged: true, tag_run: randomUUID(), tag_role: 'worker' }), 'worker', spec, owned).includes('campaign_untagged'));
});

test('adoption records campaign membership only, with no business-state writes', async () => {
  const { users, database, calls, options } = adoptionHarness();
  const outcome = await adoptAcceptance(options);
  assert.equal(outcome.reused, false);
  assert.equal(outcome.run.adopted, true);
  assert.equal(calls.tag.length, 3);
  assert.deepEqual(calls.tag.map(([id]) => id).sort(), Object.values(users).map(user => user.id).sort());
  for (const [id, run, role] of calls.tag) {
    assert.equal(run, outcome.run.id);
    assert.equal(role, id === users.customer.id ? 'customer' : 'worker');
  }
  assert.equal(calls.written.length, 1);
  assert.equal(validateRun(calls.written[0], canaryIdentity), calls.written[0]);
  assert.equal(calls.written[0].accounts.filter(account => account.adopted).every(account => account.password === undefined), true);
  assert.equal(calls.written[0].accounts.find(account => account.role === 'operator').email, `test-${outcome.run.id}-operator@example.invalid`);
  assert.ok(database.queries.length > 0);
  for (const sql of database.queries) assert.doesNotMatch(sql, /^\s*(?:insert|update|delete|alter|drop|truncate|create|grant|select\s+nestscout_private\.(?!has_)\w+\()/i);
  assert.doesNotMatch(database.queries.join('\n'), /insert into|update\s+\w|delete from|worker_access_grants\s*\(|local_fixture|kael_pilot_budgets|kael_acceptance_preflights/i);
});

test('adoption is idempotent and never tags again or moves an identity to another run', async () => {
  const { database, calls, options } = adoptionHarness();
  const first = await adoptAcceptance(options);
  const again = await adoptAcceptance({ ...options, runs: [first.run] });
  assert.equal(again.reused, true);
  assert.equal(again.run.id, first.run.id);
  assert.equal(calls.tag.length, 3);
  assert.equal(calls.written.length, 1);
  const other = { ...first.run, id: randomUUID(), accounts: first.run.accounts.map(account => (account.role === 'customer' ? { ...account, email: 'other@example.com', userId: randomUUID() } : account)) };
  await assert.rejects(adoptAcceptance({ ...options, runs: [other] }), /already belongs to another adopted run/);
  assert.equal(calls.tag.length, 3);
  assert.ok(database.users.every(user => user.tag_run === first.run.id));
});

test('adoption refuses before any write when an identity is not genuine, qualified or free', async () => {
  const cases = [
    { worker: { qualification: { status: 'pending_review', reviewed: false, decided_by: null, profile_version: 1 } } },
    { worker_replacement: { fixture_rows: 1 } },
    { customer: { tagged: true, tag_run: randomUUID(), tag_role: 'customer' } },
    { worker: { approved_by_admin: false } },
    { customer: { programmatic_sessions: 1 } },
  ];
  for (const overrides of cases) {
    const { calls, options } = adoptionHarness(overrides);
    await assert.rejects(adoptAcceptance(options), /Adoption refused/);
    assert.deepEqual([calls.tag, calls.untag, calls.written, calls.removed], [[], [], [], []]);
  }
  const { calls, options } = adoptionHarness();
  options.database.users.pop();
  await assert.rejects(adoptAcceptance(options), /exactly three existing identities/);
  assert.deepEqual([calls.tag, calls.written], [[], []]);
});

test('a partial adoption failure rolls membership and the run record back', async () => {
  const { users, database, calls, options } = adoptionHarness();
  let attempts = 0;
  const tag = options.tag;
  await assert.rejects(adoptAcceptance({ ...options, tag: async (...input) => { attempts += 1; if (attempts === 3) throw new Error('Auth unavailable'); return tag(...input); } }), /Auth unavailable/);
  assert.equal(calls.untag.length, 2);
  assert.equal(calls.removed.length, 1);
  assert.equal(calls.removed[0], calls.written[0].id);
  assert.ok(Object.values(users).every(user => user.tag_run === null));
  assert.ok(database.users.every(user => user.tag_run === null));
});

test('adopted runs reject passwords, fixture namespaces, partial adoption and unmarked runs', () => {
  const id = randomUUID();
  const run = { id, root, stack: canary.ref, branch: canaryIdentity.branch, origin: canary.origin, expires: new Date(Date.now() + 60000).toISOString(), adopted: true, workers: adoptedServices,
    accounts: [...['customer', 'worker', 'worker_replacement'].map(role => ({ role, email: adoptedEmails[role], userId: randomUUID(), adopted: true })),
      { role: 'operator', email: `test-${id}-operator@example.invalid`, password: randomUUID() }] };
  assert.equal(validateRun(run, canaryIdentity), run);
  const replace = (role, patch) => ({ ...run, accounts: run.accounts.map(account => (account.role === role ? { ...account, ...patch } : account)) });
  assert.throws(() => validateRun(replace('worker', { password: randomUUID() }), canaryIdentity), /Invalid adopted identity/);
  assert.throws(() => validateRun(replace('worker', { email: `test-${id}-worker@example.invalid` }), canaryIdentity), /Invalid adopted identity/);
  assert.throws(() => validateRun(replace('worker', { userId: 'not-a-uuid' }), canaryIdentity), /Invalid adopted identity/);
  assert.throws(() => validateRun(replace('worker', { adopted: undefined }), canaryIdentity), /Invalid adopted identity/);
  assert.throws(() => validateRun(replace('operator', { adopted: true, userId: randomUUID(), password: undefined, email: 'op@example.com' }), canaryIdentity), /Invalid (?:adopted|synthetic) identit/);
  assert.throws(() => validateRun({ ...run, workers: undefined }, canaryIdentity), /Invalid adopted run/);
  assert.throws(() => validateRun({ ...run, adopted: false }, canaryIdentity), /Invalid adopted run/);
  const duplicate = replace('worker_replacement', { userId: run.accounts[1].userId });
  assert.throws(() => validateRun(duplicate, canaryIdentity), /Invalid adopted identities/);
  assert.throws(() => validateRun(run, { ...canaryIdentity, id: 'axpdymbusiwxfzurfclg' }));
});

function adoptedPreflight(overrides = {}) {
  const id = randomUUID();
  const run = { id, expires: new Date(Date.now() + 86400000).toISOString(), adopted: true, workers: adoptedServices,
    accounts: [...['customer', 'worker', 'worker_replacement'].map(role => ({ role, email: adoptedEmails[role], userId: randomUUID(), adopted: true })),
      { role: 'operator', email: `test-${id}-operator@example.invalid`, password: randomUUID() }] };
  const ids = Object.fromEntries(run.accounts.map(account => [account.role, account.userId ?? randomUUID()]));
  const evidence = run.accounts.filter(account => account.adopted).map(account => genuineUser(account.role, { id: ids[account.role], tagged: true, tag_run: id,
    tag_role: account.role === 'customer' ? 'customer' : 'worker', ...overrides[account.role] }));
  const worker = role => ({ sessions: 1, grant_active: true, fixture_eligible: false, operationally_eligible: true, dispatchable: true,
    profile: { service_ids: ['aircon', 'water'], listed: true, accepting_jobs: true }, ...overrides[`snapshot_${role}`] });
  const snapshot = { admin: { grant: true, password_sessions: 1 }, case_families: ['air_conditioning', 'plumbing'], open_windows: 0, functions: { reviewer: true, preflights: true, recovery: true },
    adoption: { users: evidence },
    users: run.accounts.map(account => ({ id: ids[account.role], email: account.email, run: id, sessions: 1, anonymous: false, consent: true,
      role: account.role === 'worker_replacement' ? 'worker' : account.role, ...(account.role.startsWith('worker') ? worker(account.role) : {}),
      ...(account.role === 'operator' ? { operator_until: new Date(Date.now() + 86400000).toISOString() } : {}) })) };
  const reviewers = Object.fromEntries(['aircon', 'water'].map(service => [service, { first: ids.worker, second: ids.worker_replacement }]));
  return { run, snapshot, reviewers };
}

test('preflight accepts adopted genuine Workers only on the stricter evidence and never on a fixture row', () => {
  const evaluate = ready => evaluatePreflight(ready.snapshot, ready.reviewers, ready.run, acceptancePlan, acceptanceRepository);
  assert.equal(evaluate(adoptedPreflight()).status, 'PASS');
  const fixture = adoptedPreflight({ snapshot_worker: { fixture_eligible: true } });
  assert.ok(failedChecks(evaluate(fixture)).includes('worker:worker'));
  const noEvidence = adoptedPreflight();
  delete noEvidence.snapshot.adoption;
  assert.deepEqual(failedChecks(evaluate(noEvidence)).sort(), ['customer', 'worker:worker', 'worker:worker_replacement']);
  const cases = [
    ['worker:worker', { worker: { approved_by_admin: false } }], ['worker:worker_replacement', { worker_replacement: { qualification: { status: 'suspended', reviewed: true, decided_by: randomUUID(), profile_version: 2 } } }],
    ['worker:worker', { worker: { fixture_rows: 1 } }], ['worker:worker_replacement', { worker_replacement: { later_adverse: true } }],
    ['worker:worker', { worker: { tag_run: randomUUID() } }], ['customer', { customer: { programmatic_sessions: 2 } }], ['customer', { customer: { fixture_rows: 1 } }],
  ];
  for (const [name, overrides] of cases) assert.ok(failedChecks(evaluate(adoptedPreflight(overrides))).includes(name), name);
  const fixtureRun = acceptanceFixture({ worker: { fixture_eligible: false } });
  assert.ok(failedChecks(evaluatePreflight(fixtureRun.snapshot, fixtureRun.reviewers, fixtureRun.run, acceptancePlan, acceptanceRepository)).includes('worker:worker'));
  const markerless = adoptedPreflight();
  assert.ok(failedChecks(evaluate({ ...markerless, run: { ...markerless.run, adopted: undefined } })).includes('worker:worker'));
});

test('adopted preflight attestation writes only the single-use window attestation with the unchanged limits', () => {
  const ready = adoptedPreflight();
  const writes = [];
  const database = { query: sql => {
    if (sql.includes("'programmatic_sessions'")) return JSON.stringify(ready.snapshot.adoption);
    if (sql.includes("'open_windows'")) return JSON.stringify({ ...ready.snapshot, adoption: undefined });
    if (sql.includes('kael_evidence_reviewer(')) return sql.includes('null,null,null)') ? ready.reviewers.aircon.first : ready.reviewers.aircon.second;
    writes.push(sql);
    return '';
  } };
  const outcome = runPreflight(database, ready.run, acceptancePlan, true, acceptanceRepository);
  assert.equal(outcome.status, 'PASS');
  assert.equal(outcome.attested, true);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /insert into nestscout_private\.kael_acceptance_preflights\(head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks\)/);
  assert.match(writes[0], /^with closed as \(update nestscout_private\.kael_acceptance_preflights set consumed_at=clock_timestamp\(\) where consumed_at is null returning id\)/u);
  assert.equal(writes[0].replace(/'(?:[^']|'')*'/gu, "''").trim().replace(/;$/u, '').includes(';'), false);
  assert.match(writes[0], new RegExp(`'${acceptanceRepository.head}',array\\[[^\\]]+\\]::uuid\\[\\],80,12,200000,`));
  assert.doesNotMatch(writes[0], /kael_pilot_budgets|worker_dispatch_eligibility|worker_access_grants|worker_qualification|auth\.users|app_metadata/);
  const dry = runPreflight(database, ready.run, acceptancePlan, false, acceptanceRepository);
  assert.equal(dry.attested, false);
  assert.equal(writes.length, 1);
  const fixture = adoptedPreflight({ snapshot_worker: { fixture_eligible: true } });
  const refusing = { query: sql => (sql.includes("'programmatic_sessions'") ? JSON.stringify(fixture.snapshot.adoption)
    : sql.includes("'open_windows'") ? JSON.stringify({ ...fixture.snapshot, adoption: undefined })
      : sql.includes('kael_evidence_reviewer(') ? (sql.includes('null,null,null)') ? fixture.reviewers.aircon.first : fixture.reviewers.aircon.second)
        : assert.fail('A refused preflight must not write')) };
  assert.equal(runPreflight(refusing, fixture.run, acceptancePlan, true, acceptanceRepository).attested, false);
  assert.throws(() => parseAcceptancePlan(['3', '80', '12', '1000001']));
  assert.throws(() => parseAcceptancePlan(['3', '201', '12', '200000']));
  assert.throws(() => parseAcceptancePlan(['3', '80', '41', '200000']));
});

test('adoption and adopted-run provisioning are Canary-only and never create fixture state', async () => {
  await assert.rejects(testAccounts('adopt-acceptance', 'aircon,water', 'local', async () => {}, Object.values(adoptedEmails)), /only for the hosted Canary/);
  await assert.rejects(testAccounts('adopt-acceptance', 'aircon,water', 'production', async () => {}, Object.values(adoptedEmails)), /Production testing is forbidden/);
  await assert.rejects(testAccounts('adopt-acceptance', 'aircon,water', 'hosted-canary', async () => {}, ['%@example.com', 'b@example.com', 'c@example.com']), /three distinct exact/);
  await assert.rejects(testAccounts('adopt-acceptance', 'carpentry', 'hosted-canary', async () => {}, Object.values(adoptedEmails)), /subset of/);
});

function hostedHarnessFailure(h, failAt) {
  return async id => {
    const original = h.dependencies.api;
    let puts = 0;
    h.dependencies.api = async (...input) => { if (input[2] === 'PUT') { puts += 1; if (puts === failAt) throw new Error('Auth unavailable'); } return original(...input); };
    try { return await h.run('cleanup', id); } finally { h.dependencies.api = original; }
  };
}

function hostedHarness(overrides = {}, guardedRun = null) {
  const users = ['customer', 'worker', 'worker_replacement'].map(role => genuineUser(role, overrides[role]));
  const extra = [];
  const log = { queries: [], api: [], authenticate: [] };
  const all = () => [...users, ...extra];
  const database = { identity: canary.ref, query(sql) {
    log.queries.push(sql);
    if (sql.includes("'programmatic_sessions'")) return JSON.stringify({ foreign_tag_holders: foreignHolders(sql, all()), users: users.filter(user => sql.includes(`'${user.email}'`)) });
    if (sql.includes('revoke_sessions')) return JSON.stringify({ matched: (sql.match(/::uuid/gu) ?? []).length, sessions_revoked: 1, workers_paused: 1 });
    if (sql.includes('select count(*) from auth.users where raw_app_meta_data')) {
      const tag = /->>'test_run'='([0-9a-f-]{36})'/u.exec(sql)?.[1];
      const operator = /email='([^']+)'/u.exec(sql)?.[1];
      return String(all().filter(user => user.tag_run === tag || (operator !== undefined && user.email === operator)).length);
    }
    const found = all().find(user => sql.includes(`where email='${user.email}'`) || sql.includes(`where id='${user.id}'`));
    if (found) return JSON.stringify([{ id: found.id, owner: found.tag_run ?? null, role: found.tag_role ?? null }]);
    if (sql.includes('from auth.users where email=') || sql.includes('from auth.users where id=')) return '[]';
    if (sql.includes('from storage.objects') && sql.includes('json_agg')) return '[]';
    if (sql.includes('from storage.objects')) return '0';
    return '';
  } };
  const api = async (runtime, identity, method, route, body) => {
    log.api.push([method, route, body]);
    const id = route.slice(1);
    if (method === 'POST' && guardedRun !== null && body.app_metadata.test_run === guardedRun) throw new Error('Local Auth operation failed (500).');
    if (method === 'POST') { const created = { ...genuineUser('customer'), email: body.email, id: randomUUID(), tag_run: body.app_metadata.test_run, tag_role: body.app_metadata.test_role }; extra.push(created); return { id: created.id }; }
    const user = all().find(item => item.id === id);
    if (method === 'DELETE') { extra.splice(extra.indexOf(user), 1); return {}; }
    const meta = body.app_metadata;
    user.tag_run = meta.test_run; user.tag_role = meta.test_role; user.tagged = meta.test_run !== null;
    return {};
  };
  mkdirSync(path.join(root, '.cache'), { recursive: true });
  const directory = mkdtempSync(path.join(root, '.cache', 'adopt-test-'));
  const dependencies = { hosted: { runtime: { verify: () => canaryIdentity }, database }, api, directory, authenticate: async (...input) => { log.authenticate.push(input[2]); } };
  const emails = Object.values(adoptedEmails);
  const run = (action, id, plan = []) => testAccounts(action, id, 'hosted-canary', async () => {}, plan, dependencies);
  return { users, extra, log, directory, run, emails, dependencies, finish: () => rmSync(directory, { recursive: true, force: true }) };
}

test('the adoption command, provisioning and cleanup never create fixtures, delete genuine accounts or write qualification, grant, eligibility or profile rows', async () => {
  const h = hostedHarness();
  try {
    const adopted = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    assert.equal(adopted.reused, false);
    assert.equal(h.log.api.filter(([method]) => method === 'PUT').length, 3);
    assert.ok(h.users.every(user => user.tag_run === adopted.run));
    assert.equal(readdirSync(h.directory).length, 1);
    const again = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    assert.equal(again.reused, true);
    assert.equal(h.log.api.filter(([method]) => method === 'PUT').length, 3);
    await assert.rejects(h.run('adopt-acceptance', 'aircon', h.emails), /expired, was deactivated or covers other services|subset/);
    await h.run('provision', adopted.run);
    await h.run('authenticate', adopted.run);
    const writes = h.log.queries.filter(sql => /\b(?:insert\s+into|delete\s+from|update\s+\w)/iu.test(sql));
    assert.ok(writes.every(sql => !/worker_access_grants|worker_dispatch_eligibility|worker_public_profiles|worker_qualification|kael_pilot|preflight/u.test(sql)));
    assert.deepEqual(h.log.api.filter(([method]) => method === 'POST').map(([, , body]) => body.email), [`test-${adopted.run}-operator@example.invalid`]);
    assert.deepEqual(h.log.authenticate.map(account => account.role), ['operator']);
    const outcome = await h.run('cleanup', adopted.run);
    assert.deepEqual(outcome.accounts.filter(account => account.adopted).map(account => account.released), [true, true, true]);
    assert.ok(h.users.every(user => user.tag_run === null && user.tagged === false));
    assert.equal(h.log.api.filter(([method]) => method === 'DELETE').length, 1);
    assert.ok(h.users.length === 3);
    assert.equal(existsSync(path.join(h.directory, `${adopted.run}.json`)), false);
    const released = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    assert.equal(released.reused, false);
    assert.notEqual(released.run, adopted.run);
  } finally { h.finish(); }
});

test('an expired or interrupted adopted run is released or resumed without touching other identities', async () => {
  const h = hostedHarness();
  try {
    const first = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    const file = path.join(h.directory, `${first.run}.json`);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...record, expires: new Date(Date.now() - 1000).toISOString() }));
    await assert.rejects(h.run('adopt-acceptance', 'aircon,water', h.emails), /expired, was deactivated or covers other services/);
    const swept = await h.run('sweep');
    assert.equal(swept.expired.length, 1);
    assert.ok(h.users.every(user => user.tag_run === null));
    assert.equal(readdirSync(h.directory).length, 0);
    const second = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    const secondFile = path.join(h.directory, `${second.run}.json`);
    h.users[2].tag_run = null; h.users[2].tag_role = null; h.users[2].tagged = false;
    const before = h.log.api.length;
    const resumed = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    assert.equal(resumed.reused, false);
    assert.equal(resumed.run, second.run);
    assert.deepEqual(h.log.api.slice(before).map(([method, route]) => [method, route]), [['PUT', `/${h.users[2].id}`]]);
    assert.ok(existsSync(secondFile));
  } finally { h.finish(); }
});

test('adoption refuses a Customer or Worker that already holds finance state', async () => {
  for (const role of ['customer', 'worker', 'worker_replacement']) {
    const h = hostedHarness({ [role]: { finance_rows: 3 } });
    try {
      await assert.rejects(h.run('adopt-acceptance', 'aircon,water', h.emails), new RegExp(`${role}:no_finance_rows`));
      assert.equal(h.log.api.length, 0);
      assert.equal(readdirSync(h.directory).length, 0);
    } finally { h.finish(); }
  }
});

test('a failed rollback keeps the run record so membership can still be released', async () => {
  const { users, calls, options } = adoptionHarness();
  let attempts = 0;
  const tag = options.tag;
  const failure = adoptAcceptance({ ...options, tag: async (...input) => { attempts += 1; if (attempts === 3) throw new Error('Auth unavailable'); return tag(...input); },
    untag: async id => { if (id === calls.tag[0][0]) throw new Error('Auth still unavailable'); return options.untag(id); } });
  await assert.rejects(failure, /membership remains for .*; run .* is retained for cleanup/);
  assert.equal(calls.removed.length, 0);
  assert.equal(Object.values(users).filter(user => user.tag_run !== null).length, 1);
});

test('adopted release survives an email change and runs deactivation once, and a deactivated run cannot be resumed', async () => {
  const h = hostedHarness();
  try {
    const adopted = await h.run('adopt-acceptance', 'aircon,water', h.emails);
    h.users[1].email = 'changed.address@example.com';
    const failing = hostedHarnessFailure(h, 2);
    await assert.rejects(failing(adopted.run), /Auth unavailable/);
    const record = JSON.parse(readFileSync(path.join(h.directory, `${adopted.run}.json`), 'utf8'));
    assert.equal(typeof record.deactivatedAt, 'string');
    assert.equal(readdirSync(h.directory).filter(file => file.endsWith('.tmp')).length, 0);
    await assert.rejects(h.run('adopt-acceptance', 'aircon,water', h.emails), /expired, was deactivated or covers other services/);
    const before = h.log.queries.filter(sql => sql.includes('revoke_sessions')).length;
    const outcome = await h.run('cleanup', adopted.run);
    assert.equal(h.log.queries.filter(sql => sql.includes('revoke_sessions')).length, before);
    assert.ok(h.users.every(user => user.tag_run === null));
    assert.deepEqual(outcome.accounts.filter(account => account.adopted).map(account => account.released), [true, true, true]);
    assert.equal(existsSync(path.join(h.directory, `${adopted.run}.json`)), false);
  } finally { h.finish(); }
});

test('a rollback never removes a tag that belongs to another run', async () => {
  const { users, calls, options } = adoptionHarness();
  const foreign = randomUUID();
  const tag = options.tag;
  let attempts = 0;
  await assert.rejects(adoptAcceptance({ ...options, tag: async (...input) => {
    attempts += 1;
    if (attempts === 3) { users.worker_replacement.tag_run = foreign; users.worker_replacement.tag_role = 'worker'; users.worker_replacement.tagged = true; throw new Error('Auth unavailable'); }
    return tag(...input);
  } }), /Auth unavailable|membership remains/);
  assert.ok(!calls.untag.includes(users.worker_replacement.id));
  assert.equal(users.worker_replacement.tag_run, foreign);
});

const legacyTag = randomUUID();
const legacyHolders = (extra = {}) => Object.fromEntries(['customer', 'worker', 'worker_replacement'].map(role => [role,
  { tagged: true, tag_run: legacyTag, tag_role: role === 'customer' ? 'customer' : 'worker', fixture_rows: role === 'customer' ? 0 : 1, finance_rows: role === 'worker_replacement' ? 0 : 2, ...extra[role] }]));

test('reusing the tag the three identities already carry records the exception and writes nothing to Auth or business state', async () => {
  const { database, calls, options } = adoptionHarness(legacyHolders());
  const outcome = await adoptAcceptance({ ...options, reusedTag: legacyTag });
  assert.equal(outcome.run.id, legacyTag);
  assert.equal(outcome.run.reusedTag, true);
  assert.deepEqual(outcome.run.provenance.exception.waived, ['campaign_untagged', 'no_fixture', 'no_finance_rows']);
  assert.equal(outcome.run.provenance.evidence.filter(user => user.fixture_rows > 0).length, 2);
  assert.equal(validateRun(outcome.run, canaryIdentity), outcome.run);
  assert.equal(calls.tag.length + calls.untag.length, 0);
  assert.equal(calls.written.length, 1);
  assert.doesNotMatch(database.queries.join('\n'), /insert into|update\s+\w|delete from/i);
  assert.throws(() => validateRun({ ...outcome.run, adopted: undefined }, canaryIdentity), /^Error: Invalid adopted run\.$/);
  assert.throws(() => validateRun({ ...outcome.run, reusedTag: 'yes' }, canaryIdentity), /^Error: Invalid adopted run\.$/);
  assert.throws(() => validateRun({ ...outcome.run, provenance: { ...outcome.run.provenance, exception: { reusedTag: randomUUID() } } }, canaryIdentity), /^Error: Invalid adopted run\.$/);
});

test('reusing a tag still refuses a foreign tag, a wrong role, a foreign member, an unqualified Worker and a tag that has its own record', async () => {
  const cases = [
    [/customer:campaign_untagged/, legacyHolders({ customer: { tagged: false, tag_run: null, tag_role: null } })],
    [/worker:campaign_untagged/, legacyHolders({ worker: { tag_run: randomUUID() } })],
    [/worker_replacement:campaign_untagged/, legacyHolders({ worker_replacement: { tag_role: 'customer' } })],
    [/worker:qualification_approved/, legacyHolders({ worker: { qualification: { status: 'incomplete', reviewed: false, decided_by: null, profile_version: 9 } } })],
    [/worker_replacement:approved_by_admin/, legacyHolders({ worker_replacement: { approved_by_admin: false } })],
    [/customer:client_session/, legacyHolders({ customer: { programmatic_sessions: 1 } })],
    [/worker:not_admin/, legacyHolders({ worker: { admin_identity: true } })],
    [/customer:email_identity/, legacyHolders({ customer: { email_identity: false } })],
    [/worker:email_identity/, legacyHolders({ worker: { other_identities: 1 } })],
    [/worker_replacement:human/, legacyHolders({ worker_replacement: { anonymous: true } })],
    [/customer:human/, legacyHolders({ customer: { banned: true } })],
    [/worker:submitted_by_worker/, legacyHolders({ worker: { submitted_by_worker: false } })],
    [/worker_replacement:no_later_adverse_decision/, legacyHolders({ worker_replacement: { later_adverse: true } })],
    [/worker:grant_active/, legacyHolders({ worker: { grant_active: false } })],
    [/worker_replacement:operationally_eligible/, legacyHolders({ worker_replacement: { dispatchable: false } })],
    [/worker:scenario_profile/, legacyHolders({ worker: { profile: { service_ids: ['aircon'], listed: true, accepting_jobs: true } } })],
    [/worker_replacement:scenario_profile/, legacyHolders({ worker_replacement: { profile: { service_ids: ['aircon', 'water'], listed: true, accepting_jobs: false } } })],
  ];
  for (const [pattern, overrides] of cases) {
    const { calls, options } = adoptionHarness(overrides);
    await assert.rejects(adoptAcceptance({ ...options, reusedTag: legacyTag }), pattern);
    assert.equal(calls.tag.length + calls.written.length, 0);
  }
  const foreign = adoptionHarness(legacyHolders());
  foreign.database.foreignMembers = 1;
  await assert.rejects(adoptAcceptance({ ...foreign.options, reusedTag: legacyTag }), /foreign_tag_holders:1/);
  assert.equal(foreign.calls.written.length, 0);
  const owned = adoptionHarness(legacyHolders());
  await assert.rejects(adoptAcceptance({ ...owned.options, reusedTag: legacyTag, runs: [{ id: legacyTag, accounts: [] }] }), /reused tag belongs to another run record/);
  assert.equal(owned.calls.written.length, 0);
});

test('a reused-tag run is provisioned, resumed and released without ever changing the tags the identities carried', async () => {
  const h = hostedHarness(legacyHolders(), legacyTag);
  try {
    const adopted = await h.run('adopt-acceptance', 'aircon,water', [...h.emails, legacyTag]);
    assert.equal(adopted.run, legacyTag);
    assert.equal(adopted.exception.reusedTag, legacyTag);
    assert.equal(h.log.api.length, 0);
    await h.run('provision', adopted.run);
    assert.deepEqual(h.log.api.map(([method]) => method), ['POST']);
    assert.equal(h.log.api[0][2].app_metadata.test_run, undefined);
    assert.equal(h.extra[0].tag_run, undefined);
    assert.equal(h.extra[0].tag_role, 'operator');
    await h.run('provision', adopted.run);
    assert.equal(h.log.api.length, 1);
    h.extra[0].tag_run = legacyTag;
    await assert.rejects(h.run('provision', adopted.run), /ownership mismatch/);
    await assert.rejects(h.run('adopt-acceptance', 'aircon,water', [...h.emails, legacyTag]), /foreign_tag_holders:1/);
    h.extra[0].tag_run = undefined;
    const again = await h.run('adopt-acceptance', 'aircon,water', [...h.emails, legacyTag]);
    assert.equal(again.reused, true);
    await assert.rejects(h.run('adopt-acceptance', 'aircon,water', h.emails), /different membership mode/);
    h.extra.push({ ...genuineUser('customer'), id: randomUUID(), email: 'stranger@example.com', tag_run: legacyTag, tag_role: 'customer' });
    await assert.rejects(h.run('adopt-acceptance', 'aircon,water', [...h.emails, legacyTag]), /foreign_tag_holders:1/);
    h.extra.pop();
    const outcome = await h.run('cleanup', adopted.run);
    const deactivation = h.log.queries.find(query => query.includes('revoke_sessions'));
    assert.match(deactivation, /targets\(id, role, owner\)/u);
    assert.match(deactivation, /raw_app_meta_data->>'test_run' is not distinct from t\.owner/u);
    assert.equal(deactivation.split('null::text').length - 1, 1);
    assert.equal(deactivation.split(`'${legacyTag}'`).length - 1, 3);
    assert.deepEqual(outcome.accounts.filter(account => account.adopted).map(account => account.released), [false, false, false]);
    assert.ok(h.users.every(user => user.tag_run === legacyTag && user.tagged === true));
    assert.equal(h.log.api.filter(([method]) => method === 'PUT').length, 0);
    assert.equal(h.log.api.filter(([method]) => method === 'DELETE').length, 1);
    assert.equal(h.extra.length, 0);
    assert.equal(existsSync(path.join(h.directory, `${adopted.run}.json`)), false);
    const repeated = await h.run('cleanup', adopted.run);
    assert.equal(repeated.alreadyAbsent, true);
    assert.equal(h.log.api.filter(([method]) => method === 'PUT').length, 0);
    rmSync(path.join(h.directory, `${adopted.run}.json.closed`));
    await assert.rejects(h.run('cleanup', adopted.run), /Run record is missing while test accounts remain/);
    for (const user of h.users) { user.tag_run = null; user.tagged = false; }
    h.extra.push({ id: randomUUID(), email: `test-${adopted.run}-operator@example.invalid`, tag_run: null, tag_role: 'operator' });
    await assert.rejects(h.run('cleanup', adopted.run), /Run record is missing while test accounts remain/);
    h.extra.length = 0;
    assert.equal((await h.run('cleanup', adopted.run)).alreadyAbsent, true);
  } finally { h.finish(); }
});

test('preflight for a reused-tag run tolerates fixture and finance rows but not a foreign tag member or an unapproved Worker', () => {
  const ready = (overrides = {}, foreign = 0) => {
    const value = adoptedPreflight({ worker: { fixture_rows: 1, finance_rows: 2 }, customer: { finance_rows: 1 }, snapshot_worker: { fixture_eligible: true }, ...overrides });
    value.run.reusedTag = true;
    value.snapshot.users.find(user => user.role === 'operator').run = null;
    value.snapshot.adoption.foreign_tag_holders = foreign;
    return value;
  };
  const evaluate = value => evaluatePreflight(value.snapshot, value.reviewers, value.run, acceptancePlan, acceptanceRepository);
  assert.equal(evaluate(ready()).status, 'PASS');
  const tagged = ready();
  tagged.snapshot.users.find(user => user.role === 'operator').run = tagged.run.id;
  assert.ok(failedChecks(evaluate(tagged)).includes('admin_identity'));
  assert.ok(failedChecks(evaluate(ready({}, 1))).includes('reused_tag_members'));
  assert.match(evaluate(ready()).checks.find(check => check.name === 'reused_tag_members').detail, /Founder/);
  assert.ok(failedChecks(evaluate(ready({ worker: { fixture_rows: 1, approved_by_admin: false } }))).includes('worker:worker'));
  assert.ok(failedChecks(evaluate(ready({ worker_replacement: { tag_run: randomUUID() } }))).includes('worker:worker_replacement'));
  const plain = adoptedPreflight({ worker: { fixture_rows: 1 } });
  assert.ok(failedChecks(evaluate(plain)).includes('worker:worker'));
  assert.ok(failedChecks(evaluate({ ...ready(), run: { ...ready().run, reusedTag: undefined } })).includes('customer'));
});
