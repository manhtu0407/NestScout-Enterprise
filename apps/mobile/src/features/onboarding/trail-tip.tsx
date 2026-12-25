import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { trailArt } from './trail-art';
import { trailEaseOut, TrailSparks } from './trail-marks';
import { useTrailActions, type TrailValue, type TrailView } from './trail-provider';
import { stationProgress, trailChrome, type StationProgress, type TrailChrome, type TrailRole, type TrailStation } from './trail-stops';

const metrics = horizonLayout.trail;
const colors = horizonColors.trail;

function Arrive({ order, children, tilt = false }: { order: number; children: ReactNode; tilt?: boolean }) {
  const { reduceMotion } = useGlassAccessibility();
  const [entry] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = reduceMotion
      ? Animated.timing(entry, { toValue: 1, duration: metrics.reducedDuration, easing: trailEaseOut, useNativeDriver: nativeDriver })
      : Animated.sequence([Animated.delay(metrics.popDelay + order * metrics.startStagger), Animated.spring(entry, { toValue: 1, ...metrics.popSpring, useNativeDriver: nativeDriver })]);
    animation.start();
    return () => animation.stop();
  }, [entry, order, reduceMotion]);
  const motion = reduceMotion ? [] : [
    { scale: entry.interpolate({ inputRange: [0, 1], outputRange: [metrics.popScaleFrom, 1] }) },
    ...(tilt ? [{ rotate: entry.interpolate({ inputRange: [0, 1], outputRange: [metrics.popTilt, '0deg'] }) }] : []),
  ];
  return <Animated.View style={{ opacity: entry.interpolate(metrics.popFade), transform: motion }}>{children}</Animated.View>;
}

function Art({ source, size }: { source: ImageSourcePropType; size: number }) {
  return <Image source={source} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" resizeMode="contain" style={{ width: size, height: size }}/>;
}

