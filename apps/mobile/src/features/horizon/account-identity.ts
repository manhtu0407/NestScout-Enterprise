import { useEffect, useState } from 'react';

import { formatNational, toNationalDigits } from '@/features/access';
import { readAccountPhone, readAvatarSource, readCustomerProfile, type StorageSource } from '@/features/shared';

import { subscribeProfileChanges } from './profile-changes';

export type ProfileDetailKind = 'phone' | 'email' | 'address' | 'bio';
export type ProfileDetail = { kind: ProfileDetailKind; value: string };
export type AccountIdentity = { name: string | undefined; avatar: StorageSource | null; details?: readonly ProfileDetail[] };

const profileDetailOrder: readonly ProfileDetailKind[] = ['phone', 'email', 'address', 'bio'];
const noIdentity: AccountIdentity = { name: undefined, avatar: null };

export function sidebarIdentityName(workerPhase: boolean, identity: AccountIdentity, workerName: string | undefined): string | undefined {
  const professional = workerName?.trim() ?? '';
  if (workerPhase && professional !== '') return professional;
  return identity.name;
}

async function loadIdentity(userId: string, signal: AbortSignal): Promise<AccountIdentity> {
  const [profile, accountPhone] = await Promise.all([readCustomerProfile(userId, signal), readAccountPhone(userId, signal).catch(() => '')]);
  const avatar = profile && profile.avatar_path ? await readAvatarSource(userId, profile.avatar_path, profile.updated_at, signal) : null;
  const name = profile?.display_name.trim();
  const phone = accountPhone ? `+84 ${formatNational(toNationalDigits(accountPhone))}` : profile?.contact_phone;
  const saved: Record<ProfileDetailKind, string | null | undefined> = { phone, email: profile?.email, address: profile?.address, bio: profile?.bio };
  const details = profileDetailOrder.flatMap(kind => {
    const value = saved[kind]?.trim();
    return value ? [{ kind, value }] : [];
  });
  return { name: name ? name : undefined, avatar, details };
}

export function useAccountIdentity(userId: string | null): AccountIdentity {
  const [loaded, setLoaded] = useState<{ owner: string; identity: AccountIdentity } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (userId === null) return undefined;
    return subscribeProfileChanges(changed => {
      if (changed === userId) setReloadKey(key => key + 1);
    });
  }, [userId]);

  useEffect(() => {
    if (userId === null) return undefined;
    const controller = new AbortController();
    loadIdentity(userId, controller.signal).then(
      identity => { if (!controller.signal.aborted) setLoaded({ owner: userId, identity }); },
      () => { if (!controller.signal.aborted) setLoaded(previous => (previous?.owner === userId ? previous : { owner: userId, identity: noIdentity })); },
    );
    return () => controller.abort();
  }, [userId, reloadKey]);

  return userId !== null && loaded?.owner === userId ? loaded.identity : noIdentity;
}
