import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';
import { GlassCapsuleButton } from '@/features/shared';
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

const autonomySaveFailure = 'Chưa lưu được lựa chọn. Bạn thử lại nhé.';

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
    <GlassCapsuleButton
      label={`Chế độ Kael: ${choice.title}, ${choice.meaning}`}
      hint={`Chạm để chuyển sang ${choices[choice.next].title}`}
      disabled={disabled}
      onPress={toggle}
      radius={metrics.triggerRadius}
      hitSlop={{ top: metrics.touchInset, bottom: metrics.touchInset }}
      style={styles.pill}
    >
      <Animated.View style={swap}>
        <Text numberOfLines={1} style={[styles.label, { color: tint }]}>{choice.title}</Text>
      </Animated.View>
    </GlassCapsuleButton>
  );
}

const styles = StyleSheet.create({
  pill: { height: metrics.triggerHeight, minWidth: metrics.triggerMinWidth, paddingHorizontal: metrics.triggerPaddingHorizontal, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: metrics.triggerFontSize, fontWeight: metrics.triggerFontWeight, letterSpacing: metrics.triggerTracking },
});
