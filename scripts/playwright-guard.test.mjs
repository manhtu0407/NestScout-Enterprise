import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, realpathSync, lstatSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { canary } from './canary-environment.mjs';
import { allowedBrowserOrigins, assertAppUrl, assertServedBackend, browserLaunchArgs, canarySecrets, guardContext, isAllowedRequest, playwrightEnvironment, sessionName, verifyPreviewBackend } from './playwright-guard.mjs';
import { assertNoGlobalOverride, parseInteraction, runInteraction } from './playwright-session.mjs';
import { assertProductionRejected, awaitPreviewReady, driveApplication, observeOwnedSession, openAccountSection, productionProbe, redact, runCanarySmoke, runProductVerification, settleTerms } from './playwright-canary-smoke.mjs';
import { createChunkedStorage } from '../apps/mobile/src/lib/chunked-storage.ts';
import { root } from './tool-path.mjs';

const production = 'https://axpdymbusiwxfzurfclg.supabase.co';
const port = 8095;
const prelude = values => `process.env=Object.defineProperties(process.env, {${Object.entries(values).map(([key, value]) => `${JSON.stringify(key)}: { enumerable: true, value: ${JSON.stringify(value)} }`).join(',')}});`;
const canaryValues = { EXPO_PUBLIC_NESTSCOUT_TARGET: 'hosted-canary', EXPO_PUBLIC_SUPABASE_URL: canary.origin, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture' };

const named = args => args[0].slice('-s='.length);
const confirmed = (args, state = 'closed') => ({ status: 0, stdout: state === 'closed' ? `Browser '${named(args)}' closed\n\n` : `Browser '${named(args)}' is not open.\n`, stderr: '' });
const succeeded = args => (args[1] === 'close' ? confirmed(args) : { status: 0, stdout: '', stderr: '' });
const failed = { status: 1, stdout: '### Error\n', stderr: 'boom' };
const interrupted = { status: null, signal: 'SIGTERM', stdout: '', stderr: '' };

function scripted(directory, outcomes = {}) {
  const calls = [];
  const sessions = path.join(directory, 'sessions');
  const run = args => {
    calls.push(`${named(args)} ${args[1]}`);
    const next = outcomes[args[1]]?.shift();
    if (!next) return succeeded(args);
    return typeof next === 'function' ? next(args) : next;
  };
  return { calls, sessions, options: { run, directory: sessions, home: directory, verify: async () => {}, secrets: () => ({ NS_EMAIL: 'fixture@example.invalid', NS_PASSWORD: 'fixture-secret' }) } };
}

function temporary(run) {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-playwright-'));
  return Promise.resolve(run(directory)).finally(() => {
    assert.equal(path.dirname(realpathSync(directory)), realpathSync(tmpdir()));
    assert.ok(!lstatSync(directory).isSymbolicLink());
    rmSync(directory, { recursive: true });
  });
}

test('browser targets accept only the owned development Preview and reject Production and port 8085', () => {
  assert.equal(assertAppUrl(`http://localhost:${port}/phone?role=client`, port), `http://localhost:${port}/phone?role=client`);
  for (const url of [`http://localhost:8085/`, `http://127.0.0.1:${port}/`, `http://localhost:${port + 1}/`, production, `${canary.origin}/`,
    `http://user:pass@localhost:${port}/`, `http://localhost.example.com:${port}/`, '/relative', 'file:///etc/passwd', 'javascript:alert(1)']) {
    assert.throws(() => assertAppUrl(url, port), url);
  }
  assert.throws(() => assertAppUrl('http://localhost:8085/', 8085), /reserved/);
  assert.throws(() => allowedBrowserOrigins(8085), /reserved/);
});

test('network allowlist covers HTTP and WebSocket and the resolver rule names only the Preview port and Canary', () => {
  const origins = allowedBrowserOrigins(port);
  for (const url of [`http://localhost:${port}/x`, `ws://localhost:${port}/hot`, `${canary.origin}/auth/v1/token`, `wss://${new URL(canary.origin).hostname}/realtime/v1`, 'data:text/plain,x', 'blob:http://localhost/1']) {
    assert.equal(isAllowedRequest(url, origins), true, url);
  }
  for (const url of [`${production}/rest/v1/`, production.replace('https', 'wss'), 'https://example.com/', `http://localhost:8085/`, `${canary.origin}.example.com/`, 'not a url', 'file:///x']) {
    assert.equal(isAllowedRequest(url, origins), false, url);
  }
  const [rules, proxy, ...platformArgs] = browserLaunchArgs(port);
  assert.equal(rules, `--host-resolver-rules=MAP localhost:${port} localhost:${port}, MAP * ~NOTFOUND, EXCLUDE ${new URL(canary.origin).hostname}`);
  assert.equal(proxy, '--no-proxy-server');
  assert.deepEqual(platformArgs, process.platform === 'win32' ? ['--disable-gpu'] : []);
  for (const reserved of [8085, 0, 65536, undefined, '8095']) assert.throws(() => browserLaunchArgs(reserved), /8085/, String(reserved));
});

test('guarded contexts abort and record non-allowlisted HTTP and WebSocket traffic', async () => {
  const handlers = {};
  const log = [];
  await guardContext({ on: (event, handler) => { handlers[event] = handler; }, route: async (pattern, handler) => { handlers.http = handler; }, routeWebSocket: async (pattern, handler) => { handlers.socket = handler; } }, allowedBrowserOrigins(port), (url, allowed) => log.push(allowed));
  const calls = [];
  const route = url => ({ request: () => ({ url: () => url }), continue: () => calls.push('continue'), abort: reason => calls.push(reason) });
  const socket = url => ({ url: () => url, connectToServer: () => calls.push('connect'), close: () => calls.push('close') });
  handlers.http(route(`${canary.origin}/auth/v1/health`));
  handlers.http(route(`${production}/auth/v1/health`));
  handlers.socket(socket(`ws://localhost:${port}/hot`));
  handlers.socket(socket(production.replace('https', 'wss')));
  assert.deepEqual(calls, ['continue', 'blockedbyclient', 'connect', 'close']);
  assert.deepEqual(log, [true, false, true, false]);
  const observed = (url, hop) => handlers.request({ url: () => url, redirectedFrom: () => (hop ? {} : null) });
  observed(`${production}/auth/v1/health`, false);
  observed(`${canary.origin}/auth/v1/health`, true);
  observed(`http://localhost:${port + 1}/hop`, true);
  assert.deepEqual(log, [true, false, true, false, false], 'Only a redirect hop outside the allowlist is recorded from request events.');
});

test('served backend identity fails closed on missing, mismatched, duplicated and Production values', async () => {
  assert.deepEqual(assertServedBackend(`var a;\n${prelude(canaryValues)}\n`), { target: 'hosted-canary', supabaseUrl: canary.origin });
  for (const values of [
    {}, { ...canaryValues, EXPO_PUBLIC_SUPABASE_URL: production }, { ...canaryValues, EXPO_PUBLIC_NESTSCOUT_TARGET: 'kael-hosted-preview' },
    { EXPO_PUBLIC_SUPABASE_URL: canary.origin }, { ...canaryValues, EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL: production },
  ]) assert.throws(() => assertServedBackend(prelude(values)), /Canary destination|Production|twice/);
  assert.throws(() => assertServedBackend(prelude(canaryValues) + prelude(canaryValues)), /twice/);
  const pages = { [`http://localhost:${port}/`]: '<html><script src="/entry.bundle?platform=web&amp;dev=true" defer></script></html>' };
  const request = async url => ({ ok: true, status: 200, text: async () => pages[url] ?? prelude(canaryValues) });
  assert.equal((await verifyPreviewBackend(port, request)).supabaseUrl, canary.origin);
  await assert.rejects(verifyPreviewBackend(port, async () => ({ ok: true, status: 200, text: async () => '<html></html>' })), /unverified/);
  await assert.rejects(verifyPreviewBackend(port, async url => ({ ok: true, status: 200, text: async () => url.endsWith('/') ? '<script src="https://example.com/entry.bundle"></script>' : prelude(canaryValues) })), /unverified/);
  await assert.rejects(verifyPreviewBackend(port, async () => ({ ok: false, status: 502, text: async () => '' })), /502/);
  await assert.rejects(verifyPreviewBackend(8085, request), /reserved/);
});

test('session names isolate agent, task and role and reject injection', () => {
  assert.equal(sessionName('claude', 'canary-smoke', 'customer'), 'ns-claude-canary-smoke-customer');
  assert.notEqual(sessionName('codex', 'canary-smoke', 'customer'), sessionName('claude', 'canary-smoke', 'customer'));
  for (const args of [['gpt', 'task', 'guest'], ['claude', 'Task', 'guest'], ['claude', '../x', 'guest'], ['claude', 'task', 'admin'], ['claude', 'x'.repeat(25), 'guest'], ['claude', undefined, 'guest']]) {
    assert.throws(() => sessionName(...args));
  }
});

test('interaction commands are deny-by-default and reject browser attach, storage, script and config escapes', () => {
  assert.equal(parseInteraction(['claude', 'demo', 'guest', 'mousewheel', '0', '-300']).positional.length, 2);
  assert.deepEqual(parseInteraction(['codex', 'finance', 'customer', 'mousemove', '100', '200']).positional, ['100', '200']);
  assert.equal(parseInteraction(['codex', 'finance', 'customer', 'mousedown']).positional.length, 0);
  assert.equal(parseInteraction(['codex', 'finance', 'customer', 'mouseup']).positional.length, 0);
  assert.throws(() => parseInteraction(['codex', 'finance', 'customer', 'mousemove', '100', 'url']), /arguments/);
  assert.throws(() => parseInteraction(['codex', 'finance', 'customer', 'mouseup', 'right']), /arguments/);
  for (const command of ['attach', 'eval', 'run-code', 'state-save', 'state-load', 'cookie-list', 'localstorage-list', 'sessionstorage-get', 'request', 'request-headers',
    'response-body', 'route', 'upload', 'drop', 'tab-new', 'install', 'install-browser', 'close-all', 'kill-all', 'delete-data', 'webmcp-call', 'tracing-start', 'pdf', 'toString']) {
    assert.throws(() => parseInteraction(['claude', 'demo', 'guest', command]), /not authorized/);
  }
  for (const args of [['open', '8095', '--persistent'], ['open', '8095', '--profile=x'], ['open', '8095', '--config=x.json'], ['open', '8095', '--browser=chrome'],
    ['open', '8095', '--extension'], ['open', '8095', '--cdp=http://localhost:9222'], ['snapshot', '--filename=x.md'], ['click', 'e1', '-s=other'],
    ['screenshot', '--filename=../escape.png'], ['screenshot', '--filename=C:/x.png'], ['fill', 'e1', 'x', '--submit', '--submit'], ['click']]) {
    assert.throws(() => parseInteraction(['claude', 'demo', 'guest', ...args]), /option|arguments/);
  }
});

test('guarded sessions force isolated Chromium, verify the backend first, keep secrets out of argv and clean up', async () => temporary(async directory => {
  const calls = [];
  const configs = [];
  const run = (args, cwd) => {
    calls.push(args);
    const config = args.find(value => value.startsWith('--config='));
    if (config) configs.push(JSON.parse(readFileSync(config.slice('--config='.length), 'utf8')));
    return succeeded(args);
  };
  const order = [];
  const sessions = path.join(directory, 'sessions');
  const options = { run, directory: sessions, home: directory, verify: async () => { order.push('verify'); }, secrets: () => ({ NS_EMAIL: 'fixture@example.invalid', NS_PASSWORD: 'fixture-secret' }) };
  const base = ['claude', 'unit', 'customer'];
  await assert.rejects(runInteraction([...base, 'snapshot'], options), /not open/);
  await assert.rejects(runInteraction([...base, 'open', '8085'], options), /reserved/);
  await assert.rejects(runInteraction([...base, 'open', String(port)], { ...options, verify: async () => { throw new Error('Canary destination mismatch.'); } }), /mismatch/);
  assert.equal(calls.length, 0);
  assert.ok(!existsSync(path.join(sessions, 'ns-claude-unit-customer')));
  await runInteraction([...base, 'open', String(port), '--run=00000000-0000-4000-8000-000000000000'], options);
  assert.deepEqual(order, ['verify']);
  const [config] = configs;
  assert.equal(config.browser.isolated, true);
  assert.equal(config.browser.launchOptions.channel, 'chrome-for-testing');
  assert.deepEqual(config.network.allowedOrigins, allowedBrowserOrigins(port));
  assert.equal(config.allowUnrestrictedFileAccess, false);
  assert.deepEqual(calls[0].slice(0, 3), ['-s=ns-claude-unit-customer', 'open', `http://localhost:${port}/`]);
  assert.ok(calls[0].includes('--browser=chromium'));
  assert.ok(!JSON.stringify(calls).includes('fixture-secret'));
  await assert.rejects(runInteraction([...base, 'open', String(port)], options), /already exists/);
  await assert.rejects(runInteraction([...base, 'goto', production], options), /Production/);
  await runInteraction([...base, 'fill', 'e5', 'NS_PASSWORD'], options);
  const output = path.join(sessions, 'ns-claude-unit-customer', 'output');
  mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, 'page.yml'), 'snapshot');
  await runInteraction([...base, 'close'], options);
  assert.ok(!existsSync(path.join(sessions, 'ns-claude-unit-customer')));
  assert.deepEqual(readdirSync(sessions), []);
}));

