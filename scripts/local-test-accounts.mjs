import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localRuntime, requireLocal, safeDiagnostic, withLocalLock } from './supabase-local.mjs';
import { localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import { root } from './tool-path.mjs';

const directory = path.join(root, '.cache', 'local-test-runs');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const roles = ['customer', 'worker', 'operator'];

export function validateRun(value, identity, allowExpired = false, now = Date.now()) {
  const origin = new URL(identity?.endpoints?.['rest.http']?.url ?? 'invalid:');
  requireLocal(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Boolean(origin.port)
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

function prepareDirectory() {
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

function runPath(id) {
  requireLocal(uuid.test(id ?? ''), 'Run ID must be a UUID.');
  return path.join(directory, `${id}.json`);
}

function readRun(id, identity, expired = false) {
  const file = runPath(id);
  requireLocal(lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink(), 'Run record must be a regular file.');
  return validateRun(JSON.parse(readFileSync(file, 'utf8')), identity, expired);
}

export function findUser(database, run, account) {
  const rows = database.query(`select coalesce(json_agg(json_build_object('id',id,'owner',raw_app_meta_data->>'test_run','role',raw_app_meta_data->>'test_role')), '[]'::json) from auth.users where email=${sqlLiteral(account.email)};`).trim();
  const users = JSON.parse(rows);
  requireLocal(users.length <= 1 && users.every(user => uuid.test(user.id) && user.owner === run.id && user.role === account.role), 'Synthetic identity ownership mismatch.');
  return users[0]?.id;
}

export function deleteOperatorEvents(database, user, run) {
  requireLocal(uuid.test(user ?? '') && uuid.test(run ?? ''), 'Invalid owned audit identity.');
  database.query(`delete from nestscout_private.operator_grant_events where user_id=${sqlLiteral(user)} and reference=${sqlLiteral(`test-${run}`)};`);
}

async function api(runtime, identity, method, suffix, body) {
  requireLocal(runtime.verify().id === identity.id, 'Local stack changed before Auth operation.');
  const status = runtime.status();
  requireLocal(status.identity.id === identity.id && status.endpoints['rest.http'].url === identity.endpoints['rest.http'].url, 'Local Auth endpoint changed.');
  const key = status.env.SERVICE_ROLE_KEY;
  requireLocal(typeof key === 'string' && key.length > 20, 'Local Auth administration key unavailable.');
  const response = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/admin/users${suffix}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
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
  const headers = { apikey: status.env.PUBLISHABLE_KEY, 'content-type': 'application/json' };
  const login = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/token?grant_type=password`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers,
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  requireLocal(login.ok, `Local authentication failed (${login.status}).`);
  const session = await login.json();
  requireLocal(typeof session.access_token === 'string' && session.user?.id === user && runtime.verify().id === identity.id, 'Local session or stack identity invalid.');
  const logout = await fetch(`${identity.endpoints['rest.http'].url}/auth/v1/logout`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { ...headers, authorization: `Bearer ${session.access_token}` },
  });
  requireLocal(logout.ok, `Local logout failed (${logout.status}).`);
}

export function expiredRuns(runs, identity, now = Date.now()) {
  return runs.map(run => validateRun(run, identity, true, now)).filter(run => Date.parse(run.expires) <= now).map(run => run.id);
}

export async function localTestAccounts(action, id) {
  requireLocal(['create', 'runs', 'sweep', 'provision', 'authenticate', 'list', 'cleanup', 'expire'].includes(action), 'Use create, runs, sweep, provision RUN_ID, authenticate RUN_ID, list RUN_ID, cleanup RUN_ID or expire RUN_ID.');
  requireLocal(['create', 'runs', 'sweep'].includes(action) ? id === undefined : uuid.test(id ?? ''), 'Invalid run ID.');
  return withLocalLock(async () => {
    const runtime = localRuntime();
    const identity = runtime.verify();
    prepareDirectory();
    if (action === 'runs') {
      return readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json')).map(file => {
        const run = readRun(file.slice(0, -5), identity, true);
        return { run: run.id, expires: run.expires, expired: Date.parse(run.expires) <= Date.now() };
      });
    }
    if (action === 'create') {
      await sweepExpired();
      requireLocal(readdirSync(directory).filter(file => /^[0-9a-f-]{36}\.json$/u.test(file)).length < 10, 'Local run quota reached; clean up owned runs first.');
      const runId = randomUUID();
      const value = { id: runId, root, stack: identity.id, branch: identity.branch, origin: identity.endpoints['rest.http'].url,
        expires: new Date(Date.now() + 86400000).toISOString(), accounts: roles.map(role => ({ role, email: `test-${runId}-${role}@example.invalid`, password: randomUUID() })) };
      writeFileSync(runPath(runId), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      return { run: runId, expires: value.expires, credentials_file: runPath(runId), environment: 'local' };
    }
    async function runAction(action, id) {
      const run = readRun(id, identity, ['cleanup', 'list', 'expire'].includes(action));
      if (action === 'expire') requireLocal(Date.parse(run.expires) <= Date.now(), 'Run has not expired.');
      const database = localKnowledgeDatabase();
      requireLocal(database.identity === identity.id, 'Local database does not match Auth stack.');
      const accounts = [];
      for (const account of run.accounts) {
        let user = findUser(database, run, account);
        if (action === 'provision' && !user) {
          const created = await api(runtime, identity, 'POST', '', { email: account.email, password: account.password,
            email_confirm: true, app_metadata: { test_run: run.id, test_role: account.role } });
          user = findUser(database, run, account);
          requireLocal(user && user === created.id, 'Created user identity did not match the local database.');
        }
        if (action === 'provision' && user && account.role === 'worker') {
          const granted = database.query(`insert into public.worker_access_grants(user_id) values (${sqlLiteral(user)}) on conflict (user_id) do nothing; select user_id from public.worker_access_grants where user_id=${sqlLiteral(user)} and status='active';`).trim();
          requireLocal(granted === user, 'Worker grant is not active.');
        }
        if (action === 'provision' && user && account.role === 'operator') {
          database.query(`select case when exists (select 1 from nestscout_private.operator_grants where user_id=${sqlLiteral(user)} and reference=${sqlLiteral(`test-${run.id}`)} and revoked_at is null and expires_at > now()) then null else nestscout_private.grant_beta_operator(${sqlLiteral(user)}, ${sqlLiteral(`test-${run.id}`)}, 1) end;`);
        }
        if (action === 'authenticate') {
          requireLocal(user, 'Synthetic account is missing.');
          await authenticate(runtime, identity, account, user);
        }
        if (['cleanup', 'expire'].includes(action) && user) {
          database.query(`delete from auth.sessions where user_id=${sqlLiteral(user)};`);
          if (account.role === 'operator') deleteOperatorEvents(database, user, run.id);
          await api(runtime, identity, 'DELETE', `/${user}`);
          requireLocal(!findUser(database, run, account), 'Account remains after cleanup.');
        }
        accounts.push({ role: account.role, present: ['cleanup', 'expire'].includes(action) ? false : Boolean(user) });
      }
      if (['cleanup', 'expire'].includes(action)) {
        unlinkSync(runPath(id));
      }
      return { run: id, environment: 'local', accounts, expires: run.expires };
    }
    async function sweepExpired() {
      const runs = readdirSync(directory).filter(file => uuid.test(file.slice(0, -5)) && file.endsWith('.json'))
        .map(file => readRun(file.slice(0, -5), identity, true));
      const expired = expiredRuns(runs, identity);
      const results = [];
      for (const runId of expired) results.push(await runAction('expire', runId));
      return { environment: 'local', expired: results };
    }
    if (action === 'sweep') return sweepExpired();
    return runAction(action, id);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await localTestAccounts(process.argv[2], process.argv[3]))); }
  catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
