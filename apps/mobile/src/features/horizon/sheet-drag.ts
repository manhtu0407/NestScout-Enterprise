import { Animated, PanResponder } from 'react-native';

import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.editSheet;

export function sheetDragOffset(distance: number, held: boolean): number {
  if (distance >= 0 && !held) return distance;
  const { dragRubber, dragRubberSpan } = metrics;
  return (distance * dragRubberSpan * dragRubber) / (dragRubberSpan + dragRubber * Math.abs(distance));
}

export function sheetDragDismisses(distance: number, velocity: number, height: number): boolean {
  if (distance <= 0 || velocity < 0) return false;
  const threshold = height > 0 ? height * metrics.dragDismissShare : metrics.dragDismissFallback;
  return distance + velocity * metrics.dragProjection > threshold;
}

type SheetGesture = { held: boolean; reduceMotion: boolean; dismiss: () => void };

export function createSheetDrag() {
  const offset = new Animated.Value(0);
  let gesture: SheetGesture = { held: false, reduceMotion: true, dismiss: () => undefined };
  let height = 0;
  let grabbed = 0;
  const settle = (velocity: number) => {
    if (gesture.reduceMotion) { offset.setValue(0); return; }
    Animated.spring(offset, { toValue: 0, velocity, ...metrics.dragSpring, useNativeDriver: false }).start();
  };
  const responder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, state) => Math.abs(state.dy) > metrics.dragSlop && Math.abs(state.dy) > Math.abs(state.dx),
    onPanResponderGrant: () => offset.stopAnimation(value => { grabbed = value; }),
    onPanResponderMove: (_, state) => offset.setValue(sheetDragOffset(grabbed + state.dy, gesture.held)),
    onPanResponderRelease: (_, state) => {
      if (!gesture.held && sheetDragDismisses(grabbed + state.dy, state.vy, height)) gesture.dismiss();
      settle(state.vy);
    },
    onPanResponderTerminate: () => settle(0),
    onPanResponderTerminationRequest: () => false,
  });
  return {
    offset,
    handlers: responder.panHandlers,
    measure: (next: number) => { height = next; },
    update: (next: SheetGesture) => { gesture = next; },
    stop: () => offset.stopAnimation(),
  };
}
