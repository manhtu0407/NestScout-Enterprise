import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readMyPosts, type CommunityErrorCode } from './community-api';
import { bodySummary, ageOf, topicName, type CommunityPost } from './community-model';
import { ageLabel } from './community-post-card';
import { Notice, ScreenHeader, StatusPill, errorCode, errorText, statusLabel, statusReason, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export function MyPosts({ userId, localize, onBack, onOpenHistory }: {
  userId: string;
  localize: Localize;
  onBack: () => void;
  onOpenHistory: (post: CommunityPost) => void;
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
          const reason = statusReason(item.status, item.reasonCode, localize);
          return (
            <PressScale accessibilityRole="button" accessibilityLabel={`${statusLabel(item.status, localize)}: ${bodySummary(item.body, localize)}`} onPress={() => onOpenHistory(item)} style={styles.row}>
              <View style={styles.rowHead}>
                <Text style={styles.rowTopic}>{topicName(item.topic, item.topicLabel, localize)}</Text>
                <StatusPill status={item.status} localize={localize} />
              </View>
              <Text style={styles.rowBody} numberOfLines={2}>{bodySummary(item.body, localize)}</Text>
              {reason ? <Text style={styles.rowReason} numberOfLines={2}>{reason}</Text> : null}
              <Text style={styles.rowMeta}>{ageLabel(ageOf(item.createdAt, now), localize)}</Text>
            </PressScale>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space12, paddingBottom: community.space32, gap: community.space10 },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space40 },
  row: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, gap: community.space8 },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: community.space8 },
  rowTopic: { flexShrink: 1, color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  rowBody: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  rowReason: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  rowMeta: { color: horizonColors.muted, fontSize: community.metaSize },
});
