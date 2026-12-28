import { useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import type { Language } from '@/lib/preferences';
import { horizonEasing, horizonLayout } from '@/theme/layout';
import { useHorizonPalette } from '@/theme/palette';

import { languageScenes, type SceneLayer } from './language-scene-art';

const metrics = horizonLayout.languageScene;
const enterEasing = Easing.bezier(...horizonEasing.sheetEnter);
const away = 0;
const shown = 1;
const left = 2;

type Stage = Readonly<{ width: number; height: number; unit: number }>;
type Played = Readonly<{ layer: SceneLayer; phase: Animated.Value }>;

function createLayer(layer: SceneLayer): Played {
  return { layer, phase: new Animated.Value(away) };
}

function through(phase: Animated.Value, before: number, during: number, after: number) {
  return phase.interpolate({ inputRange: [away, shown, left], outputRange: [before, during, after] });
}

function travel({ layer, phase }: Played, stage: Stage) {
  const still = through(phase, 0, 0, 0);
  const level = phase.interpolate({ inputRange: [away, left], outputRange: ['0deg', '0deg'] });
  const width = layer.span * stage.unit;
  const start = layer.x * stage.width;
  const toLeft = -(start + width);
  const toRight = stage.width - start;
  if (layer.motion === 'drive-right') return [{ translateX: through(phase, toLeft, 0, toRight) }, { translateY: still }, { rotate: level }];
  if (layer.motion === 'drive-left') return [{ translateX: through(phase, toRight, 0, toLeft) }, { translateY: still }, { rotate: level }];
  if (layer.motion === 'blow') {
    const tilt = phase.interpolate({ inputRange: [away, shown, left], outputRange: [`${metrics.driftTilt}deg`, '0deg', `-${metrics.driftTilt}deg`] });
    return [{ translateX: through(phase, toRight, 0, toLeft) }, { translateY: through(phase, -metrics.driftSwing, 0, -metrics.driftSwing) }, { rotate: tilt }];
  }
  if (layer.motion === 'fall') {
    const spin = phase.interpolate({ inputRange: [away, left], outputRange: ['0deg', `${metrics.fallSpin}deg`] });
    return [{ translateX: through(phase, 0, metrics.fallSway, -metrics.fallSway) }, { translateY: phase.interpolate({ inputRange: [away, left], outputRange: [-width * 2 - layer.lift * stage.height, stage.height + width] }) }, { rotate: spin }];
  }
  const depth = layer.lift * stage.unit + width / layer.aspect;
  return [{ translateX: still }, { translateY: through(phase, depth, 0, depth) }, { rotate: level }];
}

function visibility({ layer, phase }: Played, reduceMotion: boolean) {
  if (reduceMotion) return through(phase, 0, layer.motion === 'fall' ? 0 : 1, 0);
  return phase.interpolate({ inputRange: [away, metrics.solidAt, left - metrics.solidAt, left], outputRange: [0, 1, 1, 0] });
}

function Layer({ played, stage, reduceMotion }: { played: Played; stage: Stage; reduceMotion: boolean }) {
  const { layer } = played;
  const width = layer.span * stage.unit;
  const rest = layer.motion === 'fall' ? { top: 0 } : { bottom: layer.lift * stage.unit };
  return (
    <Animated.View testID={`language-scene-${layer.id}`} style={[styles.layer, rest, { left: layer.x * stage.width, width, height: width / layer.aspect, opacity: visibility(played, reduceMotion) }, reduceMotion ? null : { transform: travel(played, stage) }]}>
      <Animated.Image accessibilityIgnoresInvertColors source={layer.source} style={[styles.image, layer.mirrored && styles.mirrored]} />
    </Animated.View>
  );
}

function enter({ layer, phase }: Played, reduceMotion: boolean) {
  if (reduceMotion) return Animated.timing(phase, { toValue: shown, duration: metrics.fadeDuration, easing: Easing.linear, useNativeDriver: nativeDriver });
  const falls = layer.motion === 'fall';
  return Animated.timing(phase, {
    toValue: falls ? left : shown,
    delay: layer.order * metrics.stagger,
    duration: falls ? metrics.fallDuration : layer.motion === 'rise' ? metrics.riseDuration : metrics.driveDuration,
    easing: falls ? Easing.linear : enterEasing,
    useNativeDriver: nativeDriver,
  });
}

function leave({ layer, phase }: Played, reduceMotion: boolean) {
  return Animated.timing(phase, {
    toValue: reduceMotion || layer.motion === 'rise' ? away : left,
    duration: reduceMotion ? metrics.fadeDuration : layer.motion === 'rise' ? metrics.sinkDuration : metrics.driveAwayDuration,
    easing: reduceMotion ? Easing.linear : Easing.in(Easing.cubic),
    useNativeDriver: nativeDriver,
  });
}

type Props = { language: Language; showing: boolean; onPlayed: () => void };

export function LanguageScene({ language, showing, onPlayed }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const colors = useHorizonPalette().languageScene;
  const viewport = useWindowDimensions();
  const { bottom: homeIndicator } = useSafeAreaInsets();
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [distance] = useState(() => createLayer(languageScenes[language].distance));
  const [layers] = useState(() => languageScenes[language].layers.map(createLayer));
  const [ground] = useState(() => new Animated.Value(away));
  const started = useRef(false);
  const played = useRef(onPlayed);
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { width, height } = measured ?? viewport;
  const stage: Stage = { width, height, unit: Math.min(width, height * metrics.unitShare) };
  const groundHeight = stage.unit * metrics.groundShare;

  useEffect(() => { played.current = onPlayed; }, [onPlayed]);

  useEffect(() => {
    const everything = [distance, ...layers];
    if (showing) {
      if (!started.current) everything.forEach(({ phase }) => phase.setValue(away));
      started.current = true;
      const run = Animated.sequence([
        Animated.parallel([
          Animated.timing(ground, { toValue: shown, duration: reduceMotion ? metrics.fadeDuration : metrics.riseDuration, useNativeDriver: nativeDriver }),
          ...everything.filter(({ layer }) => layer.motion !== 'fall').map(item => enter(item, reduceMotion)),
        ]),
        Animated.delay(metrics.holdDuration),
      ]);
      const falling = Animated.parallel(everything.filter(({ layer }) => layer.motion === 'fall').map(item => enter(item, reduceMotion)));
      falling.start();
      run.start(({ finished }) => { if (finished) played.current(); });
      return () => { run.stop(); falling.stop(); };
    }
    if (!started.current) return undefined;
    const run = Animated.parallel([
      Animated.timing(ground, { toValue: away, duration: reduceMotion ? metrics.fadeDuration : metrics.sinkDuration, useNativeDriver: nativeDriver }),
      ...everything.map(item => leave(item, reduceMotion)),
    ]);
    run.start(({ finished }) => { if (finished) started.current = false; });
    return () => run.stop();
  }, [showing, reduceMotion, distance, layers, ground]);

  return (
    <View testID={`language-scene-${language}`} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={[styles.stage, { bottom: -homeIndicator }]} onLayout={event => setMeasured({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
      <Animated.View style={[styles.wash, { opacity: ground }]}>
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id={`sky${id}`} x1={0} y1={0} x2={0} y2={1}>
              <Stop offset={metrics.skyStart} stopColor={colors.sky} stopOpacity={0} />
              <Stop offset={1} stopColor={colors.sky} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect width={width} height={height} fill={`url(#sky${id})`} />
        </Svg>
      </Animated.View>
      <Layer played={distance} stage={stage} reduceMotion={reduceMotion} />
      <Animated.View style={[styles.ground, { height: groundHeight, opacity: ground }]}>
        <Svg width={width} height={groundHeight}>
          <Defs>
            <LinearGradient id={`ground${id}`} x1={0} y1={0} x2={0} y2={1}>
              <Stop offset={0} stopColor={colors.groundFar} />
              <Stop offset={1} stopColor={colors.groundNear} />
            </LinearGradient>
          </Defs>
          <Path d={`M0 ${groundHeight * 0.06} Q ${width * 0.3} 0 ${width * 0.6} ${groundHeight * 0.05} T ${width} ${groundHeight * 0.04} V ${groundHeight} H 0 Z`} fill={`url(#ground${id})`} />
        </Svg>
      </Animated.View>
      {layers.map(item => <Layer key={item.layer.id} played={item} stage={stage} reduceMotion={reduceMotion} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', top: 0, right: 0, left: 0, overflow: 'hidden' },
  wash: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  ground: { position: 'absolute', right: 0, bottom: 0, left: 0 },
  layer: { position: 'absolute' },
  image: { width: metrics.imageFill, height: metrics.imageFill },
  mirrored: { transform: [{ scaleX: -1 }] },
});
