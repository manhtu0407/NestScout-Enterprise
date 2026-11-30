import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { root } from './tool-path.mjs';
import { canary } from './canary-environment.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { assertPreviewPortAvailable, previewPort } from './preview-web.mjs';
import { testAccounts } from './local-test-accounts.mjs';
import { allowedBrowserOrigins, assertAppUrl, browserChannel, browserLaunchArgs, canarySecrets, guardContext, isAllowedRequest, previewOrigin, verifyPreviewBackend } from './playwright-guard.mjs';

export const smokeModes = Object.freeze(['guest', 'authenticated']);
const defaultPort = 8095;
const cache = path.join(root, '.cache', 'playwright');
export const productionProbe = new URL('/auth/v1/health', hostedTargets.production.origin).href;

export function assertProductionRejected(port) {
  const production = new URL(hostedTargets.production.origin);
  if (production.protocol !== 'https:' || production.hostname !== `${hostedTargets.production.ref}.supabase.co` || production.origin === canary.origin) {
    throw new Error('Production identity is invalid; destination isolation cannot be verified.');
  }
  const rejected = [() => previewPort('8085'), () => assertAppUrl('http://localhost:8085/', port), () => assertAppUrl(productionProbe, port)];
  for (const attempt of rejected) {
    let accepted = true;
    try { attempt(); } catch { accepted = false; }
    if (accepted) throw new Error('A Production target was accepted by the browser guard.');
  }
  if (isAllowedRequest(productionProbe, allowedBrowserOrigins(port))) throw new Error('The request allowlist accepts Production.');
}

export function redact(message, secrets = {}) {
  return Object.values(secrets).reduce((text, value) => text.replaceAll(value, '<secret>'), String(message));
}

async function startPreview(port) {
  mkdirSync(cache, { recursive: true });
  const log = openSync(path.join(cache, `preview-${port}.log`), 'w');
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'preview-web.mjs'), 'hosted-canary', String(port)], {
    cwd: root, env: process.env, stdio: ['ignore', log, log], windowsHide: true, detached: process.platform !== 'win32',
  });
  closeSync(log);
  let failure;
  child.on('error', error => { failure = error; });
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  async function stop() {
    if (!exited() && child.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGTERM');
    }
    for (let attempt = 0; ; attempt += 1) {
      try { return await assertPreviewPortAvailable(port); } catch (error) {
        if (attempt === 40) throw new Error(`Preview on port ${port} did not release the port.`, { cause: error });
        await delay(500);
      }
    }
  }
  const ready = () => awaitPreviewReady(port, { stopped: () => Boolean(failure) || exited() });
  return { ready, stop };
}

export async function awaitPreviewReady(port, { stopped = () => false, timeout = 240000, interval = 1000, now = Date.now, wait = delay, request = fetch } = {}) {
  const origin = previewOrigin(port);
  const deadline = now() + timeout;
  while (now() < deadline) {
    if (stopped()) throw new Error(`Canary Preview exited before it was ready; see .cache/playwright/preview-${port}.log.`);
    const response = await request(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, deadline - now())) }).catch(error => ({ ok: false, error }));
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) throw new Error(`Preview readiness on ${origin} received an unsafe redirect (${response.status}); another process may own the port.`);
    if (now() >= deadline) break;
    if (response.ok) return;
    await wait(Math.min(interval, Math.max(0, deadline - now())));
  }
  throw new Error('Canary Preview did not become ready in time.');
}

