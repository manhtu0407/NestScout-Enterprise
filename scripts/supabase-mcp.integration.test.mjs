import { mkdirSync, readFileSync, rmSync, rmdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createKaelSequence, parseKaelConversationSnapshot, parseKaelEvent } from '../apps/mobile/src/features/shared/kael-events.ts';
import { call, createKaelHandler as createUnboundedKaelHandler, lastToolResults, modelEnv, modelServer, scriptedProvider } from './kael-test-harness.mjs';
import { applyPilotApproval } from './kael-developer-pilot.mjs';
import { kael, knowledgeSeedSnapshot, knowledgeSources, knowledgeSnapshot } from '../services/kael-core/src/local.ts';
import { knowledgeSeedSql, localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import assert from 'node:assert/strict';
import { execFileSync as execFileSyncUnbounded, spawn, fork } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { localRuntime, withLocalLock } from './supabase-local.mjs';
import { ensureKaelEdge } from './kael-edge.mjs';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { root } from './tool-path.mjs';
import { localTools } from './supabase-mcp.mjs';

const databaseCallLimitMs = 120000;
const kaelTurnLimitMs = 150000;
const diagnosticLimitMs = 20000;

function databaseStallReport() {
  try {
    const containers = execFileSyncUnbounded('docker', ['ps', '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8', timeout: diagnosticLimitMs, killSignal: 'SIGKILL' }).trim().split(/\s+/).filter(Boolean);
    const sql = "select coalesce(state, 'none') || '/' || coalesce(wait_event_type, '-') || '/' || coalesce(wait_event, '-') || ' x' || count(*) from pg_stat_activity where datname = 'postgres' group by state, wait_event_type, wait_event order by count(*) desc;"
      + " select 'ungranted locks ' || count(*) from pg_locks where not granted;"
      + " select 'oldest transaction seconds ' || coalesce(max(extract(epoch from clock_timestamp() - xact_start))::int, 0) from pg_stat_activity where datname = 'postgres' and state <> 'idle';";
    return containers.map(id => execFileSyncUnbounded('docker', ['exec', '-i', id, 'psql', '-U', 'postgres', '-d', 'postgres', '-At'], { input: sql, encoding: 'utf8', timeout: diagnosticLimitMs, killSignal: 'SIGKILL' }).trim().replace(/\n+/g, '; ')).join(' | ');
  } catch (error) {
    return `diagnostics unavailable (${error?.code ?? 'error'})`;
  }
}

function execFileSync(command, args, options = {}) {
  const database = command === 'docker' && Array.isArray(args) && args[0] === 'exec' && args.includes('psql');
  if (!database) return execFileSyncUnbounded(command, args, options);
  try {
    const bounded = ['exec', '-e', `PGOPTIONS=-c statement_timeout=${databaseCallLimitMs - 5000} -c lock_timeout=${databaseCallLimitMs - 10000}`, ...args.slice(1)];
    return execFileSyncUnbounded(command, bounded, { timeout: databaseCallLimitMs, killSignal: 'SIGKILL', ...options });
  } catch (error) {
    if (error?.code === 'ETIMEDOUT') {
      throw new Error(`A database statement exceeded ${databaseCallLimitMs} ms. Database activity: ${databaseStallReport()}`, { cause: error });
    }
    throw error;
  }
}

function createKaelHandler({ env, providers, fetcher = fetch, ...options }) {
  const models = providers?.() ?? [];
  const handle = createUnboundedKaelHandler({ ...options, env: { ...modelEnv(models), ...env }, fetcher: modelServer(models, fetcher) });
  return request => {
    const limit = AbortSignal.timeout(kaelTurnLimitMs);
    return handle(new Request(request, { signal: AbortSignal.any([request.signal, limit]) }));
  };
}

let kaelEdge;

before(async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    kaelEdge = await ensureKaelEdge({
      runtime, origin: stack.endpoints['rest.http'].url, publicKey: runtime.status().env.PUBLISHABLE_KEY,
      log: line => console.log(line),
    });
    console.log(kaelEdge.adopted ? 'Kael Edge worker adopted.' : 'Kael Edge worker started by the test run.');
  });
});

const barrierKey = () => Number.parseInt(randomUUID().slice(0, 7), 16);
const holdBarrier = key => `select pg_advisory_xact_lock(1638597420, ${key}); select pg_sleep(8);`;

test('Kael cleanup verifies real Storage deletion before completing account erasure', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const { id: stackId, endpoints } = runtime.verify();
    const origin = endpoints['rest.http'].url;
    const { SERVICE_ROLE_KEY: serviceKey, PUBLISHABLE_KEY: publicKey } = runtime.status().env;
    const db = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stackId}`,
      '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim();
    assert.match(db, /^[0-9a-f]{12}$/);
    const sql = input => execFileSync('docker', ['exec', '-i', db, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'],
      { input, encoding: 'utf8' }).trim();
    const liveFetch = globalThis.fetch;
    const serviceHeaders = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' };
    const request = (route, body, method = 'POST', headers = serviceHeaders) => liveFetch(origin + route, {
      method, headers, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const rpc = async (name, body, headers) => {
      const response = await request('/rest/v1/rpc/' + name, body, 'POST', headers);
      assert.equal(response.ok, true, name + ' HTTP ' + response.status);
      return response.json();
    };
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOTsAAAAASUVORK5CYII=', 'base64');
    const accounts = [];
    const media = [];
    const createAccount = async () => {
      const email = `kael-erasure-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString('hex');
      const response = await request('/auth/v1/admin/users', { email, password, email_confirm: true });
      assert.equal(response.ok, true, 'create synthetic account');
      const { id } = await response.json();
      assert.match(id, /^[0-9a-f-]{36}$/);
      accounts.push(id);
      const login = await request('/auth/v1/token?grant_type=password', { email, password }, 'POST',
        { apikey: publicKey, 'content-type': 'application/json' });
      assert.equal(login.ok, true, 'authenticate synthetic account');
      const { access_token: token } = await login.json();
      const headers = { apikey: publicKey, authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await rpc('set_consent', { p_purpose: 'ai_sharing', p_granted: true, p_version: '2026-11-09' }, headers);
      return { id, headers };
    };
    const createMedia = async account => {
      const requestId = randomUUID();
      const item = await rpc('kael_media_reserve', { p_actor: account.id, p_request_id: requestId,
        p_conversation_id: null, p_mode: 'client', p_content_hash: 'a'.repeat(64), p_byte_size: png.length });
      assert.equal(item.status, 'reserved');
      assert.match(item.id, /^[0-9a-f-]{36}$/);
      assert.equal(item.path, `${account.id}/${item.id}.png`);
      media.push(item);
      const uploaded = await request('/storage/v1/object/kael-media/' + item.path, png, 'POST',
        { ...serviceHeaders, 'content-type': 'image/png', 'cache-control': 'max-age=0' });
      assert.equal(uploaded.ok, true, 'upload genuine PNG bytes: ' + uploaded.status);
      assert.equal(await rpc('kael_media_uploaded', { p_actor: account.id, p_id: item.id }), true);
      return { ...item, requestId };
    };
    const signingKey = randomBytes(32);
    let handle;
    let failPath;
    try {
      globalThis.Deno = {
        serve: handler => { handle = handler; },
        readFile: async file => new Uint8Array(readFileSync(file)),
        env: { get: name => ({ SUPABASE_URL: origin, SUPABASE_ANON_KEY: publicKey,
          SUPABASE_SERVICE_ROLE_KEY: serviceKey, KAEL_MEDIA_CLEANUP_SIGNING_KEY: signingKey.toString('hex') })[name] },
      };
      await import('../supabase/functions/kael/index.ts');
      const tick = async (signed = true, mode = '', signedMode = mode) => {
        const now = String(Math.floor(Date.now() / 1000));
        return handle(new Request(origin + '/functions/v1/kael-media-cleanup', { method: 'POST',
          headers: signed ? { 'x-kael-cleanup-time': now, 'x-kael-cleanup-mode': mode,
            'x-kael-cleanup-signature': createHmac('sha256', signingKey)
              .update('kael-media-cleanup:' + (signedMode ? signedMode + ':' : '') + now).digest('hex') } : {} }));
      };
      assert.equal((await tick(false)).status, 403);
      assert.equal((await tick(true, 'background', '')).status, 403);
      assert.equal((await tick(true, 'background')).status, 503);
      const owner = await createAccount();
      const other = await createAccount();
      const erased = await createMedia(owner);
      const preserved = await createMedia(other);
      const conversation = await rpc('kael_edge_start_media_run', { p_actor: owner.id, p_request_id: erased.requestId,
        p_conversation_id: null, p_mode: 'client', p_user_text: '', p_media_id: erased.id });
      assert.equal(conversation.status, 'started');
      const download = (item, headers) => request('/storage/v1/object/authenticated/kael-media/' + item.path, undefined, 'GET', headers);
      const original = await download(erased, owner.headers);
      assert.equal(original.status, 200);
      assert.deepEqual(Buffer.from(await original.arrayBuffer()), png);
      assert.equal(await rpc('kael_media_discard', { p_id: erased.id }, other.headers), false);
      await rpc('request_account_deletion', {}, owner.headers);
      const process = () => rpc('process_account_deletions', { p_grace: '0 seconds' });
      assert.equal(await process(), 0);
      const completed = () => sql(`select processed_at is not null from public.account_deletion_requests where user_id = '${owner.id}';`);
      const eligible = item => sql(`update public.kael_media set deleting_at = clock_timestamp() - interval '3 minutes',
        cleanup_retry_at = null where id = '${item.id}';`);
      assert.equal(completed(), 'f');
      assert.equal((await download(erased, owner.headers)).ok, false);
      assert.equal((await request('/rest/v1/rpc/cancel_account_deletion', {}, 'POST', owner.headers)).status, 401);
      eligible(erased);
      globalThis.fetch = (url, options) => String(url).endsWith('/storage/v1/object/kael-media') && options?.method === 'DELETE'
        && JSON.parse(options.body).prefixes.includes(failPath) ? Promise.resolve(new Response(null, { status: 503 })) : liveFetch(url, options);
      failPath = erased.path;
      const failed = await tick();
      assert.equal(failed.status, 503);
      assert.equal((await failed.json()).retry, 1);
      assert.equal((await download(erased)).status, 200);
      assert.equal(completed(), 'f');
      assert.equal((await (await tick()).json()).completed, 0);
      failPath = undefined;
      eligible(erased);
      const claimed = await rpc('kael_media_cleanup_queue', { p_limit: 1 });
      assert.deepEqual(claimed, [{ id: erased.id, path: erased.path }]);
      assert.equal((await request('/storage/v1/object/kael-media', { prefixes: [erased.path] }, 'DELETE')).ok, true);
      assert.equal((await download(erased)).ok, false);
      assert.equal(completed(), 'f');
      eligible(erased);
      const recovered = await Promise.all([tick(), tick()]);
      assert.deepEqual(recovered.map(result => result.status), [200, 200]);
      const summaries = await Promise.all(recovered.map(result => result.json()));
      assert.equal(summaries.reduce((total, result) => total + result.completed, 0), 1);
      assert.equal(completed(), 't');
      assert.equal(sql(`select count(*) from public.kael_media where id = '${erased.id}';`), '0');
      assert.equal((await download(preserved)).status, 200);
      assert.equal(await process(), 0);

      const conversationMedia = await createMedia(other);
      const second = await rpc('kael_edge_start_media_run', { p_actor: other.id, p_request_id: conversationMedia.requestId,
        p_conversation_id: null, p_mode: 'client', p_user_text: '', p_media_id: conversationMedia.id });
      assert.equal(second.status, 'started');
      assert.match(second.run_id, /^[0-9a-f-]{36}$/);
      sql(`update public.kael_runs set started_at = clock_timestamp() - interval '4 minutes' where id = '${second.run_id}';`);
      const deleted = await rpc('kael_delete_conversation', { p_conversation_id: second.conversation_id }, other.headers);
      assert.equal(deleted.deleted, true);
      assert.equal((await download(conversationMedia, other.headers)).ok, false);
      assert.equal((await tick()).status, 200);
      eligible(conversationMedia);
      assert.equal((await (await tick()).json()).completed, 1);
      assert.equal((await download(conversationMedia)).ok, false);
      assert.equal((await download(preserved)).status, 200);
      const textOnly = await createAccount();
      await rpc('request_account_deletion', {}, textOnly.headers);
      assert.equal(await process(), 1);
      assert.equal(sql(`select processed_at is not null from public.account_deletion_requests where user_id = '${textOnly.id}';`), 't');
    } finally {
      globalThis.fetch = liveFetch;
      delete globalThis.Deno;
      for (const item of media) await request('/storage/v1/object/kael-media', { prefixes: [item.path] }, 'DELETE');
      for (const id of accounts) {
        sql(`delete from public.kael_messages where owner_id = '${id}'; delete from public.kael_media where owner_id = '${id}';
          delete from public.kael_runs where owner_id = '${id}'; delete from public.kael_conversations where owner_id = '${id}';
          delete from auth.users where id = '${id}' and email like 'kael-erasure-%@example.invalid';`);
        assert.equal(sql(`select count(*) from auth.users where id = '${id}';`), '0');
      }
    }
  });
});

test('pilot budget serializes concurrent workers and retains held spend across worker restart', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const database = localKnowledgeDatabase();
    const actor = randomUUID();
    const conversation = randomUUID();
    const run = randomUUID();
    const pilot = randomUUID();
    const callA = randomUUID();
    const callB = randomUUID();
    const key = barrierKey();
    const session = { id: pilot, stack_id: 'integration-local', accounts: [{ id: actor }] };
    const now = Date.now();
    const approval = { approval_id: randomUUID(), pilot_id: pilot, approved_at: new Date(now).toISOString(),
      purpose: 'kael_developer_8085', provider: 'deepseek', model: 'deepseek-flash', owner_approved: true,
      cap_micro_usd: 1000000, max_calls: 3, expires_at: new Date(now + 1800000).toISOString(), rates_checked_at: new Date(now).toISOString(),
      rate_source: 'https://api-docs.deepseek.com/quick_start/pricing/', input_rate: 0.3, cached_rate: 0.006, output_rate: 1.2 };
    let generation;
    const charge = callId => `set local request.jwt.claims='{"role":"service_role"}';
      set local request.headers=${sqlLiteral(JSON.stringify(generation ? { 'x-kael-pilot-generation': generation } : {}))};
      select public.kael_pilot_charge('${pilot}','${actor}','${run}','${callId}','reserve',false,'deepseek-flash',0,0,0);`;
    let first;
    let second;
    try {
      database.query(`insert into auth.users (id,aud,role) values ('${actor}','authenticated','authenticated');
        insert into public.kael_conversations (id,owner_id,mode) values ('${conversation}','${actor}','client');
        insert into public.kael_runs (id,conversation_id,owner_id,request_id) values ('${run}','${conversation}','${actor}',gen_random_uuid());`);
      assert.throws(() => applyPilotApproval(database, session, { ...approval, owner_approved: false }), /owner authorization/);
      assert.equal(applyPilotApproval(database, session, approval), 'AUTHORIZED_DISABLED');
      assert.match(database.query(`begin; ${charge(callA)} rollback;`), /disabled_expired_or_halted/);
      assert.equal(database.query(`select nestscout_private.kael_pilot_arm('${pilot}','integration-local',${sqlLiteral(approval.approved_at)});`).trim(), 'BUDGET_ENABLED');
      assert.match(database.query(`begin; ${charge(callA)} rollback;`), /edge_authorization_mismatch/);
      generation = database.query(`select to_json(authorized_at)#>>'{}' from nestscout_private.kael_pilot_effective_budget where id='${pilot}';`).trim();
      first = database.concurrentTransaction(`${charge(callA)} ${holdBarrier(key)}`);
      await waitForBarrier(database.query, key);
      second = database.concurrentTransaction(charge(callB));
      first.commit();
      second.commit();
      assert.match(await first.done, /"ok": true/);
      assert.match(await second.done, /unreconciled_call/);
      assert.equal(database.query(`select count(*) from nestscout_private.kael_pilot_calls where pilot_id='${pilot}';`).trim(), '1');
      const restarted = localKnowledgeDatabase();
      assert.match(restarted.query(`begin; ${charge(randomUUID())} rollback;`), /unreconciled_call/);
      assert.throws(() => applyPilotApproval(restarted, session, approval), /APPROVAL_ALREADY_USED/);
      assert.equal(restarted.query(`select sum(reserved_micro_usd) from nestscout_private.kael_pilot_calls where pilot_id='${pilot}';`).trim(), '319488');
    } finally {
      first?.rollback();
      second?.rollback();
      await Promise.allSettled([first?.done, second?.done]);
      database.query(`delete from nestscout_private.kael_pilot_calls where pilot_id='${pilot}';
        delete from nestscout_private.kael_pilot_renewals where pilot_id='${pilot}';
        delete from nestscout_private.kael_pilot_budgets where id='${pilot}';
        delete from public.kael_runs where id='${run}'; delete from public.kael_conversations where id='${conversation}';
        delete from auth.users where id='${actor}';`);
    }
  });
});

async function waitForBarrier(query, key) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (query(`select pg_try_advisory_lock(1638597420, ${key});`).trim() === 'f') return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('The first transaction did not acquire its barrier');
}

test('real local MCP exposes diagnostics, queries catalogs and rejects migration tools', { timeout: 240000 }, async () => {
  const client = new Client({ name: 'nestscout-local-verification', version: '1.0.0' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ['scripts/supabase-mcp.mjs'], cwd: root, stderr: 'inherit',
    }), { timeout: 180000 });
    const inventory = await client.listTools();
    assert.deepEqual(inventory.tools.map(tool => tool.name).sort(), [...localTools].sort());
    const result = await client.callTool({ name: 'execute_sql', arguments: {
      query: "select count(*)::int as public_table_count from pg_catalog.pg_tables where schemaname = 'public'",
    } });
    assert.ok(!result.isError, 'Local catalog query failed.');
    assert.ok(result.content.some(item => item.type === 'text' && item.text.includes('public_table_count')));
    await assert.rejects(client.callTool({ name: 'apply_migration', arguments: {
      name: 'denied_metadata_probe', query: 'select 1;',
    } }), /outside the local allowlist/);
    const synthetic = '__audit_' + 'sensitive_identifier';
    const failure = await client.callTool({ name: 'execute_sql', arguments: {
      query: `select * from public.${synthetic}`,
    } }).then(result => ({ result }), error => ({ error }));
    assert.ok(failure.error || failure.result?.isError, 'Invalid SQL must propagate failure.');
    assert.ok(!JSON.stringify(failure.error?.message ?? failure.result).includes(synthetic), 'Upstream SQL error detail must not leak through MCP.');
  } finally {
    await client.close();
  }
});

test('overlapping submissions by one customer produce one durable request', async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const container = ids[0];
    const user = randomUUID();
    const key = randomUUID();
    const args = ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = barrier => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let output = '';
      let errors = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { errors += chunk; });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(output) : reject(new Error(errors)));
      child.stdin.end(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true); select public.submit_service_request('${key}', 'Concurrent request'); ${barrier === null ? '' : holdBarrier(barrier)} commit;`);
    });
    let created = false;
    try {
      query(`insert into auth.users (id, aud, role) values ('${user}', 'authenticated', 'authenticated');`);
      created = true;
      const barrier = barrierKey();
      const first = run(barrier);
      await waitForBarrier(query, barrier);
      const secondStarted = Date.now();
      const second = run(null).then(output => ({ output, elapsed: Date.now() - secondStarted }));
      const [firstResult, secondResult] = await Promise.all([first, second]);
      assert.ok(secondResult.elapsed >= 1500, 'The competing call must wait for the first transaction');
      const requestId = firstResult.match(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi)?.at(-1);
      assert.ok(requestId);
      assert.ok(secondResult.output.includes(requestId));
      assert.equal(query(`select count(*) from public.service_requests where owner_id='${user}' and submission_key='${key}';`).trim(), '1');
    } finally {
      if (created) query(`delete from public.notifications where request_id in (select id from public.service_requests where owner_id='${user}' and submission_key='${key}'); delete from public.service_requests where owner_id='${user}' and submission_key='${key}'; delete from auth.users where id='${user}';`);
    }
  });
});

test('a quote expiring while acceptance waits for its request lock is rejected', async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = sql => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let output = '';
      let errors = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { errors += chunk; });
      child.on('error', reject);
      child.on('close', code => resolve({ code, output, errors }));
      child.stdin.end(sql);
    });
    const user = randomUUID();
    const request = randomUUID();
    const key = randomUUID();
    const quote = randomUUID();
    let created = false;
    try {
      query(`insert into auth.users (id, aud, role) values ('${user}', 'authenticated', 'authenticated');`);
      created = true;
      query(`insert into public.service_requests (id, owner_id, submission_key, description) values ('${request}', '${user}', '${key}', 'Quote expiry fixture'); insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at) values ('${quote}', '${request}', 1, 'Fixture terms', 100, 'VND', clock_timestamp() + interval '2 seconds');`);
      const barrier = barrierKey();
      const holder = run(`begin; select id from public.service_requests where id='${request}' for update; ${holdBarrier(barrier)} commit;`);
      await waitForBarrier(query, barrier);
      const started = Date.now();
      const attempt = run(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true); select public.accept_service_quote('${quote}', 1); commit;`)
        .then(result => ({ ...result, elapsed: Date.now() - started }));
      const [held, result] = await Promise.all([holder, attempt]);
      assert.equal(held.code, 0);
      assert.ok(result.elapsed >= 1500, 'Acceptance must wait for the held request lock');
      assert.notEqual(result.code, 0);
      assert.match(result.errors, /quote expired/);
      assert.equal(query(`select count(*) from public.service_quotes where id='${quote}' and accepted_at is not null;`).trim(), '0');
    } finally {
      if (created) query(`delete from public.service_quotes where id='${quote}'; delete from public.notifications where request_id in (select id from public.service_requests where id='${request}'); delete from public.service_requests where id='${request}'; delete from auth.users where id='${user}';`);
    }
  });
});

test('real local Auth and REST enforce participant ownership', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const publicKey = status.env.ANON_KEY;
    assert.ok(serviceKey && publicKey);
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8' });
    const users = [];
    let requestId;
    const quote = randomUUID();
    const assignmentQuote = randomUUID();
    const invitation = randomUUID();
    const assignmentInvitation = randomUUID();
    const jobId = randomUUID();
    const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
    const call = (path, token, options = {}) => fetch(`${origin}${path}`, {
      ...options,
      headers: { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    try {
      for (let index = 0; index < 2; index++) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomUUID();
        const created = await fetch(`${origin}/auth/v1/admin/users`, {
          method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }),
        });
        assert.equal(created.status, 200, 'Local test account creation failed');
        const account = await created.json();
        assert.match(account.id, /^[a-f0-9-]{36}$/);
        users.push(account.id);
        const login = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
          method: 'POST', headers: { apikey: publicKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
        });
        assert.equal(login.status, 200, 'Local test login failed');
        const session = await login.json();
        assert.ok(typeof session.access_token === 'string');
        users[index] = { id: account.id, token: session.access_token };
      }
      const key = randomUUID();
      const submit = () => call('/rest/v1/rpc/submit_service_request', users[0].token, {
        method: 'POST', body: JSON.stringify({ p_submission_key: key, p_description: 'Local integration fixture' }),
      });
      const first = await submit();
      assert.equal(first.status, 200);
      requestId = await first.json();
      assert.match(requestId, /^[a-f0-9-]{36}$/);
      const repeated = await submit();
      assert.equal(repeated.status, 200);
      assert.equal(await repeated.json(), requestId);
      const otherRead = await call(`/rest/v1/service_requests?id=eq.${requestId}&select=id`, users[1].token);
      assert.equal(otherRead.status, 200);
      assert.deepEqual(await otherRead.json(), []);
      query(`insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at) values ('${quote}', '${requestId}', 1, 'Synthetic local terms', 100, 'VND', clock_timestamp() + interval '1 hour');`);
      const accept = (token, version) => call('/rest/v1/rpc/accept_service_quote', token, {
        method: 'POST', body: JSON.stringify({ p_quote_id: quote, p_version: version }),
      });
      assert.equal((await accept(users[1].token, 1)).status, 403);
      assert.notEqual((await accept(users[0].token, 2)).status, 200);
      const accepted = await accept(users[0].token, 1);
      assert.equal(accepted.status, 400, 'a fixture-priced quote cannot be accepted through authenticated REST');
      assert.equal(query(`select accepted_at is null from public.service_quotes where id='${quote}';`).trim(), 't');
      const rejection = await call('/rest/v1/rpc/reject_service_quote', users[0].token, { method: 'POST', body: JSON.stringify({ p_quote_id: quote, p_version: 1 }) });
      assert.equal(rejection.status, 200, 'the Customer can still reject an unverified quote');
      assert.equal(query(`select rejected_at is not null from public.service_quotes where id='${quote}';`).trim(), 't');
      query(`insert into public.worker_access_grants (user_id) values ('${users[1].id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${users[1].id}','local_fixture',true);
        insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by,basis)
          values ('${assignmentQuote}','${requestId}',2,'Seeded assignment terms',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${users[0].id}','local_fixture');
        insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at)
          values ('${invitation}','${requestId}','${assignmentQuote}','${users[1].id}',clock_timestamp()+interval '1 hour');`);
      const rpc = (token, name, payload) => call(`/rest/v1/rpc/${name}`, token, { method: 'POST', body: JSON.stringify(payload) });
      const offers = await rpc(users[1].token, 'worker_offers', {});
      assert.equal(offers.status, 200);
      const visibleOffers = await offers.json();
      assert.equal(visibleOffers.length, 1);
      assert.equal(visibleOffers[0].invitation_id, invitation);
      assert.equal(visibleOffers[0].scope, 'Seeded assignment terms');
      assert.equal(visibleOffers[0].basis, 'local_fixture');
      const wrongWorker = await rpc(users[0].token, 'accept_service_invitation', { p_invitation_id: invitation, p_quote_id: assignmentQuote, p_quote_version: 2 });
      assert.notEqual(wrongWorker.status, 200);
      const assignment = await rpc(users[1].token, 'accept_service_invitation', { p_invitation_id: invitation, p_quote_id: assignmentQuote, p_quote_version: 2 });
      assert.equal(assignment.status, 400, 'fixture-priced Worker offers cannot be accepted through authenticated REST');
      assert.equal(query(`select state from public.service_invitations where id='${invitation}';`).trim(), 'open');
      const declined = await rpc(users[1].token, 'decline_service_invitation', { p_invitation_id: invitation, p_quote_id: assignmentQuote, p_quote_version: 2 });
      assert.equal(declined.status, 200, 'the Worker can still decline an unverified offer');
      assert.equal(query(`select state from public.service_invitations where id='${invitation}';`).trim(), 'declined');
      query(`insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state)
          values ('${assignmentInvitation}','${requestId}','${assignmentQuote}','${users[1].id}',clock_timestamp()+interval '1 hour','accepted');
        insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version)
          values ('${jobId}','${requestId}','${assignmentQuote}','${assignmentInvitation}','${users[1].id}','assigned',1);`);
      const job = jobId;
      const travel = await rpc(users[1].token, 'advance_service_job', { p_job_id: job, p_version: 1, p_next: 'en_route' });
      assert.equal(travel.status, 200);
      const delay = await rpc(users[1].token, 'report_service_job', { p_job_id: job, p_version: 2, p_key: randomUUID(), p_kind: 'delay', p_details: 'Synthetic delay' });
      assert.equal(delay.status, 200);
      query(`update public.worker_access_grants set status='revoked', revoked_at=clock_timestamp() where user_id='${users[1].id}';`);
      const revoked = await rpc(users[1].token, 'advance_service_job', { p_job_id: job, p_version: 3, p_next: 'arrived' });
      assert.notEqual(revoked.status, 200);
      assert.equal(query(`select stage from public.service_jobs where id='${job}';`).trim(), 'en_route');
      query(`update public.worker_access_grants set status='active', revoked_at=null where user_id='${users[1].id}';`);
      assert.equal((await rpc(users[1].token, 'advance_service_job', { p_job_id: job, p_version: 3, p_next: 'arrived' })).status, 200);
      const reports = await call(`/rest/v1/service_job_reports?job_id=eq.${job}&select=kind`, users[0].token);
      assert.equal((await reports.json()).length, 1);
      assert.equal((await rpc(users[1].token, 'advance_service_job', { p_job_id: job, p_version: 4, p_next: 'working' })).status, 200);
      const scopeKey = randomUUID();
      const scope = await rpc(users[1].token, 'propose_service_scope', { p_job_id: job, p_version: 5, p_key: scopeKey, p_scope: 'Revised fixture', p_amount: 150, p_rationale: 'Synthetic reason' });
      assert.equal(scope.status, 400, 'the Worker cannot create a fixture-priced scope proposal through authenticated REST');
      assert.equal((await scope.json()).message, 'production pricing unavailable');
      assert.equal(query(`select count(*) from public.service_scope_changes where job_id='${job}';`).trim(), '0');
      assert.equal(query(`select version from public.service_jobs where id='${job}';`).trim(), '5');
      const proposal = randomUUID();
      query(`begin;
        insert into public.service_scope_changes (id, job_id, proposed_by, proposal_key, proposed_from_version, sequence,
          old_scope, old_amount_minor, new_scope, new_amount_minor, currency, rationale, basis)
          select '${proposal}', j.id, j.worker_id, '${scopeKey}', j.version, 1, q.scope, q.amount_minor,
            'Revised fixture', 150, 'VND', 'Synthetic reason', 'local_fixture'
          from public.service_jobs j join public.service_quotes q on q.id=j.quote_id where j.id='${job}';
        update public.service_jobs set version=version+1 where id='${job}';
        commit;`);
      const premature = await rpc(users[1].token, 'submit_service_work', { p_job_id: job, p_version: 6, p_key: randomUUID(), p_evidence: 'Synthetic evidence' });
      assert.notEqual(premature.status, 200);
      const unverifiedApproval = await rpc(users[0].token, 'decide_service_scope', { p_proposal_id: proposal, p_job_version: 6, p_sequence: 1, p_decision: 'approved' });
      assert.equal(unverifiedApproval.status, 400, 'fixture-priced scope changes cannot be approved through authenticated REST');
      assert.equal(query(`select decision from public.service_scope_changes where id='${proposal}';`).trim(), 'pending');
      const scopeRejection = await rpc(users[0].token, 'decide_service_scope', { p_proposal_id: proposal, p_job_version: 6, p_sequence: 1, p_decision: 'rejected' });
      assert.equal(scopeRejection.status, 200, 'the Customer can still reject an unverified scope proposal');
      const activeTerms = await rpc(users[1].token, 'worker_jobs', {});
      assert.equal((await activeTerms.json())[0].scope, 'Seeded assignment terms');
      const submission = await rpc(users[1].token, 'submit_service_work', { p_job_id: job, p_version: 7, p_key: randomUUID(), p_evidence: 'Synthetic evidence' });
      assert.equal(submission.status, 200);
      const submittedId = await submission.json();
      assert.match(submittedId, /^[a-f0-9-]{36}$/);
      const decision = await rpc(users[0].token, 'decide_service_submission', { p_submission_id: submittedId, p_version: 8, p_decision: 'accepted', p_reason: null });
      assert.equal(decision.status, 200);
      const aftercare = await rpc(users[0].token, 'open_service_aftercare', { p_job_id: job, p_key: randomUUID(), p_reason: 'Synthetic support case' });
      assert.equal(aftercare.status, 200);
      const fakePayment = await rpc(users[0].token, 'mark_paid', { p_job_id: job });
      assert.notEqual(fakePayment.status, 200);
      const privateCase = await call(`/rest/v1/service_cases?job_id=eq.${job}&select=id`, users[1].token);
      assert.deepEqual(await privateCase.json(), []);
      for (const token of [users[0].token, users[1].token]) {
        for (const column of ['decision_reason', 'decided_by', 'submission_key', '*']) {
          const denied = await call(`/rest/v1/service_submissions?job_id=eq.${job}&select=${encodeURIComponent(column)}`, token);
          assert.equal(denied.status, 403);
        }
        const visible = await call(`/rest/v1/service_submissions?job_id=eq.${job}&select=id,decision,correction_note`, token);
        assert.equal(visible.status, 200);
        assert.equal((await visible.json()).length, 1);
      }
      for (const token of [users[0].token, users[1].token]) {
        for (const [table, column] of [['service_job_events', 'actor_id'], ['service_jobs', 'worker_id'], ['service_scope_changes', 'proposed_by'], ['service_scope_changes', 'decided_by'], ['service_job_reports', 'actor_id'], ['service_submissions', 'submitted_by']]) {
          const denied = await call(`/rest/v1/${table}?select=${column}`, token);
          assert.equal(denied.status, 403);
        }
        const events = await call(`/rest/v1/service_job_events?job_id=eq.${job}&select=event,version`, token);
        assert.equal(events.status, 200);
        assert.ok((await events.json()).length >= 4);
        const jobs = await call(`/rest/v1/service_jobs?id=eq.${job}&select=id,request_id,stage,version`, token);
        assert.equal(jobs.status, 200);
        assert.equal((await jobs.json()).length, 1);
      }
      const quoteRows = await call(`/rest/v1/service_quotes?id=eq.${quote}&select=id,basis`, users[0].token);
      assert.equal(quoteRows.status, 200);
      assert.deepEqual((await quoteRows.json()).map(row => row.basis), ['local_fixture']);
      const context = await rpc(users[0].token, 'kael_read_context', { p_kind: 'customer_request', p_resource_id: requestId });
      assert.equal(context.status, 200);
      assert.equal((await context.json()).state, 'request_received');
      const forbiddenContext = await rpc(users[1].token, 'kael_read_context', { p_kind: 'customer_request', p_resource_id: requestId });
      assert.equal((await forbiddenContext.json()).status, 'unavailable');
      const workerContext = await rpc(users[1].token, 'kael_read_context', { p_kind: 'worker_job', p_resource_id: job });
      assert.equal((await workerContext.json()).state, 'completed');
      const forgedConsent = await rpc(users[1].token, 'kael_read_context', { p_kind: 'worker_job', p_resource_id: job, approved: true });
      assert.notEqual(forgedConsent.status, 200);
      assert.equal(query(`select stage from public.service_jobs where id='${job}';`).trim(), 'completed');
    } finally {
      if (requestId) query(`set session_replication_role = replica; delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id in (select id from public.service_jobs where request_id='${requestId}')); delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id in (select id from public.service_jobs where request_id='${requestId}')); delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id in (select id from public.service_jobs where request_id='${requestId}')); set session_replication_role = origin; delete from public.service_cases where job_id in (select id from public.service_jobs where request_id='${requestId}'); delete from public.service_submissions where job_id in (select id from public.service_jobs where request_id='${requestId}'); delete from public.service_scope_changes where job_id in (select id from public.service_jobs where request_id='${requestId}'); delete from public.service_job_reports where job_id in (select id from public.service_jobs where request_id='${requestId}'); delete from public.service_job_events where job_id in (select id from public.service_jobs where request_id='${requestId}'); delete from public.service_jobs where request_id='${requestId}'; delete from public.service_invitations where request_id='${requestId}'; delete from public.service_quotes where request_id='${requestId}'; delete from public.notifications where request_id in (select id from public.service_requests where id='${requestId}'); delete from public.service_requests where id='${requestId}';`);
      for (const account of users) {
        const id = typeof account === 'string' ? account : account.id;
        query(`delete from nestscout_private.kael_tool_audit where actor_id='${id}'; delete from nestscout_private.worker_dispatch_eligibility where user_id='${id}'; delete from public.worker_access_grants where user_id='${id}';`);
        const removed = await fetch(`${origin}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });
        assert.equal(removed.status, 200, 'Local test account cleanup failed');
      }
    }
  });
});

test('two workers accepting the same request produce exactly one assignment', async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = sql => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let output = '', errors = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { errors += chunk; });
      child.on('error', reject);
      child.on('close', code => resolve({ code, output, errors }));
      child.stdin.end(sql);
    });
    const [customer, workerA, workerB, request, key, quote, inviteA, inviteB, inviteExpired] = Array.from({ length: 9 }, () => randomUUID());
    let created = false;
    try {
      query(`insert into auth.users (id, aud, role) values ('${customer}', 'authenticated', 'authenticated'), ('${workerA}', 'authenticated', 'authenticated'), ('${workerB}', 'authenticated', 'authenticated');`);
      created = true;
      query(`insert into public.worker_access_grants (user_id) values ('${workerA}'), ('${workerB}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${workerA}','local_fixture',true), ('${workerB}','local_fixture',true); insert into public.service_requests (id,owner_id,submission_key,description) values ('${request}','${customer}','${key}','Assignment fixture'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${quote}','${request}',1,'Synthetic terms',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at) values ('${inviteA}','${request}','${quote}','${workerA}',clock_timestamp()+interval '1 hour'), ('${inviteB}','${request}','${quote}','${workerB}',clock_timestamp()+interval '1 hour');`);
      const command = (worker, invite, barrier) => `begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${worker}","role":"authenticated"}', true); select public.accept_service_invitation('${invite}','${quote}',1); ${barrier === null ? '' : holdBarrier(barrier)} commit;`;
      query(`insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at) values ('${inviteExpired}','${request}','${quote}','${workerA}',clock_timestamp()+interval '2 seconds');`);
      const expiryBarrier = barrierKey();
      const holder = run(`begin; select id from public.service_requests where id='${request}' for update; ${holdBarrier(expiryBarrier)} commit;`);
      await waitForBarrier(query, expiryBarrier);
      const expiryStarted = Date.now();
      const expired = run(command(workerA, inviteExpired, null)).then(result => ({ ...result, elapsed: Date.now() - expiryStarted }));
      const [held, late] = await Promise.all([holder, expired]);
      assert.equal(held.code, 0);
      assert.notEqual(late.code, 0);
      assert.match(late.errors, /invitation expired/);
      assert.ok(late.elapsed >= 1500, 'The acceptance must wait for the request lock');
      assert.equal(query(`select count(*) from public.service_jobs where request_id='${request}';`).trim(), '0');
      const assignmentBarrier = barrierKey();
      const first = run(command(workerA, inviteA, assignmentBarrier));
      await waitForBarrier(query, assignmentBarrier);
      const started = Date.now();
      const second = run(command(workerB, inviteB, null)).then(result => ({ ...result, elapsed: Date.now() - started }));
      const [winner, loser] = await Promise.all([first, second]);
      assert.equal(winner.code, 0);
      assert.notEqual(loser.code, 0);
      assert.match(loser.errors, /already assigned/);
      assert.ok(loser.elapsed >= 1500, 'The second worker must wait for the first transaction');
      assert.equal(query(`select count(*) from public.service_jobs where request_id='${request}' and worker_id='${workerA}';`).trim(), '1');
      assert.equal(query(`select count(*) from public.service_jobs where request_id='${request}';`).trim(), '1');
      const job = query(`select id from public.service_jobs where request_id='${request}';`).trim();
      assert.match(job, /^[a-f0-9-]{36}$/);
      const revokeBarrier = barrierKey();
      const revocation = run(`begin; update public.worker_access_grants set status='revoked', revoked_at=clock_timestamp() where user_id='${workerA}'; ${holdBarrier(revokeBarrier)} commit;`);
      await waitForBarrier(query, revokeBarrier);
      const revokeStarted = Date.now();
      const staleAction = run(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${workerA}","role":"authenticated"}', true); select public.advance_service_job('${job}',1,'en_route'); commit;`)
        .then(result => ({ ...result, elapsed: Date.now() - revokeStarted }));
      const [revoked, refused] = await Promise.all([revocation, staleAction]);
      assert.equal(revoked.code, 0);
      assert.notEqual(refused.code, 0);
      assert.match(refused.errors, /worker unavailable/);
      assert.ok(refused.elapsed >= 1500, 'The Worker action must wait for the revocation transaction');
      assert.equal(query(`select stage from public.service_jobs where id='${job}';`).trim(), 'assigned');
    } finally {
      if (created) query(`delete from public.service_job_events where job_id in (select id from public.service_jobs where request_id='${request}'); delete from public.service_jobs where request_id='${request}'; delete from public.service_invitations where id in ('${inviteA}','${inviteB}','${inviteExpired}'); delete from public.service_quotes where id='${quote}'; delete from public.notifications where request_id in (select id from public.service_requests where id='${request}'); delete from public.service_requests where id='${request}'; delete from nestscout_private.worker_dispatch_eligibility where user_id in ('${workerA}','${workerB}'); delete from public.worker_access_grants where user_id in ('${workerA}','${workerB}'); delete from auth.users where id in ('${customer}','${workerA}','${workerB}');`);
    }
  });
});

