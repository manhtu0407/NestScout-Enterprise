import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { Icon, useGlassAccessibility } from '@/features/shared';
import type { IconName } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

export type BottomNavTabId = 'home' | 'activity' | 'services';

type TabItem = Readonly<{
  id: BottomNavTabId;
  label: string;
  icon: IconName;
}>;

const tabs: readonly TabItem[] = [
  { id: 'home', label: 'Trang chủ', icon: 'home' },
  { id: 'activity', label: 'Trò chuyện', icon: 'chat' },
  { id: 'services', label: 'Dịch vụ', icon: 'grid' },
];

const metrics = horizonLayout.bottomNav;
const colors = horizonColors.bottomNav;

function webGlassStyle(): ViewStyle | undefined {
  if (Platform.OS !== 'web') return undefined;
  return {
    backdropFilter: metrics.backdropFilter,
    WebkitBackdropFilter: metrics.backdropFilter,
    boxShadow: colors.barShadow,
  } as ViewStyle;
}

function webPillShadow(): ViewStyle | undefined {
  if (Platform.OS !== 'web') return undefined;
  return { boxShadow: colors.pillShadow } as ViewStyle;
}

type Props = {
  activeTab: BottomNavTabId;
  onSelectTab: (tab: BottomNavTabId) => void;
};

type TabButtonProps = {
  item: TabItem;
  active: boolean;
  reduceMotion: boolean;
  onPress: () => void;
  onLiftChange: (lifted: boolean) => void;
};

function TabButton({ item, active, reduceMotion, onPress, onLiftChange }: TabButtonProps) {
  const [scale] = useState(() => new Animated.Value(1));
  const tint = colors.tabs[item.id];

  const pressIn = () => {
    onLiftChange(true);
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    if (reduceMotion) return;
    Animated.timing(scale, {
      toValue: metrics.pressScale,
      duration: metrics.pressDuration,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  };

  const pressOut = () => {
    onLiftChange(false);
    if (reduceMotion) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue: 1,
      damping: metrics.springDamping,
      stiffness: metrics.springStiffness,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Pressable
      testID={`bottom-nav-tab-${item.id}`}
      accessibilityRole="tab"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onPressIn={pressIn}
      onPressOut={pressOut}
      style={styles.tabSlot}
    >
      <Animated.View style={[styles.tabContent, { transform: [{ scale }] }]}>
        <Icon
          name={item.icon}
          size={metrics.iconSize}
          strokeWidth={metrics.iconStroke}
          color={active ? tint.activeIcon : colors.inactiveIcon}
        />
      </Animated.View>
    </Pressable>
  );
}

/**
 * Centered floating iOS Liquid Glass bottom navigation bar with a transparent
 * frosted backdrop, spring-gliding lens pill, and subtle color-adaptive tint.
 */
export function BottomNavBar({ activeTab, onSelectTab }: Props) {
  const { reduceMotion, reduceTransparency } = useGlassAccessibility();
  const activeIndex = Math.max(0, tabs.findIndex(tab => tab.id === activeTab));
  const [pillX] = useState(() => new Animated.Value(activeIndex * metrics.tabWidth));
  const [pillLift] = useState(() => new Animated.Value(1));
  const [colorProgress] = useState(() => new Animated.Value(activeIndex));
  const mounted = useRef(false);

  useEffect(() => {
    const targetX = activeIndex * metrics.tabWidth;
    if (!mounted.current || reduceMotion) {
      pillX.setValue(targetX);
      colorProgress.setValue(activeIndex);
      mounted.current = true;
      return;
    }
    Animated.parallel([
      Animated.spring(pillX, {
        toValue: targetX,
        damping: metrics.springDamping,
        stiffness: metrics.springStiffness,
        useNativeDriver: true,
      }),
      Animated.timing(colorProgress, {
        toValue: activeIndex,
        duration: metrics.colorDuration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();
  }, [activeIndex, colorProgress, pillX, reduceMotion]);

  const handleLiftChange = (lifted: boolean) => {
    if (reduceMotion) return;
    Animated.spring(pillLift, {
      toValue: lifted ? metrics.liftScale : 1,
      damping: metrics.springDamping,
      stiffness: metrics.springStiffness,
      useNativeDriver: true,
    }).start();
  };

  const tintColor = colorProgress.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [
      colors.tabs.home.tintFill,
      colors.tabs.activity.tintFill,
      colors.tabs.services.tintFill,
    ],
  });

  const pillColor = colorProgress.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [
      colors.tabs.home.pillFill,
      colors.tabs.activity.pillFill,
      colors.tabs.services.pillFill,
    ],
  });

  const trackContent = (
    <>
      <Animated.View pointerEvents="none" style={[styles.ambientTint, { backgroundColor: tintColor }]} />
      <View style={styles.track}>
        <Animated.View
          pointerEvents="none"
          testID="bottom-nav-active-pill"
          style={[styles.pillFrame, { transform: [{ translateX: pillX }, { scale: pillLift }] }]}
        >
          <Animated.View style={[styles.pillFill, webPillShadow(), { backgroundColor: pillColor }]} />
        </Animated.View>
        {tabs.map(tab => (
          <TabButton
            key={tab.id}
            item={tab}
            active={tab.id === activeTab}
            reduceMotion={reduceMotion}
            onPress={() => onSelectTab(tab.id)}
            onLiftChange={handleLiftChange}
          />
        ))}
      </View>
    </>
  );

  const useNativeGlass = !reduceTransparency && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

  return (
    <View testID="bottom-nav-bar" accessibilityRole="tablist" style={styles.container}>
      {useNativeGlass ? (
        <GlassView glassEffectStyle="clear" colorScheme="light" isInteractive style={styles.bar}>
          {trackContent}
        </GlassView>
      ) : (
        <View style={[styles.bar, !reduceTransparency && webGlassStyle()]}>
          {trackContent}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: metrics.marginTop,
    alignItems: 'center',
  },
  bar: {
    width: metrics.barWidth,
    height: metrics.barHeight,
    borderRadius: metrics.barRadius,
    borderCurve: 'continuous',
    borderWidth: metrics.barBorderWidth,
    borderColor: colors.barBorder,
    backgroundColor: colors.barSurface,
    padding: metrics.barPadding,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  ambientTint: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  track: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  pillFrame: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: metrics.tabWidth,
    height: metrics.pillHeight,
  },
  pillFill: {
    flex: 1,
    borderRadius: metrics.pillRadius,
    borderCurve: 'continuous',
    borderWidth: metrics.pillBorderWidth,
    borderColor: colors.pillBorder,
  },
  tabSlot: {
    width: metrics.tabWidth,
    height: metrics.pillHeight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