test('a failed open closes the session and removes its secret-bearing configuration', async () => temporary(async directory => {
  const calls = [];
  const run = args => { calls.push(args[1]); return args[1] === 'open' ? failed : succeeded(args); };
  const sessions = path.join(directory, 'sessions');
  await assert.rejects(runInteraction(['codex', 'unit', 'guest', 'open', String(port)], { run, directory: sessions, home: directory, verify: async () => {} }), /status 1/);
  assert.deepEqual(calls, ['open', 'close']);
  assert.deepEqual(readdirSync(sessions), []);
}));

test('a failed close keeps the recovery record until a retry confirms closure', async () => temporary(async directory => {
  const harness = scripted(directory, { close: [failed] });
  const folder = path.join(harness.sessions, 'ns-claude-retry-guest');
  const session = ['claude', 'retry', 'guest'];
  await runInteraction([...session, 'open', String(port)], harness.options);
  await assert.rejects(runInteraction([...session, 'close'], harness.options), /closure was not confirmed[\s\S]*close again/);
  assert.ok(existsSync(path.join(folder, 'session.json')), 'The recovery record was destroyed.');
  await assert.rejects(runInteraction([...session, 'open', String(port)], harness.options), /already exists/);
  await runInteraction([...session, 'snapshot'], harness.options);
  await runInteraction([...session, 'close'], harness.options);
  assert.ok(!existsSync(folder));
}));

