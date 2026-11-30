import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';
import { GlassSurface, Icon, PressScale, useGlassAccessibility, usePressFeedback } from '@/features/shared';
import { findKaelPhaseEntry, kaelPhaseLabels } from './kael-phase';
import type { KaelPhase } from './kael-phase';
import { KaelShimmerText } from './kael-shimmer-text';
import { isKaelThinking } from './kael-thinking-row';

const metrics = horizonLayout.recentSession;
const colors = horizonColors.recentSession;

export type RecentSession = { id: string; title: string; preview: string; timeLabel: string; phase: KaelPhase | null; pinned: boolean };

export type SessionMenuTrigger = ComponentRef<typeof View> | null;

type Props = { session: RecentSession; active?: boolean; menuOpen?: boolean; onPress: () => void; onMore: (trigger: SessionMenuTrigger) => void; onTogglePin: () => void };

export function RecentSessionRow({ session, active = false, menuOpen = false, onPress, onMore, onTogglePin }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const busyText = useHorizonPalette().recentSession.busyText;
  const [hovered, setHovered] = useState(false);
  const release = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelRelease = () => {
    if (release.current !== null) clearTimeout(release.current);
    release.current = null;
  };
  const hoverIn = () => {
    cancelRelease();
    setHovered(true);
  };
  const hoverOut = () => {
    cancelRelease();
    release.current = setTimeout(() => setHovered(false), metrics.hoverRelease);
  };
  useEffect(() => cancelRelease, []);
  const [focused, setFocused] = useState(false);
  const revealed = active || hovered || focused || menuOpen;
  const moreFeedback = usePressFeedback(reduceMotion);
  const moreTrigger = useRef<ComponentRef<typeof View>>(null);
  const openMore = () => onMore(moreTrigger.current);
  const [reveal] = useState(() => new Animated.Value(revealed ? 1 : 0));
  useEffect(() => {
    const animation = Animated.timing(reveal, { toValue: revealed ? 1 : 0, duration: reduceMotion ? 0 : metrics.revealDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reveal, revealed, reduceMotion]);
  const busy = session.phase !== null && ['busy', 'normal'].includes(findKaelPhaseEntry(session.phase).tone);
  const thinking = session.phase !== null && isKaelThinking(session.phase);
  const subtitle = busy && session.phase ? kaelPhaseLabels[session.phase] : session.preview;
  return <Pressable accessible={false} focusable={false} onHoverIn={hoverIn} onHoverOut={hoverOut} style={[styles.row, active && styles.active]}>
    <PressScale wrapperStyle={styles.mainWrap} accessibilityRole="button" accessibilityLabel={`${session.title}, ${subtitle}, ${session.timeLabel}`} accessibilityState={{ selected: active }} onPress={onPress} onLongPress={openMore} style={styles.main}>
      <Text numberOfLines={1} style={styles.title}>{session.title}</Text>
      {thinking
        ? <Text numberOfLines={1} style={[styles.preview, styles.previewBusy]}><KaelShimmerText baseColor={busyText}>{subtitle}</KaelShimmerText></Text>
        : <Text numberOfLines={1} style={[styles.preview, busy && styles.previewBusy]}>{subtitle}</Text>}
    </PressScale>
    <Animated.View pointerEvents={revealed ? 'auto' : 'none'} style={[styles.actions, { opacity: reveal }]}>
      <PressScale accessibilityRole="button" accessibilityLabel={session.pinned ? `Bỏ ghim ${session.title}` : `Ghim ${session.title}`} accessibilityState={{ selected: session.pinned }} hitSlop={metrics.actionHitSlop} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onTogglePin} style={styles.action}>
        <Icon name="pin" size={metrics.actionIconSize} color={colors.actionIcon} strokeWidth={metrics.actionStroke} fill={session.pinned ? colors.actionIcon : undefined}/>
      </PressScale>
      <View ref={moreTrigger} collapsable={false}>
        <Animated.View style={{ transform: [{ scale: moreFeedback.scale }] }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Tùy chọn khác cho ${session.title}`} accessibilityState={{ expanded: menuOpen }} hitSlop={metrics.actionHitSlop} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPressIn={moreFeedback.pressIn} onPressOut={moreFeedback.pressOut} onPress={openMore} style={styles.action}>
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: menuOpen ? 1 : moreFeedback.press }]}>
              <GlassSurface variant="control" radius={metrics.actionSize / 2} interactive style={styles.moreGlass}/>
            </Animated.View>
            <Icon name="more" size={metrics.actionIconSize} color={colors.actionIcon}/>
          </Pressable>
        </Animated.View>
      </View>
    </Animated.View>
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { minHeight: metrics.rowMinHeight, flexDirection: 'row', alignItems: 'center', paddingHorizontal: metrics.rowPaddingHorizontal, marginHorizontal: -metrics.rowPaddingHorizontal, borderRadius: metrics.rowRadius },
  active: { backgroundColor: colors.activeFill },
  mainWrap: { flex: 1, minWidth: 0 },
  main: { minHeight: metrics.rowMinHeight, justifyContent: 'center' },
  title: { color: horizonColors.text, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  preview: { color: horizonColors.muted, fontSize: metrics.previewSize, marginTop: metrics.previewGap },
  previewBusy: { color: colors.busyText, fontWeight: metrics.busyWeight },
  actions: { flexDirection: 'row', alignItems: 'center' },
  action: { width: metrics.actionSize, height: metrics.actionSize, alignItems: 'center', justifyContent: 'center' },
  moreGlass: { flex: 1 },
});
