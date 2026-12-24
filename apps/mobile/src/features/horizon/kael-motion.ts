import { useCallback, useEffect, useState } from 'react';
import { Animated, Easing } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';

const intro = horizonLayout.kaelIntro;

export const kaelTransition = { duration: 740, delay: 735, easing: Easing.bezier(0.22, 1, 0.36, 1) } as const;
export const kaelLanding = { duration: 690 } as const;
export const kaelReaction = { duration: 660 } as const;

const landingKeyframes = [
  { at: 0, y: -1, scaleX: 1, scaleY: 1 },
  { at: 0.18, y: 2, scaleX: 1.052, scaleY: 0.944 },
  { at: 0.38, y: -7, scaleX: 0.989, scaleY: 1.018 },
  { at: 0.65, y: 1, scaleX: 1.017, scaleY: 0.986 },
  { at: 0.82, y: -2, scaleX: 0.996, scaleY: 1.004 },
  { at: 1, y: 0, scaleX: 1, scaleY: 1 },
] as const;

const gentleReaction = {
  rotate: [0, -2, 1, 0],
  lift: [0, -1, 0, 0],
} as const;

const nodReaction = {
  rotate: [0, 3, -1, 0],
  lift: [0, 2, 0, 0],
} as const;

const reactionStops = [0, 0.32, 0.7, 1] as const;
const nodStops = [0, 0.38, 0.7, 1] as const;

export function useReduceMotion(): boolean {
  return useGlassAccessibility().reduceMotion;
}

export function useKaelMotion(chatActive: boolean, reduceMotion: boolean) {
  const progress = useState(() => new Animated.Value(chatActive ? 1 : 0))[0];
  const landing = useState(() => new Animated.Value(1))[0];
  const reaction = useState(() => new Animated.Value(1))[0];

  useEffect(() => {
    const transition = Animated.timing(progress, { toValue: chatActive ? 1 : 0, duration: reduceMotion ? intro.stillDuration : kaelTransition.duration, easing: reduceMotion ? Easing.linear : kaelTransition.easing, useNativeDriver: nativeDriver });
    transition.start();
    return () => transition.stop();
  }, [chatActive, progress, reduceMotion]);

  useEffect(() => {
    if (!chatActive || reduceMotion) {
      landing.setValue(1);
      return;
    }
    landing.setValue(0);
    let landingAnimation: Animated.CompositeAnimation | undefined;
    const timer = setTimeout(() => {
      landingAnimation = Animated.timing(landing, { toValue: 1, duration: kaelLanding.duration, easing: Easing.linear, useNativeDriver: nativeDriver });
      landingAnimation.start();
    }, kaelTransition.delay);
    return () => {
      clearTimeout(timer);
      landingAnimation?.stop();
    };
  }, [chatActive, landing, reduceMotion]);

  const react = useCallback(() => {
    if (reduceMotion) return;
    reaction.setValue(0);
    Animated.timing(reaction, { toValue: 1, duration: kaelReaction.duration, easing: Easing.linear, useNativeDriver: nativeDriver }).start();
  }, [reaction, reduceMotion]);

  return { progress, landing, reaction, react };
}

export function flightVisibility(progress: Animated.Value, reduceMotion: boolean) {
  return progress.interpolate({ inputRange: [0, 0.45, 0.55, 1], outputRange: reduceMotion ? [1, 0, 0, 1] : [1, 1, 1, 1] });
}

export function flightTransform(progress: Animated.Value, from: { x: number; y: number; scale: number }, seatScale: number, reduceMotion: boolean) {
  const inputRange = reduceMotion ? [0, 0.5, 0.501, 1] : Array.from({ length: intro.arcStops + 1 }, (_, index) => index / intro.arcStops);
  const left = reduceMotion ? [1, 1, 0, 0] : inputRange.map(at => 1 - at);
  const rise = Math.abs(from.y) * intro.arc;
  const hop = reduceMotion ? [0, 0, 0, 0] : inputRange.map(at => 4 * rise * at * (1 - at));
  return [
    { translateX: progress.interpolate({ inputRange, outputRange: left.map(share => from.x * share) }) },
    { translateY: progress.interpolate({ inputRange, outputRange: left.map((share, index) => from.y * share - hop[index]!) }) },
    { scale: progress.interpolate({ inputRange, outputRange: left.map(share => seatScale + (from.scale - seatScale) * share) }) },
  ];
}

export function landingTransform(value: Animated.Value, pivotDistance: number) {
  const input = landingKeyframes.map(frame => frame.at);
  return [
    { translateY: value.interpolate({ inputRange: input, outputRange: landingKeyframes.map(frame => frame.y + pivotDistance * (1 - frame.scaleY)) }) },
    { scaleX: value.interpolate({ inputRange: input, outputRange: landingKeyframes.map(frame => frame.scaleX) }) },
    { scaleY: value.interpolate({ inputRange: input, outputRange: landingKeyframes.map(frame => frame.scaleY) }) },
  ];
}

export function reactionTransform(value: Animated.Value, nod: boolean) {
  const profile = nod ? nodReaction : gentleReaction;
  const stops = nod ? nodStops : reactionStops;
  return [
    { rotate: value.interpolate({ inputRange: [...stops], outputRange: profile.rotate.map(degrees => `${degrees}deg`) }) },
    { translateY: value.interpolate({ inputRange: [...stops], outputRange: [...profile.lift] }) },
  ];
}
