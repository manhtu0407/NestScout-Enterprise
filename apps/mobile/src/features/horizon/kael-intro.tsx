import { useEffect, useId, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useLocalizedCopy } from '@/lib/preferences-provider';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { useHorizonPalette } from '@/theme/palette';

import { introLayout } from './kael-intro-layout';

const metrics = horizonLayout.kaelIntro;
const enterEasing = Easing.bezier(0.23, 1, 0.32, 1);

type Props = {
  progress: Animated.Value;
  stageHeight: number;
  footerHeight: number;
  interactive: boolean;
  reduceMotion: boolean;
  onEnter: () => void;
};

export function KaelIntro({ progress, stageHeight, footerHeight, interactive, reduceMotion, onEnter }: Props) {
  const localize = useLocalizedCopy();
  const { width } = useWindowDimensions();
  const palette = useHorizonPalette().kaelIntro;
  const gradientId = `kaelGlow${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [arrival] = useState(() => new Animated.Value(0));
  const measured = stageHeight > 0 && footerHeight > 0;

  useEffect(() => {
    if (!measured) return undefined;
    const entrance = Animated.timing(arrival, { toValue: 1, duration: metrics.enterDuration, easing: enterEasing, useNativeDriver: nativeDriver });
    entrance.start();
    return () => entrance.stop();
  }, [arrival, measured]);

  if (!measured) return null;
  const place = introLayout({ width, stageHeight, footerHeight });
  const glowSize = place.figureWidth * metrics.glowShare;
  const leaving = progress.interpolate({ inputRange: [0, metrics.exitBy, 1], outputRange: [1, 0, 0] });
  const glowScale = Animated.multiply(
    arrival.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 1 : metrics.glowFrom, 1] }),
    progress.interpolate({ inputRange: [0, 1], outputRange: [1, reduceMotion ? 1 : metrics.glowExit] }),
  );

  return <Animated.View testID="kael-intro" pointerEvents={interactive ? 'auto' : 'none'} accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'} aria-hidden={!interactive} style={[styles.layer, { bottom: footerHeight }]}>
    <Animated.View pointerEvents="none" style={[styles.glow, {
      width: glowSize, height: glowSize, left: (width - glowSize) * metrics.half, bottom: place.figureBottom - footerHeight + (place.figureHeight - glowSize) * metrics.half,
      opacity: Animated.multiply(arrival, leaving), transform: [{ scale: glowScale }],
    }]}>
      <Svg width={glowSize} height={glowSize}>
        <Defs>
          <RadialGradient id={gradientId} cx="50%" cy="50%" r="50%">
            <Stop offset={0} stopColor={palette.glow} stopOpacity={1}/>
            <Stop offset={metrics.glowCore} stopColor={palette.glow} stopOpacity={metrics.glowCore}/>
            <Stop offset={1} stopColor={palette.glow} stopOpacity={0}/>
          </RadialGradient>
        </Defs>
        <Rect width={glowSize} height={glowSize} fill={`url(#${gradientId})`}/>
      </Svg>
    </Animated.View>
    <Pressable accessibilityRole="button" accessibilityLabel={localize('Vào trò chuyện với Kael', 'Start chatting with Kael')} onPress={onEnter} style={StyleSheet.absoluteFill}/>
  </Animated.View>;
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, right: 0, left: 0, overflow: 'hidden' },
  glow: { position: 'absolute' },
});
