import { useEffect, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readFeed, setHelpful, type CommunityErrorCode } from './community-api';
import { communityTopics, type CommunityPost, type CommunityTopic, type WriteGate } from './community-model';
import { PostCard } from './community-post-card';
import { Chip, Notice, PrimaryButton, errorText, errorCode, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const pageSize = 20;

type FeedStatus = 'loading' | 'ready' | 'error';

export function CommunityFeed({ userId, gate, canWrite, localize, topic, followingOnly, onTopic, onFollowingOnly, onOpenPost, onAuthor, onWriteBlocked, onMine, onMenu, onGateAction }: {
  userId: string | null;
  gate: WriteGate;
  canWrite: boolean;
  localize: Localize;
  topic: CommunityTopic | null;
  followingOnly: boolean;
  onTopic: (topic: CommunityTopic | null) => void;
  onFollowingOnly: (on: boolean) => void;
  onOpenPost: (post: CommunityPost) => void;
  onAuthor: (post: CommunityPost) => void;
  onWriteBlocked: () => void;
  onMine: () => void;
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
    readFeed(userId, { topic, followingOnly, before: null, limit: pageSize }, controller.signal)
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
  }, [userId, topic, followingOnly]);

  const refresh = () => {
    setRefreshing(true);
    readFeed(userId, { topic, followingOnly, before: null, limit: pageSize }, new AbortController().signal)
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
    readFeed(userId, { topic, followingOnly, before: last.createdAt, limit: pageSize }, new AbortController().signal)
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

  const top = (
    <View>
      <Text accessibilityRole="header" style={styles.title}>{localize('Cộng đồng', 'Community')}</Text>
      <Text style={styles.subtitle}>{localize('Hỏi đáp và chia sẻ kinh nghiệm về nhà cửa và dịch vụ tại nhà.', 'Ask and share about home and home services.')}</Text>
      <View style={styles.segment}>
        <Chip label={localize('Dành cho bạn', 'For you')} active={!followingOnly} onPress={() => onFollowingOnly(false)} />
        {userId !== null ? <Chip label={localize('Đang theo dõi', 'Following')} active={followingOnly} onPress={() => onFollowingOnly(true)} /> : null}
        {userId !== null ? <Chip label={localize('Bài của tôi', 'My posts')} active={false} onPress={onMine} /> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.topics}>
        <Chip label={localize('Tất cả', 'All')} active={topic === null} onPress={() => onTopic(null)} />
        {communityTopics.map(entry => (
          <Chip key={entry.id} label={localize(entry.vi, entry.en)} active={topic === entry.id} onPress={() => onTopic(entry.id)} />
        ))}
      </ScrollView>
    </View>
  );

  if (status === 'error' && failure === 'worker_incomplete') {
    return (
      <View style={styles.blocked}>
        {top}
        <Notice text={errorText(failure, localize)} action={{ label: localize('Hoàn thiện hồ sơ', 'Complete profile'), onPress: () => onGateAction('complete_profile') }} />
      </View>
    );
  }

  const header = (
    <View>
      {top}
      {gateNotice}
    </View>
  );

  return (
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
          ? <Text style={styles.empty}>{localize('Đang tải…', 'Loading…')}</Text>
          : status === 'error'
            ? (
              <View>
                <Notice tone="danger" text={errorText(failure, localize)} />
                <PrimaryButton label={localize('Thử lại', 'Try again')} onPress={refresh} />
              </View>
            )
            : <Text style={styles.empty}>{localize('Chưa có bài nào trong mục này.', 'No posts here yet.')}</Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  title: { color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  subtitle: { color: horizonColors.muted, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, marginTop: community.space6, marginBottom: community.space14 },
  segment: { flexDirection: 'row', gap: community.space8, marginBottom: community.space10 },
  topics: { gap: community.space8, paddingBottom: community.space14 },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.contentPaddingTop, paddingBottom: community.space140 },
  blocked: { flex: 1, paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.contentPaddingTop },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space40 },
});