export async function driveApplication({ mode, port, credentials }) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright-core');
  const { expect: baseExpect } = require('@playwright/test');
  const expect = baseExpect.configure({ timeout: 90000 });
  const evidence = path.join(cache, 'evidence', `canary-smoke-${mode}`);
  mkdirSync(evidence, { recursive: true });
  const requests = [];
  const screenshots = [];
  const checks = [];
  const origin = previewOrigin(port);
  const browser = await chromium.launch({ channel: browserChannel, headless: true, args: browserLaunchArgs(Number(port)) });
  let page;
  async function capture(name) {
    const file = path.join(evidence, `${name}.png`);
    await page.screenshot({ path: file });
    screenshots.push(path.relative(root, file).split(path.sep).join('/'));
  }
  const press = name => page.getByRole('button', { name, exact: true }).click();
  async function openAccountSection() {
    await press('Mở menu');
    await press('Hỗ trợ');
    await press('Tài khoản và đăng nhập');
    await expect(page).toHaveURL(/\/section\?id=profile$/);
  }
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    await guardContext(context, allowedBrowserOrigins(port), (url, allowed) => requests.push({ url, allowed }));
    page = await context.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(`${origin}/`, { timeout: 240000 });
    await expect(page.getByRole('textbox', { name: 'Nhắn Kael' })).toBeVisible({ timeout: 240000 });
    checks.push('application-loaded');
    await capture('guest-entry');
    await openAccountSection();
    await expect(page.getByText('Bạn đang dùng với tư cách khách')).toBeVisible();
    await press('Đăng nhập với vai trò Khách hàng');
    await expect(page).toHaveURL(/\/phone\?role=client$/);
    await press('Tạo tài khoản bằng Email');
    await expect(page).toHaveURL(/\/email\?role=client$/);
    await press('Đã có tài khoản? Đăng nhập');
    await expect(page.getByRole('heading', { name: 'Đăng nhập bằng Email' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeDisabled();
    checks.push('guest-navigation-to-email-sign-in');
    await capture('email-sign-in');
    const blockedProbe = `http://127.0.0.1:${port}/__nestscout_blocked_probe__`;
    const probe = await page.evaluate(url => fetch(url).then(() => 'reached', () => 'blocked'), blockedProbe);
    if (probe !== 'blocked' || !requests.some(entry => entry.url === blockedProbe && !entry.allowed)) {
      throw new Error('The in-page unauthorized loopback request was not blocked by the guard.');
    }
    checks.push('in-page-unauthorized-loopback-request-blocked');
    if (mode === 'authenticated') {
      await page.getByRole('textbox', { name: 'Email' }).fill(credentials.NS_EMAIL);
      await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(credentials.NS_PASSWORD);
      const token = page.waitForResponse(response => response.url() === `${canary.origin}/auth/v1/token?grant_type=password` && response.request().method() === 'POST');
      await press('Đăng nhập');
      const status = (await token).status();
      if (status !== 200) throw new Error(`Canary sign-in returned ${status}.`);
      checks.push('synthetic-sign-in-against-canary');
      await expect(page.getByRole('textbox', { name: 'Nhắn Kael' })).toBeVisible();
      await openAccountSection();
      await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible();
      checks.push('signed-in-account-navigation');
      await capture('signed-in-account');
    }
    const unexpected = requests.filter(entry => !entry.allowed && entry.url !== blockedProbe);
    if (unexpected.length) throw new Error(`Application requested unapproved origins: ${[...new Set(unexpected.map(entry => new URL(entry.url).origin))].join(', ')}.`);
    const origins = {};
    for (const entry of requests.filter(item => item.allowed)) {
      const key = new URL(entry.url).origin;
      origins[key] = (origins[key] ?? 0) + 1;
    }
    checks.push('application-traffic-limited-to-preview-and-canary');
    return { browser: browser.version(), checks, screenshots, allowedRequestOrigins: origins, blockedProbes: 1 };
  } catch (error) {
    if (page) await capture('failure').catch(captureError => console.error(`Failure screenshot unavailable: ${redact(captureError.message, credentials)}`));
    throw new Error(`${redact(error.message, credentials)} (completed checks: ${checks.join(', ') || 'none'})`);
  } finally {
    await browser.close();
  }
}

const dependencies = {
  portAvailable: assertPreviewPortAvailable,
  accounts: (action, id) => testAccounts(action, id, 'hosted-canary'),
  secrets: runId => canarySecrets(runId, 'customer'),
  preview: startPreview,
  verify: verifyPreviewBackend,
  drive: driveApplication,
};

export async function runCanarySmoke({ mode, port }, overrides = {}) {
  const { portAvailable, accounts, secrets, preview, verify, drive } = { ...dependencies, ...overrides };
  if (!smokeModes.includes(mode)) throw new Error(`Choose a smoke mode: ${smokeModes.join(' or ')}.`);
  assertProductionRejected(port);
  await portAvailable(port);
  const cleanup = {};
  const failures = [];
  let run;
  let server;
  let report;
  try {
    if (mode === 'authenticated') {
      run = (await accounts('create')).run;
      await accounts('provision', run);
    }
    server = await preview(port);
    await server.ready();
    const backend = await verify(port);
    const result = await drive({ mode, port, credentials: run ? secrets(run) : undefined });
    report = { mode, port, backend, ...result, checks: ['production-targets-rejected', 'served-backend-is-canary', ...result.checks] };
  } catch (error) {
    failures.push(error);
  }
  if (run) {
    try {
      await accounts('cleanup', run);
      const verification = await accounts('cleanup', run);
      if (!verification.alreadyAbsent) throw new Error('Cleanup verification did not confirm absence.');
      cleanup.syntheticAccounts = 'REMOVED_AND_VERIFIED';
    } catch (error) {
      failures.push(new Error(`Synthetic account cleanup failed for run ${run}; run test:accounts:canary cleanup ${run}. ${error.message}`));
    }
  } else {
    cleanup.syntheticAccounts = 'NONE_CREATED';
  }
  if (server) {
    try {
      await server.stop();
      cleanup.preview = 'STOPPED_AND_PORT_RELEASED';
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new Error(`${failures.map(error => error.message).join(' | ')} Cleanup: ${JSON.stringify(cleanup)}`);
  return { status: 'PASS', ...report, cleanup,
    limitations: mode === 'guest' ? 'Authentication and synthetic account lifecycle NOT RUN. Not native or founder acceptance.' : 'Web Preview only. Not native or founder acceptance.' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, value, ...rest] = process.argv.slice(2);
  try {
    if (rest.length) throw new Error('Use playwright-canary-smoke.mjs guest|authenticated [port].');
    const port = value === undefined ? defaultPort : previewPort(value);
    console.log(JSON.stringify(await runCanarySmoke({ mode, port }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', reason: error.message }));
    process.exitCode = 1;
  }
}
