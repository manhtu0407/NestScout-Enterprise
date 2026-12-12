import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from './tool-path.mjs';
import { canary, canaryAccountIdentity, previewProcessEnvironment } from './canary-environment.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { previewPort } from './preview-web.mjs';
import { validateRun } from './local-test-accounts.mjs';

export const sessionAgents = Object.freeze(['claude', 'codex']);
export const sessionRoles = Object.freeze(['guest', 'customer', 'worker', 'operator']);
export const playwrightCli = path.join(root, 'node_modules', 'playwright-core', 'cli.js');
export const browserChannel = 'chrome-for-testing';

const taskSlug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const envEntry = /"(EXPO_PUBLIC_[A-Z0-9_]+)": \{ enumerable: true, value: ("(?:[^"\\]|\\.)*") \}/g;
const entryScript = /<script[^>]*\ssrc="([^"]+)"/g;

export function playwrightEnvironment(source = process.env) {
  const browsers = source.PLAYWRIGHT_BROWSERS_PATH;
  return { ...previewProcessEnvironment(source), ...(browsers ? { PLAYWRIGHT_BROWSERS_PATH: browsers } : {}) };
}

export function sessionName(agent, task, role) {
  if (!sessionAgents.includes(agent) || !sessionRoles.includes(role) || !taskSlug.test(task ?? '') || task.length > 24) {
    throw new Error(`Session needs an agent (${sessionAgents.join('|')}), a kebab-case task of up to 24 characters and a role (${sessionRoles.join('|')}).`);
  }
  return `ns-${agent}-${task}-${role}`;
}

export function previewOrigin(port) {
  return `http://localhost:${previewPort(String(port))}`;
}

export function assertAppUrl(value, port) {
  const origin = previewOrigin(port);
  let url;
  try { url = new URL(value); } catch { throw new Error(`Browser navigation requires an absolute URL on ${origin}.`); }
  if (url.origin !== origin || url.username || url.password) throw new Error(`Browser navigation is limited to ${origin}; Production and other targets are rejected.`);
  return url.href;
}

export function allowedBrowserOrigins(port) {
  return [previewOrigin(port), canary.origin];
}

export function isAllowedRequest(value, origins) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return true;
  if (url.protocol === 'ws:') url.protocol = 'http:';
  if (url.protocol === 'wss:') url.protocol = 'https:';
  return !url.username && !url.password && origins.includes(url.origin);
}

export function browserLaunchArgs(port, hosts = [new URL(canary.origin).hostname]) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 8085) throw new Error('The resolver rule needs one loopback port other than the reserved 8085.');
  const rules = [`MAP localhost:${port} localhost:${port}`, 'MAP * ~NOTFOUND', ...hosts.map(host => `EXCLUDE ${host}`)];
  return [`--host-resolver-rules=${rules.join(', ')}`, '--no-proxy-server', ...(process.platform === 'win32' ? ['--disable-gpu'] : [])];
}

export async function guardContext(context, origins, record = () => {}) {
  context.on('request', request => {
    if (request.redirectedFrom() && !isAllowedRequest(request.url(), origins)) record(request.url(), false);
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    const allowed = isAllowedRequest(url, origins);
    record(url, allowed);
    return allowed ? route.continue() : route.abort('blockedbyclient');
  });
  await context.routeWebSocket(/.*/, socket => {
    const allowed = isAllowedRequest(socket.url(), origins);
    record(socket.url(), allowed);
    if (allowed) socket.connectToServer();
    else socket.close();
  });
}

export function sessionConfig({ port, outputDir, secrets }) {
  return {
    browser: {
      browserName: 'chromium',
      isolated: true,
      launchOptions: { channel: browserChannel, headless: true, args: browserLaunchArgs(Number(port)) },
      contextOptions: { acceptDownloads: false, serviceWorkers: 'block' },
    },
    network: { allowedOrigins: allowedBrowserOrigins(port) },
    outputDir,
    saveSession: false,
    allowUnrestrictedFileAccess: false,
    ...(secrets ? { secrets } : {}),
  };
}

export function assertServedBackend(bundle) {
  const values = new Map();
  for (const [, key, literal] of String(bundle).matchAll(envEntry)) {
    if (values.has(key)) throw new Error('Served bundle declares a public variable twice; backend identity is unverified.');
    values.set(key, JSON.parse(literal));
  }
  if (values.get('EXPO_PUBLIC_NESTSCOUT_TARGET') !== 'hosted-canary' || values.get('EXPO_PUBLIC_SUPABASE_URL') !== canary.origin) {
    throw new Error('Canary destination mismatch in the served application. Production testing is forbidden.');
  }
  if ([...values.values()].some(value => String(value).includes(hostedTargets.production.ref))) {
    throw new Error('Served application environment references Production. Production testing is forbidden.');
  }
  return { target: values.get('EXPO_PUBLIC_NESTSCOUT_TARGET'), supabaseUrl: values.get('EXPO_PUBLIC_SUPABASE_URL'), ...(values.has('EXPO_PUBLIC_VERIFICATION_HEAD') ? { revision: values.get('EXPO_PUBLIC_VERIFICATION_HEAD') } : {}) };
}

export async function verifyPreviewBackend(port, request = fetch) {
  const origin = previewOrigin(port);
  async function text(url) {
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(240000) });
    if (!response.ok) throw new Error(`Preview backend verification failed (${response.status}); is the Canary Preview running on ${origin}?`);
    return response.text();
  }
  const scripts = [...(await text(`${origin}/`)).matchAll(entryScript)].map(match => new URL(match[1].replaceAll('&amp;', '&'), `${origin}/`));
  const bundles = scripts.filter(url => url.pathname.endsWith('.bundle'));
  if (bundles.length !== 1 || bundles[0].origin !== origin) throw new Error('Preview entry bundle was not identified; backend identity is unverified.');
  return assertServedBackend(await text(bundles[0].href));
}

export function canarySecrets(runId, role, { directory = path.join(root, '.cache', 'canary-test-runs'), identity = canaryAccountIdentity() } = {}) {
  if (!uuid.test(runId ?? '') || !sessionRoles.includes(role) || role === 'guest') throw new Error('Credentials need an owned Canary run ID and a customer, worker or operator role.');
  const file = path.join(directory, `${runId}.json`);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Run record must be a regular file.');
  const account = validateRun(JSON.parse(readFileSync(file, 'utf8')), identity).accounts.find(entry => entry.role === role);
  return { NS_EMAIL: account.email, NS_PASSWORD: account.password };
}
