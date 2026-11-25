import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { localRuntime } from './supabase-local.mjs';
import { root } from './tool-path.mjs';
import { canary, canaryKeys, assertCanaryUrl, previewProcessEnvironment } from './canary-environment.mjs';
import { gitEnvironment } from './git-environment.mjs';

export const previews = {
  local: { port: 8085 },
  'hosted-canary': { port: 8087 },
};

export function previewPort(value, mode = 'local') {
  if (!Object.hasOwn(previews, mode)) throw new Error('Unknown Preview environment.');
  if (value === undefined) return previews[mode].port;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535) throw new Error('Preview port must be between 1024 and 65535.');
  return Number(value);
}

export function previewEnvironment(mode, source, readLocalStack = () => {
  const runtime = localRuntime();
  return { origin: runtime.verify().endpoints['rest.http'].url.replace(/\/$/, ''), key: runtime.status().env.PUBLISHABLE_KEY };
}) {
  if (!Object.hasOwn(previews, mode)) throw new Error(`Unknown preview "${mode}"; use ${Object.keys(previews).join(' or ')}.`);
  const base = { ...previewProcessEnvironment(source), BROWSER: 'none', CI: '1' };
  if (mode === 'hosted-canary') {
    const keys = canaryKeys();
    return { ...base, EXPO_PUBLIC_NESTSCOUT_TARGET: mode, EXPO_PUBLIC_SUPABASE_URL: assertCanaryUrl(canary.origin), EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: keys.publishable };
  }
  const { origin, key } = readLocalStack();
  if (!key?.startsWith('sb_publishable_')) throw new Error('The local publishable key is unavailable; run npm run db:start first.');
  return { ...base, EXPO_PUBLIC_NESTSCOUT_TARGET: 'local', EXPO_PUBLIC_SUPABASE_URL: origin, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'local';
  if (process.argv.length > 4) throw new Error('Use preview-web.mjs local|hosted-canary [port].');
  const port = previewPort(process.argv[3], mode);
  const env = previewEnvironment(mode, process.env);
  const git = args => execFileSync('git', args, { cwd: root, env: gitEnvironment(), encoding: 'utf8' }).trim();
  const [commit, tree] = git(['rev-parse', 'HEAD', 'HEAD^{tree}']).split(/\r?\n/u);
  if (![commit, tree].every(value => /^[a-f0-9]{40}$/u.test(value))) throw new Error('Preview candidate identity unavailable.');
  env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_SHA = commit;
  env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_TREE = tree;
  env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_DIRTY = git(['status', '--porcelain']) ? '1' : '0';
  if (mode === 'hosted-canary') {
    const health = await fetch(assertCanaryUrl(canary.origin + '/auth/v1/health', '/auth/v1/health'), {
      redirect: 'error', signal: AbortSignal.timeout(15000), headers: { apikey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
    });
    if (!health.ok) throw new Error('Canary Auth readiness failed.');
  }
  const child = spawn('npm', ['run', 'start', '--workspace', 'apps/mobile', '--', '--web', '--localhost', '--clear', '--port', String(port)], {
    cwd: root, env, stdio: 'inherit', shell: true,
  });
  child.on('exit', code => process.exit(code ?? 1));
}
