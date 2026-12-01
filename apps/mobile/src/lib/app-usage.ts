import { deviceStorage } from '@/lib/device-storage';

import type { AsyncStringStorage } from './chunked-storage';

export const appUsageKey = 'nestscout.app-usage';
export const usageBeatMs = 30_000;

function storedFor(raw: string | null, userId: string): number {
  try {
    const value = JSON.parse(raw ?? 'null') as { userId?: unknown; ms?: unknown } | null;
    return value?.userId === userId && typeof value.ms === 'number' && Number.isFinite(value.ms) && value.ms > 0 ? value.ms : 0;
  } catch {
    return 0;
  }
}

export function createAppUsageClock(storage: AsyncStringStorage, now: () => number = Date.now) {
  let owner: string | null = null;
  let generation = 0;
  let counted = 0;
  let restored = false;
  let foreground = false;
  let mark: number | null = null;

  const pending = () => (mark === null ? 0 : Math.min(Math.max(now() - mark, 0), usageBeatMs * 2));
  const restart = () => { mark = owner !== null && foreground ? now() : null; };
  const collect = () => { counted += pending(); restart(); };
  const save = () => {
    if (owner !== null && restored) void storage.setItem(appUsageKey, JSON.stringify({ userId: owner, ms: counted })).catch(() => undefined);
  };
  const restore = (userId: string, request: number, raw: string | null) => {
    if (request !== generation) return;
    counted += storedFor(raw, userId);
    restored = true;
    save();
  };

  return {
    setForeground(active: boolean) {
      collect();
      foreground = active;
      restart();
      if (!active) save();
    },
    setUser(userId: string | null) {
      if (userId !== null && userId === owner) return;
      const request = ++generation;
      owner = userId;
      counted = 0;
      restored = false;
      restart();
      if (userId === null) {
        void storage.removeItem(appUsageKey).catch(() => undefined);
        return;
      }
      void storage.getItem(appUsageKey).then(raw => restore(userId, request, raw), () => restore(userId, request, null));
    },
    beat() {
      collect();
      save();
    },
    read(): number | null {
      return owner === null ? null : counted + pending();
    },
  };
}

export type AppUsageClock = ReturnType<typeof createAppUsageClock>;

export const appUsageClock = createAppUsageClock(deviceStorage);
