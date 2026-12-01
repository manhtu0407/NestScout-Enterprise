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
  return <View accessibilityLiveRegion="polite">
    <Text style={styles.emptyText}>Chưa tải được danh sách cuộc trò chuyện.</Text>
    {onRetry && <Pressable accessibilityRole="button" accessibilityLabel="Thử tải lại danh sách cuộc trò chuyện" onPress={onRetry} style={styles.retry}><Text style={styles.retryLabel}>Thử lại</Text></Pressable>}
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

function emptyCopy(archivedView: boolean, searching: boolean): string {
  if (archivedView) return 'Chưa có cuộc trò chuyện nào được lưu trữ.';
  return searching ? 'Không có cuộc trò chuyện nào khớp với tên bạn tìm.' : 'Chưa có cuộc trò chuyện nào. Gửi tin nhắn đầu tiên để bắt đầu.';
}

export function RecentSessions({ sessions, status, loading = false, archivedView, searching, activeId, menuOpenId, onOpen, onMore, renderSession, onToggleArchivedView, onRetry }: Props) {
  const pinned = archivedView ? [] : sessions.filter(session => session.pinned);
  const listed = archivedView ? sessions : sessions.filter(session => !session.pinned);
  return <View style={styles.group}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>{archivedView ? 'Lưu trữ' : 'Gần đây'}</Text>
      {onToggleArchivedView && <Pressable accessibilityRole="button" accessibilityState={{ selected: archivedView }} accessibilityLabel={archivedView ? 'Quay lại cuộc trò chuyện gần đây' : 'Xem cuộc trò chuyện đã lưu trữ'} onPress={onToggleArchivedView} style={styles.archiveToggle}><Icon name={archivedView ? 'back' : 'archive'} size={horizonLayout.supportScreens.searchIconSize} color={horizonColors.supportScreens.searchIcon}/></Pressable>}
    </View>
    {pinned.length > 0 && <PinnedShuffle sessions={pinned} activeId={activeId} menuOpenId={menuOpenId} onOpen={onOpen} onMore={onMore}/>}
    <SkeletonReveal loading={loading || (status === 'loading' && sessions.length === 0)} skeleton={<RecentSkeleton label="Đang tải cuộc trò chuyện gần đây"/>}>
      {status === 'error'
        ? <SessionsError onRetry={onRetry}/>
        : listed.length === 0 && pinned.length === 0
          ? <SessionsEmpty>{emptyCopy(archivedView, searching)}</SessionsEmpty>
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
