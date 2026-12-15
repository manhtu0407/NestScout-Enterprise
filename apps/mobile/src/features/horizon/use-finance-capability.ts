import { useEffect, useState } from 'react';

import { authenticatedRequest } from '@/lib/authenticated-rest';
import { loadConfig } from '@/lib/config';

type FinanceCapability = 'loading' | 'disabled' | 'enabled' | 'failed';

export function useFinanceCapability(userId: string | null, audience: 'customer' | 'worker'): FinanceCapability {
  const [result, setResult] = useState<{ key: string; state: FinanceCapability }>();
  const target = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
  const key = userId !== null && (target === 'hosted-canary' || target === 'local') ? audience + ':' + userId : null;
  useEffect(() => {
    if (userId === null || key === null) return;
    const control = new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const publish = (state: FinanceCapability) => {
      if (!control.signal.aborted) setResult({ key, state });
    };
    void (async () => {
      const { target } = loadConfig();
      if (target !== 'hosted-canary' && target !== 'local') return publish('disabled');
      const response = await authenticatedRequest(userId, 'rpc/finance_participant_capability', {
        method: 'POST', signal: control.signal, body: JSON.stringify({ p_audience: audience }),
      });
      const value: unknown = await response.json();
      if (!response.ok) {
        if (value && typeof value === 'object' && 'code' in value && value.code === 'PGRST202') return publish('disabled');
        return publish('failed');
      }
      if (value === null) return publish('disabled');
      if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return publish('failed');
      const remaining = Date.parse(value) - Date.now();
      if (remaining <= 0) return publish('disabled');
      if (control.signal.aborted) return;
      publish('enabled');
      expiry = setTimeout(() => publish('disabled'), Math.min(remaining, 2_147_483_647));
    })().catch(() => publish('failed'));
    return () => {
      control.abort();
      clearTimeout(expiry);
      setResult(previous => previous?.key === key ? undefined : previous);
    };
  }, [audience, key, userId]);
  if (key === null) return 'disabled';
  return result?.key === key ? result.state : 'loading';
}
