import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localRuntime, requireLocal, safeDiagnostic, withLocalLock, localLockStatus } from './supabase-local.mjs';
import { localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import { root } from './tool-path.mjs';
import { canary, canaryAccountRuntime, assertCanaryUrl } from './canary-environment.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const roles = ['customer', 'worker', 'operator'];
const workerRoles = ['worker', 'worker_replacement'];
const acceptanceRoles = [...roles, 'worker_replacement'];
const adoptedRoles = ['customer', 'worker', 'worker_replacement'];
const adoptedEmail = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/u;
const adverseDecisions = ['rejected', 'correction_requested', 'suspended', 'invalidated'];
export const scenarioServices = ['aircon', 'water'];
const serviceSkills = { aircon: 'Vệ sinh máy lạnh', water: 'Sửa vòi nước' };
export const authRole = role => (role === 'worker_replacement' ? 'worker' : role);
const ownerRun = (run, account) => (run.reusedTag === true && account?.adopted !== true ? null : run.id);

export async function withAccountLock(operation, directory = root) {
  const deadline = Date.now() + 120000;
  while (true) {
    try { return await withLocalLock(operation, directory); } catch (error) {
      if (error.code !== 'EEXIST' || error.path !== path.join(directory, '.cache', 'supabase-local.lock')
        || !['held', 'free'].includes(localLockStatus(directory).state) || Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

export function validateWorkers(workers) {
  requireLocal(workers && typeof workers === 'object' && !Array.isArray(workers)
    && Object.keys(workers).length === workerRoles.length && workerRoles.every(role => workers[role]), 'Invalid Worker scenario.');
  for (const role of workerRoles) {
    const { services, listed, accepting_jobs: accepting } = workers[role];
    requireLocal(Array.isArray(services) && services.length > 0 && new Set(services).size === services.length
      && services.every(service => scenarioServices.includes(service)) && typeof listed === 'boolean' && typeof accepting === 'boolean',
    'Invalid Worker scenario.');
  }
  return workers;
}

export function parseScenarioServices(value) {
  const services = typeof value === 'string' ? value.split(',') : [];
  requireLocal(services.length > 0 && new Set(services).size === services.length && services.every(service => scenarioServices.includes(service)),
    `Use create-acceptance SERVICES with a comma-separated subset of ${scenarioServices.join(', ')}.`);
  return Object.fromEntries(workerRoles.map(role => [role, { services: [...services], listed: true, accepting_jobs: true }]));
}

function adoptedIdentity(email) {
  return typeof email === 'string' && email.length <= 254 && adoptedEmail.test(email) && !/(?:^|[@.])example\.invalid$/u.test(email);
}

export function parseAdoptionEmails(values) {
  const addresses = Array.isArray(values) && values.length === adoptedRoles.length + 1 && uuid.test(values[adoptedRoles.length]) ? values.slice(0, adoptedRoles.length) : values;
  requireLocal(Array.isArray(addresses) && addresses.length === adoptedRoles.length && addresses.every(adoptedIdentity) && new Set(addresses).size === addresses.length,
    'Use adopt-acceptance SERVICES CUSTOMER_EMAIL WORKER_EMAIL REPLACEMENT_EMAIL [REUSED_TAG_RUN_ID] with three distinct exact lowercase email addresses outside the example.invalid namespace.');
  return Object.fromEntries(adoptedRoles.map((role, index) => [role, addresses[index]]));
}

export function parseReusedTag(values) {
  if (!Array.isArray(values) || values.length !== adoptedRoles.length + 1) return null;
  requireLocal(uuid.test(values[adoptedRoles.length]), 'The reused tag must be the run ID already carried by the three identities.');
  return values[adoptedRoles.length];
}

export function validateRun(value, identity, allowExpired = false, now = Date.now()) {
  const origin = new URL(identity?.endpoints?.['rest.http']?.url ?? 'invalid:');
  const hosted = identity?.environment === 'hosted-canary';
  if (hosted) {
    requireLocal(identity.id === canary.ref, 'Unexpected Canary project.');
    assertCanaryUrl(origin.origin);
  }
  requireLocal((hosted || (origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Boolean(origin.port)))
    && !origin.username && !origin.password && !origin.search && !origin.hash && origin.pathname === '/', 'Only a verified loopback Auth endpoint is allowed.');
  requireLocal(uuid.test(value?.id ?? '') && value.stack === identity.id && value.branch === identity.branch
    && value.origin === identity.endpoints['rest.http'].url && value.root === root, 'Run belongs to a different local stack.');
  requireLocal(Number.isFinite(Date.parse(value.expires)) && (allowExpired || Date.parse(value.expires) > now), 'Run has expired.');
  const adopted = value.adopted === true;
  requireLocal(value.adopted === undefined || (adopted && value.workers !== undefined), 'Invalid adopted run.');
  requireLocal(value.reusedTag === undefined || (value.reusedTag === true && adopted && value.provenance?.exception?.reusedTag === value.id), 'Invalid adopted run.');
  const expected = value.workers === undefined ? roles : acceptanceRoles;
  if (value.workers !== undefined) validateWorkers(value.workers);
  requireLocal(Array.isArray(value.accounts) && value.accounts.length === expected.length
    && expected.every(role => value.accounts.filter(account => account.role === role).length === 1), 'Invalid run accounts.');
  for (const account of value.accounts) {
    if (adopted && adoptedRoles.includes(account.role)) {
      requireLocal(account.adopted === true && adoptedIdentity(account.email) && uuid.test(account.userId ?? '') && account.password === undefined, 'Invalid adopted identity.');
    } else {
      requireLocal(account.adopted === undefined && account.userId === undefined && account.email === `test-${value.id}-${account.role}@example.invalid`
        && uuid.test(account.password ?? ''), 'Invalid synthetic identity.');
    }
  }
  if (adopted) {
    const owned = value.accounts.filter(account => account.adopted === true);
    requireLocal(owned.length === adoptedRoles.length && new Set(owned.map(account => account.email)).size === owned.length
      && new Set(owned.map(account => account.userId)).size === owned.length, 'Invalid adopted identities.');
  }
  return value;
}

function prepareDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  requireLocal(!lstatSync(path.dirname(directory)).isSymbolicLink() && !lstatSync(directory).isSymbolicLink()
    && lstatSync(directory).isDirectory() && path.dirname(realpathSync(directory)) === realpathSync(path.join(root, '.cache')),
  'Run directory must be a real directory within this worktree cache.');
  if (process.platform === 'win32') {
    const account = execFileSync('whoami', [], { encoding: 'utf8' }).trim();
    execFileSync('icacls', [directory, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`], { stdio: 'ignore', windowsHide: true });
  } else {
    chmodSync(directory, 0o700);
    requireLocal(lstatSync(directory).uid === process.getuid(), 'Run directory must be owned by the current user.');
  }
}

function runPath(id, directory) {
  requireLocal(uuid.test(id ?? ''), 'Run ID must be a UUID.');
  return path.join(directory, `${id}.json`);
}

function readRun(id, identity, expired, directory) {
  const file = runPath(id, directory);
  requireLocal(lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink(), 'Run record must be a regular file.');
  return validateRun(JSON.parse(readFileSync(file, 'utf8')), identity, expired);
}

export function findUser(database, run, account) {
  const adopted = account.adopted === true;
  const key = adopted ? `id=${sqlLiteral(account.userId)}` : `email=${sqlLiteral(account.email)}`;
  const rows = database.query(`select coalesce(json_agg(json_build_object('id',id,'owner',raw_app_meta_data->>'test_run','role',raw_app_meta_data->>'test_role')), '[]'::json) from auth.users where ${key};`).trim();
  const users = JSON.parse(rows);
  if (adopted && users.length === 1 && !users[0].owner && !users[0].role) return undefined;
  requireLocal(users.length <= 1 && users.every(user => uuid.test(user.id) && (user.owner ?? null) === ownerRun(run, account) && user.role === authRole(account.role)
    && (account.userId === undefined || user.id === account.userId)), 'Synthetic identity ownership mismatch.');
  return users[0]?.id;
}

export function deactivateRunAccounts(database, run) {
  const owned = run.accounts.flatMap(account => {
    const id = findUser(database, run, account);
    return id ? [{ id, role: account.role, owner: ownerRun(run, account) }] : [];
  });
  if (!owned.length) return { sessions_revoked: 0, workers_paused: 0 };
  const targets = owned.map(({ id, role, owner }) => `(${sqlLiteral(id)}::uuid,${sqlLiteral(authRole(role))},${owner === null ? 'null::text' : sqlLiteral(owner)})`).join(',');
  const result = database.query(`with targets(id, role, owner) as (values ${targets}), matching as (
    select t.id, t.role from targets t join auth.users u on u.id=t.id
    where u.raw_app_meta_data->>'test_run' is not distinct from t.owner and u.raw_app_meta_data->>'test_role'=t.role
  ), revoke_sessions as (
    delete from auth.sessions s using matching m where s.user_id=m.id and (select count(*) from matching)=${owned.length} returning s.id
  ), pause_workers as (
    update public.worker_public_profiles p set accepting_jobs=false from matching m
    where p.worker_id=m.id and m.role='worker' and p.accepting_jobs and (select count(*) from matching)=${owned.length} returning p.worker_id
  ) select json_build_object('matched',(select count(*) from matching),'sessions_revoked',(select count(*) from revoke_sessions),
    'workers_paused',(select count(*) from pause_workers));`);
  const { matched, sessions_revoked, workers_paused } = JSON.parse(result);
  requireLocal(matched === owned.length, 'Synthetic identity ownership changed before deactivation.');
  return { sessions_revoked, workers_paused };
}

export function workerProfileSql(user, role, spec) {
  requireLocal(uuid.test(user ?? '') && workerRoles.includes(role), 'Invalid Worker scenario identity.');
  validateWorkers({ worker: spec, worker_replacement: spec });
  const services = `array[${spec.services.map(sqlLiteral).join(',')}]::text[]`;
  const skills = `array[${spec.services.map(service => sqlLiteral(serviceSkills[service])).join(',')}]::text[]`;
  const label = role === 'worker' ? 'Chính' : 'Thay thế';
  return `insert into public.worker_public_profiles
    (worker_id, display_name, trade, area, experience_years, about, skills, service_areas, service_ids, listed, accepting_jobs)
    values (${sqlLiteral(user)}, ${sqlLiteral(`Thợ Kiểm Thử Canary ${label}`)}, 'Thợ điện lạnh và điện nước', 'Quận 7, TP.HCM', 5,
      'Hồ sơ thợ tổng hợp dùng cho nghiệm thu Canary.', ${skills}, array['Quận 7, TP.HCM']::text[], ${services},
      ${spec.listed ? 'true' : 'false'}, ${spec.accepting_jobs ? 'true' : 'false'})
    on conflict (worker_id) do update set display_name=excluded.display_name, trade=excluded.trade, area=excluded.area,
      about=excluded.about, skills=excluded.skills, service_areas=excluded.service_areas, service_ids=excluded.service_ids,
      listed=excluded.listed, accepting_jobs=excluded.accepting_jobs;`;
}

export function workerReadinessSql(user) {
  requireLocal(uuid.test(user ?? ''), 'Invalid Worker scenario identity.');
  return `select ${sqlLiteral(user)} || '|' || nestscout_private.worker_operationally_eligible(${sqlLiteral(user)}::uuid) || '|'
    || nestscout_private.fixture_worker_dispatchable(${sqlLiteral(user)}::uuid);`;
}

const caseFamily = { aircon: 'air_conditioning', water: 'plumbing' };
const callsPerBooking = 25;
const searchesPerBooking = 3;
const searchReserve = 3;
const canaryStack = 'hosted-canary:enrnsldktcgccgsqewqv';

export function adoptionFailures(user, role, spec, expectedRun = null, resume = false, expectedId = null, reusedTag = false) {
  const failures = [];
  const need = (name, condition) => { if (!condition) failures.push(name); };
  need('exists', Boolean(user) && uuid.test(user.id ?? '') && (expectedId === null || user.id === expectedId));
  if (!user) return failures;
  need('human', user.anonymous === false && user.confirmed === true && user.banned === false && user.deleted === false);
  need('email_identity', user.email_identity === true && user.other_identities === 0);
  need('campaign_untagged', (expectedRun === null || resume) && user.tagged === false ? true : expectedRun !== null && user.tag_run === expectedRun && user.tag_role === authRole(role));
  need('client_session', user.browser_sessions >= 1 && user.programmatic_sessions === 0);
  need('not_admin', user.admin_identity === false);
  need('no_fixture', reusedTag || user.fixture_rows === 0);
  need('no_finance_rows', reusedTag || user.finance_rows === 0);
  if (workerRoles.includes(role)) {
    const qualification = user.qualification;
    const services = Array.isArray(user.profile?.service_ids) ? user.profile.service_ids : [];
    need('qualification_approved', qualification?.status === 'approved' && qualification.reviewed === true);
    need('submitted_by_worker', user.submitted_by_worker === true);
    need('approved_by_admin', user.approved_by_admin === true && qualification?.decided_by !== user.id);
    need('no_later_adverse_decision', user.later_adverse === false);
    need('grant_active', user.grant_active === true);
    need('operationally_eligible', user.operationally_eligible === true && user.dispatchable === true);
    need('scenario_profile', Boolean(spec) && spec.services.every(service => services.includes(service))
      && user.profile?.listed === true && user.profile?.accepting_jobs === true);
  }
  return failures;
}

export function adoptionSnapshot(database, emails, tagRun = null) {
  requireLocal(Array.isArray(emails) && emails.length === adoptedRoles.length && emails.every(adoptedIdentity), 'Invalid adoption identities.');
  const decisions = 'nestscout_private.worker_qualification_decisions';
  requireLocal(tagRun === null || uuid.test(tagRun), 'Invalid reused tag.');
  const holders = tagRun === null ? 'null' : `(select count(*) from auth.users m where m.raw_app_meta_data->>'test_run'=${sqlLiteral(tagRun)}
      and lower(m.email) not in (${emails.map(sqlLiteral).join(',')}))`;
  return JSON.parse(database.query(`select json_build_object('foreign_tag_holders', ${holders},
    'users', (select coalesce(json_agg(json_build_object(
    'id',u.id,'email',u.email,'created_at',u.created_at,'anonymous',coalesce(u.is_anonymous,false),'confirmed',u.email_confirmed_at is not null,
    'banned',coalesce(u.banned_until>now(),false),'deleted',u.deleted_at is not null,
    'tagged',(u.raw_app_meta_data ? 'test_run') or (u.raw_app_meta_data ? 'test_role'),
    'tag_run',u.raw_app_meta_data->>'test_run','tag_role',u.raw_app_meta_data->>'test_role',
    'email_identity',exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='email'),
    'other_identities',(select count(*) from auth.identities i where i.user_id=u.id and i.provider<>'email'),
    'browser_sessions',(select count(*) from auth.sessions s where s.user_id=u.id and s.user_agent ~* '(mozilla|webkit|chrome|safari|firefox|edg|okhttp|cfnetwork|dalvik)' and s.user_agent !~* '\\m(node|undici|curl|wget|python|axios|httpie|postman)'),
    'programmatic_sessions',(select count(*) from auth.sessions s where s.user_id=u.id and (s.user_agent is null or s.user_agent !~* '(mozilla|webkit|chrome|safari|firefox|edg|okhttp|cfnetwork|dalvik)' or s.user_agent ~* '\\m(node|undici|curl|wget|python|axios|httpie|postman)')),
    'finance_rows',(select count(*) from nestscout_private.finance_worker_accounts w where w.worker_id=u.id)
      +(select count(*) from nestscout_private.finance_orders o where o.customer_id=u.id)
      +(select count(*) from nestscout_private.finance_referral_codes c where c.owner_id=u.id)
      +(select count(*) from nestscout_private.finance_referral_attributions a where a.customer_id=u.id or a.inviter_id=u.id),
    'admin_identity',exists(select 1 from nestscout_private.admin_access_identity a where a.user_id=u.id),
    'fixture_rows',(select count(*) from nestscout_private.worker_dispatch_eligibility e where e.user_id=u.id),
    'qualification',(select json_build_object('status',q.status,'reviewed',q.reviewed,'decided_by',q.decided_by,'profile_version',q.profile_version)
      from nestscout_private.worker_qualifications q where q.user_id=u.id),
    'submitted_by_worker',exists(select 1 from ${decisions} d where d.worker_id=u.id and d.decision='submitted' and d.actor_id=u.id
      and d.profile_version=(select q.profile_version from nestscout_private.worker_qualifications q where q.user_id=u.id)),
    'approved_by_admin',exists(select 1 from ${decisions} d join nestscout_private.admin_access_identity a on a.user_id=d.actor_id
      join nestscout_private.worker_qualifications q on q.user_id=d.worker_id
      where d.worker_id=u.id and d.decision='approved' and d.actor_id<>u.id and d.profile_version=q.profile_version and q.decided_by=d.actor_id),
    'later_adverse',exists(select 1 from ${decisions} d where d.worker_id=u.id and d.decision in (${adverseDecisions.map(sqlLiteral).join(',')})
      and d.created_at>=(select max(a.created_at) from ${decisions} a where a.worker_id=u.id and a.decision='approved')),
    'grant_active',exists(select 1 from public.worker_access_grants g where g.user_id=u.id and g.status='active'),
    'operationally_eligible',nestscout_private.worker_operationally_eligible(u.id),
    'dispatchable',nestscout_private.fixture_worker_dispatchable(u.id),
    'profile',(select json_build_object('service_ids',p.service_ids,'listed',p.listed,'accepting_jobs',p.accepting_jobs) from public.worker_public_profiles p where p.worker_id=u.id)
  )),'[]'::json) from auth.users u where lower(u.email) in (${emails.map(sqlLiteral).join(',')})));`));
}

export async function adoptAcceptance({ database, identity, workers, emails, runs, tag, untag, writeRun, removeRun, now = Date.now(), newId = randomUUID, reusedTag = null }) {
  validateWorkers(workers);
  const addresses = adoptedRoles.map(role => emails[role]);
  const prior = runs.find(run => run.adopted === true && adoptedRoles.every(role => run.accounts.find(account => account.role === role)?.email === emails[role]));
  requireLocal(!runs.some(run => run !== prior && run.accounts.some(account => account.adopted === true && addresses.includes(account.email))), 'An identity already belongs to another adopted run.');
  requireLocal(!prior || (Date.parse(prior.expires) > now && !prior.deactivatedAt && JSON.stringify(prior.workers) === JSON.stringify(workers)), 'The prior adopted run expired, was deactivated or covers other services; release it with cleanup first.');
  requireLocal(!prior || (prior.reusedTag === true) === (reusedTag !== null), 'The prior adopted run used a different membership mode.');
  requireLocal(reusedTag === null || !runs.some(run => run.id === reusedTag && run !== prior), 'The reused tag belongs to another run record.');
  const legacy = reusedTag !== null;
  const snapshot = adoptionSnapshot(database, addresses, reusedTag);
  const users = snapshot.users ?? [];
  requireLocal(users.length === adoptedRoles.length && new Set(users.map(user => user.id)).size === users.length, 'Adoption needs exactly three existing identities.');
  const failures = adoptedRoles.flatMap(role => adoptionFailures(users.find(user => user.email === emails[role]), role, workers[role], legacy ? reusedTag : prior?.id ?? null, !legacy,
    prior?.accounts.find(account => account.role === role).userId ?? null, legacy).map(name => `${role}:${name}`));
  if (legacy && Number(snapshot.foreign_tag_holders) !== 0) failures.push(`foreign_tag_holders:${snapshot.foreign_tag_holders}`);
  requireLocal(failures.length === 0, `Adoption refused (${failures.join(', ')}).`);
  const id = prior?.id ?? (legacy ? reusedTag : newId());
  const run = prior ?? { id, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url,
    expires: new Date(now + 86400000).toISOString(), adopted: true, ...(legacy ? { reusedTag: true } : {}), workers,
    accounts: [...adoptedRoles.map(role => ({ role, email: emails[role], userId: users.find(user => user.email === emails[role]).id, adopted: true })),
      { role: 'operator', email: `test-${id}-operator@example.invalid`, password: randomUUID() }],
    provenance: { adoptedAt: new Date(now).toISOString(), evidence: users,
      ...(legacy ? { exception: { reusedTag, waived: ['campaign_untagged', 'no_fixture', 'no_finance_rows'], decision: 'Founder chat decision 2026-12-15, exact three identities only' } } : {}) } };
  validateRun(run, identity, false, now);
  const pending = run.accounts.filter(account => account.adopted === true && users.find(user => user.id === account.userId).tagged === false);
  if (prior && pending.length === 0) return { run, reused: true };
  if (!prior) writeRun(run);
  const tagged = [];
  try {
    for (const account of pending) {
      tagged.push(account);
      await tag(account.userId, id, authRole(account.role));
      requireLocal(findUser(database, run, account) === account.userId, 'Campaign membership was not recorded.');
    }
  } catch (error) {
    const stuck = [];
    for (const account of tagged.reverse()) {
      try {
        if (findUser(database, run, account) !== account.userId) continue;
        await untag(account.userId);
        requireLocal(findUser(database, run, account) === undefined, 'Campaign membership was not released.');
      } catch { stuck.push(account.role); }
    }
    if (!prior && stuck.length === 0) removeRun(id);
    if (stuck.length) throw new Error(`Adoption failed and membership remains for ${stuck.join(', ')}; run ${id} is retained for cleanup.`, { cause: error });
    throw error;
  }
  return { run, reused: false };
}

export function parseAcceptancePlan(values) {
  requireLocal(Array.isArray(values) && values.length === 4 && values.every(value => /^[0-9]{1,7}$/u.test(value ?? '')), 'Use preflight RUN_ID BOOKINGS MAX_CALLS SEARCHES CAP_MICRO_USD.');
  const [bookings, maxCalls, searches, capMicroUsd] = values.map(Number);
  requireLocal(bookings >= 2 && bookings <= 6 && maxCalls >= bookings * callsPerBooking && maxCalls <= 200
    && searches >= bookings * searchesPerBooking + searchReserve && searches <= 40 && capMicroUsd >= 1 && capMicroUsd <= 1000000,
  'The planned provider window does not cover the scenario or exceeds the hard limits.');
  return { bookings, maxCalls, searches, capMicroUsd };
}

export function evaluatePreflight(snapshot, reviewers, run, plan, repository, now = Date.now()) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, status: pass ? 'PASS' : 'FAIL', detail });
  const users = Array.isArray(snapshot?.users) ? snapshot.users : [];
  const account = role => run.accounts.find(item => item.role === role);
  const user = role => users.find(item => item.email === account(role)?.email);
  const scenario = run.workers;
  add('run_scenario', Boolean(scenario) && Date.parse(run.expires) > now + 7200000, scenario ? 'Run covers the acceptance window.' : 'Run has no Worker scenario; use create-acceptance.');
  const adopted = run.adopted === true;
  const evidence = role => snapshot?.adoption?.users?.find(item => item.email === account(role)?.email && item.id === account(role)?.userId);
  const customer = user('customer');
  add('customer', Boolean(customer) && customer.run === run.id && customer.role === 'customer' && customer.anonymous === false && customer.consent === true
    && (!adopted || adoptionFailures(evidence('customer'), 'customer', undefined, run.id, false, null, run.reusedTag === true).length === 0),
  'Synthetic Customer exists with Kael data-sharing consent.');
  add('sessions', ['customer', 'worker', 'worker_replacement'].every(role => Number(user(role)?.sessions) >= 1), 'Customer and both Workers have an active session.');
  add('admin_dashboard', snapshot?.admin?.grant === true && Number(snapshot.admin.password_sessions) >= 1,
    'The designated Admin identity has its read grant and a live password session under twelve hours old.');
  for (const role of workerRoles) {
    const worker = user(role);
    const spec = scenario?.[role];
    const services = Array.isArray(worker?.profile?.service_ids) ? worker.profile.service_ids : [];
    const rejected = adopted ? adoptionFailures(evidence(role), role, spec, run.id, false, null, run.reusedTag === true) : [];
    add(`worker:${role}`, Boolean(worker && spec) && worker.run === run.id && worker.role === 'worker' && worker.grant_active === true
      && (adopted ? (run.reusedTag === true || worker.fixture_eligible === false) && rejected.length === 0 : worker.fixture_eligible === true) && worker.operationally_eligible === true && worker.dispatchable === true && spec.services.every(service => services.includes(service))
      && worker.profile.listed === true && worker.profile.accepting_jobs === true,
    rejected.length ? `Adopted Worker identity failed: ${rejected.join(', ')}.` : 'Worker is granted, eligible, listed, accepting and covers every scenario service.');
  }
  if (run.reusedTag === true) add('reused_tag_members', Number(snapshot?.adoption?.foreign_tag_holders) === 0,
    'Reused-tag exception approved by the Founder: adopted identities may carry fixture eligibility and finance rows, and no other account carries the tag.');
  add('distinct_workers', Boolean(user('worker')?.id) && user('worker').id !== user('worker_replacement')?.id, 'Primary and replacement Workers differ.');
  const wanted = scenario?.worker?.services ?? [];
  add('service_compatibility', wanted.length > 0 && wanted.every(service => (snapshot?.case_families ?? []).includes(caseFamily[service]))
    && wanted.every(service => scenario.worker_replacement.services.includes(service)), 'Every scenario service has a current knowledge case and both Workers cover it.');
  const pair = new Set([user('worker')?.id, user('worker_replacement')?.id]);
  add('reviewer_selection', wanted.length > 0 && pair.size === 2 && !pair.has(undefined) && wanted.every(service => reviewers?.[service]?.first && reviewers[service].second
    && reviewers[service].first !== reviewers[service].second && pair.has(reviewers[service].first) && pair.has(reviewers[service].second)),
  'Reviewer selection picks the primary or replacement, then the other after a decline.');
  add('admin', Date.parse(user('operator')?.operator_until ?? '') > now + 5400000, 'Admin grant stays valid beyond the window.');
  const operator = user('operator');
  add('admin_identity', Boolean(operator) && (operator.run ?? null) === ownerRun(run, run.accounts.find(account => account.role === 'operator')) && operator.role === 'operator', 'Operator account belongs to this run.');
  add('candidate', repository?.clean === true && /^[0-9a-f]{40}$/u.test(repository?.head ?? '') && snapshot?.functions?.reviewer === true
    && snapshot.functions.preflights === true && snapshot.functions.recovery === true, 'Working tree is clean and the Canary database carries the candidate functions.');
  add('provider_window', Number(snapshot?.open_windows) === 0, 'No other paid window is open.');
  return { status: checks.every(check => check.status === 'PASS') ? 'PASS' : 'FAIL', checks, head: repository?.head ?? null, plan };
}

function preflightSnapshot(database, run) {
  const emails = run.accounts.map(account => sqlLiteral(account.email)).join(',');
  return JSON.parse(database.query(`select json_build_object(
    'users', (select coalesce(json_agg(json_build_object('id',u.id,'email',u.email,'role',u.raw_app_meta_data->>'test_role','run',u.raw_app_meta_data->>'test_run',
      'anonymous',coalesce(u.is_anonymous,false),
      'sessions',(select count(*) from auth.sessions s where s.user_id=u.id and (s.not_after is null or s.not_after>now())),
      'consent',nestscout_private.has_consent(u.id,'ai_sharing'),
      'grant_active',exists(select 1 from public.worker_access_grants g where g.user_id=u.id and g.status='active'),
      'fixture_eligible',exists(select 1 from nestscout_private.worker_dispatch_eligibility e where e.user_id=u.id and e.active and e.basis='local_fixture'),
      'operationally_eligible',nestscout_private.worker_operationally_eligible(u.id),
      'dispatchable',nestscout_private.fixture_worker_dispatchable(u.id),
      'profile',(select json_build_object('service_ids',p.service_ids,'listed',p.listed,'accepting_jobs',p.accepting_jobs) from public.worker_public_profiles p where p.worker_id=u.id),
      'operator_until',(select max(g.expires_at) from nestscout_private.operator_grants g where g.user_id=u.id and g.revoked_at is null and g.expires_at>now()))),'[]'::json)
      from auth.users u where u.email in (${emails})),
    'admin', (select json_build_object('grant',exists(select 1 from nestscout_private.admin_read_grants g where g.user_id=i.user_id and g.revoked_at is null),
      'password_sessions',(select count(*) from auth.sessions s where s.user_id=i.user_id and s.created_at>now()-interval '12 hours' and (s.not_after is null or s.not_after>now())
        and exists (select 1 from auth.mfa_amr_claims a where a.session_id=s.id and a.authentication_method='password')))
      from nestscout_private.admin_access_identity i),
    'case_families', (select coalesce(json_agg(distinct split_part(k.source_id,'.',1)),'[]'::json) from public.kael_knowledge_sources k
      where k.source_kind='synthetic_case' and k.is_current and k.publication='published' and k.effective_at<=clock_timestamp() and (k.expires_at is null or k.expires_at>clock_timestamp())),
    'functions', json_build_object('reviewer',to_regprocedure('nestscout_private.kael_evidence_reviewer(uuid,text,uuid,uuid,uuid)') is not null,
      'preflights',to_regclass('nestscout_private.kael_acceptance_preflights') is not null,
      'recovery',to_regprocedure('nestscout_private.kael_pricing_recovery(uuid,uuid,uuid,text,integer)') is not null),
    'open_windows', (select count(*) from nestscout_private.kael_pilot_budgets b where b.stack_id=${sqlLiteral(canaryStack)} and b.enabled and not b.halted and b.expires_at>now())
  );`));
}

function preflightReviewers(database, run, snapshot) {
  const customer = snapshot.users.find(item => item.email === run.accounts.find(account => account.role === 'customer').email);
  if (!customer || !run.workers) return {};
  const pick = (service, exclude) => database.query(`select coalesce(nestscout_private.kael_evidence_reviewer(${sqlLiteral(customer.id)}::uuid,${sqlLiteral(service)},null,null,${exclude ? `${sqlLiteral(exclude)}::uuid` : 'null'})::text,'');`).trim() || null;
  return Object.fromEntries(run.workers.worker.services.map(service => {
    const first = pick(service, null);
    return [service, { first, second: first ? pick(service, first) : null }];
  }));
}

function repositoryState() {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  return { head: git(['rev-parse', 'HEAD']), clean: git(['status', '--porcelain', '--untracked-files=all']) === '' };
}

export function runPreflight(database, run, plan, attest, repository = repositoryState(), now = Date.now()) {
  const snapshot = preflightSnapshot(database, run);
  if (run.adopted === true) snapshot.adoption = adoptionSnapshot(database, run.accounts.filter(account => account.adopted).map(account => account.email), run.reusedTag === true ? run.id : null);
  const outcome = evaluatePreflight(snapshot, preflightReviewers(database, run, snapshot), run, plan, repository, now);
  if (attest && outcome.status === 'PASS') {
    const actors = ['customer', 'worker', 'worker_replacement'].map(role => snapshot.users.find(item => item.email === run.accounts.find(account => account.role === role).email).id);
    database.query(`with closed as (update nestscout_private.kael_acceptance_preflights set consumed_at=clock_timestamp() where consumed_at is null returning id)
      insert into nestscout_private.kael_acceptance_preflights(head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
      values (${sqlLiteral(outcome.head)},array[${actors.map(sqlLiteral).join(',')}]::uuid[],${plan.maxCalls},${plan.searches},${plan.capMicroUsd},${sqlLiteral(JSON.stringify(outcome.checks))}::jsonb);`);
    return { ...outcome, attested: true };
  }
  return { ...outcome, attested: false };
}

const chatLimits = { maxCalls: 10, capMicroUsd: 100000 };

export function parseChatPlan(values) {
  requireLocal(Array.isArray(values) && values.length === 2 && values.every(value => /^[0-9]{1,6}$/u.test(value ?? '')), 'Use chat-preflight CUSTOMER_ID MAX_CALLS CAP_MICRO_USD.');
  const [maxCalls, capMicroUsd] = values.map(Number);
  requireLocal(maxCalls >= 1 && maxCalls <= chatLimits.maxCalls && capMicroUsd >= 1 && capMicroUsd <= chatLimits.capMicroUsd,
    'A single-Customer chat check is limited to 10 calls and 100000 micro USD.');
  return { maxCalls, searches: 1, capMicroUsd };
}

export function evaluateChatPreflight(snapshot, plan, repository) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, status: pass ? 'PASS' : 'FAIL', detail });
  const user = snapshot?.user;
  add('customer', Boolean(user) && uuid.test(user.id ?? '') && user.anonymous === false && user.confirmed === true && user.banned === false
    && user.deleted === false && user.admin_identity === false && user.consent === true,
  'A confirmed human Customer, not the Admin identity, with Kael data-sharing consent.');
  add('session', Number(user?.browser_sessions) >= 1 && Number(user?.programmatic_sessions) === 0, 'The Customer is signed in through a browser only.');
  add('candidate', repository?.clean === true && /^[0-9a-f]{40}$/u.test(repository?.head ?? '') && snapshot?.preflights === true,
    'Working tree is clean and the Canary database carries the preflight gate.');
  add('provider_window', Number(snapshot?.open_windows) === 0, 'No other paid window is open.');
  return { status: checks.every(check => check.status === 'PASS') ? 'PASS' : 'FAIL', scope: 'single-customer-chat', checks, head: repository?.head ?? null, plan };
}

export function runChatPreflight(database, user, plan, attest, repository = repositoryState()) {
  requireLocal(uuid.test(user ?? ''), 'Invalid Customer identity.');
  const browser = "'(mozilla|webkit|chrome|safari|firefox|edg|okhttp|cfnetwork|dalvik)'";
  const tool = "'\\m(node|undici|curl|wget|python|axios|httpie|postman)'";
  const snapshot = JSON.parse(database.query(`select json_build_object(
    'user', (select json_build_object('id',u.id,'anonymous',coalesce(u.is_anonymous,false),'confirmed',u.email_confirmed_at is not null,
      'banned',coalesce(u.banned_until>now(),false),'deleted',u.deleted_at is not null,
      'admin_identity',exists(select 1 from nestscout_private.admin_access_identity a where a.user_id=u.id),
      'consent',nestscout_private.has_consent(u.id,'ai_sharing'),
      'browser_sessions',(select count(*) from auth.sessions s where s.user_id=u.id and s.user_agent ~* ${browser} and s.user_agent !~* ${tool}),
      'programmatic_sessions',(select count(*) from auth.sessions s where s.user_id=u.id and (s.user_agent is null or s.user_agent !~* ${browser} or s.user_agent ~* ${tool})))
      from auth.users u where u.id=${sqlLiteral(user)}::uuid),
    'preflights', to_regclass('nestscout_private.kael_acceptance_preflights') is not null,
    'open_windows', (select count(*) from nestscout_private.kael_pilot_budgets b where b.stack_id=${sqlLiteral(canaryStack)} and b.enabled and not b.halted and b.expires_at>now())
  );`));
  const outcome = evaluateChatPreflight(snapshot, plan, repository);
  if (!attest || outcome.status !== 'PASS') return { ...outcome, attested: false };
  database.query(`with closed as (update nestscout_private.kael_acceptance_preflights set consumed_at=clock_timestamp() where consumed_at is null returning id)
    insert into nestscout_private.kael_acceptance_preflights(head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (${sqlLiteral(outcome.head)},array[${sqlLiteral(snapshot.user.id)}]::uuid[],${plan.maxCalls},${plan.searches},${plan.capMicroUsd},${sqlLiteral(JSON.stringify(outcome.checks))}::jsonb);`);
  return { ...outcome, attested: true };
}

export function deleteOperatorEvents(database, user, run) {
  requireLocal(uuid.test(user ?? '') && uuid.test(run ?? ''), 'Invalid owned audit identity.');
  database.query(`delete from nestscout_private.operator_grant_events where user_id=${sqlLiteral(user)} and reference=${sqlLiteral(`test-${run}`)};`);
}

export function retainedRequestAudit(database, customer, run) {
  requireLocal(uuid.test(customer ?? '') && uuid.test(run?.id ?? ''), 'Invalid retained request owner.');
  const result = JSON.parse(database.query(`select json_build_object('requests',count(*),'verified_cancelled',count(*) filter (
    where r.cancelled_at is not null and exists (
      select 1 from nestscout_private.kael_approvals a join public.kael_tasks t on t.id=a.task_id and t.owner_id=r.owner_id
      where a.id=r.submission_key and a.owner_id=r.owner_id and a.tool='service_request_submit'
        and a.status='consumed' and a.outcome='succeeded' and a.result->>'resource_kind'='service_request'
        and a.result->>'resource_id'=r.id::text
    ) and not exists (select 1 from public.service_jobs j where j.request_id=r.id)))
    from public.service_requests r join auth.users u on u.id=r.owner_id
    where r.owner_id=${sqlLiteral(customer)} and r.submission_key<>${sqlLiteral(run.id)}
      and u.raw_app_meta_data->>'test_run'=${sqlLiteral(run.id)} and u.raw_app_meta_data->>'test_role'='customer';`));
  requireLocal(Number.isSafeInteger(result.requests) && result.requests >= 0
    && result.requests === result.verified_cancelled, 'Unregistered request resources require explicit recovery; cleanup stopped.');
  return result.requests;
}

async function api(runtime, identity, method, suffix, body) {
  requireLocal(runtime.verify().id === identity.id, 'Local stack changed before Auth operation.');
  const status = runtime.status();
  requireLocal(status.identity.id === identity.id && status.endpoints['rest.http'].url === identity.endpoints['rest.http'].url, 'Local Auth endpoint changed.');
  const key = status.env.SERVICE_ROLE_KEY;
  requireLocal(typeof key === 'string' && key.length > 20, 'Local Auth administration key unavailable.');
  const response = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/admin/users${suffix}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { connection: 'close', apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  requireLocal(response.ok, `Local Auth operation failed (${response.status}).`);
  return method === 'DELETE' ? null : response.json();
}

async function authenticate(runtime, identity, account, user) {
  const status = runtime.status();
  requireLocal(runtime.verify().id === identity.id && status.identity.id === identity.id
    && status.endpoints['rest.http'].url === identity.endpoints['rest.http'].url, 'Local Auth endpoint changed.');
  requireLocal(/^sb_publishable_[A-Za-z0-9_-]+$/u.test(status.env.PUBLISHABLE_KEY ?? ''), 'Local publishable key unavailable.');
  const headers = { connection: 'close', apikey: status.env.PUBLISHABLE_KEY, 'content-type': 'application/json' };
  const login = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/token?grant_type=password`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers,
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  requireLocal(login.ok, `Local authentication failed (${login.status}).`);
  const session = await login.json();
  requireLocal(typeof session.access_token === 'string' && typeof session.refresh_token === 'string' && session.user?.id === user && runtime.verify().id === identity.id, 'Local session or stack identity invalid.');
  const logout = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/logout`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { ...headers, authorization: `Bearer ${session.access_token}` },
  });
  requireLocal(logout.ok, `Local logout failed (${logout.status}).`);
  const revoked = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers,
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  const result = await revoked.json();
  requireLocal([400, 401].includes(revoked.status) && ['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found'].includes(result.error_code ?? result.code), 'Test refresh session revocation was not verified.');
}

async function cleanupMedia(runtime, identity, database, user) {
  const rows = JSON.parse(database.query(`select coalesce(json_agg(json_build_object('bucket',bucket_id,'name',name)), '[]'::json) from storage.objects where owner_id=${sqlLiteral(user)};`).trim());
  for (const object of rows) {
    requireLocal(['avatars', 'request-photos', 'worker-documents', 'worker-payout-qr'].includes(object.bucket)
      && typeof object.name === 'string' && object.name.startsWith(`${user}/`) && !object.name.split('/').includes('..'), 'Unrecognized test-owned media; cleanup stopped.');
    const key = runtime.status().env.SERVICE_ROLE_KEY;
    const response = await fetch(`${identity.endpoints['rest.http'].url}/storage/v1/object/${object.bucket}`, {
      method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { connection: 'close', apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [object.name] }),
    });
    requireLocal(response.ok, `Test media cleanup failed (${response.status}).`);
  }
  requireLocal(database.query(`select count(*) from storage.objects where owner_id=${sqlLiteral(user)};`).trim() === '0', 'Test media remains after cleanup.');
}

export function expiredRuns(runs, identity, now = Date.now()) {
  return runs.map(run => validateRun(run, identity, true, now)).filter(run => Date.parse(run.expires) <= now).map(run => run.id);
}

export async function testAccounts(action, id, environment = 'local', onProgress = async () => {}, plan = [], dependencies = {}) {
  requireLocal(['local', 'hosted-canary'].includes(environment), 'Production testing is forbidden.');
  const directory = dependencies.directory ?? path.join(root, '.cache', environment === 'local' ? 'local-test-runs' : 'canary-test-runs');
  const call = dependencies.api ?? api;
  requireLocal(['create', 'create-acceptance', 'adopt-acceptance', 'runs', 'sweep', 'provision', 'authenticate', 'list', 'cleanup', 'expire', 'preflight', 'preflight-attest', 'chat-preflight', 'chat-preflight-attest'].includes(action), 'Use create, create-acceptance SERVICES, adopt-acceptance SERVICES CUSTOMER_EMAIL WORKER_EMAIL REPLACEMENT_EMAIL, runs, sweep, provision RUN_ID, authenticate RUN_ID, preflight RUN_ID BOOKINGS MAX_CALLS SEARCHES CAP_MICRO_USD, preflight-attest RUN_ID BOOKINGS MAX_CALLS SEARCHES CAP_MICRO_USD, list RUN_ID, cleanup RUN_ID, expire RUN_ID, chat-preflight CUSTOMER_ID MAX_CALLS CAP_MICRO_USD or chat-preflight-attest CUSTOMER_ID MAX_CALLS CAP_MICRO_USD.');
  const chat = ['chat-preflight', 'chat-preflight-attest'].includes(action) ? parseChatPlan(plan) : undefined;
  requireLocal(!chat || environment === 'hosted-canary', 'The chat preflight is only for the hosted Canary.');
  const preflight = ['preflight', 'preflight-attest'].includes(action) ? parseAcceptancePlan(plan) : undefined;
  requireLocal(!preflight || environment === 'hosted-canary', 'The acceptance preflight is only for the hosted Canary.');
  const scenario = ['create-acceptance', 'adopt-acceptance'].includes(action);
  const workers = scenario ? parseScenarioServices(id) : undefined;
  const emails = action === 'adopt-acceptance' ? parseAdoptionEmails(plan) : undefined;
  requireLocal(!emails || environment === 'hosted-canary', 'Adoption is only for the hosted Canary.');
  requireLocal(['create', 'runs', 'sweep'].includes(action) ? id === undefined : scenario || uuid.test(id ?? ''), 'Invalid run ID.');
  return withAccountLock(async () => {
    const hosted = environment === 'hosted-canary' ? (dependencies.hosted ?? canaryAccountRuntime()) : null;
    const runtime = hosted?.runtime ?? localRuntime();
    const identity = runtime.verify();
    prepareDirectory(directory);
    if (chat) return { environment, ...runChatPreflight(hosted.database, id, chat, action === 'chat-preflight-attest') };
    if (action === 'runs') {
      return readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json')).map(file => {
        const run = readRun(file.slice(0, -5), identity, true, directory);
        return { run: run.id, expires: run.expires, expired: Date.parse(run.expires) <= Date.now() };
      });
    }
    if (action === 'create' || action === 'create-acceptance') {
      await sweepExpired();
      requireLocal(readdirSync(directory).filter(file => /^[0-9a-f-]{36}\.json$/u.test(file)).length < 10, 'Local run quota reached; clean up owned runs first.');
      const runId = randomUUID();
      const value = { id: runId, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url,
        expires: new Date(Date.now() + 86400000).toISOString(),
        accounts: (workers ? acceptanceRoles : roles).map(role => ({ role, email: `test-${runId}-${role}@example.invalid`, password: randomUUID() })),
        ...(workers ? { workers } : {}) };
      writeFileSync(runPath(runId, directory), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      return { run: runId, expires: value.expires, credentials_file: runPath(runId, directory), environment };
    }
    if (action === 'adopt-acceptance') {
      const database = hosted.database;
      requireLocal(database.identity === identity.id, 'Database does not match the verified Auth environment.');
      requireLocal(readdirSync(directory).filter(file => /^[0-9a-f-]{36}\.json$/u.test(file)).length < 10, 'Local run quota reached; clean up owned runs first.');
      const runs = readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json')).map(file => readRun(file.slice(0, -5), identity, true, directory));
      const outcome = await adoptAcceptance({ database, identity, workers, emails, runs, now: Date.now(), reusedTag: parseReusedTag(plan),
        tag: (user, runId, role) => call(runtime, identity, 'PUT', `/${user}`, { app_metadata: { test_run: runId, test_role: role } }),
        untag: user => call(runtime, identity, 'PUT', `/${user}`, { app_metadata: { test_run: null, test_role: null } }),
        writeRun: run => writeFileSync(runPath(run.id, directory), JSON.stringify(run), { flag: 'wx', mode: 0o600 }),
        removeRun: runId => unlinkSync(runPath(runId, directory)) });
      return { run: outcome.run.id, expires: outcome.run.expires, reused: outcome.reused, environment, credentials_file: runPath(outcome.run.id, directory),
        exception: outcome.run.provenance?.exception ?? null,
        accounts: outcome.run.accounts.map(account => ({ role: account.role, adopted: account.adopted === true, userId: account.userId ?? null })) };
    }
    async function runAction(action, id) {
      const database = hosted?.database ?? localKnowledgeDatabase();
      requireLocal(database.identity === identity.id, 'Database does not match the verified Auth environment.');
      if (action === 'cleanup' && !existsSync(runPath(id, directory)) && existsSync(`${runPath(id, directory)}.closed`)) return { run: id, environment, alreadyAbsent: true, accounts: [] };
      if (action === 'cleanup' && !existsSync(runPath(id, directory))) {
        const remaining = database.query(`select count(*) from auth.users where raw_app_meta_data->>'test_run'=${sqlLiteral(id)} or email=${sqlLiteral(`test-${id}-operator@example.invalid`)};`).trim();
        requireLocal(remaining === '0', 'Run record is missing while test accounts remain; recover the owned run before cleanup.');
        return { run: id, environment, alreadyAbsent: true, accounts: [] };
      }
      const run = readRun(id, identity, ['cleanup', 'list', 'expire'].includes(action), directory);
      if (action === 'expire') requireLocal(Date.parse(run.expires) <= Date.now(), 'Run has not expired.');
      if (preflight) return { run: id, environment, ...runPreflight(database, run, preflight, action === 'preflight-attest') };
      if (['cleanup', 'expire'].includes(action)) {
        const deactivation = run.adopted === true && run.deactivatedAt ? { sessions_revoked: 0, workers_paused: 0 } : deactivateRunAccounts(database, run);
        if (run.adopted === true && !run.deactivatedAt) {
          const marked = `${runPath(id, directory)}.${randomUUID()}.tmp`;
          writeFileSync(marked, JSON.stringify({ ...run, deactivatedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
          renameSync(marked, runPath(id, directory));
        }
        await onProgress({ action, run: id, environment, phase: 'deactivated', ...deactivation, timestamp: new Date().toISOString() });
        const customer = run.adopted === true ? undefined : findUser(database, run, run.accounts.find(account => account.role === 'customer'));
        const retained = customer ? retainedRequestAudit(database, customer, run) : 0;
        if (retained > 0) return { run: id, environment, disposition: 'retained_audit', retained_requests: retained, ...deactivation };
      }
      const accounts = [];
      for (const account of run.accounts) {
        await onProgress({ action, run: id, environment, role: account.role, phase: 'starting', timestamp: new Date().toISOString() });
        let user = findUser(database, run, account);
        if (account.adopted === true) {
          const release = ['cleanup', 'expire'].includes(action);
          requireLocal(user || release || action === 'list', 'Adopted identity is missing or already released.');
          if (release && user && run.reusedTag !== true) {
            await call(runtime, identity, 'PUT', `/${user}`, { app_metadata: { test_run: null, test_role: null } });
            requireLocal(findUser(database, run, account) === undefined, 'Campaign membership was not released.');
          }
          accounts.push({ role: account.role, userId: account.userId, present: true, adopted: true, released: release && run.reusedTag !== true });
          await onProgress({ action, run: id, environment, ...accounts.at(-1), phase: 'completed', timestamp: new Date().toISOString() });
          continue;
        }
        if (action === 'provision' && !user) {
          const created = await call(runtime, identity, 'POST', '', { email: account.email, password: account.password,
            email_confirm: true, app_metadata: { ...(ownerRun(run, account) === null ? {} : { test_run: run.id }), test_role: authRole(account.role) } });
          user = findUser(database, run, account);
          requireLocal(user && user === created.id, 'Created user identity did not match the local database.');
        }
        if (action === 'provision' && user && workerRoles.includes(account.role)) {
          const granted = database.query(`with inserted as (insert into public.worker_access_grants(user_id) values (${sqlLiteral(user)}) on conflict (user_id) do nothing returning user_id) select user_id from inserted union select user_id from public.worker_access_grants where user_id=${sqlLiteral(user)} and status='active';`).trim();
          requireLocal(granted === user, 'Worker grant is not active.');
          const eligible = database.query(`with inserted as (insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values (${sqlLiteral(user)},'local_fixture',true) on conflict (user_id) do nothing returning user_id) select user_id from inserted union select user_id from nestscout_private.worker_dispatch_eligibility where user_id=${sqlLiteral(user)} and active and basis='local_fixture';`).trim();
          requireLocal(eligible === user, 'Worker fixture eligibility is not active.');
          if (run.workers) {
            const spec = run.workers[account.role];
            database.query(workerProfileSql(user, account.role, spec));
            const ready = database.query(workerReadinessSql(user)).trim();
            requireLocal(ready === `${user}|true|${spec.accepting_jobs}`, 'Worker scenario profile is not ready.');
          }
        }
        if (action === 'provision' && user && account.role === 'operator') {
          database.query(`select case when exists (select 1 from nestscout_private.operator_grants where user_id=${sqlLiteral(user)} and reference=${sqlLiteral(`test-${run.id}`)} and revoked_at is null and expires_at > now()) then null else nestscout_private.grant_beta_operator(${sqlLiteral(user)}, ${sqlLiteral(`test-${run.id}`)}, 1) end;`);
        }
        if (action === 'authenticate') {
          requireLocal(user, 'Synthetic account is missing.');
          await (dependencies.authenticate ?? authenticate)(runtime, identity, account, user);
        }
        if (['cleanup', 'expire'].includes(action) && user) {
          await cleanupMedia(runtime, identity, database, user);
          if (account.role === 'customer') {
            const requests = database.query(`select count(*) from public.service_requests where owner_id=${sqlLiteral(user)} and submission_key<>${sqlLiteral(run.id)};`).trim();
            requireLocal(requests === '0', 'Unregistered request resources require explicit recovery; cleanup stopped.');
            database.query(`delete from public.request_photos where owner_id=${sqlLiteral(user)};`);
            database.query(`delete from public.notifications where recipient_id=${sqlLiteral(user)};`);
            database.query(`delete from public.service_requests where owner_id=${sqlLiteral(user)} and submission_key=${sqlLiteral(run.id)};`);
          }
          if (account.role === 'operator') deleteOperatorEvents(database, user, run.id);
          if (workerRoles.includes(account.role)) database.query(`delete from nestscout_private.worker_dispatch_eligibility where user_id=${sqlLiteral(user)};`);
          await call(runtime, identity, 'DELETE', `/${user}`);
          requireLocal(!findUser(database, run, account), 'Account remains after cleanup.');
        }
        accounts.push({ role: account.role, userId: user ?? null, present: ['cleanup', 'expire'].includes(action) ? false : Boolean(user) });
        await onProgress({ action, run: id, environment, ...accounts.at(-1), phase: 'completed', timestamp: new Date().toISOString() });
      }
      if (['cleanup', 'expire'].includes(action)) {
        if (run.reusedTag === true) writeFileSync(`${runPath(id, directory)}.closed`, new Date().toISOString(), { mode: 0o600 });
        unlinkSync(runPath(id, directory));
      }
      return { run: id, environment, accounts, expires: run.expires };
    }
    async function sweepExpired() {
      const runs = readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json'))
        .map(file => readRun(file.slice(0, -5), identity, true, directory));
      const expired = expiredRuns(runs, identity);
      const results = [];
      for (const runId of expired) results.push(await runAction('expire', runId));
      return { environment, expired: results };
    }
    if (action === 'sweep') return sweepExpired();
    return runAction(action, id);
  }, environment === 'hosted-canary' ? path.join(root, '.cache', 'canary-operations') : root);
}

export const localTestAccounts = (action, id) => testAccounts(action, id);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const hosted = process.argv[2] === 'hosted-canary';
    const [action, id, ...plan] = process.argv.slice(hosted ? 3 : 2);
    if (plan.length > 4 || (plan.length > 0 && !String(action).includes('preflight') && action !== 'adopt-acceptance')) throw new Error('Unexpected test-account arguments.');
    console.log(JSON.stringify(await testAccounts(action, id, hosted ? 'hosted-canary' : 'local', event => console.log(JSON.stringify(event)), plan)));
  }
  catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
