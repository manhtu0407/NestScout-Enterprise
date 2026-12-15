import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Platform } from 'react-native';
import type { RefObject } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent, ViewInstance } from 'react-native';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.glass;

type TransparencyAccessibility = typeof AccessibilityInfo & { isReduceTransparencyEnabled?: () => Promise<boolean> };

type SystemAccessibility = { systemReduceMotion: boolean; reduceTransparency: boolean; increaseContrast: boolean; motionKnown: boolean };

const initialAccessibility: SystemAccessibility = { systemReduceMotion: false, reduceTransparency: false, increaseContrast: false, motionKnown: false };

const webQueries = { reduceTransparency: '(prefers-reduced-transparency: reduce)', increaseContrast: '(prefers-contrast: more)' } as const;

let current = initialAccessibility;
let disconnect: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(change: Partial<SystemAccessibility>) {
  const next = { ...current, ...change };
  if (next.systemReduceMotion === current.systemReduceMotion && next.reduceTransparency === current.reduceTransparency && next.increaseContrast === current.increaseContrast && next.motionKnown === current.motionKnown) return;
  current = next;
  listeners.forEach(listener => listener());
}

function watchWebQuery(key: keyof typeof webQueries): () => void {
  const media = typeof window !== 'undefined' ? window.matchMedia?.(webQueries[key]) : undefined;
  if (!media) return () => undefined;
  const update = () => publish({ [key]: media.matches });
  update();
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

function watchContrast(info: typeof AccessibilityInfo): () => void {
  if (Platform.OS === 'web') {
    const stops = [watchWebQuery('increaseContrast'), watchWebQuery('reduceTransparency')];
    return () => stops.forEach(stop => stop());
  }
  const ios = Platform.OS === 'ios';
  let live = true;
  let changed = false;
  const query = ios ? info.isDarkerSystemColorsEnabled : info.isHighTextContrastEnabled;
  query?.call(info)?.then(value => { if (live && !changed) publish({ increaseContrast: value }); }).catch(() => undefined);
  const subscription = info.addEventListener(ios ? 'darkerSystemColorsChanged' : 'highTextContrastChanged', value => { changed = true; publish({ increaseContrast: value }); });
  return () => { live = false; subscription.remove(); };
}

function connect(): () => void {
  const info: TransparencyAccessibility = AccessibilityInfo;
  let live = true;
  const changed = { motion: false, transparency: false };
  info.isReduceMotionEnabled().then(value => { if (live && !changed.motion) publish({ systemReduceMotion: value, motionKnown: true }); }).catch(() => { if (live) publish({ systemReduceMotion: true, motionKnown: true }); });
  info.isReduceTransparencyEnabled?.().then(value => { if (live && !changed.transparency) publish({ reduceTransparency: value }); }).catch(() => undefined);
  const motion = info.addEventListener('reduceMotionChanged', value => { changed.motion = true; publish({ systemReduceMotion: value, motionKnown: true }); });
  const transparency = info.addEventListener('reduceTransparencyChanged', value => { changed.transparency = true; publish({ reduceTransparency: value }); });
  const stopContrast = watchContrast(AccessibilityInfo);
  return () => { live = false; motion.remove(); transparency.remove(); stopContrast(); };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) disconnect = connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    disconnect?.();
    disconnect = null;
  };
}

export function useGlassAccessibility() {
  const system = useSyncExternalStore(subscribe, () => current, () => initialAccessibility);
  const preferredReduceMotion = usePreferences().reduceMotion;
  return { reduceMotion: !system.motionKnown || system.systemReduceMotion || preferredReduceMotion, reduceTransparency: system.reduceTransparency, increaseContrast: system.increaseContrast };
}

type Size = { width: number; height: number };

export function glassLiftScale({ width, height }: Size): number {
  const longest = Math.max(width, height);
  return longest > 0 ? Math.min(metrics.lift.maxScale, 1 + metrics.lift.grow / longest) : 1;
}

