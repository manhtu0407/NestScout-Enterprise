import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';

import { useGlassAccessibility, SwipeShield } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';
import { fluidTrackStyle, useFluidTabs } from './fluid-tabs';

const metrics = horizonLayout.workerJobs;
const colors = horizonColors.workerJobs;
const inset = horizonLayout.requestsScreen.paddingHorizontal;
const chipEasing = Easing.bezier(0.23, 1, 0.32, 1);

type Frame = { x: number; width: number; height: number };

export type SlidingChipItem = { key: string; label: string; count?: number; note?: string; accessibilityLabel?: string };

type Props = {
  items: readonly SlidingChipItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
  role?: 'tab' | 'radio';
  inset?: boolean;
};

export function SlidingChips({ items, selectedKey, onSelect, role = 'tab', inset: padded = true }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const viewport = useRef(0);
  const content = useRef(0);
  const scrolled = useRef(false);
  const [frames, setFrames] = useState<Readonly<Record<string, Frame>>>({});
  const [fits, setFits] = useState(false);
  const [measured, setMeasured] = useState(0);
  const index = items.findIndex(item => item.key === selectedKey);
  const ordered = items.flatMap(item => frames[item.key] ?? []);
  const shown = index >= 0 && ordered.length === items.length ? ordered : [];
  const choose = (next: number) => {
    const item = items[next];
    if (item && item.key !== selectedKey) onSelect(item.key);
  };
  const fluid = useFluidTabs({ frames: shown, index, onChange: choose, draggable: fits, reduceMotion });
  const pillHeight = frames[selectedKey]?.height ?? 0;
  const measure = () => {
    setFits(viewport.current > 0 && content.current > 0 && content.current <= viewport.current);
    setMeasured(value => value + 1);
  };

  useEffect(() => {
    const frame = frames[selectedKey];
    if (!frame || viewport.current <= 0) return;
    const maxX = Math.max(0, content.current - viewport.current);
    const target = Math.min(maxX, Math.max(0, frame.x + frame.width / 2 - viewport.current / 2));
    scrollRef.current?.scrollTo({ x: target, animated: scrolled.current && !reduceMotion });
    scrolled.current = true;
  }, [selectedKey, frames, measured, reduceMotion]);

  const select = (key: string) => {
    if (key === selectedKey) return;
    void Haptics.selectionAsync();
    onSelect(key);
  };

  return (
    <SwipeShield>
      <ScrollView
        ref={scrollRef}
        horizontal
        accessibilityRole={role === 'tab' ? 'tablist' : 'radiogroup'}
        showsHorizontalScrollIndicator={false}
        scrollEnabled={!fits}
        bounces
        alwaysBounceHorizontal={!fits}
        decelerationRate="fast"
        onLayout={event => { viewport.current = event.nativeEvent.layout.width; measure(); }}
        onContentSizeChange={width => { content.current = width; measure(); }}
        style={styles.scroll}
        contentContainerStyle={padded && styles.rowInset}
      >
        <View {...fluid.panHandlers} style={[styles.chips, fits && fluidTrackStyle]}>
          {fluid.placed && pillHeight > 0 ? <Animated.View pointerEvents="none" style={[styles.pill, { left: fluid.left, width: fluid.width, height: pillHeight, transform: [{ scale: fluid.scale }] }]} /> : null}
          {items.map((item, position) => (
            <Chip
              key={item.key}
              item={item}
              role={role}
              selected={item.key === selectedKey}
              lit={position === fluid.activeIndex}
              reduceMotion={reduceMotion}
              onPress={() => select(item.key)}
              onTouch={() => fluid.touch(position)}
              onPressIn={fluid.pressIn}
              onPressOut={fluid.pressOut}
              onFrame={({ x, width, height }) => setFrames(current => {
                const known = current[item.key];
                return known && known.x === x && known.width === width && known.height === height ? current : { ...current, [item.key]: { x, width, height } };
              })}
            />
          ))}
        </View>
      </ScrollView>
    </SwipeShield>
  );
}

