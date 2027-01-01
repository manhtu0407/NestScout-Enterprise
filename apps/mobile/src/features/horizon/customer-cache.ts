import { useEffect } from 'react';

import { useAccess } from '@/features/access';

import { progressByRequest } from './request-views';
import type { ServiceRequest } from './requests-screen';
import type { CustomerData, CustomerDataScope } from './use-customer-data';
import { forgetWorkerData } from './use-worker-data';

const cachedKeys = ['requests', 'savedWorkers', 'notifications', 'profile', 'avatar', 'settings', 'phone'] as const;

type CachedKey = (typeof cachedKeys)[number];
type CachedData = Partial<Pick<CustomerData, CachedKey>>;

const scopeKeys: Readonly<Record<CustomerDataScope, readonly CachedKey[]>> = {
  all: cachedKeys,
  requests: ['requests'],
  quotes: ['requests'],
  saved: ['savedWorkers'],
  notifications: ['notifications'],
  settings: ['profile', 'avatar', 'settings', 'phone'],
  help: [],
};

const seededScopes: readonly CustomerDataScope[] = ['requests', 'saved', 'notifications', 'settings'];

type RequestSummary = Pick<ServiceRequest, 'stage' | 'step' | 'status' | 'nextAction' | 'closed' | 'unverifiedProposal'> & { showCancel: boolean };

let cached: { owner: string; data: CachedData; summaries?: ReadonlyMap<string, RequestSummary> } | null = null;

export function rememberCustomerData(owner: string, scope: CustomerDataScope, data: CustomerData, previous: CustomerData | null): void {
  const changed = Object.fromEntries(scopeKeys[scope].filter(key => previous === null || previous[key] !== data[key]).map(key => [key, data[key]]));
  let summaries = cached?.owner === owner ? cached.summaries : undefined;
  if ((scope === 'requests' || scope === 'all') && !data.requestDetailsPending && !data.requestDetailsUnavailable) {
    const progress = progressByRequest(data, new Date());
    summaries = new Map(Array.from(progress, ([id, { stage, step, status, nextAction, closed, unverifiedProposal, dispatch }]) =>
      [id, { stage, step, status, nextAction, closed, unverifiedProposal, showCancel: dispatch?.canCancel === true }]));
  }
  if (data.requestDetailsUnavailable) summaries = undefined;
  cached = { owner, summaries, data: { ...(cached?.owner === owner ? cached.data : {}), ...changed } };
}

export function requestSummaries(owner: string) {
  return cached?.owner === owner ? cached.summaries : undefined;
}

export function recallCustomerData(owner: string, scope: CustomerDataScope): CachedData | null {
  if (cached?.owner !== owner || !seededScopes.includes(scope)) return null;
  const { data } = cached;
  if (!scopeKeys[scope].every(key => key in data)) return null;
  return Object.fromEntries(scopeKeys[scope].map(key => [key, data[key]]));
}

export function forgetCustomerData(): void {
  cached = null;
}

export function SectionCacheGuard() {
  const { userId } = useAccess();
  useEffect(() => () => {
    forgetCustomerData();
    forgetWorkerData();
  }, [userId]);
  return null;
}
