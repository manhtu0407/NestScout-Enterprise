import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode, type RefCallback } from 'react';
import { ScrollView, View, type HostInstance, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, type ScrollViewProps } from 'react-native';

import type { TrailTargetId } from './trail-stops';

export type OnboardingTargetId = 'kael-seat' | TrailTargetId;

export type TargetRect = Readonly<{ x: number; y: number; width: number; height: number }>;

export type TargetScroller = (delta: number) => void;

export type OnboardingTargets = Readonly<{
  has: (id: OnboardingTargetId) => boolean;
  measure: (id: OnboardingTargetId) => Promise<TargetRect | null>;
  register: (id: OnboardingTargetId, node: HostInstance) => void;
  unregister: (id: OnboardingTargetId, node: HostInstance) => void;
  attachScroller: (scroll: TargetScroller) => () => void;
  scrollBy: (delta: number) => boolean;
}>;

const TargetsContext = createContext<OnboardingTargets | null>(null);

export function OnboardingTargetsProvider({ children }: { children: ReactNode }) {
  const nodes = useRef(new Map<OnboardingTargetId, HostInstance>());
  const scroller = useRef<TargetScroller | null>(null);

  const register = useCallback((id: OnboardingTargetId, node: HostInstance) => {
    nodes.current.set(id, node);
  }, []);

  const unregister = useCallback((id: OnboardingTargetId, node: HostInstance) => {
    if (nodes.current.get(id) === node) nodes.current.delete(id);
  }, []);

  const attachScroller = useCallback((scroll: TargetScroller) => {
    scroller.current = scroll;
    return () => { if (scroller.current === scroll) scroller.current = null; };
  }, []);

  const scrollBy = useCallback((delta: number) => {
    scroller.current?.(delta);
    return scroller.current !== null;
  }, []);

  const value = useMemo<OnboardingTargets>(() => ({
    has: id => nodes.current.has(id),
    measure: id => new Promise(resolve => {
      const node = nodes.current.get(id);
      if (node === undefined) {
        resolve(null);
        return;
      }
      node.measureInWindow((x, y, width, height) => resolve(width > 0 && height > 0 ? { x, y, width, height } : null));
    }),
    register,
    unregister,
    attachScroller,
    scrollBy,
  }), [register, unregister, attachScroller, scrollBy]);

  return <TargetsContext.Provider value={value}>{children}</TargetsContext.Provider>;
}

export function useOnboardingTargets(): OnboardingTargets | null {
  return useContext(TargetsContext);
}

export function useOnboardingTarget(id: OnboardingTargetId): { ref?: RefCallback<HostInstance>; collapsable: false } {
  const targets = useContext(TargetsContext);
  const register = targets?.register;
  const unregister = targets?.unregister;
  const current = useRef<HostInstance | null>(null);
  const ref = useCallback<RefCallback<HostInstance>>(node => {
    if (node === null) {
      if (current.current !== null) unregister?.(id, current.current);
      current.current = null;
      return;
    }
    current.current = node;
    register?.(id, node);
  }, [id, register, unregister]);
  return register === undefined ? { collapsable: false } : { ref, collapsable: false };
}

export function GuideTarget({ id, active = true, children }: { id: OnboardingTargetId; active?: boolean; children: ReactNode }) {
  const target = useOnboardingTarget(id);
  if (!active) return <>{children}</>;
  return <View {...target}>{children}</View>;
}

export function GuidedScrollView({ onScroll, children, ...rest }: ScrollViewProps) {
  const attach = useContext(TargetsContext)?.attachScroller;
  const node = useRef<ScrollViewInstance | null>(null);
  const offset = useRef(0);
  useEffect(() => attach?.(delta => node.current?.scrollTo({ y: Math.max(0, offset.current + delta), animated: true })), [attach]);
  const follow = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
    onScroll?.(event);
  };
  return <ScrollView {...rest} ref={node} onScroll={follow} scrollEventThrottle={64}>{children}</ScrollView>;
}
