export type DraftSync<Draft> = {
  bind: (commit: (ownerId: string | null, draft: Draft) => void) => void;
  schedule: (ownerId: string | null, draft: Draft) => void;
  write: (ownerId: string | null, draft: Draft) => void;
  flush: () => void;
  cancel: () => void;
};

type Timers = { set: (callback: () => void, ms: number) => unknown; clear: (handle: unknown) => void };

const platformTimers: Timers = { set: (callback, ms) => setTimeout(callback, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };

export function createDraftSync<Draft>(delayMs: number, timers: Timers = platformTimers): DraftSync<Draft> {
  let commit: (ownerId: string | null, draft: Draft) => void = () => undefined;
  let pending: { ownerId: string | null; draft: Draft } | null = null;
  let handle: unknown = null;
  const release = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  const flush = () => {
    release();
    const next = pending;
    pending = null;
    if (next !== null) commit(next.ownerId, next.draft);
  };
  return {
    bind(next) {
      commit = next;
    },
    schedule(ownerId, draft) {
      pending = { ownerId, draft };
      if (handle === null) handle = timers.set(flush, delayMs);
    },
    write(ownerId, draft) {
      release();
      pending = null;
      commit(ownerId, draft);
    },
    flush,
    cancel() {
      release();
      pending = null;
    },
  };
}
