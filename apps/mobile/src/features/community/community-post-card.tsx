import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale } from '@/features/shared';
import { storageSource, type StorageSource } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { ageOf, communityTopics, type CommunityAuthor, type CommunityPost, type PostAge } from './community-model';
import { Initials, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export function ageLabel(age: PostAge, localize: Localize): string {
  switch (age.unit) {
    case 'now': return localize('Vừa xong', 'Just now');
    case 'minutes': return localize(`${age.value} phút trước`, `${age.value} min ago`);
    case 'hours': return localize(`${age.value} giờ trước`, `${age.value} h ago`);
    case 'days': return localize(`${age.value} ngày trước`, `${age.value} d ago`);
    case 'date': return `${age.day}/${age.month}`;
  }
}

export function authorLine(author: CommunityAuthor, localize: Localize): string {
  if (author.role === 'customer') return localize('Cư dân', 'Resident');
  const parts = [author.trade, author.area].filter((part): part is string => part !== null && part !== '');
  if (author.verified) parts.push(localize('Đã xác minh', 'Verified'));
  return parts.length > 0 ? parts.join(' · ') : localize('Thợ', 'Worker');
}

export function topicLabel(topic: CommunityPost['topic'], localize: Localize): string {
  const entry = communityTopics.find(candidate => candidate.id === topic);
  return entry ? localize(entry.vi, entry.en) : topic;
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
    return <Text style={styles.signInMedia}>{localize(`${paths.length} ảnh · Đăng nhập để xem`, `${paths.length} images · Sign in to view`)}</Text>;
  }
  return (
    <View style={styles.mediaGrid}>
      {paths.map((path, index) => {
        const source = sources[path];
        const label = localize(`Ảnh ${index + 1}`, `Image ${index + 1}`);
        return source
          ? <Image key={path} accessibilityLabel={label} source={{ uri: source.uri, headers: source.headers }} style={styles.media} />
          : <View key={path} accessibilityLabel={label} style={[styles.media, styles.mediaPending]} />;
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
  const age = ageLabel(ageOf(post.createdAt, now), localize);
  const body = (
    <Text style={styles.body} numberOfLines={onOpen ? 6 : undefined}>{post.body}</Text>
  );
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <PressScale accessibilityRole="button" accessibilityLabel={post.author.displayName} onPress={onAuthor} style={styles.authorRow}>
          <Initials name={post.author.displayName} />
          <View style={styles.authorCopy}>
            <Text style={styles.name} numberOfLines={1}>{post.author.displayName}</Text>
            <Text style={styles.meta} numberOfLines={1}>{`${authorLine(post.author, localize)} · ${age}`}</Text>
          </View>
        </PressScale>
        {onMenu ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Tùy chọn khác', 'More options')} onPress={onMenu} style={styles.more}>
            <Icon name="more" size={20} color={horizonColors.muted} />
          </PressScale>
        ) : null}
      </View>
      <Text style={styles.topic}>{topicLabel(post.topic, localize)}</Text>
      {onOpen ? <PressScale accessibilityRole="button" accessibilityHint={localize('Mở bài viết', 'Open the post')} onPress={onOpen}>{body}</PressScale> : body}
      <PostMedia userId={userId} paths={post.mediaPaths} localize={localize} />
      <View style={styles.footer}>
        <PressScale accessibilityRole="button" accessibilityState={{ selected: post.viewerHelpful }} accessibilityLabel={localize(`Hữu ích, ${post.helpfulCount}`, `Helpful, ${post.helpfulCount}`)} onPress={onHelpful} style={styles.action}>
          <Icon name="heart" size={18} color={post.viewerHelpful ? colors.unreadIcon : horizonColors.muted} fill={post.viewerHelpful ? colors.unreadIcon : 'none'} />
          <Text style={[styles.actionLabel, post.viewerHelpful && styles.actionLabelActive]}>{`${post.helpfulCount}`}</Text>
        </PressScale>
        {onComment ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Bình luận, ${post.commentCount}`, `Comments, ${post.commentCount}`)} onPress={onComment} style={styles.action}>
            <Icon name="chat" size={18} color={horizonColors.muted} />
            <Text style={styles.actionLabel}>{`${post.commentCount}`}</Text>
          </PressScale>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, gap: community.space10, marginBottom: metrics.sectionGap },
  header: { flexDirection: 'row', alignItems: 'center', gap: community.space10 },
  authorRow: { flex: 1, minWidth: community.size0, flexDirection: 'row', alignItems: 'center', gap: community.space10 },
  authorCopy: { flex: 1, minWidth: community.size0 },
  name: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  meta: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, marginTop: community.space2 },
  more: { padding: community.space6 },
  topic: { alignSelf: 'flex-start', color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  body: { color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: community.bodyLineHeight },
  signInMedia: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: community.space6 },
  media: { width: community.mediaTileWidth, aspectRatio: 1, borderRadius: metrics.tileRadius, backgroundColor: colors.tileFill },
  mediaPending: { opacity: community.opacity60 },
  footer: { flexDirection: 'row', gap: community.space22, paddingTop: community.space4 },
  action: { flexDirection: 'row', alignItems: 'center', gap: community.space6, minHeight: community.size32 },
  actionLabel: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, fontWeight: community.weightSemibold },
  actionLabelActive: { color: colors.unreadIcon },
});
