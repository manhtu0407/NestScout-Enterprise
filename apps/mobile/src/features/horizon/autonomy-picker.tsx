import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import type { KaelAutonomy } from './kael-autonomy';
import { useContentSwap } from './use-content-swap';

const metrics = horizonLayout.autonomyPicker;
const colors = horizonColors.autonomyPicker;

const choices: Readonly<Record<KaelAutonomy, { title: string; meaning: string; next: KaelAutonomy }>> = {
  ask: { title: 'Ask', meaning: 'hỏi từng bước', next: 'auto' },
  auto: { title: 'Auto', meaning: 'tự động', next: 'ask' },
};

const tints = { ask: colors.triggerText, auto: colors.accentText } as const;

export const autonomySaveFailure = 'Chưa lưu được lựa chọn. Bạn thử lại nhé.';

export function useAutonomyFeedback(failed: boolean) {
  const [taps, setTaps] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const key = `${taps}:${failed}`;
  const active = taps > 0 && dismissed !== key;
  const duration = failed ? metrics.failureDuration : metrics.holdDuration;
  useEffect(() => {
    if (!active) return undefined;
    const timer = setTimeout(() => setDismissed(key), duration);
    return () => clearTimeout(timer);
  }, [active, key, duration]);
  return { holding: active, failure: active && failed ? autonomySaveFailure : null, announce: () => setTaps(count => count + 1) };
}

type Props = { value: KaelAutonomy; onChange: (value: KaelAutonomy) => void; disabled?: boolean };

export function AutonomyPicker({ value, onChange, disabled = false }: Props) {
  const swap = useContentSwap(value, metrics);
  const choice = choices[value];
  const tint = tints[value];
  const toggle = () => {
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    onChange(choice.next);
  };
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={`Chế độ Kael: ${choice.title}, ${choice.meaning}`}
      accessibilityHint={`Chạm để chuyển sang ${choices[choice.next].title}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={toggle}
      style={styles.target}
    >
      <View style={[styles.pill, styles[value]]}>
        <Animated.View style={swap}>
          <Text numberOfLines={1} style={[styles.label, { color: tint }]}>{choice.title}</Text>
        </Animated.View>
      </View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  target: { height: metrics.triggerTouchHeight, justifyContent: 'center' },
  pill: { height: metrics.triggerHeight, minWidth: metrics.triggerMinWidth, paddingHorizontal: metrics.triggerPaddingHorizontal, borderRadius: metrics.triggerRadius, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: metrics.triggerFontSize, fontWeight: metrics.triggerFontWeight, letterSpacing: metrics.triggerTracking },
  ask: { backgroundColor: colors.askSurface },
  auto: { backgroundColor: colors.autoSurface },
});
