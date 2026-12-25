import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, Mask, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';

import type { OverlaySize, Point, SpotlightBox } from './onboarding-geometry';
import type { TargetRect } from './onboarding-targets';
import type { TrailRole } from './trail-stops';

const metrics = horizonLayout.trail;
const colors = horizonColors.trail;

export const trailEaseOut = Easing.bezier(...metrics.easeOut);
const trailEaseInOut = Easing.bezier(...metrics.easeInOut);

function useLoop(running: boolean, duration: number, delay = 0): Animated.Value {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    value.setValue(0);
    if (!running) return undefined;
    const loop = Animated.sequence([
      Animated.delay(delay),
      Animated.loop(Animated.timing(value, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: nativeDriver })),
    ]);
    loop.start();
    return () => loop.stop();
  }, [delay, duration, running, value]);
  return value;
}

type Light = Readonly<{ box: SpotlightBox | null; seat: TargetRect | null }>;

type Sheet = Readonly<{ size: OverlaySize; role: TrailRole }>;

function VeilSheet({ box, seat, size, role }: Light & Sheet) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { veil, veilTop, veilBottom } = useHorizonPalette().trail;
  return <Svg width={size.width} height={size.height}>
    <Defs>
      <LinearGradient id={`dusk${id}`} x1="0" y1="0" x2="0" y2="1">
        <Stop offset={0} stopColor={veil[role]} stopOpacity={veilTop}/>
        <Stop offset={1} stopColor={veil[role]} stopOpacity={veilBottom}/>
      </LinearGradient>
      <RadialGradient id={`pool${id}`} cx="50%" cy="50%" rx="50%" ry="50%">
        <Stop offset={0} stopColor="#000000" stopOpacity={1}/>
        <Stop offset={metrics.poolCore} stopColor="#000000" stopOpacity={1}/>
        <Stop offset={1} stopColor="#000000" stopOpacity={0}/>
      </RadialGradient>
      <Mask id={`veil${id}`} x={0} y={0} width={size.width} height={size.height} maskUnits="userSpaceOnUse">
        <Rect width={size.width} height={size.height} fill="#FFFFFF"/>
        {seat === null ? null : <Ellipse cx={seat.x + seat.width / 2} cy={seat.y + seat.height / 2} rx={seat.width * metrics.poolSpread} ry={seat.height * metrics.poolSpread} fill={`url(#pool${id})`}/>}
        {box === null ? null : <Rect x={box.x} y={box.y} width={box.width} height={box.height} rx={box.radius} ry={box.radius} fill="#000000"/>}
      </Mask>
    </Defs>
    <Rect width={size.width} height={size.height} fill={`url(#dusk${id})`} mask={`url(#veil${id})`}/>
  </Svg>;
}

type Sheets = Readonly<{ front: Light; back: Light | null; turn: number }>;

