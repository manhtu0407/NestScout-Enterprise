import type { OnboardingLocalStore } from './onboarding-local-store';
import { guideKey, type GuideRef, type OnboardingMark, type OnboardingOutcome } from './onboarding-record';
import type { OnboardingRemote } from './onboarding-remote';

export type OnboardingDecision = Readonly<{ show: false } | { show: true; step: number }>;

export type OnboardingService = {
  evaluate(userId: string, guide: GuideRef, signal: AbortSignal): Promise<OnboardingDecision>;
  progress(userId: string, guide: GuideRef, step: number): Promise<void>;
  conclude(userId: string, guide: GuideRef, outcome: OnboardingOutcome): Promise<void>;
};

export class OnboardingPersistError extends Error {
  constructor() {
    super('Onboarding completion could not be stored.');
    this.name = 'OnboardingPersistError';
  }
}

const hidden: OnboardingDecision = { show: false };

export function createOnboardingService(local: OnboardingLocalStore, remote: OnboardingRemote, now: () => Date = () => new Date()): OnboardingService {
  const concluded = new Set<string>();
  const scopeOf = (userId: string, key: string) => `${userId}|${key}`;

  async function syncRemote(userId: string, key: string, mark: OnboardingMark): Promise<void> {
    try {
      if ((await remote.cachedMarks(userId)).guides[key] === undefined) await remote.writeMark(userId, key, mark);
    } catch {
      return;
    }
  }

  async function inheritedFromLegacy(userId: string, guide: GuideRef): Promise<boolean> {
    if (!guide.inheritsLegacy) return false;
    const legacy = await local.readLegacy(userId);
    return legacy?.state === 'done' || legacy?.state === 'existing';
  }

  return {
    async evaluate(userId, guide, signal) {
      const key = guideKey(guide);
      if (concluded.has(scopeOf(userId, key))) return hidden;
      const entry = await local.read(userId, key);
      if (entry?.state === 'done') {
        void syncRemote(userId, key, { outcome: entry.outcome, at: entry.at });
        return hidden;
      }
      if (entry?.state === 'existing') return hidden;
      if (await inheritedFromLegacy(userId, guide)) return hidden;

      const marks = await remote.freshMarks(userId);
      if (signal.aborted) return hidden;
      const mark = marks.guides[key] ?? (guide.inheritsLegacy ? marks.legacy : null);
      if (mark !== null && mark !== undefined) {
        await local.write(userId, key, { state: 'done', outcome: mark.outcome, at: mark.at }).catch(() => undefined);
        return hidden;
      }
      if (entry?.state === 'progress') return { show: true, step: entry.step };

      if (guide.skipsExisting && await remote.hasHistory(userId, guide.role, signal)) {
        await local.write(userId, key, { state: 'existing' }).catch(() => undefined);
        return hidden;
      }
      return signal.aborted || concluded.has(scopeOf(userId, key)) ? hidden : { show: true, step: 0 };
    },

    progress(userId, guide, step) {
      return local.write(userId, guideKey(guide), { state: 'progress', step });
    },

    async conclude(userId, guide, outcome) {
      const key = guideKey(guide);
      concluded.add(scopeOf(userId, key));
      const mark: OnboardingMark = { outcome, at: now().toISOString() };
      const stored = await Promise.allSettled([
        local.write(userId, key, { state: 'done', outcome: mark.outcome, at: mark.at }),
        remote.writeMark(userId, key, mark),
      ]);
      if (stored.every(result => result.status === 'rejected')) throw new OnboardingPersistError();
    },
  };
}
