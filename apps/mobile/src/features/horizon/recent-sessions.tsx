import { useLocalizedCopy } from '@/lib/preferences-provider';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { RecentSession } from './recent-session';
import { archiveIconImage } from './sidebar-icon-assets';
import { SkeletonReveal } from './skeleton';
import { RecentSkeleton } from './skeleton-layouts';

export type SessionsStatus = 'idle' | 'loading' | 'ready' | 'error';

const metrics = horizonLayout.sidebarList;

export function SessionsError({ onRetry }: { onRetry?: () => void }) {
  const localize = useLocalizedCopy();
  return <View accessibilityLiveRegion="polite">
    <Text style={styles.emptyText}>{localize("Chưa tải được danh sách cuộc trò chuyện.", "Could not load conversations.")}</Text>
    {onRetry && <Pressable accessibilityRole="button" accessibilityLabel={localize("Thử tải lại danh sách cuộc trò chuyện", "Retry loading conversations")} onPress={onRetry} style={styles.retry}><Text style={styles.retryLabel}>{localize("Thử lại", "Try again")}</Text></Pressable>}
  </View>;
}

export function SessionsEmpty({ children }: { children: string }) {
  return <Text style={styles.emptyText}>{children}</Text>;
}

type Props = {
  sessions: readonly RecentSession[];
  status: SessionsStatus;
  loading?: boolean;
  archivedView: boolean;
  searching: boolean;
  renderSession: (session: RecentSession) => React.ReactNode;
  onToggleArchivedView?: () => void;
  onRetry?: () => void;
};

export function RecentSessions({ sessions, status, loading = false, archivedView, searching, renderSession, onToggleArchivedView, onRetry }: Props) {
  const localize = useLocalizedCopy();
  const pinned = archivedView ? [] : sessions.filter(session => session.pinned);
  const listed = archivedView ? sessions : sessions.filter(session => !session.pinned);
  const empty = archivedView
    ? localize('Chưa có cuộc trò chuyện nào được lưu trữ.', 'No archived conversations yet.')
    : searching
      ? localize('Không có cuộc trò chuyện nào khớp với tên bạn tìm.', 'No conversations match your search.')
      : localize('Chưa có cuộc trò chuyện nào. Gửi tin nhắn đầu tiên để bắt đầu.', 'No conversations yet. Send your first message to get started.');
  const showRecent = archivedView || listed.length > 0 || pinned.length === 0 || status === 'error';
  const archiveToggle = onToggleArchivedView && (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: archivedView }} accessibilityLabel={archivedView ? localize('Quay lại cuộc trò chuyện gần đây', 'Back to recent conversations') : localize('Xem cuộc trò chuyện đã lưu trữ', 'View archived conversations')} onPress={onToggleArchivedView} style={styles.archiveToggle}>
      {archivedView
        ? <Icon name="back" size={horizonLayout.supportScreens.searchIconSize} color={horizonColors.supportScreens.searchIcon}/>
        : <Image source={archiveIconImage} resizeMode="contain" style={styles.archiveIcon}/>}
    </Pressable>
  );
  return <View style={styles.group}>
    {pinned.length > 0 && <View style={styles.pinnedGroup}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, styles.pinnedTitle]}>{localize('Đã ghim', 'Pinned')}</Text>
        {!showRecent && archiveToggle}
      </View>
      <View testID="pinned-sessions" style={styles.pinnedList}>{pinned.map(renderSession)}</View>
    </View>}
    {showRecent && <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{archivedView ? localize('Lưu trữ', "Archived") : localize('Gần đây', "Recent")}</Text>
      {archiveToggle}
    </View>}
    <SkeletonReveal loading={loading || (status === 'loading' && sessions.length === 0)} skeleton={<RecentSkeleton label={localize("Đang tải cuộc trò chuyện gần đây", "Loading recent conversations")}/>}>
      {status === 'error'
        ? <SessionsError onRetry={onRetry}/>
        : listed.length === 0 && pinned.length === 0
          ? <SessionsEmpty>{empty}</SessionsEmpty>
          : listed.map(renderSession)}
    </SkeletonReveal>
  </View>;
}

const styles = StyleSheet.create({
  group: { marginTop: metrics.groupMarginTop },
  pinnedGroup: { marginBottom: horizonLayout.recentSession.pinnedGroupGap, gap: horizonLayout.recentSession.pinnedLabelGap },
  pinnedTitle: { color: horizonColors.recentSession.pinnedLabel },
  pinnedList: {
    backgroundColor: horizonColors.recentSession.pinnedFill,
    borderLeftColor: horizonColors.recentSession.pinnedRail,
    borderLeftWidth: horizonLayout.recentSession.pinnedRailWidth,
    borderRadius: horizonLayout.recentSession.rowRadius,
    paddingHorizontal: horizonLayout.recentSession.rowPaddingHorizontal,
    paddingVertical: horizonLayout.recentSession.pinnedPaddingVertical,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: metrics.rowPadding, marginBottom: metrics.groupTitleMarginBottom },
  title: { color: horizonColors.sidebarList.groupTitle, fontSize: metrics.groupTitleFontSize, fontWeight: metrics.groupTitleFontWeight, paddingHorizontal: metrics.rowPadding },
  archiveToggle: { width: horizonLayout.supportScreens.notificationActionHeight, height: horizonLayout.supportScreens.notificationActionHeight, alignItems: 'center', justifyContent: 'center' },
  archiveIcon: { width: horizonLayout.supportScreens.archiveIconSize, height: horizonLayout.supportScreens.archiveIconSize },
  retry: { minHeight: horizonLayout.supportScreens.notificationActionHeight, justifyContent: 'center', paddingHorizontal: metrics.rowPadding },
  retryLabel: { color: horizonColors.supportScreens.actionLabel, fontSize: horizonLayout.supportScreens.notificationActionSize, fontWeight: horizonLayout.supportScreens.notificationActionWeight },
  emptyText: { color: horizonColors.mutedSecondary, fontSize: horizonLayout.sidebar.searchTextFontSize, paddingHorizontal: metrics.rowPadding, paddingVertical: horizonLayout.sidebar.sectionTitlePaddingVertical },
});
