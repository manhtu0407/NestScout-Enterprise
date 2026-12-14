export type ProfileChangeListener = (userId: string, origin: object) => void;

const listeners = new Set<ProfileChangeListener>();

export function announceProfileChange(userId: string, origin: object): void {
  for (const listener of [...listeners]) listener(userId, origin);
}

export function subscribeProfileChanges(listener: ProfileChangeListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
