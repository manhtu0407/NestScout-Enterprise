import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { evenFrames, fluidTrackStyle, useFluidTabs } from './fluid-tabs';

const metrics = horizonLayout.workerEarnings;
const colors = horizonColors.workerEarnings;

type Props<Key extends string> = { items: readonly { key: Key; label: string }[]; selected: Key; onSelect: (key: Key) => void };

export function EarningsSegments<Key extends string>({ items, selected, onSelect }: Props<Key>) {
  const { reduceMotion } = useGlassAccessibility();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, items.findIndex(item => item.key === selected));
  const count = items.length;
  const frames = useMemo(() => evenFrames(width, metrics.segmentPadding, count), [width, count]);
  const choose = (next: number) => {
    const item = items[next];
    if (item && item.key !== selected) onSelect(item.key);
  };
  const fluid = useFluidTabs({ frames, index, onChange: choose, draggable: true, reduceMotion });

  return (
    <View {...fluid.panHandlers} accessibilityRole="tablist" onLayout={event => setWidth(event.nativeEvent.layout.width)} style={[styles.segments, fluidTrackStyle]}>
      {fluid.placed ? <Animated.View pointerEvents="none" style={[styles.thumb, { left: fluid.left, width: fluid.width, transform: [{ scale: fluid.scale }] }]} /> : null}
      {items.map((item, position) => {
        const active = item.key === selected;
        const lit = position === fluid.activeIndex;
        return (
          <View key={item.key} onStartShouldSetResponderCapture={() => fluid.touch(position)} style={styles.slot}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (active) return;
                void Haptics.selectionAsync();
                onSelect(item.key);
              }}
              onPressIn={fluid.pressIn}
              onPressOut={fluid.pressOut}
              style={styles.segment}
            >
              <Text style={[styles.segmentText, lit && styles.segmentTextActive]}>{item.label}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

function innerSpan(size: number, padding: number): number {
  return size - padding * 2;
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', padding: metrics.segmentPadding, borderRadius: metrics.segmentRadius, backgroundColor: colors.segmentTrack },
  thumb: { position: 'absolute', top: metrics.segmentPadding, bottom: metrics.segmentPadding, borderRadius: metrics.segmentRadius - metrics.segmentPadding, backgroundColor: colors.segmentActive, boxShadow: '0 1px 3px rgba(17,22,28,0.12)' },
  slot: { flex: 1 },
  segment: { height: innerSpan(metrics.segmentHeight, metrics.segmentPadding), alignItems: 'center', justifyContent: 'center' },
  segmentText: { color: colors.segmentText, fontSize: metrics.segmentSize, fontWeight: horizonLayout.earningsSegmentsStyle.segmentTextFontWeight },
  segmentTextActive: { color: colors.segmentActiveText },
});