test('acceptance, scope consent and safety races serialize at the job', async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = sql => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let errors = '';
      child.stderr.on('data', chunk => { errors += chunk; });
      child.stdout.resume();
      child.on('error', reject);
      child.on('close', code => resolve({ code, errors }));
      child.stdin.end(sql);
    });
    const [customer, worker, requestA, requestB, keyA, keyB, quoteA, quoteB, inviteA, inviteB, jobA, jobB, submission, workKey] = Array.from({ length: 14 }, () => randomUUID());
    let created = false;
    try {
      query(`insert into auth.users (id,aud,role) values ('${customer}','authenticated','authenticated'),('${worker}','authenticated','authenticated');`);
      created = true;
      query(`insert into public.worker_access_grants (user_id) values ('${worker}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker}','local_fixture',true); insert into public.service_requests (id,owner_id,submission_key,description) values ('${requestA}','${customer}','${keyA}','Fixture A'),('${requestB}','${customer}','${keyB}','Fixture B'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${quoteA}','${requestA}',1,'Fixture A',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer}'),('${quoteB}','${requestB}',1,'Fixture B',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${inviteA}','${requestA}','${quoteA}','${worker}',clock_timestamp()+interval '1 hour','accepted'),('${inviteB}','${requestB}','${quoteB}','${worker}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${jobA}','${requestA}','${quoteA}','${inviteA}','${worker}','submitted',2),('${jobB}','${requestB}','${quoteB}','${inviteB}','${worker}','working',1); insert into public.service_submissions (id,job_id,submitted_by,submission_key,submitted_from_version,evidence) values ('${submission}','${jobA}','${worker}','${workKey}',1,'Fixture evidence');`);
      const auth = actor => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${actor}","role":"authenticated"}', true);`;
      const race = async (firstSql, secondSql) => {
        const barrier = barrierKey();
        const first = run(`begin; ${firstSql} ${holdBarrier(barrier)} commit;`);
        await waitForBarrier(query, barrier);
        const started = Date.now();
        const second = run(`begin; ${secondSql} commit;`).then(result => ({ ...result, elapsed: Date.now() - started }));
        const [winner, loser] = await Promise.all([first, second]);
        assert.equal(winner.code, 0);
        assert.notEqual(loser.code, 0);
        assert.match(loser.errors, /stale job/);
        assert.ok(loser.elapsed >= 1500, 'The second operation must wait for the first transaction');
      };
      await race(`${auth(customer)} select public.decide_service_submission('${submission}',2,'accepted',null);`, `${auth(customer)} select public.decide_service_submission('${submission}',2,'disputed','Fixture dispute');`);
      assert.equal(query(`select decision from public.service_submissions where id='${submission}';`).trim(), 'accepted');
      assert.equal(query(`select count(*) from public.service_cases where job_id='${jobA}';`).trim(), '0');
      const scopeKey = randomUUID();
      const proposed = await run(`begin; ${auth(worker)} select public.propose_service_scope('${jobB}',1,'${scopeKey}','Revised fixture',150,'Fixture reason'); commit;`);
      assert.equal(proposed.code, 0);
      const proposal = query(`select id from public.service_scope_changes where job_id='${jobB}';`).trim();
      assert.match(proposal, /^[a-f0-9-]{36}$/);
      await race(`${auth(customer)} select public.decide_service_scope('${proposal}',2,1,'approved');`, `${auth(customer)} select public.decide_service_scope('${proposal}',2,1,'rejected');`);
      assert.equal(query(`select decision from public.service_scope_changes where id='${proposal}';`).trim(), 'approved');
      assert.equal(query(`select scope from public.service_quotes where id='${quoteB}';`).trim(), 'Fixture B');
      await race(`${auth(worker)} select public.pause_service_job('${jobB}',3,'safety_concern');`, `${auth(worker)} select public.submit_service_work('${jobB}',3,'${randomUUID()}','Fixture evidence');`);
      assert.equal(query(`select stage from public.service_jobs where id='${jobB}';`).trim(), 'paused');
      assert.equal(query(`select count(*) from public.service_submissions where job_id='${jobB}';`).trim(), '0');
      assert.equal(query(`select category from public.service_job_pauses where job_id='${jobB}' and resumed_at is null;`).trim(), 'safety_concern');
    } finally {
      if (created) query(`set session_replication_role = replica; delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id in ('${jobA}','${jobB}')); delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id in ('${jobA}','${jobB}')); delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id in ('${jobA}','${jobB}')); set session_replication_role = origin; delete from public.service_cases where job_id in ('${jobA}','${jobB}'); delete from public.service_job_pauses where job_id in ('${jobA}','${jobB}'); delete from public.service_submissions where job_id in ('${jobA}','${jobB}'); delete from public.service_scope_changes where job_id in ('${jobA}','${jobB}'); delete from public.service_job_events where job_id in ('${jobA}','${jobB}'); delete from public.service_jobs where id in ('${jobA}','${jobB}'); delete from public.service_invitations where id in ('${inviteA}','${inviteB}'); delete from public.service_quotes where id in ('${quoteA}','${quoteB}'); delete from public.notifications where request_id in (select id from public.service_requests where id in ('${requestA}','${requestB}')); delete from public.service_requests where id in ('${requestA}','${requestB}'); delete from nestscout_private.worker_dispatch_eligibility where user_id='${worker}'; delete from public.worker_access_grants where user_id='${worker}'; delete from auth.users where id in ('${customer}','${worker}');`);
    }
  });
});

test('agreed changes are decided against the job as it stands at commit and serialize with safety stops and each other', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = sql => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let errors = '';
      child.stderr.on('data', chunk => { errors += chunk; });
      child.stdout.resume();
      child.on('error', reject);
      child.on('close', code => resolve({ code, errors }));
      child.stdin.end(sql);
    });
    const [customer, worker] = [randomUUID(), randomUUID()];
    const jobs = Array.from({ length: 5 }, () => ({ request: randomUUID(), key: randomUUID(), quote: randomUUID(), invitation: randomUUID(), job: randomUUID() }));
    const jobIds = jobs.map(entry => `'${entry.job}'`).join(',');
    const requestIds = jobs.map(entry => `'${entry.request}'`).join(',');
    let created = false;
    try {
      query(`insert into auth.users (id,aud,role) values ('${customer}','authenticated','authenticated'),('${worker}','authenticated','authenticated');`);
      created = true;
      query(`insert into public.worker_access_grants (user_id) values ('${worker}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker}','local_fixture',true);`);
      for (const entry of jobs) {
        query(`insert into public.service_requests (id,owner_id,submission_key,description) values ('${entry.request}','${customer}','${entry.key}','Commit guard fixture'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${entry.quote}','${entry.request}',1,'Fixture',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${entry.invitation}','${entry.request}','${entry.quote}','${worker}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${entry.job}','${entry.request}','${entry.quote}','${entry.invitation}','${worker}','arrived',1);`);
      }
      const auth = actor => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${actor}","role":"authenticated"}', true);`;
      const proposeCancel = async entry => {
        const proposed = await run(`begin; ${auth(customer)} select public.request_job_change('${entry.job}','cancel',null,'Fixture cancellation'); commit;`);
        assert.equal(proposed.code, 0);
        const change = query(`select id from public.job_change_requests where job_id='${entry.job}' and status='pending';`).trim();
        assert.match(change, /^[a-f0-9-]{36}$/);
        return change;
      };
      const race = async (firstSql, secondSql) => {
        const barrier = barrierKey();
        const first = run(`begin; ${firstSql} ${holdBarrier(barrier)} commit;`);
        await waitForBarrier(query, barrier);
        const started = Date.now();
        const second = run(`begin; ${secondSql} commit;`).then(result => ({ ...result, elapsed: Date.now() - started }));
        const [winner, loser] = await Promise.all([first, second]);
        assert.equal(winner.code, 0, winner.errors);
        assert.notEqual(loser.code, 0);
        assert.ok(loser.elapsed >= 1500, 'The second operation must wait for the first transaction');
        return loser;
      };
      const count = sql => Number(query(`select count(*) from (${sql}) counted;`).trim());

      const [versionJob, safetyJob, agreeFirst, withdrawFirst] = jobs;
      const stale = await race(`${auth(worker)} select public.pause_service_job('${versionJob.job}',1,'safety_concern');`, `${auth(customer)} select public.request_job_change('${versionJob.job}','cancel',null,'Approved at version 1',1);`);
      assert.match(stale.errors, /stale job/);
      assert.equal(count(`select 1 from public.job_change_requests where job_id='${versionJob.job}'`), 0);
      assert.equal(count(`select 1 from public.service_job_pauses where job_id='${versionJob.job}' and category='safety_concern' and resumed_at is null`), 1);

      const safetyChange = await proposeCancel(safetyJob);
      const blocked = await race(`${auth(worker)} select public.pause_service_job('${safetyJob.job}',1,'safety_concern');`, `${auth(worker)} select public.decide_job_change('${safetyChange}','agreed');`);
      assert.match(blocked.errors, /safety stop active/);
      assert.equal(count(`select 1 from public.service_jobs where id='${safetyJob.job}'`), 1);
      assert.equal(query(`select status from public.job_change_requests where id='${safetyChange}';`).trim(), 'pending');
      assert.equal(count(`select 1 from public.service_job_releases where job_id='${safetyJob.job}'`), 0);

      const agreeChange = await proposeCancel(agreeFirst);
      const paused = await race(`${auth(worker)} select public.decide_job_change('${agreeChange}','agreed');`, `${auth(worker)} select public.pause_service_job('${agreeFirst.job}',1,'safety_concern');`);
      assert.match(paused.errors, /job unavailable/);
      assert.equal(count(`select 1 from public.service_jobs where id='${agreeFirst.job}'`), 0);
      assert.equal(count(`select 1 from public.service_job_releases where job_id='${agreeFirst.job}'`), 1);
      assert.equal(count(`select 1 from public.service_job_pauses where job_id='${agreeFirst.job}'`), 0);

      const withdrawChange = await proposeCancel(withdrawFirst);
      const agreed = await race(`${auth(customer)} select public.decide_job_change('${withdrawChange}','withdrawn');`, `${auth(worker)} select public.decide_job_change('${withdrawChange}','agreed');`);
      assert.match(agreed.errors, /change closed/);
      assert.equal(query(`select status from public.job_change_requests where id='${withdrawChange}';`).trim(), 'withdrawn');
      assert.equal(count(`select 1 from public.service_jobs where id='${withdrawFirst.job}'`), 1);
      assert.equal(count(`select 1 from public.service_job_releases where job_id='${withdrawFirst.job}'`), 0);

      const aftercareJob = jobs[4];
      query(`update public.service_jobs set stage='completed', version=2 where id='${aftercareJob.job}';`);
      const duplicate = await race(`${auth(customer)} select public.open_service_aftercare('${aftercareJob.job}','${randomUUID()}','First aftercare');`, `${auth(customer)} select public.open_service_aftercare('${aftercareJob.job}','${randomUUID()}','Second aftercare');`);
      assert.match(duplicate.errors, /aftercare case open/);
      assert.equal(count(`select 1 from public.service_cases where job_id='${aftercareJob.job}' and kind='aftercare'`), 1);
      const winningKey = query(`select operation_key from public.service_cases where job_id='${aftercareJob.job}' and kind='aftercare';`).trim();
      const replays = await Promise.all([1, 2, 3].map(() => run(`begin; ${auth(customer)} select public.open_service_aftercare('${aftercareJob.job}','${winningKey}','First aftercare'); commit;`)));
      assert.deepEqual(replays.map(entry => entry.code), [0, 0, 0]);
      assert.equal(count(`select 1 from public.service_cases where job_id='${aftercareJob.job}' and kind='aftercare'`), 1);
    } finally {
      if (created) query(`set session_replication_role = replica; delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id in (${jobIds})); delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id in (${jobIds})); delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id in (${jobIds})); delete from public.service_cases where job_id in (${jobIds}); delete from public.service_job_releases where job_id in (${jobIds}); delete from public.job_change_requests where job_id in (${jobIds}); delete from public.service_job_pauses where job_id in (${jobIds}); set session_replication_role = origin; delete from public.service_job_events where job_id in (${jobIds}); delete from public.service_jobs where id in (${jobIds}); delete from public.service_invitations where request_id in (${requestIds}); delete from public.service_quotes where request_id in (${requestIds}); delete from public.notifications where request_id in (${requestIds}); delete from public.service_requests where id in (${requestIds}); delete from nestscout_private.worker_dispatch_eligibility where user_id='${worker}'; delete from public.worker_access_grants where user_id='${worker}'; delete from auth.users where id in ('${customer}','${worker}');`);
    }
  });
});

test('a failing security assertion stays actionable and never prints SQL text, literals or application names', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const [database] = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    const base = ['exec', '-i'];
    const psql = ['psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', [...base, database, ...psql], { input: sql, encoding: 'utf8' });
    const suite = readFileSync(path.join(root, 'supabase/tests/database/security.test.sql'), 'utf8');
    const finding = `zz_sec_diag_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const canaries = { literal: `LITERAL_CANARY_${randomUUID()}`, comment: `COMMENT_CANARY_${randomUUID()}`, application: `APP_CANARY_${randomUUID()}` };
    let created = false;
    let session = null;
    try {
      const clean = execFileSync('docker', [...base, database, 'psql', '-U', 'postgres', '-d', 'postgres', '-At'], { input: suite, encoding: 'utf8' });
      assert.equal((clean.match(/^ok /gmu) ?? []).length, 13);
      assert.equal((clean.match(/^not ok/gmu) ?? []).length, 0);
      assert.doesNotMatch(clean, /Concurrent session|Unexpected committed object/u, 'a passing run prints no diagnostics');

      query(`create table public.${finding} (id integer);`);
      created = true;
      session = spawn('docker', [...base, '-e', `PGAPPNAME=${canaries.application}`, database, ...psql, '-c', `select pg_sleep(20), '${canaries.literal}' /* ${canaries.comment} */`]);
      session.stdout.resume();
      session.stderr.resume();
      for (let attempt = 0; attempt < 50 && query(`select count(*) from pg_stat_activity where state = 'active' and wait_event = 'PgSleep';`).trim() === '0'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      const failing = execFileSync('docker', [...base, database, 'psql', '-U', 'postgres', '-d', 'postgres', '-At'], { input: suite, encoding: 'utf8' });
      assert.match(failing, /^not ok 1 - Actual local public catalog satisfies the reviewed metadata invariants/mu, 'the security assertion still fails closed');
      assert.match(failing, new RegExp(`Unexpected committed object: check=rls object=${finding} kind=r owner=postgres`, 'u'));
      assert.match(failing, /Concurrent session at the time of the failure: pid=\d+ application=\(other\) state=active transaction_age=\S+ wait=Timeout\/PgSleep statement_kind=select/u);
      for (const canary of Object.values(canaries)) assert.ok(!failing.includes(canary), 'no sensitive test string appears in the diagnostics');
      assert.ok(!/pg_sleep/iu.test(failing), 'no SQL text appears in the diagnostics');
    } finally {
      session?.kill();
      query(`select pg_terminate_backend(pid) from pg_stat_activity where application_name = '${canaries.application}';`);
      if (created) query(`drop table if exists public.${finding};`);
    }
    const after = execFileSync('docker', [...base, database, 'psql', '-U', 'postgres', '-d', 'postgres', '-At'], { input: suite, encoding: 'utf8' });
    assert.equal((after.match(/^ok /gmu) ?? []).length, 13);
  });
});

test('a correction request reaches only the assigned Worker through real Auth and REST', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const publicKey = status.env.ANON_KEY;
    assert.ok(serviceKey && publicKey);
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8' });
    const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
    const call = (path, token, options = {}) => fetch(`${origin}${path}`, {
      ...options,
      headers: { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    const accounts = [];
    const [request, quote, invitation, job, submission, workKey, requestKey] = Array.from({ length: 7 }, () => randomUUID());
    let fixtures = false;
    try {
      for (let index = 0; index < 3; index++) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomUUID();
        const created = await fetch(`${origin}/auth/v1/admin/users`, {
          method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }),
        });
        assert.equal(created.status, 200, 'Local test account creation failed');
        const account = await created.json();
        assert.match(account.id, /^[a-f0-9-]{36}$/);
        accounts.push(account.id);
        const login = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
          method: 'POST', headers: { apikey: publicKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
        });
        assert.equal(login.status, 200, 'Local test login failed');
        const session = await login.json();
        assert.ok(typeof session.access_token === 'string');
        accounts[index] = { id: account.id, token: session.access_token };
      }
      const [customer, worker, foreign] = accounts;
      query(`begin; insert into public.worker_access_grants (user_id) values ('${worker.id}'), ('${foreign.id}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker.id}','local_fixture',true), ('${foreign.id}','local_fixture',true); insert into public.service_requests (id,owner_id,submission_key,description) values ('${request}','${customer.id}','${requestKey}','Correction fixture'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${quote}','${request}',1,'Correction fixture',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer.id}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${invitation}','${request}','${quote}','${worker.id}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${job}','${request}','${quote}','${invitation}','${worker.id}','submitted',2); insert into public.service_submissions (id,job_id,submitted_by,submission_key,submitted_from_version,evidence) values ('${submission}','${job}','${worker.id}','${workKey}',1,'Fixture evidence'); commit;`);
      fixtures = true;
      const read = token => call(`/rest/v1/service_submissions?select=id,job_id,decision,correction_note,created_at&job_id=eq.${job}`, token);
      const corrections = token => call('/rest/v1/rpc/worker_corrections', token, { method: 'POST', body: '{}' });
      const states = async response => (await response.json()).map(row => [row.decision, row.correction_note]);
      const waiting = await read(worker.token);
      assert.equal(waiting.status, 200);
      assert.deepEqual(await states(waiting), [['pending', null]]);
      const none = await corrections(worker.token);
      assert.equal(none.status, 200);
      assert.deepEqual(await none.json(), []);
      const decision = await call('/rest/v1/rpc/decide_service_submission', customer.token, {
        method: 'POST', body: JSON.stringify({ p_submission_id: submission, p_version: 2, p_decision: 'revision_requested', p_reason: 'Synthetic correction' }),
      });
      assert.equal(decision.status, 200);
      const assigned = await read(worker.token);
      assert.equal(assigned.status, 200);
      assert.deepEqual(await states(assigned), [['revision_requested', 'Synthetic correction']]);
      const projected = await corrections(worker.token);
      assert.equal(projected.status, 200);
      assert.deepEqual(await projected.json(), [{ job_id: job, submitted_from_version: 1, note: 'Synthetic correction' }]);
      const asCustomer = await corrections(customer.token);
      assert.equal(asCustomer.status, 200);
      assert.deepEqual(await asCustomer.json(), []);
      const asForeign = await corrections(foreign.token);
      assert.equal(asForeign.status, 200);
      assert.deepEqual(await asForeign.json(), []);
      assert.equal((await corrections(publicKey)).status, 401);
      assert.ok((await call('/rest/v1/rpc/worker_corrections?select=decision_reason', worker.token, { method: 'POST', body: '{}' })).status >= 400);
      const owner = await read(customer.token);
      assert.equal(owner.status, 200);
      assert.deepEqual(await states(owner), [['revision_requested', 'Synthetic correction']]);
      const stranger = await read(foreign.token);
      assert.equal(stranger.status, 200);
      assert.deepEqual(await stranger.json(), []);
      for (const column of ['decision_reason', 'decided_by', 'submitted_by']) {
        const denied = await call(`/rest/v1/service_submissions?select=${column}&job_id=eq.${job}`, worker.token);
        assert.equal(denied.status, 403);
        assert.equal((await call(`/rest/v1/service_submissions?select=id&${column}=not.is.null`, worker.token)).status, 403);
      }
      assert.equal((await call('/rest/v1/service_submissions?select=id&order=decision_reason', worker.token)).status, 403);
      assert.equal((await read(publicKey)).status, 401);
      query(`update public.worker_access_grants set status='revoked', revoked_at=clock_timestamp() where user_id='${worker.id}';`);
      const revoked = await read(worker.token);
      assert.equal(revoked.status, 200);
      assert.deepEqual(await revoked.json(), []);
      const revokedProjection = await corrections(worker.token);
      assert.equal(revokedProjection.status, 200);
      assert.deepEqual(await revokedProjection.json(), []);
    } finally {
      if (fixtures) query(`set session_replication_role = replica; delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id='${job}'); delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id='${job}'); delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id='${job}'); set session_replication_role = origin; delete from public.service_cases where job_id='${job}'; delete from public.service_submissions where job_id='${job}'; delete from public.service_job_events where job_id='${job}'; delete from public.service_jobs where id='${job}'; delete from public.service_invitations where id='${invitation}'; delete from public.service_quotes where id='${quote}'; delete from public.notifications where request_id in (select id from public.service_requests where id='${request}'); delete from public.service_requests where id='${request}';`);
      for (const account of accounts) {
        const id = typeof account === 'string' ? account : account.id;
        query(`delete from nestscout_private.worker_dispatch_eligibility where user_id='${id}'; delete from public.worker_access_grants where user_id='${id}';`);
        const removed = await fetch(`${origin}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });
        assert.equal(removed.status, 200, 'Local test account cleanup failed');
      }
    }
  });
});

test('the correction projection stays complete beyond the API row limit', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const publicKey = status.env.ANON_KEY;
    assert.ok(serviceKey && publicKey);
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8' });
    const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
    const call = (path, token, options = {}) => fetch(`${origin}${path}`, {
      ...options,
      headers: { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    const accounts = [];
    const tag = `Scale fixture ${randomUUID()}`;
    const limit = 1000;
    let fixtures = false;
    try {
      for (let index = 0; index < 2; index++) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomUUID();
        const created = await fetch(`${origin}/auth/v1/admin/users`, {
          method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }),
        });
        assert.equal(created.status, 200, 'Local test account creation failed');
        const account = await created.json();
        accounts.push(account.id);
        const login = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
          method: 'POST', headers: { apikey: publicKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
        });
        assert.equal(login.status, 200, 'Local test login failed');
        accounts[index] = { id: account.id, token: (await login.json()).access_token };
      }
      const [customer, worker] = accounts;
      const jobCount = limit + 10;
      const history = limit + 200;
      query(`begin;
        insert into public.worker_access_grants (user_id) values ('${worker.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker.id}','local_fixture',true);
        create temporary table scale_jobs on commit drop as
          select n, gen_random_uuid() as request_id, gen_random_uuid() as quote_id, gen_random_uuid() as invitation_id, gen_random_uuid() as job_id
          from generate_series(1, ${jobCount}) n;
        insert into public.service_requests (id,owner_id,submission_key,description)
          select request_id,'${customer.id}',gen_random_uuid(),'${tag}' from scale_jobs;
        insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by)
          select quote_id,request_id,1,'${tag}',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer.id}' from scale_jobs;
        insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state)
          select invitation_id,request_id,quote_id,'${worker.id}',clock_timestamp()+interval '1 hour','accepted' from scale_jobs;
        insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version)
          select job_id,request_id,quote_id,invitation_id,'${worker.id}','working',1 from scale_jobs;
        insert into public.service_submissions (job_id,submitted_by,submission_key,submitted_from_version,evidence,decision,decided_by,decided_at,decided_from_version,decision_reason,correction_note)
          select (select job_id from scale_jobs where n = 1),'${worker.id}',gen_random_uuid(),v,'Evidence',
            case when v % 2 = 1 then 'revision_requested' else 'accepted' end,'${customer.id}',clock_timestamp(),v + 1,
            case when v % 2 = 1 then 'Private ' || v else null end,
            case when v % 2 = 1 then 'Older note ' || v else null end
          from generate_series(1, ${history - 1}) v;
        insert into public.service_submissions (job_id,submitted_by,submission_key,submitted_from_version,evidence,decision,decided_by,decided_at,decided_from_version,decision_reason,correction_note)
          select job_id,'${worker.id}',gen_random_uuid(),${history + 1},'Evidence','revision_requested','${customer.id}',clock_timestamp(),${history + 2},'Private newest','Newest correction'
          from scale_jobs where n = 1;
        commit;`);
      fixtures = true;
      const target = query(`select id from public.service_jobs j where j.request_id in (select id from public.service_requests where description='${tag}') and exists (select 1 from public.service_submissions s where s.job_id=j.id);`).trim();
      assert.match(target, /^[a-f0-9-]{36}$/);
      const plain = await call(`/rest/v1/service_submissions?select=id,job_id,decision,correction_note,created_at&job_id=eq.${target}`, worker.token);
      assert.equal(plain.status, 200);
      const plainRows = await plain.json();
      assert.equal(plainRows.length, limit, 'A plain table read is silently capped by the API row limit');
      assert.ok(plainRows.length < history);
      const listed = await call('/rest/v1/rpc/worker_jobs', worker.token, { method: 'POST', body: '{}' });
      assert.equal(listed.status, 200);
      assert.equal((await listed.json()).length, limit, 'The Worker job list is capped by the API row limit');
      const projected = await call('/rest/v1/rpc/worker_corrections', worker.token, { method: 'POST', body: '{}' });
      assert.equal(projected.status, 200);
      const rows = await projected.json();
      assert.deepEqual(rows, [{ job_id: target, submitted_from_version: history + 1, note: 'Newest correction' }]);
    } finally {
      if (fixtures) query(`begin;
        create temporary table scale_cleanup on commit drop as select id from public.service_requests where description='${tag}';
        delete from public.service_submissions where job_id in (select id from public.service_jobs where request_id in (select id from scale_cleanup));
        delete from public.service_job_events where job_id in (select id from public.service_jobs where request_id in (select id from scale_cleanup));
        delete from public.service_jobs where request_id in (select id from scale_cleanup);
        delete from public.service_invitations where request_id in (select id from scale_cleanup);
        delete from public.service_quotes where request_id in (select id from scale_cleanup);
        delete from public.notifications where request_id in (select id from public.service_requests where id in (select id from scale_cleanup)); delete from public.service_requests where id in (select id from scale_cleanup);
        commit;`);
      for (const account of accounts) {
        const id = typeof account === 'string' ? account : account.id;
        query(`delete from nestscout_private.worker_dispatch_eligibility where user_id='${id}'; delete from public.worker_access_grants where user_id='${id}';`);
        const removed = await fetch(`${origin}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });
        assert.equal(removed.status, 200, 'Local test account cleanup failed');
      }
    }
  });
});

test('a classified pause is resumed only with both parties through real Auth and REST', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const publicKey = status.env.ANON_KEY;
    assert.ok(serviceKey && publicKey);
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8' });
    const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
    const call = (path, token, options = {}) => fetch(`${origin}${path}`, {
      ...options,
      headers: { apikey: publicKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    const command = (name, token, body) => call(`/rest/v1/rpc/${name}`, token, { method: 'POST', body: JSON.stringify(body) });
    const accounts = [];
    const [request, quote, invitation, job, requestKey, request2, quote2, invitation2, job2, requestKey2] = Array.from({ length: 10 }, () => randomUUID());
    let fixtures = false;
    try {
      for (let index = 0; index < 4; index++) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomUUID();
        const created = await fetch(`${origin}/auth/v1/admin/users`, {
          method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }),
        });
        assert.equal(created.status, 200, 'Local test account creation failed');
        const account = await created.json();
        accounts.push(account.id);
        const login = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
          method: 'POST', headers: { apikey: publicKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
        });
        assert.equal(login.status, 200, 'Local test login failed');
        accounts[index] = { id: account.id, token: (await login.json()).access_token };
      }
      const [customer, worker, foreignWorker, otherCustomer] = accounts;
      query(`begin; insert into public.worker_access_grants (user_id) values ('${worker.id}'), ('${foreignWorker.id}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker.id}','local_fixture',true), ('${foreignWorker.id}','local_fixture',true); insert into public.service_requests (id,owner_id,submission_key,description) values ('${request}','${customer.id}','${requestKey}','Pause fixture'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${quote}','${request}',1,'Pause fixture',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer.id}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${invitation}','${request}','${quote}','${worker.id}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${job}','${request}','${quote}','${invitation}','${worker.id}','working',1); insert into public.service_requests (id,owner_id,submission_key,description) values ('${request2}','${worker.id}','${requestKey2}','Dual-role fixture'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${quote2}','${request2}',1,'Dual-role fixture',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${worker.id}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${invitation2}','${request2}','${quote2}','${foreignWorker.id}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${job2}','${request2}','${quote2}','${invitation2}','${foreignWorker.id}','working',1); commit;`);
      fixtures = true;
      const stage = () => query(`select stage || ':' || version from public.service_jobs where id='${job}';`).trim();
      const failure = async response => {
        const body = await response.json();
        return [response.status, body.code, body.message];
      };

      assert.equal((await command('pause_service_job', publicKey, { p_job_id: job, p_version: 1, p_category: 'ordinary_interruption' })).status, 401);
      assert.deepEqual(await failure(await command('pause_service_job', customer.token, { p_job_id: job, p_version: 1, p_category: 'ordinary_interruption' })).then(value => value.slice(1)), ['42501', 'worker unavailable']);
      assert.equal((await command('pause_service_job', foreignWorker.token, { p_job_id: job, p_version: 1, p_category: 'ordinary_interruption' })).status, 403);
      assert.equal((await command('pause_service_job', worker.token, { p_job_id: job, p_version: 1, p_category: 'holiday' })).status, 400);
      assert.equal(stage(), 'working:1');

      const paused = await command('pause_service_job', worker.token, { p_job_id: job, p_version: 1, p_category: 'ordinary_interruption' });
      assert.equal(paused.status, 200);
      assert.equal(await paused.json(), 2);
      assert.equal(stage(), 'paused:2');
      const replay = await command('pause_service_job', worker.token, { p_job_id: job, p_version: 1, p_category: 'ordinary_interruption' });
      assert.equal(await replay.json(), 2);

      const otherPause = await command('pause_service_job', foreignWorker.token, { p_job_id: job2, p_version: 1, p_category: 'ordinary_interruption' });
      assert.equal(otherPause.status, 200);
      assert.equal(await otherPause.json(), 2);

      for (const [name, person] of [['customer_pauses', customer], ['worker_pauses', worker]]) {
        const seen = await command(name, person.token, {});
        assert.equal(seen.status, 200);
        const rows = await seen.json();
        assert.equal(rows.length, 1);
        assert.deepEqual({ ...rows[0], created_at: undefined }, { job_id: job, category: 'ordinary_interruption', prior_stage: 'working', paused_from_version: 1, resume_requested: false, safety_cleared: false, created_at: undefined });
      }
      const pausedJobs = async (name, person) => {
        const response = await command(name, person.token, {});
        assert.equal(response.status, 200);
        return (await response.json()).map(row => row.job_id);
      };
      assert.deepEqual(await pausedJobs('worker_pauses', worker), [job], 'A dual-role account sees only its Worker pauses in Worker mode');
      assert.deepEqual(await pausedJobs('customer_pauses', worker), [job2], 'A dual-role account sees only its owned-job pauses in Customer mode');
      assert.deepEqual(await pausedJobs('worker_pauses', customer), []);
      assert.deepEqual(await pausedJobs('worker_pauses', foreignWorker), [job2]);
      assert.deepEqual(await pausedJobs('customer_pauses', foreignWorker), []);
      assert.deepEqual(await pausedJobs('worker_pauses', otherCustomer), []);
      assert.deepEqual(await pausedJobs('customer_pauses', otherCustomer), []);
      assert.equal((await command('worker_pauses', publicKey, {})).status, 401);
      assert.equal((await command('customer_pauses', publicKey, {})).status, 401);

      for (const person of [customer, worker]) {
        for (const column of ['paused_by', 'resume_requested_by', 'resumed_by']) {
          assert.equal((await call(`/rest/v1/service_job_pauses?select=${column}`, person.token)).status, 403);
          assert.equal((await call(`/rest/v1/service_job_pauses?select=id&${column}=not.is.null`, person.token)).status, 403);
        }
        assert.equal((await call('/rest/v1/service_job_pauses?select=*', person.token)).status, 403);
        assert.equal((await call('/rest/v1/service_job_pauses?select=id,category,prior_stage', person.token)).status, 200);
        const write = await call('/rest/v1/service_job_pauses', person.token, { method: 'POST', body: JSON.stringify({ job_id: job, category: 'ordinary_interruption', prior_stage: 'working', paused_by: person.id, paused_from_version: 1 }) });
        assert.equal(write.status, 403);
        assert.equal((await call(`/rest/v1/service_job_pauses?job_id=eq.${job}`, person.token, { method: 'PATCH', body: JSON.stringify({ category: 'safety_concern' }) })).status, 403);
        assert.equal((await call(`/rest/v1/service_job_pauses?job_id=eq.${job}`, person.token, { method: 'DELETE' })).status, 403);
      }
      for (const table of ['service_jobs', 'service_submissions', 'service_job_events', 'service_scope_changes', 'service_job_reports']) {
        for (const person of [customer, worker]) {
          assert.equal((await call(`/rest/v1/${table}?select=*`, person.token)).status, 403, `${table} must refuse an unrestricted column list`);
        }
      }

      assert.deepEqual((await failure(await command('consent_service_resume', customer.token, { p_job_id: job, p_version: 2 }))), [400, '22023', 'invalid transition']);
      assert.equal((await command('consent_service_resume', worker.token, { p_job_id: job, p_version: 2 })).status, 403);
      assert.equal((await command('request_service_resume', customer.token, { p_job_id: job, p_version: 2 })).status, 403);
      assert.equal((await command('request_service_resume', foreignWorker.token, { p_job_id: job, p_version: 2 })).status, 403);
      const stale = await failure(await command('request_service_resume', worker.token, { p_job_id: job, p_version: 1 }));
      assert.deepEqual(stale, [409, '40001', 'stale job']);
      const requested = await command('request_service_resume', worker.token, { p_job_id: job, p_version: 2 });
      assert.equal(requested.status, 200);
      assert.equal(await requested.json(), 3);
      assert.equal(stage(), 'paused:3');
      const waiting = await (await command('customer_pauses', customer.token, {})).json();
      assert.equal(waiting[0].resume_requested, true);

      assert.equal((await command('consent_service_resume', otherCustomer.token, { p_job_id: job, p_version: 3 })).status, 403);
      const earlier = await failure(await command('consent_service_resume', customer.token, { p_job_id: job, p_version: 2 }));
      assert.deepEqual(earlier, [409, '40001', 'stale job']);
      assert.equal(stage(), 'paused:3');

      const agreed = await command('consent_service_resume', customer.token, { p_job_id: job, p_version: 3 });
      assert.equal(agreed.status, 200);
      assert.equal(await agreed.json(), 4);
      assert.equal(stage(), 'working:4');
      assert.equal(await (await command('consent_service_resume', customer.token, { p_job_id: job, p_version: 3 })).json(), 4);
      assert.equal(query(`select count(*) from public.service_job_events where job_id='${job}' and event in ('paused','resume_requested','resumed');`).trim(), '3');
      assert.deepEqual(await (await command('customer_pauses', customer.token, {})).json(), []);

      const safety = await command('pause_service_job', worker.token, { p_job_id: job, p_version: 4, p_category: 'safety_concern' });
      assert.equal(await safety.json(), 5);
      assert.deepEqual(await failure(await command('request_service_resume', worker.token, { p_job_id: job, p_version: 5 })), [400, '22023', 'invalid transition']);
      assert.deepEqual(await failure(await command('consent_service_resume', customer.token, { p_job_id: job, p_version: 5 })), [400, '22023', 'invalid transition']);
      assert.equal(stage(), 'paused:5');
      assert.equal(query(`select count(*) from public.service_job_pauses where job_id='${job}' and resumed_at is null and category='safety_concern';`).trim(), '1');
    } finally {
      if (fixtures) query(`delete from public.service_job_pauses where job_id in ('${job}','${job2}'); delete from public.service_job_events where job_id in ('${job}','${job2}'); delete from public.service_jobs where id in ('${job}','${job2}'); delete from public.service_invitations where id in ('${invitation}','${invitation2}'); delete from public.service_quotes where id in ('${quote}','${quote2}'); delete from public.notifications where request_id in (select id from public.service_requests where id in ('${request}','${request2}')); delete from public.service_requests where id in ('${request}','${request2}');`);
      for (const account of accounts) {
        const id = typeof account === 'string' ? account : account.id;
        query(`delete from nestscout_private.worker_dispatch_eligibility where user_id='${id}'; delete from public.worker_access_grants where user_id='${id}';`);
        const removed = await fetch(`${origin}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });
        assert.equal(removed.status, 200, 'Local test account cleanup failed');
      }
    }
  });
});

