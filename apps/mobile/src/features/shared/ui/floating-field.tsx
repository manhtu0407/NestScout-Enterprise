import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Animated, Easing, StyleSheet, Text, TextInput, View, type ColorValue, type TextInputProps } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { fieldText } from './field-text';
import { useGlassAccessibility } from './glass-interaction';

const metrics = horizonLayout.floatingField;
const colors = horizonColors.floatingField;
const labelEasing = Easing.bezier(0.23, 1, 0.32, 1);
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

type Props = Omit<TextInputProps, 'style'> & {
  label: string;
  value: string;
  hint?: string;
  error?: string;
  invalid?: boolean;
  compact?: boolean;
  accent?: ColorValue;
  leading?: ReactNode;
  trailing?: ReactNode;
  ref?: Ref<ComponentRef<typeof TextInput>>;
};

export function FloatingField({ label, value, hint, error, invalid = false, compact = false, accent, leading, trailing, placeholder, multiline, editable = true, onFocus, onBlur, ref, accessibilityLabel = label, ...props }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const [focused, setFocused] = useState(false);
  const floated = focused || value !== '' || Boolean(leading);
  const wrong = invalid || Boolean(error);
  const [progress] = useState(() => new Animated.Value(floated ? 1 : 0));

  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: floated ? 1 : 0, duration: reduceMotion ? 0 : metrics.duration, easing: labelEasing, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [floated, progress, reduceMotion]);

  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.labelRestShift, metrics.labelLiftShift] });
  const shrink = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.labelRestScale, metrics.labelLiftScale] });

  return (
    <View style={styles.field}>
      <View style={[styles.box, multiline && styles.boxMultiline, multiline && compact && styles.boxCompact, focused && styles.boxActive, focused && accent !== undefined && { borderColor: accent }, wrong && styles.boxError, !editable && styles.boxLocked]}>
        {leading}
        <TextInput
          {...props}
          ref={ref}
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={error ?? hint}
          accessibilityState={{ disabled: !editable }}
          editable={editable}
          multiline={multiline}
          value={value}
          placeholder={floated ? placeholder : undefined}
          placeholderTextColor={colors.placeholder}
          onFocus={event => { setFocused(true); onFocus?.(event); }}
          onBlur={event => { setFocused(false); onBlur?.(event); }}
          style={[multiline ? fieldText.area : fieldText.line, styles.input, multiline && styles.inputMultiline, multiline && compact && styles.inputCompact, webInputStyle]}
        />
        {trailing}
        <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.labelSlot, { transform: [{ translateY: lift }, { scale: shrink }] }]}>
          <Text numberOfLines={1} style={[styles.label, focused && styles.labelActive, focused && accent !== undefined && { color: accent }, wrong && styles.labelError]}>{label}</Text>
        </Animated.View>
      </View>
      {error
        ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
        : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { paddingTop: metrics.topRoom },
  box: { minHeight: metrics.height, flexDirection: 'row', alignItems: 'center', gap: metrics.gap, paddingHorizontal: metrics.paddingHorizontal, borderRadius: metrics.radius, borderWidth: metrics.border, borderColor: colors.border, backgroundColor: colors.fill },
  boxMultiline: { minHeight: metrics.multilineHeight, alignItems: 'flex-start' },
  boxCompact: { minHeight: metrics.compactHeight },
  boxActive: { borderColor: colors.borderActive },
  boxError: { borderColor: colors.borderError },
  boxLocked: { opacity: metrics.lockedOpacity },
  input: { flex: 1, minWidth: 0, minHeight: metrics.inputHeight, color: colors.value, fontSize: metrics.fontSize },
  inputMultiline: { minHeight: metrics.multilineInputHeight, paddingVertical: metrics.multilinePaddingTop },
  inputCompact: { minHeight: metrics.compactInputHeight },
  labelSlot: { position: 'absolute', top: metrics.labelTop, left: metrics.labelLeft, paddingHorizontal: metrics.labelPadding, backgroundColor: colors.labelFill, transformOrigin: 'left' },
  label: { color: colors.label, fontSize: metrics.fontSize, lineHeight: metrics.labelLine },
  labelActive: { color: colors.labelActive },
  labelError: { color: colors.error },
  hint: { color: colors.label, fontSize: metrics.hintSize, lineHeight: metrics.hintLine, marginTop: metrics.hintGap, marginLeft: metrics.paddingHorizontal + metrics.border },
  error: { color: colors.error, fontSize: metrics.hintSize, lineHeight: metrics.hintLine, marginTop: metrics.hintGap, marginLeft: metrics.paddingHorizontal + metrics.border },
});
