export type SignoffEvent = { type: 'work-accepted' } | { type: 'open-requested'; requestId: string };

type SignoffListener = (event: SignoffEvent) => void;

const listeners = new Set<SignoffListener>();

export const signoffEvents = {
  emit(event: SignoffEvent): void {
    for (const listener of [...listeners]) listener(event);
  },
  subscribe(listener: SignoffListener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