test('resume consent, safety escalation and duplicate consent serialize at the job', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(ids.length, 1);
    assert.match(ids[0], /^[a-f0-9]{12,64}$/);
    const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
    const run = sql => new Promise((resolve, reject) => {
      const child = spawn('docker', args);
      let errors = '';
      child.stderr.on('data', chunk => { errors += chunk; });
      child.stdout.resume();
      child.on('error', reject);
      child.on('close', code => resolve({ code, errors }));
      child.stdin.end(sql);
    });
    const [customer, worker, ...rest] = Array.from({ length: 14 }, () => randomUUID());
    const jobs = [0, 1, 2].map(index => ({ request: rest[index * 4], quote: rest[index * 4 + 1], invitation: rest[index * 4 + 2], job: rest[index * 4 + 3] }));
    const keys = Array.from({ length: 3 }, () => randomUUID());
    let created = false;
    try {
      query(`insert into auth.users (id,aud,role) values ('${customer}','authenticated','authenticated'),('${worker}','authenticated','authenticated');`);
      created = true;
      query(`insert into public.worker_access_grants (user_id) values ('${worker}'); insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values ('${worker}','local_fixture',true);`);
      jobs.forEach((item, index) => {
        query(`insert into public.service_requests (id,owner_id,submission_key,description) values ('${item.request}','${customer}','${keys[index]}','Pause race ${index}'); insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by) values ('${item.quote}','${item.request}',1,'Pause race',100,'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),'${customer}'); insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at,state) values ('${item.invitation}','${item.request}','${item.quote}','${worker}',clock_timestamp()+interval '1 hour','accepted'); insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version) values ('${item.job}','${item.request}','${item.quote}','${item.invitation}','${worker}','paused',3); insert into public.service_job_pauses (job_id,category,prior_stage,paused_by,paused_from_version,resume_requested_by,resume_requested_from_version,resume_requested_at) values ('${item.job}','ordinary_interruption','working','${worker}',1,'${worker}',2,clock_timestamp());`);
      });
      const auth = actor => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${actor}","role":"authenticated"}', true);`;
      const race = async (firstSql, secondSql) => {
        const barrier = barrierKey();
        const first = run(`begin; ${firstSql} ${holdBarrier(barrier)} commit;`);
        await waitForBarrier(query, barrier);
        const started = Date.now();
        const second = run(`begin; ${secondSql} commit;`).then(result => ({ ...result, elapsed: Date.now() - started }));
        const [winner, loser] = await Promise.all([first, second]);
        return { winner, loser };
      };

      const consentFirst = await race(`${auth(customer)} select public.consent_service_resume('${jobs[0].job}',3);`, `${auth(worker)} select public.pause_service_job('${jobs[0].job}',3,'safety_concern');`);
      assert.equal(consentFirst.winner.code, 0);
      assert.notEqual(consentFirst.loser.code, 0);
      assert.match(consentFirst.loser.errors, /stale job/);
      assert.ok(consentFirst.loser.elapsed >= 1500, 'The escalation must wait for the consent transaction');
      assert.equal(query(`select stage || ':' || version from public.service_jobs where id='${jobs[0].job}';`).trim(), 'working:4');
      assert.equal(query(`select count(*) from public.service_job_pauses where job_id='${jobs[0].job}' and category='safety_concern';`).trim(), '0');

      const escalationFirst = await race(`${auth(worker)} select public.pause_service_job('${jobs[1].job}',3,'safety_concern');`, `${auth(customer)} select public.consent_service_resume('${jobs[1].job}',3);`);
      assert.equal(escalationFirst.winner.code, 0);
      assert.notEqual(escalationFirst.loser.code, 0);
      assert.match(escalationFirst.loser.errors, /stale job/);
      assert.ok(escalationFirst.loser.elapsed >= 1500, 'The consent must wait for the escalation transaction');
      assert.equal(query(`select stage || ':' || version from public.service_jobs where id='${jobs[1].job}';`).trim(), 'paused:4');
      assert.equal(query(`select count(*) from public.service_job_pauses where job_id='${jobs[1].job}' and category='safety_concern' and resumed_at is null;`).trim(), '1');

      const duplicate = await race(`${auth(customer)} select public.consent_service_resume('${jobs[2].job}',3);`, `${auth(customer)} select public.consent_service_resume('${jobs[2].job}',3);`);
      assert.equal(duplicate.winner.code, 0);
      assert.equal(duplicate.loser.code, 0);
      assert.ok(duplicate.loser.elapsed >= 1500, 'The duplicate consent must wait for the first transaction');
      assert.equal(query(`select stage || ':' || version from public.service_jobs where id='${jobs[2].job}';`).trim(), 'working:4');
      assert.equal(query(`select count(*) from public.service_job_events where job_id='${jobs[2].job}' and event='resumed';`).trim(), '1');
    } finally {
      if (created) {
        const jobIds = jobs.map(item => `'${item.job}'`).join(',');
        query(`delete from public.service_job_pauses where job_id in (${jobIds}); delete from public.service_job_events where job_id in (${jobIds}); delete from public.service_jobs where id in (${jobIds}); delete from public.service_invitations where id in (${jobs.map(item => `'${item.invitation}'`).join(',')}); delete from public.service_quotes where id in (${jobs.map(item => `'${item.quote}'`).join(',')}); delete from public.notifications where request_id in (select id from public.service_requests where id in (${jobs.map(item => `'${item.request}'`).join(',')})); delete from public.service_requests where id in (${jobs.map(item => `'${item.request}'`).join(',')}); delete from nestscout_private.worker_dispatch_eligibility where user_id='${worker}'; delete from public.worker_access_grants where user_id='${worker}'; delete from auth.users where id in ('${customer}','${worker}');`);
      }
    }
  });
});

function knowledgeId(prefix) {
  return `${prefix}-${randomUUID().replace(/\d/g, digit => 'ghijklmnop'[digit])}`;
}

function knowledgeFixture(id, overrides = {}) {
  return { ...knowledgeSources.find(item => item.source_id === 'product.privacy'), source_id: id, title: 'Isolated synthetic integration fixture', content: 'Chỉ là fixture kiểm thử; không phải chính sách hay dữ liệu nghiệp vụ.', ...overrides };
}

test('real Auth JWT and PostgREST enforce source ownership, publication and write denial', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const verified = runtime.verify();
    const status = runtime.status();
    assert.equal(status.identity.id, verified.id);
    const database = localKnowledgeDatabase();
    const origin = verified.endpoints['rest.http'].url.replace(/\/$/, '');
    const accounts = [];
    const sourceId = knowledgeId('fixture.rest');
    const pricedSourceId = knowledgeId('cleaning.price-boundary');
    const rpc = (token, name, body) => fetch(`${origin}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: status.env.ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    try {
      for (let index = 0; index < 2; index++) {
        const email = `${randomUUID()}@example.invalid`;
        const password = randomUUID();
        const created = await fetch(`${origin}/auth/v1/admin/users`, {
          method: 'POST', headers: { apikey: status.env.SERVICE_ROLE_KEY, authorization: `Bearer ${status.env.SERVICE_ROLE_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ email, password, email_confirm: true }), signal: AbortSignal.timeout(10000),
        });
        assert.equal(created.status, 200);
        const account = await created.json();
        accounts.push({ id: account.id, token: null });
        const login = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
          method: 'POST', headers: { apikey: status.env.ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(10000),
        });
        assert.equal(login.status, 200);
        accounts[index].token = (await login.json()).access_token;
      }
      const source = knowledgeFixture(sourceId, { visibility: 'owner', owner_id: accounts[0].id });
      const originalPricedSource = knowledgeSources.find(item => item.source_id === 'cleaning.desk-surface');
      const pricedSource = { ...originalPricedSource, source_id: pricedSourceId, case_data: { ...originalPricedSource.case_data, case_id: pricedSourceId } };
      database.query(`begin; ${knowledgeSeedSql(await knowledgeSnapshot([source, pricedSource]))} commit;`);
      const sourcePath = `${origin}/rest/v1/kael_knowledge_sources?source_id=eq.${pricedSourceId}`;
      const userHeaders = { apikey: status.env.ANON_KEY, authorization: `Bearer ${accounts[0].token}` };
      for (const select of ['source', 'source->case_data->price_prior', '*']) {
        const denied = await fetch(`${sourcePath}&select=${encodeURIComponent(select)}`, { headers: userHeaders, signal: AbortSignal.timeout(10000) });
        assert.equal(denied.status, 403, `${select}: ordinary authenticated clients cannot read numeric priors`);
        await denied.body?.cancel();
      }
      const publicRead = await fetch(`${sourcePath}&select=source_id,public_source`, { headers: userHeaders, signal: AbortSignal.timeout(10000) });
      assert.equal(publicRead.status, 200);
      const publicRows = await publicRead.json();
      assert.equal(publicRows[0].public_source.case_data.case_id, pricedSourceId);
      assert.equal(publicRows[0].public_source.case_data.price_prior, null);
      assert.ok(!JSON.stringify(publicRows).includes('min_vnd'));
      const pricedLookup = await rpc(accounts[0].token, 'kael_knowledge_search', { p_query: '', p_limit: 1, p_source_id: pricedSourceId });
      assert.equal(pricedLookup.status, 200);
      const pricedResult = await pricedLookup.json();
      assert.equal(pricedResult.items[0].case_data.case_id, pricedSourceId);
      assert.equal(pricedResult.items[0].case_data.price_prior, null);
      assert.ok(!JSON.stringify(pricedResult).includes('min_vnd'));
      const forgedPricingFlag = await rpc(accounts[0].token, 'kael_knowledge_search', { p_query: '', p_limit: 1, p_source_id: pricedSourceId, p_include_prices: true });
      assert.notEqual(forgedPricingFlag.status, 200, 'clients cannot enable experimental pricing through RPC arguments');
      await forgedPricingFlag.body?.cancel();
      const query = { p_query: '', p_limit: 1, p_source_id: sourceId };
      const owner = await rpc(accounts[0].token, 'kael_knowledge_search', query);
      assert.equal(owner.status, 200);
      assert.equal((await owner.json()).items[0].source_id, sourceId);
      const other = await rpc(accounts[1].token, 'kael_knowledge_search', query);
      assert.equal(other.status, 200);
      assert.deepEqual((await other.json()).items, []);
      const anonymous = await rpc(status.env.ANON_KEY, 'kael_knowledge_search', query);
      assert.notEqual(anonymous.status, 200);
      await anonymous.body?.cancel();
      const write = await fetch(`${origin}/rest/v1/kael_knowledge_sources?source_id=eq.${sourceId}`, {
        method: 'PATCH', headers: { apikey: status.env.ANON_KEY, authorization: `Bearer ${accounts[0].token}`, 'content-type': 'application/json' }, body: JSON.stringify({ publication: 'published' }), signal: AbortSignal.timeout(10000),
      });
      assert.equal(write.status, 403);
      await write.body?.cancel();
      const withdrawn = { ...source, revision: 2, supersedes_revision: 1, publication: 'withdrawn' };
      database.query(`begin; ${knowledgeSeedSql(await knowledgeSnapshot([withdrawn]))} commit;`);
      const after = await rpc(accounts[0].token, 'kael_knowledge_search', query);
      assert.equal(after.status, 200);
      assert.deepEqual((await after.json()).items, []);
      const forgedServiceToken = await rpc(status.env.SERVICE_ROLE_KEY, 'kael_knowledge_search', query);
      assert.notEqual(forgedServiceToken.status, 200, 'server token is not a user-query bypass');
      await forgedServiceToken.body?.cancel();
    } finally {
      database.query(`delete from public.kael_knowledge_sources where source_id in (${sqlLiteral(sourceId)}, ${sqlLiteral(pricedSourceId)});`);
      for (const account of accounts) {
        assert.match(account.id, /^[a-f0-9-]{36}$/);
        database.query(`delete from auth.users where id = ${sqlLiteral(account.id)}::uuid;`);
      }
    }
  });
});

test('provenance revisions bootstrap fresh SQL sources and improve paraphrases without exposing unapproved policies', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const database = localKnowledgeDatabase();
    const id = knowledgeId('fixture.provenance');
    const actor = randomUUID();
    const revisions = (await knowledgeSeedSnapshot()).filter(source => source.source_id === 'product.provenance').map(source => ({ ...source, source_id: id }));
    const seed = knowledgeSeedSql(revisions);
    const queries = ['Dữ liệu mô phỏng có tương đương chứng từ giao dịch không?', 'Nguồn agent tạo có phải hồ sơ giao dịch thật không?', 'Thông tin từ mã nguồn đã được phê duyệt kinh doanh chưa?', 'Biểu phí giao dịch mã ZR4821'];
    const output = database.query(`begin;
insert into auth.users (id, aud, role) values (${sqlLiteral(actor)}, 'authenticated', 'authenticated');
${seed}
${seed}
${knowledgeSeedSql(revisions.slice(0, -1))}
select jsonb_build_object('versions', (select jsonb_agg(jsonb_build_object('revision', revision, 'current', is_current) order by revision) from public.kael_knowledge_sources where source_id = ${sqlLiteral(id)}));
set local role authenticated;
select set_config('request.jwt.claims', ${sqlLiteral(JSON.stringify({ sub: actor, role: 'authenticated', is_anonymous: false }))}, true) is not null;
select jsonb_build_object('queries', (select jsonb_agg(public.kael_knowledge_search(value, 5, null)) from jsonb_array_elements_text(${sqlLiteral(JSON.stringify(queries))}::jsonb)));
rollback;`);
    const measured = output.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.deepEqual(measured[0].versions, [{ revision: 1, current: false }, { revision: 2, current: false }, { revision: 3, current: true }]);
    for (const result of measured[1].queries.slice(0, -1)) {
      assert.equal(result.status, 'matched');
      const item = result.items.find(item => item.source_id === id);
      assert.ok(item);
      assert.equal(item.source_revision, 3);
      assert.equal(item.provenance, 'repository_contract');
      assert.equal(item.corpus_version, 'kael-vi-2026-11-05-v3');
      assert.equal(item.citation_ref, `kael:${id}@3#${item.content_hash}`);
      assert.ok(result.items.every(item => !item.source_id.startsWith('policy.')));
    }
    assert.equal(measured[1].queries.at(-1).status, 'no_reliable_match');
    assert.deepEqual(measured[1].queries.at(-1).items, []);
  });
});

