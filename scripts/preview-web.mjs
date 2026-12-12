import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './tool-path.mjs';
import { canary, canaryKeys, assertCanaryUrl, previewProcessEnvironment } from './canary-environment.mjs';

export function previewPort(value) {
  if (value === undefined) return 8086;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) < 8086 || Number(value) > 65535) throw new Error('Development Preview port must be between 8086 and 65535; 8085 is reserved for Production.');
  return Number(value);
}

export function previewEnvironment(mode, source) {
  if (mode !== 'hosted-canary') throw new Error('Development Preview requires hosted-canary.');
  const keys = canaryKeys(false, source);
  return { ...previewProcessEnvironment(source), BROWSER: 'none', CI: '1', EXPO_NO_DOTENV: '1',
    EXPO_PUBLIC_NESTSCOUT_TARGET: mode, EXPO_PUBLIC_SUPABASE_URL: assertCanaryUrl(canary.origin),
    ...(source.NESTSCOUT_CANARY_KAEL_SYNC_CANDIDATE === '1' ? { EXPO_PUBLIC_KAEL_SYNC_CANDIDATE: '1' } : {}),
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: keys.publishable };
}

export function assertPreviewPortAvailable(port) {
  previewPort(String(port));
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error('Preview port is unavailable; choose another port of 8086 or above.')));
    server.listen(port, '127.0.0.1', () => server.close(error => error ? reject(error) : resolve()));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length > 4) throw new Error('Use preview-web.mjs hosted-canary [port].');
  const port = previewPort(process.argv[3]);
  const env = previewEnvironment(process.argv[2] ?? 'hosted-canary', process.env);
  env.EXPO_PUBLIC_VERIFICATION_HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', env: previewProcessEnvironment(process.env) }).trim();
  await assertPreviewPortAvailable(port);
  const health = await fetch(assertCanaryUrl(canary.origin + '/auth/v1/health', '/auth/v1/health'), {
    redirect: 'error', signal: AbortSignal.timeout(15000), headers: { apikey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
  });
  await health.body?.cancel();
  if (!health.ok) throw new Error('Canary Auth readiness failed; verify the project and public key.');
  const child = spawn(process.execPath, [path.join(root, 'node_modules/expo/bin/cli'), 'start', '--web', '--localhost', '--clear', '--port', String(port)], {
    cwd: path.join(root, 'apps/mobile'), env, stdio: 'inherit', windowsHide: true,
  });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