type ChipProps = { item: SlidingChipItem; role: 'tab' | 'radio'; selected: boolean; lit: boolean; reduceMotion: boolean; onPress: () => void; onTouch: () => boolean; onPressIn: () => void; onPressOut: () => void; onFrame: (frame: Frame) => void };

function Chip({ item, role, selected, lit, reduceMotion, onPress, onTouch, onPressIn, onPressOut, onFrame }: ChipProps) {
  const [progress] = useState(() => new Animated.Value(lit ? 1 : 0));
  useEffect(() => {
    const fade = Animated.timing(progress, {
      toValue: lit ? 1 : 0,
      duration: reduceMotion ? metrics.chipReducedDuration : metrics.chipFadeDuration,
      easing: chipEasing,
      useNativeDriver: false,
    });
    fade.start();
    return () => fade.stop();
  }, [progress, reduceMotion, lit]);
  const chipColors = useHorizonPalette().workerJobs;
  const fill = progress.interpolate({ inputRange: [0, 1], outputRange: [chipColors.chipFill, chipColors.chipClearFill] });
  const labelColor = progress.interpolate({ inputRange: [0, 1], outputRange: [chipColors.chipText, chipColors.chipActiveText] });
  const countFill = progress.interpolate({ inputRange: [0, 1], outputRange: [chipColors.chipCountFill, chipColors.chipActiveCountFill] });
  const countColor = progress.interpolate({ inputRange: [0, 1], outputRange: [chipColors.chipCountText, chipColors.chipActiveText] });
  const hasCount = item.count !== undefined && (item.note === undefined || item.count > 0);
  const spoken = [item.label, item.count !== undefined ? String(item.count) : null, item.note ?? null].filter(part => part !== null).join(', ');
  return (
    <View onStartShouldSetResponderCapture={onTouch} onLayout={event => onFrame(event.nativeEvent.layout)}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={item.accessibilityLabel ?? spoken}
        accessibilityState={role === 'tab' ? { selected } : { checked: selected }}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
      >
        <Animated.View style={[styles.chip, { backgroundColor: fill }]}>
          <Animated.Text style={[styles.label, { color: labelColor }]}>{item.label}</Animated.Text>
          {hasCount ? (
            <Animated.View style={[styles.count, { backgroundColor: countFill }]}>
              <Animated.Text style={[styles.countText, { color: countColor }]}>{item.count}</Animated.Text>
            </Animated.View>
          ) : null}
          {item.note !== undefined ? (
            <Animated.View style={[styles.count, styles.note, { backgroundColor: countFill }]}>
              <Animated.Text style={[styles.noteText, { color: countColor }]}>{item.note}</Animated.Text>
            </Animated.View>
          ) : null}
        </Animated.View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 0 },
  chips: { flexDirection: 'row', gap: metrics.chipsGap },
  rowInset: { paddingHorizontal: inset },
  pill: { position: 'absolute', top: 0, borderRadius: metrics.chipRadius, backgroundColor: colors.chipActiveFill },
  chip: { minHeight: metrics.chipHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.chipInnerGap, paddingHorizontal: metrics.chipPaddingHorizontal, borderRadius: metrics.chipRadius },
  label: { fontSize: metrics.chipFontSize, fontWeight: metrics.chipFontWeight },
  count: { minWidth: metrics.chipCountMinWidth, height: metrics.chipCountHeight, paddingHorizontal: metrics.chipCountPadding, borderRadius: metrics.chipCountRadius, alignItems: 'center', justifyContent: 'center' },
  note: { paddingHorizontal: metrics.chipNotePadding },
  noteText: { fontSize: metrics.chipNoteSize, fontWeight: metrics.chipFontWeight },
  countText: { fontSize: metrics.chipCountSize, fontWeight: metrics.chipFontWeight, fontVariant: ['tabular-nums'] },
});
