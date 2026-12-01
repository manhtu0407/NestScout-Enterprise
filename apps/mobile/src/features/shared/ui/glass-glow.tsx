import { useId } from 'react';
import { Animated, StyleSheet } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { horizonLayout } from '@/theme/layout';
import { useHorizonPalette } from '@/theme/palette';

const metrics = horizonLayout.glass.glow;

type Props = { press: Animated.Value; x: Animated.Value; y: Animated.Value };

export function GlassGlow({ press, x, y }: Props) {
  const colors = useHorizonPalette().liquid;
  const gradientId = `glassGlow${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return <Animated.View testID="glass-glow" pointerEvents="none" style={[styles.glow, { opacity: press, transform: [{ translateX: x }, { translateY: y }] }]}>
    <Svg width={metrics.size} height={metrics.size}>
      <Defs>
        <RadialGradient id={gradientId} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor={colors.glow} stopOpacity={metrics.centerOpacity}/>
          <Stop offset={metrics.edgeOffset} stopColor={colors.glow} stopOpacity={0}/>
        </RadialGradient>
      </Defs>
      <Rect width={metrics.size} height={metrics.size} fill={`url(#${gradientId})`}/>
    </Svg>
  </Animated.View>;
}

const styles = StyleSheet.create({
  glow: { position: 'absolute', top: metrics.offset, left: metrics.offset, width: metrics.size, height: metrics.size },
});