test('concurrent ingestion serializes identical revisions and never resurrects a withdrawn version', { timeout: 120000 }, async () => {
  await withLocalLock(async () => {
    const database = localKnowledgeDatabase();
    const id = knowledgeId('fixture.race');
    const source = knowledgeFixture(id);
    const snapshot = await knowledgeSnapshot([source]);
    const seed = knowledgeSeedSql(snapshot);
    const barrier = Number.parseInt(randomUUID().slice(0, 7), 16);
    let first;
    let second;
    try {
      first = database.concurrentTransaction(`${seed} select pg_advisory_xact_lock(161908, ${barrier});`);
      const deadline = Date.now() + 15000;
      let acquired = false;
      while (Date.now() < deadline) {
        acquired = database.query(`select pg_try_advisory_lock(161908, ${barrier});`).trim() === 'f';
        if (acquired) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.ok(acquired, 'first writer reached barrier after holding source lock');
      second = database.concurrentTransaction(seed);
      assert.ok(Number(database.query(`select count(*) from pg_stat_activity where wait_event = 'advisory' and query like ${sqlLiteral(`%${id}%`)};`).trim()) >= 1, 'competing ingestion actually waits on the first source transaction');
      first.commit();
      await first.done;
      second.commit();
      await second.done;
      assert.equal(database.query(`select count(*) from public.kael_knowledge_sources where source_id = ${sqlLiteral(id)};`).trim(), '1');
      const withdrawn = await knowledgeSnapshot([{ ...source, revision: 2, supersedes_revision: 1, publication: 'withdrawn' }]);
      database.query(`begin; ${knowledgeSeedSql(withdrawn)} commit;`);
      database.query(`begin; ${seed} commit;`);
      assert.equal(database.query(`select publication || ':' || revision from public.kael_knowledge_sources where source_id = ${sqlLiteral(id)} and is_current;`).trim(), 'withdrawn:2');
    } finally {
      first?.rollback();
      second?.rollback();
      await Promise.allSettled([first?.done, second?.done].filter(Boolean));
      database.query(`delete from public.kael_knowledge_sources where source_id = ${sqlLiteral(id)};`);
    }
  });
});

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const end = result => result.events.at(-1);
const approvalOf = result => result.events.find(event => event.type === 'approval_required')?.approval;
const conversationOf = result => result.events[0].conversation_id;
const outcomes = result => result.events.filter(event => event.type === 'tool_completed').map(event => `${event.tool}:${event.outcome}`);

function draftSteps({ missing = false, submit = true } = {}) {
  return [
    { tools: [call('task_create', { title: 'Synthetic local service request', kind: 'service_request', status: 'running', note: '' })] },
    request => ({ tools: [call('service_request_draft', {
      task_id: lastToolResults(request)[0].task.id, description: 'Synthetic local repair',
      location: missing ? '' : 'Synthetic local location', preferred_time: 'Synthetic local time', service_id: '', missing: missing ? ['location'] : [],
    })] }),
    ...(submit ? [request => ({ tools: [call('service_request_submit', { task_id: lastToolResults(request)[0].task.id })] })] : []),
    { text: [missing ? 'Please provide a location.' : 'Prepared, not submitted.'] },
  ];
}

test('owned local Kael gateway uses authentic Auth sessions and real PostgreSQL; AI is scripted only in tests', { timeout: 300000 }, async t => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url;
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    assert.ok(publicKey?.startsWith('sb_publishable_'));
    assert.ok(serviceKey?.startsWith('eyJ'));
    const worker = await fetch(`${origin}/functions/v1/kael`, { method: 'POST', headers: { apikey: publicKey, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
    kaelEdge.assertHealthy();
    assert.notEqual(worker.status, 404, 'The supervised Kael Edge worker is not registered for this stack.');
    const containers = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(containers.length, 1);
    assert.match(containers[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    const env = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey };
    const accounts = [];
    const traces = {};
    const initialUsers = query('select count(*) from auth.users;');
    const request = (route, token, body, admin = false) => fetch(`${origin}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const rpc = async (user, name, body = {}) => {
      const response = await request(`/rest/v1/rpc/${name}`, user.token, body);
      assert.equal(response.status, 200, `RPC ${name} must succeed`);
      return response.json();
    };
    const newUser = async ({ consent = true } = {}) => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, 'Supported local admin provisioning must succeed without SMS');
      const account = await created.json();
      assert.match(account.id, uuid);
      const user = { id: account.id, token: null };
      accounts.push(user);
      if (consent) query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values ('${account.id}', 'ai_sharing', true, '2026-11-09');`);
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, 'Supported local password session must succeed');
      const session = await login.json();
      user.token = session.access_token;
      const claims = JSON.parse(Buffer.from(user.token.split('.')[1], 'base64url').toString());
      assert.equal(claims.sub, user.id);
      assert.equal(claims.role, 'authenticated');
      assert.ok(claims.exp > Date.now() / 1000);
      const verified = await request('/auth/v1/user', user.token);
      assert.equal(verified.status, 200, 'Real Auth verifies its own signed JWT');
      assert.equal((await verified.json()).id, user.id);
      return user;
    };
    const send = async (handle, user, action = { type: 'message', text: 'Synthetic local message' }, conversation = null, mode = 'client', requestId = randomUUID()) => {
      const body = { request_id: requestId, conversation_id: conversation, mode, action };
      const response = await handle(new Request(`${origin}/functions/v1/kael`, {
        method: 'POST', headers: { ...(user ? { authorization: `Bearer ${user.token}` } : {}), apikey: publicKey, 'content-type': 'application/json' }, body: JSON.stringify(body),
      }));
      if (!response.headers.get('content-type')?.startsWith('application/x-ndjson')) return { status: response.status, error: await response.json(), events: [] };
      const raw = await response.text();
      const events = raw.trim().split('\n').map(line => parseKaelEvent(line));
      const sequence = createKaelSequence();
      assert.ok(events.length >= 2);
      for (const event of events) {
        assert.ok(event, 'Real gateway events must satisfy the recovered mobile parser');
        assert.equal(sequence(event), 'accept');
      }
      assert.ok(['run_completed', 'run_failed'].includes(events.at(-1).type));
      assert.ok(events.every(event => event.run_id === events[0].run_id));
      assert.deepEqual(events.map(event => event.seq), events.map((_, index) => index + 1));
      return { status: response.status, events, raw, requestId };
    };
    const gateway = (steps, { effects = false, fetcher = fetch } = {}) => {
      const provider = scriptedProvider('anthropic', steps);
      return { provider, handle: createKaelHandler({ env: { ...env, ...(effects ? { KAEL_ENABLED_EFFECTS: 'service_request_submit' } : {}) }, providers: () => [provider], fetcher, log: () => {} }) };
    };
    const decision = (type, approval) => ({ type, approval_id: approval.id, fingerprint: approval.fingerprint });
    const countEffects = user => Number(query(`select count(*) from public.service_requests where owner_id='${user.id}';`));
    try {
      await t.test('real Edge Function rejects guests and invalid JWTs and honestly persists provider unavailability', async () => {
        const user = await newUser();
        const unarmed = await fetch(`${origin}/functions/v1/kael-vision-canary`, { method: 'POST',
          headers: { apikey: publicKey, authorization: `Bearer ${user.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ request_id: randomUUID(), conversation_id: null, mode: 'client', action: { type: 'message', text: 'test' } }) });
        assert.equal(unarmed.status, 503);
        const edge = req => fetch(req);
        assert.equal((await send(edge, null)).status, 401);
        assert.equal((await send(edge, { token: 'invalid-token-aaaaaaaaaaaaaaaaaaaa' })).status, 401);
        const result = await send(edge, user);
        assert.equal(result.status, 200);
        assert.equal(end(result).type, 'run_failed');
        assert.equal(end(result).code, 'provider_unavailable');
        assert.equal(query(`select status from public.kael_runs where id='${result.events[0].run_id}';`), 'failed');
        traces.edgeUnavailable = result.events;
        const readiness = await fetch(`${origin}/functions/v1/kael`, { headers: {
          apikey: publicKey, authorization: `Bearer ${user.token}`, 'x-kael-readiness': '1',
        } });
        assert.equal(readiness.status, 503);
        const report = await readiness.json();
        assert.equal(report.database, 'verified');
        assert.equal(report.deepseek, 'credential_missing');
        assert.equal(report.anthropic, 'credential_missing');
        assert.equal(report.web_search, 'requires PERPLEXITY_API_KEY and KAEL_WEB_SEARCH=enabled');
        assert.equal(report.effects, 'none');
        assert.equal(report.readiness_scope, 'configuration_only');
        assert.equal(report.provider_probe, 'not_run');
        assert.ok(!JSON.stringify(report).includes(serviceKey));
      });
      await t.test('a real local Edge worker streams a provider fixture and preserves exact Markdown in history', async () => {
        const owner = await newUser();
        const other = await newUser();
        const slug = `kael-fixture-${randomUUID().slice(0, 8)}`;
        const directory = path.join(root, 'supabase', 'functions', slug);
        const entry = path.join(directory, 'index.ts');
        const reply = '    const dấu = 1 < 2;\n\n**An toàn**  \n';
        const providerFrames = [
          { model: 'deepseek-flash', choices: [{ delta: { content: reply }, finish_reason: null }] },
          { model: 'deepseek-flash', choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 6 } },
        ].map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n';
        const wasm = readFileSync(path.join(root, 'supabase', 'functions', 'kael', 'edge_vision.wasm')).toString('base64');
        const fixture = [
          "import { createKaelHost } from '../../../services/kael-core/src/gateway.ts';",
          "const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';",
          "const api = new URL(supabaseUrl);",
          "if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', 'host.supabase.internal', 'host.docker.internal'].includes(api.hostname)) throw new Error('Local fixture only');",
          "const env = { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'), SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), DEEPSEEK_API_KEY: 'fixture-no-provider-secret' };",
          `const load = async () => Uint8Array.from(atob('${wasm}'), value => value.charCodeAt(0));`,
          'const kael = createKaelHost(load, { fetcher: (url, init) => {',
          "  if (new URL(url).origin === api.origin) return fetch(url, init);",
          "  if (url !== 'https://api.deepseek.com/chat/completions' || new Headers(init.headers).get('authorization') !== 'Bearer fixture-no-provider-secret') throw new Error('Fixture denied outbound request');",
          `  return Promise.resolve(new Response(${JSON.stringify(providerFrames)}, { headers: { 'content-type': 'text/event-stream' } }));`,
          '} });',
          "Deno.serve(request => kael.serve('gateway', request, env));",
          '',
        ].join('\n');
        mkdirSync(directory);
        try {
          writeFileSync(entry, fixture, { flag: 'wx' });
          const handle = req => fetch(new Request(`${origin}/functions/v1/${slug}`, req));
          const result = await send(handle, owner);
          assert.equal(result.status, 200);
          assert.equal(end(result).type, 'run_completed');
          assert.equal(end(result).text, reply);
          const snapshot = parseKaelConversationSnapshot(await rpc(owner, 'kael_conversation_state', { p_mode: 'client' }));
          assert.equal(snapshot.messages.at(-1).text, reply);
          const otherSnapshot = parseKaelConversationSnapshot(await rpc(other, 'kael_conversation_state', { p_mode: 'client' }));
          assert.deepEqual(otherSnapshot.messages, []);
          assert.equal(countEffects(owner), 0);
        } finally {
          rmSync(entry, { force: true });
          rmdirSync(directory);
        }
      });
      await t.test('a real local Edge worker uploads a normalized private image for an authenticated Customer', async () => {
        const owner = await newUser();
        const other = await newUser();
        const slug = `kael-media-fixture-${randomUUID().slice(0, 8)}`;
        const directory = path.join(root, 'supabase', 'functions', slug);
        const entry = path.join(directory, 'index.ts');
        const wasm = readFileSync(path.join(root, 'supabase', 'functions', 'kael', 'edge_vision.wasm')).toString('base64');
        const canarySession = randomUUID();
        const checkedAt = Math.floor(Date.now() / 1000);
        const frames = [
          { type: 'message_start', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Đây là phản hồi kiểm thử.' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
          { type: 'message_stop' },
        ].map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('');
        const fixture = [
          "import { createKaelHost } from '../../../services/kael-core/src/gateway.ts';",
          "const url = Deno.env.get('SUPABASE_URL') ?? '';",
          "if (new URL(url).protocol !== 'http:' || !['127.0.0.1', 'localhost', 'host.supabase.internal', 'host.docker.internal'].includes(new URL(url).hostname)) throw new Error('Local fixture only');",
          "const env = { SUPABASE_URL: url, SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'), SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), ANTHROPIC_API_KEY: 'fixture-no-provider-secret', KAEL_ANTHROPIC_MODEL: 'claude-haiku-5-5' };",
          `const load = async () => Uint8Array.from(atob('${wasm}'), value => value.charCodeAt(0));`,
          `const vision = { user: '${owner.id}', inference: { session: '${canarySession}', signingKey: '07'.repeat(32), checkedAt: ${checkedAt} } };`,
          'const fetcher = (target, init) => {',
          "  if (new URL(target).origin === new URL(url).origin) return fetch(target, init);",
          "  const count = target === 'https://api.anthropic.com/v1/messages/count_tokens';",
          "  if ((!count && target !== 'https://api.anthropic.com/v1/messages') || new Headers(init.headers).get('x-api-key') !== 'fixture-no-provider-secret') throw new Error('Fixture denied outbound request');",
          "  const body = JSON.parse(init.body); if (body.model !== 'claude-haiku-5-5' || !body.messages.some(message => Array.isArray(message.content) && message.content.some(block => block.type === 'image' && block.source?.media_type === 'image/png'))) throw new Error('Image request missing');",
          "  if (count) return Promise.resolve(Response.json({ input_tokens: 1 }));",
          "  if (body.max_tokens !== 2048 || body.output_config?.effort !== 'low' || body.thinking?.type !== 'disabled') throw new Error('Unbounded Vision request');",
          `  return Promise.resolve(new Response(${JSON.stringify(frames)}, { headers: { 'content-type': 'text/event-stream' } }));`,
          '};',
          'const kael = createKaelHost(load, { fetcher });',
          "Deno.serve(req => req.headers.get('x-fixture-path') === '1' ? Response.json({ path: new URL(req.url).pathname }) : kael.serve('gateway', req, env, { vision }));",
          '',
        ].join('\n');
        const crc = data => { let value = 0xffffffff; for (const byte of data) { value ^= byte; for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); } return (value ^ 0xffffffff) >>> 0; };
        const chunk = (type, data) => { const name = Buffer.from(type), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([name, data]))); return Buffer.concat([size, name, data, sum]); };
        const header = Buffer.alloc(13); header.writeUInt32BE(2, 0); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 2;
        const image = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('tEXt', Buffer.from('fixture\0private-test-metadata')),
          chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0]))), chunk('IEND', Buffer.alloc(0))]);
        const requestId = randomUUID();
        let objectPath;
        const upload = (user, bytes = image, mime = 'image/png') => fetch(`${origin}/functions/v1/${slug}`, { method: 'POST',
          headers: { apikey: publicKey, authorization: `Bearer ${user.token}`, 'x-kael-operation': 'media-upload', 'x-kael-request-id': requestId,
            'x-kael-mode': 'client', 'content-type': mime }, body: bytes, signal: AbortSignal.timeout(30000) });
        mkdirSync(directory);
        try {
          query(`insert into nestscout_private.kael_vision_canary_sessions (id, signing_key, expires_at) values ('${canarySession}', decode(repeat('07', 32), 'hex'), clock_timestamp() + interval '10 minutes');`);
          writeFileSync(entry, fixture, { flag: 'wx' });
          const pathProbe = await fetch(`${origin}/functions/v1/${slug}`, { headers: { apikey: publicKey, authorization: `Bearer ${owner.token}`, 'x-fixture-path': '1' } });
          assert.equal((await pathProbe.json()).path, `/${slug}`);
          assert.equal((await upload(other)).status, 403);
          assert.equal((await upload(owner, image, 'image/jpeg')).status, 400);
          const uploaded = await upload(owner);
          assert.equal(uploaded.status, 200);
          const media = await uploaded.json();
          assert.match(media.id, uuid);
          assert.equal(media.width, 2);
          assert.equal(media.height, 2);
          objectPath = `${owner.id}/${media.id}.png`;
          assert.equal((await upload(owner)).status, 200);
          const stored = await fetch(`${origin}/storage/v1/object/authenticated/kael-media/${objectPath}`, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
          assert.equal(stored.status, 200);
          const bytes = Buffer.from(await stored.arrayBuffer());
          assert.equal(bytes.includes(Buffer.from('private-test-metadata')), false);
          assert.equal(query(`select count(*) from public.kael_media where owner_id='${owner.id}' and id='${media.id}' and state='uploaded';`), '1');
          const denied = await fetch(`${origin}/storage/v1/object/authenticated/kael-media/${objectPath}`, { headers: { apikey: publicKey, authorization: `Bearer ${other.token}` } });
          assert.ok([400, 403, 404].includes(denied.status));
          const edge = req => fetch(new Request(`${origin}/functions/v1/${slug}`, req));
          const action = { type: 'message', text: 'Bạn nhìn thấy gì trong hình này?', media_id: media.id };
          const result = await send(edge, owner, action, null, 'client', requestId);
          assert.equal(result.status, 200);
          assert.equal(end(result).type, 'run_completed');
          assert.equal(end(result).text, 'Đây là phản hồi kiểm thử.');
          const restored = parseKaelConversationSnapshot(await rpc(owner, 'kael_conversation_state', { p_mode: 'client' }));
          assert.equal(restored.messages.at(-2).mediaId, media.id);
          assert.equal(restored.messages.at(-1).text, 'Đây là phản hồi kiểm thử.');
          assert.equal(query(`select calls_used from nestscout_private.kael_vision_canary_sessions where id='${canarySession}';`), '1');
          assert.equal(end(await send(edge, owner, action, null, 'client', requestId)).type, 'run_completed');
          assert.equal(query(`select calls_used from nestscout_private.kael_vision_canary_sessions where id='${canarySession}';`), '1');
          query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values ('${owner.id}', 'ai_sharing', false, '2026-11-09');`);
          assert.equal((await upload(owner)).status, 403);
        } finally {
          query(`delete from nestscout_private.kael_vision_canary_sessions where id='${canarySession}';`);
          if (objectPath) {
            const deleted = await fetch(`${origin}/storage/v1/object/kael-media`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [objectPath] }) });
            assert.equal(deleted.status, 200);
            assert.equal(query(`select count(*) from storage.objects where bucket_id='kael-media' and name='${objectPath}';`), '0');
          }
          rmSync(entry, { force: true });
          rmdirSync(directory);
        }
      });
      await t.test('an account without AI-sharing consent is refused before any provider call', async () => {
        const user = await newUser({ consent: false });
        const g = gateway([{ text: ['Không được gọi.'] }]);
        const refused = await send(g.handle, user);
        assert.equal(refused.status, 403);
        assert.equal(refused.error.error.code, 'consent_required');
        assert.equal(g.provider.requests.length, 0);
        assert.equal(query(`select count(*) from public.kael_runs where owner_id='${user.id}';`), '0');
      });
      await t.test('real JWT roles, RLS and server-only RPC permissions enforce account boundaries', async () => {
        const customer = await newUser();
        const worker = await newUser();
        assert.deepEqual(await rpc(customer, 'kael_actor_capabilities'), { customer: true, worker: false });
        query(`insert into public.worker_access_grants(user_id) values ('${worker.id}');`);
        assert.deepEqual(await rpc(worker, 'kael_actor_capabilities'), { customer: true, worker: false });
        query(`insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values ('${worker.id}','local_fixture',true);`);
        assert.deepEqual(await rpc(worker, 'kael_actor_capabilities'), { customer: true, worker: true });
        const g = gateway([{ text: ['Synthetic ', 'reply.'] }]);
        const first = await send(g.handle, customer);
        assert.equal(end(first).type, 'run_completed');
        const conversation = conversationOf(first);
        const otherRows = await request(`/rest/v1/kael_messages?select=id&conversation_id=eq.${conversation}`, worker.token);
        assert.equal(otherRows.status, 200);
        assert.deepEqual(await otherRows.json(), []);
        assert.equal((await send(g.handle, worker, undefined, conversation)).status, 400);
        const forged = await request('/rest/v1/rpc/kael_start_run', customer.token, { p_actor: customer.id, p_request_id: randomUUID(), p_conversation_id: null, p_mode: 'client', p_user_text: 'Forged' });
        assert.ok([401, 403].includes(forged.status));
        const snapshot = parseKaelConversationSnapshot(await rpc(customer, 'kael_conversation_state', { p_mode: 'client' }));
        assert.ok(snapshot);
        assert.equal(snapshot.conversationId, conversation);
        assert.equal(snapshot.messages.at(-1).text, 'Synthetic reply.');
        assert.equal(snapshot.tasks.length, 0);
        traces.greeting = first.events;
        traces.restored = snapshot;
      });
      await t.test('authenticated users can use the configured DeepSeek primary and Anthropic fallback', async () => {
        const owner = await newUser();
        const other = await newUser();
        const primary = scriptedProvider('deepseek', [
          { error: 'overloaded' },
          { error: 'overloaded' },
          { text: ['DeepSeek primary reply.'] },
        ]);
        const fallback = scriptedProvider('anthropic', [{ text: ['Anthropic fallback reply.'] }]);
        const failures = [];
        const handler = createKaelHandler({
          env: { ...env, DEEPSEEK_API_KEY: 'fixture-deepseek', ANTHROPIC_API_KEY: 'fixture-anthropic',
            KAEL_ANTHROPIC_MODEL: 'claude-sonnet-4-5', KAEL_MODEL_ROUTE: 'deepseek,anthropic' },
          providers: () => [primary, fallback],
          fetcher: async (url, init) => {
            return fetch(url, init);
          },
          log: event => { if (event.event === 'kael_provider_failure') failures.push(event); },
        });
        const fallbackTurn = await send(handler, owner);
        const primaryTurn = await send(handler, other);
        assert.equal(end(fallbackTurn).type, 'run_completed');
        assert.equal(end(fallbackTurn).text, 'Anthropic fallback reply.');
        assert.equal(end(primaryTurn).type, 'run_completed');
        assert.equal(end(primaryTurn).text, 'DeepSeek primary reply.');
        assert.equal(primary.requests.length, 3);
        assert.equal(fallback.requests.length, 1);
        assert.deepEqual(failures.map(failure => [failure.provider, failure.kind, failure.fallback]), [['deepseek', 'overloaded', 0], ['deepseek', 'overloaded', 1]],
          'one bounded retry of the primary precedes the fallback, and a healthy primary is never retried');
        assert.equal(query("select to_regclass('nestscout_private.kael_provider_budgets') is null;"), 't');
      });

      await t.test('opted-in web search passes fixture sources through Kael with real Auth and PostgreSQL', async () => {
        const owner = await newUser();
        const credential = 'fixture-no-provider-secret';
        const source = { title: 'Fixture source', url: 'https://example.invalid/fixture', snippet: 'Fixture search result.' };
        const prompt = 'Find a public source.';
        let searchRequests = 0;
        const fetcher = async (url, init) => {
          if (new URL(url).origin === origin) return fetch(url, init);
          searchRequests++;
          assert.equal(url, 'https://api.perplexity.ai/search');
          assert.equal(init.method, 'POST');
          assert.ok(new Headers(init.headers).get('authorization') === `Bearer ${credential}`, 'Fixture credential did not stay on the search adapter');
          assert.deepEqual(JSON.parse(init.body), { query: prompt, max_results: 5, max_tokens_per_page: 512 });
          return Response.json({ results: [source] });
        };
        const run = (optIn, steps) => {
          const provider = scriptedProvider('anthropic', steps);
          return send(createKaelHandler({
            env: { ...env, PERPLEXITY_API_KEY: credential, KAEL_WEB_SEARCH: optIn },
            providers: () => [provider], fetcher, log: () => {},
          }), owner);
        };
        const disabled = await run('disabled', [request => {
          assert.ok(!request.tools.some(tool => tool.name === 'web_search'));
          return { text: ['Search is disabled.'] };
        }]);
        assert.equal(end(disabled).type, 'run_completed');
        assert.equal(searchRequests, 0);
        const enabled = await run('enabled', [
          request => {
            assert.ok(request.tools.some(tool => tool.name === 'web_search'));
            return { tools: [call('web_search', { query: prompt })] };
          },
          request => {
            const [result] = lastToolResults(request);
            assert.equal(result.outcome, 'succeeded');
            assert.deepEqual(result.results, [{ ...source, date: null, lastUpdated: null }]);
            return { text: [`[Fixture source](${source.url})`] };
          },
        ]);
        assert.equal(end(enabled).type, 'run_completed');
        assert.equal(searchRequests, 1);
        assert.ok(!enabled.raw.includes(credential));
        const snapshot = parseKaelConversationSnapshot(await rpc(owner, 'kael_conversation_state', { p_mode: 'client' }));
        assert.equal(snapshot.conversationId, conversationOf(enabled));
        assert.equal(snapshot.messages.at(-1).text, [
          `[Fixture source](${source.url})`, '', 'Nguồn web đã tra cứu:', `- [Fixture source](${source.url} "kael-web")`,
        ].join(String.fromCharCode(10)), 'The stored reply keeps the searched page as a marked source block');
        const blocked = await run('enabled', [
          request => {
            assert.ok(request.tools.some(tool => tool.name === 'web_search'));
            return { tools: [call('web_search', { query: 'Find YWxpY2VAZXhhbXBsZS5jb20=' })] };
          },
          request => {
            const [result] = lastToolResults(request);
            assert.equal(result.outcome, 'unavailable');
            assert.equal(result.error, 'web_search_sensitive_query');
            return { text: ['Search was refused before it could leave this account.'] };
          },
        ]);
        assert.equal(end(blocked).type, 'run_completed');
        assert.equal(searchRequests, 1);
        assert.equal(countEffects(owner), 0);
        assert.equal(query(`select count(*) from nestscout_private.kael_approvals where owner_id='${owner.id}';`), '0');
      });
      await t.test('memory is explicit, isolated by account and mode, and independent of business state', async () => {
        const owner = await newUser();
        const other = await newUser();
        const attempts = [];
        const logs = [];
        const fixture = 'fixture-provider-credential';
        const englishReply = '**Check the saved decision**';
        const vietnameseReply = '**Phản hồi thử nghiệm**';
        const englishPrompts = new Set(['Tóm tắt quyết định của tôi.', 'Xin chào.', 'không phải ngắn gọn, là chi tiết', 'How do I maintain a tap?']);
        const newHandler = () => createKaelHandler({
          env: { ...env, DEEPSEEK_API_KEY: fixture },
          log: event => logs.push(event),
          fetcher: async (url, init) => {
            if (url.startsWith(origin + '/')) return fetch(url, init);
            assert.equal(url, 'https://api.deepseek.com/chat/completions');
            assert.equal(init.headers.authorization, `Bearer ${fixture}`);
            const request = JSON.parse(init.body);
            attempts.push(request);
            const content = englishPrompts.has(request.messages.at(-1).content) ? englishReply : vietnameseReply;
            const delta = { model: 'deepseek-flash', choices: [{ delta: { content }, finish_reason: null }] };
            const terminal = { model: 'deepseek-flash', choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 21, completion_tokens: 5 } };
            return new Response(`data: ${JSON.stringify(delta)}\n\ndata: ${JSON.stringify(terminal)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
          },
        });
        const manage = (user, action, preference, value, mode = 'client', previous) => rpc(user, 'kael_manage_memory', {
          p_mode: mode, p_action: action, p_preference: preference, p_value: value, p_previous: previous,
        });
        const preferences = user => request('/rest/v1/kael_memory_preferences?select=mode,preference,value,source', user.token).then(response => response.json());
        const message = text => ({ type: 'message', text });
        const sendMessage = (user, text, id, mode) => send(newHandler(), user, message(text), id, mode);
        const oldText = 'Quyết định: dùng kệ màu xanh.';
        const first = await sendMessage(owner, oldText);
        const conversation = conversationOf(first);
        const run = first.events[0].run_id;
        assert.equal(end(first).text, vietnameseReply);
        assert.equal(query(`select status || ':' || input_tokens || ':' || output_tokens from public.kael_runs where id='${run}';`), 'completed:21:5');
        assert.equal(await manage(owner, 'save', 'detail', 'brief'), false, 'memory is off by default');
        assert.equal(await manage(owner, 'enable'), true);
        assert.equal(await manage(owner, 'save', 'detail', 'brief'), true);
        assert.equal(await manage(owner, 'save', 'format', 'steps'), true);
        assert.equal(await manage(owner, 'save', 'language', 'en'), true);
        const rejected = await request('/rest/v1/rpc/kael_manage_memory', owner.token, { p_mode: 'client', p_action: 'save', p_preference: 'detail', p_value: 'sensitive free text' });
        assert.ok(rejected.status >= 400);
        const guest = await request('/rest/v1/rpc/kael_manage_memory', null, { p_mode: 'client', p_action: 'enable' });
        assert.ok([401, 403].includes(guest.status));
        const worker = await request('/rest/v1/rpc/kael_manage_memory', owner.token, { p_mode: 'worker', p_action: 'enable' });
        assert.ok([401, 403].includes(worker.status));
        const forged = await request(`/rest/v1/kael_memory_preferences?select=value&owner_id=eq.${owner.id}`, other.token);
        assert.deepEqual(await forged.json(), []);
        assert.deepEqual(await preferences(other), []);
        query(`insert into public.kael_messages(conversation_id,owner_id,run_id,seq,role,content)
          select '${conversation}','${owner.id}','${run}',i,'user',
          case when i=3 then 'OTP 123456' when i=4 then 'Đính chính: màu xanh lá.' else 'Trao đổi số ' || i end
          from generate_series(3,24) i;`);
        const summarized = await sendMessage(owner, 'Tóm tắt quyết định của tôi.', conversation);
        assert.equal(end(summarized).text, englishReply);
        let sent = attempts.at(-1).messages;
        assert.equal(sent.at(-1).content, 'Tóm tắt quyết định của tôi.');
        assert.ok(sent.length <= 18);
        assert.ok(!sent.slice(1).some(item => item.content === oldText), 'the original decision left the transcript window');
        assert.ok(!sent[0].content.includes(oldText), 'quotes never enter the system message');
        assert.ok(sent[1].content.includes(oldText));
        assert.ok(sent[1].content.includes('Đính chính: màu xanh lá.'));
        assert.ok(!sent[1].content.includes('123456'));
        const forgedSummary = await rpc(other, 'kael_context_summary', { p_conversation_id: conversation, p_mode: 'client', p_before_seq: 20 });
        assert.deepEqual(forgedSummary.items, []);
        const recalled = await sendMessage(owner, 'Xin chào.');
        assert.notEqual(conversationOf(recalled), conversation);
        assert.equal(end(recalled).text, englishReply);
        sent = attempts.at(-1).messages;
        assert.match(sent[0].content, /Reply language: English/);
        assert.doesNotMatch(sent[1].content, /"language"/);
        assert.match(sent[1].content, /"detail","value":"brief"/);
        assert.doesNotMatch(sent[1].content, /"format","value":"steps"|màu xanh/);
        await sendMessage(owner, 'không phải ngắn gọn, là chi tiết', conversationOf(recalled));
        assert.deepEqual((await preferences(owner)).find(item => item.preference === 'detail'), { mode: 'client', preference: 'detail', value: 'detailed', source: 'explicit_chat' });
        assert.equal(await manage(owner, 'correct', 'detail', 'brief', 'client', 'brief'), false, 'stale compare-and-set cannot overwrite a correction');
        const corrected = await sendMessage(owner, 'không phải tiếng Anh, là tiếng Việt', conversationOf(recalled));
        assert.equal(end(corrected).text, vietnameseReply);
        assert.match(attempts.at(-1).messages[0].content, /Reply language: Vietnamese/);
        assert.equal(await manage(owner, 'correct', 'language', 'en', 'client', 'en'), false);
        assert.equal(await manage(owner, 'remove', 'language'), true);
        await sendMessage(owner, 'How do I maintain a tap?');
        assert.match(attempts.at(-1).messages[0].content, /Otherwise match that message’s language/);
        await sendMessage(other, 'Hướng dẫn bảo trì.');
        assert.ok(!attempts.at(-1).messages.some(item => /"detail"|"format"/.test(item.content)));
        query(`insert into public.worker_access_grants(user_id) values ('${owner.id}'); insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values ('${owner.id}','local_fixture',true);`);
        await sendMessage(owner, 'Hướng dẫn bảo trì.', null, 'worker');
        assert.ok(!attempts.at(-1).messages.some(item => /"detail"|"format"/.test(item.content)));
        assert.equal(await manage(owner, 'enable', undefined, undefined, 'worker'), true);
        assert.equal(await manage(owner, 'save', 'detail', 'brief', 'worker'), true);
        const races = await Promise.all([1, 2].map(() => manage(owner, 'correct', 'detail', 'detailed', 'worker', 'brief')));
        assert.deepEqual(races.sort(), [false, true]);
        assert.equal(await manage(owner, 'remove', 'detail'), true);
        assert.equal(await manage(owner, 'disable'), true);
        assert.equal(await manage(owner, 'enable'), true);
        await sendMessage(owner, 'Hướng dẫn bảo trì.');
        assert.deepEqual((await preferences(owner)).filter(item => item.mode === 'client'), []);
        assert.ok(!attempts.at(-1).messages.some(item => /"detail"|"format"/.test(item.content)));
        assert.ok(!JSON.stringify(logs).includes(fixture));
        assert.equal(countEffects(owner), 0);
      });
      await t.test('duplicate request IDs replay the same persisted run without another model call', async () => {
        const user = await newUser();
        const g = gateway([{ text: ['Single persisted reply.'] }]);
        const requestId = randomUUID();
        const first = await send(g.handle, user, undefined, null, 'client', requestId);
        const repeated = await send(g.handle, user, undefined, conversationOf(first), 'client', requestId);
        assert.equal(repeated.events[0].replayed, true);
        assert.equal(repeated.events[0].run_id, first.events[0].run_id);
        assert.equal(end(repeated).text, end(first).text);
        assert.equal(g.provider.requests.length, 1);
        assert.equal(query(`select count(*) from public.kael_runs where owner_id='${user.id}';`), '1');
      });
      await t.test('missing input, legal transitions, tool denials and Worker eligibility use real persistence', async () => {
        const user = await newUser();
        const g = gateway(draftSteps({ missing: true, submit: false }));
        const draft = await send(g.handle, user);
        assert.equal(end(draft).type, 'run_completed');
        assert.equal(draft.events.filter(event => event.type === 'task_updated').at(-1).task.status, 'waiting_for_input');
        assert.equal(approvalOf(draft), undefined);
        assert.equal(countEffects(user), 0);
        const task = draft.events.find(event => event.type === 'task_updated').task;
        const denied = gateway([{ tools: [call('task_update', { task_id: task.id, status: 'completed', note: '' }), call('worker_jobs', {})] }, { text: ['Denied operations did not prevent a reply.'] }]);
        const refused = await send(denied.handle, user, undefined, conversationOf(draft));
        assert.deepEqual(outcomes(refused), ['task_update:denied', 'worker_jobs:denied']);
        const workerGateway = gateway([{ tools: [call('worker_jobs', {})] }, { text: ['No worker data.'] }]);
        const notEligible = await send(workerGateway.handle, user, undefined, null, 'worker');
        assert.deepEqual(outcomes(notEligible), ['worker_jobs:denied']);
        query(`insert into public.worker_access_grants(user_id) values ('${user.id}'); insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values ('${user.id}','local_fixture',true);`);
        const allowed = gateway([{ tools: [call('worker_jobs', {}), call('worker_job_status', { job_id: randomUUID() })] }, { text: ['Only accessible work is shown.'] }]);
        const result = await send(allowed.handle, user, undefined, null, 'worker');
        assert.deepEqual(outcomes(result), ['worker_jobs:succeeded', 'worker_job_status:unavailable']);
        traces.missingInput = draft.events;
      });
      await t.test('explicit approval binds the fingerprint, ordinary text cannot approve, rejection creates no effect', async () => {
        const user = await newUser();
        const g = gateway([...draftSteps(), { text: ['Use the explicit confirmation control.'] }], { effects: true });
        const draft = await send(g.handle, user);
        const approval = approvalOf(draft);
        assert.ok(approval);
        const conversation = conversationOf(draft);
        assert.equal(countEffects(user), 0);
        await send(g.handle, user, { type: 'message', text: 'ok đồng ý làm đi' }, conversation);
        assert.equal(countEffects(user), 0);
        const mismatch = await send(g.handle, user, { ...decision('approve', approval), fingerprint: 'f'.repeat(64) }, conversation);
        assert.equal(end(mismatch).code, 'approval_invalid');
        const rejected = await send(g.handle, user, decision('reject', approval), conversation);
        assert.equal(end(rejected).type, 'run_completed');
        assert.equal(countEffects(user), 0);
        const stale = await send(g.handle, user, decision('approve', approval), conversation);
        assert.equal(end(stale).code, 'approval_invalid');
        traces.approval = draft.events;
        traces.rejected = rejected.events;
      });
      await t.test('expired and changed-draft confirmations cannot execute; disabled effects remain refused', async () => {
        const user = await newUser();
        const g = gateway([...draftSteps(), ...draftSteps()], { effects: true });
        const first = await send(g.handle, user);
        const a = approvalOf(first);
        query(`update nestscout_private.kael_approvals set expires_at=clock_timestamp()-interval '1 second' where id='${a.id}';`);
        assert.equal(end(await send(g.handle, user, decision('approve', a), conversationOf(first))).code, 'approval_invalid');
        const second = await send(g.handle, user);
        const b = approvalOf(second);
        const off = gateway([]);
        assert.equal(end(await send(off.handle, user, decision('approve', b), conversationOf(second))).code, 'approval_invalid');
        query(`update public.kael_tasks set version=version+1 where id='${b.task_id}';`);
        assert.equal(end(await send(g.handle, user, decision('approve', b), conversationOf(second))).code, 'approval_invalid');
        assert.equal(countEffects(user), 0);
      });
      await t.test('approved synthetic submission is verified in SQL and duplicate confirmation cannot duplicate its business effect', async () => {
        const user = await newUser();
        const g = gateway(draftSteps(), { effects: true });
        const draft = await send(g.handle, user);
        const approval = approvalOf(draft);
        const result = await send(g.handle, user, decision('approve', approval), conversationOf(draft));
        assert.ok(outcomes(result).includes('service_request_submit:succeeded'));
        assert.equal(countEffects(user), 1);
        assert.equal(query(`select count(*) from public.service_requests where owner_id='${user.id}' and submission_key='${approval.id}';`), '1');
        assert.equal(query(`select status from public.kael_tasks where id='${approval.task_id}';`), 'completed');
        const duplicate = await send(g.handle, user, decision('approve', approval), conversationOf(draft));
        assert.equal(countEffects(user), 1);
        assert.ok(!outcomes(duplicate).includes('service_request_submit:succeeded'));
        traces.submitted = result.events;
      });
      await t.test('lost submission response reconciles the original key and blocks account-wide new submissions', async () => {
        const user = await newUser();
        let loseResponse = true;
        const fetcher = async (url, init) => {
          const response = await fetch(url, init);
          if (loseResponse && new URL(url).pathname === '/rest/v1/rpc/submit_service_request') {
            loseResponse = false;
            assert.equal(response.status, 200);
            await response.arrayBuffer();
            throw new Error('Synthetic loss after the real local transaction committed');
          }
          return response;
        };
        const g = gateway([...draftSteps(), ...draftSteps()], { effects: true, fetcher });
        const draft = await send(g.handle, user);
        const approval = approvalOf(draft);
        const uncertain = await send(g.handle, user, decision('approve', approval), conversationOf(draft));
        assert.ok(outcomes(uncertain).includes('service_request_submit:uncertain'));
        assert.equal(approvalOf(uncertain).kind, 'reconcile');
        assert.equal(countEffects(user), 1);
        const blocked = await send(g.handle, user);
        assert.equal(approvalOf(blocked), undefined);
        assert.ok(outcomes(blocked).includes('service_request_submit:failed'));
        const state = parseKaelConversationSnapshot(await rpc(user, 'kael_conversation_state', { p_mode: 'client' }));
        assert.ok(state.approvals.some(item => item.id === approval.id && item.kind === 'reconcile'));
        const reconciled = await send(g.handle, user, decision('reconcile', approval));
        assert.ok(outcomes(reconciled).includes('service_request_submit:succeeded'));
        assert.equal(countEffects(user), 1);
        assert.equal(query(`select count(*) from public.service_requests where owner_id='${user.id}' and submission_key='${approval.id}';`), '1');
        traces.uncertain = uncertain.events;
        traces.reconciled = reconciled.events;
      });
      await t.test('session actions are owner and mode scoped over real Auth and REST, and a reopened confirmation still decides once', async () => {
        const owner = await newUser();
        const other = await newUser();
        const g = gateway(draftSteps(), { effects: true });
        const draft = await send(g.handle, owner);
        const approval = approvalOf(draft);
        const conversation = conversationOf(draft);
        assert.ok(approval);
        const listed = await rpc(owner, 'kael_list_conversations', { p_mode: 'client', p_search: null, p_archived: false, p_limit: 30, p_before: null });
        assert.deepEqual(listed.map(row => row.id), [conversation]);
        assert.deepEqual(await rpc(other, 'kael_list_conversations', { p_mode: 'client', p_search: null, p_archived: false, p_limit: 30, p_before: null }), []);
        assert.deepEqual(await rpc(owner, 'kael_list_conversations', { p_mode: 'worker', p_search: null, p_archived: false, p_limit: 30, p_before: null }), []);
        const denied = [
          ['kael_open_conversation', { p_conversation_id: conversation, p_mode: 'client' }],
          ['kael_rename_conversation', { p_conversation_id: conversation, p_title: 'Chiếm quyền' }],
          ['kael_set_conversation_pinned', { p_conversation_id: conversation, p_pinned: true }],
          ['kael_set_conversation_archived', { p_conversation_id: conversation, p_archived: true }],
          ['kael_delete_conversation', { p_conversation_id: conversation }],
        ];
        for (const [name, body] of denied) {
          const crossAccount = await request(`/rest/v1/rpc/${name}`, other.token, body);
          assert.ok(crossAccount.status >= 400, `${name} must refuse another account`);
          const anonymous = await request(`/rest/v1/rpc/${name}`, null, body);
          assert.ok([401, 403].includes(anonymous.status), `${name} must refuse a caller without a session`);
        }
        const crossMode = await request('/rest/v1/rpc/kael_open_conversation', owner.token, { p_conversation_id: conversation, p_mode: 'worker' });
        assert.ok(crossMode.status >= 400);
        assert.equal(query(`select coalesce(title,'') || '|' || (pinned_at is not null) || '|' || (archived_at is not null) || '|' || (deleted_at is not null) from public.kael_conversations where id='${conversation}';`), '|false|false|false');
        await rpc(owner, 'kael_rename_conversation', { p_conversation_id: conversation, p_title: 'Việc cần xác nhận' });
        await rpc(owner, 'kael_set_conversation_pinned', { p_conversation_id: conversation, p_pinned: true });
        await rpc(owner, 'kael_set_conversation_archived', { p_conversation_id: conversation, p_archived: true });
        await rpc(owner, 'kael_set_conversation_archived', { p_conversation_id: conversation, p_archived: false });
        const reopened = parseKaelConversationSnapshot(await rpc(owner, 'kael_open_conversation', { p_conversation_id: conversation, p_mode: 'client' }));
        assert.ok(reopened);
        assert.equal(reopened.conversationId, conversation);
        assert.deepEqual(reopened.approvals.map(item => item.id), [approval.id]);
        assert.equal(countEffects(owner), 0);
        const decided = await send(g.handle, owner, decision('approve', approval), conversation);
        assert.ok(outcomes(decided).includes('service_request_submit:succeeded'));
        assert.equal(countEffects(owner), 1);
        const afterDecision = parseKaelConversationSnapshot(await rpc(owner, 'kael_open_conversation', { p_conversation_id: conversation, p_mode: 'client' }));
        assert.equal(afterDecision.approvals.length, 0);
        const replay = await send(g.handle, owner, decision('approve', approval), conversation);
        assert.ok(!outcomes(replay).includes('service_request_submit:succeeded'));
        assert.equal(countEffects(owner), 1);
        const removed = await rpc(owner, 'kael_delete_conversation', { p_conversation_id: conversation });
        assert.equal(removed.deleted, true);
        assert.deepEqual(await rpc(owner, 'kael_list_conversations', { p_mode: 'client', p_search: null, p_archived: false, p_limit: 30, p_before: null }), []);
        const afterDelete = await request('/rest/v1/rpc/kael_open_conversation', owner.token, { p_conversation_id: conversation, p_mode: 'client' });
        assert.ok(afterDelete.status >= 400);
        assert.equal(query(`select count(*) from public.kael_messages where conversation_id='${conversation}';`), '0');
        assert.equal(countEffects(owner), 1);
      });
      await t.test('active task context is session scoped while an unreconciled account check stays visible from every session', async () => {
        const owner = await newUser();
        const other = await newUser();
        const first = await send(gateway(draftSteps(), { effects: true }).handle, owner);
        const second = await send(gateway(draftSteps(), { effects: true }).handle, owner);
        const sessionOne = conversationOf(first);
        const sessionTwo = conversationOf(second);
        assert.notEqual(sessionOne, sessionTwo);
        const tasksOf = async (user, conversation, mode = 'client') => rpc(user, 'kael_context_tasks', { p_conversation_id: conversation, p_mode: mode });
        const one = await tasksOf(owner, sessionOne);
        const two = await tasksOf(owner, sessionTwo);
        assert.equal(one.length, 1);
        assert.equal(two.length, 1);
        assert.notEqual(one[0].id, two[0].id);
        assert.deepEqual(await tasksOf(owner, sessionOne, 'worker'), []);
        assert.deepEqual(await tasksOf(other, sessionOne), []);
        const snapshotOne = parseKaelConversationSnapshot(await rpc(owner, 'kael_open_conversation', { p_conversation_id: sessionOne, p_mode: 'client' }));
        const snapshotTwo = parseKaelConversationSnapshot(await rpc(owner, 'kael_open_conversation', { p_conversation_id: sessionTwo, p_mode: 'client' }));
        assert.deepEqual(snapshotOne.tasks.map(task => task.id), [one[0].id]);
        assert.deepEqual(snapshotTwo.tasks.map(task => task.id), [two[0].id]);
        assert.deepEqual(snapshotOne.approvals.map(item => item.id), [approvalOf(first).id]);
        assert.deepEqual(snapshotTwo.approvals.map(item => item.id), [approvalOf(second).id]);
      });
      await t.test('a manually submitted request is idempotent and visible on Requests after a reload only to its owner', async () => {
        const owner = await newUser();
        const other = await newUser();
        const key = randomUUID();
        const submit = () => rpc(owner, 'submit_service_request', { p_submission_key: key, p_description: 'Vệ sinh sofa vải ba chỗ', p_location: 'Quận 2, TP.HCM' });
        const first = await submit();
        assert.match(first, uuid);
        assert.equal(await submit(), first);
        const reload = token => request('/rest/v1/service_requests?select=id,description,location,created_at,preferred_visit_at&order=created_at.desc', token);
        const mine = await reload(owner.token);
        assert.equal(mine.status, 200);
        assert.deepEqual((await mine.json()).map(row => [row.id, row.description, row.location]), [[first, 'Vệ sinh sofa vải ba chỗ', 'Quận 2, TP.HCM']]);
        const theirs = await reload(other.token);
        assert.equal(theirs.status, 200);
        assert.deepEqual(await theirs.json(), []);
        assert.equal(countEffects(owner), 1);
        const duplicateKey = await request('/rest/v1/rpc/submit_service_request', other.token, { p_submission_key: key, p_description: 'Vệ sinh sofa vải ba chỗ', p_location: 'Quận 2, TP.HCM' });
        assert.equal(duplicateKey.status, 200);
        assert.notEqual(await duplicateKey.json(), first);
        assert.equal(countEffects(other), 1);
        assert.equal(countEffects(owner), 1);
      });
      await t.test('busy and per-account rate limits return actual HTTP refusals without invoking a provider', async () => {
        const user = await newUser();
        let release;
        const waiting = new Promise(resolve => { release = resolve; });
        const g = gateway([async () => { await waiting; return { text: ['Finished.'] }; }]);
        const started = await g.handle(new Request(`${origin}/functions/v1/kael`, { method: 'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ request_id: randomUUID(), conversation_id: null, mode: 'client', action: { type: 'message', text: 'Wait' } }) }));
        const reader = started.body.getReader();
        const first = parseKaelEvent(new TextDecoder().decode((await reader.read()).value).trim());
        try {
          assert.equal((await send(g.handle, user, undefined, first.conversation_id)).status, 409);
        } finally { release(); }
        while (!(await reader.read()).done) {}
        for (let index = 0; index < 11; index++) {
          g.provider.requests.length = 0;
          const limited = gateway([{ text: ['Rate fixture.'] }]);
          assert.equal((await send(limited.handle, user)).status, 200);
        }
        const limited = gateway([{ text: ['Must not run.'] }]);
        assert.equal((await send(limited.handle, user)).status, 429);
        assert.equal(limited.provider.requests.length, 0);
      });
      await t.test('consumer interruption aborts and persists an incomplete run instead of business success', async () => {
        const user = await newUser();
        let enter;
        const entered = new Promise(resolve => { enter = resolve; });
        const provider = {
          id: 'anthropic', model: 'test-interrupted',
          async complete(input, onText) {
            onText('Partial local reply');
            enter();
            await new Promise((resolve, reject) => {
              if (input.signal.aborted) reject(input.signal.reason);
              else input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
            });
          },
        };
        const handle = createKaelHandler({ env, providers: () => [provider], log: () => {} });
        const response = await handle(new Request(`${origin}/functions/v1/kael`, { method: 'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ request_id: randomUUID(), conversation_id: null, mode: 'client', action: { type: 'message', text: 'Interrupt' } }) }));
        const reader = response.body.getReader();
        await entered;
        let seen = '';
        while (!seen.includes('Partial local reply')) seen += new TextDecoder().decode((await reader.read()).value);
        await reader.cancel();
        const deadline = Date.now() + 5000;
        let run;
        do {
          run = query(`select status from public.kael_runs where owner_id='${user.id}';`);
          if (run !== 'running') break;
          await new Promise(resolve => setTimeout(resolve, 50));
        } while (Date.now() < deadline);
        assert.equal(run, 'interrupted');
        assert.equal(query(`select status from public.kael_messages where owner_id='${user.id}' and role='assistant';`), 'incomplete');
        assert.equal(countEffects(user), 0);
      });
      assert.equal(runtime.verify().id, stack.id);
      mkdirSync(path.join(root, '.cache'), { recursive: true });
      writeFileSync(path.join(root, '.cache/kael-local-events.json'), JSON.stringify(traces, null, 2) + '\n');
    } finally {
      assert.equal(runtime.verify().id, stack.id);
      for (const user of accounts) {
        if (user.token) {
          const logout = await request('/auth/v1/logout?scope=global', user.token, {});
          assert.ok([200, 204].includes(logout.status));
        }
        query(`begin;
          delete from nestscout_private.kael_approvals where owner_id='${user.id}';
          delete from nestscout_private.kael_tool_executions where owner_id='${user.id}';
          delete from public.kael_task_events where owner_id='${user.id}';
          delete from public.kael_tasks where owner_id='${user.id}';
          delete from public.kael_messages where owner_id='${user.id}';
          delete from public.kael_runs where owner_id='${user.id}';
          delete from public.kael_conversations where owner_id='${user.id}';
          delete from nestscout_private.kael_tool_audit where actor_id='${user.id}';
          delete from public.notifications where request_id in (select id from public.service_requests where owner_id='${user.id}');
          delete from public.service_requests where owner_id='${user.id}';
          delete from nestscout_private.worker_dispatch_eligibility where user_id='${user.id}';
          delete from public.consent_events where user_id='${user.id}';
          commit;`);
        const removed = await fetch(`${origin}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
        assert.equal(removed.status, 200, 'Remove only this test-created identity');
      }
      assert.equal(query('select count(*) from auth.users;'), initialUsers);
    }
  });
});

test('Kael coordinates the authorized Customer–Worker lifecycle through confirmed effects on real Auth and PostgreSQL', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    assert.ok(publicKey?.startsWith('sb_publishable_'));
    assert.ok(serviceKey?.startsWith('eyJ'));
    const containers = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(containers.length, 1);
    assert.match(containers[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    const initialUsers = query('select count(*) from auth.users;');
    const effects = 'service_request_submit,service_quote_decision,work_submission_decision,worker_offer_decision,worker_job_advance';
    const env = { SUPABASE_URL: `${origin}/`, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey, KAEL_ENABLED_EFFECTS: effects };
    const accounts = [];
    const request = (route, token, body, admin = false) => fetch(`${origin}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const rpc = (user, name, body = {}) => request(`/rest/v1/rpc/${name}`, user.token, body);
    const newUser = async label => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, `${label} provisioning`);
      const account = await created.json();
      const user = { id: account.id, token: null, label };
      accounts.push(user);
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, `${label} password session`);
      user.token = (await login.json()).access_token;
      return user;
    };
    const send = async (provider, user, action, conversation, mode) => {
      while (Number(query(`select count(*) from public.kael_runs where owner_id='${user.id}' and started_at > clock_timestamp() - interval '1 minute';`)) >= 12) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      const handle = createKaelHandler({ env, providers: () => (provider ? [provider] : []), log: () => {} });
      const response = await handle(new Request(`${origin}/functions/v1/kael`, {
        method: 'POST', headers: { authorization: `Bearer ${user.token}`, apikey: publicKey, 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: randomUUID(), conversation_id: conversation, mode, action }),
      }));
      assert.equal(response.status, 200, `${user.label} turn is accepted`);
      const events = (await response.text()).trim().split('\n').map(line => parseKaelEvent(line));
      const sequence = createKaelSequence();
      for (const event of events) {
        assert.ok(event, 'every gateway event satisfies the mobile parser');
        assert.equal(sequence(event), 'accept');
      }
      return { events, conversation: events[0].conversation_id, end: events.at(-1) };
    };
    const say = (user, mode, steps, conversation = null) => send(scriptedProvider('anthropic', steps), user, { type: 'message', text: 'Synthetic lifecycle message' }, conversation, mode);
    const approve = (user, mode, approval, conversation, type = 'approve') => send(null, user, { type, approval_id: approval.id, fingerprint: approval.fingerprint }, conversation, mode);
    const approvalOf = result => result.events.find(event => event.type === 'approval_required')?.approval;
    const text = result => result.events.filter(event => event.type === 'message_delta').map(event => event.text).join('');
    const one = sql => query(sql);
    const workflowTask = (title, next) => [
      { tools: [call('task_create', { title, kind: 'workflow_action', status: 'running', note: '' })] },
      request => { const [created] = lastToolResults(request); return { tools: [next(created.task.id)] }; },
      { text: ['Mời bạn xác nhận trong ứng dụng.'] },
    ];
    let requestId = null;
    try {
      const customer = await newUser('Customer A');
      const customerB = await newUser('Customer B');
      const workerA = await newUser('Worker A');
      const workerB = await newUser('Worker B');
      const operator = await newUser('Fixture operator');
      query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values
          ('${customer.id}', 'ai_sharing', true, '2026-11-09'), ('${customerB.id}', 'ai_sharing', true, '2026-11-09'), ('${workerA.id}', 'ai_sharing', true, '2026-11-09'), ('${workerB.id}', 'ai_sharing', true, '2026-11-09');
        insert into nestscout_private.fixture_operators (user_id, basis) values ('${operator.id}', 'local_fixture');
        insert into public.worker_access_grants (user_id) values ('${workerA.id}'), ('${workerB.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${workerA.id}', 'local_fixture', true), ('${workerB.id}', 'local_fixture', true);
        insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
          ('${workerA.id}', 'Thợ thử A', 'Điện lạnh', 'Quận 1', 5, 'Sửa máy lạnh', array['Máy lạnh'], array['aircon'], true),
          ('${workerB.id}', 'Thợ thử B', 'Điện lạnh', 'Quận 3', 3, 'Sửa máy lạnh', array['Máy lạnh'], array['aircon'], true);
        insert into public.worker_documents (worker_id, kind, title, path) values
          ('${workerA.id}', 'identity', 'CCCD', '${workerA.id}/identity.jpg'), ('${workerB.id}', 'identity', 'CCCD', '${workerB.id}/identity.jpg');`);

      let intakeTask;
      const intake = await say(customer, 'client', [
        { tools: [call('ask_user_choice', { question: 'Bạn muốn thợ đến khi nào?', options: ['Chiều mai', 'Sáng ngày kia'], allow_date: true })] },
        { text: ['Bạn chọn thời gian giúp Kael nhé.'] },
      ]);
      assert.equal(intake.end.type, 'run_completed');
      const question = intake.events.find(event => event.type === 'question')?.question;
      assert.deepEqual([question.prompt, question.options, question.date], ['Bạn muốn thợ đến khi nào?', ['Chiều mai', 'Sáng ngày kia'], true]);
      const drafted = await say(customer, 'client', [
        { tools: [call('task_create', { title: 'Sửa máy lạnh phòng ngủ', kind: 'service_request', status: 'running', note: '' })] },
        request => {
          intakeTask = lastToolResults(request)[0].task.id;
          return { tools: [call('service_request_draft', { task_id: intakeTask, description: 'Máy lạnh phòng ngủ không mát', location: '12 Lê Lợi, Quận 1', preferred_time: 'Chiều mai', service_id: 'aircon', missing: [] })] };
        },
        () => ({ tools: [call('service_request_submit', { task_id: intakeTask })] }),
        { text: ['Bạn kiểm tra rồi xác nhận gửi nhé.'] },
      ], intake.conversation);
      const submitApproval = approvalOf(drafted);
      assert.equal(submitApproval.tool, 'service_request_submit');
      assert.equal(one(`select count(*) from public.service_requests where owner_id='${customer.id}';`), '0', 'a draft and a proposed submission write no request');
      const chatOk = await say(customer, 'client', [{ text: ['Đồng ý rồi đó.'] }], intake.conversation);
      assert.equal(chatOk.end.type, 'run_completed');
      assert.equal(one(`select count(*) from public.service_requests where owner_id='${customer.id}';`), '0', 'typing agreement in chat never confirms');
      const forged = await approve(customer, 'client', { ...submitApproval, fingerprint: 'f'.repeat(64) }, intake.conversation);
      assert.equal(forged.end.type, 'run_failed');
      assert.equal(forged.end.code, 'approval_invalid');
      const submitted = await approve(customer, 'client', submitApproval, intake.conversation);
      assert.equal(submitted.end.type, 'run_completed');
      assert.match(text(submitted), /Chưa có thợ hay lịch hẹn nào được xác nhận/);
      requestId = one(`select id from public.service_requests where owner_id='${customer.id}' and submission_key='${submitApproval.id}';`);
      assert.match(requestId, uuid);
      const replayed = await approve(customer, 'client', submitApproval, intake.conversation);
      assert.match(text(replayed), /đã được gửi trước đó/);
      assert.equal(one(`select count(*) from public.service_requests where owner_id='${customer.id}';`), '1', 'replaying a consumed approval creates nothing');

      const issue = async (key, scope, amount) => {
        const response = await rpc(operator, 'issue_fixture_quote', { p_request_id: requestId, p_key: key, p_scope: scope, p_amount_minor: amount, p_valid_minutes: 60 });
        assert.equal(response.status, 200, 'the fixture operator issues a quote');
        return response.json();
      };
      assert.equal((await rpc(customer, 'issue_fixture_quote', { p_request_id: requestId, p_key: randomUUID(), p_scope: 'Tự báo giá', p_amount_minor: 1, p_valid_minutes: 60 })).status, 403, 'a customer cannot price their own request');
      const quoteV1 = await issue(randomUUID(), 'Kiểm tra máy lạnh', 300000);
      const quoteV2 = await issue(randomUUID(), 'Kiểm tra và vệ sinh máy lạnh', 450000);
      const queue = await rpc(operator, 'fixture_dispatch_queue', {});
      assert.equal(queue.status, 200, 'the dispatch queue is readable through the REST read-only transaction');
      assert.ok((await queue.json()).some(row => row.request_id === requestId && row.latest_quote_version === 2), 'the queue shows the latest quote of the request');
      assert.equal((await rpc(operator, 'fixture_dispatch_candidates', {})).status, 200, 'the dispatch candidates are readable through REST');
      assert.equal((await rpc(customer, 'fixture_dispatch_queue', {})).status, 403, 'a customer cannot read the dispatch queue');
      assert.deepEqual(await (await request(`/rest/v1/service_quotes?select=id&request_id=eq.${requestId}`, customerB.token)).json(), [], 'Customer B never sees Customer A quotes');

      let stale;
      const staleAttempt = await say(customer, 'client', [
        { tools: [call('task_create', { title: 'Chấp nhận báo giá cũ', kind: 'workflow_action', status: 'running', note: '' })] },
        request => ({ tools: [call('service_quote_decision', { task_id: lastToolResults(request)[0].task.id, quote_id: quoteV1, quote_version: 1, decision: 'accepted' })] }),
        request => { stale = lastToolResults(request)[0]; return { text: ['Báo giá đó đã cũ.'] }; },
      ]);
      assert.equal(staleAttempt.end.type, 'run_completed');
      assert.equal(stale.error, 'quote_not_current');
      assert.equal(approvalOf(staleAttempt), undefined, 'a superseded quote never reaches the confirmation control');

      let current;
      let quotePlan;
      const quoteTurn = await say(customer, 'client', [
        { tools: [call('customer_requests', { limit: 5 })] },
        request => {
          current = lastToolResults(request)[0].requests.find(row => row.request_id === requestId).quote;
          return { tools: [call('task_create', { title: 'Chấp nhận báo giá', kind: 'workflow_action', status: 'running', note: '' })] };
        },
        request => ({ tools: [call('service_quote_decision', { task_id: lastToolResults(request)[0].task.id, quote_id: current.quote_id, quote_version: current.version, decision: 'accepted' })] }),
        request => { quotePlan = lastToolResults(request)[0]; return { text: ['Mời bạn xác nhận báo giá.'] }; },
      ]);
      assert.deepEqual([current.quote_id, current.version, current.basis], [quoteV2, 2, 'local_fixture']);
      const quoteApproval = approvalOf(quoteTurn);
      assert.equal(quotePlan.error, 'production_pricing_unavailable', 'Kael cannot prepare a positive quote decision from local fixture pricing');
      assert.equal(quoteApproval, undefined);
      assert.equal(one(`select count(*) from public.service_quotes where request_id='${requestId}' and accepted_at is not null;`), '0', 'a proposed acceptance changes nothing');
      query(`update public.service_quotes set accepted_at=clock_timestamp(), accepted_by='${customer.id}' where id='${quoteV2}';`);
      assert.equal(one(`select basis || ':' || (accepted_by = '${customer.id}') from public.service_quotes where id='${quoteV2}';`), 'local_fixture:true', 'the downstream Worker lifecycle starts from an explicitly seeded local quote term');

      const invite = async worker => {
        const response = await rpc(operator, 'invite_fixture_worker', { p_request_id: requestId, p_worker_id: worker.id, p_valid_minutes: 30 });
        assert.equal(response.status, 200, `${worker.label} is invited`);
        return response.json();
      };
      const invitationA = await invite(workerA);
      const invitationB = await invite(workerB);
      let offer;
      let offerPlan;
      const offerTurn = await say(workerA, 'worker', [
        { tools: [call('worker_jobs', {})] },
        request => { offer = lastToolResults(request)[0].offers.find(row => row.invitation_id === invitationA); return { tools: [call('task_create', { title: 'Nhận việc', kind: 'workflow_action', status: 'running', note: '' })] }; },
        request => ({ tools: [call('worker_offer_decision', { task_id: lastToolResults(request)[0].task.id, invitation_id: offer.invitation_id, quote_id: offer.quote_id, quote_version: offer.quote_version, decision: 'accept', other_time: '' })] }),
        request => { offerPlan = lastToolResults(request)[0]; return { text: ['Bạn xác nhận nhận việc nhé.'] }; },
      ]);
      assert.ok(offer.preferred_visit_at === null, 'no preferred visit time was recorded for this request');
      const offerApproval = approvalOf(offerTurn);
      assert.equal(offerPlan.error, 'production_pricing_unavailable', 'Kael cannot prepare a positive Worker offer decision from local fixture pricing');
      assert.equal(offerApproval, undefined);
      let offerB;
      let offerBPlan;
      const raceTurn = await say(workerB, 'worker', [
        { tools: [call('worker_jobs', {})] },
        request => { offerB = lastToolResults(request)[0].offers.find(row => row.invitation_id === invitationB); return { tools: [call('task_create', { title: 'Nhận việc', kind: 'workflow_action', status: 'running', note: '' })] }; },
        request => ({ tools: [call('worker_offer_decision', { task_id: lastToolResults(request)[0].task.id, invitation_id: offerB.invitation_id, quote_id: offerB.quote_id, quote_version: offerB.quote_version, decision: 'accept', other_time: '' })] }),
        request => { offerBPlan = lastToolResults(request)[0]; return { text: ['Bạn xác nhận nhận việc nhé.'] }; },
      ]);
      const raceApproval = approvalOf(raceTurn);
      assert.equal(offerBPlan.error, 'production_pricing_unavailable', 'every Worker acceptance decision remains blocked on local fixture pricing');
      assert.equal(raceApproval, undefined);
      assert.equal(one(`select count(*) from public.service_jobs where request_id='${requestId}';`), '0', 'blocked offer decisions assign no worker');
      const declineB = await rpc(workerB, 'decline_service_invitation', { p_invitation_id: invitationB, p_quote_id: quoteV2, p_quote_version: 2 });
      assert.equal(declineB.status, 200, 'the Worker may still decline an unverified offer before a job is assigned');
      assert.equal(one(`select state from public.service_invitations where id='${invitationB}';`), 'declined');
      const jobId = randomUUID();
      query(`update public.service_invitations set state='accepted' where id='${invitationA}' and state='open';
        insert into public.service_jobs (id,request_id,quote_id,invitation_id,worker_id,stage,version)
          values ('${jobId}','${requestId}','${quoteV2}','${invitationA}','${workerA.id}','assigned',1);
        insert into public.service_job_events (job_id,actor_id,event,version) values ('${jobId}','${workerA.id}','assigned',1);`);
      assert.equal(one(`select count(*) from public.service_jobs where id='${jobId}' and worker_id='${workerA.id}';`), '1', 'downstream work tests begin from an explicitly seeded local assignment');
      const lateInvitationB = randomUUID();
      query(`insert into public.service_invitations (id,request_id,quote_id,worker_id,expires_at) values ('${lateInvitationB}','${requestId}','${quoteV2}','${workerB.id}',clock_timestamp()+interval '1 hour');`);
      const lateB = await rpc(workerB, 'accept_service_invitation', { p_invitation_id: lateInvitationB, p_quote_id: quoteV2, p_quote_version: 2 });
      assert.equal(lateB.status, 409, 'The REST layer reports a version conflict as HTTP 409 so the gateway does not retry it');
      assert.deepEqual(await lateB.json(), { code: '40001', details: null, hint: null, message: 'already assigned' }, 'Worker B loses the race for an assigned request');
      const staleOffer = await rpc(workerB, 'accept_or_hold_service_invitation', { p_invitation_id: lateInvitationB, p_quote_id: quoteV2, p_quote_version: 9, p_key: randomUUID() });
      assert.equal(staleOffer.status, 409, 'A stale offer is a REST conflict, never a server error the client retries');
      assert.equal((await staleOffer.json()).code, '40001');
      assert.equal(one(`select count(*) from public.service_jobs where worker_id='${workerB.id}';`), '0');
      assert.equal(one(`select state from public.service_invitations where id='${invitationB}';`), 'declined');
      let bJobs;
      await say(workerB, 'worker', [{ tools: [call('worker_jobs', {})] }, request => { bJobs = lastToolResults(request)[0]; return { text: ['Không còn lời mời.'] }; }]);
      assert.deepEqual([bJobs.offers, bJobs.jobs], [[], []], 'Worker B sees neither the offer nor Worker A job');
      assert.notEqual((await rpc(workerB, 'advance_service_job', { p_job_id: jobId, p_version: 1, p_next: 'en_route' })).status, 200, 'Worker B cannot touch Worker A job');

      const travelTurn = await say(workerA, 'worker', workflowTask('Báo đang đi', task => call('worker_job_advance', { task_id: task, job_id: jobId, version: 1, next: 'en_route', reached: 'arrived' })));
      const travel = await approve(workerA, 'worker', approvalOf(travelTurn), travelTurn.conversation);
      assert.match(text(travel), /đang trên đường tới/);
      assert.equal(approvalOf(travel).summary, 'Báo đã đến nơi', 'the next stage the Worker already reached opens by itself');
      assert.equal(one(`select stage || ':' || version from public.service_jobs where id='${jobId}';`), 'en_route:2');
      await approve(workerA, 'worker', approvalOf(travel), travelTurn.conversation);
      assert.equal(one(`select stage || ':' || version from public.service_jobs where id='${jobId}';`), 'arrived:3');
      assert.equal((await rpc(workerA, 'advance_service_job', { p_job_id: jobId, p_version: 3, p_next: 'working' })).status, 200);
      assert.equal((await rpc(workerA, 'submit_service_work', { p_job_id: jobId, p_version: 4, p_key: randomUUID(), p_evidence: 'Đã vệ sinh dàn lạnh và kiểm tra gas' })).status, 200);
      assert.equal(one(`select stage from public.service_jobs where id='${jobId}';`), 'submitted');

      const decide = async (decision, reason) => {
        let pending;
        const turn = await say(customer, 'client', [
          { tools: [call('customer_requests', { limit: 5 })] },
          request => { pending = lastToolResults(request)[0].requests.find(row => row.request_id === requestId); return { tools: [call('task_create', { title: 'Nghiệm thu', kind: 'workflow_action', status: 'running', note: '' })] }; },
          request => ({ tools: [call('work_submission_decision', { task_id: lastToolResults(request)[0].task.id, submission_id: pending.pending_submission.submission_id, job_version: pending.job.version, decision, reason })] }),
          { text: ['Mời bạn xác nhận.'] },
        ]);
        return { approval: approvalOf(turn), conversation: turn.conversation, pending };
      };
      const correction = await decide('revision_requested', 'Phòng vẫn chưa mát');
      assert.equal(correction.approval.details['Lý do'], 'Phòng vẫn chưa mát');
      assert.match(text(await approve(customer, 'client', correction.approval, correction.conversation)), /Công việc chưa được nghiệm thu/);
      assert.equal(one(`select decision from public.service_submissions where id='${correction.pending.pending_submission.submission_id}';`), 'revision_requested');
      const reworkVersion = Number(one(`select version from public.service_jobs where id='${jobId}';`));
      assert.equal(one(`select stage from public.service_jobs where id='${jobId}';`), 'working', 'a correction reopens the work');
      assert.equal((await rpc(workerA, 'submit_service_work', { p_job_id: jobId, p_version: reworkVersion, p_key: randomUUID(), p_evidence: 'Đã nạp gas, phòng mát' })).status, 200);
      const acceptance = await decide('accepted', '');
      const completed = await approve(customer, 'client', acceptance.approval, acceptance.conversation);
      assert.match(text(completed), /Việc thanh toán chưa được xác nhận trong ứng dụng/);
      assert.equal(one(`select stage from public.service_jobs where id='${jobId}';`), 'completed');
      assert.equal(one(`select decision || ':' || decided_by from public.service_submissions where id='${acceptance.pending.pending_submission.submission_id}';`), `accepted:${customer.id}`);
      const earnings = await (await rpc(workerA, 'worker_earnings')).json();
      assert.equal(earnings.length, 1, 'the accepted job is recorded as earned work');
      assert.equal(one(`select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','nestscout_private') and c.relname ~* '(ledger|payout_request)';`), '0', 'no ledger or payout request exists');
      assert.equal(one(`select count(*) from nestscout_private.job_settlements where job_id='${jobId}';`), '0', 'acceptance without a confirmed deposit opens no settlement');
      assert.equal(one(`select string_agg(a.tool, ',' order by a.decided_at) from nestscout_private.kael_approvals a where a.owner_id in ('${customer.id}','${workerA.id}') and a.status='consumed' and a.outcome='succeeded';`), 'service_request_submit,worker_job_advance,worker_job_advance,work_submission_decision,work_submission_decision', 'only these non-commercial confirmed effects were verified after pricing gates refused local acceptance');
    } finally {
      assert.equal(runtime.verify().id, stack.id);
      const ids = accounts.map(user => `'${user.id}'`).join(',') || 'null';
      query(`begin;
        delete from nestscout_private.kael_approvals where owner_id in (${ids});
        delete from nestscout_private.kael_tool_executions where owner_id in (${ids});
        delete from nestscout_private.kael_tool_audit where actor_id in (${ids});
        delete from public.kael_task_events where owner_id in (${ids});
        delete from public.kael_tasks where owner_id in (${ids});
        delete from public.kael_messages where owner_id in (${ids});
        delete from public.kael_runs where owner_id in (${ids});
        delete from public.kael_conversations where owner_id in (${ids});
        delete from public.notifications where recipient_id in (${ids}) or request_id in (select id from public.service_requests where owner_id in (${ids}));
        set session_replication_role = replica; delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}))); delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}))); delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}))); set session_replication_role = origin; delete from public.service_cases where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}));
        delete from public.service_submissions where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}));
        delete from public.service_job_events where job_id in (select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids}));
        delete from public.service_jobs where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_invitations where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_quotes where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_requests where owner_id in (${ids});
        delete from public.worker_documents where worker_id in (${ids});
        delete from public.worker_public_profiles where worker_id in (${ids});
        delete from nestscout_private.worker_dispatch_eligibility where user_id in (${ids});
        delete from public.worker_access_grants where user_id in (${ids});
        delete from nestscout_private.fixture_operators where user_id in (${ids});
        delete from public.consent_events where user_id in (${ids});
        commit;`);
      for (const user of accounts) {
        const removed = await fetch(`${origin}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
        assert.equal(removed.status, 200, 'remove only this test-created identity');
      }
      assert.equal(query('select count(*) from auth.users;'), initialUsers);
    }
  });
});

test('Kael retries and cancels an unmatched dispatch only through confirmed effects on real Auth and PostgreSQL', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const container = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim();
    assert.match(container, /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    const initialUsers = query('select count(*) from auth.users;');
    const settings = query('select enabled, max_invites, max_rounds, retry_cooldown_minutes, max_manual_retries, empty_retry_cooldown_seconds from nestscout_private.auto_dispatch_settings;');
    const [enabled, maxInvites, maxRounds, cooldown, manual, emptyCooldown] = settings.split('|');
    const env = { SUPABASE_URL: `${origin}/`, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey, KAEL_ENABLED_EFFECTS: 'service_request_redispatch,service_request_cancel' };
    const accounts = [];
    const request = (route, token, body, admin = false) => fetch(`${origin}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const rpc = (user, name, body = {}) => request(`/rest/v1/rpc/${name}`, user.token, body);
    const newUser = async label => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, `${label} provisioning`);
      const user = { id: (await created.json()).id, token: null, label };
      accounts.push(user);
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, `${label} password session`);
      user.token = (await login.json()).access_token;
      return user;
    };
    const send = async (provider, user, action, conversation, mode, fetcher) => {
      while (Number(query(`select count(*) from public.kael_runs where owner_id='${user.id}' and started_at > clock_timestamp() - interval '1 minute';`)) >= 12) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      const handle = createKaelHandler({ env, providers: () => (provider ? [provider] : []), log: () => {}, ...(fetcher ? { fetcher } : {}) });
      const response = await handle(new Request(`${origin}/functions/v1/kael`, {
        method: 'POST', headers: { authorization: `Bearer ${user.token}`, apikey: publicKey, 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: randomUUID(), conversation_id: conversation, mode, action }),
      }));
      assert.equal(response.status, 200, `${user.label} turn is accepted`);
      const events = (await response.text()).trim().split('\n').map(line => parseKaelEvent(line));
      const sequence = createKaelSequence();
      for (const event of events) {
        assert.ok(event, 'every gateway event satisfies the mobile parser');
        assert.equal(sequence(event), 'accept');
      }
      return { events, conversation: events[0].conversation_id, end: events.at(-1) };
    };
    const say = (user, steps, conversation = null) => send(scriptedProvider('anthropic', steps), user, { type: 'message', text: 'Synthetic dispatch message' }, conversation, 'client');
    const approve = (user, approval, conversation, type = 'approve', fetcher) => send(null, user, { type, approval_id: approval.id, fingerprint: approval.fingerprint }, conversation, 'client', fetcher);
    const approvalOf = result => result.events.find(event => event.type === 'approval_required')?.approval;
    const text = result => result.events.filter(event => event.type === 'message_delta').map(event => event.text).join('');
    const one = sql => query(sql);
    const proposal = (title, tool, extra) => [
      { tools: [call('customer_requests', { limit: 5 })] },
      request => ({ seen: lastToolResults(request)[0], tools: [call('task_create', { title, kind: 'workflow_action', status: 'running', note: '' })] }),
      request => {
        const [created] = lastToolResults(request);
        const earlier = request.transcript.flatMap(entry => (entry.role === 'tool' ? entry.results.map(result => JSON.parse(result.content)) : [])).find(item => item.requests);
        return { tools: [call(tool, { task_id: created.task.id, ...extra(earlier) })] };
      },
      { text: ['Mời bạn xác nhận trong ứng dụng.'] },
    ];
    const dispatchOf = (seen, id) => seen.requests.find(item => item.request_id === id).dispatch;
    try {
      const customer = await newUser('Customer A');
      const customerB = await newUser('Customer B');
      const worker = await newUser('Worker A');
      query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values
          ('${customer.id}', 'ai_sharing', true, '2026-11-09'), ('${customerB.id}', 'ai_sharing', true, '2026-11-09');
        insert into public.worker_access_grants (user_id) values ('${worker.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${worker.id}', 'local_fixture', true);
        insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
          ('${worker.id}', 'Thợ thử', 'Thợ điện', 'Quận 7', 5, 'Sửa điện', array['Điện'], array['electric'], false);
        update nestscout_private.auto_dispatch_settings set enabled = true, max_invites = 1, max_rounds = 3, retry_cooldown_minutes = 5, max_manual_retries = 3, empty_retry_cooldown_seconds = 300;`);
      const submit = async (user, description) => {
        const response = await rpc(user, 'submit_service_request', { p_submission_key: randomUUID(), p_description: description, p_location: 'Quận 7', p_service_id: 'electric' });
        assert.equal(response.status, 200, 'the customer submits a request');
        const id = await response.json();
        const quote = one(`select id from public.service_quotes where request_id='${id}';`);
        assert.match(quote, uuid);
        const acceptance = await rpc(user, 'accept_service_quote', { p_quote_id: quote, p_version: 1 });
        assert.equal(acceptance.status, 400, 'a local-fixture price cannot be accepted through authenticated REST');
        assert.equal(one(`select basis || ':' || (accepted_at is null) from public.service_quotes where id='${quote}';`), 'local_fixture:true');
        query(`update public.service_quotes set accepted_at=clock_timestamp(), accepted_by='${user.id}' where id='${quote}';`);
        assert.equal(one(`select accepted_at is not null from public.service_quotes where id='${quote}';`), 't', 'the downstream dispatch scenario starts from a clearly pre-seeded local job term');
        return id;
      };
      const first = await submit(customer, 'Mất điện bếp');
      assert.equal(one(`select outcome from public.service_dispatch_rounds where request_id='${first}';`), 'no_eligible_worker', 'with nobody accepting jobs the first round is recorded as empty');

      const retrySteps = proposal('Mời thêm thợ', 'service_request_redispatch', seen => {
        const dispatch = dispatchOf(seen, first);
        assert.deepEqual([dispatch.state, dispatch.can_retry, dispatch.can_cancel, dispatch.last_outcome], ['no_match', true, true, 'no_eligible_worker']);
        return { request_id: first, rounds: dispatch.rounds };
      });
      const proposed = await say(customer, retrySteps);
      const retryApproval = approvalOf(proposed);
      assert.equal(retryApproval.tool, 'service_request_redispatch');
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${first}';`), '0', 'a proposed retry invites nobody');
      assert.equal(one(`select count(*) from public.service_dispatch_rounds where request_id='${first}';`), '1', 'a proposed retry records no round');
      const noWorker = await approve(customer, retryApproval, proposed.conversation);
      assert.deepEqual([noWorker.end.type, /^Hiện chưa có thợ phù hợp nào[^]*chưa mời thêm được ai/.test(text(noWorker)), /Đã mời/.test(text(noWorker))], ['run_completed', true, false], 'a retry with nobody eligible says so plainly and claims no invitation');
      assert.equal(one(`select outcome from nestscout_private.kael_approvals where id='${retryApproval.id}';`), 'failed');
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${first}';`), '0');
      assert.equal(one(`select count(*) from public.service_dispatch_rounds where request_id='${first}';`), '2', 'the empty search stays on record');
      assert.equal(one(`select outcome || ':' || reason from public.service_dispatch_rounds where request_id='${first}' and round=2;`), 'no_eligible_worker:manual_retry');
      assert.equal(one(`select (next_retry_at > clock_timestamp())::text from nestscout_private.dispatch_state('${customer.id}', array['${first}']::uuid[]);`), 'true', 'the empty search keeps its cooldown');
      await approve(customer, retryApproval, proposed.conversation);
      assert.equal(one(`select count(*) from public.service_dispatch_rounds where request_id='${first}';`), '2', 'replaying an unsuccessful approval records no further round');

      const raced = await submit(customer, 'Hỏng ổ cắm');
      const racing = () => rpc(customer, 'redispatch_service_request', { p_request_id: raced, p_expected_round: 2 });
      const results = await Promise.all([racing(), racing(), racing()]);
      assert.deepEqual(await Promise.all(results.map(async response => [response.status, await response.json()])), [[200, 0], [200, 0], [200, 0]], 'concurrent approvals of one round all see the same unsuccessful result');
      assert.equal(one(`select count(*) from public.service_dispatch_rounds where request_id='${raced}';`), '2', 'concurrent approvals of one round record it once');
      const stale = await rpc(customer, 'redispatch_service_request', { p_request_id: raced, p_expected_round: 7 });
      assert.notEqual(stale.status, 200, 'an approval bound to a round that is not next is refused');
      assert.equal(one(`select count(*) from public.service_dispatch_rounds where request_id='${raced}';`), '2', 'the refused approval records nothing');

      query(`update public.worker_public_profiles set accepting_jobs = true where worker_id='${worker.id}'; update public.service_dispatch_rounds set created_at = clock_timestamp() - interval '301 seconds' where request_id='${first}' and round=2;`);
      const secondTurn = await say(customer, proposal('Mời thêm thợ lần hai', 'service_request_redispatch', seen => ({ request_id: first, rounds: dispatchOf(seen, first).rounds })));
      const secondApproval = approvalOf(secondTurn);
      assert.equal(secondApproval.tool, 'service_request_redispatch');
      const strangerView = await rpc(customerB, 'get_dispatch_summary', { p_request_ids: [first] });
      assert.deepEqual(await strangerView.json(), [], 'another customer never sees this dispatch');
      const invited = await approve(customer, secondApproval, secondTurn.conversation);
      assert.equal(invited.end.type, 'run_completed');
      assert.match(text(invited), /Đã mời thêm thợ/);
      assert.match(text(invited), /Chưa có thợ nhận việc/, 'an invitation is never reported as an assignment');
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${first}' and state='open';`), '1');
      assert.equal(one(`select count(*) from public.service_jobs where request_id='${first}';`), '0');
      const replayed = await approve(customer, secondApproval, secondTurn.conversation);
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${first}';`), '1', 'replaying a consumed approval invites nobody again');
      assert.equal(replayed.end.type, 'run_completed');

      let busy;
      const busyTurn = await say(customer, [
        { tools: [call('customer_requests', { limit: 5 })] },
        request => { busy = dispatchOf(lastToolResults(request)[0], first); return { tools: [call('task_create', { title: 'Mời thêm', kind: 'workflow_action', status: 'running', note: '' })] }; },
        request => ({ tools: [call('service_request_redispatch', { task_id: lastToolResults(request)[0].task.id, request_id: first, rounds: 2 })] }),
        request => { busy = { ...busy, refusal: lastToolResults(request)[0] }; return { text: ['Đang có lời mời mở.'] }; },
      ]);
      assert.deepEqual([busy.state, busy.can_retry, busy.open_invites], ['searching', false, 1]);
      assert.equal(busy.refusal.error, 'request_not_current');
      assert.equal(approvalOf(busyTurn), undefined, 'an active search never reaches the confirmation control');

      let foreignResult;
      const foreign = await say(customerB, [
        { tools: [call('task_create', { title: 'Hủy yêu cầu', kind: 'workflow_action', status: 'running', note: '' })] },
        request => ({ tools: [call('service_request_cancel', { task_id: lastToolResults(request)[0].task.id, request_id: first })] }),
        request => { foreignResult = lastToolResults(request)[0]; return { text: ['Không tìm thấy.'] }; },
      ]);
      assert.equal(foreignResult.error, 'request_not_current');
      assert.equal(approvalOf(foreign), undefined, 'another customer cannot propose a cancellation');

      const cancelProposed = await say(customer, proposal('Hủy yêu cầu', 'service_request_cancel', () => ({ request_id: first })));
      const cancelApproval = approvalOf(cancelProposed);
      assert.equal(cancelApproval.tool, 'service_request_cancel');
      assert.equal(one(`select cancelled_at is null from public.service_requests where id='${first}';`), 't', 'a proposed cancellation changes nothing');
      const cancelled = await approve(customer, cancelApproval, cancelProposed.conversation);
      assert.equal(cancelled.end.type, 'run_completed');
      assert.match(text(cancelled), /Đã hủy yêu cầu/);
      assert.equal(one(`select cancelled_by='${customer.id}' from public.service_requests where id='${first}';`), 't');
      assert.equal(one(`select state from public.service_invitations where request_id='${first}';`), 'cancelled');
      const workerOffers = await (await rpc(worker, 'worker_offers', {})).json();
      assert.deepEqual(workerOffers.filter(offer => offer.request_id === first), [], 'the worker no longer sees the offer of a cancelled request');
      const afterCancel = await rpc(customer, 'retry_service_dispatch', { p_request_id: first });
      assert.equal((await afterCancel.json()).outcome, 'cancelled', 'a cancelled request cannot be retried');

      query(`update public.worker_public_profiles set accepting_jobs = false where worker_id='${worker.id}';`);
      const other = await submit(customer, 'Chập điện phòng khách');
      const lostTurn = await say(customer, proposal('Mời thêm thợ cho yêu cầu hai', 'service_request_redispatch', seen => ({ request_id: other, rounds: dispatchOf(seen, other).rounds })));
      const lostApproval = approvalOf(lostTurn);
      query(`update public.worker_public_profiles set accepting_jobs = true where worker_id='${worker.id}';`);
      const offline = async (url, init) => {
        if (String(url).includes('/rpc/redispatch_service_request')) throw new TypeError('network down');
        return fetch(url, init);
      };
      const unknown = await approve(customer, lostApproval, lostTurn.conversation, 'approve', offline);
      assert.match(text(unknown), /Chưa xác định/, 'an unreachable backend is reported as uncertain, never as done');
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${other}';`), '0');
      const reconciled = await approve(customer, lostApproval, lostTurn.conversation, 'reconcile');
      assert.equal(reconciled.end.type, 'run_completed');
      assert.match(text(reconciled), /Đã mời thêm thợ/);
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${other}';`), '1', 'the reconcile check completes the same retry exactly once');
      const again = await approve(customer, lostApproval, lostTurn.conversation, 'reconcile');
      assert.equal(one(`select count(*) from public.service_invitations where request_id='${other}';`), '1', 'a second check never invites again');
      assert.equal(again.end.type, 'run_completed');
    } finally {
      assert.equal(runtime.verify().id, stack.id);
      const ids = accounts.map(user => `'${user.id}'`).join(',') || 'null';
      query(`begin;
        delete from nestscout_private.kael_approvals where owner_id in (${ids});
        delete from nestscout_private.kael_tool_executions where owner_id in (${ids});
        delete from nestscout_private.kael_tool_audit where actor_id in (${ids});
        delete from public.kael_task_events where owner_id in (${ids});
        delete from public.kael_tasks where owner_id in (${ids});
        delete from public.kael_messages where owner_id in (${ids});
        delete from public.kael_runs where owner_id in (${ids});
        delete from public.kael_conversations where owner_id in (${ids});
        delete from public.notifications where recipient_id in (${ids}) or request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_invitations where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_dispatch_rounds where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_quotes where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_requests where owner_id in (${ids});
        delete from public.worker_public_profiles where worker_id in (${ids});
        delete from nestscout_private.worker_dispatch_eligibility where user_id in (${ids});
        delete from public.worker_access_grants where user_id in (${ids});
        delete from public.consent_events where user_id in (${ids});
        update nestscout_private.auto_dispatch_settings set enabled = ${enabled === 't'}, max_invites = ${maxInvites}, max_rounds = ${maxRounds}, retry_cooldown_minutes = ${cooldown}, max_manual_retries = ${manual}, empty_retry_cooldown_seconds = ${emptyCooldown};
        commit;`);
      for (const user of accounts) {
        const removed = await fetch(`${origin}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
        assert.equal(removed.status, 200, 'remove only this test-created identity');
      }
      assert.equal(query('select count(*) from auth.users;'), initialUsers);
    }
  });
});

test('Kael agrees schedule changes, decides scope, opens disputes and aftercare only through confirmed effects on real Auth and PostgreSQL', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const containers = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(containers.length, 1);
    const query = sql => execFileSync('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    const initialUsers = query('select count(*) from auth.users;');
    const effects = 'job_change_request,job_change_decision,scope_change_decision,service_dispute_open,service_aftercare_open';
    const env = { SUPABASE_URL: `${origin}/`, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey, KAEL_ENABLED_EFFECTS: effects };
    const accounts = [];
    const request = (route, token, body, admin = false) => fetch(`${origin}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const rpc = (user, name, body = {}) => request(`/rest/v1/rpc/${name}`, user.token, body);
    const newUser = async label => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, `${label} provisioning`);
      const user = { id: (await created.json()).id, token: null, label };
      accounts.push(user);
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, `${label} password session`);
      user.token = (await login.json()).access_token;
      return user;
    };
    const send = async (provider, user, action, conversation, mode, fetcher) => {
      while (Number(query(`select count(*) from public.kael_runs where owner_id='${user.id}' and started_at > clock_timestamp() - interval '1 minute';`)) >= 12) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      const handle = createKaelHandler({ env, providers: () => (provider ? [provider] : []), log: () => {}, ...(fetcher ? { fetcher } : {}) });
      const response = await handle(new Request(`${origin}/functions/v1/kael`, {
        method: 'POST', headers: { authorization: `Bearer ${user.token}`, apikey: publicKey, 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: randomUUID(), conversation_id: conversation, mode, action }),
      }));
      assert.equal(response.status, 200, `${user.label} turn is accepted`);
      const events = (await response.text()).trim().split('\n').map(line => parseKaelEvent(line));
      const sequence = createKaelSequence();
      for (const event of events) {
        assert.ok(event, 'every gateway event satisfies the mobile parser');
        assert.equal(sequence(event), 'accept');
      }
      return { events, conversation: events[0].conversation_id, end: events.at(-1) };
    };
    const approve = (user, mode, approval, conversation, type = 'approve', fetcher) => send(null, user, { type, approval_id: approval.id, fingerprint: approval.fingerprint }, conversation, mode, fetcher);
    const approvalOf = result => result.events.find(event => event.type === 'approval_required')?.approval;
    const text = result => result.events.filter(event => event.type === 'message_delta').map(event => event.text).join('');
    const one = sql => query(sql);
    const propose = async (user, mode, read, title, build) => {
      let seen = null;
      let planned = null;
      const create = call('task_create', { title, kind: 'workflow_action', status: 'running', note: '' });
      const finish = request => { planned = lastToolResults(request)[0]; return { text: ['Mời bạn xác nhận trong ứng dụng.'] }; };
      const steps = read
        ? [{ tools: [call(read, read === 'customer_requests' ? { limit: 10 } : {})] }, request => { seen = lastToolResults(request)[0]; return { tools: [create] }; },
          request => ({ tools: [build(lastToolResults(request)[0].task.id, seen)] }), finish]
        : [{ tools: [create] }, request => ({ tools: [build(lastToolResults(request)[0].task.id, null)] }), finish];
      const turn = await send(scriptedProvider('anthropic', steps), user, { type: 'message', text: 'Synthetic agreed change message' }, null, mode);
      return { turn, approval: approvalOf(turn), planned, conversation: turn.conversation };
    };
    const lostAfterCommit = name => async (url, init) => {
      const response = await fetch(url, init);
      if (String(url).includes(`/rpc/${name}`)) throw new TypeError('connection reset after commit');
      return response;
    };
    const fixtureJob = (customer, worker, stage) => {
      const ids = { request: randomUUID(), quote: randomUUID(), invitation: randomUUID(), job: randomUUID() };
      query(`insert into public.service_requests (id, owner_id, submission_key, description) values ('${ids.request}', '${customer.id}', '${randomUUID()}', 'Việc thử nghiệm đổi thỏa thuận');
        insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
          ('${ids.quote}', '${ids.request}', 1, 'Phạm vi gốc', 100000, 'VND', now() + interval '1 day', now(), '${customer.id}');
        insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
          ('${ids.invitation}', '${ids.request}', '${ids.quote}', '${worker.id}', now() + interval '1 day', 'accepted');
        insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version) values
          ('${ids.job}', '${ids.request}', '${ids.quote}', '${ids.invitation}', '${worker.id}', '${stage}', 1);`);
      return ids;
    };
    try {
      const customer = await newUser('Customer');
      const stranger = await newUser('Stranger');
      const worker = await newUser('Worker');
      query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values
          ('${customer.id}', 'ai_sharing', true, '2026-11-09'), ('${stranger.id}', 'ai_sharing', true, '2026-11-09'), ('${worker.id}', 'ai_sharing', true, '2026-11-09');
        insert into public.worker_access_grants (user_id) values ('${worker.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${worker.id}', 'local_fixture', true);`);
      const strangerChat = (await send(scriptedProvider('anthropic', [{ text: ['Xin chào.'] }]), stranger, { type: 'message', text: 'Xin chào' }, null, 'client')).conversation;

      const reschedule = fixtureJob(customer, worker, 'assigned');
      const future = new Date(Date.now() + 36 * 3600 * 1000).toISOString();
      const asked = await propose(customer, 'client', 'customer_requests', 'Đổi lịch', (task, seen) => {
        const job = seen.requests.find(row => row.request_id === reschedule.request).job;
        return call('job_change_request', { task_id: task, job_id: job.job_id, job_version: job.version, kind: 'reschedule', proposed_for: future, reason: 'Khách bận đột xuất' });
      });
      assert.equal(asked.approval.tool, 'job_change_request');
      assert.equal(asked.approval.details['Đề nghị'], 'Đổi lịch');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${reschedule.job}';`), '0', 'a proposed change writes nothing');
      const typed = await send(scriptedProvider('anthropic', [{ text: ['Đồng ý rồi.'] }]), customer, { type: 'message', text: 'Đồng ý' }, asked.conversation, 'client');
      assert.equal(typed.end.type, 'run_completed');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${reschedule.job}';`), '0', 'typing agreement in chat never confirms');
      assert.equal((await approve(customer, 'client', { ...asked.approval, fingerprint: 'f'.repeat(64) }, asked.conversation)).end.code, 'approval_invalid', 'a forged fingerprint is refused');
      assert.equal((await approve(stranger, 'client', asked.approval, strangerChat)).end.code, 'approval_invalid', 'another account cannot use the approval');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${reschedule.job}';`), '0');
      const lost = await approve(customer, 'client', asked.approval, asked.conversation, 'approve', lostAfterCommit('request_job_change'));
      assert.match(text(lost), /Chưa xác định/, 'a lost response is reported as uncertain, never as done');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${reschedule.job}';`), '1', 'the proposal committed once');
      const reconciled = await approve(customer, 'client', asked.approval, asked.conversation, 'reconcile');
      assert.equal(reconciled.end.type, 'run_completed');
      assert.match(text(reconciled), /CHƯA có hiệu lực/);
      assert.equal((await approve(customer, 'client', asked.approval, asked.conversation, 'reconcile')).end.type, 'run_completed');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${reschedule.job}';`), '1', 'checking again never proposes twice');
      assert.equal(one(`select status || ':' || (requested_by = '${customer.id}') from public.job_change_requests where job_id='${reschedule.job}';`), 'pending:true');
      assert.equal(one(`select stage || ':' || version from public.service_jobs where id='${reschedule.job}';`), 'assigned:1', 'no schedule or job changed before consent');
      const changeId = one(`select id from public.job_change_requests where job_id='${reschedule.job}';`);
      assert.equal(one(`select outcome from nestscout_private.kael_approvals where id='${asked.approval.id}';`), 'succeeded');

      let second;
      const again = await propose(customer, 'client', null, 'Đổi lịch lần hai', task => call('job_change_request', { task_id: task, job_id: reschedule.job, job_version: 1, kind: 'cancel', proposed_for: '', reason: 'Đổi ý' }));
      second = again.planned.error;
      assert.equal(second, 'change_already_pending');
      assert.equal(again.approval, undefined, 'a second pending proposal is never offered for confirmation');

      const ownDecision = await propose(customer, 'client', null, 'Tự đồng ý', task => call('job_change_decision', { task_id: task, change_id: changeId, job_version: 1, decision: 'agreed' }));
      assert.equal(ownDecision.planned.error, 'wrong_party');
      assert.equal(ownDecision.approval, undefined, 'the requester cannot consent on behalf of the other party');
      const strangerDecision = await propose(stranger, 'client', null, 'Người lạ', task => call('job_change_decision', { task_id: task, change_id: changeId, job_version: 1, decision: 'agreed' }));
      assert.notEqual(strangerDecision.planned.error, undefined);
      assert.equal(strangerDecision.approval, undefined, 'a stranger cannot decide the proposal');

      const consent = await propose(worker, 'worker', 'worker_jobs', 'Đồng ý đổi lịch', (task, seen) => {
        const job = seen.jobs.find(row => row.job_id === reschedule.job);
        assert.equal(job.job_change.change_id, changeId);
        assert.equal(job.job_change.proposed_by_you, false);
        return call('job_change_decision', { task_id: task, change_id: job.job_change.change_id, job_version: job.version, decision: 'agreed' });
      });
      assert.equal(consent.approval.tool, 'job_change_decision');
      assert.equal(one(`select status from public.job_change_requests where id='${changeId}';`), 'pending', 'a proposed consent changes nothing');
      const agreed = await approve(worker, 'worker', consent.approval, consent.conversation);
      assert.equal(agreed.end.type, 'run_completed');
      assert.match(text(agreed), /Đã đồng ý đổi lịch/);
      assert.equal(one(`select status || ':' || (decided_by = '${worker.id}') from public.job_change_requests where id='${changeId}';`), 'agreed:true', 'the decision is the Worker decision under the Worker session');
      assert.equal((await approve(worker, 'worker', consent.approval, consent.conversation)).end.type, 'run_completed');
      assert.equal(one(`select status from public.job_change_requests where id='${changeId}';`), 'agreed', 'replaying the consent changes nothing');

      const workerSide = fixtureJob(customer, worker, 'assigned');
      const workerAsk = await propose(worker, 'worker', 'worker_jobs', 'Thợ đề nghị đổi lịch', (task, seen) => {
        const job = seen.jobs.find(row => row.job_id === workerSide.job);
        return call('job_change_request', { task_id: task, job_id: job.job_id, job_version: job.version, kind: 'reschedule', proposed_for: future, reason: 'Kẹt xe' });
      });
      assert.equal(workerAsk.approval.tool, 'job_change_request');
      assert.equal(workerAsk.approval.details['Công việc'], 'Việc thử nghiệm đổi thỏa thuận', 'a Worker card names the job it changes');
      assert.equal(workerAsk.approval.details['Lịch hiện tại'], 'Chưa chốt giờ cụ thể', 'a Worker card reads the current schedule of the job it changes');

      const racing = fixtureJob(customer, worker, 'assigned');
      const cancelAsk = await propose(customer, 'client', null, 'Đề nghị hủy', task => call('job_change_request', { task_id: task, job_id: racing.job, job_version: 1, kind: 'cancel', proposed_for: '', reason: 'Không cần nữa' }));
      assert.match(text(await approve(customer, 'client', cancelAsk.approval, cancelAsk.conversation)), /CHƯA có hiệu lực/);
      const raceChange = one(`select id from public.job_change_requests where job_id='${racing.job}';`);
      const agree = await propose(worker, 'worker', null, 'Đồng ý hủy', task => call('job_change_decision', { task_id: task, change_id: raceChange, job_version: 1, decision: 'agreed' }));
      const withdraw = await propose(customer, 'client', null, 'Rút đề nghị', task => call('job_change_decision', { task_id: task, change_id: raceChange, job_version: 1, decision: 'withdrawn' }));
      assert.equal(agree.approval.tool, 'job_change_decision');
      assert.equal(withdraw.approval.tool, 'job_change_decision');
      await Promise.all([approve(worker, 'worker', agree.approval, agree.conversation), approve(customer, 'client', withdraw.approval, withdraw.conversation)]);
      const raceStatus = one(`select status from public.job_change_requests where id='${raceChange}';`);
      const released = one(`select count(*) from public.service_job_releases where request_id='${racing.request}';`);
      const agreedWon = released === '1';
      assert.equal(raceStatus, agreedWon ? '' : 'withdrawn', 'the stored outcome is either an agreed cancellation that released the job or a withdrawal that left it assigned');
      assert.equal(one(`select count(*) from public.service_jobs where id='${racing.job}';`), agreedWon ? '0' : '1');
      assert.equal(one(`select count(*) from nestscout_private.kael_approvals where id in ('${agree.approval.id}','${withdraw.approval.id}') and outcome='succeeded';`), '1', 'exactly one of the two competing approvals succeeded');
      assert.equal(one(`select outcome='succeeded' from nestscout_private.kael_approvals where id='${agreedWon ? agree.approval.id : withdraw.approval.id}';`), 't', 'the successful approval is the one that matches the stored outcome');

      const scope = fixtureJob(customer, worker, 'working');
      const lateCancel = await propose(customer, 'client', null, 'Hủy khi thợ đang làm', task => call('job_change_request', { task_id: task, job_id: scope.job, job_version: Number(one(`select version from public.service_jobs where id='${scope.job}';`)), kind: 'cancel', proposed_for: '', reason: 'Đổi ý' }));
      assert.deepEqual([lateCancel.planned.error, lateCancel.approval], ['work_already_started', undefined], 'a proposal nobody could agree to is never offered');
      const seedPriorScope = (label, amount, detail = '') => {
        const version = Number(one(`select version from public.service_jobs where id='${scope.job}';`));
        query(`begin;
          set local role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${worker.id}","role":"authenticated"}', true);
          select public.propose_service_scope('${scope.job}', ${version}, '${randomUUID()}', 'Phạm vi ${label}${detail}', ${amount}, 'Phát sinh ${label}');
          commit;`);
      };
      seedPriorScope('một', 150000);
      const scopeAsk = async (title, decision = 'approved') => propose(customer, 'client', 'customer_requests', title, (task, seen) => {
        const row = seen.requests.find(item => item.request_id === scope.request);
        return call('scope_change_decision', { task_id: task, proposal_id: row.scope_proposal.proposal_id, job_version: row.job.version, sequence: row.scope_proposal.sequence, decision });
      });
      const firstScope = await scopeAsk('Đồng ý phạm vi một');
      assert.equal(firstScope.planned.error, 'production_pricing_unavailable', 'Kael cannot prepare a positive scope approval from local fixture pricing');
      assert.equal(firstScope.approval, undefined);
      const firstProposal = one(`select id from public.service_scope_changes where job_id='${scope.job}' and sequence=1;`);
      assert.equal(one(`select decision from public.service_scope_changes where id='${firstProposal}';`), 'pending', 'a proposed decision changes nothing');
      const rejectScope = await scopeAsk('Từ chối phạm vi một', 'rejected');
      assert.equal(rejectScope.approval.tool, 'scope_change_decision', 'the Customer can still reject a proposed scope change');
      const direct = await rpc(customer, 'decide_service_scope', { p_proposal_id: firstProposal, p_job_version: Number(one(`select version from public.service_jobs where id='${scope.job}';`)), p_sequence: 1, p_decision: 'rejected' });
      assert.equal(direct.status, 200, 'the Customer rejects the proposal in the app before confirming in chat');
      const staleScope = await approve(customer, 'client', rejectScope.approval, rejectScope.conversation);
      assert.equal(staleScope.end.type, 'run_failed', 'an approval for a decided proposal is refused');
      assert.equal(one(`select decision from public.service_scope_changes where id='${firstProposal}';`), 'rejected', 'the stale approval changed nothing');
      assert.notEqual(one(`select outcome from nestscout_private.kael_approvals where id='${rejectScope.approval.id}';`), 'succeeded');
      seedPriorScope('hai', 180000);
      const secondScope = await scopeAsk('Đồng ý phạm vi hai');
      assert.equal(secondScope.planned.error, 'production_pricing_unavailable', 'Kael still refuses unverified local pricing on later proposals');
      assert.equal(secondScope.approval, undefined);
      const secondProposal = one(`select id from public.service_scope_changes where job_id='${scope.job}' and sequence=2;`);
      assert.equal(one(`select decision from public.service_scope_changes where id='${secondProposal}';`), 'pending');
      const secondRejection = await scopeAsk('Từ chối phạm vi hai', 'rejected');
      assert.equal(secondRejection.approval.tool, 'scope_change_decision');
      assert.equal(one(`select decision from public.service_scope_changes where id='${secondProposal}';`), 'pending');
      assert.equal((await approve(customer, 'client', secondRejection.approval, secondRejection.conversation)).end.type, 'run_completed');
      assert.equal(one(`select decision='rejected' and decided_by='${customer.id}' from public.service_scope_changes where id='${secondProposal}';`), 't');
      assert.equal(one(`select outcome from nestscout_private.kael_approvals where id='${secondRejection.approval.id}';`), 'succeeded');
      const projected = await (await rpc(worker, 'worker_jobs')).json();
      assert.equal(projected.find(row => row.job_id === scope.job).amount_minor, 100000, 'a rejected or pending scope proposal does not change the agreed fixture amount');
      assert.equal(one(`select scope from public.service_quotes where id='${scope.quote}';`), 'Phạm vi gốc', 'the original agreement is not rewritten');
      seedPriorScope('ba', 190000, ` ${'Chi tiết phát sinh '.repeat(20)}`);
      const lengthyAsk = await scopeAsk('Đồng ý phạm vi ba');
      assert.equal(lengthyAsk.planned.error, 'production_pricing_unavailable', 'unverified pricing blocks a positive scope decision before any approval is offered');
      assert.equal(lengthyAsk.approval, undefined);

      const disputed = fixtureJob(customer, worker, 'working');
      assert.equal((await rpc(worker, 'submit_service_work', { p_job_id: disputed.job, p_version: 1, p_key: randomUUID(), p_evidence: 'Đã xong' })).status, 200);
      const strangerTry = await propose(worker, 'worker', null, 'Khiếu nại trái quyền', task => call('service_dispute_open', { task_id: task, submission_id: one(`select id from public.service_submissions where job_id='${disputed.job}';`), job_version: 2, reason: 'Thợ tự khiếu nại' }));
      assert.equal(strangerTry.approval, undefined, 'a Worker cannot open a dispute through Kael');
      assert.equal(one(`select count(*) from public.service_cases where job_id='${disputed.job}';`), '0');
      const disputeAsk = await propose(customer, 'client', 'customer_requests', 'Khiếu nại', (task, seen) => {
        const row = seen.requests.find(item => item.request_id === disputed.request);
        return call('service_dispute_open', { task_id: task, submission_id: row.pending_submission.submission_id, job_version: row.job.version, reason: 'Máy vẫn chưa hoạt động' });
      });
      assert.equal(disputeAsk.approval.tool, 'service_dispute_open');
      assert.equal(one(`select count(*) from public.service_cases where job_id='${disputed.job}';`), '0', 'a proposed dispute opens no case');
      const opened = await approve(customer, 'client', disputeAsk.approval, disputeAsk.conversation);
      assert.equal(opened.end.type, 'run_completed');
      assert.match(text(opened), /chưa có kết luận/);
      assert.equal(one(`select count(*) from public.service_cases where job_id='${disputed.job}' and kind='dispute' and opened_by='${customer.id}';`), '1');
      assert.equal(one(`select count(*) from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id='${disputed.job}');`), '0', 'Kael decided no outcome, refund or worker action');
      assert.equal((await approve(customer, 'client', disputeAsk.approval, disputeAsk.conversation)).end.type, 'run_completed');
      assert.equal(one(`select count(*) from public.service_cases where job_id='${disputed.job}';`), '1', 'replaying the approval opens no second case');

      const closed = fixtureJob(customer, worker, 'working');
      assert.equal((await rpc(worker, 'submit_service_work', { p_job_id: closed.job, p_version: 1, p_key: randomUUID(), p_evidence: 'Đã xong' })).status, 200);
      const closedSubmission = one(`select id from public.service_submissions where job_id='${closed.job}';`);
      assert.equal((await rpc(customer, 'decide_service_submission', { p_submission_id: closedSubmission, p_version: 2, p_decision: 'accepted', p_reason: null })).status, 200);
      const before = one(`select to_jsonb(j)::text from public.service_jobs j where j.id='${closed.job}';`);
      const eventsBefore = one(`select count(*) from public.service_job_events where job_id='${closed.job}';`);
      const careAsk = await propose(customer, 'client', 'customer_requests', 'Bảo hành', (task, seen) => {
        const row = seen.requests.find(item => item.request_id === closed.request);
        return call('service_aftercare_open', { task_id: task, job_id: row.job.job_id, job_version: row.job.version, reason: 'Lỗi tái phát sau nghiệm thu' });
      });
      assert.equal(careAsk.approval.tool, 'service_aftercare_open');
      const care = await approve(customer, 'client', careAsk.approval, careAsk.conversation);
      assert.equal(care.end.type, 'run_completed');
      assert.match(text(care), /Đây chưa phải cam kết hoàn tiền/);
      assert.equal(one(`select count(*) from public.service_cases where job_id='${closed.job}' and kind='aftercare' and operation_key='${careAsk.approval.id}';`), '1', 'the case is keyed by the approval');
      assert.equal((await approve(customer, 'client', careAsk.approval, careAsk.conversation, 'reconcile')).end.type, 'run_completed');
      assert.equal(one(`select count(*) from public.service_cases where job_id='${closed.job}' and kind='aftercare';`), '1', 'reconciling never opens a second case');
      assert.equal(one(`select to_jsonb(j)::text from public.service_jobs j where j.id='${closed.job}';`), before, 'the completed job is immutable');
      assert.equal(one(`select count(*) from public.service_job_events where job_id='${closed.job}';`), eventsBefore, 'the completed job history is unchanged');
      const duplicate = await propose(customer, 'client', null, 'Bảo hành lần hai', task => call('service_aftercare_open', { task_id: task, job_id: closed.job, job_version: Number(one(`select version from public.service_jobs where id='${closed.job}';`)), reason: 'Lại lỗi' }));
      assert.equal(duplicate.planned.error, 'aftercare_already_open');
      assert.equal(duplicate.approval, undefined, 'a second unresolved aftercare request is never offered');

      assert.equal(one(`select count(*) from nestscout_private.kael_approvals a where a.owner_id in ('${customer.id}','${worker.id}') and a.status='consumed' and a.outcome='succeeded';`), '7', 'seven confirmed effects were verified, including rejection of a fixture-priced scope proposal');
      assert.equal(one(`select count(*) from nestscout_private.kael_approvals a where a.owner_id in ('${customer.id}','${worker.id}','${stranger.id}') and a.status='consumed' and a.outcome is null;`), '0', 'no consumed approval is left without a recorded outcome');
    } finally {
      assert.equal(runtime.verify().id, stack.id);
      const ids = accounts.map(user => `'${user.id}'`).join(',') || 'null';
      const jobs = `select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids})`;
      query(`begin;
        delete from nestscout_private.kael_approvals where owner_id in (${ids});
        delete from nestscout_private.kael_tool_executions where owner_id in (${ids});
        delete from nestscout_private.kael_tool_audit where actor_id in (${ids});
        delete from public.kael_task_events where owner_id in (${ids});
        delete from public.kael_tasks where owner_id in (${ids});
        delete from public.kael_messages where owner_id in (${ids});
        delete from public.kael_runs where owner_id in (${ids});
        delete from public.kael_conversations where owner_id in (${ids});
        delete from public.notifications where recipient_id in (${ids}) or request_id in (select id from public.service_requests where owner_id in (${ids}));
        set session_replication_role = replica;
        delete from nestscout_private.service_case_events where case_id in (select id from public.service_cases where job_id in (${jobs}));
        delete from nestscout_private.service_case_claims where case_id in (select id from public.service_cases where job_id in (${jobs}));
        delete from nestscout_private.service_case_resolutions where case_id in (select id from public.service_cases where job_id in (${jobs}));
        set session_replication_role = origin;
        delete from public.service_cases where job_id in (${jobs});
        delete from public.job_change_requests where job_id in (${jobs});
        delete from public.service_scope_changes where job_id in (${jobs});
        delete from public.service_submissions where job_id in (${jobs});
        delete from public.service_job_events where job_id in (${jobs});
        set session_replication_role = replica;
        delete from public.service_job_releases where request_id in (select id from public.service_requests where owner_id in (${ids}));
        set session_replication_role = origin;
        delete from public.service_jobs where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_invitations where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_quotes where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_requests where owner_id in (${ids});
        delete from nestscout_private.worker_dispatch_eligibility where user_id in (${ids});
        delete from public.worker_access_grants where user_id in (${ids});
        delete from public.consent_events where user_id in (${ids});
        commit;`);
      for (const user of accounts) {
        const removed = await fetch(`${origin}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
        assert.equal(removed.status, 200, 'remove only this test-created identity');
      }
      assert.equal(query('select count(*) from auth.users;'), initialUsers);
    }
  });
});

test('Kael concludes an effect that never reached the database once, fences late replays and settles concurrent retries on real Auth and PostgreSQL', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const containers = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(containers.length, 1);
    const query = sql => execFileSync('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    const initialUsers = query('select count(*) from auth.users;');
    const env = { SUPABASE_URL: `${origin}/`, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey, KAEL_ENABLED_EFFECTS: 'job_change_request' };
    const accounts = [];
    const request = (route, token, body, admin = false) => fetch(`${origin}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const newUser = async label => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, `${label} provisioning`);
      const user = { id: (await created.json()).id, token: null, label };
      accounts.push(user);
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, `${label} password session`);
      user.token = (await login.json()).access_token;
      return user;
    };
    const send = async (provider, user, action, conversation, mode, fetcher) => {
      while (Number(query(`select count(*) from public.kael_runs where owner_id='${user.id}' and started_at > clock_timestamp() - interval '1 minute';`)) >= 10) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      const handle = createKaelHandler({ env, providers: () => (provider ? [provider] : []), log: () => {}, ...(fetcher ? { fetcher } : {}) });
      const response = await handle(new Request(`${origin}/functions/v1/kael`, {
        method: 'POST', headers: { authorization: `Bearer ${user.token}`, apikey: publicKey, 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: randomUUID(), conversation_id: conversation, mode, action }),
      }));
      assert.equal(response.status, 200, `${user.label} turn is accepted`);
      const events = (await response.text()).trim().split('\n').map(line => parseKaelEvent(line));
      const sequence = createKaelSequence();
      for (const event of events) {
        assert.ok(event, 'every gateway event satisfies the mobile parser');
        assert.equal(sequence(event), 'accept');
      }
      return { events, conversation: events[0].conversation_id, end: events.at(-1) };
    };
    const approve = (user, approval, conversation, type = 'approve', fetcher) => send(null, user, { type, approval_id: approval.id, fingerprint: approval.fingerprint }, conversation, 'client', fetcher);
    const approvalOf = result => result.events.find(event => event.type === 'approval_required')?.approval;
    const text = result => result.events.filter(event => event.type === 'message_delta').map(event => event.text).join('');
    const one = sql => query(sql);
    const dropsRpc = name => async (url, init) => {
      if (String(url).includes(`/rpc/${name}`)) throw new TypeError('connection reset before the request left');
      return fetch(url, init);
    };
    const propose = async (user, job, version, kind, reason) => {
      const create = call('task_create', { title: 'Đổi thỏa thuận', kind: 'workflow_action', status: 'running', note: '' });
      const steps = [{ tools: [create] },
        request => ({ tools: [call('job_change_request', { task_id: lastToolResults(request)[0].task.id, job_id: job, job_version: version, kind, proposed_for: kind === 'reschedule' ? new Date(Date.now() + 36 * 3600 * 1000).toISOString() : '', reason })] }),
        () => ({ text: ['Mời bạn xác nhận trong ứng dụng.'] })];
      const turn = await send(scriptedProvider('anthropic', steps), user, { type: 'message', text: 'Synthetic conclusion message' }, null, 'client');
      return { approval: approvalOf(turn), conversation: turn.conversation };
    };
    const fixtureJob = (customer, worker) => {
      const ids = { request: randomUUID(), quote: randomUUID(), invitation: randomUUID(), job: randomUUID() };
      query(`insert into public.service_requests (id, owner_id, submission_key, description) values ('${ids.request}', '${customer.id}', '${randomUUID()}', 'Việc thử nghiệm kết luận thao tác');
        insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
          ('${ids.quote}', '${ids.request}', 1, 'Phạm vi gốc', 100000, 'VND', now() + interval '1 day', now(), '${customer.id}');
        insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
          ('${ids.invitation}', '${ids.request}', '${ids.quote}', '${worker.id}', now() + interval '1 day', 'accepted');
        insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version) values
          ('${ids.job}', '${ids.request}', '${ids.quote}', '${ids.invitation}', '${worker.id}', 'assigned', 1);`);
      return ids;
    };
    try {
      const customer = await newUser('Customer');
      const worker = await newUser('Worker');
      query(`insert into public.consent_events (user_id, purpose, granted, policy_version) values
          ('${customer.id}', 'ai_sharing', true, '2026-11-09'), ('${worker.id}', 'ai_sharing', true, '2026-11-09');
        insert into public.worker_access_grants (user_id) values ('${worker.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${worker.id}', 'local_fixture', true);`);

      const lostJob = fixtureJob(customer, worker);
      const asked = await propose(customer, lostJob.job, 1, 'cancel', 'Khách đổi ý');
      assert.equal(asked.approval.tool, 'job_change_request');
      const dropped = await approve(customer, asked.approval, asked.conversation, 'approve', dropsRpc('request_job_change'));
      assert.match(text(dropped), /Chưa xác định/, 'a request that never left is not reported as done');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${lostJob.job}';`), '0');
      assert.equal(one(`select count(*) from nestscout_private.kael_operation_fences where owner_id='${customer.id}';`), '0', 'a first attempt never concludes anything');
      const stillOpen = await approve(customer, asked.approval, asked.conversation, 'reconcile', dropsRpc('request_job_change'));
      assert.match(text(stillOpen), /chưa được thực hiện/, 'a reconcile that finds no committed effect says so plainly');
      assert.equal(stillOpen.events.some(event => event.type === 'approval_required'), false, 'a concluded operation offers no further retry');
      assert.equal(one(`select outcome from nestscout_private.kael_approvals where id='${asked.approval.id}';`), 'not_applied');
      assert.equal(one(`select count(*) from nestscout_private.kael_operation_fences where operation_key='${asked.approval.id}' and owner_id='${customer.id}';`), '1');
      assert.equal(one(`select status from public.kael_tasks where id='${asked.approval.task_id}';`), 'waiting_for_input');
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${lostJob.job}';`), '0');
      const late = await request('/rest/v1/rpc/request_job_change', customer.token, { p_job_id: lostJob.job, p_kind: 'cancel', p_proposed_for: null, p_reason: 'Khách đổi ý', p_expected_version: 1, p_operation_key: asked.approval.id });
      assert.equal(late.status, 400, 'a delayed original request carrying the concluded key is refused');
      assert.match(await late.text(), /operation concluded/);
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${lostJob.job}';`), '0', 'the late replay changed nothing');
      const repeated = await approve(customer, asked.approval, asked.conversation, 'approve');
      assert.match(text(repeated), /chưa được thực hiện|xử lý trước đó/);
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${lostJob.job}';`), '0', 'a repeated confirmation executes nothing');
      const direct = await request('/rest/v1/rpc/kael_conclude_effect', customer.token, { p_actor: customer.id, p_run_id: randomUUID(), p_approval_id: asked.approval.id });
      assert.ok([401, 403, 404].includes(direct.status), `a signed-in user cannot conclude an effect (HTTP ${direct.status})`);
      const fresh = await propose(customer, lostJob.job, 1, 'cancel', 'Khách đổi ý lần hai');
      assert.ok(fresh.approval, 'a concluded approval no longer blocks a new one for the same tool');

      const racedJob = fixtureJob(customer, worker);
      const racing = await propose(customer, racedJob.job, 1, 'cancel', 'Chạy đua kiểm tra lại');
      await approve(customer, racing.approval, racing.conversation, 'approve', dropsRpc('request_job_change'));
      const otherChat = (await send(scriptedProvider('anthropic', [{ text: ['Xin chào.'] }]), customer, { type: 'message', text: 'Xin chào' }, null, 'client')).conversation;
      const [first, second] = await Promise.all([
        approve(customer, racing.approval, racing.conversation, 'reconcile'),
        approve(customer, racing.approval, otherChat, 'reconcile'),
      ]);
      assert.equal(one(`select count(*) from public.job_change_requests where job_id='${racedJob.job}';`), '1', 'two simultaneous retries produce exactly one change request');
      const outcomes = [first, second].map(turn => text(turn));
      assert.equal(outcomes.filter(value => /Đã gửi đề nghị tới bên kia/.test(value)).length, 1, 'exactly one retry reports the done effect');
      assert.equal(one(`select count(*) from nestscout_private.kael_operation_fences where operation_key='${racing.approval.id}';`), '0', 'a committed operation is never fenced');
      assert.equal(one(`select outcome from nestscout_private.kael_approvals where id='${racing.approval.id}';`), 'succeeded');

      const session = sql => new Promise((resolve, reject) => {
        const child = spawn('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At']);
        let errors = '';
        child.stderr.on('data', chunk => { errors += chunk; });
        child.on('error', reject);
        child.on('close', code => resolve({ code, errors }));
        child.stdin.end(sql);
      });
      for (const writeFirst of [true, false]) {
        const contested = fixtureJob(customer, worker);
        const contest = await propose(customer, contested.job, 1, 'cancel', writeFirst ? 'Viết trước' : 'Kiểm tra trước');
        await approve(customer, contest.approval, contest.conversation, 'approve', dropsRpc('request_job_change'));
        const holder = session(`begin; select pg_advisory_xact_lock(hashtextextended('kael-operation:${customer.id}:${contest.approval.id}', 0)); select pg_sleep(4); commit;`);
        await new Promise(resolve => setTimeout(resolve, 1500));
        const write = () => session(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${customer.id}","role":"authenticated"}', true);
          select public.request_job_change('${contested.job}', 'cancel', null, '${writeFirst ? 'Viết trước' : 'Kiểm tra trước'}', 1, '${contest.approval.id}'); commit;`);
        const reconcile = () => approve(customer, contest.approval, contest.conversation, 'reconcile');
        const started = [];
        started.push(writeFirst ? write() : reconcile());
        await new Promise(resolve => setTimeout(resolve, 500));
        started.push(writeFirst ? reconcile() : write());
        await holder;
        const finished = await Promise.all(started);
        const written = finished.find(value => value && typeof value.code === 'number');
        const rows = Number(one(`select count(*) from public.job_change_requests where job_id='${contested.job}';`));
        const fences = Number(one(`select count(*) from nestscout_private.kael_operation_fences where operation_key='${contest.approval.id}';`));
        const outcome = one(`select outcome from nestscout_private.kael_approvals where id='${contest.approval.id}';`);
        assert.equal(rows + fences, 1, 'an operation either committed or was fenced, never both and never neither');
        assert.equal(written.code === 0, rows === 1, 'the late write succeeds only when no fence was written');
        assert.equal(outcome, rows === 1 ? 'succeeded' : 'not_applied', 'the recorded outcome matches what the database holds');
        if (rows === 0) assert.match(written.errors, /operation concluded/);
      }
    } finally {
      assert.equal(runtime.verify().id, stack.id);
      const ids = accounts.map(user => `'${user.id}'`).join(',') || 'null';
      const jobs = `select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id in (${ids})`;
      query(`begin;
        set session_replication_role = replica;
        delete from nestscout_private.kael_operation_fences where owner_id in (${ids});
        set session_replication_role = origin;
        delete from nestscout_private.kael_approvals where owner_id in (${ids});
        delete from nestscout_private.kael_tool_executions where owner_id in (${ids});
        delete from nestscout_private.kael_tool_audit where actor_id in (${ids});
        delete from public.kael_task_events where owner_id in (${ids});
        delete from public.kael_tasks where owner_id in (${ids});
        delete from public.kael_messages where owner_id in (${ids});
        delete from public.kael_runs where owner_id in (${ids});
        delete from public.kael_conversations where owner_id in (${ids});
        delete from public.notifications where recipient_id in (${ids}) or request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.job_change_requests where job_id in (${jobs});
        delete from public.service_job_events where job_id in (${jobs});
        set session_replication_role = replica;
        delete from public.service_job_releases where request_id in (select id from public.service_requests where owner_id in (${ids}));
        set session_replication_role = origin;
        delete from public.service_jobs where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_invitations where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_quotes where request_id in (select id from public.service_requests where owner_id in (${ids}));
        delete from public.service_requests where owner_id in (${ids});
        delete from nestscout_private.worker_dispatch_eligibility where user_id in (${ids});
        delete from public.worker_access_grants where user_id in (${ids});
        delete from public.consent_events where user_id in (${ids});
        commit;`);
      for (const user of accounts) {
        const removed = await fetch(`${origin}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
        assert.equal(removed.status, 200, 'remove only this test-created identity');
      }
      assert.equal(query('select count(*) from auth.users;'), initialUsers);
    }
  });
});

