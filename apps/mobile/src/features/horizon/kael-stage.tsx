import { useEffect, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { useGlassAccessibility } from '@/features/shared';
import { kaelExpressionImages, kaelPlushImage } from './kael-assets';
import { landingTransform, reactionTransform } from './kael-motion';
import type { KaelExpression } from './kael-phase';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.kaelCompanion;
const expressions = Object.keys(kaelExpressionImages) as KaelExpression[];

type Props = {
  progress: Animated.Value;
  landing: Animated.Value;
  reaction: Animated.Value;
  expression: KaelExpression | null;
  nod: boolean;
  seatHeight: number | null;
  stageHeight: number | null;
  navHeight: number;
  hidden?: boolean;
};

export function KaelStage({ progress, landing, reaction, expression, nod, seatHeight, stageHeight, navHeight, hidden = false }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const [presence] = useState(() => new Animated.Value(hidden ? 0 : 1));
  const introWidth = metrics.introKaelWidth;
  const introHeight = introWidth * metrics.plushAspectRatio;
  const introLeft = metrics.introKaelLeft;
  const introTop = navHeight + metrics.introKaelTop;
  const companionWidth = metrics.companionWidth;
  const seated = seatHeight !== null;
  const seatedLeft = metrics.companionLeft;
  const seatedBottom = seated ? seatHeight - metrics.companionSeatOverlap : 0;
  const placement = seated ? { left: seatedLeft, bottom: seatedBottom, transformOrigin: 'left bottom' } : { left: introLeft, top: introTop };
  const scale = seated ? companionWidth / introWidth : 1;
  const introX = seated ? introLeft - seatedLeft : 0;
  const introY = seated && stageHeight !== null ? introTop - (stageHeight - seatedBottom - introHeight) : 0;

  const [layerOpacity] = useState(() => Object.fromEntries(['plush', ...expressions].map(key => [key, new Animated.Value(key === 'plush' ? 1 : 0)])) as Record<string, Animated.Value>);

  useEffect(() => {
    const target = expression ?? 'plush';
    const animations = Object.entries(layerOpacity).map(([key, value]) => Animated.timing(value, { toValue: key === target ? 1 : 0, duration: metrics.expressionFadeDuration, useNativeDriver: nativeDriver }));
    Animated.parallel(animations).start();
    return () => { for (const animation of animations) animation.stop(); };
  }, [expression, layerOpacity]);

  useEffect(() => {
    const fade = Animated.timing(presence, { toValue: hidden ? 0 : 1, duration: reduceMotion ? 0 : metrics.expressionFadeDuration, useNativeDriver: nativeDriver });
    fade.start();
    return () => fade.stop();
  }, [hidden, presence, reduceMotion]);

  const figure = { width: introWidth, height: introHeight };
  const pivotDistance = metrics.pivotOffsetRatio * introHeight;

  return <>
    <Animated.View testID="kael-companion" pointerEvents="none" style={[styles.figure, placement, { width: introWidth, height: introHeight, opacity: presence, transform: [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [introX, 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [introY, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, scale] }) },
    ] }]}>
      <Animated.View style={[styles.fill, { transform: [...landingTransform(landing, pivotDistance), ...reactionTransform(reaction, nod)] }]}>
        <Animated.Image source={kaelPlushImage} accessibilityIgnoresInvertColors style={[styles.fill, figure, { opacity: layerOpacity.plush }]} resizeMode="contain"/>
        {expressions.map(key => <Animated.Image key={key} source={kaelExpressionImages[key]} accessibilityIgnoresInvertColors style={[styles.fill, figure, { opacity: layerOpacity[key] }]} resizeMode="contain"/>)}
      </Animated.View>
    </Animated.View>
  </>;
}

const styles = StyleSheet.create({
  figure: { position: 'absolute' },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
