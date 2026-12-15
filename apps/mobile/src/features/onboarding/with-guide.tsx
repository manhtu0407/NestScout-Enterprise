import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard, ScrollView, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';

import { useAccess } from '@/features/access';
import { useGlassAccessibility } from '@/features/shared';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';

import { GuideCard } from './guide-card';
import { SpotlightRing, useSpotlight } from './guide-spotlight';
import { cardWidthFor, chooseDock } from './onboarding-geometry';
import { guideActionTargets, guideChrome, defaultCapabilities, type GuideActionKind, type GuideCapabilities, type GuideDefinition } from './onboarding-guides';
import type { OnboardingOutcome } from './onboarding-record';
import { OnboardingTargetsProvider } from './onboarding-targets';
import { useOnboarding } from './use-onboarding';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.onboarding;
const guideMetrics = horizonLayout.onboardingGuide;
const [easeX1, easeY1, easeX2, easeY2] = metrics.easeOut;
const easeOut = Easing.bezier(easeX1, easeY1, easeX2, easeY2);

type Props = {
  guide: GuideDefinition | null;
  ready: boolean;
  capabilities?: GuideCapabilities | undefined;
  onOpenSection: (sectionId: string) => void;
  children: ReactNode;
};

export function WithGuide(props: Props) {
  return <OnboardingTargetsProvider><GuidedScreen {...props}/></OnboardingTargetsProvider>;
}

function GuidedScreen({ guide, ready, capabilities = defaultCapabilities, onOpenSection, children }: Props) {
  const access = useAccess();
  const { language } = usePreferences();
  const { reduceMotion } = useGlassAccessibility();
  const dimensions = useWindowDimensions();
  const roleActive = guide !== null && access.phase === (guide.ref.role === 'worker' ? 'worker' : 'client');
  const userId = roleActive && access.identity === 'verified' ? access.userId : null;
  const controller = useOnboarding(userId, ready && guide !== null ? guide.ref : null);
  const { begin, go, conclude, status, step } = controller;
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [motion] = useState(() => new Animated.Value(0));
  const [cardHeight, setCardHeight] = useState(0);
  const running = status === 'running';
  const rendered = guide !== null && running;
  const visible = rendered && !keyboardOpen && !closing;
  const total = guide?.steps.length ?? 0;
  const index = Math.max(0, Math.min(step, total - 1));
  const current = guide?.steps[index];
  const { view: targetView, headerBottom, size: areaSize, attach, onLayout: onAreaLayout } = useSpotlight(current?.target, visible);
  const chrome = guideChrome(language);
  const topOffset = headerBottom === null ? null : headerBottom + guideMetrics.dockGap;
  const dock = chooseDock(targetView.status === 'visible' ? targetView.box : null, areaSize ?? { width: dimensions.width, height: dimensions.height }, cardHeight, guideMetrics.dockGap, topOffset);
  const targetNote = current?.target === undefined ? null
    : targetView.status === 'missing' ? chrome.targetMissing
      : targetView.status === 'offscreen' ? chrome.targetOffscreen
        : dock === 'covered' ? chrome.targetCovered : null;
  const announcement = useMemo(() => (guide === null ? null : guideChrome(language).dialog(guide.title[language])), [guide, language]);

  if (!running && closing) setClosing(false);

  useEffect(() => {
    if (status !== 'eligible') return undefined;
    const timer = setTimeout(begin, guideMetrics.revealDelay);
    return () => clearTimeout(timer);
  }, [begin, status]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    const duration = reduceMotion ? metrics.reducedDuration : visible ? metrics.cardDuration : metrics.exitDuration;
    const animation = Animated.timing(motion, { toValue: visible ? 1 : 0, duration, easing: easeOut, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [motion, reduceMotion, visible]);

  useEffect(() => {
    if (visible && announcement !== null) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement, visible]);

  const close = useCallback((outcome: OnboardingOutcome) => {
    if (closing) return;
    setClosing(true);
    const duration = reduceMotion ? metrics.reducedDuration : metrics.exitDuration;
    Animated.timing(motion, { toValue: 0, duration, easing: easeOut, useNativeDriver: nativeDriver }).start(() => conclude(outcome));
  }, [closing, conclude, motion, reduceMotion]);

  const open = useCallback((kind: GuideActionKind) => onOpenSection(guideActionTargets[kind]), [onOpenSection]);

  const lift = reduceMotion ? 0 : metrics.cardOffset;
  const width = cardWidthFor({ width: dimensions.width, height: dimensions.height }, metrics.cardMaxWidth, metrics.gutter);
  const atTop = dock === 'top';
  const onCardLayout = (event: LayoutChangeEvent) => setCardHeight(event.nativeEvent.layout.height);
  return <View style={styles.fill}>
    {children}
    <View ref={attach} testID="guide-spotlight-area" collapsable={false} pointerEvents="none" onLayout={onAreaLayout} style={styles.overlay}>
      <SpotlightRing view={targetView} show={visible && dock !== 'covered'} opacity={motion}/>
    </View>
    {rendered && guide !== null && <View pointerEvents="box-none" style={[styles.dock, atTop && topOffset !== null && { top: topOffset, bottom: undefined }]}>
      <Animated.View
        pointerEvents={visible ? 'auto' : 'none'}
        testID="screen-guide"
        onLayout={onCardLayout}
        style={{ width, opacity: motion, transform: reduceMotion ? [] : [{ translateY: motion.interpolate({ inputRange: [0, 1], outputRange: [atTop ? -lift : lift, 0] }) }] }}
      >
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ maxHeight: dimensions.height * guideMetrics.dockMaxHeightRatio }}>
          <GuideCard guide={guide} language={language} index={index} closeLabel="later" modal={false} actionsEnabled capabilities={capabilities} targetNote={targetNote} onIndex={go} onAction={open} onFinish={() => close('completed')} onDismiss={() => close('skipped')}/>
        </ScrollView>
      </Animated.View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: StyleSheet.absoluteFill,
  dock: { position: 'absolute', left: 0, right: 0, bottom: guideMetrics.dockGap, alignItems: 'center', zIndex: metrics.layer },
});