test('a zero exit without this session closure confirmation keeps the session', async () => temporary(async directory => {
  const replies = { silent: '', foreign: "Browser 'ns-codex-other-guest' closed\n" };
  for (const [task, stdout] of Object.entries(replies)) {
    const harness = scripted(directory, { close: [{ status: 0, stdout, stderr: '' }] });
    await runInteraction(['claude', task, 'guest', 'open', String(port)], harness.options);
    await assert.rejects(runInteraction(['claude', task, 'guest', 'close'], harness.options), /closure was not confirmed/);
    assert.ok(existsSync(path.join(harness.sessions, `ns-claude-${task}-guest`, 'session.json')));
  }
}));

test('a failed open whose cleanup fails stays recoverable and drops the secret configuration', async () => temporary(async directory => {
  const throwing = () => { throw new Error('spawn failed'); };
  for (const [task, cleanup] of [['nonzero', failed], ['thrown', throwing]]) {
    const harness = scripted(directory, { open: [failed], close: [cleanup] });
    const folder = path.join(harness.sessions, `ns-codex-${task}-customer`);
    const session = ['codex', task, 'customer'];
    await assert.rejects(runInteraction([...session, 'open', String(port), '--run=00000000-0000-4000-8000-000000000000'], harness.options),
      error => /status 1/.test(error.message) && /closure was not confirmed/.test(error.message) && !error.message.includes('fixture-secret'));
    assert.ok(existsSync(path.join(folder, 'session.json')), 'The recovery record was destroyed.');
    assert.ok(!existsSync(path.join(folder, 'cli.config.json')), 'The secret configuration was retained.');
    await runInteraction([...session, 'close'], harness.options);
    assert.ok(!existsSync(folder));
  }
}));

test('a retirement failure after confirmed closure removes the secret config and retains recovery state', async () => temporary(async directory => {
  const harness = scripted(directory, { open: [failed] });
  const folder = path.join(harness.sessions, 'ns-codex-retirefail-customer');
  const remove = (target, options) => {
    if (target === folder) throw new Error('injected retirement failure');
    rmSync(target, options);
  };
  await assert.rejects(runInteraction(['codex', 'retirefail', 'customer', 'open', String(port), '--run=00000000-0000-4000-8000-000000000000'], { ...harness.options, remove }), /injected retirement failure/);
  assert.ok(existsSync(path.join(folder, 'session.json')));
  assert.ok(!existsSync(path.join(folder, 'cli.config.json')));
  await runInteraction(['codex', 'retirefail', 'customer', 'close'], harness.options);
}));

