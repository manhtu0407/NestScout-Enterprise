import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';
import { Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.appMotion;
const idle = horizonColors.appMotion.heartIdle;
const filled = horizonColors.supportScreens.heartFilled;

type Props = {
  saved: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  iconSize: number;
  style?: StyleProp<ViewStyle>;
};

export function HeartGlyph({ saved, iconSize, idleColor = idle }: { saved: boolean; iconSize: number; idleColor?: ColorValue }) {
  const { reduceMotion } = useGlassAccessibility();
  const [fill] = useState(() => new Animated.Value(saved ? 1 : 0));
  const [pop] = useState(() => new Animated.Value(1));
  const previous = useRef(saved);

  useEffect(() => {
    if (previous.current === saved) return;
    previous.current = saved;
    if (reduceMotion) {
      fill.setValue(saved ? 1 : 0);
      return;
    }
    const swap = Animated.timing(fill, { toValue: saved ? 1 : 0, duration: metrics.heartSwapDuration, easing: Easing.inOut(Easing.ease), useNativeDriver: nativeDriver });
    const bounce = Animated.sequence([
      Animated.timing(pop, { toValue: saved ? metrics.heartPopScale : 1 / metrics.heartPopScale, duration: metrics.heartPopDuration, easing: Easing.out(Easing.ease), useNativeDriver: nativeDriver }),
      Animated.timing(pop, { toValue: 1, duration: metrics.heartSettleDuration, easing: Easing.inOut(Easing.ease), useNativeDriver: nativeDriver }),
    ]);
    const motion = Animated.parallel([swap, bounce]);
    motion.start();
    return () => {
      motion.stop();
      fill.setValue(saved ? 1 : 0);
      pop.setValue(1);
    };
  }, [saved, reduceMotion, fill, pop]);

  const outline = fill.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  return <Animated.View style={{ transform: [{ scale: pop }] }}>
    <Animated.View style={{ opacity: outline }}>
      <Icon name="heart" size={iconSize} color={idleColor}/>
    </Animated.View>
    <Animated.View pointerEvents="none" style={[styles.filled, { opacity: fill }]}>
      <Icon name="heart" size={iconSize} color={filled} fill={filled}/>
    </Animated.View>
  </Animated.View>;
}

export function HeartToggle({ saved, onPress, accessibilityLabel, iconSize, style }: Props) {
  return <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: saved }} onPress={onPress} style={style}>
    <HeartGlyph saved={saved} iconSize={iconSize}/>
  </PressScale>;
}

const styles = StyleSheet.create({
  filled: { position: 'absolute', top: 0, left: 0 },
});
