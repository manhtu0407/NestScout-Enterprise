import { authenticatedRequest } from '@/lib/authenticated-rest';
import type { getSupabaseClient } from '@/lib/supabase-client';

import { guideCapacity, marksFromUser, metadataForGuides, type OnboardingMark, type OnboardingMarks, type OnboardingRole } from './onboarding-record';

export type OnboardingRemote = {
  cachedMarks(userId: string): Promise<OnboardingMarks>;
  freshMarks(userId: string): Promise<OnboardingMarks>;
  writeMark(userId: string, key: string, mark: OnboardingMark): Promise<void>;
  hasHistory(userId: string, role: OnboardingRole, signal: AbortSignal): Promise<boolean>;
};

export class OnboardingUnavailableError extends Error {
  constructor(reason: string) {
    super(`Onboarding state unavailable: ${reason}`);
    this.name = 'OnboardingUnavailableError';
  }
}

type RestRequest = typeof authenticatedRequest;
type SupabaseClient = ReturnType<typeof getSupabaseClient>;

const historyQueries: Readonly<Record<OnboardingRole, readonly string[]>> = {
  client: ['kael_conversations?select=id&mode=eq.client&limit=1', 'service_requests?select=id&limit=1'],
  worker: ['kael_conversations?select=id&mode=eq.worker&limit=1'],
};

export function createSupabaseOnboardingRemote(client: SupabaseClient, request: RestRequest = authenticatedRequest): OnboardingRemote {
  let writes: Promise<unknown> = Promise.resolve();

  async function freshMarks(userId: string): Promise<OnboardingMarks> {
    const { data, error } = await client.auth.getUser();
    if (error || data.user?.id !== userId) throw new OnboardingUnavailableError('user');
    return marksFromUser(data.user);
  }

  async function write(userId: string, key: string, mark: OnboardingMark): Promise<void> {
    const session = await client.auth.getSession();
    if (session.error || session.data.session?.user.id !== userId) throw new OnboardingUnavailableError('account');
    const current = await freshMarks(userId);
    const merged = Object.fromEntries(Object.entries({ ...current.guides, [key]: mark }).slice(-guideCapacity));
    const { data, error } = await client.auth.updateUser({ data: metadataForGuides(merged) });
    if (error || data.user?.id !== userId) throw new OnboardingUnavailableError('write');
  }

  return {
    async cachedMarks(userId) {
      const { data, error } = await client.auth.getSession();
      if (error || data.session?.user.id !== userId) throw new OnboardingUnavailableError('session');
      return marksFromUser(data.session.user);
    },

    freshMarks,

    writeMark(userId, key, mark) {
      const result = writes.then(() => write(userId, key, mark), () => write(userId, key, mark));
      writes = result.catch(() => undefined);
      return result;
    },

    async hasHistory(userId, role, signal) {
      const found = await Promise.all(historyQueries[role].map(async query => {
        const response = await request(userId, query, { method: 'GET', signal });
        if (!response.ok) throw new OnboardingUnavailableError(`history ${response.status}`);
        const body: unknown = await response.json();
        if (!Array.isArray(body)) throw new OnboardingUnavailableError('history body');
        return body.length > 0;
      }));
      return found.some(Boolean);
    },
  };
}
