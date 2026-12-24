import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { clothSlices, sliceWidth, starPoints, type ClothSlice } from './flag-cloth';

const metrics = horizonLayout.signIn.flag;
const colors = horizonColors.signIn.flag;
const rightAngle = 90;
const gustSpacing = metrics.gustDuration / metrics.gustSlots;
const steepest = Math.atan(metrics.shadeSteepness) * 180 / Math.PI;

function sliceMotion(slice: ClothSlice, breeze: Animated.Value, gusts: readonly Animated.Value[]) {
  const sum = (part: 'rise' | 'tilt') => gusts.reduce<Animated.AnimatedAddition | Animated.AnimatedInterpolation<number>>(
    (total, gust) => Animated.add(total, gust.interpolate({ inputRange: slice.gust.inputRange, outputRange: slice.gust[part] })),
    breeze.interpolate({ inputRange: slice.breeze.inputRange, outputRange: slice.breeze[part] }),
  );
  const tilt = sum('tilt');
  return {
    transform: [
      { translateY: sum('rise') },
      { skewY: tilt.interpolate({ inputRange: [-rightAngle, rightAngle], outputRange: [`-${rightAngle}deg`, `${rightAngle}deg`] }) },
    ],
    shade: tilt.interpolate({ inputRange: [-steepest, steepest], outputRange: [0, metrics.shadeOpacity], extrapolate: 'clamp' }),
  };
}

type Props = { stirredBy: string };

export function VietnamFlag({ stirredBy }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const [{ breeze, gusts, slices }] = useState(() => {
    const wind = new Animated.Value(0);
    const puffs = Array.from({ length: metrics.gustSlots }, () => new Animated.Value(0));
    return { breeze: wind, gusts: puffs, slices: clothSlices.map(slice => ({ left: slice.left, ...sliceMotion(slice, wind, puffs) })) };
  });
  const lastStir = useRef(stirredBy);
  const nextGust = useRef(0);
  const lastGustAt = useRef(0);

  useEffect(() => {
    if (reduceMotion) return undefined;
    const loop = Animated.loop(Animated.timing(breeze, { toValue: 1, duration: metrics.breezeDuration, easing: Easing.linear, useNativeDriver: nativeDriver, isInteraction: false }));
    loop.start();
    return () => {
      loop.stop();
      [breeze, ...gusts].forEach(value => { value.stopAnimation(); value.setValue(0); });
    };
  }, [breeze, gusts, reduceMotion]);

  useEffect(() => {
    if (lastStir.current === stirredBy) return;
    lastStir.current = stirredBy;
    const gust = gusts[nextGust.current];
    const now = Date.now();
    if (reduceMotion || !gust || now - lastGustAt.current < gustSpacing) return;
    lastGustAt.current = now;
    nextGust.current = (nextGust.current + 1) % gusts.length;
    gust.setValue(0);
    Animated.timing(gust, { toValue: 1, duration: metrics.gustDuration, easing: Easing.linear, useNativeDriver: nativeDriver, isInteraction: false }).start();
  }, [gusts, reduceMotion, stirredBy]);

  return (
    <View testID="vietnam-flag" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={styles.flag}>
      {slices.map(({ left, transform, shade }, index) => (
        <Animated.View key={left} style={[styles.slice, index === 0 && styles.hoist, index === slices.length - 1 && styles.fly, { left, transform }]}>
          <Svg width={metrics.width} height={metrics.height} style={[styles.star, { left: -left }]}>
            <Polygon points={starPoints} fill={colors.star} />
          </Svg>
          <Animated.View style={[styles.shade, { opacity: shade }]} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flag: { width: metrics.width, height: metrics.height, borderRadius: metrics.radius, boxShadow: colors.shadow },
  slice: { position: 'absolute', top: 0, width: sliceWidth + metrics.overlap, height: metrics.height, overflow: 'hidden', backgroundColor: colors.field },
  hoist: { borderTopLeftRadius: metrics.radius, borderBottomLeftRadius: metrics.radius },
  fly: { width: sliceWidth, borderTopRightRadius: metrics.radius, borderBottomRightRadius: metrics.radius },
  star: { position: 'absolute', top: 0 },
  shade: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.shade },
});
