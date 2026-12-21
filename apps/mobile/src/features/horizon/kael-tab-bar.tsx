import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassSurface, PressScale, useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.kaelTabBar;
const colors = horizonColors.kaelTabBar;

export type KaelNavTab = 'chat' | 'community' | 'me';

type Props = { active: KaelNavTab; onChat?: () => void; onCommunity: () => void; onMe: () => void };

type Tab = { id: KaelNavTab; image: ImageSourcePropType; label: string; onPress?: () => void };

const tabImages: Record<KaelNavTab, ImageSourcePropType> = {
  chat: require('../../../assets/tab-icons/chat.png'),
  community: require('../../../assets/tab-icons/community.png'),
  me: require('../../../assets/tab-icons/me.png'),
};

type Handoff = { from: KaelNavTab; to: KaelNavTab; at: number };

const handoffWindowMs = 1500;
let pendingHandoff: Handoff | null = null;

function handoffOrigin(to: KaelNavTab): KaelNavTab | null {
  const handoff = pendingHandoff;
  if (!handoff || handoff.to !== to || Date.now() - handoff.at > handoffWindowMs) return null;
  return handoff.from;
}

function litAt(lens: Animated.Value, position: number) {
  return lens.interpolate({ inputRange: [position - 1, position, position + 1], outputRange: [metrics.idleOpacity, 1, metrics.idleOpacity], extrapolate: 'clamp' });
}

export function handOffKaelTab(from: KaelNavTab, to: KaelNavTab) {
  pendingHandoff = { from, to, at: Date.now() };
}

export function KaelTabBar({ active, onChat, onCommunity, onMe }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const tabs: readonly Tab[] = [
    { id: 'chat', image: tabImages.chat, label: localize('Trò chuyện', 'Chat'), onPress: onChat },
    { id: 'community', image: tabImages.community, label: localize('Cộng đồng', 'Community'), onPress: onCommunity },
    { id: 'me', image: tabImages.me, label: localize('Cá nhân', 'Me'), onPress: onMe },
  ];
  const index = tabs.findIndex(tab => tab.id === active);
  const [lens] = useState(() => {
    const origin = reduceMotion ? null : handoffOrigin(active);
    return new Animated.Value(origin ? tabs.findIndex(tab => tab.id === origin) : index);
  });
  useEffect(() => {
    pendingHandoff = null;
    return () => lens.stopAnimation();
  }, [lens]);
  useEffect(() => {
    if (reduceMotion) {
      lens.setValue(index);
      return;
    }
    Animated.spring(lens, { toValue: index, useNativeDriver: nativeDriver, stiffness: metrics.lensStiffness, damping: metrics.lensDamping, mass: metrics.lensMass }).start();
  }, [index, lens, reduceMotion]);
  const translateX = lens.interpolate({ inputRange: tabs.map((_, position) => position), outputRange: tabs.map((_, position) => position * metrics.itemWidth) });
  const press = (tab: Tab) => {
    if (tab.id !== active && tab.onPress) handOffKaelTab(active, tab.id);
    tab.onPress?.();
  };
  return <View testID="kael-tab-bar" style={styles.wrap}>
    <View style={styles.bar}>
      <Animated.View pointerEvents="none" style={[styles.lens, { transform: [{ translateX }] }]}>
        <GlassSurface variant="control" radius={metrics.itemRadius} style={styles.lensSurface}/>
      </Animated.View>
      {tabs.map((tab, position) => {
        const selected = tab.id === active;
        const opacity = litAt(lens, position);
        return <PressScale key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected }} onPress={() => press(tab)} hitSlop={{ top: metrics.hitSlopY, bottom: metrics.hitSlopY, left: metrics.hitSlopX, right: metrics.hitSlopX }} style={styles.item}>
          <Animated.Image source={tab.image} style={[styles.icon, { opacity }]} resizeMode="contain"/>
        </PressScale>;
      })}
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
