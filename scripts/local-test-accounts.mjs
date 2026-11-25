import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localRuntime, requireLocal, safeDiagnostic, withLocalLock, localLockStatus } from './supabase-local.mjs';
import { localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import { root } from './tool-path.mjs';
import { canary, canaryAccountRuntime, assertCanaryUrl } from './canary-environment.mjs';
import { scheduleTestExpiry } from './test-account-expiry.mjs';
import { gitEnvironment } from './git-environment.mjs';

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
    headers: { connection: 'close', apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  requireLocal(response.ok, `Local Auth operation failed (${response.status}).`);
  return method === 'DELETE' ? null : response.json();
}

async function authenticate(runtime, identity, account, user, operation = async () => {}) {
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
  try { await operation(session); } finally {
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

async function testRpc(runtime, identity, session, name, body) {
  const key = runtime.status().env.PUBLISHABLE_KEY;
  const response = await fetch(`${identity.endpoints['rest.http'].url}/rest/v1/rpc/${name}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { connection: 'close', apikey: key, authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  requireLocal(response.ok, `Synthetic fixture RPC failed (${response.status}).`);
  return response.json();
}

export function expiredRuns(runs, identity, now = Date.now()) {
  return runs.map(run => validateRun(run, identity, true, now)).filter(run => Date.parse(run.expires) <= now).map(run => run.id);
}

export async function testAccounts(action, id, environment = 'local', onProgress = async () => {}) {
  requireLocal(['local', 'hosted-canary'].includes(environment), 'Production testing is forbidden.');
  if (action === 'acceptance') {
    requireLocal(id === undefined, 'Acceptance does not take a run ID.');
    return accountAcceptance(environment, onProgress);
  }
  const directory = path.join(root, '.cache', environment === 'local' ? 'local-test-runs' : 'canary-test-runs');
  requireLocal(['create', 'runs', 'sweep', 'schedule', 'provision', 'fixtures', 'authenticate', 'list', 'cleanup', 'expire'].includes(action), 'Use create, runs, sweep, schedule, provision RUN_ID, fixtures RUN_ID, authenticate RUN_ID, list RUN_ID, cleanup RUN_ID or expire RUN_ID.');
  requireLocal(['create', 'runs', 'sweep', 'schedule'].includes(action) ? id === undefined : uuid.test(id ?? ''), 'Invalid run ID.');
  if (action === 'schedule') {
    const runtime = environment === 'hosted-canary' ? canaryAccountRuntime().runtime : localRuntime();
    return scheduleTestExpiry(environment, runtime.verify().branch);
  }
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
        if (action === 'fixtures') {
          requireLocal(user, 'Provision accounts before fixtures.');
          await authenticate(runtime, identity, account, user, async session => {
            let resource;
            if (account.role === 'customer') resource = await testRpc(runtime, identity, session, 'submit_service_request', {
              p_submission_key: run.id, p_description: `Synthetic acceptance ${run.id}`, p_location: 'Khu vực kiểm thử', p_service_id: 'electric',
            });
            if (account.role === 'customer') {
              const upload = await fetch(`${identity.endpoints['rest.http'].url}/storage/v1/object/avatars/${user}/avatar`, {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
                headers: { connection: 'close', apikey: runtime.status().env.PUBLISHABLE_KEY, authorization: `Bearer ${session.access_token}`, 'content-type': 'image/png', 'x-upsert': 'true' },
                body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'),
              });
              requireLocal(upload.ok, `Synthetic avatar upload failed (${upload.status}).`);
              requireLocal(await testRpc(runtime, identity, session, 'set_customer_avatar', { p_has_avatar: true }) === user, 'Synthetic avatar owner mismatch.');
            }
            if (account.role === 'worker') resource = await testRpc(runtime, identity, session, 'save_worker_profile', {
              p_display_name: `Canary Worker ${run.id.slice(0, 8)}`, p_trade: 'Điện', p_area: 'Khu vực kiểm thử', p_experience_years: 1, p_about: 'Synthetic acceptance fixture', p_skills: ['Điện'],
            });
            if (account.role === 'operator') {
              const cases = await testRpc(runtime, identity, session, 'operator_open_service_cases', {});
              requireLocal(Array.isArray(cases), 'Operator response is invalid.');
            } else {
              requireLocal(uuid.test(resource ?? ''), 'Fixture returned an invalid resource identity.');
              run.fixtures = { ...run.fixtures, [account.role]: resource };
              const temporary = `${runPath(id, directory)}.${randomUUID()}.tmp`;
              writeFileSync(temporary, JSON.stringify(run), { flag: 'wx', mode: 0o600 });
              renameSync(temporary, runPath(id, directory));
            }
          });
        }
        if (['cleanup', 'expire'].includes(action) && user) {
          database.query(`delete from auth.sessions where user_id=${sqlLiteral(user)};`);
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
      return { run: id, environment, accounts, fixtures: run.fixtures ?? {}, expires: run.expires };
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

export async function accountAcceptance(environment, onProgress = async () => {}) {
  requireLocal(['local', 'hosted-canary'].includes(environment), 'Production testing is forbidden.');
  const git = args => execFileSync('git', args, { cwd: root, env: gitEnvironment(), encoding: 'utf8' }).trim();
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  requireLocal(!git(['status', '--porcelain']), 'Acceptance requires a clean candidate.');
  const started = new Date().toISOString();
  const runs = [];
  const events = [];
  const capture = async event => { events.push(event); await onProgress(event); };
  const perform = (action, run) => testAccounts(action, run, environment, capture);
  try {
    const created = await Promise.allSettled([perform('create'), perform('create')]);
    runs.push(...created.filter(result => result.status === 'fulfilled').map(result => result.value.run));
    const failed = created.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    requireLocal(runs[0] !== runs[1], 'Concurrent run identities collided.');
    let interrupted = false;
    try {
      await testAccounts('provision', runs[0], environment, async event => {
        await capture(event);
        if (event.phase === 'completed' && event.role === 'customer') { interrupted = true; throw new Error('Controlled provisioning interruption.'); }
      });
    } catch (error) { if (!interrupted || error.message !== 'Controlled provisioning interruption.') throw error; }
    requireLocal(interrupted && (await perform('list', runs[0])).accounts.filter(account => account.present).length === 1, 'Partial-run recovery precondition failed.');
    const provisioned = await perform('provision', runs[0]);
    const repeated = await perform('provision', runs[0]);
    requireLocal(JSON.stringify(provisioned.accounts) === JSON.stringify(repeated.accounts), 'Provisioning is not idempotent.');
    await perform('provision', runs[1]);
    const fixture = await perform('fixtures', runs[0]);
    const duplicate = await perform('fixtures', runs[0]);
    requireLocal(JSON.stringify(fixture.fixtures) === JSON.stringify(duplicate.fixtures), 'Fixture retry changed durable identities.');
    await perform('fixtures', runs[1]);
    await perform('authenticate', runs[0]);
    interrupted = false;
    try {
      await testAccounts('cleanup', runs[0], environment, async event => {
        await capture(event);
        if (event.phase === 'completed' && event.role === 'customer') { interrupted = true; throw new Error('Controlled cleanup interruption.'); }
      });
    } catch (error) { if (!interrupted || error.message !== 'Controlled cleanup interruption.') throw error; }
    requireLocal(interrupted && (await perform('list', runs[0])).accounts.filter(account => account.present).length === 2, 'Partial cleanup recovery precondition failed.');
    await perform('cleanup', runs[0]);
    requireLocal((await perform('cleanup', runs[0])).alreadyAbsent === true, 'Cleanup is not idempotent.');
    requireLocal((await perform('list', runs[1])).accounts.every(account => account.present), 'Cleanup affected another run.');
    await perform('authenticate', runs[1]);
    await perform('cleanup', runs[1]);
    requireLocal(!git(['status', '--porcelain']) && git(['rev-parse', 'HEAD']) === commit && git(['rev-parse', 'HEAD^{tree}']) === tree, 'Candidate changed during acceptance.');
    return { kind: 'account-lifecycle', commit, tree, environment, started, finished: new Date().toISOString(), status: 'PASS',
      runs, events, cleanup: 'Both owned runs removed; other-run presence and authentication verified before removal.',
      provenance: 'Executed shared account lifecycle with live Auth, RPC, SQL and Storage; controlled interruption is deliberate; no browser or automatic-expiry claim.' };
  } finally {
    for (const run of runs) await perform('cleanup', run);
  }
}

export const localTestAccounts = (action, id) => testAccounts(action, id);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > (process.argv[2] === 'hosted-canary' ? 5 : 4)) throw new Error('Unexpected test-account arguments.');
    console.log(JSON.stringify(await testAccounts(process.argv[2] === 'hosted-canary' ? process.argv[3] : process.argv[2], process.argv[2] === 'hosted-canary' ? process.argv[4] : process.argv[3], process.argv[2] === 'hosted-canary' ? 'hosted-canary' : 'local', event => console.log(JSON.stringify(event)))));
  }
  catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
