import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Platform } from 'react-native';
import type { GestureResponderEvent, StyleProp, ViewInstance, ViewProps, ViewStyle } from 'react-native';
import { GlassGlow } from './glass-glow';
import { useGlassAccessibility, useGlassLift } from './glass-interaction';
import { nativeGlassAvailable } from './glass-surface';

type Props = Omit<ViewProps, 'children' | 'style'> & { children: (glow: ReactNode) => ReactNode; style?: StyleProp<ViewStyle> };

export function GlassTouch({ children, style, onLayout, ...rest }: Props) {
  const { reduceMotion, reduceTransparency, increaseContrast } = useGlassAccessibility();
  const node = useRef<ViewInstance>(null);
  const lift = useGlassLift(node, reduceMotion);
  const system = !reduceTransparency && !increaseContrast && nativeGlassAvailable();
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);

  const followPointer = (event: unknown) => {
    letGo.current?.();
    lift.onPressIn(event as GestureResponderEvent);
    const move = (next: PointerEvent) => lift.onPressMove({ nativeEvent: next } as unknown as GestureResponderEvent);
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      letGo.current = null;
    };
    const end = () => { stop(); lift.onPressOut(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    letGo.current = stop;
  };

  const handlers: ViewProps = system ? {} : Platform.OS === 'web'
    ? { onPointerDown: followPointer }
    : { onTouchStart: lift.onPressIn, onTouchMove: lift.onPressMove, onTouchEnd: lift.onPressOut, onTouchCancel: lift.onPressOut };

  return <Animated.View {...rest} {...handlers} ref={node} onLayout={event => { lift.onLayout(event); onLayout?.(event); }} style={[style, !system && { transform: lift.transform }]}>
    {children(system ? null : <GlassGlow {...lift.glow}/>)}
  </Animated.View>;
}