function RoadBar({ fill, from, role }: { fill: number; from: number; role: TrailRole }) {
  const { reduceMotion } = useGlassAccessibility();
  const [level] = useState(() => new Animated.Value(from));
  useEffect(() => {
    const animation = Animated.timing(level, { toValue: fill, duration: reduceMotion ? 0 : metrics.moveDuration, delay: reduceMotion ? 0 : metrics.tipDelay, easing: trailEaseOut, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [fill, level, reduceMotion]);
  return <View style={styles.bar}><Animated.View style={[styles.barFill, { backgroundColor: colors.accent[role], transform: [{ scaleX: level }] }]}/></View>;
}

const nodeRadius = (metrics.roadNode - metrics.ringBorder) / 2;
const nodePerimeter = 2 * Math.PI * nodeRadius;

function RoadNode({ station, role }: { station: StationProgress; role: TrailRole }) {
  const accent = colors.accent[role];
  if (station.state === 'done') return <View style={[styles.node, { backgroundColor: accent }]}><Icon name="check" size={metrics.roadCheck} strokeWidth={metrics.roadCheckStroke} color={colors.onAccent}/></View>;
  const middle = metrics.roadNode / 2;
  return <View style={styles.node}>
    <Svg width={metrics.roadNode} height={metrics.roadNode} style={styles.dial}>
      <Circle cx={middle} cy={middle} r={nodeRadius} fill="none" stroke={colors.idle} strokeWidth={metrics.ringBorder}/>
      {station.fill === 0 ? null : <Circle cx={middle} cy={middle} r={nodeRadius} fill="none" stroke={accent} strokeWidth={metrics.ringBorder} strokeLinecap="round" strokeDasharray={[nodePerimeter, nodePerimeter]} strokeDashoffset={nodePerimeter * (1 - station.fill)} transform={`rotate(-90 ${middle} ${middle})`}/>}
    </Svg>
    {station.state === 'current' ? <View style={[styles.core, { backgroundColor: accent }]}/> : null}
  </View>;
}

function RoadMeter({ progress, traveled, role, label }: { progress: readonly StationProgress[]; traveled: number; role: TrailRole; label: string }) {
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.road}>
    {progress.map((station, index) => {
      return <View key={index} style={styles.roadPart}>
        {index === 0 ? null : <RoadBar role={role} from={traveled >= index ? 1 : 0} fill={progress.slice(0, index).every(passed => passed.state === 'done') ? 1 : 0}/>}
        <RoadNode role={role} station={station}/>
      </View>;
    })}
  </View>;
}

function StationRow({ stations, progress, missing, language, role }: { stations: readonly TrailStation[]; progress: readonly StationProgress[]; missing: number | null; language: Language; role: TrailRole }) {
  return <View style={styles.stations}>
    {stations.map((station, index) => {
      const done = progress[index]?.state === 'done' && index !== missing;
      return <View key={station.art} style={index === 0 ? null : styles.stationPart}>
        {index === 0 ? null : <View style={styles.link}>{Array.from({ length: metrics.startLinkCount }, (_, dot) => <Arrive key={dot} order={index - 1 + (dot + 1) / (metrics.startLinkCount + 1)}><View style={[styles.linkDot, { backgroundColor: colors.accent[role] }]}/></Arrive>)}</View>}
        <Arrive order={index}>
          <View style={styles.station}>
            <View style={[styles.tile, { backgroundColor: colors.soft[role] }, index === missing && [styles.tileMissing, { borderColor: colors.accent[role] }]]}>
              <Art source={trailArt[station.art]} size={metrics.startArt}/>
              {done ? <View testID={`station-done-${station.art}`} style={[styles.tileCheck, { backgroundColor: colors.accent[role] }]}><Icon name="check" size={metrics.startCheckIcon} strokeWidth={metrics.roadCheckStroke} color={colors.onAccent}/></View> : null}
            </View>
            <Text numberOfLines={2} style={styles.stationLabel}>{station.label[language]}</Text>
          </View>
        </Arrive>
      </View>;
    })}
  </View>;
}

function Choice({ label, onPress, quiet, onQuiet }: { label: string; onPress: () => void; quiet: string; onQuiet: () => void }) {
  return <View style={styles.choice}>
    <PressScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.primary}><Text style={styles.primaryLabel}>{label}</Text></PressScale>
    <PressScale accessibilityRole="button" accessibilityLabel={quiet} onPress={onQuiet} style={styles.later}><Text style={styles.laterLabel}>{quiet}</Text></PressScale>
  </View>;
}

type TipProps = Readonly<{ trail: TrailValue; view: TrailView; language: Language }>;

function StopTip({ trail, view, language, chrome }: TipProps & { view: Extract<TrailView, { kind: 'stop' }>; chrome: TrailChrome }) {
  const { stop, index, settled } = view;
  const { role } = trail;
  const face = settled && stop.settled !== undefined ? stop.settled : stop;
  const copy = face.copy[language];
  const progress = stationProgress(trail.trail, index, trail.facts);
  const reached = progress.reduce((sum, station) => sum + station.fill, 0);
  const actions = useTrailActions();
  const [from] = useState(() => actions?.trodden() ?? 0);
  useEffect(() => actions?.tread(reached), [actions, reached]);
  const station = trail.trail.stations[stop.station];
  const quiet = !settled && (stop.gesture === 'tap' || stop.gesture === 'slide');
  const last = trail.trail.finale === null && index === trail.trail.stops.length - 1;
  const forward = last ? chrome.done : chrome.next;
  return <>
    <View accessibilityLiveRegion="polite" style={styles.line}>
      <Arrive key={face.art} order={0} tilt><Art source={trailArt[face.art]} size={metrics.artSize}/></Arrive>
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
        <Text textBreakStrategy="balanced" lineBreakStrategyIOS="push-out" style={styles.body}>{copy.body}</Text>
      </View>
    </View>
    <View style={styles.foot}>
      <RoadMeter progress={progress} traveled={from} role={role} label={station === undefined ? '' : chrome.road(stop.station + 1, progress.length, station.label[language])}/>
      <View style={styles.footEnd}>
        <PressScale accessibilityRole="button" accessibilityLabel={chrome.skip} hitSlop={metrics.hitSlop} onPress={trail.skip} style={styles.skip}><Text style={styles.skipLabel}>{chrome.skip}</Text></PressScale>
        {quiet
          ? <PressScale accessibilityRole="button" accessibilityLabel={forward} onPress={trail.next} style={styles.ghost}><Icon name="arrowRight" size={metrics.nextIcon} strokeWidth={metrics.nextStroke} color={colors.ghostIcon}/></PressScale>
          : <PressScale accessibilityRole="button" accessibilityLabel={forward} onPress={trail.next} style={styles.next}><Text style={styles.nextLabel}>{forward}</Text><Icon name={last ? 'check' : 'arrowRight'} size={metrics.nextIcon} strokeWidth={metrics.nextStroke} color={colors.nextIcon}/></PressScale>}
      </View>
    </View>
  </>;
}

export function TrailTrophy({ role }: { role: TrailRole }) {
  return <View pointerEvents="none" style={styles.trophy}><TrailSparks role={role}/><Arrive order={0} tilt><Art source={trailArt.celebrate} size={metrics.heroArt}/></Arrive></View>;
}

export function TrailTip({ trail, view, language }: TipProps) {
  const chrome = trailChrome(language);
  if (view.kind === 'stop') return <StopTip trail={trail} view={view} language={language} chrome={chrome}/>;
  const starting = view.kind === 'start';
  const copy = starting ? trail.trail.start[language] : view.finale.copy[language];
  const progress = stationProgress(trail.trail, starting && !view.resume ? 0 : trail.step, trail.facts);
  return <View accessibilityLiveRegion="polite" style={styles.hero}>
    <Text accessibilityRole="header" style={styles.heroTitle}>{starting && view.resume ? chrome.resumeTitle : copy.title}</Text>
    <Text textBreakStrategy="balanced" lineBreakStrategyIOS="push-out" style={styles.heroBody}>{copy.body}</Text>
    <StationRow stations={trail.trail.stations} progress={progress} missing={starting ? null : view.finale.missing} language={language} role={trail.role}/>
    {starting
      ? <Choice label={view.resume ? chrome.resume : chrome.go} onPress={trail.begin} quiet={chrome.later} onQuiet={trail.skip}/>
      : <Choice label={view.finale.action.label[language]} onPress={() => trail.finish(true)} quiet={chrome.close} onQuiet={() => trail.finish(false)}/>}
  </View>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: metrics.artGap },
  copy: { flex: 1, gap: metrics.copyGap },
  title: { fontSize: metrics.titleSize, lineHeight: metrics.titleLine, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking, color: colors.title },
  body: { fontSize: metrics.bodySize, lineHeight: metrics.bodyLine, color: colors.body },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: metrics.footTop, gap: metrics.footGap },
  footEnd: { flexDirection: 'row', alignItems: 'center', gap: metrics.footGap, flexGrow: 1, justifyContent: 'flex-end' },
  road: { flexDirection: 'row', alignItems: 'center' },
  roadPart: { flexDirection: 'row', alignItems: 'center' },
  node: { width: metrics.roadNode, height: metrics.roadNode, borderRadius: metrics.roadNodeRadius, alignItems: 'center', justifyContent: 'center' },
  dial: { position: 'absolute' },
  core: { width: metrics.roadCore, height: metrics.roadCore, borderRadius: metrics.roadCoreRadius },
  bar: { width: metrics.roadLine, height: metrics.roadBar, marginHorizontal: metrics.roadGap, borderRadius: metrics.roadBarRadius, backgroundColor: colors.idle, overflow: 'hidden' },
  barFill: { ...StyleSheet.absoluteFill, borderRadius: metrics.roadBarRadius, transformOrigin: 'left center' },
  skip: { height: metrics.skipHeight, paddingHorizontal: metrics.skipPadding, justifyContent: 'center' },
  skipLabel: { fontSize: metrics.skipSize, fontWeight: metrics.skipWeight, color: colors.quiet },
  next: { height: metrics.nextSize, borderRadius: metrics.nextRadius, paddingHorizontal: metrics.nextPadding, flexDirection: 'row', alignItems: 'center', gap: metrics.nextGap, backgroundColor: colors.nextFill },
  nextLabel: { fontSize: metrics.nextLabel, fontWeight: metrics.nextWeight, color: colors.nextIcon },
  ghost: { width: metrics.nextSize, height: metrics.nextSize, borderRadius: metrics.nextRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ghostFill },
  hero: { alignItems: 'center' },
  trophy: { position: 'absolute', left: 0, right: 0, top: -metrics.heroHalf, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: metrics.heroTitle, lineHeight: metrics.heroTitleLine, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking, textAlign: 'center', color: colors.title },
  heroBody: { fontSize: metrics.bodySize, lineHeight: metrics.bodyLine, textAlign: 'center', color: colors.body, marginTop: metrics.copyGap },
  stations: { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', marginTop: metrics.startTop, marginBottom: metrics.startBottom },
  stationPart: { flexDirection: 'row', flexShrink: 1 },
  station: { width: metrics.startTile, alignItems: 'center', gap: metrics.startLabelGap },
  tile: { width: metrics.startTile, height: metrics.startTile, borderRadius: metrics.startTileRadius, alignItems: 'center', justifyContent: 'center' },
  tileMissing: { borderWidth: metrics.ringBorder },
  tileCheck: { position: 'absolute', right: -metrics.startCheckOut, bottom: -metrics.startCheckOut, width: metrics.startCheck, height: metrics.startCheck, borderRadius: metrics.startCheckRadius, borderWidth: metrics.ringBorder, borderColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  stationLabel: { fontSize: metrics.startLabel, lineHeight: metrics.startLabelLine, fontWeight: metrics.startLabelWeight, textAlign: 'center', color: colors.title },
  link: { width: metrics.startLink, height: metrics.startTile, flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.startLinkDot, overflow: 'hidden' },
  linkDot: { width: metrics.startLinkDot, height: metrics.startLinkDot, borderRadius: metrics.startLinkRadius },
  choice: { alignSelf: 'stretch' },
  primary: { height: metrics.buttonHeight, borderRadius: metrics.buttonRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.nextFill },
  primaryLabel: { fontSize: metrics.buttonSize, fontWeight: metrics.buttonWeight, color: colors.nextIcon },
  later: { height: metrics.laterHeight, alignItems: 'center', justifyContent: 'center' },
  laterLabel: { fontSize: metrics.laterSize, fontWeight: metrics.skipWeight, color: colors.quiet },
});
