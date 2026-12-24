import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GuideTarget } from '@/features/onboarding';
import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { NotificationItem } from './content';
import { NotificationGlyph } from './notification-glyph';
import { lookFor } from './notification-look';
import { openSignatureFrom } from './signature-notice';
import { SupportCard, SupportEmpty, SupportSection, SupportShell } from './support-shell';

const metrics = horizonLayout.supportScreens;
const rowMetrics = horizonLayout.notificationRow;
const colors = horizonColors.supportScreens;

type Props = { items?: readonly NotificationItem[]; onBack: () => void; onMarkRead?: (ids: readonly string[]) => Promise<void>; onOpenRequest?: (requestId: string) => void; onOpenTarget?: (target: string) => void };

function NotificationRow({ item, unread, onPress }: { item: NotificationItem; unread: boolean; onPress: () => void }) {
  const localize = useLocalizedCopy();
  const state = unread ? `${localize('Chưa đọc', 'Unread')}, ` : '';
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={`${state}${item.title}, ${item.body}, ${item.time}`} onPress={onPress} style={styles.row}>
      <NotificationGlyph still look={lookFor(item.kind, item.body)} />
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, unread && styles.titleUnread]}>{item.title}</Text>
          <Text style={[styles.time, unread && styles.timeUnread]}>{item.time}</Text>
        </View>
        <Text style={styles.body}>{item.body}</Text>
      </View>
      {unread ? <View testID="notification-unread" style={styles.dot} /> : null}
    </PressScale>
  );
}

export function NotificationsScreen({ items = [], onBack, onMarkRead, onOpenRequest, onOpenTarget }: Props) {
  const localize = useLocalizedCopy();
  const [readIds, setReadIds] = useState<readonly string[]>([]);
  const [failed, setFailed] = useState(false);
  const markRead = (ids: readonly string[]) => {
    setReadIds(current => [...current, ...ids.filter(id => !current.includes(id))]);
    setFailed(false);
    if (onMarkRead) {
      onMarkRead(ids).catch(() => {
        setReadIds(current => current.filter(id => !ids.includes(id)));
        setFailed(true);
      });
    }
  };
  const isUnread = (item: NotificationItem) => item.unread && !readIds.includes(item.id);
  const unreadCount = items.filter(isUnread).length;
  const today = items.filter(item => item.today);
  const earlier = items.filter(item => !item.today);
  const first = today[0] ?? earlier[0];
  const open = (item: NotificationItem) => {
    if (isUnread(item)) markRead([item.id]);
    openSignatureFrom(item);
    if (item.target && onOpenTarget) onOpenTarget(item.target);
    else if (item.requestId && onOpenRequest) onOpenRequest(item.requestId);
  };
  const renderRow = (item: NotificationItem) => (
    <GuideTarget key={item.id} id="notifications-list" active={item === first}>
      <NotificationRow item={item} unread={isUnread(item)} onPress={() => open(item)} />
    </GuideTarget>
  );
  return (
    <SupportShell
      title={localize("Thông báo", "Notifications")}
      onBack={onBack}
      headerAction={
        unreadCount > 0 ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize("Đánh dấu tất cả là đã đọc", "Mark all as read")} onPress={() => markRead(items.filter(isUnread).map(item => item.id))} style={styles.action}>
            <Text style={styles.actionLabel}>{localize("Đọc tất cả", "Mark all as read")}</Text>
          </PressScale>
        ) : undefined
      }
    >
      {failed ? <Text accessibilityLiveRegion="polite" style={styles.failure}>{localize("Chưa đánh dấu được là đã đọc. Vui lòng thử lại.", "Could not mark notifications as read. Please try again.")}</Text> : null}
      {items.length === 0 ? (
        <SupportEmpty art="notice" title={localize("Chưa có thông báo", "No notifications yet")} body={localize("Tin mới cho bạn sẽ hiện ở đây.", "New updates will appear here.")} />
      ) : (
        <>
          {today.length > 0 ? <SupportSection title={localize("Hôm nay", "Today")}><SupportCard inset={rowMetrics.separatorInset}>{today.map(renderRow)}</SupportCard></SupportSection> : null}
          {earlier.length > 0 ? <SupportSection title={localize("Trước đó", "Earlier")}><SupportCard inset={rowMetrics.separatorInset}>{earlier.map(renderRow)}</SupportCard></SupportSection> : null}
        </>
      )}
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  action: { minHeight: metrics.notificationActionHeight, paddingHorizontal: metrics.notificationActionPadding, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { color: colors.actionLabel, fontSize: metrics.notificationActionSize, fontWeight: metrics.notificationActionWeight },
  failure: { color: colors.actionLabel, fontSize: metrics.notificationActionSize, paddingBottom: metrics.notificationActionPadding },
  row: { flexDirection: 'row', alignItems: 'center', gap: rowMetrics.gap, paddingHorizontal: rowMetrics.paddingHorizontal, paddingVertical: rowMetrics.paddingVertical },
  copy: { flex: 1, minWidth: 0, gap: rowMetrics.copyGap },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: rowMetrics.titleGap },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: rowMetrics.titleBasis, color: horizonColors.text, fontSize: rowMetrics.titleSize, lineHeight: rowMetrics.titleLine, fontWeight: rowMetrics.readWeight },
  titleUnread: { fontWeight: rowMetrics.unreadWeight },
  time: { color: horizonColors.muted, fontSize: rowMetrics.timeSize, lineHeight: rowMetrics.timeLine },
  timeUnread: { color: colors.actionLabel, fontWeight: rowMetrics.unreadWeight },
  body: { color: horizonColors.muted, fontSize: rowMetrics.bodySize, lineHeight: rowMetrics.bodyLine },
  dot: { alignSelf: 'flex-start', width: rowMetrics.dotSize, height: rowMetrics.dotSize, borderRadius: rowMetrics.dotRadius, marginTop: rowMetrics.dotTop, backgroundColor: colors.unreadDot },
});
