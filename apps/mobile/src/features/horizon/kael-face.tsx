import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';
import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { useHorizonPalette } from '@/theme/palette';

const metrics = horizonLayout.kaelFace;
const viewBox = '16 4 344 306';
const settle = Easing.bezier(0.23, 1, 0.32, 1);

export type KaelMood = 'smile' | 'think' | 'alert' | 'sad';

const strokes: Readonly<Record<Exclude<KaelMood, 'alert'>, string>> = {
  smile: 'M148 214C150 184 183 182 196 203M242 194C244 164 274 162 285 183',
  think: 'M150 203C157 223 186 221 195 197M239 187C244 206 271 203 279 179',
  sad: 'M151 209L193 204M237 194L278 189',
};

const pupils = [{ x: 173, y: 207 }, { x: 256, y: 191 }] as const;

function Layer({ children }: { children: ReactNode }) {
  return <Svg width={metrics.width} height={metrics.height} viewBox={viewBox}>{children}</Svg>;
}

function Lids({ mood }: { mood: Exclude<KaelMood, 'alert'> }) {
  const colors = useHorizonPalette().kaelReply;
  return <Layer><Path d={strokes[mood]} stroke={colors.faceEye} strokeWidth={14} strokeLinecap="round" fill="none"/></Layer>;
}

function Pupils({ wide }: { wide: boolean }) {
  const colors = useHorizonPalette().kaelReply;
  return <Layer>{pupils.map(({ x, y }) => <Ellipse key={x} cx={x} cy={y} rx={wide ? 15 : 11} ry={wide ? 23 : 18} transform={`rotate(-6 ${x} ${y})`} stroke={colors.faceEye} strokeWidth={wide ? 10 : 0} fill={wide ? 'none' : colors.faceEye}/>)}</Layer>;
}

function ThinkingEyes({ still }: { still: boolean }) {
  const [cycle] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (still) return;
    cycle.setValue(0);
    const loop = Animated.loop(Animated.timing(cycle, { toValue: 1, duration: metrics.gazeCycle, easing: Easing.linear, useNativeDriver: nativeDriver }));
    loop.start();
    return () => loop.stop();
  }, [cycle, still]);
  if (still) return <Lids mood="think"/>;
  const gaze = [...metrics.gazeStops];
  const lids = cycle.interpolate({ inputRange: [...metrics.blinkStops], outputRange: [1, 1, 0, 0, 1, 1] });
  const pupilsShown = cycle.interpolate({ inputRange: [...metrics.blinkStops], outputRange: [0, 0, 1, 1, 0, 0] });
  const transform = [
    { translateX: cycle.interpolate({ inputRange: gaze, outputRange: [0, 0, metrics.gazeLeftX, metrics.gazeLeftX, metrics.gazeRightX, metrics.gazeRightX, 0, 0] }) },
    { translateY: cycle.interpolate({ inputRange: gaze, outputRange: [0, 0, metrics.gazeLeftY, metrics.gazeLeftY, metrics.gazeRightY, metrics.gazeRightY, 0, 0] }) },
  ];
  return <Animated.View style={[styles.layer, { transform }]}>
    <Animated.View style={[styles.layer, { opacity: lids }]}><Lids mood="think"/></Animated.View>
    <Animated.View style={[styles.layer, { opacity: pupilsShown }]}><Pupils wide={false}/></Animated.View>
  </Animated.View>;
}

function Eyes({ mood, opening }: { mood: KaelMood; opening: boolean }) {
  const { reduceMotion } = useGlassAccessibility();
  const [open] = useState(() => new Animated.Value(opening ? 0 : 1));
  useEffect(() => {
    if (!opening) return;
    const animation = Animated.timing(open, { toValue: 1, duration: reduceMotion ? 0 : metrics.blinkDuration, easing: settle, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [open, opening, reduceMotion]);
  return <Animated.View style={[styles.layer, { opacity: open, transform: [{ scaleY: open.interpolate({ inputRange: [0, 1], outputRange: [metrics.blinkFrom, 1] }) }] }]}>
    {mood === 'think' ? <ThinkingEyes still={reduceMotion}/> : mood === 'alert' ? <Pupils wide/> : <Lids mood={mood}/>}
  </Animated.View>;
}

export function KaelFace({ mood }: { mood: KaelMood }) {
  const colors = useHorizonPalette().kaelReply;
  const glow = `kael-glow-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [firstMood, setFirstMood] = useState<KaelMood | null>(mood);
  if (firstMood !== null && firstMood !== mood) setFirstMood(null);
  return <View testID={`kael-face-${mood}`} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.face}>
    <Layer>
      <Defs><RadialGradient id={glow}><Stop offset="0" stopColor={colors.faceGlow} stopOpacity={0.42}/><Stop offset="0.55" stopColor={colors.faceGlow} stopOpacity={0.14}/><Stop offset="1" stopColor={colors.faceGlow} stopOpacity={0}/></RadialGradient></Defs>
      <Path fill={colors.faceDome} d="M26 186C20 96 74 30 130 30C190 30 232 74 262 124L250 170H60Z"/>
      <Circle fill={colors.faceOrb} cx={180} cy={94} r={34}/>
      <Path fill={colors.faceEar} d="M254 78C252 36 274 11 303 11C336 11 353 46 353 92C353 122 350 146 346 160C322 164 286 142 264 116C257 102 254 92 254 78Z"/>
      <Path fill={colors.faceShell} d="M58 200C58 140 110 112 190 114C270 118 330 162 330 206C330 242 292 270 242 285C186 300 128 308 94 290C66 275 58 240 58 200Z"/>
      <Path fill={colors.faceVisor} d="M103 200C104 158 142 127 195 127C225 128 268 146 303 161C313 180 312 200 299 214C278 236 232 251 190 256C138 262 103 238 103 200Z"/>
      <Ellipse cx={173} cy={203} rx={46} ry={40} fill={`url(#${glow})`}/>
      <Ellipse cx={258} cy={186} rx={42} ry={38} fill={`url(#${glow})`}/>
      <Path fill={colors.faceBrim} d="M26 180C40 120 84 84 130 82C192 80 250 110 300 142C324 157 343 158 351 148C354 160 352 170 345 176C318 176 290 160 254 146C214 130 172 116 142 126C102 138 76 192 64 280C40 270 20 222 26 180Z"/>
      <Path fill={colors.faceEdge} d="M64 280C76 192 102 138 142 126C172 116 214 130 254 146C290 160 318 176 345 176C318 170 292 152 256 137C214 119 170 104 138 115C94 130 66 190 57 276C59 278 61 279 64 280Z"/>
    </Layer>
    <Eyes key={mood} mood={mood} opening={firstMood === null}/>
  </View>;
}

const styles = StyleSheet.create({
  face: { width: metrics.width, height: metrics.height, marginLeft: metrics.inset },
  layer: { position: 'absolute', top: 0, left: 0, width: metrics.width, height: metrics.height },
});