const barrierNamespace = 1638597420;
const uuidPattern = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function connect() {
  const stack = localRuntime().verify();
  const ids = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
  assert.equal(ids.length, 1);
  assert.match(ids[0], /^[a-f0-9]{12,64}$/);
  const args = ['exec', '-i', ids[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
  const query = sql => execFileSync('docker', args, { input: sql, encoding: 'utf8' });
  const run = sql => new Promise((resolve, reject) => {
    const child = spawn('docker', args);
    let output = '';
    let errors = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errors += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output, errors, finished: Date.now() }));
    child.stdin.end(sql);
  });
  return { query, run };
}

const asUser = (user, sql) => `begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true); ${sql} commit;`;
const result = output => output.split('\n').find(line => line.startsWith('RESULT:'))?.slice(7).trim();
const lastUuid = output => output.match(uuidPattern)?.at(-1);
const list = ids => ids.map(id => `'${id}'`).join(',');

async function waitForRaceBarrier(query, key) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (query(`select pg_try_advisory_lock(${barrierNamespace}, ${key});`).trim() === 'f') return;
    await pause(100);
  }
  throw new Error('The lock holder did not acquire its barrier');
}

async function waitForQueuedContender(query, finished) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const running = finished.filter(done => !done).length;
    if (running === 0) return;
    const waiting = Number(query(`select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock';`).trim());
    if (waiting >= running) return;
    await pause(100);
  }
  throw new Error('A contender neither queued on the held lock nor finished');
}