export function TrailVeil({ box, seat, size, role }: Light & Sheet) {
  const { reduceMotion } = useGlassAccessibility();
  const [sheets, setSheets] = useState<Sheets>({ front: { box, seat }, back: null, turn: 0 });
  const [swap] = useState(() => new Animated.Value(1));
  if (sheets.front.box !== box || sheets.front.seat !== seat) setSheets({ front: { box, seat }, back: sheets.front, turn: sheets.turn + 1 });
  useLayoutEffect(() => {
    if (sheets.turn === 0) return undefined;
    swap.setValue(0);
    const animation = Animated.timing(swap, { toValue: 1, duration: reduceMotion ? metrics.reducedDuration : metrics.moveDuration, easing: trailEaseInOut, useNativeDriver: nativeDriver });
    animation.start(({ finished }) => { if (finished) setSheets(current => current.turn === sheets.turn ? { ...current, back: null } : current); });
    return () => animation.stop();
  }, [reduceMotion, sheets.turn, swap]);
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    {sheets.back === null ? null : <Animated.View key={sheets.turn - 1} style={[StyleSheet.absoluteFill, { opacity: swap.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}><VeilSheet {...sheets.back} size={size} role={role}/></Animated.View>}
    <Animated.View key={sheets.turn} style={[StyleSheet.absoluteFill, { opacity: swap }]}><VeilSheet {...sheets.front} size={size} role={role}/></Animated.View>
  </View>;
}

export function TrailRing({ box, role }: { box: SpotlightBox | null; role: TrailRole }) {
  const { reduceMotion } = useGlassAccessibility();
  const placed = useRef(false);
  const [frame] = useState(() => ({ x: new Animated.Value(0), y: new Animated.Value(0), width: new Animated.Value(0), height: new Animated.Value(0), radius: new Animated.Value(0), opacity: new Animated.Value(0) }));
  const breathe = useLoop(box !== null && !reduceMotion, metrics.breatheDuration * 2);
  const pulse = useLoop(box !== null && !reduceMotion, metrics.pulseDuration, metrics.moveDuration);
  useLayoutEffect(() => {
    const to = (value: Animated.Value, toValue: number, duration: number) => Animated.timing(value, { toValue, duration, easing: trailEaseInOut, useNativeDriver: false });
    if (box === null) {
      placed.current = false;
      const leave = to(frame.opacity, 0, metrics.tipExit);
      leave.start();
      return () => leave.stop();
    }
    if (!placed.current || reduceMotion) {
      const open = placed.current || reduceMotion ? 0 : metrics.pulseReach;
      frame.x.setValue(box.x - open);
      frame.y.setValue(box.y - open);
      frame.width.setValue(box.width + open * 2);
      frame.height.setValue(box.height + open * 2);
      frame.radius.setValue(box.radius + open);
    }
    placed.current = true;
    const move = reduceMotion ? 0 : metrics.moveDuration;
    const travel = Animated.parallel([to(frame.x, box.x, move), to(frame.y, box.y, move), to(frame.width, box.width, move), to(frame.height, box.height, move), to(frame.radius, box.radius, move), to(frame.opacity, 1, metrics.tipDuration)]);
    travel.start();
    return () => travel.stop();
  }, [box, frame, reduceMotion]);
  const reach = box === null ? { x: 1, y: 1 } : { x: 1 + (metrics.pulseReach * 2) / box.width, y: 1 + (metrics.pulseReach * 2) / box.height };
  return <Animated.View testID="trail-ring" pointerEvents="none" style={[styles.place, { left: frame.x, top: frame.y, width: frame.width, height: frame.height, opacity: frame.opacity }]}>
    {reduceMotion || box === null ? null : <Animated.View style={[styles.pulse, {
      borderColor: colors.bright[role], borderRadius: box.radius,
      opacity: pulse.interpolate(metrics.pulseFade),
      transform: [{ scaleX: pulse.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, reach.x, reach.x] }) }, { scaleY: pulse.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, reach.y, reach.y] }) }],
    }]}/>}
    <Animated.View style={[styles.ring, { borderColor: colors.bright[role], borderRadius: box?.radius ?? 0, boxShadow: colors.glow[role], opacity: breathe.interpolate({ inputRange: metrics.breatheBeat, outputRange: [1, reduceMotion ? 1 : metrics.breatheLow, 1] }) }]}/>
  </Animated.View>;
}

function dotBeat(index: number, count: number) {
  const span = metrics.dotSpan;
  const at = (index + 0.5) / count;
  const crest = span + at * (1 - span * 2);
  return { appear: [0, Math.max(0, at - metrics.dotSoft), at, 1], glow: [0, crest - span, crest, crest + span, 1] };
}

