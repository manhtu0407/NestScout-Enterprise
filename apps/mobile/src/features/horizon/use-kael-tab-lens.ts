import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, PanResponder } from 'react-native';
import type { GestureResponderEvent } from 'react-native';

import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';

import { dragFrame, evenFrames, landingIndex } from './fluid-tabs';

const bar = horizonLayout.kaelTabBar;
const lens = horizonLayout.kaelTabLens;
const gesture = horizonLayout.fluidTabs;

export type LensStart = { position: number; velocity: number };

type Options = { index: number; count: number; reduceMotion: boolean; onLand: (index: number, start: LensStart) => void };

const positionOf = (left: number) => (left - bar.padding) / bar.itemWidth;
const leftOf = (position: number) => bar.padding + position * bar.itemWidth;

function createLens(initial: Options, start: LensStart) {
  const lead = new Animated.Value(start.position);
  const trail = new Animated.Value(start.position);
  const press = new Animated.Value(0);
  let live = initial;
  let armed = false;
  let dragging = false;
  let under = initial.index;
  let grabbed: number | null = null;
  let carried = start.velocity;
  let target: number | null = null;

  const frames = () => evenFrames(bar.itemWidth * live.count + bar.padding * 2, bar.padding, live.count);
  const at = (dx: number) => dragFrame(frames(), grabbed ?? leftOf(live.index), dx, gesture.rubberBand);
  const glide = (position: number, velocity = 0) => {
    target = position;
    if (live.reduceMotion) {
      lead.setValue(position);
      trail.setValue(position);
      return;
    }
    Animated.spring(lead, { toValue: position, ...lens.leadSpring, ...(velocity === 0 ? null : { velocity }), useNativeDriver: nativeDriver }).start();
    Animated.spring(trail, { toValue: position, ...lens.trailSpring, useNativeDriver: nativeDriver }).start();
  };
  const lift = (toValue: number) => {
    if (live.reduceMotion) press.setValue(toValue);
    else Animated.spring(press, { toValue, ...lens.pressSpring, useNativeDriver: nativeDriver }).start();
  };
  const finish = (dx: number, speed: number) => {
    const held = at(dx);
    const next = landingIndex(frames(), held.left + held.width / 2, speed, gesture.deceleration);
    const velocity = speed * 1000 / bar.itemWidth;
    dragging = false;
    lift(0);
    glide(next, velocity);
    if (next !== live.index) live.onLand(next, { position: positionOf(held.left), velocity });
  };
  const responder = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => armed && !live.reduceMotion,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      dragging = true;
      under = live.index;
      grabbed = null;
      lead.stopAnimation(position => { grabbed = leftOf(position); });
      lift(1);
    },
    onPanResponderMove: (_event, move) => {
      if (grabbed === null) return;
      const held = at(move.dx);
      const position = positionOf(held.left);
      lead.setValue(position);
      Animated.spring(trail, { toValue: position, ...lens.trailSpring, useNativeDriver: nativeDriver }).start();
      const reached = landingIndex(frames(), held.left + held.width / 2, 0, gesture.deceleration);
      if (reached === under) return;
      under = reached;
      void Haptics.selectionAsync();
    },
    onPanResponderRelease: (_event, move) => finish(move.dx, move.vx),
    onPanResponderTerminate: () => {
      dragging = false;
      lift(0);
      glide(live.index);
    },
  });

  return {
    lead,
    trail,
    press,
    slotHandlers: (position: number) => ({
      ...responder.panHandlers,
      onStartShouldSetResponderCapture: (event: GestureResponderEvent) => {
        armed = position === live.index;
        return responder.panHandlers.onStartShouldSetResponderCapture?.(event) ?? false;
      },
    }),
    sync: (next: Options) => { live = next; },
    settle: (position: number) => {
      if (dragging || (target === position && !live.reduceMotion)) return;
      glide(position, carried);
      carried = 0;
    },
    raise: () => lift(1),
    letGo: () => { if (!dragging) lift(0); },
    stop: () => { for (const value of [lead, trail, press]) value.stopAnimation(); },
  };
}

export function useKaelTabLens(options: Options, start: LensStart) {
  const [motion] = useState(() => createLens(options, start));
  const { index, reduceMotion } = options;
  useEffect(() => { motion.sync(options); });
  useEffect(() => motion.stop, [motion]);
  useEffect(() => { motion.settle(index); }, [index, motion, reduceMotion]);

  const { lead, trail, press, slotHandlers, raise, letGo } = motion;
  const gap = Animated.subtract(lead, trail);
  const span = (lens.maxStretch - 1) / lens.stretch;
  const stretch = gap.interpolate({ inputRange: [-span, 0, span], outputRange: [lens.maxStretch, 1, lens.maxStretch], extrapolate: 'clamp' });
  const depth = (1 - lens.minSquash) / lens.squash;
  const squash = gap.interpolate({ inputRange: [-depth, 0, depth], outputRange: [lens.minSquash, 1, lens.minSquash], extrapolate: 'clamp' });
  const lifted = (to: number) => press.interpolate({ inputRange: [0, 1], outputRange: [1, reduceMotion ? 1 : to] });
  const transform = [
    { translateX: Animated.multiply(Animated.add(lead, trail), bar.itemWidth / 2) },
    { scaleX: Animated.multiply(stretch, lifted(lens.liftX)) },
    { scaleY: Animated.multiply(squash, lifted(lens.liftY)) },
  ];
  return { lead, press, transform, slotHandlers, raise, letGo };
}
