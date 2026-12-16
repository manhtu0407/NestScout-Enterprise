import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassSurface, Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import type { IconName } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.kaelTabBar;
const colors = horizonColors.kaelTabBar;

export type KaelNavTab = 'chat' | 'community' | 'me';

type Props = { active: KaelNavTab; onChat?: () => void; onCommunity: () => void; onMe: () => void };

type Tab = { id: KaelNavTab; icon: IconName; label: string; onPress?: () => void };

export function KaelTabBar({ active, onChat, onCommunity, onMe }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const tabs: readonly Tab[] = [
    { id: 'chat', icon: 'chat', label: localize('Trò chuyện', 'Chat'), onPress: onChat },
    { id: 'community', icon: 'community', label: localize('Cộng đồng', 'Community'), onPress: onCommunity },
    { id: 'me', icon: 'user', label: localize('Cá nhân', 'Me'), onPress: onMe },
  ];
  const index = tabs.findIndex(tab => tab.id === active);
  const [lens] = useState(() => new Animated.Value(index));
  useEffect(() => {
    if (reduceMotion) {
      lens.setValue(index);
      return;
    }
    Animated.spring(lens, { toValue: index, useNativeDriver: nativeDriver, stiffness: metrics.lensStiffness, damping: metrics.lensDamping, mass: metrics.lensMass }).start();
  }, [index, lens, reduceMotion]);
  const translateX = lens.interpolate({ inputRange: tabs.map((_, position) => position), outputRange: tabs.map((_, position) => position * metrics.itemWidth) });
  return <View testID="kael-tab-bar" style={styles.wrap}>
    <View style={styles.bar}>
      <Animated.View pointerEvents="none" style={[styles.lens, { transform: [{ translateX }] }]}>
        <GlassSurface variant="control" radius={metrics.itemRadius} style={styles.lensSurface}/>
      </Animated.View>
      {tabs.map(tab => {
        const selected = tab.id === active;
        const tint = selected ? colors.active : colors.inactive;
        return <PressScale key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected }} onPress={tab.onPress} hitSlop={{ top: metrics.hitSlopY, bottom: metrics.hitSlopY, left: metrics.hitSlopX, right: metrics.hitSlopX }} style={styles.item}>
          <Icon name={tab.icon} size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={tint}/>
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
  item: { width: metrics.itemWidth, height: metrics.itemHeight, borderRadius: metrics.itemRadius, alignItems: 'center', justifyContent: 'center' },
});
