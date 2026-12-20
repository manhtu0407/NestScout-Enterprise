import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.lockup;
const colors = horizonColors.lockup;

type Props = { label: string; replayKey: number };

export function NestScoutLockup({ label, replayKey }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const [reveal] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));

  useEffect(() => {
    if (reduceMotion) {
      reveal.setValue(1);
      return undefined;
    }
    reveal.setValue(0);
    const entering = Animated.timing(reveal, { toValue: 1, duration: metrics.revealDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: nativeDriver });
    entering.start();
    return () => entering.stop();
  }, [reveal, reduceMotion, replayKey]);

  const translateY = reveal.interpolate({ inputRange: [0, 1], outputRange: [metrics.revealOffset, 0] });
  return <View accessible accessibilityRole="header" accessibilityLabel={label} testID="nestscout-lockup">
    <Animated.Text testID="nestscout-wordmark" numberOfLines={1} style={[styles.wordmark, { opacity: reveal, transform: [{ translateY }] }]}>NestScout</Animated.Text>
  </View>;
}

const styles = StyleSheet.create({
  wordmark: { color: colors.wordmark, fontSize: metrics.wordmarkSize, lineHeight: metrics.wordmarkLineHeight, fontWeight: metrics.wordmarkWeight, letterSpacing: metrics.wordmarkTracking },
});
