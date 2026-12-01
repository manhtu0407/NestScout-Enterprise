import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';

import { Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { SessionCopy, SessionMoreButton, sessionLabel } from './recent-session';
import type { RecentSession, SessionMenuTrigger } from './recent-session';
import { useContentSwap } from './use-content-swap';

const metrics = horizonLayout.pinnedShuffle;
const colors = horizonColors.pinnedShuffle;

type Props = {
  sessions: readonly RecentSession[];
  activeId?: string;
  menuOpenId: string | null;
  onOpen: (id: string) => void;
  onMore: (id: string, trigger: SessionMenuTrigger) => void;
};

export function PinnedShuffle({ sessions, activeId, menuOpenId, onOpen, onMore }: Props) {
  const [turnedTo, setTurnedTo] = useState<string | null>(null);
  const find = (id: string | null | undefined) => sessions.find(session => session.id === id);
  const current = find(turnedTo) ?? find(activeId) ?? sessions[0];
  const swap = useContentSwap(current?.id ?? '', metrics);
  if (!current) return null;
  const position = sessions.indexOf(current);
  const turn = () => {
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setTurnedTo(sessions[(position + 1) % sessions.length]!.id);
  };
  const active = current.id === activeId;
  return <View testID="pinned-shuffle" style={[styles.slot, active && styles.active]}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={styles.badge}>
      <Icon name="pin" size={metrics.badgeIconSize} strokeWidth={metrics.iconStroke} color={colors.badgeIcon} fill={colors.badgeIcon}/>
    </View>
    <Animated.View style={[styles.copy, swap]}>
      <PressScale wrapperStyle={styles.main} accessibilityRole="button" accessibilityLabel={sessionLabel(current)} accessibilityHint="Cuộc trò chuyện đã ghim" accessibilityState={{ selected: active }} onPress={() => onOpen(current.id)} onLongPress={() => onMore(current.id, null)} style={styles.main}>
        <SessionCopy session={current}/>
      </PressScale>
    </Animated.View>
    <SessionMoreButton title={current.title} open={menuOpenId === current.id} onPress={trigger => onMore(current.id, trigger)}/>
    {sessions.length > 1 && <PressScale accessibilityRole="button" accessibilityLabel={`Xem mục ghim tiếp theo, đang xem ${position + 1} trên ${sessions.length}`} hitSlop={metrics.turnHitSlop} onPress={turn} style={styles.turn}>
      <Icon name="chevronsUpDown" size={metrics.turnIconSize} strokeWidth={metrics.iconStroke} color={colors.turnIcon}/>
    </PressScale>}
  </View>;
}

const styles = StyleSheet.create({
  slot: { flexDirection: 'row', alignItems: 'center', gap: metrics.gap, minHeight: metrics.minHeight, padding: metrics.padding, marginHorizontal: -metrics.padding, marginBottom: metrics.marginBottom, borderRadius: metrics.radius, backgroundColor: colors.fill, overflow: 'hidden' },
  active: { backgroundColor: colors.activeFill },
  badge: { width: metrics.badgeSize, height: metrics.badgeSize, borderRadius: metrics.badgeRadius, backgroundColor: colors.badgeFill, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  main: { justifyContent: 'center', minHeight: metrics.badgeSize },
  turn: { width: metrics.turnSize, height: metrics.turnSize, borderRadius: metrics.turnRadius, backgroundColor: colors.turnFill, alignItems: 'center', justifyContent: 'center' },
});
