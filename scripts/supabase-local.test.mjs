import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, unlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';
import { main as runLocalAction, validateLocalConfig, scopedLocalPilotEnvironment, validateContainer, liveContainers, settleRunning, validateLocalStatus, validateDockerEndpoint, redactDiagnostic, withLocalLock, validateLocalFiles, localLockStatus, localEnvironment, safeDiagnostic, safeEndpoints, isMissingStack, databaseTestDiagnostic, kaelWorkerInstances, removeKaelWorkerInstance, lockCommandLabel } from './supabase-local.mjs';
import { localTools, safeToolResult } from './supabase-mcp.mjs';

const config = parse(readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8'));
test('push transport isolates failures, checks receipts and never forwards private content', async () => {
  const { createPushDispatch } = await import('../supabase/functions/push-dispatch/handler.ts');
  const env = { PUSH_DISPATCH_SECRET: 'test-only', SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'internal' };
  const calls = [];
  const settled = [];
  const handler = createPushDispatch({ env, fetcher: async (url, init) => {
    calls.push(url);
    const body = JSON.parse(init.body);
    if (url.startsWith(env.SUPABASE_URL)) {
      if (body.p_results) settled.push(...body.p_results);
      return Response.json(body.p_results ? [] : [
        { id: 'a', lease: 'lease', token: 'one', destination: 'quotes', body: 'private' },
        { id: 'b', lease: 'lease', token: 'two', destination: 'requests', focus: 'request-id', kind: 'job_arrived' },
        { id: 'c', lease: 'lease', token: 'three', ticket: 'pending' },
        { id: 'd', lease: 'lease', token: 'four', ticket: 'failed' },
        { id: 'e', lease: 'lease', token: 'five', ticket: 'missing' },
      ]);
    }
    if (url.endsWith('getReceipts')) {
      assert.deepEqual(body, { ids: ['pending', 'failed', 'missing'] });
      return Response.json({ data: { pending: { status: 'error', details: { error: 'DeviceNotRegistered' } }, failed: { status: 'error' } } });
    }
    assert.equal(init.body.includes('private'), false);
    assert.equal(body[1].title, 'Thợ đã đến nơi');
    assert.deepEqual(body[1].data, { delivery: 'b', destination: 'requests', focus: 'request-id' });
    assert.deepEqual(body.map(row => row.to), ['one', 'two']);
    return Response.json({ data: [{ status: 'ok', id: 'accepted' }, { status: 'error' }] });
  } });
  const invoke = secret => handler(new Request('https://push.invalid', { method: 'POST', headers: { 'x-dispatch-secret': secret } }));
  assert.equal((await invoke('wrong')).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await invoke('test-only')).status, 502);
  assert.deepEqual(settled.map(row => [row.id, row.outcome]), [['c', 'unregistered'], ['d', 'resend'], ['e', 'retry'], ['a', 'accepted'], ['b', 'retry']]);
  assert.equal(settled[3].ticket, 'accepted');
});

const stackId = 'a'.repeat(64);
const status = {
  identity: { id: stackId, project_root: 'fixture-root', branch_context: 'refs/heads/fixture' },
  runtime: 'docker', owner: 'reachable', lifecycle: 'running',
  endpoints: {
    'database.sql': { address: '127.0.0.1', port: 25001, url: 'tcp://127.0.0.1:25001' },
    'rest.http': { protocol: 'http', address: '127.0.0.1', port: 25002, url: 'http://127.0.0.1:25002' },
  },
};
const validate = value => validateLocalStatus(value, 'fixture-root', 'refs/heads/fixture');

