import { defaultCapabilities, type GuideCapabilities } from '@/features/onboarding';

import { useWorkerSettlements, type WorkerSettlementsState } from './worker-settlements';

export function guideCapabilitiesFrom(settlements: WorkerSettlementsState | undefined): GuideCapabilities {
  if (settlements?.status !== 'ready' || settlements.items.length === 0) return defaultCapabilities;
  return { ...defaultCapabilities, payout: settlements.items.some(item => item.payoutEnabled) };
}

export function useGuideCapabilities(userId: string | null, enabled: boolean): GuideCapabilities {
  const settlements = useWorkerSettlements(userId, enabled);
  return guideCapabilitiesFrom(enabled ? settlements : undefined);
}