test('an interrupted open is not retired on a not-open reply until its browser can no longer be starting', async () => temporary(async directory => {
  const notOpen = args => confirmed(args, 'not-open');
  let clock = 1_000_000;
  const harness = scripted(directory, { open: [interrupted], close: [notOpen, notOpen, notOpen, notOpen] });
  const options = { ...harness.options, now: () => clock };
  const folder = path.join(harness.sessions, 'ns-claude-slow-guest');
  const session = ['claude', 'slow', 'guest'];
  await assert.rejects(runInteraction([...session, 'open', String(port)], options), /closure was not confirmed[\s\S]*close again/);
  for (const elapsed of [0, 59_000]) {
    clock = 1_000_000 + elapsed;
    await assert.rejects(runInteraction([...session, 'close'], options), /may still be starting[\s\S]*closure was not confirmed/, `after ${elapsed} ms`);
    assert.ok(existsSync(path.join(folder, 'session.json')), 'The recovery record was destroyed.');
  }
  clock = 1_000_000 + 61_000;
  await runInteraction([...session, 'close'], options);
  assert.ok(!existsSync(folder));
  const settled = scripted(directory, { open: [interrupted] });
  await assert.rejects(runInteraction(['claude', 'ended', 'guest', 'open', String(port)], settled.options), /did not complete/);
  assert.ok(!existsSync(path.join(settled.sessions, 'ns-claude-ended-guest')));
}));

test('a close racing an unfinished open keeps the record, and a finished open closes at once', async () => temporary(async directory => {
  const session = ['codex', 'race', 'guest'];
  let racing;
  const harness = scripted(directory, {
    open: [args => {
      racing = assert.rejects(runInteraction([...session, 'close'], harness.options), /may still be starting/);
      return succeeded(args);
    }],
    close: [args => confirmed(args, 'not-open'), args => confirmed(args, 'not-open')],
  });
  const folder = path.join(harness.sessions, 'ns-codex-race-guest');
  await runInteraction([...session, 'open', String(port)], harness.options);
  await racing;
  assert.ok(existsSync(path.join(folder, 'session.json')), 'The recovery record was destroyed during startup.');
  await runInteraction([...session, 'close'], harness.options);
  assert.ok(!existsSync(folder));
}));

test('closing or failing one session never touches another agent session', async () => temporary(async directory => {
  const harness = scripted(directory, { close: [failed] });
  const mine = ['claude', 'pair', 'guest'];
  await runInteraction([...mine, 'open', String(port)], harness.options);
  await runInteraction(['codex', 'pair', 'guest', 'open', String(port)], harness.options);
  const other = path.join(harness.sessions, 'ns-codex-pair-guest');
  const snapshot = () => readdirSync(other).sort().map(name => [name, readFileSync(path.join(other, name), 'utf8')]);
  const before = snapshot();
  await assert.rejects(runInteraction([...mine, 'close'], harness.options), /closure was not confirmed/);
  await runInteraction([...mine, 'close'], harness.options);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(harness.sessions), ['ns-codex-pair-guest']);
  assert.ok(harness.calls.filter(call => call.endsWith(' close')).every(call => call.startsWith('ns-claude-pair-guest ')));
}));

test('a personal global CLI configuration blocks guarded sessions instead of merging into them', async () => temporary(directory => {
  assert.doesNotThrow(() => assertNoGlobalOverride(directory));
  mkdirSync(path.join(directory, '.playwright'));
  writeFileSync(path.join(directory, '.playwright', 'cli.config.json'), '{"browser":{"cdpEndpoint":"http://localhost:9222"}}');
  assert.throws(() => assertNoGlobalOverride(directory), /fail closed/);
}));

test('child environment strips browser overrides, tokens and proxies', () => {
  const env = playwrightEnvironment({ PATH: 'x', PLAYWRIGHT_MCP_CDP_ENDPOINT: 'x', PLAYWRIGHT_MCP_ALLOWED_ORIGINS: '*', PWTEST_CLI_GLOBAL_CONFIG: 'x',
    PLAYWRIGHT_DOWNLOAD_HOST: 'https://example.com', NODE_OPTIONS: '--require x', HTTPS_PROXY: 'x', SUPABASE_ACCESS_TOKEN: 'x', PLAYWRIGHT_BROWSERS_PATH: '/opt/pw-browsers' });
  assert.deepEqual(env, { PATH: 'x', PLAYWRIGHT_BROWSERS_PATH: '/opt/pw-browsers' });
});

test('synthetic credentials come only from an owned, unexpired Canary run of this worktree', async () => temporary(directory => {
  const id = '11111111-1111-4111-8111-111111111111';
  const identity = { id: canary.ref, environment: 'hosted-canary', branch: 'refs/heads/fixture', endpoints: { 'rest.http': { url: canary.origin } } };
  const record = { id, root, stack: canary.ref, branch: identity.branch, origin: canary.origin, expires: new Date(Date.now() + 60000).toISOString(),
    accounts: ['customer', 'worker', 'operator'].map(role => ({ role, email: `test-${id}-${role}@example.invalid`, password: id })) };
  const write = value => writeFileSync(path.join(directory, `${id}.json`), JSON.stringify(value));
  write(record);
  assert.deepEqual(canarySecrets(id, 'customer', { directory, identity }), { NS_EMAIL: `test-${id}-customer@example.invalid`, NS_PASSWORD: id });
  assert.throws(() => canarySecrets(id, 'guest', { directory, identity }));
  assert.throws(() => canarySecrets('../x', 'customer', { directory, identity }));
  for (const change of [{ origin: production }, { branch: 'refs/heads/other' }, { expires: new Date(0).toISOString() }, { root: directory },
    { accounts: record.accounts.map(account => ({ ...account, email: 'person@example.com' })) }]) {
    write({ ...record, ...change });
    assert.throws(() => canarySecrets(id, 'customer', { directory, identity }));
  }
}));

