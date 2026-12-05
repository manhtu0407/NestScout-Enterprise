import { useLocalizedCopy } from '@/lib/preferences-provider';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { PinnedShuffle } from './pinned-shuffle';
import type { RecentSession, SessionMenuTrigger } from './recent-session';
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
  activeId?: string;
  menuOpenId: string | null;
  onOpen: (id: string) => void;
  onMore: (id: string, trigger: SessionMenuTrigger) => void;
  renderSession: (session: RecentSession) => React.ReactNode;
  onToggleArchivedView?: () => void;
  onRetry?: () => void;
};

export function RecentSessions({ sessions, status, loading = false, archivedView, searching, activeId, menuOpenId, onOpen, onMore, renderSession, onToggleArchivedView, onRetry }: Props) {
  const localize = useLocalizedCopy();
  const pinned = archivedView ? [] : sessions.filter(session => session.pinned);
  const listed = archivedView ? sessions : sessions.filter(session => !session.pinned);
  const empty = archivedView
    ? localize('Chưa có cuộc trò chuyện nào được lưu trữ.', 'No archived conversations yet.')
    : searching
      ? localize('Không có cuộc trò chuyện nào khớp với tên bạn tìm.', 'No conversations match your search.')
      : localize('Chưa có cuộc trò chuyện nào. Gửi tin nhắn đầu tiên để bắt đầu.', 'No conversations yet. Send your first message to get started.');
  return <View style={styles.group}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{archivedView ? localize('Lưu trữ', "Archived") : localize('Gần đây', "Recent")}</Text>
      {onToggleArchivedView && <Pressable accessibilityRole="button" accessibilityState={{ selected: archivedView }} accessibilityLabel={archivedView ? localize('Quay lại cuộc trò chuyện gần đây', "Back to recent conversations") : localize('Xem cuộc trò chuyện đã lưu trữ', "View archived conversations")} onPress={onToggleArchivedView} style={styles.archiveToggle}><Icon name={archivedView ? 'back' : 'archive'} size={horizonLayout.supportScreens.searchIconSize} color={horizonColors.supportScreens.searchIcon}/></Pressable>}
    </View>
    {pinned.length > 0 && <PinnedShuffle sessions={pinned} activeId={activeId} menuOpenId={menuOpenId} onOpen={onOpen} onMore={onMore}/>}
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
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: metrics.rowPadding, marginBottom: metrics.groupTitleMarginBottom },
  title: { color: horizonColors.sidebarList.groupTitle, fontSize: metrics.groupTitleFontSize, fontWeight: metrics.groupTitleFontWeight, paddingHorizontal: metrics.rowPadding },
  archiveToggle: { width: horizonLayout.supportScreens.notificationActionHeight, height: horizonLayout.supportScreens.notificationActionHeight, alignItems: 'center', justifyContent: 'center' },
  retry: { minHeight: horizonLayout.supportScreens.notificationActionHeight, justifyContent: 'center', paddingHorizontal: metrics.rowPadding },
  retryLabel: { color: horizonColors.supportScreens.actionLabel, fontSize: horizonLayout.supportScreens.notificationActionSize, fontWeight: horizonLayout.supportScreens.notificationActionWeight },
  emptyText: { color: horizonColors.mutedSecondary, fontSize: horizonLayout.sidebar.searchTextFontSize, paddingHorizontal: metrics.rowPadding, paddingVertical: horizonLayout.sidebar.sectionTitlePaddingVertical },
});
