import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View, type ImageSourcePropType, type ViewProps } from 'react-native';
import { GuideTarget } from '@/features/onboarding';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassGlow, GlassSurface, nativeGlassAvailable, useGlassAccessibility, usePressFeedback } from '@/features/shared';
import { fluidTrackStyle } from './fluid-tabs';
import { useKaelTabLens, type LensStart } from './use-kael-tab-lens';

const metrics = horizonLayout.kaelTabBar;
const lens = horizonLayout.kaelTabLens;
const colors = horizonColors.kaelTabBar;

export type KaelNavTab = 'chat' | 'community' | 'me';

type Props = { active: KaelNavTab; onChat?: () => void; onCommunity: () => void; onMe: () => void };

type Tab = { id: KaelNavTab; image: ImageSourcePropType; label: string; onPress?: () => void };

const tabImages: Record<KaelNavTab, ImageSourcePropType> = {
  chat: require('../../../assets/tab-icons/chat.png'),
  community: require('../../../assets/tab-icons/community.png'),
  me: require('../../../assets/tab-icons/me.png'),
};

type Handoff = { start: LensStart; to: KaelNavTab; at: number };

const tabOrder: readonly KaelNavTab[] = ['chat', 'community', 'me'];
const handoffWindowMs = 1500;
let pendingHandoff: Handoff | null = null;

function handedStart(to: KaelNavTab): LensStart | null {
  const handoff = pendingHandoff;
  if (!handoff || handoff.to !== to || Date.now() - handoff.at > handoffWindowMs) return null;
  return handoff.start;
}

export function handOffKaelTab(from: KaelNavTab, to: KaelNavTab, start: LensStart = { position: tabOrder.indexOf(from), velocity: 0 }) {
  pendingHandoff = { start, to, at: Date.now() };
}

function near(lead: Animated.Value, position: number, resting: number, under: number) {
  return lead.interpolate({ inputRange: [position - 1, position, position + 1], outputRange: [resting, under, resting], extrapolate: 'clamp' });
}

type ItemProps = { tab: Tab; selected: boolean; lead: Animated.Value; position: number; reduceMotion: boolean; slot: ViewProps; onPress: () => void; onTouch: () => void; onLetGo: () => void };

function KaelTabItem({ tab, selected, lead, position, reduceMotion, slot, onPress, onTouch, onLetGo }: ItemProps) {
  const feedback = usePressFeedback(reduceMotion);
  const magnified = near(lead, position, 1, lens.magnify);
  const target = <Pressable
    accessibilityRole="tab"
    accessibilityLabel={tab.label}
    accessibilityState={{ selected }}
    hitSlop={{ top: metrics.hitSlopY, bottom: metrics.hitSlopY, left: metrics.hitSlopX, right: metrics.hitSlopX }}
    onPress={onPress}
    onPressIn={() => { feedback.pressIn(); onTouch(); }}
    onPressOut={() => { feedback.pressOut(); onLetGo(); }}
    style={styles.item}
  >
    <Animated.Image source={tab.image} style={[styles.icon, { opacity: near(lead, position, metrics.idleOpacity, 1), transform: [{ scale: magnified }, { scale: feedback.scale }] }]} resizeMode="contain"/>
  </Pressable>;
  return <View {...slot}>{tab.id === 'me' ? <GuideTarget id="tab-me">{target}</GuideTarget> : target}</View>;
}

export function KaelTabBar({ active, onChat, onCommunity, onMe }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const tabs: readonly Tab[] = [
    { id: 'chat', image: tabImages.chat, label: localize('Trò chuyện', 'Chat'), onPress: onChat },
    { id: 'community', image: tabImages.community, label: localize('Cộng đồng', 'Community'), onPress: onCommunity },
    { id: 'me', image: tabImages.me, label: localize('Cá nhân', 'Me'), onPress: onMe },
  ];
  const index = tabOrder.indexOf(active);
  const [start] = useState<LensStart>(() => (reduceMotion ? null : handedStart(active)) ?? { position: index, velocity: 0 });
  const [center] = useState(() => ({ x: new Animated.Value(metrics.itemWidth * lens.center), y: new Animated.Value(metrics.itemHeight * lens.center) }));
  const open = (tab: Tab, from?: LensStart) => {
    if (tab.id !== active && tab.onPress) handOffKaelTab(active, tab.id, from);
    tab.onPress?.();
  };
  const { lead, press, transform, slotHandlers, raise, letGo } = useKaelTabLens({ index, count: tabs.length, reduceMotion, onLand: (next, from) => open(tabs[next]!, from) }, start);
  useEffect(() => { pendingHandoff = null; }, []);
  return <View testID="kael-tab-bar" style={styles.wrap}>
    <View testID="kael-tab-track" style={[styles.bar, fluidTrackStyle]}>
      <Animated.View testID="kael-tab-lens" pointerEvents="none" style={[styles.lens, { transform }]}>
        <GlassSurface variant="control" radius={metrics.itemRadius} style={styles.lensSurface}>
          {!nativeGlassAvailable() && <GlassGlow press={press} x={center.x} y={center.y}/>}
        </GlassSurface>
      </Animated.View>
      {tabs.map((tab, position) => <KaelTabItem key={tab.id} tab={tab} selected={tab.id === active} lead={lead} position={position} reduceMotion={reduceMotion} onPress={() => { if (tab.id !== active) void Haptics.selectionAsync(); open(tab); }} slot={slotHandlers(position)} onTouch={raise} onLetGo={letGo}/>)}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginTop: metrics.gapTop, marginBottom: metrics.gapBottom },
  bar: { flexDirection: 'row', alignItems: 'center', padding: metrics.padding },
  lens: { position: 'absolute', top: metrics.padding, left: metrics.padding, width: metrics.itemWidth, height: metrics.itemHeight },
  lensSurface: { width: metrics.itemWidth, height: metrics.itemHeight, boxShadow: colors.lensShadow },
  icon: { width: metrics.iconSize, height: metrics.iconSize },
  item: { width: metrics.itemWidth, height: metrics.itemHeight, borderRadius: metrics.itemRadius, alignItems: 'center', justifyContent: 'center' },
});
