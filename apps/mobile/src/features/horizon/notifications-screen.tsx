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
import { SupportCard, SupportEmpty, SupportRow, SupportSection, SupportShell } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Props = { items?: readonly NotificationItem[]; onBack: () => void; onMarkRead?: (ids: readonly string[]) => Promise<void>; onOpenRequest?: (requestId: string) => void; onOpenTarget?: (target: string) => void };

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
  const renderRow = (item: NotificationItem) => (
    <GuideTarget key={item.id} id="notifications-list" active={item === first}>
    <SupportRow
      icon={item.icon}
      leading={<NotificationGlyph still look={lookFor(item.kind, item.body)} />}
      title={item.title}
      detail={`${item.body}\n${item.time}`}
      highlighted={isUnread(item)}
      onPress={() => {
        if (isUnread(item)) markRead([item.id]);
        openSignatureFrom(item);
        if (item.target && onOpenTarget) onOpenTarget(item.target);
        else if (item.requestId && onOpenRequest) onOpenRequest(item.requestId);
      }}
      trailing={isUnread(item) ? <View accessibilityLabel={localize("Chưa đọc", "Unread")} style={styles.dot} /> : <View style={styles.dotSpace} />}
    />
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
        <SupportEmpty icon="bell" title={localize("Chưa có thông báo", "No notifications yet")} body={localize("Báo giá, lịch hẹn và cập nhật từ Kael sẽ hiện ở đây.", "Quotes, appointments, and updates from Kael will appear here.")} />
      ) : (
        <>
          {today.length > 0 ? <SupportSection title={localize("Hôm nay", "Today")}><SupportCard>{today.map(renderRow)}</SupportCard></SupportSection> : null}
          {earlier.length > 0 ? <SupportSection title={localize("Trước đó", "Earlier")}><SupportCard>{earlier.map(renderRow)}</SupportCard></SupportSection> : null}
        </>
      )}
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  action: { minHeight: metrics.notificationActionHeight, paddingHorizontal: metrics.notificationActionPadding, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { color: colors.actionLabel, fontSize: metrics.notificationActionSize, fontWeight: metrics.notificationActionWeight },
  dot: { width: metrics.notificationDot, height: metrics.notificationDot, borderRadius: metrics.notificationDotRadius, backgroundColor: colors.unreadDot },
  failure: { color: colors.actionLabel, fontSize: metrics.notificationActionSize, paddingBottom: metrics.notificationActionPadding },
  dotSpace: { width: metrics.notificationDot, height: metrics.notificationDot },
});