function smokeHarness({ failAt } = {}) {
  const calls = [];
  let cleanups = 0;
  const step = name => {
    calls.push(name);
    if (name === failAt) throw new Error(`injected ${name} failure`);
  };
  return { calls, overrides: {
    portAvailable: async () => step('port'),
    accounts: async action => {
      step(action);
      if (action === 'create') return { run: 'owned-run' };
      if (action === 'cleanup') { cleanups += 1; return { alreadyAbsent: cleanups > 1 }; }
      return {};
    },
    secrets: () => ({ NS_EMAIL: 'owned@example.invalid', NS_PASSWORD: 'synthetic' }),
    preview: async () => { step('preview'); return { ready: async () => step('ready'), stop: async () => step('stop') }; },
    verify: async () => { step('verify'); return { target: 'hosted-canary' }; },
    drive: async () => { step('drive'); return { checks: ['driven'] }; },
  } };
}

test('guest smoke creates no accounts and rejects unknown modes before any side effect', async () => {
  const harness = smokeHarness();
  const report = await runCanarySmoke({ mode: 'guest', port: 8095 }, harness.overrides);
  assert.equal(report.cleanup.syntheticAccounts, 'NONE_CREATED');
  assert.deepEqual(harness.calls, ['port', 'preview', 'ready', 'verify', 'drive', 'stop']);
  const rejected = smokeHarness();
  await assert.rejects(runCanarySmoke({ mode: 'all', port: 8095 }, rejected.overrides), /smoke mode/);
  await assert.rejects(runCanarySmoke({ mode: 'guest', port: 8085 }, rejected.overrides));
  assert.deepEqual(rejected.calls, []);
});

test('authenticated smoke removes and verifies its accounts after success and after every failure', async () => {
  const success = smokeHarness();
  const report = await runCanarySmoke({ mode: 'authenticated', port: 8095 }, success.overrides);
  assert.equal(report.cleanup.syntheticAccounts, 'REMOVED_AND_VERIFIED');
  for (const failAt of ['provision', 'preview', 'ready', 'verify', 'drive']) {
    const harness = smokeHarness({ failAt });
    await assert.rejects(runCanarySmoke({ mode: 'authenticated', port: 8095 }, harness.overrides), new RegExp(`injected ${failAt} failure.*REMOVED_AND_VERIFIED`));
    assert.equal(harness.calls.filter(name => name === 'cleanup').length, 2);
    if (failAt === 'verify') assert.ok(!harness.calls.includes('drive'));
    if (['ready', 'verify', 'drive'].includes(failAt)) assert.ok(harness.calls.includes('stop'));
  }
});

test('smoke reports an unverified cleanup as failure and redacts synthetic values', async () => {
  const harness = smokeHarness();
  harness.overrides.accounts = async action => action === 'create' ? { run: 'owned-run' } : { alreadyAbsent: false };
  await assert.rejects(runCanarySmoke({ mode: 'authenticated', port: 8095 }, harness.overrides), /cleanup failed for run owned-run/);
  assert.equal(redact('fill("synthetic") for owned@example.invalid', { a: 'synthetic', b: 'owned@example.invalid' }), 'fill("<secret>") for <secret>');
});

function accountFixture({ menuOpen = true, menuPresent = true, navigates = true }) {
  const state = { menuOpen };
  const events = [];
  const actions = [];
  const page = {
    url: 'http://127.0.0.1:8095/',
    getByRole: (role, { name }) => ({
      name,
      isVisible: async () => {
        if (name === 'Đóng menu') return menuPresent && state.menuOpen;
        if (name === 'Mở menu') return menuPresent && !state.menuOpen;
        return false;
      },
      click: async () => {
        events.push(`click ${role} ${name}`);
        if (role === 'tab' && state.menuOpen) throw new Error('the tab click is intercepted by the open menu');
        if (role === 'button' && name === 'Đóng menu') state.menuOpen = false;
        if (role === 'tab' && name === 'Cá nhân' && navigates) page.url = 'http://127.0.0.1:8095/me';
      },
    }),
  };
  const expect = Object.assign(
    subject => ({
      toBeHidden: async () => {
        events.push(`hidden ${subject.name}`);
        if (await subject.isVisible()) throw new Error(`${subject.name} stayed visible`);
      },
      toHaveURL: async pattern => {
        events.push(`url ${page.url}`);
        if (!pattern.test(page.url)) throw new Error(`${page.url} does not match ${pattern}`);
      },
    }),
    {
      poll: (read, { timeout }) => ({
        toBe: async expected => {
          events.push(`poll ${timeout}`);
          if ((await read()) !== expected) throw new Error('the menu state never settled');
        },
      }),
    },
  );
  return { page, expect, events, actions, action: name => actions.push(name) };
}

test('the account step closes an open menu before opening the Cá nhân tab, and records the action only when asked', async () => {
  const open = accountFixture({ menuOpen: true });
  await openAccountSection({ page: open.page, expect: open.expect, action: open.action });
  assert.deepEqual(open.events, ['poll 90000', 'click button Đóng menu', 'hidden Đóng menu', 'click tab Cá nhân', 'url http://127.0.0.1:8095/me']);
  assert.deepEqual(open.actions, ['open-account']);
  const closed = accountFixture({ menuOpen: false });
  await openAccountSection({ page: closed.page, expect: closed.expect, action: closed.action, record: false });
  assert.deepEqual(closed.events, ['poll 90000', 'click tab Cá nhân', 'url http://127.0.0.1:8095/me']);
  assert.deepEqual(closed.actions, []);
});

