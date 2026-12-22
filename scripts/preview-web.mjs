import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './tool-path.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { canary, canaryKeys, assertCanaryUrl, previewProcessEnvironment, productionPublishableKey } from './canary-environment.mjs';

export function previewPort(value) {
  if (value === undefined) return 8086;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) < 8086 || Number(value) > 65535) throw new Error('Development Preview port must be between 8086 and 65535; 8085 is reserved for Production.');
  return Number(value);
}

export function previewEnvironment(mode, source, { open = false } = {}) {
  if (mode !== 'hosted-canary') throw new Error('Development Preview requires hosted-canary.');
  const keys = canaryKeys(false, source);
  return { ...previewProcessEnvironment(source), ...(open ? {} : { BROWSER: 'none', CI: '1' }), EXPO_NO_DOTENV: '1',
    EXPO_PUBLIC_NESTSCOUT_TARGET: mode, EXPO_PUBLIC_SUPABASE_URL: assertCanaryUrl(canary.origin),
    ...(source.NESTSCOUT_CANARY_KAEL_SYNC_CANDIDATE === '1' ? { EXPO_PUBLIC_KAEL_SYNC_CANDIDATE: '1' } : {}),
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: keys.publishable };
}

const adminLaunchers = new Map([
  ['admin-canary', { target: 'canary', port: 8088, key: source => canaryKeys(false, source).publishable }],
  ['admin-production', { target: 'production', port: 8084, key: productionPublishableKey }],
]);

export function adminEnvironment(mode, source) {
  const launcher = adminLaunchers.get(mode);
  if (!launcher) throw new Error('Admin dashboard requires admin-canary or admin-production.');
  return { port: launcher.port, env: { ...previewProcessEnvironment(source), NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_ADMIN_TARGET: launcher.target, NEXT_PUBLIC_ADMIN_SUPABASE_URL: hostedTargets[launcher.target].origin,
    NEXT_PUBLIC_ADMIN_SUPABASE_KEY: launcher.key(source) } };
}

export function assertPreviewPortAvailable(port) {
  previewPort(String(port));
  return assertPortFree(port);
}

function assertPortFree(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error('Preview port is unavailable; choose another port of 8086 or above.')));
    server.listen(port, '127.0.0.1', () => server.close(error => error ? reject(error) : resolve()));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const open = process.argv.includes('--open');
  const [mode = 'hosted-canary', port, ...extra] = process.argv.slice(2).filter(value => value !== '--open');
  if (extra.length) throw new Error('Use preview-web.mjs hosted-canary [port] [--open], admin-canary or admin-production.');
  if (adminLaunchers.has(mode)) await startAdmin(mode, port);
  else await startMobile(mode, previewPort(port), open);
}

async function startMobile(mode, port, open) {
  const env = previewEnvironment(mode, process.env, { open });
  env.EXPO_PUBLIC_VERIFICATION_HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', env: previewProcessEnvironment(process.env) }).trim();
  await assertPreviewPortAvailable(port);
  await assertAuthReady(assertCanaryUrl(canary.origin + '/auth/v1/health', '/auth/v1/health'), env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    'Canary Auth readiness failed; verify the project and public key.');
  run([path.join(root, 'node_modules/expo/bin/cli'), 'start', '--web', '--localhost', '--clear', '--port', String(port)], 'apps/mobile', env);
}

async function startAdmin(mode, requestedPort) {
  if (requestedPort !== undefined) throw new Error('Admin dashboard ports are fixed.');
  const { port, env } = adminEnvironment(mode, process.env);
  await assertPortFree(port).catch(() => { throw new Error(`Admin port ${port} is unavailable; stop its current owner first.`); });
  await assertAuthReady(env.NEXT_PUBLIC_ADMIN_SUPABASE_URL + '/auth/v1/health', env.NEXT_PUBLIC_ADMIN_SUPABASE_KEY,
    'Admin Auth readiness failed; verify the project and public key.');
  run([path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], 'apps/admin', env);
}

async function assertAuthReady(url, apikey, message) {
  const health = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000), headers: { apikey } });
  await health.body?.cancel();
  if (!health.ok) throw new Error(message);
}

function run(args, directory, env) {
  const child = spawn(process.execPath, args, { cwd: path.join(root, directory), env, stdio: 'inherit', windowsHide: true });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
