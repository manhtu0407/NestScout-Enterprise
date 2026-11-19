import { useEffect, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, View, type HostInstance, type LayoutChangeEvent } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { classifyTarget, noTarget, sameView, type OverlaySize, type TargetView } from './onboarding-geometry';
import type { OnboardingTargetId } from './onboarding-steps';
import { useOnboardingTarget, useOnboardingTargets } from './onboarding-targets';

const guideMetrics = horizonLayout.onboardingGuide;
const guideColors = horizonColors.onboardingGuide;
const ringShadow = `0 0 0 ${guideMetrics.ringGlowSpread}px ${guideColors.ringGlow}`;

export function GuideTarget({ id, active = true, children }: { id: OnboardingTargetId; active?: boolean; children: ReactNode }) {
  const target = useOnboardingTarget(id);
  if (!active) return <>{children}</>;
  return <View {...target}>{children}</View>;
}

export function useSpotlight(target: OnboardingTargetId | undefined, active: boolean) {
  const targets = useOnboardingTargets();
  const [node, setNode] = useState<HostInstance | null>(null);
  const [size, setSize] = useState<OverlaySize | null>(null);
  const [measured, setMeasured] = useState<{ target: OnboardingTargetId; view: TargetView; headerBottom: number | null } | null>(null);

  useEffect(() => {
    if (!active || target === undefined || targets === null || size === null) return undefined;
    let live = true;
    const measure = async () => {
      const origin = await new Promise<{ x: number; y: number }>(resolve => {
        if (node === null) resolve({ x: 0, y: 0 });
        else node.measureInWindow((x, y) => resolve({ x, y }));
      });
      const rect = await targets.measure(target);
      const header = await targets.measure('screen-header');
      if (!live) return;
      const local = rect === null ? null : { ...rect, x: rect.x - origin.x, y: rect.y - origin.y };
      const next = classifyTarget(local, size, guideMetrics.ringPadding, guideMetrics.ringMaxRadius, guideMetrics.minVisibleRatio);
      const headerBottom = header === null ? null : header.y + header.height - origin.y;
      setMeasured(previous => (previous !== null && previous.target === target && previous.headerBottom === headerBottom && sameView(previous.view, next) ? previous : { target, view: next, headerBottom }));
    };
    void measure();
    const timer = setInterval(() => void measure(), guideMetrics.pollInterval);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [active, node, size, target, targets]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(previous => (previous !== null && previous.width === width && previous.height === height ? previous : { width, height }));
  };
  const view = active && target !== undefined && measured?.target === target ? measured.view : noTarget;
  const headerBottom = active && target !== undefined && measured?.target === target ? measured.headerBottom : null;
  return { view, headerBottom, size, attach: setNode, onLayout };
}

type RingProps = {
  view: TargetView;
  show: boolean;
  opacity: Animated.Value;
};

export function SpotlightRing({ view, show, opacity }: RingProps) {
  if (!show || view.status !== 'visible') return null;
  const { box } = view;
  return <View
    pointerEvents="none"
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    testID="guide-spotlight"
    style={{ position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height }}
  >
    <Animated.View style={[styles.ring, { borderRadius: box.radius, opacity }]}/>
  </View>;
}

const styles = StyleSheet.create({
  ring: { ...StyleSheet.absoluteFill, borderWidth: guideMetrics.ringBorder, borderColor: guideColors.ringBorder, boxShadow: ringShadow },
});