test('the account step fails without recording the action when the menu never settles or the tab does not open the account', async () => {
  const absent = accountFixture({ menuPresent: false });
  await assert.rejects(openAccountSection({ page: absent.page, expect: absent.expect, action: absent.action }), /the menu state never settled/);
  assert.deepEqual(absent.actions, []);
  const stuck = accountFixture({ menuOpen: false, navigates: false });
  await assert.rejects(openAccountSection({ page: stuck.page, expect: stuck.expect, action: stuck.action }), /does not match/);
  assert.deepEqual(stuck.actions, []);
});

test('signing in agrees to unread terms once, and fails when the consent screen stays', async () => {
  const drive = async ({ status = 200, rows = [], stays = false }) => {
    const events = [];
    const page = { getByRole: (role, { name }) => ({ name, click: async () => { events.push(`${role} ${name}`); } }) };
    const expect = subject => ({ toBeHidden: async () => { if (stays) throw new Error(`${subject.name} stayed visible`); } });
    const settled = await settleTerms({ page, expect, read: Promise.resolve({ status: () => status, json: async () => rows }) });
    return { settled, events };
  };
  assert.deepEqual(await drive({}), { settled: true, events: ['checkbox Tôi đủ 18 tuổi và đồng ý với Điều khoản dịch vụ', 'button Đồng ý và tiếp tục'] });
  assert.deepEqual(await drive({ rows: [{ version: '2026-12-23-v1.2' }] }), { settled: false, events: [] });
  assert.deepEqual(await drive({ status: 404 }), { settled: false, events: [] });
  await assert.rejects(drive({ stays: true }), /Đồng ý và tiếp tục stayed visible/);
});

test('Production identity and rejection are checked without a network request', () => {
  assert.equal(productionProbe, 'https://axpdymbusiwxfzurfclg.supabase.co/auth/v1/health');
  assert.equal(isAllowedRequest(productionProbe, allowedBrowserOrigins(8095)), false);
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error('Unexpected network access'); };
  try {
    assert.doesNotThrow(() => assertProductionRejected(port));
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

async function localServer(handle) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    handle(request, response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  });
  return { port: server.address().port, requests, close };
}

test('Preview readiness accepts a direct local success and keeps waiting through startup errors', async () => {
  let attempts = 0;
  const preview = await localServer((request, response) => {
    attempts += 1;
    response.writeHead(attempts < 3 ? 503 : 200).end('ready');
  });
  try {
    await awaitPreviewReady(preview.port, { timeout: 5000, interval: 10 });
    assert.deepEqual(preview.requests, ['/', '/', '/']);
    await assert.rejects(awaitPreviewReady(preview.port, { stopped: () => true, timeout: 5000, interval: 10 }), /exited before it was ready/);
    await assert.rejects(awaitPreviewReady(8085, { timeout: 50, interval: 10 }), /reserved/);
  } finally {
    await preview.close();
  }
});

test('Preview readiness rejects every redirect without contacting its destination', async () => {
  const destination = await localServer((request, response) => response.writeHead(200).end('elsewhere'));
  try {
    for (const status of [301, 302, 303, 307, 308]) {
      const preview = await localServer((request, response) => response.writeHead(status, { location: `http://127.0.0.1:${destination.port}/captured` }).end());
      try {
        await assert.rejects(awaitPreviewReady(preview.port, { timeout: 2000, interval: 10 }), /redirect/, `status ${status}`);
        assert.equal(preview.requests.length, 1, 'A redirect must fail at once instead of being retried.');
      } finally {
        await preview.close();
      }
    }
    assert.deepEqual(destination.requests, [], 'The redirect destination was contacted.');
  } finally {
    await destination.close();
  }
});

test('Preview readiness does not accept a response that arrives after its deadline', async () => {
  let attempts = 0;
  const preview = await localServer((request, response) => {
    attempts += 1;
    const [delayMs, status] = attempts === 1 ? [600, 503] : [900, 200];
    setTimeout(() => response.writeHead(status).end('late'), delayMs);
  });
  try {
    await assert.rejects(awaitPreviewReady(preview.port, { timeout: 1200, interval: 10 }), /did not become ready in time/);
    assert.equal(attempts, 2);
  } finally {
    await preview.close();
  }
});

test('Preview readiness bounds the polling interval by its total deadline', async () => {
  const preview = await localServer((request, response) => response.writeHead(503).end('starting'));
  const started = Date.now();
  try {
    await assert.rejects(awaitPreviewReady(preview.port, { timeout: 200, interval: 1000 }), /did not become ready in time/);
    assert.ok(Date.now() - started < 800, 'Polling sleep exceeded the total deadline.');
  } finally {
    await preview.close();
  }
});

test('Preview readiness spends only the remaining deadline on polling', async () => {
  let clock = 1000;
  const waits = [];
  const request = async () => {
    clock += 75;
    return { ok: false, status: 503 };
  };
  const wait = async duration => { waits.push(duration); clock += duration; };
  await assert.rejects(awaitPreviewReady(port, { timeout: 200, interval: 1000, now: () => clock, wait, request }), /did not become ready in time/);
  assert.deepEqual(waits, [125]);
  assert.equal(clock, 1200);
});

