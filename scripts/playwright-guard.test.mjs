import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, realpathSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { canary } from './canary-environment.mjs';
import { allowedBrowserOrigins, assertAppUrl, assertServedBackend, browserLaunchArgs, canarySecrets, guardContext, isAllowedRequest, playwrightEnvironment, sessionName, verifyPreviewBackend } from './playwright-guard.mjs';
import { assertNoGlobalOverride, parseInteraction, runInteraction } from './playwright-session.mjs';
import { productionProbe, redact, runCanarySmoke } from './playwright-canary-smoke.mjs';
import { root } from './tool-path.mjs';

const production = 'https://axpdymbusiwxfzurfclg.supabase.co';
const port = 8095;
const prelude = values => `process.env=Object.defineProperties(process.env, {${Object.entries(values).map(([key, value]) => `${JSON.stringify(key)}: { enumerable: true, value: ${JSON.stringify(value)} }`).join(',')}});`;
const canaryValues = { EXPO_PUBLIC_NESTSCOUT_TARGET: 'hosted-canary', EXPO_PUBLIC_SUPABASE_URL: canary.origin, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture' };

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

test('network allowlist covers HTTP and WebSocket and the resolver rule names only localhost and Canary', () => {
  const origins = allowedBrowserOrigins(port);
  for (const url of [`http://localhost:${port}/x`, `ws://localhost:${port}/hot`, `${canary.origin}/auth/v1/token`, `wss://${new URL(canary.origin).hostname}/realtime/v1`, 'data:text/plain,x', 'blob:http://localhost/1']) {
    assert.equal(isAllowedRequest(url, origins), true, url);
  }
  for (const url of [`${production}/rest/v1/`, production.replace('https', 'wss'), 'https://example.com/', `http://localhost:8085/`, `${canary.origin}.example.com/`, 'not a url', 'file:///x']) {
    assert.equal(isAllowedRequest(url, origins), false, url);
  }
  const [rules, proxy] = browserLaunchArgs();
  assert.equal(rules, `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE ${new URL(canary.origin).hostname}`);
  assert.equal(proxy, '--no-proxy-server');
});

test('guarded contexts abort and record non-allowlisted HTTP and WebSocket traffic', async () => {
  const handlers = {};
  const log = [];
  await guardContext({ route: async (pattern, handler) => { handlers.http = handler; }, routeWebSocket: async (pattern, handler) => { handlers.socket = handler; } }, allowedBrowserOrigins(port), (url, allowed) => log.push(allowed));
  const calls = [];
  const route = url => ({ request: () => ({ url: () => url }), continue: () => calls.push('continue'), abort: reason => calls.push(reason) });
  const socket = url => ({ url: () => url, connectToServer: () => calls.push('connect'), close: () => calls.push('close') });
  handlers.http(route(`${canary.origin}/auth/v1/health`));
  handlers.http(route(`${production}/auth/v1/health`));
  handlers.socket(socket(`ws://localhost:${port}/hot`));
  handlers.socket(socket(production.replace('https', 'wss')));
  assert.deepEqual(calls, ['continue', 'blockedbyclient', 'connect', 'close']);
  assert.deepEqual(log, [true, false, true, false]);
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
    return { status: 0, stdout: '', stderr: '' };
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
  const run = args => { calls.push(args[1]); return args[1] === 'open' ? { status: 1, stdout: '', stderr: 'boom' } : { status: 0, stdout: '', stderr: '' }; };
  const sessions = path.join(directory, 'sessions');
  await assert.rejects(runInteraction(['codex', 'unit', 'guest', 'open', String(port)], { run, directory: sessions, home: directory, verify: async () => {} }), /status 1/);
  assert.deepEqual(calls, ['open', 'close']);
  assert.deepEqual(readdirSync(sessions), []);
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

test('the Production rejection probe addresses the real Production host', () => {
  assert.equal(productionProbe, 'https://axpdymbusiwxfzurfclg.supabase.co/auth/v1/health');
  assert.equal(isAllowedRequest(productionProbe, allowedBrowserOrigins(8095)), false);
});
