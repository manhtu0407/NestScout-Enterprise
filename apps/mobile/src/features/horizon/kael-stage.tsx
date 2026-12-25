import { useCallback, useEffect, useState } from 'react';
import { Animated, StyleSheet, useWindowDimensions } from 'react-native';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { useGlassAccessibility } from '@/features/shared';
import type { KaelStateName } from './kael-3d-acts';
import { canShowKael3d } from './kael-3d-kit';
import { Kael3dView } from './kael-3d-view';
import { kaelExpressionImages, kaelPlushImage } from './kael-assets';
import { introLayout } from './kael-intro-layout';
import type { KaelMoment } from './kael-live-state';
import { flightTransform, flightVisibility, landingTransform, reactionTransform } from './kael-motion';
import type { KaelExpression } from './kael-phase';

const metrics = horizonLayout.kaelCompanion;
const intro = horizonLayout.kaelIntro;
const expressions = Object.keys(kaelExpressionImages) as KaelExpression[];
const figure = { width: metrics.introKaelWidth, height: metrics.introKaelWidth * metrics.plushAspectRatio };
const seatScale = metrics.companionWidth / figure.width;
const liveScale = metrics.liveSize / seatScale / intro.liveBuffer;

type Props = {
  progress: Animated.Value;
  landing: Animated.Value;
  reaction: Animated.Value;
  expression: KaelExpression | null;
  nod: boolean;
  state: KaelStateName;
  moment: KaelMoment | null;
  seatHeight: number | null;
  stageHeight: number | null;
  hidden?: boolean;
  covered?: boolean;
  onAppear?: () => void;
};

export function KaelStage({ progress, landing, reaction, expression, nod, state, moment, seatHeight, stageHeight, hidden = false, covered = false, onAppear }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const { width } = useWindowDimensions();
  const [presence] = useState(() => new Animated.Value(hidden ? 0 : 1));
  const [arrival] = useState(() => new Animated.Value(0));
  const [solid, setSolid] = useState(false);
  const [late, setLate] = useState(false);
  const [flat, setFlat] = useState(() => !canShowKael3d());
  const [depth] = useState(() => new Animated.Value(flat ? 0 : 1));
  const drawn = useCallback((ready: boolean) => { setSolid(ready); if (!ready) setLate(true); }, []);
  const stayFlat = useCallback(() => { setSolid(false); setFlat(true); }, []);
  const placed = seatHeight !== null && stageHeight !== null;
  const seatedBottom = seatHeight === null ? 0 : seatHeight - metrics.companionSeatOverlap;
  const start = introLayout({ width, stageHeight: stageHeight ?? 0, footerHeight: seatHeight ?? 0 });
  const pictured = flat || (late && !solid);
  const appeared = pictured || solid;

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

  useEffect(() => {
    if (flat || solid) return undefined;
    const timer = setTimeout(() => setLate(true), intro.pictureAfter);
    return () => { clearTimeout(timer); setLate(false); };
  }, [flat, solid]);

  useEffect(() => {
    const fade = Animated.timing(depth, { toValue: pictured ? 0 : 1, duration: appeared && !reduceMotion ? metrics.expressionFadeDuration : 0, useNativeDriver: nativeDriver });
    fade.start();
    return () => fade.stop();
  }, [appeared, depth, pictured, reduceMotion]);

  useEffect(() => { if (appeared) onAppear?.(); }, [appeared, onAppear]);

  useEffect(() => {
    if (!appeared || !placed) return undefined;
    const enter = reduceMotion
      ? Animated.timing(arrival, { toValue: 1, duration: intro.arriveFade, useNativeDriver: nativeDriver })
      : Animated.spring(arrival, { toValue: 1, ...intro.arriveSpring, useNativeDriver: nativeDriver });
    enter.start();
    return () => enter.stop();
  }, [appeared, arrival, placed, reduceMotion]);

  const grown = arrival.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 1 : intro.arriveFrom, 1] });
  const flight = { x: start.figureLeft - metrics.companionLeft, y: seatedBottom - start.figureBottom, scale: start.figureWidth / figure.width };

  return <Animated.View testID="kael-companion" pointerEvents="none" style={[styles.companion, { bottom: seatedBottom, opacity: Animated.multiply(Animated.multiply(presence, arrival), flightVisibility(progress, reduceMotion)), transform: flightTransform(progress, flight, seatScale, reduceMotion) }]}>
    <Animated.View style={[styles.fill, { transform: [{ scale: grown }, ...landingTransform(landing, metrics.pivotOffsetRatio * figure.height)] }]}>
      <Animated.View testID="kael-companion-flat" style={[styles.fill, { opacity: Animated.subtract(1, depth), transform: reactionTransform(reaction, nod) }]}>
        <Animated.Image source={kaelPlushImage} accessibilityIgnoresInvertColors style={[styles.fill, figure, { opacity: layerOpacity.plush }]} resizeMode="contain"/>
        {expressions.map(key => <Animated.Image key={key} source={kaelExpressionImages[key]} accessibilityIgnoresInvertColors style={[styles.fill, figure, { opacity: layerOpacity[key] }]} resizeMode="contain"/>)}
      </Animated.View>
      {!flat && <Animated.View testID="kael-companion-live" style={[styles.live, { opacity: depth }]}>
        <Kael3dView open={placed} state={state} moment={moment} active={!hidden && !covered} reduceMotion={reduceMotion} onReady={drawn} onFail={stayFlat}/>
      </Animated.View>}
    </Animated.View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  companion: { position: 'absolute', left: metrics.companionLeft, width: figure.width, height: figure.height, transformOrigin: 'left bottom' },
  live: { position: 'absolute', left: metrics.liveOffsetLeft / seatScale, bottom: metrics.liveOffsetBottom / seatScale, width: intro.liveBuffer, height: intro.liveBuffer, transformOrigin: 'left bottom', transform: [{ scale: liveScale }] },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