async function holdingLock(db, lockStatement, contenders, minimumSeconds = 0) {
  const key = barrierKey();
  const gateKey = key + 1;
  const holder = db.run(`begin; ${lockStatement} select pg_advisory_xact_lock(${barrierNamespace}, ${key}); do $$ declare deadline timestamptz := clock_timestamp() + interval '300 seconds'; earliest timestamptz := clock_timestamp() + interval '${minimumSeconds} seconds'; begin while clock_timestamp() < deadline and (clock_timestamp() < earliest or not exists (select 1 from pg_locks where locktype = 'advisory' and classid = ${barrierNamespace} and objid = ${gateKey} and granted)) loop perform pg_sleep(0.05); end loop; end $$; commit;`);
  await waitForRaceBarrier(db.query, key);
  const running = [];
  const finished = [];
  for (const [index, contender] of contenders.entries()) {
    finished.push(false);
    const run = db.run(contender);
    run.then(() => { finished[index] = true; }, () => { finished[index] = true; });
    running.push(run);
    await waitForQueuedContender(db.query, finished);
  }
  const release = db.run(`select pg_advisory_lock(${barrierNamespace}, ${gateKey}); select pg_sleep(60);`);
  const held = await holder;
  db.query(`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and classid = ${barrierNamespace} and objid = ${gateKey} and granted;`);
  await release;
  assert.equal(held.code, 0);
  return Promise.all(running);
}

const holdingRequestLock = (db, request, contenders, minimumSeconds) => holdingLock(db, `select id from public.service_requests where id='${request}' for update;`, contenders, minimumSeconds);
const holdingEscalationLock = (db, escalation, contenders) => holdingLock(db, `select id from public.service_job_escalations where id='${escalation}' for update;`, contenders);
const holdingJobLock = (db, job, contenders) => holdingLock(db, `select id from public.service_jobs where id='${job}' for update;`, contenders);

function world(db, options) {
  const settings = JSON.parse(db.query('select row_to_json(s) from nestscout_private.auto_dispatch_settings s;').trim());
  const users = [];
  const requests = [];
  const tuned = { enabled: true, max_invites: 1, offer_minutes: 30, retry_cooldown_minutes: 5, max_rounds: 3, max_manual_retries: 3,
    empty_retry_cooldown_seconds: 60, max_invites_per_worker: 2, reinvite_declined_after_minutes: 1440, reinvite_expired_after_minutes: 60, ...options };
  db.query(`update nestscout_private.auto_dispatch_settings set ${Object.entries(tuned).map(([key, value]) => `${key} = ${value}`).join(', ')};`);
  return {
    customer() {
      const id = randomUUID();
      users.push(id);
      db.query(`insert into auth.users (id, aud, role) values ('${id}', 'authenticated', 'authenticated');`);
      return id;
    },
    worker() {
      const id = randomUUID();
      users.push(id);
      db.query(`insert into auth.users (id, aud, role) values ('${id}', 'authenticated', 'authenticated');
        insert into public.worker_access_grants (user_id) values ('${id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${id}', 'local_fixture', true);
        insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs)
          values ('${id}', 'Race worker', 'Thợ điện', 'Quận 7', 5, 'Race', array['Điện'], array['electric'], true);`);
      return id;
    },
    operator() {
      const id = randomUUID();
      users.push(id);
      db.query(`insert into auth.users (id, aud, role) values ('${id}', 'authenticated', 'authenticated');
        select nestscout_private.grant_beta_operator('${id}', 'race test operator', 30);`);
      return id;
    },
    request(customer) {
      const output = db.query(asUser(customer, `select 'RESULT:' || public.submit_service_request('${randomUUID()}', 'Race request', 'Quận 7', 'electric');`));
      const id = result(output);
      requests.push(id);
      const quote = db.query(`select id from public.service_quotes where request_id='${id}' order by version desc limit 1;`).trim();
      return { id, quote };
    },
    accept(customer, request) {
      db.query(asUser(customer, `select public.accept_service_quote('${request.quote}', 1);`));
    },
    invitation(request, worker) {
      return db.query(`select id from public.service_invitations where request_id='${request.id}' and worker_id='${worker}' order by created_at desc limit 1;`).trim();
    },
    count(sql) {
      return Number(db.query(`select 'RESULT:' || count(*) from (${sql}) counted;`).split('\n').find(line => line.startsWith('RESULT:')).slice(7));
    },
    dispose() {
      try {
        const ids = list(requests);
        if (requests.length > 0) {
          db.query(`set session_replication_role = replica;
            delete from nestscout_private.worker_payout_events where payout_id in (select p.id from nestscout_private.worker_payouts p
              join nestscout_private.job_settlements s on s.id = p.settlement_id where s.request_id in (${ids}));
            delete from nestscout_private.worker_payouts where settlement_id in (select s.id from nestscout_private.job_settlements s where s.request_id in (${ids}));
            delete from nestscout_private.service_case_claims where case_id in (select c.id from public.service_cases c
              join public.service_jobs j on j.id = c.job_id where j.request_id in (${ids}));
            delete from nestscout_private.service_case_events where case_id in (select c.id from public.service_cases c
              join public.service_jobs j on j.id = c.job_id where j.request_id in (${ids}));
            delete from nestscout_private.service_job_adjustments where job_id in (select id from public.service_jobs where request_id in (${ids}));
            delete from nestscout_private.service_case_resolutions where case_id in (select c.id from public.service_cases c
              join public.service_jobs j on j.id = c.job_id where j.request_id in (${ids}));
            delete from nestscout_private.refund_events where refund_id in (select r.id from nestscout_private.service_refunds r
              join public.service_deposit_intents i on i.id = r.intent_id where i.request_id in (${ids}));
            delete from nestscout_private.service_refunds where intent_id in (select id from public.service_deposit_intents where request_id in (${ids}));
            delete from nestscout_private.payment_evidence where intent_id in (select id from public.service_deposit_intents where request_id in (${ids}));
            delete from nestscout_private.deposit_consents where intent_id in (select id from public.service_deposit_intents where request_id in (${ids}));
            delete from nestscout_private.job_signoffs where job_id in (select id from public.service_jobs where request_id in (${ids}));
            delete from nestscout_private.job_settlements where request_id in (${ids});
            delete from nestscout_private.service_case_resolutions where case_id in (select c.id from public.service_cases c
              join public.service_jobs j on j.id = c.job_id where j.request_id in (${ids}));
            delete from public.service_cases where job_id in (select id from public.service_jobs where request_id in (${ids}));
            delete from public.service_submissions where job_id in (select id from public.service_jobs where request_id in (${ids}));
            delete from public.service_deposit_intents where request_id in (${ids});
            delete from public.service_booking_holds where request_id in (${ids});
            delete from public.service_job_escalations where request_id in (${ids});
            delete from public.service_job_events where job_id in (select id from public.service_jobs where request_id in (${ids}));
            delete from public.service_jobs where request_id in (${ids});
            delete from public.service_job_releases where request_id in (${ids});
            delete from public.service_invitations where request_id in (${ids});
            delete from public.service_dispatch_rounds where request_id in (${ids});
            delete from public.notifications where request_id in (${ids});
            delete from nestscout_private.conduct_events where request_id in (${ids});
            delete from public.service_quotes where request_id in (${ids});
            delete from public.service_requests where id in (${ids});
            set session_replication_role = origin;`);
        }
        if (users.length > 0) {
          db.query(`delete from nestscout_private.operator_grants where user_id in (${list(users)});
            delete from nestscout_private.operator_grant_events where user_id in (${list(users)});
            delete from public.kael_autonomy where user_id in (${list(users)});
            delete from public.notifications where recipient_id in (${list(users)});
            delete from public.worker_public_profiles where worker_id in (${list(users)});
            delete from nestscout_private.worker_dispatch_eligibility where user_id in (${list(users)});
            delete from public.worker_access_grants where user_id in (${list(users)});
            delete from auth.users where id in (${list(users)});`);
        }
      } finally {
        db.query(`update nestscout_private.auto_dispatch_settings set ${Object.keys(tuned).map(key => `${key} = ${settings[key]}`).join(', ')};`);
      }
    },
  };
}

const raceOutcomes = [];

