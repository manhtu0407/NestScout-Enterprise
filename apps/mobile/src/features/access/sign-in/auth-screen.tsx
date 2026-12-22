import { usePreferences } from '@/lib/preferences-provider';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ColorValue } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, useGlassAccessibility, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { authCopy } from '../auth/auth-messages';

const metrics = horizonLayout.signIn;
const colors = horizonColors.signIn;

type Props = {
  stateKey: string;
  onBack?: () => void;
  footer?: ReactNode;
  children: ReactNode;
};

function useSwap(stateKey: string, reduceMotion: boolean) {
  const [progress] = useState(() => new Animated.Value(1));
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const changed = shown.current !== stateKey;
    shown.current = stateKey;
    if (reduceMotion || !changed) {
      progress.setValue(1);
      return undefined;
    }
    progress.setValue(0);
    const motion = Animated.spring(progress, { toValue: 1, ...metrics.swapSpring, useNativeDriver: false });
    motion.start();
    return () => motion.stop();
  }, [progress, reduceMotion, stateKey]);
  return {
    opacity: progress,
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.swapShift, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.swapScale, 1] }) },
    ],
  };
}

function useFluidHeight(reduceMotion: boolean) {
  const [height] = useState(() => new Animated.Value(0));
  const [measured, setMeasured] = useState(false);
  const target = useRef(0);
  const resize = (next: number) => {
    if (next <= 0 || next === target.current) return;
    const first = target.current === 0;
    target.current = next;
    if (first || reduceMotion) {
      height.setValue(next);
      if (first) setMeasured(true);
      return;
    }
    Animated.spring(height, { toValue: next, ...metrics.swapSpring, useNativeDriver: false }).start();
  };
  return { style: measured ? { height } : null, resize };
}

export function AuthScreen({ stateKey, onBack, footer, children }: Props) {
  const { signInCopy } = authCopy(usePreferences().language);
  const { reduceMotion } = useGlassAccessibility();
  const swap = useSwap(stateKey, reduceMotion);
  const panel = useFluidHeight(reduceMotion);
  return (
    <View style={styles.root}>
      <SwipeView testID="auth-swipe" style={styles.fill} onSwipeRight={onBack}>
      <SafeAreaView style={styles.fill}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel={signInCopy.back} onPress={onBack} style={styles.back}>
            <Icon name="back" size={metrics.backIconSize} color={colors.backIcon} />
          </Pressable>
        ) : null}
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView style={styles.fill} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.card}>
              <Animated.View style={[styles.panel, panel.style]}>
                <View onLayout={event => panel.resize(event.nativeEvent.layout.height)}>
                  <Animated.View style={[styles.body, swap]}>{children}</Animated.View>
                </View>
              </Animated.View>
              {footer ? <Animated.View style={[styles.footer, { opacity: swap.opacity }]}>{footer}</Animated.View> : null}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
      </SwipeView>
    </View>
  );
}

type FooterLinkProps = {
  prompt?: string;
  action: string;
  accessibilityLabel: string;
  disabled: boolean;
  tint: ColorValue;
  onPress: () => void;
};

export function AuthFooterLink({ prompt, action, accessibilityLabel, disabled, tint, onPress }: FooterLinkProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.footerLink}>
      <Text style={styles.footerPrompt}>
        {prompt ? `${prompt} ` : null}
        <Text style={[styles.footerAction, { color: tint }]}>{action}</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.backdrop, overflow: 'hidden' },
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: metrics.gutter, paddingTop: metrics.contentTop, paddingBottom: metrics.contentBottom },
  back: { position: 'absolute', top: metrics.backTop, left: metrics.gutter, zIndex: 1, width: metrics.backButtonSize, height: metrics.backButtonSize, borderRadius: metrics.backButtonSize, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backFill, boxShadow: colors.backShadow },
  card: { width: metrics.cardFullWidth, maxWidth: metrics.cardMaxWidth, alignSelf: 'center', borderRadius: metrics.cardRadius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder, backgroundColor: colors.cardFooterFill, boxShadow: colors.cardShadow },
  panel: { overflow: 'hidden', borderRadius: metrics.cardRadius, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder, backgroundColor: colors.cardFill },
  body: { gap: metrics.sheetGap, padding: metrics.cardPadding },
  footer: { paddingHorizontal: metrics.cardPadding, paddingVertical: metrics.footerPadding },
  footerLink: { minHeight: metrics.linkHeight, alignItems: 'center', justifyContent: 'center' },
  footerPrompt: { color: colors.muted, fontSize: metrics.linkSize, lineHeight: metrics.footerLineHeight, textAlign: 'center' },
  footerAction: { fontWeight: metrics.linkWeight },
});
