import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassIconButton, GlassPill, GlassTouch, Icon, useGlassAccessibility } from '@/features/shared';
import { useOnboardingTarget } from '@/features/onboarding';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.kaelCompanion;
const colors = horizonColors.kaelNav;

type ChatProps = {
  title: string;
  onMenu: () => void;
  onOptions: () => void;
};

export function KaelChatNav({ title, onMenu, onOptions }: ChatProps) {
  const localize = useLocalizedCopy();
  const menuTarget = useOnboardingTarget('menu');
  const { reduceMotion } = useGlassAccessibility();
  const [opacity] = useState(() => new Animated.Value(1));
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return undefined;
    }
    opacity.setValue(metrics.navTitleDimmed);
    const fade = Animated.timing(opacity, { toValue: 1, duration: reduceMotion ? horizonLayout.glass.reducedDuration : metrics.navTitleFade, useNativeDriver: nativeDriver });
    fade.start();
    return () => fade.stop();
  }, [opacity, reduceMotion, title]);
  return <View style={styles.bar}>
    <View {...menuTarget}>
      <GlassIconButton label={localize("Mở menu", "Open menu")} onPress={onMenu}><Icon name="menu" size={horizonLayout.glass.iconSize}/></GlassIconButton>
    </View>
    <View pointerEvents="box-none" style={styles.titleSlot}>
      <GlassTouch testID="kael-title-glass" style={styles.pill}>{glow => <GlassPill style={styles.pillSurface}>
        {glow}
        <Animated.View style={[styles.titleFrame, { opacity }]}>
          <Text accessibilityRole="header" numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={metrics.navTitleFontScale} style={styles.title}>{title}</Text>
        </Animated.View>
      </GlassPill>}</GlassTouch>
    </View>
    <GlassIconButton label={localize("Tùy chọn cuộc trò chuyện", "Conversation options")} onPress={onOptions}><Icon name="compose" size={horizonLayout.glass.iconSize}/></GlassIconButton>
  </View>;
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', top: metrics.navInset, left: metrics.navSideInset, right: metrics.navSideInset, height: metrics.avatarSize, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titleSlot: { flex: 1, minWidth: 0, maxWidth: metrics.navTitleMaxWidth, alignItems: 'center', marginHorizontal: metrics.navTitleGap },
  pill: { maxWidth: metrics.navTitleFill, flexShrink: 1, minWidth: 0 },
  pillSurface: { maxWidth: metrics.navTitleFill, minWidth: 0 },
  titleFrame: { flexShrink: 1, minWidth: 0, paddingHorizontal: metrics.navTitlePaddingX },
  title: { color: colors.title, fontSize: metrics.navTitleSize, fontWeight: metrics.navTitleWeight, letterSpacing: metrics.navTitleSpacing, textAlign: 'center' },
});
