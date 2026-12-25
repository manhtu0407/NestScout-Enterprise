import type { OnboardingLocalStore } from './onboarding-local-store';
import { baselineKey, guideKey, type GuideRef, type OnboardingMark, type OnboardingMarks, type OnboardingOutcome, type OnboardingRole } from './onboarding-record';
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

type RoleStatus = 'new' | 'existing' | 'unknown';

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

  async function settle(userId: string, role: OnboardingRole, status: 'new' | 'existing'): Promise<void> {
    const key = baselineKey(role);
    const at = now().toISOString();
    await local.write(userId, key, status === 'new' ? { state: 'done', outcome: 'completed', at } : { state: 'existing' }).catch(() => undefined);
    await remote.writeMark(userId, key, { outcome: status === 'new' ? 'completed' : 'skipped', at }).catch(() => undefined);
  }

  async function roleStatus(userId: string, role: OnboardingRole, marks: OnboardingMarks, signal: AbortSignal): Promise<RoleStatus> {
    const key = baselineKey(role);
    const entry = await local.read(userId, key);
    if (entry?.state === 'existing') {
      void syncRemote(userId, key, { outcome: 'skipped', at: now().toISOString() });
      return 'existing';
    }
    if (entry?.state === 'done') {
      void syncRemote(userId, key, { outcome: 'completed', at: entry.at });
      return 'new';
    }
    const remoteBaseline = marks.guides[key];
    if (remoteBaseline !== undefined) {
      const status = remoteBaseline.outcome === 'completed' ? 'new' : 'existing';
      await local.write(userId, key, status === 'new' ? { state: 'done', outcome: 'completed', at: remoteBaseline.at } : { state: 'existing' }).catch(() => undefined);
      return status;
    }
    if (role === 'client') {
      const legacy = await local.readLegacy(userId);
      if (legacy?.state === 'done' || legacy?.state === 'existing' || marks.legacy !== null) {
        await settle(userId, role, 'existing');
        return 'existing';
      }
    }
    const used = await remote.hasHistory(userId, role, signal);
    if (signal.aborted) return 'unknown';
    const status = used ? 'existing' : 'new';
    await settle(userId, role, status);
    return status;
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

      const marks = await remote.freshMarks(userId);
      if (signal.aborted) return hidden;
      if (await roleStatus(userId, guide.role, marks, signal) !== 'new') return hidden;
      if (signal.aborted) return hidden;

      const mark = marks.guides[key];
      if (mark !== undefined) {
        await local.write(userId, key, { state: 'done', outcome: mark.outcome, at: mark.at }).catch(() => undefined);
        return hidden;
      }
      if (entry?.state === 'progress') return { show: true, step: entry.step };
      return concluded.has(scopeOf(userId, key)) ? hidden : { show: true, step: 0 };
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

export type GuestOnboardingService = OnboardingService & { retire(userId: string, guide: GuideRef): Promise<void> };

export function createGuestOnboardingService(local: OnboardingLocalStore, now: () => Date = () => new Date()): GuestOnboardingService {
  return {
    async evaluate(userId, guide) {
      const entry = await local.read(userId, guideKey(guide));
      if (entry === null) return { show: true, step: 0 };
      return entry.state === 'progress' ? { show: true, step: entry.step } : hidden;
    },
    progress: (userId, guide, step) => local.write(userId, guideKey(guide), { state: 'progress', step }),
    conclude: (userId, guide, outcome) => local.write(userId, guideKey(guide), { state: 'done', outcome, at: now().toISOString() }),
    async retire(userId, guide) {
      const entry = await local.read(userId, guideKey(guide));
      if (entry?.state !== 'done' && entry?.state !== 'existing') await local.write(userId, guideKey(guide), { state: 'existing' });
    },
  };
}
