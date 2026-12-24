import { useEffect, useId, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useLocalizedCopy } from '@/lib/preferences-provider';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';

import { introLayout, introTitleSize } from './kael-intro-layout';

const metrics = horizonLayout.kaelIntro;
const companion = horizonLayout.kaelCompanion;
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
  const { width, fontScale } = useWindowDimensions();
  const palette = useHorizonPalette().kaelIntro;
  const gradientId = `kaelGlow${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [entrances] = useState(() => Array.from({ length: metrics.titleLines + 1 }, () => new Animated.Value(0)));
  const measured = stageHeight > 0 && footerHeight > 0;

  useEffect(() => {
    if (!measured) return undefined;
    const entrance = Animated.stagger(metrics.enterStagger, entrances.map(value => Animated.timing(value, { toValue: 1, duration: metrics.enterDuration, easing: enterEasing, useNativeDriver: nativeDriver })));
    entrance.start();
    return () => entrance.stop();
  }, [entrances, measured]);

  if (!measured) return null;
  const place = introLayout({ width, stageHeight, footerHeight, fontScale });
  const glowSize = place.figureWidth * metrics.glowShare;
  const leaving = progress.interpolate({ inputRange: [0, metrics.exitBy, 1], outputRange: [1, 0, 0] });
  const lifted = progress.interpolate({ inputRange: [0, 1], outputRange: [0, reduceMotion ? 0 : metrics.titleExit] });
  const glowScale = Animated.multiply(
    entrances[0]!.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 1 : metrics.glowFrom, 1] }),
    progress.interpolate({ inputRange: [0, 1], outputRange: [1, reduceMotion ? 1 : metrics.glowExit] }),
  );
  const lines = localize('Hôm nay bạn cần\nKael giúp gì?', 'What can Kael\nhelp you with today?').split('\n');

  return <Animated.View testID="kael-intro" pointerEvents={interactive ? 'auto' : 'none'} accessibilityElementsHidden={!interactive} importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'} aria-hidden={!interactive} style={[styles.layer, { bottom: footerHeight }]}>
    <Animated.View pointerEvents="none" style={[styles.glow, {
      width: glowSize, height: glowSize, left: (width - glowSize) * metrics.half, bottom: place.figureBottom - footerHeight + (place.figureHeight - glowSize) * metrics.half,
      opacity: Animated.multiply(entrances[0]!, leaving), transform: [{ scale: glowScale }],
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
    <Pressable accessibilityRole="button" accessibilityLabel={lines.join(' ')} accessibilityHint={localize('Chạm để vào trò chuyện', 'Tap to start chatting')} onPress={onEnter} style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.title, { bottom: place.titleBottom - footerHeight, opacity: leaving, transform: [{ translateY: lifted }] }]}>
        {lines.map((line, index) => {
          const entrance = entrances[index + 1]!;
          return <Animated.Text key={line} maxFontSizeMultiplier={metrics.titleFontScale} style={[styles.titleText, introTitleSize(width), {
            opacity: entrance,
            transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : metrics.titleRise, 0] }) }],
          }]}>{line}</Animated.Text>;
        })}
      </Animated.View>
    </Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, right: 0, left: 0, overflow: 'hidden' },
  glow: { position: 'absolute' },
  title: { position: 'absolute', left: metrics.titleInset, right: metrics.titleInset },
  titleText: { textAlign: 'center', fontWeight: companion.introTaglineWeight, color: horizonColors.kaelIntro.title },
});
