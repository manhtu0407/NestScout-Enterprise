import { useLayoutEffect, useRef, useState } from 'react';
import { Animated } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';

type SwapMotion = { swapSpring: { stiffness: number; damping: number; mass: number }; swapShift: number; swapScale: number };

export function useContentSwap(value: string, motion: SwapMotion) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(1));
  const shown = useRef(value);
  useLayoutEffect(() => {
    const changed = shown.current !== value;
    shown.current = value;
    if (reduceMotion || !changed) {
      progress.setValue(1);
      return undefined;
    }
    progress.setValue(0);
    const animation = Animated.spring(progress, { toValue: 1, ...motion.swapSpring, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [value, motion, reduceMotion, progress]);
  return {
    opacity: progress,
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.swapShift, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.swapScale, 1] }) },
    ],
  };
}