test('cancelling while a worker accepts ends cancelled in either order', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const cancelFirst of [false, true, false, true]) {
      const env = world(db, {});
      try {
        const customer = env.customer();
        const worker = env.worker();
        const request = env.request(customer);
        env.accept(customer, request);
        const invitation = env.invitation(request, worker);
        const acceptSql = asUser(worker, `select 'RESULT:ok:' || public.accept_service_invitation('${invitation}', '${request.quote}', 1);`);
        const cancelSql = asUser(customer, `select 'RESULT:ok:' || public.cancel_service_request('${request.id}');`);
        const [first, second] = await holdingRequestLock(db, request.id, cancelFirst ? [cancelSql, acceptSql] : [acceptSql, cancelSql]);
        const accept = cancelFirst ? second : first;
        const cancel = cancelFirst ? first : second;
        const jobs = env.count(`select 1 from public.service_jobs where request_id='${request.id}'`);
        const cancelled = env.count(`select 1 from public.service_requests where id='${request.id}' and cancelled_at is not null`);
        assert.equal(cancel.code, 0, cancel.errors);
        assert.equal(jobs, 0, 'No job survives a cancellation made before the Worker sets out');
        assert.equal(cancelled, 1);
        assert.equal(accept.code === 0, !cancelFirst, accept.errors);
        const released = env.count(`select 1 from public.service_job_releases where request_id='${request.id}' and reason='customer_cancelled'`);
        if (accept.code === 0) {
          assert.equal(released, 1, 'An accepted job is archived as cancelled by the Customer');
          assert.equal(env.count(`select 1 from public.service_invitations where id='${invitation}' and state='accepted'`), 1);
        } else {
          assert.equal(released, 0);
          assert.match(accept.errors, /request cancelled/);
          assert.equal(env.count(`select 1 from public.service_invitations where id='${invitation}' and state='cancelled'`), 1);
        }
        raceOutcomes.push(`cancel_vs_accept winner=${accept.code === 0 ? 'accept' : 'cancel'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('cancelling while a retry runs leaves no live invitation', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const cancelFirst of [false, true]) {
      const env = world(db, {});
      try {
        const customer = env.customer();
        const request = env.request(customer);
        env.accept(customer, request);
        assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}'`), 0, 'No worker exists yet');
        const worker = env.worker();
        const retrySql = asUser(customer, `select 'RESULT:' || (public.retry_service_dispatch('${request.id}') ->> 'outcome');`);
        const cancelSql = asUser(customer, `select 'RESULT:' || public.cancel_service_request('${request.id}');`);
        const [first, second] = await holdingRequestLock(db, request.id, cancelFirst ? [cancelSql, retrySql] : [retrySql, cancelSql]);
        const retry = cancelFirst ? second : first;
        const cancel = cancelFirst ? first : second;
        assert.equal(cancel.code, 0, 'Cancelling an unassigned request always succeeds');
        assert.equal(env.count(`select 1 from public.service_requests where id='${request.id}' and cancelled_at is not null`), 1);
        assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and state='open'`), 0, 'No invitation survives a successful cancel');
        const retryOutcome = result(retry.output);
        assert.ok(cancelFirst ? retryOutcome === 'cancelled' : retryOutcome === 'invited', `retry outcome ${retryOutcome}`);
        if (!cancelFirst) {
          assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${worker}' and state='cancelled'`), 1);
        }
        raceOutcomes.push(`cancel_vs_retry first=${cancelFirst ? 'cancel' : 'retry'} retry=${retryOutcome}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('two simultaneous retries produce one search, one round and one invitation', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, {});
    try {
      const customer = env.customer();
      const request = env.request(customer);
      env.accept(customer, request);
      env.worker();
      env.worker();
      const retrySql = asUser(customer, `select 'RESULT:' || (public.retry_service_dispatch('${request.id}') ->> 'outcome');`);
      const [first, second] = await holdingRequestLock(db, request.id, [retrySql, retrySql]);
      const seen = [result(first.output), result(second.output)].sort();
      assert.deepEqual(seen, ['already_searching', 'invited']);
      assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}'`), 1);
      assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}' and reason='manual_retry'`), 1);
      assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}'`), 2);
      raceOutcomes.push(`double_retry raceOutcomes=${seen.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('declining and accepting the same offer at once never redispatches an assigned request', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const declineFirst of [false, true, false, true]) {
      const env = world(db, {});
      try {
        const customer = env.customer();
        const worker = env.worker();
        const spare = env.worker();
        const request = env.request(customer);
        env.accept(customer, request);
        const firstInvited = env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${worker}'`) === 1 ? worker : spare;
        const other = firstInvited === worker ? spare : worker;
        const invitation = env.invitation(request, firstInvited);
        const acceptSql = asUser(firstInvited, `select 'RESULT:' || public.accept_service_invitation('${invitation}', '${request.quote}', 1);`);
        const declineSql = asUser(firstInvited, `select 'RESULT:' || public.decline_service_invitation('${invitation}', '${request.quote}', 1);`);
        const [first, second] = await holdingRequestLock(db, request.id, declineFirst ? [declineSql, acceptSql] : [acceptSql, declineSql]);
        const decline = declineFirst ? first : second;
        const accept = declineFirst ? second : first;
        assert.notEqual(accept.code === 0, decline.code === 0, 'Exactly one of accept and decline may win');
        if (accept.code === 0) {
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 1);
          assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${other}'`), 0, 'No redispatch after assignment');
          assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}' and reason='declined'`), 0);
        } else {
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0);
          assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${other}' and state='open'`), 1, 'The decline reaches the next worker');
        }
        raceOutcomes.push(`decline_vs_accept winner=${accept.code === 0 ? 'accept' : 'decline'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('an offer that lapses while acceptance waits is refused and swept exactly once', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, {});
    try {
      const customer = env.customer();
      const worker = env.worker();
      const next = env.worker();
      const request = env.request(customer);
      env.accept(customer, request);
      const first = env.invitation(request, worker) ? worker : next;
      const second = first === worker ? next : worker;
      const invitation = env.invitation(request, first);
      db.query(`update public.service_invitations set expires_at = clock_timestamp() + interval '2 seconds' where id='${invitation}';`);
      const acceptSql = asUser(first, `select 'RESULT:' || public.accept_service_invitation('${invitation}', '${request.quote}', 1);`);
      const autoSql = `select 'RESULT:' || coalesce(nestscout_private.auto_accept_invitation('${invitation}')::text, 'none');`;
      const [accept, auto] = await holdingRequestLock(db, request.id, [acceptSql, autoSql], 3);
      assert.notEqual(accept.code, 0);
      assert.match(accept.errors, /invitation expired/);
      assert.equal(result(auto.output), 'none', 'A lapsed offer is never auto-accepted');
      assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0);
      const sweeps = await Promise.all([db.run(`select 'RESULT:' || nestscout_private.sweep_expired_invitations();`), db.run(`select 'RESULT:' || nestscout_private.sweep_expired_invitations();`)]);
      const handled = sweeps.map(sweep => Number(result(sweep.output))).sort();
      assert.equal(handled[0] + handled[1], 1, 'Concurrent ticks handle the lapse exactly once');
      assert.equal(env.count(`select 1 from public.service_invitations where id='${invitation}' and state='expired'`), 1);
      assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${second}' and state='open'`), 1);
      assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}' and reason='expired'`), 1);
      raceOutcomes.push(`expiry_vs_accept sweeps=${handled.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('overlapping sweeper ticks never double invite or double notify', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, { max_rounds: 1 });
    try {
      const customer = env.customer();
      env.worker();
      env.worker();
      const requests = [];
      for (let index = 0; index < 4; index += 1) {
        const request = env.request(customer);
        env.accept(customer, request);
        requests.push(request);
      }
      db.query(`update public.service_invitations set expires_at = clock_timestamp() - interval '1 minute' where request_id in (${list(requests.map(request => request.id))}) and state='open';`);
      const ticks = await Promise.all([1, 2, 3].map(() => db.run(`select 'RESULT:' || nestscout_private.sweep_expired_invitations();`)));
      assert.ok(ticks.every(tick => tick.code === 0));
      for (let settle = 0; settle < 3; settle += 1) db.query('select nestscout_private.sweep_expired_invitations();');
      for (const request of requests) {
        assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and state='expired'`), 1);
        assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}'`), 2, 'One initial round and one sweeper round');
        assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='dispatch_exhausted'`), 1, 'One exhaustion notice per request');
      }
      raceOutcomes.push(`overlapping_sweepers ticks=${ticks.map(tick => result(tick.output)).join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('a worker releasing and the customer reassigning at once end in exactly one handover', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const releaseFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const workerA = env.worker();
        const workerB = env.worker();
        const request = env.request(customer);
        env.accept(customer, request);
        const holder = env.invitation(request, workerA) ? workerA : workerB;
        const invitation = env.invitation(request, holder);
        db.query(asUser(holder, `select public.accept_service_invitation('${invitation}', '${request.quote}', 1);`));
        db.query(`update public.service_jobs set created_at = clock_timestamp() - interval '3 hours' where request_id='${request.id}';`);
        const job = JSON.parse(db.query(`select row_to_json(j) from (select id, version from public.service_jobs where request_id='${request.id}') j;`).trim());
        const releaseSql = asUser(holder, `select 'RESULT:' || (public.release_service_job('${job.id}', ${job.version}, '${randomUUID()}', 'unavailable') ->> 'outcome');`);
        const reassignSql = asUser(customer, `select 'RESULT:' || (public.request_service_reassignment('${request.id}', '${randomUUID()}') ->> 'outcome');`);
        const outcomes = await holdingRequestLock(db, request.id, releaseFirst ? [releaseSql, reassignSql] : [reassignSql, releaseSql]);
        const succeeded = outcomes.filter(outcome => outcome.code === 0);
        assert.equal(succeeded.length, 1, 'Exactly one of release and reassignment may win');
        assert.equal(result(succeeded[0].output), 'released');
        assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}'`), 1, 'One archived handover');
        assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0, 'No job survives the handover');
        assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}' and reason='worker_released'`), 1, 'One replacement search');
        assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind in ('job_released','job_withdrawn')`), 1, 'One notice to the other side');
        assert.equal(env.count(`select 1 from public.service_invitations where request_id='${request.id}' and worker_id='${holder}' and state='open'`), 0, 'The former worker is never re-invited');
        raceOutcomes.push(`release_vs_reassign first=${releaseFirst ? 'release' : 'reassign'} winner=${succeeded.length === 1 && outcomes[0].code === 0 ? 'first' : 'second'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('one worker with a single free slot can win only one of two simultaneous acceptances', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (let round = 0; round < 3; round += 1) {
      const env = world(db, { max_invites: 1, max_active_jobs_per_worker: 1 });
      try {
        const customer = env.customer();
        const worker = env.worker();
        const first = env.request(customer);
        env.accept(customer, first);
        const second = env.request(customer);
        env.accept(customer, second);
        const invitationA = env.invitation(first, worker);
        const invitationB = env.invitation(second, worker);
        assert.ok(invitationA && invitationB, 'The worker holds one open offer per request before either is accepted');
        const key = barrierKey();
        const holder = db.run(`begin; select id from public.service_requests where id in ('${first.id}', '${second.id}') order by id for update; select pg_advisory_xact_lock(${barrierNamespace}, ${key}); select pg_sleep(4); commit;`);
        await waitForRaceBarrier(db.query, key);
        const acceptA = db.run(asUser(worker, `select 'RESULT:' || public.accept_service_invitation('${invitationA}', '${first.quote}', 1);`));
        const acceptB = db.run(asUser(worker, `select 'RESULT:' || public.accept_service_invitation('${invitationB}', '${second.quote}', 1);`));
        const [held, a, b] = await Promise.all([holder, acceptA, acceptB]);
        assert.equal(held.code, 0);
        assert.notEqual(a.code === 0, b.code === 0, 'Exactly one acceptance may win the single slot');
        const loser = a.code === 0 ? b : a;
        assert.match(loser.errors, /worker at capacity/);
        assert.equal(env.count(`select 1 from public.service_jobs where worker_id='${worker}'`), 1, 'Only one active job exists for the worker');
        raceOutcomes.push(`capacity_double_accept winner=${a.code === 0 ? 'first' : 'second'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

const asService = sql => `begin; set local role service_role; select set_config('request.jwt.claims', '{"role":"service_role"}', true); ${sql} commit;`;

function enableBookingV3(db) {
  const quoted = text => text.trim().replaceAll("'", "''");
  const settings = quoted(db.query('select row_to_json(s) from nestscout_private.booking_v3_settings s;'));
  const policy = quoted(db.query('select row_to_json(p) from nestscout_private.booking_merchant_policy p;'));
  const finance = quoted(db.query('select row_to_json(f) from nestscout_private.operator_finance_policy f;'));
  db.query(`update nestscout_private.booking_v3_settings set enabled = true;
    update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000, processor_contract_id = 'race-contract',
      verified_merchant_id = 'race-merchant', sandbox = true, refund_terms_version = 'race-refund-v1', refund_terms = 'Race refund terms';
    update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false, max_case_refund_minor = null,
      approved_by = 'race-fixture', approved_reference = 'race-finance-policy';`);
  return () => db.query(`update nestscout_private.operator_finance_policy f set enabled = r.enabled, require_second_approver = r.require_second_approver,
      max_case_refund_minor = r.max_case_refund_minor, approved_by = r.approved_by, approved_reference = r.approved_reference
      from json_populate_record(null::nestscout_private.operator_finance_policy, '${finance}') r;
    update nestscout_private.booking_v3_settings s set enabled = r.enabled
      from json_populate_record(null::nestscout_private.booking_v3_settings, '${settings}') r;
    update nestscout_private.booking_merchant_policy p set enabled = r.enabled, deposit_rate_bps = r.deposit_rate_bps,
      processor_contract_id = r.processor_contract_id, verified_merchant_id = r.verified_merchant_id, sandbox = r.sandbox,
      refund_terms_version = r.refund_terms_version, refund_terms = r.refund_terms
      from json_populate_record(null::nestscout_private.booking_merchant_policy, '${policy}') r;`);
}

function bookings(db, env) {
  const book = {
    hold(worker, request, invitation) {
      return result(db.query(asUser(worker, `select 'RESULT:' || public.create_booking_hold('${invitation}', '${request.quote}', 1, '${randomUUID()}');`)));
    },
    deposit(customer, hold) {
      const prepared = JSON.parse(result(db.query(asUser(customer, `select 'RESULT:' || public.prepare_service_deposit('${hold}')::text;`))));
      const consented = JSON.parse(result(db.query(asUser(customer, `select 'RESULT:' || public.consent_to_service_deposit('${prepared.id}', '${prepared.terms_hash}', '${randomUUID()}')::text;`))));
      assert.equal(consented.status, 'awaiting_payment');
      const reference = db.query(`select reference from public.service_deposit_intents where id = '${prepared.id}';`).trim();
      return { id: prepared.id, reference, amount: Number(prepared.amount_minor), hold };
    },
    pay(intent, event, amount = intent.amount, mark = 'a') {
      return asService(`select 'RESULT:' || public.record_payment_evidence('sandbox', '${event}', '${mark.repeat(64)}', 'payment_received', 'deposit', 'race-contract', 'race-merchant', '${intent.reference}', ${amount}, 'VND', now(), true)::text;`);
    },
    booked(options = {}) {
      const customer = env.customer();
      const worker = env.worker();
      const request = env.request(customer);
      env.accept(customer, request);
      const invitation = env.invitation(request, worker);
      assert.ok(invitation, 'The worker holds an open offer');
      const hold = book.hold(worker, request, invitation);
      const intent = book.deposit(customer, hold);
      if (options.pay) db.query(book.pay(intent, `paid-${randomUUID()}`));
      return { customer, worker, request, invitation, hold, intent };
    },
    finished(booked, decision = 'accepted') {
      const job = db.query(`select id from public.service_jobs where request_id='${booked.request.id}';`).trim();
      const version = () => Number(db.query(`select version from public.service_jobs where id='${job}';`).trim());
      for (const next of ['en_route', 'arrived', 'working']) {
        db.query(asUser(booked.worker, `select public.advance_service_job('${job}', ${version()}, '${next}');`));
      }
      const submission = result(db.query(asUser(booked.worker, `select 'RESULT:' || public.submit_service_work('${job}', ${version()}, '${randomUUID()}', 'Evidence');`)));
      const reason = decision === 'accepted' ? 'null' : "'Race reason'";
      db.query(asUser(booked.customer, `select public.decide_service_submission('${submission}', ${version()}, '${decision}', ${reason});`));
      return job;
    },
    payBalance(settlementReference, event, amount, mark = 'b') {
      return asService(`select 'RESULT:' || public.record_payment_evidence('sandbox', '${event}', '${mark.repeat(64)}', 'payment_received', 'balance', 'race-contract', 'race-merchant', '${settlementReference}', ${amount}, 'VND', now(), true)::text;`);
    },
    refundInFlight(operator, intent, amount) {
      const refund = JSON.parse(result(db.query(asUser(operator, `select 'RESULT:' || public.operator_request_service_refund('${intent.id}', ${amount}, '${randomUUID()}', 'race refund')::text;`)))).id;
      db.query(asUser(operator, `select public.approve_service_refund('${refund}');`));
      db.query(asService(`select public.begin_service_refund('${refund}');`));
      return refund;
    },
    refundEvent(refund, event, outcome, mark = 'c') {
      const reference = outcome === 'succeeded' ? `'sandbox-ref-${refund}'` : 'null';
      return asService(`select 'RESULT:' || public.record_service_refund_outcome('${refund}', 'sandbox', '${event}', '${mark.repeat(64)}', '${outcome}', ${reference})::text;`);
    },
  };
  return book;
}

test('two workers holding one request at once reserve it exactly once', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    try {
      for (const swap of [false, true]) {
        const env = world(db, { max_invites: 2 });
        try {
          const customer = env.customer();
          const workerA = env.worker();
          const workerB = env.worker();
          const request = env.request(customer);
          env.accept(customer, request);
          const invitationA = env.invitation(request, workerA);
          const invitationB = env.invitation(request, workerB);
          assert.ok(invitationA && invitationB, 'Both workers hold an open offer');
          const holdA = asUser(workerA, `select 'RESULT:' || public.create_booking_hold('${invitationA}', '${request.quote}', 1, '${randomUUID()}');`);
          const holdB = asUser(workerB, `select 'RESULT:' || public.create_booking_hold('${invitationB}', '${request.quote}', 1, '${randomUUID()}');`);
          const outcomes = await holdingRequestLock(db, request.id, swap ? [holdB, holdA] : [holdA, holdB]);
          assert.equal(outcomes.filter(outcome => outcome.code === 0).length, 1, 'Exactly one worker may reserve the request');
          assert.match(outcomes.find(outcome => outcome.code !== 0).errors, /request already reserved/);
          assert.equal(env.count(`select 1 from public.service_booking_holds where request_id='${request.id}' and state='held'`), 1);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0, 'A hold alone never assigns the worker');
          raceOutcomes.push(`double_hold winner=${outcomes[0].code === 0 ? 'first' : 'second'}`);
        } finally {
          env.dispose();
        }
      }
    } finally {
      restore();
    }
  });
});

test('five identical payment callbacks at once record one payment and confirm one booking', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const { request, intent } = book.booked();
      const callback = book.pay(intent, `dup-${randomUUID()}`);
      const outcomes = await holdingRequestLock(db, request.id, Array.from({ length: 5 }, () => callback));
      assert.ok(outcomes.every(outcome => outcome.code === 0), outcomes.map(outcome => outcome.errors).join('|'));
      const replies = outcomes.map(outcome => JSON.parse(result(outcome.output)));
      assert.equal(replies.filter(reply => reply.duplicate === false).length, 1, 'One callback is the first');
      assert.equal(replies.filter(reply => reply.duplicate === true).length, 4, 'The other four are recognised as repeats');
      assert.ok(replies.every(reply => reply.disposition === 'applied'));
      assert.equal(env.count(`select 1 from nestscout_private.payment_evidence where intent_id='${intent.id}'`), 1);
      assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 1);
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}'`), 0, 'Repeats never create refunds');
      assert.equal(env.count(`select 1 from public.service_booking_holds where id='${intent.hold}' and state='confirmed'`), 1);
      raceOutcomes.push('five_callbacks evidence=1 job=1 refunds=0');
    } finally {
      env.dispose();
      restore();
    }
  });
});

test('a payment racing a lapsing hold never assigns a worker and refunds exactly once', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    try {
      for (const sweepFirst of [false, true]) {
        const env = world(db, { max_invites: 1 });
        try {
          const book = bookings(db, env);
          const { request, intent } = book.booked();
          db.query(`update public.service_booking_holds set expires_at = clock_timestamp() + interval '2 seconds' where id = '${intent.hold}';`);
          const payment = book.pay(intent, `lapse-${randomUUID()}`);
          const sweep = `select 'RESULT:' || nestscout_private.sweep_expired_booking_holds();`;
          const outcomes = await holdingRequestLock(db, request.id, sweepFirst ? [sweep, payment] : [payment, sweep], 3);
          assert.ok(outcomes.every(outcome => outcome.code === 0), outcomes.map(outcome => outcome.errors).join('|'));
          db.query(sweep);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0, 'Late funds never assign a worker');
          assert.equal(env.count(`select 1 from public.service_booking_holds where id='${intent.hold}' and state='expired'`), 1);
          assert.equal(env.count(`select 1 from public.service_deposit_intents where id='${intent.id}' and status='late_received'`), 1);
          assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}' and amount_minor=${intent.amount} and status='requested'`), 1);
          assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}'`), 1, 'Exactly one refund request exists');
          raceOutcomes.push(`payment_vs_lapse first=${sweepFirst ? 'sweep' : 'payment'} refunds=1`);
        } finally {
          env.dispose();
        }
      }
    } finally {
      restore();
    }
  });
});

test('a payment and a customer cancellation at once end cancelled with one full refund', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    try {
      for (const cancelFirst of [false, true]) {
        const env = world(db, { max_invites: 1 });
        try {
          const book = bookings(db, env);
          const { customer, request, intent } = book.booked();
          const payment = book.pay(intent, `cancel-${randomUUID()}`);
          const cancel = asUser(customer, `select 'RESULT:ok:' || public.cancel_service_request('${request.id}');`);
          const outcomes = await holdingRequestLock(db, request.id, cancelFirst ? [cancel, payment] : [payment, cancel]);
          const paid = cancelFirst ? outcomes[1] : outcomes[0];
          const cancelled = cancelFirst ? outcomes[0] : outcomes[1];
          assert.equal(paid.code, 0, paid.errors);
          assert.equal(cancelled.code, 0, cancelled.errors);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0);
          assert.equal(env.count(`select 1 from public.service_requests where id='${request.id}' and cancelled_at is not null`), 1);
          assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}'`), cancelFirst ? 0 : 1, 'A payment that lands first books the Worker before the cancellation');
          assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}'`), 1, 'Funds for a cancelled request are queued for refund once');
          assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}' and amount_minor=${intent.amount}`), 1);
          assert.equal(env.count(`select 1 from public.service_deposit_intents where id='${intent.id}' and status='${cancelFirst ? 'late_received' : 'unwound'}'`), 1);
          raceOutcomes.push(`payment_vs_cancel first=${cancelFirst ? 'cancel' : 'payment'} outcome=refund`);
        } finally {
          env.dispose();
        }
      }
    } finally {
      restore();
    }
  });
});

test('simultaneous refund requests never exceed collected funds and repeated approvals record one approver', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const { request, intent } = book.booked({ pay: true });
      assert.ok(intent.amount >= 2);
      const operatorA = env.operator();
      const operatorB = env.operator();
      const ask = (operator, key) => asUser(operator, `select 'RESULT:' || public.operator_request_service_refund('${intent.id}', ${intent.amount}, '${key}', 'race refund')::text;`);
      const asks = await holdingRequestLock(db, request.id, [ask(operatorA, randomUUID()), ask(operatorB, randomUUID())]);
      assert.equal(asks.filter(outcome => outcome.code === 0).length, 1, 'Only one full refund may be requested for the collected funds');
      assert.match(asks.find(outcome => outcome.code !== 0).errors, /refund exceeds collected funds/);
      const refund = JSON.parse(result(asks.find(outcome => outcome.code === 0).output)).id;
      const approvals = await holdingRequestLock(db, request.id, [asUser(operatorA, `select public.approve_service_refund('${refund}');`), asUser(operatorB, `select public.approve_service_refund('${refund}');`)]);
      assert.ok(approvals.every(outcome => outcome.code === 0), approvals.map(outcome => outcome.errors).join('|'));
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds where id='${refund}' and status='approved' and approved_by is not null`), 1);
      const sameKey = randomUUID();
      const retries = await holdingRequestLock(db, request.id, [ask(operatorA, sameKey), ask(operatorA, sameKey)]);
      assert.ok(retries.every(outcome => outcome.code !== 0), 'The collected funds are already fully committed');
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds where intent_id='${intent.id}'`), 1);
      raceOutcomes.push('refund_requests committed=1 approvals=1');
    } finally {
      env.dispose();
      restore();
    }
  });
});

test('refund outcomes that race or repeat settle on one final state and one notice', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const operator = env.operator();
      const first = book.booked({ pay: true });
      assert.ok(first.intent.amount >= 3);
      const half = Math.floor(first.intent.amount / 2);
      const refundA = book.refundInFlight(operator, first.intent, half);
      const ambiguous = await holdingRequestLock(db, first.request.id, [book.refundEvent(refundA, `unknown-${randomUUID()}`, 'unknown', 'd'), book.refundEvent(refundA, `done-${randomUUID()}`, 'succeeded', 'e')]);
      assert.ok(ambiguous.some(outcome => outcome.code === 0));
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds where id='${refundA}' and status='succeeded'`), 1, 'An ambiguous report never regresses a confirmed refund');
      const repeated = await holdingRequestLock(db, first.request.id, [book.refundEvent(refundA, `again-${randomUUID()}`, 'succeeded', 'f'), book.refundEvent(refundA, `again-${randomUUID()}`, 'succeeded', 'f')]);
      assert.ok(repeated.every(outcome => outcome.code === 0), repeated.map(outcome => outcome.errors).join('|'));
      assert.equal(env.count(`select 1 from public.notifications where recipient_id='${first.customer}' and kind='refund_update' and title like 'Khoản hoàn tiền đã được xác nhận%'`), 1, 'The customer is told once');
      const second = book.booked({ pay: true });
      const refundB = book.refundInFlight(operator, second.intent, half);
      const contradictory = await holdingRequestLock(db, second.request.id, [book.refundEvent(refundB, `ok-${randomUUID()}`, 'succeeded', '1'), book.refundEvent(refundB, `no-${randomUUID()}`, 'failed', '2')]);
      assert.equal(contradictory.filter(outcome => outcome.code === 0).length, 1, 'Exactly one contradictory result may become final');
      assert.match(contradictory.find(outcome => outcome.code !== 0).errors, /refund already final/);
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds where id='${refundB}' and status in ('succeeded', 'failed')`), 1);
      raceOutcomes.push(`refund_outcomes final=${db.query(`select status from nestscout_private.service_refunds where id='${refundB}';`).trim()}`);
    } finally {
      env.dispose();
      restore();
    }
  });
});

test('three simultaneous balance callbacks close the settlement once and queue every excess for refund', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const booked = book.booked({ pay: true });
      const job = book.finished(booked);
      const settlement = JSON.parse(db.query(`select row_to_json(s) from nestscout_private.job_settlements s where s.job_id = '${job}';`).trim());
      assert.equal(settlement.status, 'awaiting_balance');
      const due = Number(settlement.balance_due_minor);
      assert.ok(due > 0);
      const callbacks = ['one', 'two', 'three'].map(name => book.payBalance(settlement.reference, `${name}-${randomUUID()}`, due));
      const outcomes = await holdingRequestLock(db, booked.request.id, callbacks);
      assert.ok(outcomes.every(outcome => outcome.code === 0), outcomes.map(outcome => outcome.errors).join('|'));
      const dispositions = outcomes.map(outcome => JSON.parse(result(outcome.output)).disposition).sort();
      assert.deepEqual(dispositions, ['applied', 'excess', 'excess'], 'Exactly one callback settles the balance');
      assert.equal(env.count(`select 1 from nestscout_private.job_settlements where id='${settlement.id}' and status='closed'`), 1);
      assert.equal(Number(db.query(`select coalesce(sum(amount_minor), 0) from nestscout_private.service_refunds where intent_id='${settlement.intent_id}' and reason='balance_overpayment';`).trim()), due * 2,
        'Every excess payment is queued for refund and nothing more');
      raceOutcomes.push('balance_callbacks applied=1 excess=2');
    } finally {
      env.dispose();
      restore();
    }
  });
});

test('two operators resolving one dispute differently produce exactly one outcome', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    try {
      for (const acceptFirst of [true, false]) {
        const env = world(db, { max_invites: 1 });
        try {
          const book = bookings(db, env);
          const booked = book.booked({ pay: true });
          const job = book.finished(booked, 'disputed');
          const operatorA = env.operator();
          const operatorB = env.operator();
          const dispute = db.query(`select id from public.service_cases where job_id='${job}' and kind='dispute';`).trim();
          const resolve = (operator, outcome) => asUser(operator, `select 'RESULT:' || public.operator_resolve_service_case('${dispute}', '${outcome}', 'Race resolution', '${randomUUID()}')::text;`);
          const accept = resolve(operatorA, 'accepted');
          const revise = resolve(operatorB, 'revision_requested');
          const outcomes = await holdingJobLock(db, job, acceptFirst ? [accept, revise] : [revise, accept]);
          assert.equal(outcomes.filter(outcome => outcome.code === 0).length, 1, 'Exactly one resolution may win');
          assert.match(outcomes.find(outcome => outcome.code !== 0).errors, /case already resolved/);
          const winner = db.query(`select outcome from nestscout_private.service_case_resolutions where case_id='${dispute}';`).trim();
          const stage = db.query(`select stage from public.service_jobs where id='${job}';`).trim();
          const settlements = env.count(`select 1 from nestscout_private.job_settlements where job_id='${job}'`);
          if (winner === 'accepted') {
            assert.equal(stage, 'completed');
            assert.equal(settlements, 1, 'Completion opens the settlement once');
          } else {
            assert.equal(winner, 'revision_requested');
            assert.equal(stage, 'working');
            assert.equal(settlements, 0, 'Revision never opens a settlement');
          }
          raceOutcomes.push(`dispute_resolution first=${acceptFirst ? 'accept' : 'revise'} winner=${winner}`);
        } finally {
          env.dispose();
        }
      }
    } finally {
      restore();
    }
  });
});

async function holdingRowLock(db, relation, id, seconds, contenders) {
  const key = barrierKey();
  const holder = db.run(`begin; select id from ${relation} where id='${id}' for update; select pg_advisory_xact_lock(${barrierNamespace}, ${key}); select pg_sleep(${seconds}); commit;`);
  await waitForRaceBarrier(db.query, key);
  const running = [];
  for (const contender of contenders) {
    running.push(db.run(contender));
    await pause(500);
  }
  const held = await holder;
  assert.equal(held.code, 0);
  return Promise.all(running);
}

function enablePayouts(db) {
  const saved = db.query('select row_to_json(p) from nestscout_private.worker_payout_policy p;').trim().replaceAll("'", "''");
  db.query(`update nestscout_private.worker_payout_policy set enabled = true, fee_bps = 1000, hold_hours = 0,
    approved_by = 'race-fixture', approved_reference = 'race-payout-policy';`);
  return () => db.query(`update nestscout_private.worker_payout_policy p set enabled = r.enabled, fee_bps = r.fee_bps, hold_hours = r.hold_hours,
    approved_by = r.approved_by, approved_reference = r.approved_reference
    from json_populate_record(null::nestscout_private.worker_payout_policy, '${saved}') r;`);
}

test('two operators claiming one case at once leave exactly one holder and one audited claim', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    try {
      for (const swap of [false, true]) {
        const env = world(db, { max_invites: 1 });
        try {
          const book = bookings(db, env);
          const booked = book.booked({ pay: true });
          const job = book.finished(booked, 'disputed');
          const operatorA = env.operator();
          const operatorB = env.operator();
          const dispute = db.query(`select id from public.service_cases where job_id='${job}' and kind='dispute';`).trim();
          const claim = operator => asUser(operator, `select 'RESULT:' || public.operator_claim_service_case('${dispute}', '${randomUUID()}')::text;`);
          const outcomes = await holdingRowLock(db, 'public.service_cases', dispute, 4, swap ? [claim(operatorB), claim(operatorA)] : [claim(operatorA), claim(operatorB)]);
          assert.equal(outcomes.filter(outcome => outcome.code === 0).length, 1, 'Exactly one operator may hold the case');
          assert.match(outcomes.find(outcome => outcome.code !== 0).errors, /case claimed/);
          assert.equal(env.count(`select 1 from nestscout_private.service_case_claims where case_id='${dispute}'`), 1);
          assert.equal(env.count(`select 1 from nestscout_private.service_case_events where case_id='${dispute}' and event='claimed'`), 1, 'Only the winning claim is audited');
          raceOutcomes.push(`case_claim swap=${swap} holders=1`);
        } finally {
          env.dispose();
        }
      }
    } finally {
      restore();
    }
  });
});

test('two operators resolving one warranty case with a refund at once queue exactly one refund', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const booked = book.booked({ pay: true });
      const job = book.finished(booked);
      const amount = Math.floor(booked.intent.amount / 2);
      assert.ok(amount > 0);
      const aftercare = result(db.query(asUser(booked.customer, `select 'RESULT:' || public.open_service_aftercare('${job}', '${randomUUID()}', 'Leak returned');`)));
      const operatorA = env.operator();
      const operatorB = env.operator();
      const resolve = operator => asUser(operator, `select 'RESULT:' || public.operator_resolve_service_case('${aftercare}', 'resolved', 'Goodwill refund', '${randomUUID()}', ${amount}, 0)::text;`);
      const outcomes = await holdingRowLock(db, 'public.service_cases', aftercare, 4, [resolve(operatorA), resolve(operatorB)]);
      assert.equal(outcomes.filter(outcome => outcome.code === 0).length, 1, 'Exactly one resolution may win');
      assert.match(outcomes.find(outcome => outcome.code !== 0).errors, /case already resolved/);
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds r where r.intent_id='${booked.intent.id}' and r.reason='case_resolution'`), 1, 'One refund is queued');
      assert.equal(env.count(`select 1 from nestscout_private.service_refunds r where r.intent_id='${booked.intent.id}' and r.reason='case_resolution' and r.status='requested' and r.requested_by is not null`), 1);
      raceOutcomes.push('case_refund resolutions=1 refunds=1');
    } finally {
      env.dispose();
      restore();
    }
  });
});

test('simultaneous payout requests and repeated provider confirmations pay a Worker exactly once', { timeout: 300000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const restore = enableBookingV3(db);
    const restorePayouts = enablePayouts(db);
    const env = world(db, { max_invites: 1 });
    try {
      const book = bookings(db, env);
      const booked = book.booked({ pay: true });
      const job = book.finished(booked);
      const settlement = JSON.parse(db.query(`select row_to_json(s) from nestscout_private.job_settlements s where s.job_id = '${job}';`).trim());
      db.query(book.payBalance(settlement.reference, `balance-${randomUUID()}`, Number(settlement.balance_due_minor)));
      assert.equal(env.count(`select 1 from nestscout_private.job_settlements where id='${settlement.id}' and status='closed'`), 1);
      const operatorA = env.operator();
      const operatorB = env.operator();
      const request = operator => asUser(operator, `select 'RESULT:' || public.operator_request_worker_payout('${settlement.id}', '${randomUUID()}', 'Release after acceptance')::text;`);
      const requests = await holdingRowLock(db, 'nestscout_private.job_settlements', settlement.id, 4, [request(operatorA), request(operatorB)]);
      assert.equal(requests.filter(outcome => outcome.code === 0).length, 1, 'Exactly one payout request may win');
      assert.match(requests.find(outcome => outcome.code !== 0).errors, /payout already requested/);
      const payout = db.query(`select id from nestscout_private.worker_payouts where settlement_id='${settlement.id}' and status <> 'failed';`).trim();
      const approvals = await holdingRowLock(db, 'nestscout_private.worker_payouts', payout, 4,
        [operatorA, operatorB].map(operator => asUser(operator, `select 'RESULT:' || public.approve_worker_payout('${payout}')::text;`)));
      assert.ok(approvals.every(outcome => outcome.code === 0), approvals.map(outcome => outcome.errors).join('|'));
      assert.equal(env.count(`select 1 from nestscout_private.worker_payouts where id='${payout}' and status='approved' and approved_by is not null`), 1, 'Repeated approvals record one approver');
      db.query(asService(`select public.begin_worker_payout('${payout}');`));
      const callback = event => asService(`select 'RESULT:' || public.record_worker_payout_outcome('${payout}', 'sandbox', '${event}', '${'c'.repeat(64)}', 'succeeded', 'PAYOUT-${payout}')::text;`);
      const confirmations = await holdingRowLock(db, 'nestscout_private.worker_payouts', payout, 4, ['one', 'two', 'three'].map(name => callback(`${name}-${randomUUID()}`)));
      assert.ok(confirmations.every(outcome => outcome.code === 0), confirmations.map(outcome => outcome.errors).join('|'));
      assert.equal(env.count(`select 1 from nestscout_private.worker_payouts where id='${payout}' and status='succeeded'`), 1);
      assert.equal(env.count(`select 1 from public.notifications where recipient_id='${booked.worker}' and kind='payout_update' and title like 'Khoản thanh toán công việc đã được xác nhận%'`), 1, 'The Worker is told once');
      const late = await holdingRowLock(db, 'nestscout_private.worker_payouts', payout, 3,
        [asService(`select public.record_worker_payout_outcome('${payout}', 'sandbox', 'late-${randomUUID()}', '${'d'.repeat(64)}', 'failed', null);`)]);
      assert.notEqual(late[0].code, 0);
      assert.match(late[0].errors, /payout already final/);
      assert.equal(env.count(`select 1 from nestscout_private.worker_payouts where settlement_id='${settlement.id}' and status <> 'failed'`), 1, 'No second payout exists');
      raceOutcomes.push('worker_payout requests=1 confirmations=1');
    } finally {
      env.dispose();
      restorePayouts();
      restore();
    }
  });
});

function stagedJob(db, env, customer, stages) {
  const workerA = env.worker();
  const workerB = env.worker();
  const request = env.request(customer);
  env.accept(customer, request);
  const holder = env.invitation(request, workerA) ? workerA : workerB;
  const invitation = env.invitation(request, holder);
  db.query(asUser(holder, `select public.accept_service_invitation('${invitation}', '${request.quote}', 1);`));
  const job = JSON.parse(db.query(`select row_to_json(j) from (select id from public.service_jobs where request_id='${request.id}') j;`).trim());
  stages.forEach((stage, index) => {
    db.query(asUser(holder, `select public.advance_service_job('${job.id}', ${index + 1}, '${stage}');`));
    db.query(`update public.service_job_events set created_at = clock_timestamp() - interval '3 hours' where job_id='${job.id}' and event='${stage}';`);
  });
  return { request, holder, job };
}

test('replacing an en route worker and the worker arriving at once leave exactly one consistent outcome', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const reassignFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const { request, holder, job } = stagedJob(db, env, customer, ['en_route']);
        const reassignSql = asUser(customer, `select 'RESULT:' || (public.request_service_reassignment('${request.id}', '${randomUUID()}') ->> 'outcome');`);
        const arriveSql = asUser(holder, `select 'RESULT:' || public.advance_service_job('${job.id}', 2, 'arrived');`);
        const outcomes = await holdingJobLock(db, job.id, reassignFirst ? [reassignSql, arriveSql] : [arriveSql, reassignSql]);
        const reassign = reassignFirst ? outcomes[0] : outcomes[1];
        const arrive = reassignFirst ? outcomes[1] : outcomes[0];
        assert.notEqual(reassign.code === 0, arrive.code === 0, 'Exactly one of the handover and the arrival may win');
        if (reassign.code === 0) {
          assert.match(arrive.errors, /job unavailable/);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0);
          assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}' and stage='en_route'`), 1);
          assert.equal(env.count(`select 1 from public.service_job_events where job_id='${job.id}'`), 0, 'No orphaned history remains');
        } else {
          assert.match(reassign.errors, /release not allowed at this stage/);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}' and stage='arrived'`), 1);
          assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}'`), 0, 'A worker who arrived is never released');
        }
        raceOutcomes.push(`reassign_vs_arrival first=${reassignFirst ? 'reassign' : 'arrive'} winner=${reassign.code === 0 ? 'reassign' : 'arrive'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('three simultaneous escalations of a worker on site record one report and tell the worker once', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, { max_invites: 1 });
    try {
      const customer = env.customer();
      const { request, job } = stagedJob(db, env, customer, ['en_route', 'arrived']);
      const escalateSql = () => asUser(customer, `select 'RESULT:' || (public.escalate_service_job('${request.id}', '${randomUUID()}') ->> 'outcome');`);
      const outcomes = await holdingRequestLock(db, request.id, [escalateSql(), escalateSql(), escalateSql()]);
      assert.ok(outcomes.every(outcome => outcome.code === 0));
      const results = outcomes.map(outcome => result(outcome.output)).sort();
      assert.deepEqual(results, ['already_escalated', 'already_escalated', 'escalated'], 'One escalation wins and the others report it');
      assert.equal(env.count(`select 1 from public.service_job_escalations where job_id='${job.id}'`), 1);
      assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='job_escalated'`), 1, 'The worker is told once');
      assert.equal(env.count(`select 1 from public.service_jobs where id='${job.id}' and stage='arrived'`), 1, 'The job is untouched');
      raceOutcomes.push(`triple_escalation results=${results.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('an escalation and the worker starting the job at once never lose the job or duplicate the report', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const escalateFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const { request, holder, job } = stagedJob(db, env, customer, ['en_route', 'arrived']);
        const escalateSql = asUser(customer, `select 'RESULT:' || (public.escalate_service_job('${request.id}', '${randomUUID()}') ->> 'outcome');`);
        const startSql = asUser(holder, `select 'RESULT:' || public.advance_service_job('${job.id}', 3, 'working');`);
        const outcomes = await holdingJobLock(db, job.id, escalateFirst ? [escalateSql, startSql] : [startSql, escalateSql]);
        const escalate = escalateFirst ? outcomes[0] : outcomes[1];
        const start = escalateFirst ? outcomes[1] : outcomes[0];
        assert.equal(start.code, 0, 'Starting the job always succeeds');
        assert.equal(env.count(`select 1 from public.service_jobs where id='${job.id}' and stage='working'`), 1, 'The job ends up working');
        if (escalate.code === 0) {
          assert.equal(result(escalate.output), 'escalated');
          assert.equal(env.count(`select 1 from public.service_job_escalations where job_id='${job.id}'`), 1);
        } else {
          assert.match(escalate.errors, /escalation not allowed at this stage/);
          assert.equal(env.count(`select 1 from public.service_job_escalations where job_id='${job.id}'`), 0);
        }
        raceOutcomes.push(`escalate_vs_start first=${escalateFirst ? 'escalate' : 'start'} escalation=${escalate.code === 0 ? 'recorded' : 'refused'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

function stagedEscalation(db, env, customer) {
  const staged = stagedJob(db, env, customer, ['en_route', 'arrived']);
  db.query(asUser(customer, `select public.escalate_service_job('${staged.request.id}', '${randomUUID()}');`));
  const escalation = db.query(`select id from public.service_job_escalations where request_id='${staged.request.id}';`).trim();
  return { ...staged, escalation };
}

const reviewSql = (operator, escalation) => asUser(operator, `select 'RESULT:' || (public.review_service_escalation('${escalation}', '${randomUUID()}') ->> 'outcome');`);
const resolveSql = (operator, escalation, resolution, key = randomUUID()) => asUser(operator, `select 'RESULT:' || (public.resolve_service_escalation('${escalation}', '${resolution}', null, '${key}') ->> 'outcome');`);

test('two operators reviewing the same case at once record one reviewer', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, { max_invites: 1 });
    try {
      const customer = env.customer();
      const { escalation } = stagedEscalation(db, env, customer);
      const first = env.operator();
      const second = env.operator();
      const outcomes = await holdingEscalationLock(db, escalation, [reviewSql(first, escalation), reviewSql(second, escalation)]);
      assert.ok(outcomes.every(outcome => outcome.code === 0));
      const results = outcomes.map(outcome => result(outcome.output)).sort();
      assert.deepEqual(results, ['already_reviewing', 'reviewing'], 'One operator takes the case and the other is told it is taken');
      assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and status='reviewing' and reviewed_by in ('${first}', '${second}')`), 1);
      raceOutcomes.push(`double_review results=${results.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

const staleSql = escalation => `update public.service_job_escalations set reviewed_at = clock_timestamp() - interval '31 minutes' where id='${escalation}';`;

test('two operators racing to take over a timed out review record exactly one takeover', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, { max_invites: 1 });
    try {
      const customer = env.customer();
      const { escalation } = stagedEscalation(db, env, customer);
      const holder = env.operator();
      const first = env.operator();
      const second = env.operator();
      db.query(reviewSql(holder, escalation));
      db.query(staleSql(escalation));
      const outcomes = await holdingEscalationLock(db, escalation, [reviewSql(first, escalation), reviewSql(second, escalation)]);
      assert.ok(outcomes.every(outcome => outcome.code === 0));
      const results = outcomes.map(outcome => result(outcome.output)).sort();
      assert.deepEqual(results, ['already_reviewing', 'taken_over'], 'One operator takes over and the other finds a fresh review');
      assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and status='reviewing' and takeover_count=1 and jsonb_array_length(review_history)=1 and reviewed_by in ('${first}', '${second}')`), 1);
      raceOutcomes.push(`double_takeover results=${results.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('the operator who lost a review and the one who took it over resolve at once and only the holder decides', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const formerFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const { request, job, escalation } = stagedEscalation(db, env, customer);
        const former = env.operator();
        const holder = env.operator();
        db.query(reviewSql(former, escalation));
        db.query(staleSql(escalation));
        assert.equal(result(db.query(reviewSql(holder, escalation))), 'taken_over');
        const lost = resolveSql(former, escalation, 'dismiss');
        const kept = resolveSql(holder, escalation, 'proceed');
        const outcomes = await holdingEscalationLock(db, escalation, formerFirst ? [lost, kept] : [kept, lost]);
        const lostOutcome = formerFirst ? outcomes[0] : outcomes[1];
        const keptOutcome = formerFirst ? outcomes[1] : outcomes[0];
        assert.equal(keptOutcome.code, 0, 'The holder always decides');
        assert.equal(result(keptOutcome.output), 'resolved');
        if (formerFirst) {
          assert.notEqual(lostOutcome.code, 0);
          assert.match(lostOutcome.errors, /review held by another operator/);
        } else {
          assert.equal(lostOutcome.code, 0);
          assert.equal(result(lostOutcome.output), 'already_resolved');
        }
        assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and status='resolved' and resolution='proceed' and resolved_by='${holder}'`), 1, 'Only the holder decision is recorded');
        assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='escalation_resolved'`), 2, 'The customer and the worker are each told once');
        assert.equal(env.count(`select 1 from public.service_jobs where id='${job.id}' and stage='arrived'`), 1, 'Neither decision touches the job');
        raceOutcomes.push(`former_vs_holder first=${formerFirst ? 'former' : 'holder'} former=${lostOutcome.code === 0 ? 'already_resolved' : 'refused'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('resolving with a replacement and with a continue at once end in exactly one consistent outcome', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const replaceFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const { request, job, escalation } = stagedEscalation(db, env, customer);
        const first = env.operator();
        db.query(reviewSql(first, escalation));
        const replace = resolveSql(first, escalation, 'replace_worker');
        const proceed = resolveSql(first, escalation, 'proceed');
        const outcomes = await holdingEscalationLock(db, escalation, replaceFirst ? [replace, proceed] : [proceed, replace]);
        assert.ok(outcomes.every(outcome => outcome.code === 0));
        const results = outcomes.map(outcome => result(outcome.output)).sort();
        assert.deepEqual(results, ['already_resolved', 'resolved']);
        const replaced = env.count(`select 1 from public.service_job_releases where request_id='${request.id}' and released_by_role='operator'`) === 1;
        if (replaced) {
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0, 'A replaced job is detached');
          assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and resolution='replace_worker'`), 1);
          assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='job_withdrawn'`), 1, 'The replaced worker is told once');
        } else {
          assert.equal(env.count(`select 1 from public.service_jobs where id='${job.id}' and stage='arrived'`), 1, 'A job that continues stays assigned');
          assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and resolution='proceed'`), 1);
          assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='job_withdrawn'`), 0);
        }
        assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='escalation_resolved' and recipient_id='${customer}'`), 1, 'The customer is told once');
        raceOutcomes.push(`replace_vs_proceed first=${replaceFirst ? 'replace' : 'proceed'} outcome=${replaced ? 'replaced' : 'continued'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('the same replacement sent three times at once releases the worker once', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    const env = world(db, { max_invites: 1 });
    try {
      const customer = env.customer();
      const { request, escalation } = stagedEscalation(db, env, customer);
      const operator = env.operator();
      db.query(reviewSql(operator, escalation));
      const key = randomUUID();
      const outcomes = await holdingEscalationLock(db, escalation, [resolveSql(operator, escalation, 'replace_worker', key), resolveSql(operator, escalation, 'replace_worker', key), resolveSql(operator, escalation, 'replace_worker', key)]);
      assert.ok(outcomes.every(outcome => outcome.code === 0));
      const results = outcomes.map(outcome => result(outcome.output)).sort();
      assert.deepEqual(results, ['already_resolved', 'already_resolved', 'resolved']);
      assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}'`), 1, 'One release is archived');
      assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind='job_withdrawn'`), 1, 'The worker is told once');
      assert.equal(env.count(`select 1 from public.service_dispatch_rounds where request_id='${request.id}' and reason='worker_released'`), 1, 'One replacement search starts');
      raceOutcomes.push(`triple_replace results=${results.join('+')}`);
    } finally {
      env.dispose();
    }
  });
});

test('an operator replacing the worker and the worker starting the job at once never lose the job or the case', { timeout: 240000 }, async () => {
  await withLocalLock(async () => {
    const db = connect();
    for (const replaceFirst of [true, false]) {
      const env = world(db, { max_invites: 1 });
      try {
        const customer = env.customer();
        const { request, holder, job, escalation } = stagedEscalation(db, env, customer);
        const operator = env.operator();
        db.query(reviewSql(operator, escalation));
        const replace = resolveSql(operator, escalation, 'replace_worker');
        const start = asUser(holder, `select 'RESULT:' || public.advance_service_job('${job.id}', 3, 'working');`);
        const outcomes = await holdingJobLock(db, job.id, replaceFirst ? [replace, start] : [start, replace]);
        const replaceOutcome = replaceFirst ? outcomes[0] : outcomes[1];
        const startOutcome = replaceFirst ? outcomes[1] : outcomes[0];
        assert.notEqual(replaceOutcome.code === 0, startOutcome.code === 0, 'Exactly one of the replacement and the start may win');
        if (replaceOutcome.code === 0) {
          assert.match(startOutcome.errors, /job unavailable/);
          assert.equal(env.count(`select 1 from public.service_jobs where request_id='${request.id}'`), 0);
          assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and status='resolved' and resolution='replace_worker'`), 1);
        } else {
          assert.match(replaceOutcome.errors, /release not allowed at this stage/);
          assert.equal(env.count(`select 1 from public.service_jobs where id='${job.id}' and stage='working'`), 1, 'A worker who started keeps the job');
          assert.equal(env.count(`select 1 from public.service_job_releases where request_id='${request.id}'`), 0);
          assert.equal(env.count(`select 1 from public.service_job_escalations where id='${escalation}' and status='reviewing'`), 1, 'The refused decision leaves the case in review');
          assert.equal(env.count(`select 1 from public.notifications where request_id='${request.id}' and kind in ('job_withdrawn', 'escalation_resolved')`), 0, 'Nobody is told about a decision that did not happen');
        }
        raceOutcomes.push(`operator_replace_vs_start first=${replaceFirst ? 'replace' : 'start'} winner=${replaceOutcome.code === 0 ? 'replace' : 'start'}`);
      } finally {
        env.dispose();
      }
    }
  });
});

