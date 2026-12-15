import { useLayoutEffect, useState } from 'react';
import { Animated, PanResponder, useWindowDimensions } from 'react-native';
import type { PanResponderInstance } from 'react-native';
import { useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.sidebarDrag;

export type DrawerDrag = {
  progress: Animated.Value;
  state: { dragging: boolean };
  edgeHandlers: PanResponderInstance['panHandlers'];
  closeHandlers: PanResponderInstance['panHandlers'];
};

type Inputs = { open: boolean; width: number; reduceMotion: boolean; setOpen: (next: boolean) => void };

export function drawerDragProgress(start: number, dx: number, width: number): number {
  if (width <= 0) return start;
  return Math.min(1, Math.max(0, start + dx / width));
}

export function drawerDragStarts(direction: 1 | -1, dx: number, dy: number): boolean {
  return direction * dx > metrics.slop && Math.abs(dx) > Math.abs(dy) * metrics.ratio;
}

export function drawerDragSettlesOpen(progress: number, velocityPerSecond: number, width: number): boolean {
  const projected = progress + (velocityPerSecond / Math.max(1, width)) * metrics.projection;
  return projected > metrics.settleShare;
}

function createDrawerGesture(open: boolean) {
  const progress = new Animated.Value(open ? 1 : 0);
  const inputs: Inputs = { open, width: 0, reduceMotion: false, setOpen: () => undefined };
  const drag = { dragging: false };
  let grabbed = 0;
  let current = 0;
  let snapshotReady = false;
  let latestDx = 0;
  let released: { velocityPerMs: number } | null = null;
  const track = () => {
    current = drawerDragProgress(grabbed, latestDx, inputs.width);
    progress.setValue(current);
  };
  const settle = (velocityPerMs: number) => {
    drag.dragging = false;
    if (!drawerDragSettlesOpen(current, velocityPerMs * 1000, inputs.width)) {
      inputs.setOpen(false);
      return;
    }
    if (inputs.reduceMotion) {
      progress.setValue(1);
      return;
    }
    Animated.spring(progress, { toValue: 1, velocity: velocityPerMs / Math.max(1, inputs.width), useNativeDriver: nativeDriver, stiffness: metrics.springStiffness, damping: metrics.springDamping, mass: metrics.springMass }).start();
  };
  const responder = (direction: 1 | -1) => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, state) => (direction === 1 ? !inputs.open : inputs.open) && drawerDragStarts(direction, state.dx, state.dy),
    onMoveShouldSetPanResponder: (_, state) => (direction === 1 ? !inputs.open : inputs.open) && drawerDragStarts(direction, state.dx, state.dy),
    onPanResponderGrant: () => {
      drag.dragging = true;
      snapshotReady = false;
      released = null;
      latestDx = 0;
      progress.stopAnimation(value => {
        grabbed = value;
        snapshotReady = true;
        track();
        if (released) settle(released.velocityPerMs);
      });
      if (direction === 1) inputs.setOpen(true);
    },
    onPanResponderMove: (_, state) => {
      latestDx = state.dx;
      if (snapshotReady) track();
    },
    onPanResponderRelease: (_, state) => {
      if (snapshotReady) settle(state.vx);
      else released = { velocityPerMs: state.vx };
    },
    onPanResponderTerminate: () => {
      if (snapshotReady) settle(0);
      else released = { velocityPerMs: 0 };
    },
    onPanResponderTerminationRequest: () => false,
  });
  const edge = responder(1);
  const close = responder(-1);
  const drawer: DrawerDrag = { progress, state: drag, edgeHandlers: edge.panHandlers, closeHandlers: close.panHandlers };
  return { drawer, update: (next: Inputs) => Object.assign(inputs, next) };
}

export function useDrawerDrag(open: boolean, setOpen: (next: boolean) => void): DrawerDrag {
  const { width } = useWindowDimensions();
  const { reduceMotion } = useGlassAccessibility();
  const [gesture] = useState(() => createDrawerGesture(open));
  useLayoutEffect(() => {
    gesture.update({ open, width, reduceMotion, setOpen });
  });
  return gesture.drawer;
}
