import { useEffect, useState } from 'react';

import { financeRpc } from '@/features/shared';

import { useFinanceCapability } from './use-finance-capability';

export type InviteCode = { code: string; claimed: boolean; can_claim: boolean };

export type InviteStatus = 'off' | 'loading' | 'ready' | 'failed';

export type ClaimResult = { ok: true; referral: InviteCode } | { ok: false; reason: 'rate_limited' | 'invalid' };

export const inviteCodePattern = /^[0-9a-f]{18}$/iu;

export function readInviteCode(value: unknown): InviteCode | null {
  if (typeof value !== 'object' || value === null || !('state' in value) || value.state !== 'ready') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.code !== 'string' || !inviteCodePattern.test(row.code)
    || typeof row.claimed !== 'boolean' || typeof row.can_claim !== 'boolean') return null;
  return { code: row.code, claimed: row.claimed, can_claim: row.can_claim };
}

export async function claimInviteCode(userId: string, code: string, signal: AbortSignal): Promise<ClaimResult> {
  const result = await financeRpc(userId, 'finance_referral', { p_code: code.trim().toLowerCase() }, signal);
  const referral = readInviteCode(result);
  if (referral?.claimed) return { ok: true, referral };
  const state = typeof result === 'object' && result !== null && 'state' in result ? result.state : null;
  return { ok: false, reason: state === 'rate_limited' ? 'rate_limited' : 'invalid' };
}

export function useInviteCode(userId: string, audience: 'customer' | 'worker') {
  const capability = useFinanceCapability(userId, audience);
  const key = capability === 'enabled' ? `${audience}:${userId}` : null;
  const [loaded, setLoaded] = useState<{ key: string; referral: InviteCode | null }>();
  const [local, setLocal] = useState<{ key: string; referral: InviteCode } | null>(null);
  useEffect(() => {
    if (key === null) return undefined;
    const control = new AbortController();
    financeRpc(userId, 'finance_referral', {}, control.signal).then(value => {
      if (!control.signal.aborted) setLoaded({ key, referral: readInviteCode(value) });
    }, () => {
      if (!control.signal.aborted) setLoaded({ key, referral: null });
    });
    return () => control.abort();
  }, [key, userId]);
  const referral = local?.key === key ? local.referral : loaded?.key === key ? loaded.referral : null;
  const status: InviteStatus = capability === 'failed' ? 'failed' : capability === 'loading' ? 'loading' : capability !== 'enabled' ? 'off'
    : loaded?.key !== key ? 'loading' : referral !== null ? 'ready' : 'failed';
  return { status, referral: status === 'ready' ? referral : null, setReferral: (next: InviteCode) => setLocal({ key: key ?? '', referral: next }) };
}
