import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, BackHandler, Keyboard, Platform, ScrollView, StyleSheet, View, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { cardWidthFor, openDots, placeTip, revealDelta, spotlightBox, trailDots, unionRect, type OverlaySize, type Point, type SpotlightBox } from './onboarding-geometry';
import { OnboardingTargetsProvider, useOnboardingTargets, type TargetRect } from './onboarding-targets';
import { trailEaseOut, TrailDots, TrailHand, TrailRing, TrailVeil } from './trail-marks';
import { useTrail, type TrailValue, type TrailView } from './trail-provider';
import type { TrailPlace } from './trail-stops';
import { TrailTip, TrailTrophy } from './trail-tip';

const metrics = horizonLayout.trail;
const colors = horizonColors.trail;

type Scene = Readonly<{ key: string; view: TrailView; box: SpotlightBox | null; seat: TargetRect | null }>;

function viewKey(view: TrailView): string {
  return view.kind === 'stop' ? view.stop.id : view.kind;
}

function near(a: TargetRect | null, b: TargetRect | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
}

function useScene(view: TrailView | null, node: HostInstance | null, size: OverlaySize | null, top: number): Scene | null {
  const targets = useOnboardingTargets();
  const [scene, setScene] = useState<Scene | null>(null);
  const latest = useRef(targets);
  useEffect(() => { latest.current = targets; });
  if (view === null && scene !== null) setScene(null);

  useEffect(() => {
    if (view === null || node === null || size === null) return undefined;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Readonly<{ rect: TargetRect | null; seat: TargetRect | null; ready: boolean }> | null = null;
    let revealed = false;
    const opened = Date.now();
    const look = async () => {
      const registry = latest.current;
      if (registry === null) return;
      const origin = await new Promise<Point>(resolve => node.measureInWindow((x, y) => resolve({ x, y })));
      const local = async (id: Parameters<typeof registry.measure>[0]) => {
        const rect = await registry.measure(id);
        return rect === null ? null : { ...rect, x: rect.x - origin.x, y: rect.y - origin.y };
      };
      const seat = await local('kael-seat');
      const found = view.kind === 'stop' ? await Promise.all(view.stop.targets.map(local)) : [];
      if (!live) return;
      const rect = unionRect(found.filter(item => item !== null));
      const waiting = view.kind !== 'stop' && (!registry.has('composer') || !registry.has('menu') || Date.now() - opened < metrics.startDelay);
      const ready = view.kind === 'stop' ? rect !== null && rect.x >= -metrics.ringPadding && rect.x < size.width : !waiting;
      const settled = last !== null && last.ready === ready && near(last.rect, rect) && near(last.seat, seat);
      last = { rect, seat, ready };
      if (!ready) {
        if (settled) setScene(null);
      } else if (settled) {
        const delta = rect === null || revealed ? 0 : revealDelta(rect, size, top + metrics.bandTop, metrics.bandBottom, metrics.revealShare);
        if (delta !== 0 && registry.scrollBy(delta)) {
          revealed = true;
          last = null;
        } else {
          const box = rect === null ? null : spotlightBox(rect, size, metrics.ringPadding, metrics.ringMaxRadius, metrics.ringEdge);
          setScene(current => current !== null && current.view === view && near(current.box, box) && near(current.seat, seat) ? current : {
            key: viewKey(view), view,
            box: current !== null && near(current.box, box) ? current.box : box,
            seat: current !== null && near(current.seat, seat) ? current.seat : seat,
          });
        }
      }
      timer = setTimeout(() => void look(), settled ? metrics.watchDelay : metrics.settleDelay);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [node, size, top, view]);

  return scene;
}

function Shield({ box, onNudge }: { box: SpotlightBox | null; onNudge: () => void }) {
  const catching = { testID: 'trail-shield', onStartShouldSetResponder: () => true, onResponderRelease: onNudge };
  if (box === null) return <View {...catching} style={StyleSheet.absoluteFill}/>;
  return <>
    <View {...catching} style={[styles.shield, { left: 0, right: 0, top: 0, height: box.y }]}/>
    <View {...catching} style={[styles.shield, { left: 0, right: 0, top: box.y + box.height, bottom: 0 }]}/>
    <View {...catching} style={[styles.shield, { left: 0, width: box.x, top: box.y, height: box.height }]}/>
    <View {...catching} style={[styles.shield, { left: box.x + box.width, right: 0, top: box.y, height: box.height }]}/>
  </>;
}

function handPoint(box: SpotlightBox, slide: boolean): Point {
  if (slide) return { x: box.x + box.width - metrics.handInset - metrics.handSlide / 2, y: box.y + box.height - metrics.handRow };
  return { x: box.width > metrics.handWide ? box.x + box.width * metrics.handShare : box.x + box.width / 2, y: box.y + box.height / 2 };
}

function Stage({ trail, scene, size, pending }: { trail: TrailValue; scene: Scene; size: OverlaySize; pending: boolean }) {
  const { language } = usePreferences();
  const { reduceMotion } = useGlassAccessibility();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState(scene);
  const [motion] = useState(() => new Animated.Value(0));
  const [nudge] = useState(() => new Animated.Value(0));
  const [content, setContent] = useState({ key: '', height: 0 });
  if (shown.key === scene.key && shown !== scene) setShown(scene);
  const stale = shown.key !== scene.key;

  const latest = useRef(scene);
  useEffect(() => { latest.current = scene; });
  useEffect(() => {
    const moving = Animated.timing(motion, stale
      ? { toValue: 0, duration: reduceMotion ? metrics.reducedDuration : metrics.tipExit, easing: trailEaseOut, useNativeDriver: nativeDriver }
      : { toValue: 1, duration: reduceMotion ? metrics.reducedDuration : metrics.tipDuration, delay: reduceMotion ? 0 : metrics.tipDelay, easing: trailEaseOut, useNativeDriver: nativeDriver });
    moving.start(({ finished }) => { if (finished && stale) setShown(latest.current); });
    return () => moving.stop();
  }, [motion, reduceMotion, shown.key, stale]);

  const { seen } = trail;
  const index = shown.view.kind === 'stop' ? shown.view.index : null;
  useEffect(() => {
    if (index !== null) seen(index);
  }, [index, seen]);
  const { box } = scene;

  const poke = useCallback(() => {
    if (reduceMotion) return;
    nudge.stopAnimation();
    Animated.sequence([
      Animated.timing(nudge, { toValue: 1, duration: metrics.nudgeIn, easing: trailEaseOut, useNativeDriver: nativeDriver }),
      Animated.spring(nudge, { toValue: 0, ...metrics.popSpring, useNativeDriver: nativeDriver }),
    ]).start();
  }, [nudge, reduceMotion]);

  const width = cardWidthFor(size, metrics.tipMaxWidth, metrics.gutter);
  const space = useMemo(() => ({ width, gap: metrics.tipGap, seatGap: metrics.kaelGap, gutter: metrics.gutter, minRoom: metrics.tipMinRoom, beakInset: metrics.beakInset, top: insets.top, bottom: insets.bottom }), [insets.bottom, insets.top, width]);
  const { kind } = shown.view;
  const whole = kind === 'stop' || content.key !== shown.key ? 0 : content.height + metrics.tipBorder + metrics.tipBorder + metrics.headroom[kind];
  const placement = placeTip(shown.box, shown.seat, size, { ...space, minRoom: Math.max(space.minRoom, whole) });
  const { seat } = scene;
  const dots = useMemo(() => {
    if (box === null || seat === null) return [];
    const path = trailDots(seat, box, { gap: metrics.dotGap, bend: metrics.dotBend, clear: metrics.dotClear, max: metrics.dotMax });
    return openDots(path, box, placeTip(box, seat, size, space), size, { width: space.width, reach: metrics.dotCover, least: metrics.dotLeast });
  }, [box, seat, size, space]);
  const stop = shown.view.kind === 'stop' ? shown.view : null;
  const gesture = stop?.settled ? 'look' : stop?.stop.gesture;
  const below = placement.side === 'below';
  const lift = (reduceMotion ? 0 : metrics.tipLift) * (below ? -1 : 1);
  const beakX = placement.beak ?? width / 2;
  const hand = pending || stale || box === null || (gesture !== 'tap' && gesture !== 'slide') ? null : handPoint(box, gesture === 'slide');
  const crowned = kind === 'finale';
  const covered = kind !== 'stop' && placement.side === 'over';

  return <>
    <TrailVeil box={box} seat={covered ? null : seat} size={size} role={trail.role}/>
    <Shield box={box} onNudge={poke}/>
    {dots.length === 0 ? null : <TrailDots key={`dots-${scene.key}`} dots={dots} role={trail.role}/>}
    <TrailRing box={box} role={trail.role}/>
    <Animated.View
      testID="trail-tip"
      pointerEvents={pending || stale ? 'none' : 'auto'}
      style={[styles.tip, below ? { top: placement.offset } : { bottom: placement.offset }, { left: placement.left, width, maxHeight: placement.room - metrics.headroom[kind], opacity: motion, transformOrigin: `${beakX}px ${below ? '0%' : '100%'}`, transform: reduceMotion ? [] : [
        { translateY: Animated.add(motion.interpolate({ inputRange: [0, 1], outputRange: [lift, 0] }), nudge.interpolate({ inputRange: [0, 1], outputRange: [0, -metrics.nudgeLift] })) },
        { scale: motion.interpolate({ inputRange: [0, 1], outputRange: [metrics.tipScaleFrom, 1] }) },
      ] }]}
    >
      {placement.beak === null ? null : <View style={[styles.beak, { left: placement.beak - metrics.beakHalf }, below ? styles.beakUp : styles.beakDown]}/>}
      <View style={styles.bubble}>
        <ScrollView testID="trail-scroll" onContentSizeChange={(_, height) => setContent({ key: shown.key, height })} bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll} contentContainerStyle={[styles.scrollContent, crowned && styles.crowned]}>
          <TrailTip key={shown.key} trail={trail} view={shown.view} language={language}/>
        </ScrollView>
      </View>
      {crowned ? <TrailTrophy role={trail.role}/> : null}
    </Animated.View>
    {hand === null ? null : <TrailHand key={`hand-${shown.key}`} point={hand} slide={gesture === 'slide'} over={hand.y + metrics.handSize > size.height} role={trail.role}/>}
  </>;
}

export function TrailLayer({ place }: { place: TrailPlace }) {
  const trail = useTrail();
  return trail === null ? null : <LiveLayer trail={trail} place={place}/>;
}

function LiveLayer({ trail, place }: { trail: TrailValue; place: TrailPlace }) {
  const { reduceMotion } = useGlassAccessibility();
  const insets = useSafeAreaInsets();
  const [node, setNode] = useState<HostInstance | null>(null);
  const [size, setSize] = useState<OverlaySize | null>(null);
  const [veil] = useState(() => new Animated.Value(0));
  const view = trail.place === place ? trail.view : null;
  const scene = useScene(view, node, size, insets.top);
  const [kept, setKept] = useState<Readonly<{ trail: TrailValue; scene: Scene }> | null>(null);
  if (scene !== null && (kept?.scene !== scene || kept.trail !== trail)) setKept({ trail, scene });
  const visible = scene !== null;
  const { skip } = trail;
  const kind = scene?.view.kind;

  useEffect(() => {
    if (visible) Keyboard.dismiss();
    const animation = Animated.timing(veil, { toValue: visible ? 1 : 0, duration: reduceMotion ? metrics.reducedDuration : visible ? metrics.veilDuration : metrics.veilExit, delay: visible || reduceMotion ? 0 : metrics.veilLinger, easing: trailEaseOut, useNativeDriver: nativeDriver });
    animation.start(({ finished }) => { if (finished && !visible) setKept(null); });
    return () => animation.stop();
  }, [reduceMotion, veil, visible]);

  useEffect(() => {
    if (kind === undefined) return undefined;
    if (Platform.OS === 'web') {
      const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') skip(); };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }
    if (kind === 'stop') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { skip(); return true; });
    return () => subscription.remove();
  }, [kind, skip]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(current => current !== null && current.width === width && current.height === height ? current : { width, height });
  };
  if (trail.view === null && kept === null) return null;
  const drawn = kept;
  return <Animated.View ref={setNode} onLayout={onLayout} testID="trail-layer" pointerEvents={visible ? 'box-none' : 'none'} style={[styles.layer, { opacity: veil }]}>
    {drawn === null || size === null ? null : <Stage trail={drawn.trail} scene={drawn.scene} size={size} pending={view === null || viewKey(view) !== drawn.scene.key}/>}
  </Animated.View>;
}

export function TrailSurface({ place, children }: { place: TrailPlace | null; children: ReactNode }) {
  return <OnboardingTargetsProvider>
    <View style={styles.surface}>
      {children}
      {place === null ? null : <TrailLayer place={place}/>}
    </View>
  </OnboardingTargetsProvider>;
}

const styles = StyleSheet.create({
  surface: { flex: 1 },
  layer: { ...StyleSheet.absoluteFill, zIndex: metrics.layer, overflow: 'hidden' },
  shield: { position: 'absolute' },
  tip: { position: 'absolute' },
  bubble: { borderRadius: metrics.tipRadius, borderWidth: metrics.tipBorder, borderColor: colors.border, backgroundColor: colors.surface, boxShadow: colors.shadow, flexShrink: 1 },
  scroll: { flexGrow: 0, borderRadius: metrics.tipRadius },
  scrollContent: { padding: metrics.tipPadding },
  crowned: { paddingTop: metrics.heroTop },
  beak: { position: 'absolute', width: metrics.beakSize, height: metrics.beakSize, borderRadius: metrics.beakRadius, backgroundColor: colors.surface, transform: [{ rotate: '45deg' }] },
  beakUp: { top: -metrics.beakSink },
  beakDown: { bottom: -metrics.beakSink },
});