test('failed SQL diagnostics expose only assertion numbers and static repository labels, never raw upstream data', () => {
  const sensitive = 'unrecognized-private-value';
  const tests = [{ file: 'fixture.test.sql', content: "select ok(false, 'Known fixture label');" }];
  const result = databaseTestDiagnostic({ status: 1,
    stdout: `not ok 7 - Known fixture label\nnot ok 8 - ${sensitive}\nfixture.test.sql\n`,
    stderr: `Bearer ${sensitive}; password=${sensitive}; got=${sensitive}`,
  }, tests);
  assert.deepEqual(result, { exit: 1, failures: [
    { assertion: 7, description: 'Known fixture label' },
    { assertion: 8, description: 'Description withheld; not a static repository test label.' },
  ], files: ['fixture.test.sql'], categories: ['sql_assertion'] });
  assert.ok(!JSON.stringify(result).includes(sensitive));
  assert.deepEqual(databaseTestDiagnostic(new Error(sensitive), tests), { exit: null, failures: [], files: [], categories: [] });
  assert.deepEqual(databaseTestDiagnostic({ status: 1, stderr: 'connection refused; failed to pull; permission denied' }, tests).categories,
    ['connection_refused', 'artifact_resolution', 'permission_denied']);
});

test('database failure summaries report only registered fixture filenames', () => {
  const tests = [{ file: 'booking-hold-foundation.test.sql', content: "select ok(false, 'Known booking label');" }];
  const report = databaseTestDiagnostic({ status: 1, stdout: 'booking-hold-foundation.test.sql .. Dubious, test returned 1\nResult: FAIL' }, tests);
  assert.deepEqual(report.failures, [{ assertion: 0, description: 'Database file failed: booking-hold-foundation.test.sql' }]);
  assert.deepEqual(report.categories, ['sql_assertion']);
});
test('only the pinned CLI missing-stack response permits cold start or absent-stack stop', () => {
  const response = { _tag: 'Error', error: { code: 'ExperimentalStackStatusError', message: 'No managed stack exists for the selected project.' } };
  const failure = { status: 1, stdout: JSON.stringify(response) };
  assert.equal(isMissingStack(failure), true);
  for (const other of [{ ...failure, status: 2 }, { ...failure, stdout: '' },
    { ...failure, stdout: JSON.stringify({ ...response, _tag: 'Unknown' }) },
    { ...failure, stdout: JSON.stringify({ ...response, error: { ...response.error, code: 'OtherFailure' } }) },
    { ...failure, stdout: JSON.stringify({ ...response, error: { ...response.error, message: 'Owner unavailable' } }) }]) {
    assert.equal(isMissingStack(other), false);
  }
});

