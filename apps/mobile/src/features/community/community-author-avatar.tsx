import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AvatarImage } from '@/features/horizon';
import { readAvatarSource, type StorageSource } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';

import type { CommunityAuthor } from './community-model';
import { Initials } from './community-ui';

const community = horizonLayout.communityStyle;

function useAuthorPhoto(viewerId: string | null, author: CommunityAuthor): StorageSource | null {
  const { avatarPath, avatarVersion } = author;
  const requestKey = viewerId !== null && avatarPath !== null && avatarVersion !== null ? `${viewerId}|${avatarPath}|${avatarVersion}` : null;
  const [loaded, setLoaded] = useState<{ key: string; source: StorageSource | null } | null>(null);

  useEffect(() => {
    if (viewerId === null || avatarPath === null || avatarVersion === null) return undefined;
    const key = `${viewerId}|${avatarPath}|${avatarVersion}`;
    const controller = new AbortController();
    readAvatarSource(viewerId, avatarPath, avatarVersion, controller.signal).then(
      source => { if (!controller.signal.aborted) setLoaded({ key, source }); },
      () => { if (!controller.signal.aborted) setLoaded({ key, source: null }); },
    );
    return () => controller.abort();
  }, [viewerId, avatarPath, avatarVersion]);

  return requestKey !== null && loaded?.key === requestKey ? loaded.source : null;
}

export function AuthorAvatar({ author, viewerId, size = community.size40 }: { author: CommunityAuthor; viewerId: string | null; size?: number }) {
  const photo = useAuthorPhoto(viewerId, author);
  const initials = <Initials name={author.displayName} size={size} />;
  if (photo === null) return initials;
  return (
    <View style={[styles.frame, { width: size, height: size, borderRadius: size * community.avatarRadiusRatio }]} accessible={false}>
      <AvatarImage uri={photo.uri} headers={photo.headers} fallback={initials} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
});
