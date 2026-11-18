import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.glass;

type TransparencyAccessibility = typeof AccessibilityInfo & { isReduceTransparencyEnabled?: () => Promise<boolean> };

type SystemAccessibility = { systemReduceMotion: boolean; reduceTransparency: boolean; motionKnown: boolean };

const initialAccessibility: SystemAccessibility = { systemReduceMotion: false, reduceTransparency: false, motionKnown: false };

let current = initialAccessibility;
let disconnect: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(change: Partial<SystemAccessibility>) {
  const next = { ...current, ...change };
  if (next.systemReduceMotion === current.systemReduceMotion && next.reduceTransparency === current.reduceTransparency && next.motionKnown === current.motionKnown) return;
  current = next;
  listeners.forEach(listener => listener());
}

function connect(): () => void {
  const info: TransparencyAccessibility = AccessibilityInfo;
  let live = true;
  const changed = { motion: false, transparency: false };
  info.isReduceMotionEnabled().then(value => { if (live && !changed.motion) publish({ systemReduceMotion: value, motionKnown: true }); }).catch(() => { if (live) publish({ systemReduceMotion: true, motionKnown: true }); });
  info.isReduceTransparencyEnabled?.().then(value => { if (live && !changed.transparency) publish({ reduceTransparency: value }); }).catch(() => undefined);
  const motion = info.addEventListener('reduceMotionChanged', value => { changed.motion = true; publish({ systemReduceMotion: value, motionKnown: true }); });
  const transparency = info.addEventListener('reduceTransparencyChanged', value => { changed.transparency = true; publish({ reduceTransparency: value }); });
  return () => { live = false; motion.remove(); transparency.remove(); };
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
  return { reduceMotion: !system.motionKnown || system.systemReduceMotion || preferredReduceMotion, reduceTransparency: system.reduceTransparency };
}

export function usePressFeedback(reduceMotion: boolean) {
  const [press] = useState(() => new Animated.Value(0));
  useEffect(() => () => press.stopAnimation(), [press]);
  const move = (toValue: number) => {
    if (reduceMotion) { press.setValue(toValue); return; }
    Animated.spring(press, { toValue, ...metrics.pressSpring, useNativeDriver: true }).start();
  };
  const scale = reduceMotion ? 1 : press.interpolate({ inputRange: [0, 1], outputRange: [1, metrics.pressScale] });
  return { press, scale, pressIn: () => move(1), pressOut: () => move(0) };
}
