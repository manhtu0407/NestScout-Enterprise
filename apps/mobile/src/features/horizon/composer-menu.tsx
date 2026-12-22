import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassSurface, Icon, type IconName, useGlassAccessibility, SwipeView } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';

const metrics = horizonLayout.composerMenu;
const sheet = horizonLayout.conversationMenu;
const glass = horizonLayout.glass;
const colors = horizonColors.conversationMenu;

export type ComposerMenuAnchor = { x: number; bottom: number };

export type ComposerMenuItem = { id: string; label: string; icon: IconName; disabled?: boolean; onPress: () => void };

export function placeComposerMenu(anchorX: number, windowWidth: number) {
  const width = Math.min(sheet.width, windowWidth - metrics.edgeGap * 2);
  const left = Math.min(Math.max(metrics.edgeGap, anchorX), windowWidth - width - metrics.edgeGap);
  return { left, width };
}

type Props = { anchor: ComposerMenuAnchor; items: readonly ComposerMenuItem[]; onClose: () => void };

export function ComposerMenu({ anchor, items, onClose }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const screen = useWindowDimensions();
  const [progress] = useState(() => new Animated.Value(0));
  const leaving = useRef(false);
  const alive = useRef(true);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const placement = placeComposerMenu(anchor.x, screen.width);

  useEffect(() => {
    alive.current = true;
    const entrance = reduceMotion
      ? Animated.timing(progress, { toValue: 1, duration: glass.reducedDuration, useNativeDriver: nativeDriver })
      : Animated.spring(progress, { toValue: 1, ...glass.menuSpring, useNativeDriver: nativeDriver });
    animation.current = entrance;
    entrance.start();
    return () => { alive.current = false; entrance.stop(); };
  }, [progress, reduceMotion]);

  const dismiss = (action?: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    animation.current?.stop();
    const exit = Animated.timing(progress, { toValue: 0, duration: reduceMotion ? glass.reducedDuration : glass.exitDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: nativeDriver });
    animation.current = exit;
    exit.start(({ finished }) => { if (finished && alive.current) { onClose(); action?.(); } });
  };

  const scale = reduceMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [glass.menuFromScale, 1] });
  const menuOpacity = progress.interpolate({ inputRange: [...glass.menuFadeInput], outputRange: [...glass.menuFadeOutput] });
  const contentOpacity = progress.interpolate({ inputRange: [...sheet.contentFadeInput], outputRange: [...sheet.contentFadeOutput] });

  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => dismiss()}>
    <View style={styles.overlay}>
      <Animated.View style={[styles.scrim, { opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={localize("Đóng menu đính kèm", "Close attachment menu")} onPress={() => dismiss()} style={styles.scrimTarget}/>
      </Animated.View>
      <Animated.View style={[styles.menu, { left: placement.left, width: placement.width, bottom: anchor.bottom, opacity: menuOpacity, transformOrigin: 'bottom left', transform: [{ scale }] }]}>
        <SwipeView onSwipeDown={() => dismiss()}>
        <GlassSurface variant="sheet" radius={glass.sheetRadius} role="menu" accessibilityLabel={localize("Menu đính kèm", "Attachment menu")} style={styles.surface}>
          <Animated.View style={{ opacity: contentOpacity }}>
            {items.map(item => <Pressable key={item.id} accessibilityRole="menuitem" accessibilityLabel={item.label} accessibilityState={{ disabled: item.disabled === true }} disabled={item.disabled} onPress={() => dismiss(item.onPress)} style={({ pressed }) => [styles.option, pressed && styles.optionActive, item.disabled && styles.disabled]}>
              <Icon name={item.icon} size={sheet.iconSize} color={colors.icon}/>
              <Text style={styles.optionLabel}>{item.label}</Text>
            </Pressable>)}
          </Animated.View>
        </GlassSurface>
        </SwipeView>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  scrimTarget: { flex: 1 },
  menu: { position: 'absolute' },
  surface: { padding: sheet.padding },
  option: { minHeight: sheet.rowHeight, flexDirection: 'row', alignItems: 'center', gap: sheet.rowGap, paddingHorizontal: sheet.rowPaddingHorizontal, borderRadius: sheet.rowRadius },
  optionActive: { backgroundColor: colors.pressed },
  optionLabel: { flex: 1, color: horizonColors.text, fontSize: sheet.labelFontSize, fontWeight: sheet.labelFontWeight },
  disabled: { opacity: metrics.disabledOpacity },
});
