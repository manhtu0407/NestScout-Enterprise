import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { notificationArt } from './notification-art';
import { glyphMotions } from './notification-look';
import type { NotificationLook } from './notification-look';

const metrics = horizonLayout.notificationGlyph;
const colors = horizonColors.notificationGlyph;
const arrive = Easing.bezier(0.23, 1, 0.32, 1);

export function NotificationGlyph({ look, still = false }: { look: NotificationLook; still?: boolean }) {
  const { reduceMotion: preferred } = useGlassAccessibility();
  const reduceMotion = preferred || still;
  const motion = glyphMotions[look.motion];
  const tone = colors[look.tone];
  const [x] = useState(() => new Animated.Value(motion.x ?? 0));
  const [y] = useState(() => new Animated.Value(motion.y ?? 0));
  const [turn] = useState(() => new Animated.Value(motion.turn ?? 0));
  const [grow] = useState(() => new Animated.Value(motion.scale ?? 1));
  const [appear] = useState(() => new Animated.Value(0));
  const [ring] = useState(() => new Animated.Value(0));

  useEffect(() => {
    appear.setValue(0);
    ring.setValue(0);
    if (reduceMotion) {
      x.setValue(0);
      y.setValue(0);
      turn.setValue(0);
      grow.setValue(1);
      if (still) {
        appear.setValue(1);
        return undefined;
      }
      const fade = Animated.timing(appear, { toValue: 1, duration: metrics.reducedDuration, useNativeDriver: nativeDriver });
      fade.start();
      return () => fade.stop();
    }
    x.setValue(motion.x ?? 0);
    y.setValue(motion.y ?? 0);
    turn.setValue(motion.turn ?? 0);
    grow.setValue(motion.scale ?? 1);
    const settle = (value: Animated.Value, toValue: number) => Animated.spring(value, { toValue, ...metrics.springs[motion.spring], useNativeDriver: nativeDriver });
    const run = Animated.parallel([
      settle(x, 0),
      settle(y, 0),
      settle(turn, 0),
      settle(grow, 1),
      Animated.timing(appear, { toValue: 1, duration: metrics.fade, easing: arrive, useNativeDriver: nativeDriver }),
      ...(motion.ring === undefined ? [] : [Animated.sequence([Animated.delay(motion.ring), Animated.timing(ring, { toValue: 1, duration: metrics.ring.duration, easing: arrive, useNativeDriver: nativeDriver })])]),
    ]);
    const timer = setTimeout(() => run.start(), metrics.delay);
    return () => {
      clearTimeout(timer);
      run.stop();
    };
  }, [appear, grow, motion, reduceMotion, ring, still, turn, x, y]);

  const transform = [
    { translateX: x },
    { translateY: y },
    { rotate: turn.interpolate({ inputRange: [-360, 360], outputRange: ['-360deg', '360deg'] }) },
    { scale: grow },
  ];

  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.frame}>
      {motion.ring !== undefined && !reduceMotion && (
        <Animated.View
          style={[styles.ring, {
            borderColor: tone.ink,
            opacity: ring.interpolate({ inputRange: [0, metrics.ring.peakAt, 1], outputRange: [0, metrics.ring.peak, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, metrics.ring.scale] }) }],
          }]}
        />
      )}
      <View style={[styles.tile, { backgroundColor: tone.fill }]} />
      <Animated.Image source={notificationArt[look.art]} accessibilityIgnoresInvertColors style={[styles.figure, { opacity: appear, transform }]} />
    </View>
  );
}

const tile = { position: 'absolute', left: metrics.tile.inset, right: metrics.tile.inset, bottom: 0, height: metrics.tile.height, borderRadius: metrics.tile.radius, borderCurve: 'continuous' } as const;

const styles = StyleSheet.create({
  frame: { width: metrics.size, height: metrics.size },
  tile,
  figure: { position: 'absolute', width: metrics.figure.size, height: metrics.figure.size, left: metrics.figure.left, bottom: metrics.figure.bottom, transformOrigin: metrics.figure.origin },
  ring: { ...tile, borderWidth: metrics.ring.width },
});