export function TrailDots({ dots, role }: { dots: readonly Point[]; role: TrailRole }) {
  const { reduceMotion } = useGlassAccessibility();
  const [reveal] = useState(() => new Animated.Value(0));
  const flow = useLoop(!reduceMotion && dots.length > 0, metrics.dotFlow, metrics.dotDuration);
  useLayoutEffect(() => {
    if (reduceMotion) { reveal.setValue(1); return undefined; }
    reveal.setValue(0);
    const animation = Animated.timing(reveal, { toValue: 1, duration: metrics.dotDuration, easing: Easing.linear, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [dots, reduceMotion, reveal]);
  return <View pointerEvents="none" testID="trail-dots" style={StyleSheet.absoluteFill}>
    {dots.map((dot, index) => {
      const beat = dotBeat(index, dots.length);
      const shown = reveal.interpolate({ inputRange: beat.appear, outputRange: metrics.dotAppear });
      const lit = flow.interpolate({ inputRange: beat.glow, outputRange: [metrics.dotRest, metrics.dotRest, 1, metrics.dotRest, metrics.dotRest] });
      return <Animated.View key={`${Math.round(dot.x)}-${Math.round(dot.y)}`} style={[styles.dot, { left: dot.x - metrics.dotRadius, top: dot.y - metrics.dotRadius, backgroundColor: colors.dot, boxShadow: colors.dotGlow[role], opacity: Animated.multiply(shown, reduceMotion ? 1 : lit) }]}/>;
    })}
  </View>;
}

const handPath = 'M17 5c-2 0-3.6 1.6-3.6 3.6v16.6l-2.9-2.7c-1.5-1.4-3.9-1.3-5.2.2-1.2 1.4-1.1 3.5.2 4.9L16.3 39c1.9 2 4.6 3.2 7.4 3.2h6.1c5.6 0 10.2-4.6 10.2-10.2v-8.7c0-1.8-1.5-3.2-3.2-3.2-.9 0-1.7.4-2.3.9-.4-1.5-1.7-2.5-3.2-2.5-1 0-1.9.4-2.5 1.1-.5-1.3-1.7-2.2-3.1-2.2-.8 0-1.5.2-2 .6V8.6C20.6 6.6 19 5 17 5Z';

export function TrailHand({ point, slide, over, role }: { point: Point; slide: boolean; over: boolean; role: TrailRole }) {
  const { reduceMotion } = useGlassAccessibility();
  const palette = useHorizonPalette().trail;
  const beat = useLoop(!reduceMotion, metrics.handCycle, metrics.handDelay);
  const [entry] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(entry, { toValue: 1, duration: metrics.tipDuration, delay: reduceMotion ? 0 : metrics.handDelay, easing: trailEaseOut, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [entry, reduceMotion]);
  const still = reduceMotion;
  const across = slide ? metrics.handSlide : 0;
  const path = (values: readonly number[]) => beat.interpolate({ inputRange: [0, 0.2, 0.3, 0.4, 0.58, 0.7, 0.86, 1], outputRange: [...values] });
  const x = still ? 0 : path([metrics.handDrift, 0, 0, 0, across, across, metrics.handDrift, metrics.handDrift]);
  const rise = over ? -metrics.handRise : metrics.handRise;
  const y = still ? 0 : path([rise, 0, 0, 0, 0, 0, rise, rise]);
  const press = still ? 1 : path([1, 1, metrics.handPress, metrics.handPress, metrics.handPress, 1, 1, 1]);
  return <Animated.View pointerEvents="none" testID="trail-hand" style={[styles.place, { left: point.x, top: point.y, opacity: entry }]}>
    {still ? null : <Animated.View style={[styles.ripple, {
      borderColor: colors.accent[role],
      opacity: beat.interpolate(metrics.rippleFade),
      transform: [{ translateX: x }, { scale: beat.interpolate({ inputRange: [0, 0.3, 0.62, 1], outputRange: [0.35, 0.35, 1, 1] }) }],
    }]}/>}
    <Animated.View style={[styles.hand, { transform: [{ translateX: x }, { translateY: y }, { rotate: over ? metrics.handOver : '0deg' }, { scale: press }], transformOrigin: `${metrics.handTipX * 100}% ${metrics.handTipY * 100}%` }]}>
      <Svg width={metrics.handSize} height={metrics.handSize} viewBox="0 0 48 48">
        <Path d={handPath} fill={palette.handShade} transform={`translate(${metrics.handShade / 2} ${metrics.handShade})`}/>
        <Path d={handPath} fill={palette.hand} stroke={palette.handLine} strokeWidth={2} strokeLinejoin="round"/>
        <Path d="M23.6 21.4v5M29.2 21v5.4M34.6 21.4v5" stroke={palette.handLine} strokeWidth={1.7} strokeLinecap="round"/>
      </Svg>
    </Animated.View>
  </Animated.View>;
}

export function TrailSparks({ role }: { role: TrailRole }) {
  const { reduceMotion } = useGlassAccessibility();
  const [burst] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) return undefined;
    const animation = Animated.timing(burst, { toValue: 1, duration: metrics.sparkDuration, delay: metrics.sparkDelay, easing: trailEaseOut, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [burst, reduceMotion]);
  const sparks = useMemo(() => Array.from({ length: metrics.sparkCount }, (_, index) => {
    const angle = (index / metrics.sparkCount) * Math.PI * 2 - Math.PI / 2;
    return { x: Math.cos(angle), y: Math.sin(angle), far: index % 2 === 0 ? metrics.sparkFar : metrics.sparkFar * 0.74, bright: index % 3 !== 0 };
  }), []);
  if (reduceMotion) return null;
  return <View pointerEvents="none" style={styles.sparks}>
    {sparks.map((spark, index) => <Animated.View key={index} style={[styles.spark, {
      backgroundColor: spark.bright ? colors.bright[role] : colors.accent[role],
      opacity: burst.interpolate(metrics.sparkFade),
      transform: [
        { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [spark.x * metrics.sparkNear, spark.x * spark.far] }) },
        { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [spark.y * metrics.sparkNear, spark.y * spark.far] }) },
        { scale: burst.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.5, 1, 0.5] }) },
      ],
    }]}/>)}
  </View>;
}

const styles = StyleSheet.create({
  place: { position: 'absolute' },
  ring: { ...StyleSheet.absoluteFill, borderWidth: metrics.ringBorder },
  pulse: { ...StyleSheet.absoluteFill, borderWidth: metrics.ringBorder },
  dot: { position: 'absolute', width: metrics.dotSize, height: metrics.dotSize, borderRadius: metrics.dotRadius },
  ripple: { position: 'absolute', left: -metrics.rippleRadius, top: -metrics.rippleRadius, width: metrics.rippleSize, height: metrics.rippleSize, borderRadius: metrics.rippleRadius, borderWidth: metrics.ringBorder, backgroundColor: colors.ripple },
  hand: { position: 'absolute', left: -metrics.handSize * metrics.handTipX, top: -metrics.handSize * metrics.handTipY, width: metrics.handSize, height: metrics.handSize },
  sparks: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  spark: { position: 'absolute', width: metrics.sparkSize, height: metrics.sparkSize, borderRadius: metrics.sparkRadius },
});
