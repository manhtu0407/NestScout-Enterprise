import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { readProfile, setFollow, type CommunityErrorCode } from './community-api';
import { AuthorAvatar } from './community-author-avatar';
import type { CommunityProfile } from './community-model';
import { authorLine } from './community-post-card';
import { Notice, PrimaryButton, ScreenHeader, errorCode, errorText, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export function AuthorProfile({ userId, localize, authorId, canWrite, onBack, onAskKael, onRequestBlock, onWriteBlocked }: {
  userId: string | null;
  localize: Localize;
  authorId: string;
  canWrite: boolean;
  onBack: () => void;
  onAskKael: (prompt: string) => void;
  onRequestBlock: (authorId: string) => void;
  onWriteBlocked: () => void;
}) {
  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [failure, setFailure] = useState<CommunityErrorCode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    readProfile(userId, authorId, controller.signal)
      .then(loaded => {
        setProfile(loaded);
        setStatus('ready');
      })
      .catch(caught => {
        if (controller.signal.aborted) return;
        setFailure(errorCode(caught));
        setStatus('error');
      });
    return () => controller.abort();
  }, [userId, authorId]);

  const toggleFollow = () => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    if (profile === null) return;
    const next = !profile.isFollowing;
    setProfile({ ...profile, isFollowing: next, followers: profile.followers + (next ? 1 : -1) });
    setFollow(userId, authorId, next, new AbortController().signal).catch(() => {
      setProfile(current => current && { ...current, isFollowing: !next, followers: current.followers + (next ? -1 : 1) });
      setNotice(localize('Không cập nhật được theo dõi. Thử lại.', 'Could not update following. Try again.'));
    });
  };

  const header = <ScreenHeader title={localize('Trang cá nhân', 'Profile')} onBack={onBack} />;

  if (status === 'loading') {
    return <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>{header}<Text style={styles.empty}>{localize('Đang tải…', 'Loading…')}</Text></SafeAreaView>;
  }
  if (status === 'error' || profile === null) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        {header}
        <View style={styles.padded}>
          <Notice tone="danger" text={status === 'error' ? errorText(failure, localize) : localize('Trang này không còn hiển thị.', 'This profile is no longer available.')} />
        </View>
      </SafeAreaView>
    );
  }

  const { author } = profile;
  const isWorker = author.role === 'worker';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {header}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <AuthorAvatar author={author} viewerId={userId} />
          <Text accessibilityRole="header" style={styles.name}>{author.displayName}</Text>
          <Text style={styles.meta}>{authorLine(author, localize)}</Text>
        </View>
        <View style={styles.stats}>
          <Stat label={localize('Bài viết', 'Posts')} value={profile.postCount} />
          <Stat label={localize('Người theo dõi', 'Followers')} value={profile.followers} />
          <Stat label={localize('Đang theo dõi', 'Following')} value={profile.following} />
        </View>
        {notice ? <Notice tone="danger" text={notice} /> : null}
        {!profile.isSelf && userId !== null ? (
          <PrimaryButton
            label={profile.isFollowing ? localize('Đang theo dõi', 'Following') : localize('Theo dõi', 'Follow')}
            onPress={toggleFollow}
          />
        ) : null}
        {isWorker && !profile.isSelf ? (
          <View style={styles.kael}>
            <Text style={styles.kaelCopy}>{localize('Cần thợ này? Kael sẽ hỗ trợ bạn đặt lịch, không cần nhắn tin trực tiếp.', 'Need this worker? Kael will help you book, without direct messages.')}</Text>
            <PrimaryButton
              label={localize('Nhờ Kael đặt lịch với thợ này', 'Ask Kael to book this worker')}
              onPress={() => (userId === null ? onWriteBlocked() : onAskKael(localize(`Tôi muốn đặt lịch với thợ ${author.displayName}${author.trade ? ` (${author.trade})` : ''} mà tôi thấy trong Cộng đồng.`, `I want to book the worker ${author.displayName}${author.trade ? ` (${author.trade})` : ''} I saw in the community.`)))}
            />
          </View>
        ) : null}
        {!profile.isSelf && userId !== null ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Chặn người này', 'Block this person')} onPress={() => onRequestBlock(authorId)} style={styles.block}>
            <Text style={styles.blockLabel}>{localize('Chặn người này', 'Block this person')}</Text>
          </PressScale>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{`${value}`}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingBottom: community.space32, gap: community.space16 },
  padded: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space16 },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space20 },
  hero: { alignItems: 'center', gap: community.space8, paddingVertical: community.space12 },
  name: { color: horizonColors.text, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  meta: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  stats: { flexDirection: 'row', borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14 },
  stat: { flex: 1, alignItems: 'center', gap: community.space2 },
  statValue: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: community.weightBold },
  statLabel: { color: horizonColors.muted, fontSize: community.metaSize },
  kael: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, gap: community.space12 },
  kaelCopy: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  block: { minHeight: community.size44, justifyContent: 'center', alignItems: 'center' },
  blockLabel: { color: colors.danger, fontSize: metrics.rowDetailSize, fontWeight: community.weightSemibold },
});
