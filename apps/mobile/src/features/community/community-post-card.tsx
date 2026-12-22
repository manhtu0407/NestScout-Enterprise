import { useEffect, useState } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale, useGlassAccessibility, usePressFeedback } from '@/features/shared';
import { storageSource, type StorageSource } from '@/lib/authenticated-rest';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AuthorAvatar } from './community-author-avatar';
import { ageOf, type CommunityAuthor, type CommunityPost, type PostAge } from './community-model';
import { ActionButton, type Localize } from './community-ui';
import { CommunityBody } from './community-sticker';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export function ageLabel(age: PostAge, localize: Localize): string {
  switch (age.unit) {
    case 'now': return localize('Vừa xong', 'Just now');
    case 'minutes': return localize(`${age.value} phút`, `${age.value} min`);
    case 'hours': return localize(`${age.value} giờ`, `${age.value} h`);
    case 'days': return localize(`${age.value} ngày`, `${age.value} d`);
    case 'date': return `${age.day}/${age.month}`;
  }
}

export function authorLine(author: CommunityAuthor, localize: Localize): string {
  if (author.role === 'customer') return localize('Cư dân', 'Resident');
  const parts = [author.trade, author.area].filter((part): part is string => part !== null && part !== '');
  if (author.verified) parts.push(localize('Đã xác minh', 'Verified'));
  return parts.length > 0 ? parts.join(' · ') : localize('Thợ', 'Worker');
}

