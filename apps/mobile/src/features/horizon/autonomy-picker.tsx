import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';
import { Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import type { IconName } from '@/features/shared';
import type { KaelAutonomy } from './kael-autonomy';
import { useContentSwap } from './use-content-swap';

const metrics = horizonLayout.autonomyPicker;
const colors = horizonColors.autonomyPicker;

const choices: Readonly<Record<KaelAutonomy, { title: string; icon: IconName; next: KaelAutonomy }>> = {
  ask: { title: 'Hỏi từng bước', icon: 'help', next: 'auto' },
  auto: { title: 'Tự động', icon: 'bolt', next: 'ask' },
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
      accessibilityLabel={`Chế độ Kael: ${choice.title}`}
      accessibilityHint={`Chạm để chuyển sang ${choices[choice.next].title}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={toggle}
      hitSlop={metrics.triggerHitSlop}
      style={[styles.trigger, styles[value]]}
    >
      <Animated.View style={[styles.content, swap]}>
        <Icon name={choice.icon} size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={tint}/>
        <Text numberOfLines={1} style={[styles.label, { color: tint }]}>{choice.title}</Text>
      </Animated.View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  trigger: { height: metrics.triggerHeight, minWidth: metrics.triggerMinWidth, paddingHorizontal: metrics.triggerPaddingHorizontal, borderRadius: metrics.triggerRadius, alignItems: 'center', justifyContent: 'center' },
  content: { flexDirection: 'row', alignItems: 'center', gap: metrics.contentGap },
  label: { fontSize: metrics.triggerFontSize, fontWeight: metrics.triggerFontWeight, letterSpacing: metrics.triggerTracking },
  ask: { backgroundColor: colors.askSurface },
  auto: { backgroundColor: colors.autoSurface },
});
