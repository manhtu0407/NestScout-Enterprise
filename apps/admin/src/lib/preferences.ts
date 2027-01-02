import { queues, type Queue } from './operator-queues.ts';

export const landingPages = ['tong-quan', 'tho', 'duyet-ho-so', 'ho-tro', 'quy-trinh', 'rut-tien', 'hoa-hong'] as const;
export const queueKeys = Object.keys(queues) as Queue[];

export type Preferences = {
  home: typeof landingPages[number];
  days: 7 | 14 | 30;
  workers: 'active' | 'revoked' | 'all';
  compact: boolean;
  pins: Queue[];
};

export const defaults: Preferences = { home: 'tong-quan', days: 30, workers: 'active', compact: false, pins: [] };

export function parsePreferences(raw: string | null): Preferences {
  if (!raw) return defaults;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return defaults;
    return {
      home: landingPages.find(page => page === value.home) ?? defaults.home,
      days: value.days === 7 || value.days === 14 ? value.days : defaults.days,
      workers: value.workers === 'all' || value.workers === 'revoked' ? value.workers : defaults.workers,
      compact: value.compact === true,
      pins: Array.isArray(value.pins) ? [...new Set<Queue>(value.pins.filter((key: unknown) => typeof key === 'string' && Object.hasOwn(queues, key)))] : [],
    };
  } catch {
    return defaults;
  }
}

export function queueRoute(hash: string) {
  return queueKeys.find(key => queues[key].path === hash);
}
