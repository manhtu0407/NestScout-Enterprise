import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Dimensions, Keyboard } from 'react-native';
import type { View } from 'react-native';
import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.popoverAnchor;

export type TriggerFrame = { x: number; y: number; width: number; height: number };

type Trigger = ComponentRef<typeof View> | null;

function trackAnchor(trigger: Trigger, place: (frame: TriggerFrame | null) => void): () => void {
  let active = true;
  let pending: ReturnType<typeof requestAnimationFrame> | null = null;
  const measure = () => {
    pending = null;
    trigger?.measureInWindow((x, y, width, height) => { if (active) place({ x, y, width, height }); });
  };
  const schedule = () => {
    if (pending === null && active) pending = requestAnimationFrame(measure);
  };
  const subscriptions: { remove: () => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const begin = () => {
    if (!active) return;
    place(null);
    schedule();
    subscriptions.push(
      Keyboard.addListener('keyboardDidShow', schedule),
      Keyboard.addListener('keyboardDidHide', schedule),
      Dimensions.addEventListener('change', schedule),
    );
  };
  if (Keyboard.isVisible()) {
    const hidden = Keyboard.addListener('keyboardDidHide', () => { if (timer !== null) clearTimeout(timer); hidden.remove(); begin(); });
    timer = setTimeout(() => { hidden.remove(); begin(); }, metrics.keyboardSettleTimeout);
    subscriptions.push(hidden);
    Keyboard.dismiss();
  } else {
    begin();
  }
  return () => {
    active = false;
    if (timer !== null) clearTimeout(timer);
    if (pending !== null) cancelAnimationFrame(pending);
    subscriptions.forEach(subscription => subscription.remove());
  };
}

export function usePopoverAnchor<Anchor>(project: (frame: TriggerFrame | null) => Anchor) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const close = useCallback(() => {
    stop.current?.();
    stop.current = null;
    setAnchor(null);
  }, []);
  const open = () => {
    stop.current?.();
    stop.current = trackAnchor(trigger.current, frame => setAnchor(project(frame)));
  };
  useEffect(() => () => stop.current?.(), []);
  return { trigger, anchor, open, close };
}