test('reject target overrides before Docker operations', () => {
  for (const [script, args] of [['supabase-local.mjs', ['reset', '--linked']], ['supabase-local.mjs', ['serve-kael', '--linked']],
    ['supabase-local.mjs', ['serve-kael', '--providers']], ['supabase-mcp.mjs', ['--url=https://example.invalid']]]) {
    const result = spawnSync(process.execPath,
      [fileURLToPath(new URL(script, import.meta.url)), ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /overrides are forbidden/);
  }
});

test('Kael can serve on the isolated local stack without changing phone authentication or enabling providers', () => {
  assert.equal(config.edge_runtime.enabled, true);
  assert.equal(config.auth.enable_signup, false);
  assert.equal(config.auth.enable_anonymous_sign_ins, false);
  assert.equal(config.auth.sms, undefined);
  assert.deepEqual(Object.keys(config.functions).sort(), ['finance', 'kael', 'kael-media-cleanup', 'kael-vision-canary', 'push-dispatch', 'send-sms-hook']);
  assert.deepEqual({ ...config.functions['push-dispatch'] }, { verify_jwt: false });
  assert.deepEqual({ ...config.functions.finance }, { verify_jwt: true, static_files: ['./functions/finance/finance.wasm'] });
  assert.deepEqual({ ...config.functions['send-sms-hook'] }, { verify_jwt: false });
  const importMap = '../scripts/kael-edge-imports.json';
  assert.deepEqual({ ...config.functions['kael-media-cleanup'] }, { entrypoint: './functions/kael/index.ts', import_map: importMap, verify_jwt: true, static_files: ['./functions/kael/edge_vision.wasm'] });
  assert.deepEqual({ ...config.functions['kael-vision-canary'] }, { entrypoint: './functions/kael/index.ts', import_map: importMap, verify_jwt: true, static_files: ['./functions/kael/edge_vision.wasm'] });
  assert.deepEqual(Object.keys(config.functions.kael), ['import_map', 'static_files', 'env']);
  assert.equal(config.functions.kael.import_map, importMap);
  assert.deepEqual(config.functions.kael.static_files, ['./functions/kael/edge_vision.wasm']);
  assert.deepEqual({ ...config.functions.kael.env }, Object.fromEntries([
    'KAEL_DEVELOPER_PILOT', 'KAEL_DEVELOPER_PILOT_ID', 'KAEL_PILOT_GENERATION', 'KAEL_PILOT_WORKER_ID',
  ].map(name => [name, `env(NESTSCOUT_LOCAL_${name})`])));
  assert.equal(config.edge_runtime.secrets, undefined);
});

test('accept isolated config and reject linked, legacy, static-port and declarative targets', () => {
  assert.equal(validateLocalConfig(config, false), config.project_id);
  assert.throws(() => validateLocalConfig(config, true));
  assert.throws(() => validateLocalConfig({ ...config, project_id: 'nestscout' }, false));
  assert.throws(() => validateLocalConfig({ ...config, db: { ...config.db, port: 54322 } }, false));
  assert.throws(() => validateLocalConfig({ ...config, experimental: { stack: false } }, false));
  assert.throws(() => validateLocalConfig({ ...config, db: { ...config.db, migrations: { enabled: true, schema_paths: ['schemas/*.sql'] } } }, false));
  assert.throws(() => validateLocalConfig({ ...config, api: { ...config.api, schemas: [...config.api.schemas, 'unreviewed'] } }, false));
});

test('local Kael only forwards pilot metadata and rejects shared or redirected bindings', () => {
  const settings = {
    KAEL_DEVELOPER_PILOT: 'local_8085', DEEPSEEK_API_KEY: 'fixture-only', ANTHROPIC_API_KEY: 'fixture-only',
    PERPLEXITY_API_KEY: 'fixture-only', KAEL_WEB_SEARCH: 'enabled', KAEL_ENABLED_EFFECTS: 'unapproved',
  };
  assert.deepEqual(scopedLocalPilotEnvironment(config, settings), { NESTSCOUT_LOCAL_KAEL_DEVELOPER_PILOT: 'local_8085' });
  for (const name of ['kael_developer_pilot', 'perplexity_api_key']) {
    const binding = { VALUE: `env(nestscout_local_${name})` };
    assert.throws(() => scopedLocalPilotEnvironment({ ...config, edge_runtime: { ...config.edge_runtime, secrets: binding } }, settings), /shared or other/);
    assert.throws(() => scopedLocalPilotEnvironment({ ...config, functions: { ...config.functions, sibling: { env: binding } } }, settings), /shared or other/);
  }
  assert.throws(() => scopedLocalPilotEnvironment({ ...config, functions: { kael: { ...config.functions.kael, entrypoint: './sibling.ts' } } }, settings), /default Kael function/);
  assert.throws(() => scopedLocalPilotEnvironment({ ...config, functions: { kael: { ...config.functions.kael, static_files: ['./functions/sibling/*'] } } }, settings), /default Kael function/);
  const extra = { ...config.functions.kael.env, PERPLEXITY_API_KEY: 'env(NESTSCOUT_LOCAL_PERPLEXITY_API_KEY)' };
  assert.throws(() => scopedLocalPilotEnvironment({ ...config, functions: { kael: { ...config.functions.kael, env: extra } } }, settings), /approved pilot metadata/);
  const secrets = { PERPLEXITY_API_KEY: 'env(PERPLEXITY_API_KEY)' };
  assert.throws(() => scopedLocalPilotEnvironment({ ...config, edge_runtime: { ...config.edge_runtime, secrets } }, settings), /hosted Supabase Edge/);
});

test('legacy local pilot web preview is rejected before opening a stack', () => {
  const script = fileURLToPath(new URL('./kael-developer-pilot.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'preview'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /LEGACY_PREVIEW_RETIRED/);
});

test('local pilot arming stops before opening a stack or accessing credentials', () => {
  const script = fileURLToPath(new URL('./kael-developer-pilot.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'arm'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /LOCAL_PILOT_OFFLINE/);
});

test('a lazy service that sleeps between listing and inspection is dropped, not reported as a failure', () => {
  const running = { Config: { Labels: { 'com.supabase.stack': stackId, 'com.supabase.service': 'database' } }, State: { Running: true } };
  const slept = { Config: { Labels: { 'com.supabase.stack': stackId, 'com.supabase.service': 'rest' } }, State: { Running: false } };
  assert.deepEqual(liveContainers([running, slept]), [running]);
  assert.deepEqual(liveContainers([slept]), []);
  assert.deepEqual(liveContainers([{ Config: running.Config }]), []);
});

test('reject wrong container identity, stopped services and public Docker bindings', () => {
  const container = {
    Config: { Labels: { 'com.supabase.stack': stackId, 'com.supabase.service': 'database' } }, State: { Running: true },
    HostConfig: { NetworkMode: 'fixture-bridge' },
    NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '25003' }] } },
  };
  assert.doesNotThrow(() => validateContainer(container, stackId));
  assert.throws(() => validateContainer(container, 'b'.repeat(64)));
  assert.throws(() => validateContainer({ ...container, State: { Running: false } }, stackId));
  assert.throws(() => validateContainer({ ...container, HostConfig: { NetworkMode: 'host' }, NetworkSettings: { Ports: {} } }, stackId));
  assert.throws(() => validateContainer({ ...container, NetworkSettings: { Ports: {} } }, stackId));
  for (const HostIp of ['0.0.0.0', '::']) {
    container.NetworkSettings.Ports['5432/tcp'][0].HostIp = HostIp;
    assert.throws(() => validateContainer(container, stackId));
  }
});

test('derive local MCP only from a running, matching worktree/branch stack', () => {
  assert.equal(validate(status), 'http://127.0.0.1:25002/mcp');
  for (const patch of [{ runtime: 'native' }, { owner: 'unavailable' }, { lifecycle: 'stopped' },
    { identity: { ...status.identity, id: 'unknown' } },
    { identity: { ...status.identity, project_root: 'another-worktree' } },
    { identity: { ...status.identity, branch_context: 'refs/heads/main' } }]) {
    assert.throws(() => validate({ ...status, ...patch }));
  }
  for (const url of ['https://example.supabase.co', 'http://user:dummy@127.0.0.1:25002', 'http://127.0.0.1:54321', 'http://127.0.0.1:25002/?access_token=synthetic', 'http://127.0.0.1:25002/override']) {
    assert.throws(() => validate({ ...status, endpoints: { ...status.endpoints, 'rest.http': { ...status.endpoints['rest.http'], url } } }));
  }
});

test('reject remote Docker daemons', () => {
  assert.doesNotThrow(() => validateDockerEndpoint('npipe:////./pipe/dockerDesktopLinuxEngine'));
  assert.doesNotThrow(() => validateDockerEndpoint('unix:///var/run/docker.sock'));
  assert.throws(() => validateDockerEndpoint('tcp://example.invalid:2376'));
  assert.throws(() => validateDockerEndpoint('ssh://example.invalid'));
  assert.throws(() => validateDockerEndpoint('npipe:////remote-server/pipe/docker_engine'));
});

test('lock remains held across asynchronous MCP calls and releases after failure', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-lock-test-'));
  try {
    await assert.rejects(withLocalLock(async () => {
      await Promise.resolve();
      assert.equal(JSON.parse(readFileSync(path.join(directory, '.cache/supabase-local.lock'))).pid, process.pid);
      await assert.rejects(withLocalLock(() => {}, directory), /EEXIST/);
      throw new Error('synthetic failure');
    }, directory), /synthetic failure/);
    assert.equal(await withLocalLock(() => 'released', directory), 'released');
    const lock = path.join(directory, '.cache/supabase-local.lock');
    await assert.rejects(withLocalLock(() => writeFileSync(lock, JSON.stringify({ lease: 'replacement' })), directory), /ownership changed/);
    assert.equal(JSON.parse(readFileSync(lock)).lease, 'replacement');
    unlinkSync(lock);
    const module = new URL('./supabase-local.mjs', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { withLocalLock } from ${JSON.stringify(module)}; await withLocalLock(() => process.exit(0), ${JSON.stringify(directory)});`]);
    assert.equal(child.status, 0);
    assert.ok(existsSync(lock));
    await assert.rejects(withLocalLock(() => {}, directory), /EEXIST.*process \d+, started \d{4}-.*running node.*was interrupted.*db:lock.*remove that file/);
    assert.equal(JSON.parse(readFileSync(lock)).pid > 0, true, 'an interrupted lock is reported, never removed or taken over automatically');
    const interrupted = localLockStatus(directory);
    assert.equal(interrupted.state, 'interrupted');
    assert.equal(interrupted.pid, JSON.parse(readFileSync(lock)).pid);
    assert.match(interrupted.startedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(interrupted.command, /^\S+/);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, lease: 'live' }));
    await assert.rejects(withLocalLock(() => {}, directory), error => error.code === 'EEXIST');
    assert.equal(JSON.parse(readFileSync(lock)).lease, 'live');
    assert.deepEqual(localLockStatus(directory), { state: 'held', pid: process.pid, startedAt: null, command: null }, 'a live holder is reported as held');
    writeFileSync(lock, 'not json');
    assert.deepEqual(localLockStatus(directory), { state: 'unreadable', reason: 'invalid JSON' });
    writeFileSync(lock, JSON.stringify({ lease: 'no pid' }));
    assert.deepEqual(localLockStatus(directory), { state: 'unreadable', reason: 'no process id' });
    await assert.rejects(withLocalLock(() => {}, directory), error => error.code === 'EEXIST' && !/was interrupted/.test(error.message), 'an unreadable lock is never described as interrupted');
    unlinkSync(lock);
    assert.deepEqual(localLockStatus(directory), { state: 'free' });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the lock record and every lock diagnostic carry only a script name and an allow-listed action', async () => {
  const secretPath = 'C:/Users/someone/private-folder/reauthorize-input.json';
  const secretSha = 'f'.repeat(40);
  assert.equal(lockCommandLabel('/repo/scripts/kael-developer-pilot.mjs', ['reauthorize', secretPath, secretSha]), 'kael-developer-pilot.mjs reauthorize');
  assert.equal(lockCommandLabel('C:\\repo\\scripts\\supabase-local-cli.mjs', ['start']), 'supabase-local-cli.mjs start');
  assert.equal(lockCommandLabel('/repo/scripts/tool.mjs', [secretPath]), 'tool.mjs');
  assert.equal(lockCommandLabel('/repo/scripts/tool.mjs', []), 'tool.mjs');
  assert.equal(lockCommandLabel(undefined, ['start']), 'node start');
  assert.equal(lockCommandLabel('/repo/scripts/bad name;rm -rf.mjs', ['start']), 'node start');

  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-lock-label-'));
  const lock = path.join(directory, '.cache/supabase-local.lock');
  try {
    mkdirSync(path.dirname(lock), { recursive: true });
    const tampered = {
      pid: 2 ** 22 + 1, startedAt: new Date().toISOString(), lease: 'x',
      command: `node ${secretPath} --token=${secretSha}`,
    };
    writeFileSync(lock, JSON.stringify(tampered));
    const status = localLockStatus(directory);
    assert.equal(status.state, 'interrupted');
    assert.equal(JSON.stringify(status).includes(secretPath), false);
    assert.equal(JSON.stringify(status).includes(secretSha), false);
    assert.equal(status.command, 'node');
    let message = '';
    await withLocalLock(() => {}, directory).catch(error => { message = error.message; });
    assert.match(message, /EEXIST/);
    assert.equal(message.includes(secretPath), false);
    assert.equal(message.includes(secretSha), false);
    writeFileSync(lock, JSON.stringify({ ...tampered, startedAt: `secret ${secretSha}`, command: 42 }));
    const forged = localLockStatus(directory);
    assert.equal(forged.startedAt, null);
    assert.equal(forged.command, null);
    unlinkSync(lock);
    let recorded = null;
    await withLocalLock(() => {
      recorded = JSON.parse(readFileSync(lock, 'utf8')).command;
    }, directory);
    assert.equal(recorded, lockCommandLabel(process.argv[1], process.argv.slice(2)));
    assert.match(recorded, /^[A-Za-z0-9._-]+( [a-z-]+)?$/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Edge worker inspection and removal are bounded to the verified stack and a proven registration', () => {
  const stack = 'stack-abc';
  const registration = '11111111-1111-4111-8111-111111111111';
  const calls = [];
  const dockerReturning = output => (command, args) => {
    calls.push([command, args]);
    return output;
  };

  assert.deepEqual(kaelWorkerInstances(dockerReturning(`${registration}\r\n\r\n  \n22222222-2222-4222-8222-222222222222\n`), stack),
    [registration, '22222222-2222-4222-8222-222222222222']);
  assert.deepEqual(calls[0][1].filter(argument => argument.startsWith('label=')),
    [`label=com.supabase.stack=${stack}`, 'label=com.supabase.service=functions']);
  assert.throws(() => kaelWorkerInstances(dockerReturning(''), ''), /verified stack identity/);
  assert.throws(() => kaelWorkerInstances(dockerReturning(''), undefined), /verified stack identity/);

  calls.length = 0;
  assert.equal(removeKaelWorkerInstance(dockerReturning('abc123\ndef456\n'), stack, registration), 2);
  const [listing, removal] = calls;
  assert.deepEqual(listing[1].filter(argument => argument.startsWith('label=')), [
    `label=com.supabase.stack=${stack}`, 'label=com.supabase.service=functions', `label=com.supabase.instance=${registration}`,
  ]);
  assert.deepEqual(removal[1], ['rm', '--force', 'abc123', 'def456']);

  calls.length = 0;
  assert.equal(removeKaelWorkerInstance(dockerReturning('\n'), stack, registration), 0);
  assert.equal(calls.length, 1, 'nothing is removed when no container carries the proven registration');
  assert.equal(calls.some(([, args]) => args[0] === 'rm'), false);

  for (const unsafe of ['', undefined, null, '--all', 'abc', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', `${registration} `, `${registration}\n--force`, `${registration},other`, 'x'.repeat(5000)]) {
    calls.length = 0;
    assert.throws(() => removeKaelWorkerInstance(dockerReturning('abc'), stack, unsafe), /proven to belong to the caller/);
    assert.equal(calls.length, 0, 'an unverified registration never reaches Docker');
  }
  for (const missing of ['', undefined]) {
    calls.length = 0;
    assert.throws(() => removeKaelWorkerInstance(dockerReturning('abc'), missing, registration), /verified stack identity/);
    assert.equal(calls.length, 0, 'an unverified stack never reaches Docker');
  }
});

test('reject every dotenv/link override and scrub case-insensitive ambient target selection', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-target-test-'));
  mkdirSync(path.join(directory, 'supabase/.temp'), { recursive: true });
  try {
    writeFileSync(path.join(directory, '.env.example'), '');
    validateLocalFiles(directory);
    for (const name of ['.env', '.env.development.local', 'supabase/.env.local', 'supabase/.temp/project-ref', 'supabase/.link.json']) {
      const file = path.join(directory, name);
      writeFileSync(file, 'synthetic override');
      assert.throws(() => validateLocalFiles(directory));
      unlinkSync(file);
    }
    assert.deepEqual(localEnvironment({ PATH: 'fixture', supabase_access_token: 'synthetic', PgPaSsWoRd: 'synthetic', database_url: 'synthetic', GIT_WORK_TREE: 'other', GIT_CONFIG_COUNT: '1', git_object_directory: 'other', GIT_NAMESPACE: 'other' }), { PATH: 'fixture', DO_NOT_TRACK: '1' });
    assert.deepEqual(localEnvironment({ DeepSeek_API_KEY: 'ambient', ANTHROPIC_API_KEY: 'ambient',
      NESTSCOUT_LOCAL_DEEPSEEK_API_KEY: 'ambient', Kael_Developer_Pilot: 'ambient', PERPLEXITY_API_KEY: 'ambient',
      NESTSCOUT_LOCAL_PERPLEXITY_API_KEY: 'ambient', NESTSCOUT_LOCAL_KAEL_WEB_SEARCH: 'ambient',
      KAEL_WEB_SEARCH: 'ambient', DENO_DEPLOYMENT_ID: 'ambient' }), { DO_NOT_TRACK: '1' });
    const docker = localEnvironment({ docker_host: 'tcp://example.invalid:2376', docker_context: 'fixture' });
    assert.equal(docker.DOCKER_CONTEXT, 'fixture');
    assert.throws(() => validateDockerEndpoint(docker.DOCKER_HOST));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('retain diagnostic context without connection credentials', () => {
  assert.equal(redactDiagnostic('failed postgres://fixture:dummy@127.0.0.1/db'), 'failed postgres://[REDACTED]@127.0.0.1/db');
  assert.equal(redactDiagnostic('network not found'), 'network not found');
  const secret = ['synthetic', 'private', 'value'].join('-');
  for (const value of [`https://fixture:${secret}@127.0.0.1`, `Authorization: Bearer ${secret}`, `PGPASSWORD=${secret}`, JSON.stringify({ access_token: secret, client_secret: secret }), `http://127.0.0.1/?refresh_token=${secret}`]) {
    assert.ok(!redactDiagnostic(value).includes(secret));
  }
  assert.ok(!safeDiagnostic({ message: secret, code: secret, stdout: secret, stderr: secret }).includes(secret));
  assert.match(safeDiagnostic({ code: 'ENOENT', status: 1, message: secret }), /ENOENT; exit 1/);
  assert.ok(!JSON.stringify(safeToolResult({ isError: true, content: [{ type: 'text', text: secret }], credential: secret })).includes(secret));
  const projected = safeEndpoints({ ...status.endpoints, 'private.value': secret });
  assert.equal(projected['private.value'], undefined);
  assert.deepEqual(Object.keys(safeEndpoints({ 'rest.http': { ...status.endpoints['rest.http'], password: secret } })['rest.http']), ['protocol', 'address', 'port', 'url']);
});

test('service lock retains official image digests and the configured Postgres major', () => {
  const lock = JSON.parse(readFileSync(new URL('../supabase/supabase.lock', import.meta.url)));
  assert.equal(lock.lockfileVersion, 1);
  assert.equal(lock.services.database.majorVersion, config.db.major_version);
  for (const service of Object.values(lock.services)) assert.match(service.resolved.image, /^ghcr\.io\/supabase\/cli\/[^\s]+@sha256:[a-f0-9]{64}$/);
});

test('both clients retain identical project-scoped read-only MCP and safe local bridge', () => {
  const codex = parse(readFileSync(new URL('../.codex/config.toml', import.meta.url), 'utf8'));
  const claude = JSON.parse(readFileSync(new URL('../.mcp.json', import.meta.url), 'utf8'));
  const permissions = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url), 'utf8')).permissions;
  assert.ok(permissions.ask.includes('mcp__supabase_enterprise_readonly__*'));
  for (const tool of ['query_logs', 'apply_migration', 'deploy_edge_function', 'get_publishable_keys']) {
    assert.ok(permissions.deny.includes(`mcp__supabase_enterprise_readonly__${tool}`));
  }
  const remote = codex.mcp_servers.supabase_enterprise_readonly;
  assert.equal(remote.default_tools_approval_mode, 'prompt');
  assert.equal(remote.url, claude.mcpServers.supabase_enterprise_readonly.url);
  assert.equal(claude.mcpServers.supabase_enterprise_readonly.oauth.scopes, 'database:read analytics:read');
  const url = new URL(remote.url);
  assert.equal(url.origin, 'https://mcp.supabase.com');
  assert.equal(url.searchParams.get('project_ref'), 'axpdymbusiwxfzurfclg');
  assert.equal(url.searchParams.get('read_only'), 'true');
  assert.equal(url.searchParams.has('skip_elicitations'), false);
  assert.deepEqual(url.searchParams.get('features').split(','), ['database', 'debugging', 'docs']);
  assert.deepEqual(remote.enabled_tools, localTools);
  const local = codex.mcp_servers.supabase_enterprise_local;
  assert.equal(local.command, 'node');
  assert.deepEqual(local.args, ['scripts/supabase-mcp.mjs']);
  assert.deepEqual(local.enabled_tools, localTools);
  assert.equal(local.default_tools_approval_mode, 'prompt');
  assert.deepEqual(claude.mcpServers.supabase_enterprise_local.args, local.args);
});

