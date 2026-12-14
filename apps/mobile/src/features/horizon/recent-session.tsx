import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';
import { Icon } from '@/features/shared';
import { findKaelPhaseEntry, kaelPhaseLabels } from './kael-phase';
import type { KaelPhase } from './kael-phase';
import { KaelShimmerText } from './kael-shimmer-text';
import { isKaelThinking } from './kael-thinking-row';

const metrics = horizonLayout.recentSession;
const colors = horizonColors.recentSession;

export type RecentSession = { id: string; title: string; preview: string; timeLabel: string; phase: KaelPhase | null; pinned: boolean };

export type SessionMenuTrigger = ComponentRef<typeof View> | null;

function busyPhaseOf(session: RecentSession): KaelPhase | null {
  return session.phase !== null && ['busy', 'normal'].includes(findKaelPhaseEntry(session.phase).tone) ? session.phase : null;
}

function subtitleOf(session: RecentSession): string {
  const busy = busyPhaseOf(session);
  return busy === null ? session.preview : kaelPhaseLabels[busy];
}

function sessionLabel(session: RecentSession): string {
  const subtitle = subtitleOf(session);
  return [session.title, subtitle === session.title ? '' : subtitle, session.timeLabel].filter(Boolean).join(', ');
}

function SessionCopy({ session }: { session: RecentSession }) {
  const busyText = useHorizonPalette().recentSession.busyText;
  const thinking = session.phase !== null && isKaelThinking(session.phase);
  const subtitle = subtitleOf(session);
  const showSubtitle = busyPhaseOf(session) !== null || (!session.pinned && subtitle !== '' && subtitle !== session.title);
  return <>
    <Text numberOfLines={1} style={styles.title}>{session.title}</Text>
    {showSubtitle && (thinking
      ? <Text numberOfLines={1} style={[styles.preview, styles.previewBusy]}><KaelShimmerText baseColor={busyText}>{subtitle}</KaelShimmerText></Text>
      : <Text numberOfLines={1} style={[styles.preview, busyPhaseOf(session) !== null && styles.previewBusy]}>{subtitle}</Text>)}
  </>;
}

type Props = { session: RecentSession; active?: boolean; menuOpen?: boolean; onPress: () => void; onMore: (trigger: SessionMenuTrigger) => void };

export function RecentSessionRow({ session, active = false, menuOpen = false, onPress, onMore }: Props) {
  const localize = useLocalizedCopy();
  const [hovered, setHovered] = useState(false);
  const [rowFocused, setRowFocused] = useState(false);
  const [menuFocused, setMenuFocused] = useState(false);
  const revealed = hovered || rowFocused || menuFocused || menuOpen;
  const rowNode = useRef<ComponentRef<typeof View>>(null);
  const moreTrigger = useRef<ComponentRef<typeof View>>(null);
  const openMore = () => onMore(moreTrigger.current);
  const moreLabel = localize(`Tùy chọn khác cho ${session.title}`, `More options for ${session.title}`);
  const hideNativeMenu = Platform.OS !== 'web' && !revealed;
  const pointerOverRow = () => (rowNode.current as unknown as { matches?: (selector: string) => boolean } | null)?.matches?.(':hover') === true;
  return <Pressable ref={rowNode} testID="session-row" accessible={false} focusable={false} onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(pointerOverRow())}
    style={[styles.row, session.pinned && styles.compactRow, revealed && styles.hover, active && styles.active]}>
    <Pressable accessibilityRole="button" accessibilityLabel={sessionLabel(session)} accessibilityState={{ selected: active }}
      accessibilityActions={[{ name: 'showMenu', label: moreLabel }]}
      onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'showMenu') openMore(); }}
      onPress={onPress} onLongPress={openMore} onFocus={() => setRowFocused(true)} onBlur={() => setRowFocused(false)}
      style={[styles.main, session.pinned && styles.compactRow]}>
      <SessionCopy session={session}/>
    </Pressable>
    <View testID="session-options" ref={moreTrigger} collapsable={false} pointerEvents={revealed ? 'auto' : 'none'}
      accessibilityElementsHidden={hideNativeMenu} importantForAccessibility={hideNativeMenu ? 'no-hide-descendants' : 'auto'}
      style={!revealed && styles.hidden}>
      <Pressable accessibilityRole="button" accessibilityLabel={moreLabel} accessibilityState={{ expanded: menuOpen }}
        onFocus={() => setMenuFocused(true)} onBlur={() => setMenuFocused(false)} onPress={openMore}
        style={({ pressed }) => [styles.action, (pressed || menuFocused || menuOpen) && styles.hover]}>
        <Icon name="more" size={metrics.actionIconSize} color={colors.actionIcon}/>
      </Pressable>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { minHeight: metrics.rowMinHeight, flexDirection: 'row', alignItems: 'center', paddingHorizontal: metrics.rowPaddingHorizontal, marginHorizontal: -metrics.rowPaddingHorizontal, borderRadius: metrics.rowRadius },
  compactRow: { minHeight: metrics.pinnedRowMinHeight },
  hover: { backgroundColor: colors.hoverFill },
  active: { backgroundColor: colors.activeFill },
  main: { flex: 1, minWidth: 0, minHeight: metrics.rowMinHeight, justifyContent: 'center', borderRadius: metrics.rowRadius },
  title: { color: horizonColors.text, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  preview: { color: horizonColors.muted, fontSize: metrics.previewSize, marginTop: metrics.previewGap },
  previewBusy: { color: colors.busyText, fontWeight: metrics.busyWeight },
  hidden: { opacity: 0 },
  action: { width: metrics.actionSize, height: metrics.actionSize, borderRadius: metrics.rowRadius, alignItems: 'center', justifyContent: 'center' },
});