test('a rejected readiness stops the smoke before verification or browsing and still stops the Preview', async () => {
  const events = [];
  const overrides = {
    portAvailable: async () => {},
    accounts: async action => { events.push(action); },
    preview: async () => ({ ready: async () => { throw new Error('Preview readiness received an unsafe redirect.'); }, stop: async () => { events.push('stop'); } }),
    verify: async () => { events.push('verify'); },
    drive: async () => { events.push('drive'); },
  };
  await assert.rejects(runCanarySmoke({ mode: 'guest', port }, overrides), /unsafe redirect.*STOPPED_AND_PORT_RELEASED/);
  assert.deepEqual(events, ['stop']);
});


test('product collection removes owned accounts and Preview even when evidence serialization fails', async () => temporary(async directory => {
  const calls = [];
  const identity = { head: 'a'.repeat(40), dirty: false };
  const contract = { mission_id: 'isolated-lifecycle-fixture', scenarios: [{ id: 'M08', actor: 'customer', surface: 'actual-web-preview-ui', environment: 'hosted-canary' }] };
  const options = { head: identity.head, mode: 'self', session: 'fixture', context: 'fixture', output: path.join(directory, 'output'), registry: path.join(directory, 'registry'), port: '8097' };
  const overrides = {
    load: () => ({ contract, approval: { source: 'isolated-fixture' }, contractDigest: 'f'.repeat(64) }),
    runtime: () => ({}), identity: () => identity, portAvailable: async () => {},
    preview: async () => ({ ready: async () => {}, stop: async () => { calls.push('stop'); } }),
    doctor: async () => ({}), secrets: () => ({}),
    accounts: async action => {
      calls.push(action);
      if (action === 'create') return { run: '11111111-1111-4111-8111-111111111111' };
      if (action === 'list') return { accounts: [{ role: 'customer', present: true, userId: 'owned-customer' }] };
      return { alreadyAbsent: true, accounts: [] };
    },
    drive: async () => ({ screenshots: [] }),
    write: () => { throw new Error('injected evidence write failure'); },
  };
  await assert.rejects(runProductVerification(options, overrides), /injected evidence write failure/);
  assert.deepEqual(calls, ['create', 'provision', 'list', 'cleanup', 'cleanup', 'stop']);
  calls.length = 0;
  let identityReads = 0;
  overrides.identity = () => ++identityReads === 1 ? identity : { ...identity, head: 'b'.repeat(40) };
  overrides.write = (directory, file, value) => writeFileSync(path.join(directory, file), JSON.stringify(value));
  const staleOptions = { ...options, output: path.join(directory, 'stale-output'), registry: path.join(directory, 'stale-registry') };
  const stale = await runProductVerification(staleOptions, overrides);
  assert.equal(stale.status, 'STALE');
  assert.equal(JSON.parse(readFileSync(path.join(staleOptions.output, 'manifest.json'))).identity.head, identity.head);
  assert.equal(JSON.parse(readFileSync(path.join(staleOptions.output, 'verdict.json'))).status, 'STALE');
  assert.deepEqual(calls, ['create', 'provision', 'list', 'cleanup', 'cleanup', 'stop']);
  identityReads = 0;
  calls.length = 0;
  overrides.drive = async ({ observation }) => { observation.action('open-app'); throw new Error('injected observed failure'); };
  const failingOptions = { ...options, output: path.join(directory, 'failing-output'), registry: path.join(directory, 'failing-registry') };
  const failed = await runProductVerification(failingOptions, overrides);
  assert.equal(failed.status, 'FAIL');
  assert.equal(failed.scenarios[0].status, 'FAIL');
  assert.equal(JSON.parse(readFileSync(path.join(failingOptions.output, 'M08-runner-action-trace.json'))).error, 'injected observed failure');
  assert.deepEqual(calls, ['create', 'provision', 'list', 'cleanup', 'cleanup', 'stop']);
  identityReads = 0;
  overrides.drive = async () => ({ screenshots: [] });
  const accountOperation = overrides.accounts;
  overrides.accounts = async action => {
    if (action === 'cleanup') throw new Error('injected cleanup failure');
    return accountOperation(action);
  };
  const cleanupOptions = { ...options, output: path.join(directory, 'cleanup-output'), registry: path.join(directory, 'cleanup-registry') };
  const cleanupFailed = await runProductVerification(cleanupOptions, overrides);
  assert.equal(cleanupFailed.status, 'FAIL');
  assert.equal(cleanupFailed.cleanup.syntheticAccounts, 'FAILED');
  calls.length = 0;
  identityReads = 0;
  contract.scenarios.push({ ...contract.scenarios[0], id: 'SECOND_CUSTOMER' });
  overrides.accounts = accountOperation;
  overrides.drive = async () => ({ screenshots: [] });
  const multipleOptions = { ...options, output: path.join(directory, 'multiple-output'), registry: path.join(directory, 'multiple-registry') };
  const multiple = await runProductVerification(multipleOptions, overrides);
  assert.equal(multiple.status, 'STALE');
  assert.deepEqual(calls, ['create', 'provision', 'list', 'list', 'cleanup', 'cleanup', 'stop']);
  assert.equal(JSON.parse(readFileSync(path.join(multipleOptions.output, 'manifest.json'))).cleanup.ownedRuns.length, 1);
}));