test('real local Storage enforces photo and Worker ownership, quotas, concurrent requests, retries and QR replacement', { timeout: 180000 }, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url.replace(/\/$/, '');
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const containers = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim().split(/\s+/);
    assert.equal(containers.length, 1);
    assert.match(containers[0], /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', containers[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql, encoding: 'utf8' }).trim();
    const request = (route, token, body, admin = false, method = body === undefined ? 'GET' : 'POST') => fetch(`${origin}${route}`, {
      method, signal: AbortSignal.timeout(30000),
      headers: { apikey: admin ? serviceKey : publicKey, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const accounts = [];
    const requestIds = [];
    const stored = new Map([['request-photos', []], ['worker-documents', []], ['worker-payout-qr', []]]);
    const upload = async (bucket, path, token, upsert = false, admin = false) => {
      const objectPath = path.split('/').map(encodeURIComponent).join('/');
      const response = await fetch(origin + '/storage/v1/object/' + bucket + '/' + objectPath, {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: {
          apikey: admin ? serviceKey : publicKey,
          ...(token ? { authorization: 'Bearer ' + token } : {}),
          'content-type': 'image/jpeg',
          'x-upsert': upsert ? 'true' : 'false',
        },
        body: Uint8Array.of(255, 216, 255, 217),
      });
      if (response.ok && !stored.get(bucket).includes(path)) stored.get(bucket).push(path);
      return response;
    };    const newUser = async label => {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomUUID();
      const created = await request('/auth/v1/admin/users', serviceKey, { email, password, email_confirm: true }, true);
      assert.equal(created.status, 200, `${label} local Auth provisioning`);
      const account = await created.json();
      const login = await request('/auth/v1/token?grant_type=password', null, { email, password });
      assert.equal(login.status, 200, `${label} local Auth session`);
      const user = { id: account.id, token: (await login.json()).access_token };
      accounts.push(user);
      return user;
    };
    const submit = async user => {
      const response = await request('/rest/v1/rpc/submit_service_request', user.token, {
        p_submission_key: randomUUID(), p_description: 'Local Storage security fixture',
      });
      assert.equal(response.status, 200, 'the authenticated owner creates a local request');
      const id = await response.json();
      requestIds.push(id);
      return id;
    };
    const rpc = async (user, name, body) => {
      const response = await request(`/rest/v1/rpc/${name}`, user.token, body);
      assert.equal(response.status, 200, `the authenticated ${name} operation succeeds`);
      return response.json();
    };
    try {
      const owner = await newUser('Customer');
      const stranger = await newUser('Other customer');
      const worker = await newUser('Worker');
      const ownerRequest = await submit(owner);
      const otherRequest = await submit(stranger);

      const anonymous = await upload('request-photos', `${owner.id}/${ownerRequest}/anonymous.jpg`, null);
      assert.ok(!anonymous.ok, 'anonymous Storage upload is refused');
      const foreign = await upload('request-photos', `${owner.id}/${otherRequest}/foreign.jpg`, owner.token);
      assert.ok(!foreign.ok, 'a customer cannot upload into another customer request');
      const photoPath = `${owner.id}/${ownerRequest}/first.jpg`;
      assert.ok((await upload('request-photos', photoPath, owner.token)).ok, 'the owner can upload a request photo through Storage HTTP');
      const firstAttachment = await rpc(owner, 'add_request_photo', { p_request_id: ownerRequest, p_path: photoPath });
      const duplicateStorage = await upload('request-photos', photoPath, owner.token);
      assert.ok(!duplicateStorage.ok, 'Storage does not overwrite an existing photo during a retry');
      assert.equal(await rpc(owner, 'add_request_photo', { p_request_id: ownerRequest, p_path: photoPath }), firstAttachment,
        'an upload retry attaches the already-stored object idempotently');
      const secondPhoto = `${owner.id}/${ownerRequest}/second.jpg`;
      assert.ok((await upload('request-photos', secondPhoto, owner.token)).ok, 'a second existing attachment remains uploadable');
      await rpc(owner, 'add_request_photo', { p_request_id: ownerRequest, p_path: secondPhoto });
      assert.equal(query(`select count(*) from public.request_photos where request_id='${ownerRequest}';`), '2',
        'adding a retry or a second file preserves the existing attachment');
      for (const name of ['third.jpg', 'fourth.jpg', 'fifth.jpg']) {
        const path = `${owner.id}/${ownerRequest}/${name}`;
        assert.ok((await upload('request-photos', path, owner.token)).ok, 'another request photo remains within the raw upload quota');
        await rpc(owner, 'add_request_photo', { p_request_id: ownerRequest, p_path: path });
      }
      const attachRacePaths = ['attach-race-a.jpg', 'attach-race-b.jpg'].map(name => `${owner.id}/${ownerRequest}/${name}`);
      for (const path of attachRacePaths) assert.ok((await upload('request-photos', path, owner.token)).ok, 'the attachment race files upload within quota');
      const attachRace = await Promise.all(attachRacePaths.map(path => request('/rest/v1/rpc/add_request_photo', owner.token, {
        p_request_id: ownerRequest, p_path: path,
      })));
      assert.equal(attachRace.filter(response => response.status === 200).length, 1, 'only one concurrent photo attachment can claim the sixth row');
      assert.equal(query(`select count(*) from public.request_photos where request_id='${ownerRequest}';`), '6',
        'the concurrent attachment cap preserves exactly six rows');

      const quotaRequest = await submit(owner);
      for (let index = 0; index < 11; index++) {
        assert.ok((await upload('request-photos', `${owner.id}/${quotaRequest}/q${index}.jpg`, owner.token)).ok,
          'the request folder accepts its first eleven objects');
      }
      assert.equal(query(`select count(*) from storage.objects where bucket_id='request-photos' and name like '${owner.id}/${quotaRequest}/%';`), '11',
        'the concurrency fixture begins with eleven committed objects');
      const concurrent = await Promise.all(Array.from({ length: 8 }, (_, index) =>
        upload('request-photos', owner.id + '/' + quotaRequest + '/race-' + index + '.jpg', owner.token)));
      const concurrentStatuses = concurrent.map(response => response.status).join(',');
      assert.equal(concurrent.filter(response => response.ok).length, 1, `only one concurrent upload can claim the twelfth slot (HTTP ${concurrentStatuses})`);
      assert.equal(concurrent.filter(response => !response.ok).length, 7, 'the seven competing uploads are refused after the last quota slot is claimed');
      assert.equal(query(`select count(*) from storage.objects where bucket_id='request-photos' and name like '${owner.id}/${quotaRequest}/%';`), '12',
        'the concurrent request-photo quota remains exactly twelve');
      assert.ok(!(await upload('request-photos', `${owner.id}/${quotaRequest}/over.jpg`, owner.token)).ok,
        'an upload beyond the request-photo quota is refused');

      query(`insert into public.worker_access_grants (user_id) values ('${worker.id}');
        insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('${worker.id}', 'local_fixture', true);`);
      for (let index = 0; index < 18; index++) {
        assert.ok((await upload('worker-documents', `${worker.id}/doc-${index}.jpg`, worker.token)).ok,
          'an eligible Worker can upload each of eighteen documents');
      }
      assert.ok(!(await upload('worker-documents', `${worker.id}/doc-over.jpg`, worker.token)).ok,
        'the nineteenth Worker document is refused');
      const quotaRequestUpsert = await upload('request-photos', owner.id + '/' + quotaRequest + '/q0.jpg', serviceKey, true, true);
      assert.ok(quotaRequestUpsert.ok, 'the local Storage service-role upsert can replace an existing request photo');
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='request-photos' and owner_id='" + owner.id + "' and scope='" + quotaRequest + "';"), '12',
        'an upsert at the request-photo limit does not consume a second quota slot');

      const workerDocumentUpsert = await upload('worker-documents', worker.id + '/doc-0.jpg', serviceKey, true, true);
      assert.ok(workerDocumentUpsert.ok, 'the local Storage service-role upsert can replace an existing Worker document');
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='worker-documents' and owner_id='" + worker.id + "' and scope='';"), '18',
        'an upsert at the Worker document limit does not consume a second quota slot');

      const moveSource = worker.id + '/doc-0.jpg';
      const moveDestination = worker.id + '/doc-moved.jpg';
      const moved = await request('/storage/v1/object/move', serviceKey, {
        bucketId: 'worker-documents', sourceKey: moveSource, destinationKey: moveDestination,
      }, true);
      const moveFailure = moved.ok ? {} : await moved.clone().json().catch(() => ({}));
      const moveText = String(moveFailure.message ?? moveFailure.error ?? '');
      const moveCause = /quota exceeded/i.test(moveText) ? 'quota'
        : /unauthorized|permission/i.test(moveText) ? 'authorization'
          : /not found/i.test(moveText) ? 'not_found' : 'other';
      assert.ok(moved.ok, 'the local Storage API can move a Worker object without changing ownership (HTTP ' + moved.status + ', ' + moveCause + ')');
      stored.set('worker-documents', stored.get('worker-documents').map(path => path === moveSource ? moveDestination : path));
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='worker-documents' and owner_id='" + worker.id + "' and scope='';"), '18',
        'a Storage move within an owner scope preserves its quota counter');
      const removedDocument = worker.id + '/doc-moved.jpg';
      const documentRemoval = await request('/storage/v1/object/worker-documents', worker.token, { prefixes: [removedDocument] }, false, 'DELETE');
      assert.ok(documentRemoval.ok, 'an eligible Worker can remove an existing document through Storage');
      stored.set('worker-documents', stored.get('worker-documents').filter(path => path !== removedDocument));
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='worker-documents' and owner_id='" + worker.id + "' and scope='';"), '17', 'Storage deletion releases one Worker document quota slot');
      assert.ok((await upload('worker-documents', `${worker.id}/doc-retry.jpg`, worker.token)).ok,
        'removing a document releases its quota slot');

      const oldQr = `${worker.id}/old-qr.jpg`;
      const newQr = `${worker.id}/new-qr.jpg`;
      assert.ok((await upload('worker-payout-qr', oldQr, worker.token)).ok, 'the existing payout QR uploads');
      assert.ok((await upload('worker-payout-qr', newQr, worker.token)).ok, 'a replacement payout QR uploads while the existing QR remains');
      const payoutQrUpsert = await upload('worker-payout-qr', newQr, serviceKey, true, true);
      assert.ok(payoutQrUpsert.ok, 'the local Storage service-role upsert can replace a payout QR');
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='worker-payout-qr' and owner_id='" + worker.id + "' and scope='';"), '2',
        'a payout QR upsert preserves the quota counter');
      const previous = await rpc(worker, 'set_worker_payout_account', {
        p_bank_code: 'ACB', p_bank_name: 'Asia Commercial Bank', p_account_number: '1234567890',
        p_account_holder: 'NGUYEN VAN A', p_qr_path: oldQr,
      });
      assert.equal(previous, null, 'the first payout record does not remove an existing QR');
      const replaced = await rpc(worker, 'set_worker_payout_account', {
        p_bank_code: 'ACB', p_bank_name: 'Asia Commercial Bank', p_account_number: '1234567890',
        p_account_holder: 'NGUYEN VAN A', p_qr_path: newQr,
      });
      assert.equal(replaced, oldQr, 'the payout RPC returns the prior QR for the established replacement flow');
      assert.ok(!(await upload('worker-payout-qr', `${worker.id}/qr-over.jpg`, worker.token)).ok,
        'the replacement stays within the two-object payout QR cap until the old QR is removed');
      const removed = await request('/storage/v1/object/worker-payout-qr', worker.token, { prefixes: [oldQr] }, false, 'DELETE');
      const removalBody = removed.ok ? {} : await removed.clone().json().catch(() => ({}));
      const removalCode = [removalBody.code, removalBody.error, removalBody.statusCode]
        .find(value => typeof value === 'string' || typeof value === 'number') ?? removed.status;
      assert.ok(removed.ok, `the Worker removes the old QR returned by the replacement RPC (HTTP ${removed.status}, ${String(removalCode).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)})`);
      stored.set('worker-payout-qr', stored.get('worker-payout-qr').filter(path => path !== oldQr));
      assert.equal(query("select object_count from nestscout_private.storage_upload_counters where bucket_id='worker-payout-qr' and owner_id='" + worker.id + "' and scope='';"), '1', 'Storage deletion releases the replaced payout QR quota slot');
      assert.ok((await upload('worker-payout-qr', `${worker.id}/next-qr.jpg`, worker.token)).ok,
        'removing the old QR releases its slot for a later replacement');
    } finally {
      for (const [bucket, paths] of stored) {
        if (paths.length === 0) continue;
        const removed = await request(`/storage/v1/object/${bucket}`, null, { prefixes: paths }, true, 'DELETE');
        assert.ok(removed.ok, `task-owned local ${bucket} objects are removed through Storage`);
      }
      if (requestIds.length > 0) {
        const ids = requestIds.map(id => `'${id}'`).join(', ');
        query(`delete from public.notifications where request_id in (${ids});
          delete from public.request_photos where request_id in (${ids});
          delete from public.service_quotes where request_id in (${ids});
          delete from public.service_requests where id in (${ids});`);
      }
      if (accounts.length > 0) {
        const ids = accounts.map(user => `'${user.id}'`).join(', ');
        query(`delete from nestscout_private.worker_dispatch_eligibility where user_id in (${ids});
          delete from auth.users where id in (${ids});`);
      }
    }
  });
});

after(async () => {
  for (const line of raceOutcomes) console.log(`RACE_OBSERVED ${line}`);
  try {
    kaelEdge?.assertHealthy();
  } finally {
    await kaelEdge?.stop();
  }
});

function diagnosticImage() {
  const chunk = (type, bytes) => {
    const name = Buffer.from(type);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([name, bytes])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, name, bytes, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0]))), chunk('IEND', Buffer.alloc(0))]);
}
test('the Supabase Edge isolate is abruptly terminated before persistence without repeating inference on replay', {
  timeout: 180000
}, async () => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url;
    const publicKey = status.env.PUBLISHABLE_KEY;
    const serviceKey = status.env.SERVICE_ROLE_KEY;
    const database = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], {
      encoding: 'utf8'
    }).trim();
    assert.match(database, /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], {
      input: sql,
      encoding: 'utf8'
    }).trim();
    const headers = {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      'content-type': 'application/json'
    };
    const email = `${randomUUID()}@example.invalid`;
    const password = randomUUID();
    const created = await fetch(origin + '/auth/v1/admin/users', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email,
        password,
        email_confirm: true
      })
    });
    assert.equal(created.status, 200);
    const owner = (await created.json()).id;
    const slug = 'kael-fault-' + randomUUID().slice(0, 8);
    const marker = slug.replaceAll('-', '_');
    const directory = path.join(root, 'supabase/functions', slug);
    let media;
    mkdirSync(directory);
    try {
      query(`insert into public.consent_events(user_id,purpose,granted,policy_version) values('${owner}','ai_sharing',true,'2026-11-09');
insert into nestscout_private.kael_vision_allowances(owner_id,valid_until,max_attempts,max_micro_usd,price_checked_at,reference)
values('${owner}',clock_timestamp()+interval '1 hour',3,1000000,clock_timestamp(),'local-deno-crash');
create function public.${marker}(p_run uuid) returns boolean language plpgsql security definer set search_path='' as $body$
begin
perform nestscout_private.kael_require_service();
update public.kael_runs set error_code='fault_ready',steps=steps+1 where id=p_run and owner_id='${owner}' and status='running';
return found;
end;$body$;
revoke all on function public.${marker}(uuid) from public,anon,authenticated;
grant execute on function public.${marker}(uuid) to service_role;`);
      const frames = [{
        type: 'message_start',
        message: {
          model: 'claude-haiku-5-5',
          usage: {
            input_tokens: 10
          }
        }
      }, {
        type: 'content_block_start',
        index: 0,
        content_block: {
          type: 'text',
          text: ''
        }
      }, {
        type: 'content_block_delta',
        index: 0,
        delta: {
          type: 'text_delta',
          text: 'Mình thấy ống nước màu trắng.'
        }
      }, {
        type: 'content_block_stop',
        index: 0
      }, {
        type: 'message_delta',
        delta: {
          stop_reason: 'end_turn'
        },
        usage: {
          output_tokens: 10
        }
      }, {
        type: 'message_stop'
      }].map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('');
      const wasm = readFileSync(path.join(root, 'supabase/functions/kael/edge_vision.wasm')).toString('base64');
      writeFileSync(path.join(directory, 'index.ts'), `
import {createKaelHost} from '../../../services/kael-core/src/gateway.ts';
const url=Deno.env.get('SUPABASE_URL')??'';
if(new URL(url).protocol!=='http:'||!['localhost','127.0.0.1','host.docker.internal','host.supabase.internal'].includes(new URL(url).hostname))throw Error('Local crash fixture only');
const env={SUPABASE_URL:url,SUPABASE_ANON_KEY:Deno.env.get('SUPABASE_ANON_KEY'),SUPABASE_SERVICE_ROLE_KEY:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),DEEPSEEK_API_KEY:'fixture-no-provider-secret',KAEL_MODEL_ROUTE:'deepseek',ANTHROPIC_API_KEY:'fixture-no-provider-secret',KAEL_ANTHROPIC_MODEL:'claude-haiku-5-5'};
const load=async()=>Uint8Array.from(atob('${wasm}'),character=>character.charCodeAt(0));
const finish=async value=>{
if(value.p_status!=='completed'||!value.p_complete)throw Error('Provider did not complete');
const marked=await fetch(url+'/rest/v1/rpc/${marker}',{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-type':'application/json'},body:JSON.stringify({p_run:value.p_run_id})});
if(!marked.ok||await marked.json()!==true)throw Error('Fault marker unavailable');
while(true){crypto.getRandomValues(new Uint8Array(1024));}
};
const fetcher=async(target,init)=>{
if(new URL(target).pathname.endsWith('/rpc/kael_finish_run'))return finish(JSON.parse(init.body));
if(new URL(target).origin===new URL(url).origin)return fetch(target,init);
if(target==='https://api.anthropic.com/v1/messages/count_tokens')return Response.json({input_tokens:10});
if(target!=='https://api.anthropic.com/v1/messages'||JSON.parse(init.body).model!=='claude-haiku-5-5')throw Error('Unexpected provider');
return new Response(${JSON.stringify(frames)});
};
const kael=createKaelHost(load,{fetcher,log:()=>{}});
Deno.serve(request=>kael.serve('gateway',request,env,{vision:{inference:{checkedAt:0,authorized:true}}}));
`);
      const login = await fetch(origin + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: {
          apikey: publicKey,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          email,
          password
        })
      });
      assert.equal(login.status, 200);
      const token = (await login.json()).access_token;
      const userHeaders = {
        apikey: publicKey,
        authorization: `Bearer ${token}`
      };
      const requestId = randomUUID();
      const upload = await fetch(origin + '/functions/v1/' + slug, {
        method: 'POST',
        headers: {
          ...userHeaders,
          'content-type': 'image/png',
          'x-kael-operation': 'media-upload',
          'x-kael-mode': 'client',
          'x-kael-request-id': requestId
        },
        body: diagnosticImage(),
        signal: AbortSignal.timeout(30000)
      });
      assert.equal(upload.status, 200);
      media = await upload.json();
      const turn = {
        request_id: requestId,
        conversation_id: null,
        mode: 'client',
        action: {
          type: 'message',
          text: 'Ảnh này có gì?',
          media_id: media.id
        }
      };
      const send = () => fetch(origin + '/functions/v1/' + slug, {
        method: 'POST',
        headers: {
          ...userHeaders,
          'content-type': 'application/json'
        },
        body: JSON.stringify(turn),
        signal: AbortSignal.timeout(45000)
      });
      const response = await send();
      assert.equal(response.status, 200);
      const received = response.text().then(text => ({
        text
      }), error => ({
        error: error.name
      }));
      let reached = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        if (query(`select count(*) from public.kael_runs where owner_id='${owner}' and error_code='fault_ready';`) === '1') {
          reached = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      assert.equal(reached, true, 'Deno must finish parsing the provider reply before the abrupt fault');
      assert.equal(query(`select count(*) from nestscout_private.kael_vision_reservations where owner_id='${owner}';`), '1');
      const transport = await received;
      assert.equal(transport.error, 'TypeError', 'The platform must abruptly terminate the isolate transport without a client timeout');
      assert.equal(query(`select status from public.kael_runs where owner_id='${owner}';`), 'running');
      query(`update public.kael_runs set started_at=clock_timestamp()-interval '4 minutes' where owner_id='${owner}';`);
      let replay;
      for (let attempt = 0; attempt < 30; attempt++) {
        try {
          const retry = await send();
          if (retry.status === 200) {
            replay = await retry.text();
            break;
          }
          await retry.body.cancel();
        } catch (error) {
          assert.ok(error instanceof Error);
        }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      assert.match(replay ?? '', /run_failed/);
      assert.doesNotMatch(replay, /run_completed/);
      assert.equal(query(`select status from public.kael_runs where owner_id='${owner}';`), 'interrupted');
      assert.equal(query(`select count(*) from public.kael_messages where owner_id='${owner}' and role='assistant';`), '0');
      assert.equal(query(`select count(*) from nestscout_private.kael_vision_reservations where owner_id='${owner}';`), '1');
      assert.equal(query(`select steps from public.kael_runs where owner_id='${owner}';`), '1');
      kaelEdge.assertHealthy();
    } finally {
      query(`update public.kael_runs set status='interrupted',finished_at=clock_timestamp() where owner_id='${owner}' and status='running';
delete from nestscout_private.kael_vision_reservations where owner_id='${owner}';delete from nestscout_private.kael_vision_allowances where owner_id='${owner}';drop function if exists public.${marker}(uuid);`);
      if (media) {
        const removed = await fetch(origin + '/storage/v1/object/kael-media', {
          method: 'DELETE',
          headers,
          body: JSON.stringify({
            prefixes: [`${owner}/${media.id}.png`]
          })
        });
        assert.equal(removed.status, 200);
        query(`delete from public.kael_media where owner_id='${owner}';`);
      }
      query(`delete from public.kael_messages where owner_id='${owner}';delete from public.kael_runs where owner_id='${owner}';delete from public.kael_conversations where owner_id='${owner}';delete from public.consent_events where user_id='${owner}';`);
      const removed = await fetch(origin + '/auth/v1/admin/users/' + owner, {
        method: 'DELETE',
        headers
      });
      assert.equal(removed.status, 200);
      rmSync(path.join(directory, 'index.ts'));
      rmdirSync(directory);
    }
  });
});
test('abrupt Edge worker termination retains reservations and safely interrupts six inference windows', {
  timeout: 240000
}, async t => {
  await withLocalLock(async () => {
    const runtime = localRuntime();
    const stack = runtime.verify();
    const status = runtime.status();
    const origin = stack.endpoints['rest.http'].url;
    const service = status.env.SERVICE_ROLE_KEY;
    const publishable = status.env.PUBLISHABLE_KEY;
    const database = execFileSync('docker', ['ps', '--filter', `label=com.supabase.stack=${stack.id}`, '--filter', 'label=com.supabase.service=database', '--format', '{{.ID}}'], {
      encoding: 'utf8'
    }).trim();
    assert.match(database, /^[a-f0-9]{12,64}$/);
    const query = sql => execFileSync('docker', ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], {
      input: sql,
      encoding: 'utf8'
    }).trim();
    const headers = {
      apikey: service,
      authorization: `Bearer ${service}`,
      'content-type': 'application/json'
    };
    const rpc = async (name, body) => {
      const response = await fetch(`${origin}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-edge-crash-'));
    const workerFile = path.join(directory, 'worker.mjs');
    const gateway = pathToFileURL(path.join(root, 'services/kael-core/src/gateway.ts')).href;
    writeFileSync(workerFile, `
import {readFile} from 'node:fs/promises';
import {createKaelHost} from ${JSON.stringify(gateway)};
const hold=async phase=>{process.send({phase});await new Promise(()=>{});};
process.once('message',async data=>{
const {env,token,turn,phase,wasm}=data;
const local=async(url,init)=>{
const name=new URL(url).pathname.split('/').at(-1);
const sent=name.startsWith('kael_')&&typeof init.body==='string'?JSON.parse(init.body):{};
if(name==='kael_finish_run'&&phase==='before_finish'){if(sent.p_status!=='completed'||!sent.p_complete)throw Error('Provider did not complete');await hold(phase);}
const response=await fetch(url,init);
if(name==='kael_edge_start_media_run'&&phase==='accepted')await hold(phase);
if(name==='kael_finish_run'&&phase==='saved_before_terminal')await hold(phase);
if(name==='kael_vision_authorize'){
const result=await response.clone().json();
process.send({diagnostic:{authorization_status:response.status,price:result?.price_checked_at??null}});
if(sent.p_payload_hash&&result&&phase==='reserved')await hold(phase);
}
return response;
};
const fetcher=async(url,init)=>{
if(new URL(url).origin===env.SUPABASE_URL)return local(url,init);
if(url==='https://api.anthropic.com/v1/messages/count_tokens')return Response.json({input_tokens:10});
if(url!=='https://api.anthropic.com/v1/messages')throw Error('Unexpected provider');
const body=JSON.parse(init.body);
if(body.model!=='claude-haiku-5-5'||body.max_tokens!==2048)throw Error('Unbounded model');
process.send({providerCall:true});
if(phase==='provider_started')await hold(phase);
const frames=[
{type:'message_start',message:{model:'claude-haiku-5-5',usage:{input_tokens:10}}},
{type:'content_block_start',index:0,content_block:{type:'text',text:''}},
{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Mình thấy ống nước trắng trong ảnh.'}},
{type:'content_block_stop',index:0},
{type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:10}},
{type:'message_stop'}];
const first=frames.slice(0,3).map(x=>'data: '+JSON.stringify(x)+'\\n\\n').join('');
const rest=frames.slice(3).map(x=>'data: '+JSON.stringify(x)+'\\n\\n').join('');
const response=new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(first));if(phase==='partial')return;controller.enqueue(new TextEncoder().encode(rest));controller.close();}}));
if(phase==='completed')await hold(phase);
return response;
};
const kael=createKaelHost(async()=>new Uint8Array(await readFile(wasm)),{fetcher,log:event=>process.send({diagnostic:event})});
const response=await kael.serve('gateway',new Request('http://edge.test/functions/v1/kael',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(turn)}),env,{vision:{inference:{checkedAt:0,authorized:true}}});
const reader=response.body.getReader();let text='';while(true){const item=await reader.read();if(item.done)break;text+=new TextDecoder().decode(item.value);if(phase==='partial'&&text.includes('message_delta'))await hold(phase);}
process.send({unexpectedCompletion:true});
});
`);
    try {
      for (const phase of ['accepted', 'reserved', 'provider_started', 'partial', 'completed', 'before_finish', 'saved_before_terminal', 'concurrency']) {
        await t.test(phase, async () => {
          const password = randomUUID();
          const email = `${randomUUID()}@example.invalid`;
          const created = await fetch(origin + '/auth/v1/admin/users', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              email,
              password,
              email_confirm: true
            })
          });
          assert.equal(created.status, 200);
          const owner = (await created.json()).id;
          let child;
          let media;
          try {
            const login = await fetch(origin + '/auth/v1/token?grant_type=password', {
              method: 'POST',
              headers: {
                apikey: publishable,
                'content-type': 'application/json'
              },
              body: JSON.stringify({
                email,
                password
              })
            });
            assert.equal(login.status, 200);
            const token = (await login.json()).access_token;
            query(`insert into public.consent_events(user_id,purpose,granted,policy_version) values('${owner}','ai_sharing',true,'2026-11-09');
insert into nestscout_private.kael_vision_allowances(owner_id,valid_until,max_attempts,max_micro_usd,price_checked_at,reference) values('${owner}',clock_timestamp()+interval '1 hour',3,1000000,clock_timestamp(),'local-crash-fixture');`);
            const requestId = randomUUID();
            const normalized = kael.evaluate('image.normalize', { image: diagnosticImage().toString('base64'), mime: 'image/png' });
            assert.ok(normalized);
            const image = Buffer.from(normalized.image, 'base64');
            const hash = Buffer.from(await crypto.subtle.digest('SHA-256', image)).toString('hex');
            media = await rpc('kael_media_reserve', {
              p_actor: owner,
              p_request_id: requestId,
              p_conversation_id: null,
              p_mode: 'client',
              p_content_hash: hash,
              p_byte_size: image.length
            });
            const upload = await fetch(origin + '/storage/v1/object/kael-media/' + media.path, {
              method: 'POST',
              headers: {
                apikey: service,
                authorization: `Bearer ${service}`,
                'content-type': 'image/png'
              },
              body: image
            });
            assert.equal(upload.status, 200);
            assert.equal(await rpc('kael_media_uploaded', {
              p_actor: owner,
              p_id: media.id
            }), true);
            const env = {
              SUPABASE_URL: origin,
              SUPABASE_ANON_KEY: publishable,
              SUPABASE_SERVICE_ROLE_KEY: service,
              ANTHROPIC_API_KEY: 'fixture-no-provider-secret',
              KAEL_ANTHROPIC_MODEL: 'claude-haiku-5-5',
              DEEPSEEK_API_KEY: 'fixture-no-provider-secret',
              KAEL_MODEL_ROUTE: 'deepseek'
            };
            const turn = {
              request_id: requestId,
              conversation_id: null,
              mode: 'client',
              action: {
                type: 'message',
                text: 'Ảnh này có gì?',
                media_id: media.id
              }
            };
            if (phase === 'concurrency') {
              const started = await rpc('kael_edge_start_media_run', {
                p_actor: owner,
                p_request_id: requestId,
                p_conversation_id: null,
                p_mode: 'client',
                p_user_text: turn.action.text,
                p_media_id: media.id
              });
              assert.equal(started.status, 'started');
              const results = await Promise.all(Array.from({
                length: 12
              }, () => rpc('kael_vision_authorize', {
                p_actor: owner,
                p_run_id: started.run_id,
                p_media_id: media.id,
                p_payload_hash: 'b'.repeat(64)
              })));
              assert.equal(results.filter(Boolean).length, 1);
              assert.equal(query(`select count(*) from nestscout_private.kael_vision_reservations where owner_id='${owner}';`), '1');
              assert.equal(query(`select sum(reserved_micro_usd) from nestscout_private.kael_vision_reservations where owner_id='${owner}';`), '333333');
              return;
            }
            let providerCalls = 0;
            child = fork(workerFile, [], {
              execArgv: [],
              stdio: ['ignore', 'ignore', 'pipe', 'ipc']
            });
            let diagnostics = '';
            child.stderr.on('data', bytes => {
              diagnostics += bytes.toString();
            });
            const reached = new Promise((resolve, reject) => {
              child.on('message', message => {
                if (message.diagnostic) diagnostics += JSON.stringify(message.diagnostic);
                if (message.providerCall) providerCalls++;
                if (message.phase === phase) resolve();
                if (message.unexpectedCompletion) reject(Error('Worker finished before fault: ' + diagnostics.slice(-2000)));
              });
              child.once('exit', () => reject(Error('Worker exited before fault: ' + diagnostics.slice(-1500))));
            });
            child.send({
              env,
              token,
              turn,
              phase,
              wasm: path.join(root, 'supabase/functions/kael/edge_vision.wasm')
            });
            await Promise.race([reached, new Promise((_, reject) => {
              const timer = setTimeout(() => reject(Error('Fault phase timeout')), 20000);
              timer.unref();
            })]);
            const exited = new Promise(resolve => child.once('exit', resolve));
            child.kill('SIGKILL');
            await exited;
            const saved = phase === 'saved_before_terminal';
            assert.equal(query(`select status from public.kael_runs where owner_id='${owner}';`), saved ? 'completed' : 'running');
            assert.equal(query(`select count(*) from nestscout_private.kael_vision_reservations where owner_id='${owner}';`), phase === 'accepted' ? '0' : '1');
            assert.equal(providerCalls, ['accepted', 'reserved'].includes(phase) ? 0 : 1);
            query(`update public.kael_runs set started_at=clock_timestamp()-interval '4 minutes' where owner_id='${owner}';`);
            const replay = await rpc('kael_edge_start_media_run', {
              p_actor: owner,
              p_request_id: requestId,
              p_conversation_id: null,
              p_mode: 'client',
              p_user_text: turn.action.text,
              p_media_id: media.id
            });
            assert.equal(replay.run_status, saved ? 'completed' : 'interrupted');
            assert.equal(query(`select count(*) from public.kael_messages where owner_id='${owner}' and role='user';`), '1');
            assert.equal(query(`select count(*) from public.kael_messages where owner_id='${owner}' and role='assistant';`), saved ? '1' : '0');
            assert.equal(query(`select count(*) from public.kael_runs where owner_id='${owner}';`), '1');
            assert.equal(await rpc('kael_vision_authorize', {
              p_actor: owner,
              p_run_id: replay.run_id,
              p_media_id: media.id,
              p_payload_hash: 'b'.repeat(64)
            }), null);
            if (phase !== 'accepted' && !saved) {
              const refused = await fetch(origin + '/storage/v1/object/kael-media', {
                method: 'DELETE',
                headers,
                body: JSON.stringify({
                  prefixes: [media.path]
                })
              });
              assert.notEqual(refused.status, 200);
              const retained = await fetch(origin + '/storage/v1/object/authenticated/kael-media/' + media.path, {
                headers
              });
              assert.equal(retained.status, 200);
              await retained.body.cancel();
            }
          } finally {
            if (child && child.exitCode === null && child.signalCode === null) {
              const stopped = new Promise(resolve => child.once('exit', resolve));
              child.kill('SIGKILL');
              await stopped;
            }
            query(`update public.kael_runs set status='interrupted',finished_at=clock_timestamp(),error_code='test_cleanup' where owner_id='${owner}' and status='running';`);
            query(`delete from nestscout_private.kael_vision_reservations where owner_id='${owner}';delete from nestscout_private.kael_vision_allowances where owner_id='${owner}';`);
            if (media) {
              const deleted = await fetch(origin + '/storage/v1/object/kael-media', {
                method: 'DELETE',
                headers,
                body: JSON.stringify({
                  prefixes: [media.path]
                })
              });
              assert.equal(deleted.status, 200);
              query(`delete from public.kael_media where id='${media.id}';`);
            }
            query(`delete from public.kael_messages where owner_id='${owner}';delete from public.kael_runs where owner_id='${owner}';delete from public.kael_conversations where owner_id='${owner}';delete from public.consent_events where user_id='${owner}';`);
            const removed = await fetch(origin + '/auth/v1/admin/users/' + owner, {
              method: 'DELETE',
              headers
            });
            assert.equal(removed.status, 200);
          }
        });
      }
    } finally {
      assert.equal(path.dirname(directory), tmpdir());
      rmSync(directory, {
        recursive: true
      });
    }
  });
});
