import { useState, type ReactNode } from 'react';
import { Animated, PanResponder, View, type StyleProp, type ViewStyle } from 'react-native';

import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';

import { useGlassAccessibility } from './glass-interaction';

export type SwipeDirection = 'left' | 'right' | 'up' | 'down';

export type SwipeHandlers = {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSwipeUp?: () => void;
  onSwipeDown?: () => void;
};

const metrics = horizonLayout.swipe;

export function swipeDirection(dx: number, dy: number): SwipeDirection | null {
  const across = Math.abs(dx);
  const along = Math.abs(dy);
  if (across > metrics.slop && across > along * metrics.ratio) return dx > 0 ? 'right' : 'left';
  if (along > metrics.slop && along > across * metrics.ratio) return dy > 0 ? 'down' : 'up';
  return null;
}

export function swipeCommits(distance: number, velocity: number): boolean {
  if (distance >= metrics.distance) return true;
  return distance >= metrics.flingDistance && velocity >= metrics.flingVelocity;
}

const handlerFor = (handlers: SwipeHandlers, direction: SwipeDirection) =>
  ({ left: handlers.onSwipeLeft, right: handlers.onSwipeRight, up: handlers.onSwipeUp, down: handlers.onSwipeDown })[direction];

function createSwipe() {
  const offset = new Animated.ValueXY({ x: 0, y: 0 });
  const inputs: { handlers: SwipeHandlers; reduceMotion: boolean } = { handlers: {}, reduceMotion: false };
  let active: SwipeDirection | null = null;
  const claim = { direction: null as SwipeDirection | null, dx: 0, dy: 0 };
  const wants = (dx: number, dy: number) => {
    const direction = swipeDirection(dx, dy);
    if (direction === null || handlerFor(inputs.handlers, direction) === undefined) return false;
    Object.assign(claim, { direction, dx, dy });
    return true;
  };
  const travel = (dx: number, dy: number) => {
    const sign = active === 'left' || active === 'up' ? -1 : 1;
    const horizontal = active === 'left' || active === 'right';
    return { horizontal, sign, distance: Math.max(0, sign * (horizontal ? claim.dx + dx : claim.dy + dy)) };
  };
  const rest = () => Animated.spring(offset, { toValue: { x: 0, y: 0 }, useNativeDriver: nativeDriver, bounciness: 0 }).start();
  const responder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, state) => wants(state.dx, state.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { active = claim.direction; },
    onPanResponderMove: (_, state) => {
      if (active === null || inputs.reduceMotion) return;
      const { horizontal, sign, distance } = travel(state.dx, state.dy);
      const shown = sign * distance * metrics.follow;
      offset.setValue(horizontal ? { x: shown, y: 0 } : { x: 0, y: shown });
    },
    onPanResponderRelease: (_, state) => {
      if (active === null) return;
      const { horizontal, sign, distance } = travel(state.dx, state.dy);
      const velocity = sign * (horizontal ? state.vx : state.vy);
      const handler = handlerFor(inputs.handlers, active);
      active = null;
      if (!swipeCommits(distance, velocity) || handler === undefined) { rest(); return; }
      if (horizontal) offset.setValue({ x: 0, y: 0 });
      else rest();
      handler();
    },
    onPanResponderTerminate: () => { active = null; rest(); },
  });
  return {
    offset,
    handlers: responder.panHandlers,
    update: (handlers: SwipeHandlers, reduceMotion: boolean) => {
      inputs.handlers = handlers;
      inputs.reduceMotion = reduceMotion;
    },
  };
}

export function SwipeView({ children, style, testID, onSwipeLeft, onSwipeRight, onSwipeUp, onSwipeDown }: SwipeHandlers & { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { reduceMotion } = useGlassAccessibility();
  const [swipe] = useState(createSwipe);
  swipe.update({ onSwipeLeft, onSwipeRight, onSwipeUp, onSwipeDown }, reduceMotion);
  return (
    <Animated.View testID={testID} {...swipe.handlers} style={[style, { transform: swipe.offset.getTranslateTransform() }]}>
      {children}
    </Animated.View>
  );
}

const shield = PanResponder.create({
  onMoveShouldSetPanResponder: (_, state) => {
    const direction = swipeDirection(state.dx, state.dy);
    return direction === 'left' || direction === 'right';
  },
});

export function SwipeShield({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View {...shield.panHandlers} style={style}>{children}</View>;
}
