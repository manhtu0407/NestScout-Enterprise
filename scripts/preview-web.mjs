import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { localRuntime } from './supabase-local.mjs';
import { root } from './tool-path.mjs';

export const previews = {
  local: { port: 8085 },
  canary: { port: 8085 },
};

export function previewEnvironment(mode, source, readLocalStack = () => {
  const runtime = localRuntime();
  return { origin: runtime.verify().endpoints['rest.http'].url.replace(/\/$/, ''), key: runtime.status().env.PUBLISHABLE_KEY };
}) {
  if (!Object.hasOwn(previews, mode)) throw new Error(`Unknown preview "${mode}"; use ${Object.keys(previews).join(' or ')}.`);
  const base = { ...source, BROWSER: 'none', CI: '1' };
  if (mode === 'canary') {
    const origin = source.EXPO_PUBLIC_SUPABASE_URL;
    const key = source.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    let parsed;
    try { parsed = new URL(origin); } catch { throw new Error('The canary Preview requires the approved hosted Supabase origin.'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash
      || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '')) throw new Error('The canary Preview requires a plain HTTPS origin and a publishable key.');
    return { ...base, EXPO_PUBLIC_NESTSCOUT_TARGET: 'kael-hosted-preview', EXPO_PUBLIC_SUPABASE_URL: parsed.origin,
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key, EXPO_PUBLIC_KAEL_VISION_CANARY: 'enabled' };
  }
  const { origin, key } = readLocalStack();
  if (!key?.startsWith('sb_publishable_')) throw new Error('The local publishable key is unavailable; run npm run db:start first.');
  return { ...base, EXPO_PUBLIC_NESTSCOUT_TARGET: 'local', EXPO_PUBLIC_SUPABASE_URL: origin, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    EXPO_PUBLIC_KAEL_VISION_CANARY: '' };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'local';
  const env = previewEnvironment(mode, process.env);
  if (mode === 'canary') {
    const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Error('Canary Preview requires a clean tracked revision.');
    env.EXPO_PUBLIC_KAEL_PREVIEW_REVISION = git(['rev-parse', '--verify', 'HEAD']);
  }
  const child = spawn('npm', ['run', 'start', '--workspace', 'apps/mobile', '--', '--web', '--localhost', '--clear', '--port', String(previews[mode].port)], {
    cwd: root, env, stdio: 'inherit', shell: true,
  });
  child.on('exit', code => process.exit(code ?? 1));
}