export function glassPull(dx: number, dy: number, { width, height }: Size) {
  const rest = { x: 0, y: 0, stretchX: 1, stretchY: 1 };
  if (width <= 0 || height <= 0) return rest;
  const aspect = width / height;
  const alongX = dx / aspect;
  const length = Math.hypot(alongX, dy);
  if (!length) return rest;
  const unitX = alongX / length;
  const unitY = dy / length;
  const rubber = 1 - 1 / (1 + length / height / (metrics.lift.rubber * aspect));
  const stretch = 1 + (metrics.lift.stretch / height) * rubber * Math.abs(Math.abs(unitX) - Math.abs(unitY));
  const horizontal = Math.abs(unitX) > Math.abs(unitY);
  return {
    x: unitX * metrics.lift.pull * rubber,
    y: unitY * metrics.lift.pull * rubber,
    stretchX: horizontal ? stretch : 1 / stretch,
    stretchY: horizontal ? 1 / stretch : stretch,
  };
}

type PressPoint = { pageX: number; pageY: number };

function pressPoint(event?: GestureResponderEvent): PressPoint | null {
  const point = event?.nativeEvent;
  return point && Number.isFinite(point.pageX) && Number.isFinite(point.pageY) ? { pageX: point.pageX, pageY: point.pageY } : null;
}

export function useGlassLift(node: RefObject<ViewInstance | null>, reduceMotion: boolean) {
  const [values] = useState(() => ({
    press: new Animated.Value(0), pullX: new Animated.Value(0), pullY: new Animated.Value(0),
    stretchX: new Animated.Value(1), stretchY: new Animated.Value(1), glowX: new Animated.Value(0), glowY: new Animated.Value(0),
  }));
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const origin = useRef<PressPoint | null>(null);
  useEffect(() => () => Object.values(values).forEach(value => value.stopAnimation()), [values]);

  const settle = (targets: readonly (readonly [Animated.Value, number])[], spring: { damping: number; stiffness: number; mass: number }) => {
    targets.forEach(([value, toValue]) => {
      if (reduceMotion) { value.setValue(toValue); return; }
      Animated.spring(value, { toValue, ...spring, useNativeDriver: nativeDriver }).start();
    });
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
  };
  const onPressIn = (event?: GestureResponderEvent) => {
    const point = pressPoint(event);
    origin.current = point;
    values.glowX.setValue(size.width / 2);
    values.glowY.setValue(size.height / 2);
    if (point) node.current?.measureInWindow((x, y) => {
      if (origin.current !== point) return;
      values.glowX.setValue(point.pageX - x);
      values.glowY.setValue(point.pageY - y);
    });
    settle([[values.press, 1]], metrics.lift.pressSpring);
  };
  const onPressMove = (event?: GestureResponderEvent) => {
    const start = origin.current;
    const point = pressPoint(event);
    if (!start || !point || reduceMotion) return;
    const pull = glassPull(point.pageX - start.pageX, point.pageY - start.pageY, size);
    settle([[values.pullX, pull.x], [values.pullY, pull.y], [values.stretchX, pull.stretchX], [values.stretchY, pull.stretchY]], metrics.lift.pressSpring);
  };
  const onPressOut = () => {
    origin.current = null;
    settle([[values.press, 0], [values.pullX, 0], [values.pullY, 0], [values.stretchX, 1], [values.stretchY, 1]], metrics.lift.releaseSpring);
  };

  const transform = reduceMotion ? [] : [
    { translateX: values.pullX }, { translateY: values.pullY },
    { scale: values.press.interpolate({ inputRange: [0, 1], outputRange: [1, glassLiftScale(size)] }) },
    { scaleX: values.stretchX }, { scaleY: values.stretchY },
  ];
  return { transform, glow: { press: values.press, x: values.glowX, y: values.glowY }, onLayout, onPressIn, onPressMove, onPressOut };
}

export function usePressFeedback(reduceMotion: boolean) {
  const [press] = useState(() => new Animated.Value(0));
  useEffect(() => () => press.stopAnimation(), [press]);
  const move = (toValue: number) => {
    if (reduceMotion) { press.setValue(toValue); return; }
    Animated.spring(press, { toValue, ...metrics.pressSpring, useNativeDriver: nativeDriver }).start();
  };
  const scale = reduceMotion ? 1 : press.interpolate({ inputRange: [0, 1], outputRange: [1, metrics.pressScale] });
  return { press, scale, pressIn: () => move(1), pressOut: () => move(0) };
}
