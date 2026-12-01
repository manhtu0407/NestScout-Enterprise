import { useCallback, useEffect, useRef, useState } from 'react';
import { authenticatedRequest } from '@/lib/authenticated-rest';

export type KaelAutonomy = 'ask' | 'auto';
export type KaelAutonomyMode = 'client' | 'worker';

const roleOf = (mode: KaelAutonomyMode): 'customer' | 'worker' => (mode === 'worker' ? 'worker' : 'customer');

export async function readKaelAutonomy(userId: string, mode: KaelAutonomyMode, signal: AbortSignal): Promise<KaelAutonomy> {
  const response = await authenticatedRequest(userId, `kael_autonomy?select=mode&role=eq.${roleOf(mode)}`, { signal });
  if (!response.ok) throw new Error('Autonomy is unavailable');
  const rows = await response.json() as { mode?: unknown }[];
  return rows[0]?.mode === 'auto' ? 'auto' : 'ask';
}

export async function saveKaelAutonomy(userId: string, mode: KaelAutonomyMode, value: KaelAutonomy, signal: AbortSignal): Promise<void> {
  const response = await authenticatedRequest(userId, 'rpc/set_kael_autonomy', {
    method: 'POST', body: JSON.stringify({ p_role: roleOf(mode), p_mode: value }), signal,
  });
  if (!response.ok || await response.json() !== value) throw new Error('Autonomy was not saved');
}

async function saveLatest(userId: string, mode: KaelAutonomyMode, writer: Writer): Promise<boolean> {
  let sent: KaelAutonomy;
  let succeeded: boolean;
  do {
    sent = writer.latest;
    succeeded = await saveKaelAutonomy(userId, mode, sent, new AbortController().signal).then(() => true, () => false);
    if (succeeded) writer.saved = sent;
  } while (writer.latest !== sent);
  return succeeded;
}

export type KaelAutonomyState = { value: KaelAutonomy; saving: boolean; failed: boolean; ready: boolean; choose: (value: KaelAutonomy) => void };

type Snapshot = { scope: string; value: KaelAutonomy; ready: boolean; saving: boolean; failed: boolean };

type Writer = { latest: KaelAutonomy; saved: KaelAutonomy };

const initial = (scope: string): Snapshot => ({ scope, value: 'ask', ready: false, saving: false, failed: false });

export function useKaelAutonomy(userId: string | null, mode: KaelAutonomyMode): KaelAutonomyState {
  const scope = `${userId ?? ''}:${mode}`;
  const [stored, setStored] = useState<Snapshot>(() => initial(scope));
  const loading = useRef<AbortController | null>(null);
  const confirmed = useRef<KaelAutonomy>('ask');
  const shownScope = useRef(scope);
  const writers = useRef(new Map<string, Writer>());
  const snapshot = stored.scope === scope ? stored : initial(scope);

  useEffect(() => {
    shownScope.current = scope;
    confirmed.current = 'ask';
    if (userId === null) return undefined;
    const controller = new AbortController();
    loading.current = controller;
    void readKaelAutonomy(userId, mode, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      confirmed.current = value;
      const writer = writers.current.get(scope);
      setStored({ scope, value: writer?.latest ?? value, ready: true, saving: writer !== undefined, failed: false });
    }).catch(() => {
      if (!controller.signal.aborted) setStored({ ...initial(scope), failed: true });
    });
    return () => controller.abort();
  }, [userId, mode, scope]);

  const choose = useCallback((next: KaelAutonomy) => {
    if (userId === null) return;
    loading.current?.abort();
    setStored({ scope, value: next, ready: true, saving: true, failed: false });
    const queued = writers.current.get(scope);
    if (queued) { queued.latest = next; return; }
    const writer: Writer = { latest: next, saved: confirmed.current };
    writers.current.set(scope, writer);
    void saveLatest(userId, mode, writer).then(succeeded => {
      writers.current.delete(scope);
      if (shownScope.current !== scope) return;
      confirmed.current = writer.saved;
      setStored({ scope, value: succeeded ? writer.latest : writer.saved, ready: true, saving: false, failed: !succeeded });
    });
  }, [userId, mode, scope]);

  return { value: snapshot.value, saving: snapshot.saving, failed: snapshot.failed, ready: snapshot.ready, choose };
}