test('browser cleanup retains every close failure across scenarios and accepts all confirmed closes', async () => temporary(async directory => {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright-core');
  const launch = chromium.launch;
  async function check(failIndex) {
    let count = 0;
    let reads = 0;
    const calls = [];
    chromium.launch = async () => {
      const index = count++;
      return {
        newContext: async () => { throw new Error('controlled pre-page setup failure'); },
        close: async () => { calls.push(index); if (index === failIndex) throw new Error('controlled browser.close rejection'); },
      };
    };
    const identity = { head: 'a'.repeat(40), dirty: false };
    const contract = { schema_version: 2, mission_id: 'isolated-browser-cleanup', scenarios: ['FIRST', 'SECOND'].map(id => ({ id, actor: 'guest', surface: 'actual-web-preview-ui', environment: 'hosted-canary' })) };
    const options = { head: identity.head, mode: 'self', session: 'fixture', context: 'fixture', output: path.join(directory, `output-${failIndex}`), registry: path.join(directory, `registry-${failIndex}`), port: '8097' };
    await runProductVerification(options, {
      load: () => ({ contract, approval: { source: 'isolated controlled fixture' }, contractDigest: 'f'.repeat(64) }),
      runtime: () => ({}), identity: () => ++reads === 1 ? identity : { ...identity, head: 'b'.repeat(40) },
      portAvailable: async () => {}, preview: async () => ({ ready: async () => {}, stop: async () => {} }),
      doctor: async () => ({}), drive: driveApplication,
    });
    const cleanup = JSON.parse(readFileSync(path.join(options.output, 'manifest.json'))).cleanup;
    assert.deepEqual(calls, [0, 1]);
    assert.equal(cleanup.browser, failIndex < 0 ? 'CLOSED' : 'FAILED');
    assert.deepEqual(cleanup.browserLifecycles.map(item => item.state), [0, 1].map(index => index === failIndex ? 'FAILED' : 'CLOSED'));
  }
  try { await check(1); await check(0); await check(-1); }
  finally { chromium.launch = launch; }
}));

test('owned-session rechecks the persisted actor and live session and rejects logout, revocation and read races', async () => {
  const expected = { userId: '44444444-4444-4444-8444-444444444444', accountRun: '55555555-5555-4555-8555-555555555555', browserContext: '66666666-6666-4666-8666-666666666666', role: 'customer', port: '8097' };
  const sessionId = '77777777-7777-4777-8777-777777777777';
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = 'e30.' + Buffer.from(JSON.stringify({ sub: expected.userId, session_id: sessionId, exp })).toString('base64url') + '.controlled-test-signature';
  const user = { id: expected.userId, app_metadata: { test_role: expected.role, test_run: expected.accountRun } };
  const values = new Map();
  const storage = createChunkedStorage({ getItemAsync: async key => values.get(key) ?? null, setItemAsync: async (key, value) => { values.set(key, value); }, deleteItemAsync: async key => { values.delete(key); } });
  const key = `sb-${canary.ref}-auth-token`;
  const session = { access_token: token, expires_at: exp, user };
  let currentUser = user;
  let responseStatus = 200;
  const credentialsUsed = [];
  const queries = [];
  const page = { url: () => 'http://localhost:8097/section?id=profile', evaluate: (fn, input) => runInNewContext(`(${fn.toString()})(input)`, {
    input, window: { localStorage: { getItem: key => values.get(key) ?? null } }, AbortSignal,
    fetch: async (url, options) => {
      assert.equal(url, `${canary.origin}/auth/v1/user`);
      assert.equal(options.redirect, 'error');
      credentialsUsed.push(options.headers.Authorization);
      return { ok: responseStatus === 200, status: responseStatus, json: async () => currentUser };
    },
  }) };
  const options = { publishable: 'sb_publishable_fixture', query: async sql => { queries.push(sql); return [{ count: 1 }]; } };
  await storage.setItem(key, JSON.stringify(session));
  const first = await observeOwnedSession(page, expected, options);
  assert.equal(first.actorProof.ownedRun, expected.accountRun);
  assert.equal(first.source, 'current-browser-storage-canary-user-and-session');
  assert.match(queries[0], /auth\.sessions[\s\S]*not_after/);
  await storage.setItem(key, JSON.stringify({ ...session, access_token: token + '-refreshed' }));
  await observeOwnedSession(page, expected, options);
  assert.deepEqual(credentialsUsed, [`Bearer ${token}`, `Bearer ${token}-refreshed`]);
  await storage.removeItem(key);
  await assert.rejects(observeOwnedSession(page, expected, options), /Actual current owned actor\/session/);
  assert.equal(credentialsUsed.length, 2);
  await storage.setItem(key, JSON.stringify(session));
  await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => [{ count: 0 }] }), /Actual current owned actor\/session/);
  await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => [] }), /Actual current owned actor\/session/);
  await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => [{ count: 1 }, { count: 1 }] }), /Actual current owned actor\/session/);
  await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => '1' }), /Actual current owned actor\/session/);
  currentUser = { ...user, id: '88888888-8888-4888-8888-888888888888' };
  await assert.rejects(observeOwnedSession(page, expected, options), /Actual current owned actor\/session/);
  currentUser = { ...user, app_metadata: { ...user.app_metadata, test_role: 'worker' } };
  await assert.rejects(observeOwnedSession(page, expected, options), /Actual current owned actor\/session/);
  currentUser = user;
  responseStatus = 401;
  await assert.rejects(observeOwnedSession(page, expected, options), /Actual current owned actor\/session/);
  responseStatus = 200;
  const now = Date.now;
  try {
    await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => { Date.now = () => exp * 1000; return [{ count: 1 }]; } }), /Actual current owned actor\/session/);
  } finally { Date.now = now; }
  await assert.rejects(observeOwnedSession(page, expected, { ...options, query: async () => { await storage.removeItem(key); return [{ count: 1 }]; } }), /Actual current owned actor\/session/);
  await storage.setItem(key, JSON.stringify({ ...session, expires_at: 1 }));
  await assert.rejects(observeOwnedSession(page, expected, options), /Actual current owned actor\/session/);
  await storage.setItem(key, 'not-valid-session-' + token);
  await assert.rejects(observeOwnedSession(page, expected, options), error => !error.message.includes(token) && /Actual current owned actor\/session/.test(error.message));
});