test('a stack that reports a transient lifecycle is re-read before verification fails', () => {
  const readings = ['starting', 'starting', 'running'];
  let reads = 0;
  let pauses = 0;
  const settled = settleRunning(() => ({ lifecycle: readings[reads++] }), 5, () => { pauses += 1; });
  assert.equal(settled.lifecycle, 'running');
  assert.equal(pauses, 2);
  reads = 0;
  const stuck = settleRunning(() => { reads += 1; return { lifecycle: 'stopped' }; }, 3, () => {});
  assert.equal(stuck.lifecycle, 'stopped');
  assert.equal(reads, 3);
  assert.throws(() => validateLocalStatus({ ...status, lifecycle: stuck.lifecycle }, status.identity.project_root, status.identity.branch_context), /Start the local stack first/);
});

test('a missing or mismatched stack identity stops reset before any destructive command, and a verified one resets after the check', async () => {
  const lockDirectory = mkdtempSync(path.join(tmpdir(), 'nestscout-reset-lock-'));
  const calls = [];
  const runtime = verify => ({
    branch: 'refs/heads/fixture',
    status: () => ({}),
    verify: () => { calls.push('verify'); return verify(); },
    cli: args => { calls.push(args.join(' ')); return ''; },
    stop: () => false,
  });
  try {
    for (const message of ['Another worktree owns this stack.', 'Another branch owns this stack.', 'Invalid stack identity.', 'Start the local stack first']) {
      calls.length = 0;
      await assert.rejects(runLocalAction('reset', runtime(() => { throw new Error(message); }), lockDirectory), new RegExp(message));
      assert.deepEqual(calls, ['verify'], `no reset command ran for: ${message}`);
    }
    calls.length = 0;
    await runLocalAction('reset', runtime(() => ({ id: 'a'.repeat(64) })), lockDirectory);
    assert.deepEqual(calls, ['verify', 'db reset --local --yes', 'verify']);
    calls.length = 0;
    let verifications = 0;
    await assert.rejects(runLocalAction('reset', runtime(() => ({ id: String(verifications++) })), lockDirectory), /Stack identity changed during operation/);
    assert.equal(calls.filter(call => call.startsWith('db reset')).length, 1);
    calls.length = 0;
    const failing = { ...runtime(() => ({ id: 'a'.repeat(64) })), cli: args => { calls.push(args.join(' ')); throw new Error('reset exited with status 1'); } };
    await assert.rejects(runLocalAction('reset', failing, lockDirectory), /reset exited with status 1/);
    assert.deepEqual(calls, ['verify', 'db reset --local --yes'], 'a failed reset is never followed by a success claim or a second verification');
    calls.length = 0;
    await runLocalAction('reset', runtime(() => ({ id: 'b'.repeat(64) })), lockDirectory);
    assert.deepEqual(calls, ['verify', 'db reset --local --yes', 'verify'], 'the lock was released by the failed reset, so a later reset can run');
  } finally {
    rmSync(lockDirectory, { recursive: true, force: true });
  }
});