function PostMedia({ userId, paths, localize }: { userId: string | null; paths: readonly string[]; localize: Localize }) {
  const [sources, setSources] = useState<Record<string, StorageSource>>({});
  useEffect(() => {
    if (userId === null || paths.length === 0) return;
    const controller = new AbortController();
    Promise.all(paths.map(path => storageSource(userId, 'community-media', path, path, controller.signal).then(source => [path, source] as const)))
      .then(entries => {
        if (!controller.signal.aborted) setSources(Object.fromEntries(entries));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [userId, paths]);
  if (paths.length === 0) return null;
  if (userId === null) {
    return (
      <View style={styles.locked}>
        <Icon name="lock" size={community.iconSize20} color={horizonColors.muted} />
        <Text style={styles.lockedLabel}>{localize(`${paths.length} ảnh · Đăng nhập để xem`, `${paths.length} images · Sign in to view`)}</Text>
      </View>
    );
  }
  const single = paths.length === 1;
  return (
    <View style={styles.mediaGrid}>
      {paths.map((path, index) => {
        const source = sources[path];
        const label = localize(`Ảnh ${index + 1}`, `Image ${index + 1}`);
        const tile = [single ? styles.mediaSingle : styles.mediaTile, !source && styles.mediaPending];
        return source
          ? <Image key={path} accessibilityLabel={label} source={{ uri: source.uri, headers: source.headers }} style={tile} />
          : <View key={path} accessibilityLabel={label} style={tile} />;
      })}
    </View>
  );
}

export function PostCard({ post, userId, localize, now, onOpen, onAuthor, onHelpful, onComment, onMenu }: {
  post: CommunityPost;
  userId: string | null;
  localize: Localize;
  now: number;
  onOpen?: () => void;
  onAuthor: () => void;
  onHelpful: () => void;
  onComment?: () => void;
  onMenu?: () => void;
}) {
  const { reduceMotion } = useGlassAccessibility();
  const press = usePressFeedback(reduceMotion);
  const age = ageLabel(ageOf(post.createdAt, now), localize);
  const body = (
    <CommunityBody body={post.body} localize={localize} style={styles.body} numberOfLines={onOpen ? 6 : undefined} />
  );
  return (
    <Pressable accessible={false} disabled={!onOpen} onPress={onOpen} onPressIn={press.pressIn} onPressOut={press.pressOut} style={styles.row}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.highlight, { opacity: press.press }]} />
      <View style={styles.inner}>
        <PressScale accessibilityRole="button" accessibilityLabel={post.author.displayName} onPress={onAuthor}>
          <AuthorAvatar author={post.author} viewerId={userId} size={community.size36} />
        </PressScale>
        <View style={styles.main}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              <Text style={styles.name}>{post.author.displayName}</Text>
              <Text style={styles.age}>{` ${age}`}</Text>
            </Text>
            {onMenu ? (
              <PressScale accessibilityRole="button" accessibilityLabel={localize('Tùy chọn khác', 'More options')} onPress={onMenu} style={styles.more}>
                <Icon name="more" size={community.iconSize16} color={horizonColors.muted} />
              </PressScale>
            ) : null}
          </View>
          <Text style={styles.meta} numberOfLines={1}>{authorLine(post.author, localize)}</Text>
          {onOpen ? <PressScale accessibilityRole="button" accessibilityHint={localize('Mở bài viết', 'Open the post')} onPress={onOpen}>{body}</PressScale> : body}
          <PostMedia userId={userId} paths={post.mediaPaths} localize={localize} />
          <View style={styles.actions}>
            <ActionButton
              name="heart"
              label={localize(`Hữu ích, ${post.helpfulCount}`, `Helpful, ${post.helpfulCount}`)}
              count={post.helpfulCount}
              active={post.viewerHelpful}
              activeColor={colors.danger}
              onPress={onHelpful}
              iconSize={community.iconSize20}
            />
            {onComment ? (
              <ActionButton
                name="chat"
                label={localize(`Bình luận, ${post.commentCount}`, `Comments, ${post.commentCount}`)}
                count={post.commentCount}
                active={false}
                onPress={onComment}
                iconSize={community.iconSize20}
              />
            ) : null}
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export function PostSkeleton() {
  const { reduceMotion } = useGlassAccessibility();
  const [pulse] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduceMotion) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: community.pulseFloor, duration: community.pulseDuration, useNativeDriver: nativeDriver }),
      Animated.timing(pulse, { toValue: 1, duration: community.pulseDuration, useNativeDriver: nativeDriver }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);
  return (
    <Animated.View style={[styles.row, { opacity: pulse }]}>
      <View style={styles.inner}>
        <View style={styles.avatar} />
        <View style={styles.skeletonMain}>
          <View style={[styles.line, { width: community.skeletonNameWidth }]} />
          <View style={[styles.line, { width: community.skeletonMetaWidth }]} />
          <View style={[styles.lineBody, { width: community.skeletonBodyWidth }]} />
          <View style={[styles.lineBody, { width: community.skeletonShortWidth }]} />
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space12, paddingBottom: community.space8 },
  highlight: { backgroundColor: horizonColors.liquid.pressHighlight },
  inner: { flexDirection: 'row', gap: community.space12 },
  main: { flex: 1, minWidth: community.size0, gap: community.space4 },
  header: { flexDirection: 'row', alignItems: 'center', gap: community.space8 },
  title: { flex: 1, minWidth: community.size0, color: horizonColors.text, fontSize: metrics.rowDetailSize },
  name: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: community.weightBold },
  age: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  more: { padding: community.space4 },
  meta: { color: horizonColors.muted, fontSize: community.metaSize },
  body: { color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: community.bodyLineHeight },
  locked: { height: community.mediaLockedHeight, borderRadius: community.radius17, backgroundColor: colors.cardFill, alignItems: 'center', justifyContent: 'center', gap: community.space6 },
  lockedLabel: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: community.space4 },
  mediaSingle: { width: community.fullWidth, aspectRatio: community.mediaSingleAspect, borderRadius: community.radius17, backgroundColor: colors.tileFill },
  mediaTile: { width: community.mediaTileWidth, aspectRatio: 1, borderRadius: community.radius17, backgroundColor: colors.tileFill },
  mediaPending: { backgroundColor: colors.cardFill },
  actions: { flexDirection: 'row', alignItems: 'center', gap: community.space20 },
  avatar: { width: community.size36, height: community.size36, borderRadius: community.radius20, backgroundColor: colors.cardFill },
  skeletonMain: { flex: 1, minWidth: community.size0, gap: community.space8, paddingTop: community.space4 },
  line: { height: community.skeletonLineHeight, borderRadius: community.radius6, backgroundColor: colors.cardFill },
  lineBody: { height: community.skeletonBodyHeight, borderRadius: community.radius6, backgroundColor: colors.cardFill },
});
