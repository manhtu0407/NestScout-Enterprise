import { defaultCapabilities } from '@/features/onboarding';
import type { WorkerSettlement } from '@/features/shared';

import { guideCapabilitiesFrom } from './use-guide-capabilities';

function settlement(payoutEnabled: boolean): WorkerSettlement {
  return { jobId: `job-${payoutEnabled}`, requestId: 'request-1', status: 'closed', agreedMinor: 1, currency: 'VND', customerSettled: true, payoutEnabled, createdAt: '2026-11-01T00:00:00Z', closedAt: null, payout: null };
}

describe('guideCapabilitiesFrom', () => {
  test.each([
    ['nothing fetched', undefined],
    ['still loading', { status: 'loading' as const }],
    ['failed to load', { status: 'error' as const }],
    ['no settled job to judge from', { status: 'ready' as const, items: [] }],
  ])('leaves payout unconfirmed when %s', (_label, state) => {
    expect(guideCapabilitiesFrom(state)).toEqual(defaultCapabilities);
    expect(guideCapabilitiesFrom(state).payout).toBeNull();
  });

  test('turns payout on when the account has a payout-enabled settlement', () => {
    expect(guideCapabilitiesFrom({ status: 'ready', items: [settlement(false), settlement(true)] }).payout).toBe(true);
  });

  test('marks payout as upcoming only when the account is judged and none is enabled', () => {
    expect(guideCapabilitiesFrom({ status: 'ready', items: [settlement(false)] }).payout).toBe(false);
  });

  test('never changes the always-upcoming gates', () => {
    const result = guideCapabilitiesFrom({ status: 'ready', items: [settlement(true)] });
    expect(result.deposit).toBe(false);
    expect(result.paymentConfirmation).toBe(false);
  });
});
