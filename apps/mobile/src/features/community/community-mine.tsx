import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readMyPosts, type CommunityErrorCode } from './community-api';
import { ageOf, communityTopics, type CommunityPost, type CommunityStatus } from './community-model';
import { ageLabel } from './community-post-card';
import { Notice, ScreenHeader, errorCode, errorText, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

function statusLabel(status: CommunityStatus, localize: Localize): string {
  switch (status) {
    case 'pending': return localize('Đang kiểm duyệt', 'Under review');
    case 'published': return localize('Đã đăng', 'Published');
    case 'rejected': return localize('Chưa được đăng', 'Not published');
    case 'held': return localize('Đang chờ duyệt', 'Awaiting review');
    case 'removed': return localize('Đã gỡ', 'Removed');
  }
}

export function MyPosts({ userId, localize, onBack, onOpenPost }: {
  userId: string;
  localize: Localize;
  onBack: () => void;
  onOpenPost: (post: CommunityPost) => void;
}) {
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [failure, setFailure] = useState<CommunityErrorCode | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const controller = new AbortController();
    readMyPosts(userId, controller.signal)
      .then(loaded => {
        setPosts(loaded);
        setStatus('ready');
      })
      .catch(caught => {
        if (controller.signal.aborted) return;
        setFailure(errorCode(caught));
        setStatus('error');
      });
    return () => controller.abort();
  }, [userId]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={localize('Bài của tôi', 'My posts')} onBack={onBack} />
      <FlatList
        data={posts}
        keyExtractor={post => post.id}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          status === 'loading'
            ? <Text style={styles.empty}>{localize('Đang tải…', 'Loading…')}</Text>
            : status === 'error'
              ? <Notice tone="danger" text={errorText(failure, localize)} />
              : <Text style={styles.empty}>{localize('Bạn chưa có bài viết nào.', 'You have no posts yet.')}</Text>
        }
        renderItem={({ item }) => {
          const topic = communityTopics.find(entry => entry.id === item.topic);
          return (
            <PressScale accessibilityRole="button" accessibilityLabel={item.body} onPress={() => onOpenPost(item)} style={styles.row}>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTopic}>{topic ? localize(topic.vi, topic.en) : item.topic}</Text>
                <Text style={styles.rowBody} numberOfLines={2}>{item.body}</Text>
                <Text style={styles.rowMeta}>{`${statusLabel(item.status, localize)} · ${ageLabel(ageOf(item.createdAt, now), localize)}`}</Text>
              </View>
            </PressScale>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingBottom: community.space32, gap: community.space10 },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space40 },
  row: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14 },
  rowCopy: { gap: community.space4 },
  rowTopic: { color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  rowBody: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  rowMeta: { color: horizonColors.muted, fontSize: community.metaSize },
});
