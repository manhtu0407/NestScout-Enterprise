import { useEffect, useState } from 'react';
import { Animated, FlatList, Image, StyleSheet, Text, View } from 'react-native';

import { AvatarImage } from '@/features/horizon/avatar-image';
import { GlassCapsuleButton, Icon, useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readFeed, setHelpful, type CommunityErrorCode } from './community-api';
import { myPostsIconImage } from './community-art';
import type { CommunityPost, WriteGate } from './community-model';
import { PostCard, PostSkeleton } from './community-post-card';
import { Notice, PrimaryButton, errorText, errorCode, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;
const account = horizonLayout.sidebarList;
const accountColors = horizonColors.sidebarComponent;
const pageSize = 20;

type FeedStatus = 'loading' | 'ready' | 'error';
type Headers = Readonly<Record<string, string>>;

function ComposerAvatar({ name, uri, headers }: { name?: string; uri?: string; headers?: Headers }) {
  const initial = name?.trim().charAt(0).toLocaleUpperCase('vi');
  const placeholder = initial
    ? <Text style={styles.initial}>{initial}</Text>
    : <Icon name="user" size={account.accountAvatarIconSize} color={accountColors.avatarForeground} />;
  return (
    <View testID="composer-avatar" style={styles.disc}>
      {uri ? <AvatarImage uri={uri} headers={headers} fallback={placeholder} /> : placeholder}
    </View>
  );
}

export function CommunityFeed({ userId, gate, canWrite, localize, profileName, avatarUri, avatarHeaders, onCompose, onMine, onOpenPost, onAuthor, onWriteBlocked, onMenu, onGateAction }: {
  userId: string | null;
  gate: WriteGate;
  canWrite: boolean;
  localize: Localize;
  profileName?: string;
  avatarUri?: string;
  avatarHeaders?: Headers;
  onCompose: () => void;
  onMine: () => void;
  onOpenPost: (post: CommunityPost) => void;
  onAuthor: (post: CommunityPost) => void;
  onWriteBlocked: () => void;
  onMenu: (post: CommunityPost) => void;
  onGateAction: (action: 'sign_in' | 'complete_profile') => void;
}) {
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [status, setStatus] = useState<FeedStatus>('loading');
  const [failure, setFailure] = useState<CommunityErrorCode | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [paging, setPaging] = useState(false);
  const [now] = useState(() => Date.now());
  const { reduceMotion } = useGlassAccessibility();
  const [reveal] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (status === 'loading') return;
    if (reduceMotion) {
      reveal.setValue(1);
      return;
    }
    reveal.setValue(0);
    Animated.timing(reveal, { toValue: 1, duration: community.revealDuration, useNativeDriver: true }).start();
  }, [status, reduceMotion, reveal]);

  const toggleHelpful = (target: CommunityPost) => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    const next = !target.viewerHelpful;
    const apply = (on: boolean) => setPosts(current => current.map(item => item.id === target.id ? { ...item, viewerHelpful: on, helpfulCount: item.helpfulCount + (on ? 1 : -1) } : item));
    apply(next);
    setHelpful(userId, 'post', target.id, next, new AbortController().signal).catch(() => apply(!next));
  };

  useEffect(() => {
    const controller = new AbortController();
    readFeed(userId, { topic: null, followingOnly: false, before: null, limit: pageSize }, controller.signal)
      .then(page => {
        setPosts(page);
        setHasMore(page.length === pageSize);
        setFailure(null);
        setStatus('ready');
      })
      .catch(caught => {
        if (controller.signal.aborted) return;
        setFailure(errorCode(caught));
        setStatus('error');
      });
    return () => controller.abort();
  }, [userId]);

  const refresh = () => {
    setRefreshing(true);
    readFeed(userId, { topic: null, followingOnly: false, before: null, limit: pageSize }, new AbortController().signal)
      .then(page => {
        setPosts(page);
        setHasMore(page.length === pageSize);
        setFailure(null);
        setStatus('ready');
      })
      .catch(caught => {
        setFailure(errorCode(caught));
        setStatus('error');
      })
      .finally(() => setRefreshing(false));
  };

  const loadMore = () => {
    const last = posts[posts.length - 1];
    if (paging || !hasMore || last === undefined) return;
    setPaging(true);
    readFeed(userId, { topic: null, followingOnly: false, before: last.createdAt, limit: pageSize }, new AbortController().signal)
      .then(page => {
        setPosts(current => [...current, ...page.filter(item => !current.some(existing => existing.id === item.id))]);
        setHasMore(page.length === pageSize);
      })
      .catch(() => setHasMore(false))
      .finally(() => setPaging(false));
  };

  const gateNotice = gate === 'sign_in'
    ? <Notice text={localize('Đăng nhập để đăng bài, bình luận và hữu ích.', 'Sign in to post, comment and mark posts helpful.')} action={{ label: localize('Đăng nhập', 'Sign in'), onPress: () => onGateAction('sign_in') }} />
    : gate === 'verify_phone'
      ? <Notice text={localize('Xác minh số điện thoại để đăng bài và bình luận.', 'Verify your phone number to post and comment.')} />
      : gate === 'complete_profile'
        ? <Notice text={localize('Hoàn thiện hồ sơ thợ để đăng bài và bình luận.', 'Complete your worker profile to post and comment.')} action={{ label: localize('Hoàn thiện hồ sơ', 'Complete profile'), onPress: () => onGateAction('complete_profile') }} />
        : gate === 'muted'
          ? <Notice tone="danger" text={localize('Tài khoản đang tạm bị hạn chế đăng bài và bình luận.', 'Your account is temporarily restricted from posting and commenting.')} />
          : null;

  if (status === 'error' && failure === 'worker_incomplete') {
    return (
      <Animated.View style={[styles.reveal, { opacity: reveal }]}>
        <View style={styles.blocked}>
          <Notice text={errorText(failure, localize)} action={{ label: localize('Hoàn thiện hồ sơ', 'Complete profile'), onPress: () => onGateAction('complete_profile') }} />
        </View>
      </Animated.View>
    );
  }

  const composer = (
    <GlassCapsuleButton label={localize('Viết bài mới', 'Write a new post')} onPress={onCompose} radius={community.radius26} style={styles.capsule}>
      <ComposerAvatar name={profileName} uri={avatarUri} headers={avatarHeaders} />
      <Text style={styles.composerText} numberOfLines={1}>{localize('Bạn đang cần hỏi gì về nhà cửa?', 'What home question do you have?')}</Text>
    </GlassCapsuleButton>
  );

  const mine = userId === null ? null : (
    <GlassCapsuleButton label={localize('Bài của tôi', 'My posts')} onPress={onMine} radius={community.radius26} style={styles.capsule}>
      <Image accessibilityIgnoresInvertColors testID="my-posts-icon" source={myPostsIconImage} resizeMode="contain" style={styles.mineIcon} />
      <Text style={styles.mineText}>{localize('Bài của tôi', 'My posts')}</Text>
      <Icon name="chevron" size={community.iconSize18} color={colors.chevron} />
    </GlassCapsuleButton>
  );

  const header = (
    <View>
      {composer}
      {mine}
      {gateNotice ? <View style={styles.gate}>{gateNotice}</View> : null}
    </View>
  );

  return (
    <Animated.View style={[styles.reveal, { opacity: reveal }]}>
      <FlatList
        data={posts}
        keyExtractor={post => post.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        ListHeaderComponent={header}
        refreshing={refreshing}
        onRefresh={refresh}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            userId={userId}
            localize={localize}
            now={now}
            onOpen={() => onOpenPost(item)}
            onAuthor={() => onAuthor(item)}
            onHelpful={() => toggleHelpful(item)}
            onComment={() => onOpenPost(item)}
            onMenu={item.author.id === userId ? undefined : () => onMenu(item)}
          />
        )}
        ListEmptyComponent={
          status === 'loading'
            ? <View>{[0, 1, 2, 3].map(index => <PostSkeleton key={index} />)}</View>
            : status === 'error'
              ? (
                <View style={styles.gate}>
                  <Notice tone="danger" text={errorText(failure, localize)} />
                  <PrimaryButton label={localize('Thử lại', 'Try again')} onPress={refresh} />
                </View>
              )
              : <Text style={styles.empty}>{localize('Chưa có bài nào trong mục này.', 'No posts here yet.')}</Text>
        }
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  reveal: { flex: 1 },
  content: { paddingTop: metrics.contentPaddingTop, paddingBottom: community.space140 },
  capsule: { marginHorizontal: metrics.paddingHorizontal, marginTop: community.space8, flexDirection: 'row', alignItems: 'center', gap: community.space12, paddingHorizontal: community.space14, paddingVertical: community.space12 },
  disc: { width: account.accountAvatarSize, height: account.accountAvatarSize, borderRadius: account.accountAvatarRadius, backgroundColor: accountColors.avatarFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initial: { color: accountColors.avatarForeground, fontSize: account.accountAvatarInitialSize, fontWeight: account.avatarFontWeight },
  mineIcon: { width: community.size36, height: community.size36 },
  composerText: { flex: 1, color: horizonColors.muted, fontSize: metrics.rowTitleSize },
  mineText: { flex: 1, color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  gate: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space14 },
  blocked: { flex: 1, paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.contentPaddingTop },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space40, paddingHorizontal: metrics.paddingHorizontal },
});
