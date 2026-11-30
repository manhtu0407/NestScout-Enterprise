import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Platform } from 'react-native';

import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.fluidTabs;

export type TabFrame = { x: number; width: number };

export const fluidTrackStyle = Platform.select({ web: { userSelect: 'none', touchAction: 'pan-y' } as const, default: undefined });

export function evenFrames(trackWidth: number, padding: number, count: number): TabFrame[] {
  const width = count > 0 ? (trackWidth - padding * 2) / count : 0;
  return width > 0 ? Array.from({ length: count }, (_, index) => ({ x: padding + index * width, width })) : [];
}

function resisted(overshoot: number, span: number, constant: number): number {
  return (overshoot * span * constant) / (span + constant * Math.abs(overshoot));
}

export function dragFrame(frames: readonly TabFrame[], startLeft: number, dx: number, constant: number): { left: number; width: number } {
  const first = frames[0]!;
  const last = frames[frames.length - 1]!;
  const wanted = startLeft + dx;
  if (wanted <= first.x) return { left: first.x + resisted(wanted - first.x, first.width, constant), width: first.width };
  if (wanted >= last.x) return { left: last.x + resisted(wanted - last.x, last.width, constant), width: last.width };
  const next = frames.findIndex(frame => frame.x >= wanted);
  const from = frames[next - 1]!;
  const to = frames[next]!;
  const share = (wanted - from.x) / (to.x - from.x);
  return { left: wanted, width: from.width + (to.width - from.width) * share };
}

export function landingIndex(frames: readonly TabFrame[], center: number, velocity: number, deceleration: number): number {
  const projected = center + velocity * (deceleration / (1 - deceleration));
  const gaps = frames.map(frame => Math.abs(frame.x + frame.width / 2 - projected));
  return gaps.indexOf(Math.min(...gaps));
}

type Options = {
  frames: readonly TabFrame[];
  index: number;
  onChange: (index: number) => void;
  draggable: boolean;
  reduceMotion: boolean;
};

function createFluidMotion(initial: Options, onHover: (index: number | null) => void) {
  const left = new Animated.Value(0);
  const width = new Animated.Value(0);
  const scale = new Animated.Value(1);
  let live = initial;
  let armed = false;
  let dragging = false;
  let startLeft = 0;
  let under = 0;

  const spring = (value: Animated.Value, toValue: number) => {
    if (live.reduceMotion) value.setValue(toValue);
    else Animated.spring(value, { toValue, ...metrics.spring, useNativeDriver: false }).start();
  };
  const glide = (frame: TabFrame) => {
    spring(left, frame.x);
    spring(width, frame.width);
  };
  const wants = (dx: number, dy: number) => live.draggable && armed && Math.abs(dx) > metrics.dragSlop && Math.abs(dx) > Math.abs(dy);
  const finish = (dx: number, velocity: number) => {
    const { frames, index, onChange } = live;
    dragging = false;
    armed = false;
    onHover(null);
    spring(scale, 1);
    if (!frames[index]) return;
    const reached = dragFrame(frames, startLeft, dx, metrics.rubberBand);
    const next = landingIndex(frames, reached.left + reached.width / 2, velocity, metrics.deceleration);
    glide(frames[next]!);
    if (next !== index) onChange(next);
  };
  const responder = PanResponder.create({
    onMoveShouldSetPanResponder: (_event, move) => wants(move.dx, move.dy),
    onMoveShouldSetPanResponderCapture: (_event, move) => wants(move.dx, move.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      left.stopAnimation();
      width.stopAnimation();
      dragging = true;
      under = live.index;
      startLeft = live.frames[live.index]?.x ?? 0;
      spring(scale, metrics.pressedScale);
    },
    onPanResponderMove: (_event, move) => {
      if (live.frames.length === 0) return;
      const at = dragFrame(live.frames, startLeft, move.dx, metrics.rubberBand);
      left.setValue(at.left);
      width.setValue(at.width);
      const reached = landingIndex(live.frames, at.left + at.width / 2, 0, metrics.deceleration);
      if (reached === under) return;
      under = reached;
      onHover(reached);
      void Haptics.selectionAsync();
    },
    onPanResponderRelease: (_event, move) => finish(move.dx, move.vx),
    onPanResponderTerminate: () => finish(0, 0),
  });

  return {
    left,
    width,
    scale,
    panHandlers: responder.panHandlers,
    sync: (next: Options) => { live = next; },
    glide: (frame: TabFrame) => { if (!dragging) glide(frame); },
    place: (frame: TabFrame) => {
      left.setValue(frame.x);
      width.setValue(frame.width);
    },
    touch: (touched: number) => {
      armed = touched === live.index;
      return false;
    },
    pressIn: () => { if (armed && !live.reduceMotion) spring(scale, metrics.pressedScale); },
    pressOut: () => { if (!dragging) spring(scale, 1); },
    stop: () => {
      left.stopAnimation();
      width.stopAnimation();
      scale.stopAnimation();
    },
  };
}

export function useFluidTabs(options: Options) {
  const [hover, setHover] = useState<number | null>(null);
  const [placed, setPlaced] = useState(false);
  const [motion] = useState(() => createFluidMotion(options, setHover));
  const settled = useRef(false);
  const target = options.frames[options.index];
  const targetLeft = target?.x;
  const targetWidth = target?.width;

  useEffect(() => { motion.sync(options); });

  useEffect(() => {
    if (targetLeft === undefined || targetWidth === undefined) return;
    const frame = { x: targetLeft, width: targetWidth };
    if (settled.current) {
      motion.glide(frame);
      return;
    }
    settled.current = true;
    motion.place(frame);
    setPlaced(true);
  }, [targetLeft, targetWidth, motion]);

  useEffect(() => motion.stop, [motion]);

  const { left, width, scale, touch, pressIn, pressOut, panHandlers } = motion;
  return { placed, left, width, scale, activeIndex: hover ?? options.index, touch, pressIn, pressOut, panHandlers };
}
