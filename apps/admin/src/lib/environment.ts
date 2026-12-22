import { hostedTargets } from '../../../mobile/src/lib/environment-targets.ts';

export function resolveEnvironment(mode?: string, url?: string, key?: string) {
  if (!url || !key) return null;

  try {
    const endpoint = new URL(url);
    if (endpoint.origin !== url) return null;
    const publishable = /^sb_publishable_[A-Za-z0-9_-]+$/u.test(key);
    if (mode === 'canary' || mode === 'production') {
      return endpoint.origin === hostedTargets[mode].origin && publishable ? { url, key } : null;
    }

    if (mode !== 'local' || endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || !endpoint.port) {
      return null;
    }

    if (publishable) return { url, key };
    const parts = key.split('.');
    if (parts.length !== 3) return null;
    const claims: unknown = JSON.parse(atob(parts[1]!.replaceAll('-', '+').replaceAll('_', '/')));
    if (typeof claims === 'object' && claims !== null && 'role' in claims && claims.role === 'anon') {
      return { url, key };
    }
  } catch {
    return null;
  }

  return null;
}

export function environmentLabel(mode?: string) {
  if (mode === 'canary') return 'Canary · Thử nghiệm';
  if (mode === 'production') return 'App thật · Dữ liệu thật';
  return mode === 'local' ? 'Local · Thử nghiệm' : null;
}
