import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readMyPostHistory, type CommunityErrorCode } from './community-api';
import { ageOf, historySteps, topicName, type CommunityDecision, type CommunityPostHistory, type HistoryStep } from './community-model';
import { ageLabel } from './community-post-card';
import { Notice, PrimaryButton, ScreenHeader, StatusPill, errorCode, errorText, reasonCopy, statusReason, type Localize } from './community-ui';
import { CommunityBody } from './community-sticker';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

function decidedByLabel(source: CommunityDecision['decidedBy'], localize: Localize): string {
  switch (source) {
    case 'rule':
    case 'ai': return localize('Kiểm duyệt tự động', 'Automatic review');
    case 'operator': return localize('Quản trị viên', 'Moderator');
    case 'system': return localize('Hệ thống', 'System');
    case 'timeout': return localize('Hết thời gian chờ', 'Review timed out');
  }
}

function verdictTitle(verdict: CommunityDecision['verdict'], localize: Localize): string {
  switch (verdict) {
    case 'publish': return localize('Đã đăng', 'Published');
    case 'reject': return localize('Chưa được đăng', 'Not published');
    case 'held': return localize('Chờ quản trị viên xem xét', 'Waiting for a moderator');
  }
}

function stepCopy(step: HistoryStep, now: number, localize: Localize): { title: string; meta: string | null; detail: string | null } {
  switch (step.kind) {
    case 'submitted':
      return { title: localize('Đã gửi bài', 'Post submitted'), meta: ageLabel(ageOf(step.at, now), localize), detail: null };
    case 'reviewing':
      return {
        title: localize('Đang kiểm duyệt', 'Under review'),
        meta: null,
        detail: localize('Bài chưa hiển thị với người khác cho tới khi kiểm duyệt xong.', 'Others will not see the post until the review is finished.'),
      };
    case 'decision':
      return {
        title: verdictTitle(step.decision.verdict, localize),
        meta: `${ageLabel(ageOf(step.decision.createdAt, now), localize)} · ${decidedByLabel(step.decision.decidedBy, localize)}`,
        detail: reasonCopy(step.decision.reasonCode, localize),
      };
  }
}

export function MyPostHistory({ userId, postId, localize, onBack, onOpenPost, onDelete }: {
  userId: string;
  postId: string;
  localize: Localize;
  onBack: () => void;
  onOpenPost: (postId: string) => void;
  onDelete: (postId: string) => void;
}) {
  const [history, setHistory] = useState<CommunityPostHistory | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [failure, setFailure] = useState<CommunityErrorCode | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const controller = new AbortController();
    readMyPostHistory(userId, postId, controller.signal)
      .then(loaded => {
        if (loaded === null) {
          setStatus('missing');
          return;
        }
        setHistory(loaded);
        setStatus('ready');
      })
      .catch(caught => {
        if (controller.signal.aborted) return;
        setFailure(errorCode(caught));
        setStatus('error');
      });
    return () => controller.abort();
  }, [userId, postId]);

  const title = localize('Lịch sử bài viết', 'Post history');

  if (status !== 'ready' || history === null) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={title} onBack={onBack} />
        <View style={styles.padded}>
          {status === 'loading' ? <Text style={styles.muted}>{localize('Đang tải…', 'Loading…')}</Text> : null}
          {status === 'missing' ? <Notice text={localize('Không tìm thấy bài viết này.', 'This post could not be found.')} /> : null}
          {status === 'error' ? <Notice tone="danger" text={errorText(failure, localize)} /> : null}
        </View>
      </SafeAreaView>
    );
  }

  const { post } = history;
  const reason = statusReason(post.status, post.reasonCode, localize);
  const steps = historySteps(history);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={title} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.summary}>
          <View style={styles.summaryHead}>
            <Text style={styles.topic}>{topicName(post.topic, post.topicLabel, localize)}</Text>
            <StatusPill status={post.status} localize={localize} />
          </View>
          <CommunityBody body={post.body} localize={localize} style={styles.body} numberOfLines={4} />
          {reason ? <Text style={styles.reason}>{reason}</Text> : null}
          <PrimaryButton label={localize('Xem bài viết', 'View post')} onPress={() => onOpenPost(post.id)} />
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Xoá bài', 'Delete post')} onPress={() => onDelete(post.id)} style={styles.remove}>
            <Text style={styles.removeLabel}>{localize('Xoá bài', 'Delete post')}</Text>
          </PressScale>
        </View>
        <Text style={styles.sectionTitle}>{localize('Diễn biến', 'Timeline')}</Text>
        {steps.map((step, index) => {
          const copy = stepCopy(step, now, localize);
          return (
            <View key={`${step.kind}-${index}`} style={styles.step}>
              <View style={styles.rail}>
                <View style={styles.dot} />
                {index < steps.length - 1 ? <View style={styles.connector} /> : null}
              </View>
              <View style={styles.stepCopy}>
                <Text style={styles.stepTitle}>{copy.title}</Text>
                {copy.meta ? <Text style={styles.stepMeta}>{copy.meta}</Text> : null}
                {copy.detail ? <Text style={styles.stepDetail}>{copy.detail}</Text> : null}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  padded: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space16 },
  muted: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space12, paddingBottom: community.space32, gap: community.space12 },
  summary: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, gap: community.space10 },
  summaryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: community.space8 },
  topic: { flexShrink: 1, color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  body: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  reason: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  remove: { minHeight: community.size44, alignItems: 'center', justifyContent: 'center' },
  removeLabel: { color: colors.danger, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  sectionTitle: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight, marginTop: community.space8 },
  step: { flexDirection: 'row', gap: community.space12 },
  rail: { width: community.size22, alignItems: 'center' },
  dot: { width: community.timelineDot, height: community.timelineDot, borderRadius: community.timelineDotRadius, marginTop: community.space6, backgroundColor: colors.unreadIcon },
  connector: { flex: 1, width: community.railWidth, marginTop: community.space4, borderRadius: community.railWidth, backgroundColor: colors.separator },
  stepCopy: { flex: 1, minWidth: community.size0, gap: community.space4, paddingBottom: community.space16 },
  stepTitle: { color: horizonColors.text, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  stepMeta: { color: horizonColors.muted, fontSize: community.metaSize },
  stepDetail: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
});
