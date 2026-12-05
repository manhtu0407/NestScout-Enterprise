import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localRuntime, requireLocal, safeDiagnostic, withLocalLock, localLockStatus } from './supabase-local.mjs';
import { localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import { root } from './tool-path.mjs';
import { canary, canaryAccountRuntime, assertCanaryUrl } from './canary-environment.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const roles = ['customer', 'worker', 'operator'];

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
  requireLocal(Array.isArray(value.accounts) && value.accounts.length === roles.length
    && roles.every(role => value.accounts.filter(account => account.role === role).length === 1), 'Invalid run accounts.');
  for (const account of value.accounts) {
    requireLocal(account.email === `test-${value.id}-${account.role}@example.invalid`
      && uuid.test(account.password ?? ''), 'Invalid synthetic identity.');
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
  const rows = database.query(`select coalesce(json_agg(json_build_object('id',id,'owner',raw_app_meta_data->>'test_run','role',raw_app_meta_data->>'test_role')), '[]'::json) from auth.users where email=${sqlLiteral(account.email)};`).trim();
  const users = JSON.parse(rows);
  requireLocal(users.length <= 1 && users.every(user => uuid.test(user.id) && user.owner === run.id && user.role === account.role), 'Synthetic identity ownership mismatch.');
  return users[0]?.id;
}

export function deactivateRunAccounts(database, run) {
  const owned = run.accounts.flatMap(account => {
    const id = findUser(database, run, account);
    return id ? [{ id, role: account.role }] : [];
  });
  if (!owned.length) return { sessions_revoked: 0, workers_paused: 0 };
  const targets = owned.map(({ id, role }) => `(${sqlLiteral(id)}::uuid,${sqlLiteral(role)})`).join(',');
  const result = database.query(`with targets(id, role) as (values ${targets}), matching as (
    select t.id, t.role from targets t join auth.users u on u.id=t.id
    where u.raw_app_meta_data->>'test_run'=${sqlLiteral(run.id)} and u.raw_app_meta_data->>'test_role'=t.role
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

export async function testAccounts(action, id, environment = 'local', onProgress = async () => {}) {
  requireLocal(['local', 'hosted-canary'].includes(environment), 'Production testing is forbidden.');
  const directory = path.join(root, '.cache', environment === 'local' ? 'local-test-runs' : 'canary-test-runs');
  requireLocal(['create', 'runs', 'sweep', 'provision', 'authenticate', 'list', 'cleanup', 'expire'].includes(action), 'Use create, runs, sweep, provision RUN_ID, authenticate RUN_ID, list RUN_ID, cleanup RUN_ID or expire RUN_ID.');
  requireLocal(['create', 'runs', 'sweep'].includes(action) ? id === undefined : uuid.test(id ?? ''), 'Invalid run ID.');
  return withAccountLock(async () => {
    const hosted = environment === 'hosted-canary' ? canaryAccountRuntime() : null;
    const runtime = hosted?.runtime ?? localRuntime();
    const identity = runtime.verify();
    prepareDirectory(directory);
    if (action === 'runs') {
      return readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json')).map(file => {
        const run = readRun(file.slice(0, -5), identity, true, directory);
        return { run: run.id, expires: run.expires, expired: Date.parse(run.expires) <= Date.now() };
      });
    }
    if (action === 'create') {
      await sweepExpired();
      requireLocal(readdirSync(directory).filter(file => /^[0-9a-f-]{36}\.json$/u.test(file)).length < 10, 'Local run quota reached; clean up owned runs first.');
      const runId = randomUUID();
      const value = { id: runId, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url,
        expires: new Date(Date.now() + 86400000).toISOString(), accounts: roles.map(role => ({ role, email: `test-${runId}-${role}@example.invalid`, password: randomUUID() })) };
      writeFileSync(runPath(runId, directory), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      return { run: runId, expires: value.expires, credentials_file: runPath(runId, directory), environment };
    }
    async function runAction(action, id) {
      const database = hosted?.database ?? localKnowledgeDatabase();
      requireLocal(database.identity === identity.id, 'Database does not match the verified Auth environment.');
      if (action === 'cleanup' && !existsSync(runPath(id, directory))) {
        const remaining = database.query(`select count(*) from auth.users where raw_app_meta_data->>'test_run'=${sqlLiteral(id)};`).trim();
        requireLocal(remaining === '0', 'Run record is missing while test accounts remain; recover the owned run before cleanup.');
        return { run: id, environment, alreadyAbsent: true, accounts: [] };
      }
      const run = readRun(id, identity, ['cleanup', 'list', 'expire'].includes(action), directory);
      if (action === 'expire') requireLocal(Date.parse(run.expires) <= Date.now(), 'Run has not expired.');
      if (['cleanup', 'expire'].includes(action)) {
        const deactivation = deactivateRunAccounts(database, run);
        await onProgress({ action, run: id, environment, phase: 'deactivated', ...deactivation, timestamp: new Date().toISOString() });
        const customer = findUser(database, run, run.accounts.find(account => account.role === 'customer'));
        const retained = customer ? retainedRequestAudit(database, customer, run) : 0;
        if (retained > 0) return { run: id, environment, disposition: 'retained_audit', retained_requests: retained, ...deactivation };
      }
      const accounts = [];
      for (const account of run.accounts) {
        await onProgress({ action, run: id, environment, role: account.role, phase: 'starting', timestamp: new Date().toISOString() });
        let user = findUser(database, run, account);
        if (action === 'provision' && !user) {
          const created = await api(runtime, identity, 'POST', '', { email: account.email, password: account.password,
            email_confirm: true, app_metadata: { test_run: run.id, test_role: account.role } });
          user = findUser(database, run, account);
          requireLocal(user && user === created.id, 'Created user identity did not match the local database.');
        }
        if (action === 'provision' && user && account.role === 'worker') {
          const granted = database.query(`with inserted as (insert into public.worker_access_grants(user_id) values (${sqlLiteral(user)}) on conflict (user_id) do nothing returning user_id) select user_id from inserted union select user_id from public.worker_access_grants where user_id=${sqlLiteral(user)} and status='active';`).trim();
          requireLocal(granted === user, 'Worker grant is not active.');
          const eligible = database.query(`with inserted as (insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values (${sqlLiteral(user)},'local_fixture',true) on conflict (user_id) do nothing returning user_id) select user_id from inserted union select user_id from nestscout_private.worker_dispatch_eligibility where user_id=${sqlLiteral(user)} and active and basis='local_fixture';`).trim();
          requireLocal(eligible === user, 'Worker fixture eligibility is not active.');
        }
        if (action === 'provision' && user && account.role === 'operator') {
          database.query(`select case when exists (select 1 from nestscout_private.operator_grants where user_id=${sqlLiteral(user)} and reference=${sqlLiteral(`test-${run.id}`)} and revoked_at is null and expires_at > now()) then null else nestscout_private.grant_beta_operator(${sqlLiteral(user)}, ${sqlLiteral(`test-${run.id}`)}, 1) end;`);
        }
        if (action === 'authenticate') {
          requireLocal(user, 'Synthetic account is missing.');
          await authenticate(runtime, identity, account, user);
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
          if (account.role === 'worker') database.query(`delete from nestscout_private.worker_dispatch_eligibility where user_id=${sqlLiteral(user)};`);
          await api(runtime, identity, 'DELETE', `/${user}`);
          requireLocal(!findUser(database, run, account), 'Account remains after cleanup.');
        }
        accounts.push({ role: account.role, userId: user ?? null, present: ['cleanup', 'expire'].includes(action) ? false : Boolean(user) });
        await onProgress({ action, run: id, environment, ...accounts.at(-1), phase: 'completed', timestamp: new Date().toISOString() });
      }
      if (['cleanup', 'expire'].includes(action)) {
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
    if (process.argv.length > (process.argv[2] === 'hosted-canary' ? 5 : 4)) throw new Error('Unexpected test-account arguments.');
    console.log(JSON.stringify(await testAccounts(process.argv[2] === 'hosted-canary' ? process.argv[3] : process.argv[2], process.argv[2] === 'hosted-canary' ? process.argv[4] : process.argv[3], process.argv[2] === 'hosted-canary' ? 'hosted-canary' : 'local', event => console.log(JSON.stringify(event)))));
  }
  catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
