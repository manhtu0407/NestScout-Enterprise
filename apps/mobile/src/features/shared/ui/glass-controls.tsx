import { useRef } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import type { Insets, PressableProps, StyleProp, ViewInstance, ViewStyle } from 'react-native';
import type { GlassTone } from './glass-surface';
import type { ReactNode, RefObject } from 'react';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { useGlassAccessibility, useGlassLift, usePressFeedback } from './glass-interaction';
import { GlassGlow } from './glass-glow';
import { GlassSurface, nativeGlassAvailable } from './glass-surface';

const metrics = horizonLayout.glass;

type ControlProps = { label: string; onPress: () => void; children: ReactNode };

function useGlassControlPress(node: RefObject<ViewInstance | null>) {
  const { reduceMotion, reduceTransparency, increaseContrast } = useGlassAccessibility();
  const lift = useGlassLift(node, reduceMotion);
  const system = usePressFeedback(reduceMotion);
  if (!reduceTransparency && !increaseContrast && nativeGlassAvailable()) {
    return { onLayout: lift.onLayout, transform: [{ scale: system.scale }], glow: null, handlers: { onPressIn: system.pressIn, onPressOut: system.pressOut } };
  }
  return { onLayout: lift.onLayout, transform: lift.transform, glow: lift.glow, handlers: { onPressIn: lift.onPressIn, onPressMove: lift.onPressMove, onPressOut: lift.onPressOut } };
}

type IconButtonProps = ControlProps & { hint?: string; style?: StyleProp<ViewStyle>; expanded?: boolean; disabled?: boolean };

export function GlassIconButton({ label, hint, onPress, children, style, expanded, disabled }: IconButtonProps) {
  const node = useRef<ViewInstance>(null);
  const press = useGlassControlPress(node);
  return <Animated.View ref={node} onLayout={press.onLayout} style={[style, { transform: press.transform }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={expanded === undefined ? undefined : { expanded }} disabled={disabled} onPress={onPress} {...press.handlers}>
      <GlassSurface variant="control" radius={metrics.controlRadius} interactive style={styles.icon}>{press.glow && <GlassGlow {...press.glow}/>}{children}</GlassSurface>
    </Pressable>
  </Animated.View>;
}

export function GlassCapsuleButton({ label, hint, onPress, radius, tone = 'neutral', children, style, disabled, hitSlop }: ControlProps & { hint?: string; radius: number; tone?: GlassTone; style?: StyleProp<ViewStyle>; disabled?: boolean; hitSlop?: Insets }) {
  const node = useRef<ViewInstance>(null);
  const press = useGlassControlPress(node);
  return <Animated.View ref={node} onLayout={press.onLayout} style={{ transform: press.transform }}>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} disabled={disabled} hitSlop={hitSlop} onPress={onPress} {...press.handlers}>
      <GlassSurface variant="control" radius={radius} tone={tone} interactive style={style}>{press.glow && <GlassGlow {...press.glow}/>}{children}</GlassSurface>
    </Pressable>
  </Animated.View>;
}

export function PressScale({ children, style, wrapperStyle, ...rest }: Omit<PressableProps, 'style'> & { children: ReactNode; style?: StyleProp<ViewStyle>; wrapperStyle?: StyleProp<ViewStyle> }) {
  const { reduceMotion } = useGlassAccessibility();
  const feedback = usePressFeedback(reduceMotion);
  return <Animated.View style={[wrapperStyle, { transform: [{ scale: feedback.scale }] }]}>
    <Pressable {...rest} style={style} onPressIn={feedback.pressIn} onPressOut={feedback.pressOut}>{children}</Pressable>
  </Animated.View>;
}

export function GlassPill({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <GlassSurface variant="control" radius={metrics.pillRadius} interactive style={[styles.pill, style]}>{children}</GlassSurface>;
}

export function GlassSegment({ label, onPress, expanded, children }: ControlProps & { expanded?: boolean }) {
  const { reduceMotion } = useGlassAccessibility();
  const feedback = usePressFeedback(reduceMotion);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={expanded === undefined ? undefined : { expanded }} onPress={onPress} onPressIn={feedback.pressIn} onPressOut={feedback.pressOut} style={styles.segment}>
    <Animated.View pointerEvents="none" style={[styles.highlight, { opacity: feedback.press }]}/>
    <Animated.View style={{ transform: [{ scale: feedback.scale }] }}>{children}</Animated.View>
  </Pressable>;
}

const styles = StyleSheet.create({
  icon: { width: metrics.controlSize, height: metrics.controlSize, alignItems: 'center', justifyContent: 'center' },
  pill: { height: metrics.controlSize, flexDirection: 'row', alignItems: 'center' },
  segment: { width: metrics.pillSegmentWidth, height: metrics.controlSize, alignItems: 'center', justifyContent: 'center' },
  highlight: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: metrics.segmentRadius, backgroundColor: horizonColors.liquid.pressHighlight },
});
