import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './tool-path.mjs';
import { browserChannel, browserLaunchArgs, guardContext, playwrightCli, playwrightEnvironment } from './playwright-guard.mjs';

const require = createRequire(import.meta.url);
const evidence = path.join(root, '.cache', 'playwright', 'evidence', 'smoke');

function installedVersion(name) {
  const file = path.join(root, 'node_modules', ...name.split('/'), 'package.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : null;
}

export async function playwrightVersions() {
  const { chromium } = require('playwright-core');
  const browsers = JSON.parse(readFileSync(path.join(root, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8')).browsers;
  const bundled = browsers.find(browser => browser.name === 'chromium');
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  return {
    pinned: manifest.devDependencies['@playwright/test'],
    playwrightTest: installedVersion('@playwright/test'),
    playwright: installedVersion('playwright'),
    playwrightCore: installedVersion('playwright-core'),
    chromium: { revision: bundled.revision, browserVersion: bundled.browserVersion, installed: existsSync(chromium.executablePath()) },
  };
}

function listen(handler) {
  const server = createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const fixturePage = '<!doctype html><title>NestScout browser smoke</title><h1>Browser smoke</h1><button type="button" onclick="document.querySelector(\'output\').textContent = \'clicked\'">Run check</button><output></output>';

export async function offlineSmoke() {
  const { chromium } = require('playwright-core');
  const { expect } = require('@playwright/test');
  const outsideRequests = [];
  const outside = await listen((request, response) => {
    outsideRequests.push(request.url);
    response.writeHead(200, { 'access-control-allow-origin': '*' }).end('outside');
  });
  const outsideOrigin = `http://localhost:${outside.address().port}`;
  const release = listener => {
    listener.closeAllConnections();
    return new Promise(resolve => listener.close(resolve));
  };
  const server = await listen((request, response) => {
    if (request.url.startsWith('/redirect-outside')) {
      response.writeHead(302, { location: `${outsideOrigin}/captured${request.url.slice('/redirect-outside'.length)}`, 'access-control-allow-origin': '*' }).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
    response.end(fixturePage);
  }).catch(async error => {
    await release(outside);
    throw error;
  });
  const { port } = server.address();
  const allowed = `http://localhost:${port}`;
  const unresolved = `http://blocked.localhost:${port}/`;
  const reach = (page, url) => page.evaluate(target => fetch(target).then(() => 'reached', () => 'blocked'), url);
  const checks = [];
  let browser;
  try {
    browser = await chromium.launch({ channel: browserChannel, headless: true, args: ['--no-proxy-server'] });
    const control = await browser.newContext({ serviceWorkers: 'block' });
    const controlPage = await control.newPage();
    await controlPage.goto(`${allowed}/`);
    if (await reach(controlPage, unresolved) !== 'reached') throw new Error('Positive control failed: the fixture host is unreachable without the resolver rule.');
    checks.push('positive-control-reachable-without-rules');
    await browser.close();

    browser = await chromium.launch({ channel: browserChannel, headless: true, args: browserLaunchArgs(port, []) });
    const unguarded = await browser.newContext({ serviceWorkers: 'block' });
    const resolverPage = await unguarded.newPage();
    await resolverPage.goto(`${allowed}/`);
    if (await reach(resolverPage, unresolved) !== 'blocked') throw new Error('Resolver rule did not block a non-allowlisted host.');
    checks.push('resolver-rule-blocks-non-allowlisted-host');

    const context = await browser.newContext({ serviceWorkers: 'block' });
    const requests = [];
    await guardContext(context, [allowed], (url, ok) => requests.push({ url, ok }));
    const page = await context.newPage();
    await page.goto(`${allowed}/`);
    await expect(page.getByRole('heading', { name: 'Browser smoke' })).toBeVisible();
    await page.getByRole('button', { name: 'Run check' }).click();
    await expect(page.locator('output')).toHaveText('clicked');
    checks.push('page-load-click-assertion');
    if (await reach(page, `http://127.0.0.1:${port}/`) !== 'blocked' || !requests.some(entry => !entry.ok)) throw new Error('Route guard did not block a non-allowlisted origin.');
    checks.push('route-guard-blocks-non-allowlisted-origin');
    await reach(page, `${allowed}/redirect-outside?via=fetch`);
    const redirected = await context.newPage();
    await redirected.goto(`${allowed}/redirect-outside?via=navigation`).catch(error => {
      if (!/net::ERR_/.test(error.message)) throw error;
    });
    await redirected.close();
    if (outsideRequests.length) throw new Error(`A redirect reached a non-allowlisted loopback port ${outsideRequests.length} time(s).`);
    for (const via of ['fetch', 'navigation']) {
      if (!requests.some(entry => !entry.ok && entry.url === `${outsideOrigin}/captured?via=${via}`)) throw new Error(`The redirected ${via} request was not recorded as blocked.`);
    }
    checks.push('redirect-hops-never-reach-another-loopback-port');
    mkdirSync(evidence, { recursive: true });
    const screenshot = path.join(evidence, 'offline-smoke.png');
    await page.screenshot({ path: screenshot });
    checks.push('screenshot');
    const version = browser.version();
    await browser.close();
    browser = undefined;
    return { status: 'PASS', browser: version, checks, screenshot: path.relative(root, screenshot).split(path.sep).join('/'),
      limitations: 'Synthetic loopback fixture only. No NestScout application, Canary, authentication or native device coverage.' };
  } finally {
    await browser?.close();
    for (const listener of [server, outside]) await release(listener);
  }
}

export function installBrowser(run = spawnSync) {
  const result = run(process.execPath, [playwrightCli, 'install', 'chromium'], { cwd: root, env: playwrightEnvironment(), stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Chromium installation failed with status ${result.status}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (rest.length || !['version', 'install', 'smoke'].includes(command)) throw new Error('Use playwright-tool.mjs version|install|smoke.');
    if (command === 'install') installBrowser();
    else console.log(JSON.stringify(command === 'version' ? await playwrightVersions() : await offlineSmoke(), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', reason: error.message }));
    process.exitCode = 1;
  }
}
