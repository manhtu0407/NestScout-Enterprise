import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { Icon, type IconName, useGlassAccessibility } from '@/features/shared';

const metrics = horizonLayout.composerMenu;
const glass = horizonLayout.glass;
const colors = horizonColors.composerMenu;
const step = metrics.bubbleSize + metrics.bubbleGap;
const cardWidth = metrics.bubbleSize + metrics.labelGap + metrics.labelMinWidth;

type Size = { width: number; height: number };

type Frame = { t: number; width: number; height: number; radius: number; inset: number; lift: number; lean: number; scale: number; fade: number };

function clamp(value: number) {
  return Math.min(1, Math.max(0, value));
}

function curve(points: readonly number[], at: number) {
  const position = at * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(position));
  const from = points[index] ?? 0;
  const to = points[index + 1] ?? 0;
  return from + (to - from) * (position - index);
}

function frameAt(t: number, from: Size, to: Size, drop: number): Frame {
  const dip = t < metrics.dipEnd ? Math.sin(Math.PI * t / metrics.dipEnd) ** 2 : 0;
  const grown = clamp((t - metrics.growStart) / (1 - metrics.growStart)) ** metrics.growPower;
  const width = from.width * (1 - metrics.dipWidth * dip) + (to.width - from.width) * grown;
  const height = from.height * (1 - metrics.dipHeight * dip) + (to.height - from.height) * grown;
  const round = Math.min(width, height) / 2;
  const corner = clamp((t - metrics.cornerStart) / metrics.cornerSpan) ** 2;
  return {
    t,
    width,
    height,
    radius: round + (metrics.bubbleRadius - round) * corner,
    inset: metrics.insetShare * from.width * curve(metrics.inset, t),
    lift: drop * curve(metrics.fall, t),
    lean: curve(metrics.tilt, t),
    scale: Math.min(1, metrics.contentSwell * width / to.width),
    fade: clamp((t - metrics.fadeStart) / metrics.fadeSpan),
  };
}

function buildMotion(shape: Animated.Value, to: Size) {
  const from = { width: metrics.bubbleSize, height: metrics.bubbleSize };
  const drop = Math.min(metrics.dropCap * from.height, metrics.dropShare * Math.max(0, to.height - from.height));
  const frames = Array.from({ length: metrics.morphSteps + 1 }, (_, index) => frameAt(index / metrics.morphSteps, from, to, drop));
  const inputRange = frames.map(frame => frame.t);
  const track = (pick: (frame: Frame) => number) => shape.interpolate({ inputRange, outputRange: frames.map(pick), extrapolate: 'clamp' });
  return {
    width: track(frame => frame.width),
    height: track(frame => frame.height),
    radius: track(frame => frame.radius),
    inset: track(frame => frame.inset),
    lift: track(frame => -frame.lift),
    lean: shape.interpolate({ inputRange, outputRange: frames.map(frame => `${frame.lean}deg`), extrapolate: 'clamp' }),
    scale: track(frame => frame.scale),
    fade: track(frame => frame.fade),
    spin: shape.interpolate({ inputRange: [0, 1], outputRange: ['0deg', metrics.closeRotation], extrapolate: 'clamp' }),
    scrim: shape.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
  };
}

export type ComposerMenuAnchor = { x: number; bottom: number };

export type ComposerMenuItem = { id: string; label: string; icon: IconName; detail?: string; disabled?: boolean; onPress: () => void };

type Props = { anchor: ComposerMenuAnchor; items: readonly ComposerMenuItem[]; onClose: () => void };

export function ComposerMenu({ anchor, items, onClose }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const [shape] = useState(() => new Animated.Value(0));
  const [reveal] = useState(() => new Animated.Value(1));
  const leaving = useRef(false);
  const alive = useRef(true);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const cardHeight = items.length * step + metrics.bubbleSize;
  const [rowWidth, setRowWidth] = useState(cardWidth);
  const to = useMemo(() => ({ width: rowWidth, height: cardHeight }), [rowWidth, cardHeight]);
  const motion = useMemo(() => buildMotion(shape, to), [shape, to]);

  useEffect(() => {
    alive.current = true;
    const entrance = reduceMotion
      ? Animated.timing(shape, { toValue: 1, duration: glass.reducedDuration, useNativeDriver: false })
      : Animated.spring(shape, { toValue: 1, ...metrics.openSpring, useNativeDriver: false });
    animation.current = entrance;
    entrance.start();
    return () => { alive.current = false; entrance.stop(); };
  }, [shape, reduceMotion]);

  const dismiss = (action?: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    animation.current?.stop();
    const exit = Animated.parallel([
      Animated.timing(reveal, { toValue: 0, duration: metrics.hideDuration, useNativeDriver: false }),
      reduceMotion
        ? Animated.timing(shape, { toValue: 0, duration: glass.reducedDuration, useNativeDriver: false })
        : Animated.spring(shape, { toValue: 0, ...metrics.closeSpring, useNativeDriver: false }),
    ]);
    animation.current = exit;
    exit.start(({ finished }) => { if (finished && alive.current) { onClose(); action?.(); } });
  };

  const origin = { left: anchor.x, bottom: anchor.bottom - metrics.anchorGap - horizonLayout.chatComposer.mediaSize };

  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => dismiss()}>
    <View style={styles.overlay}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: motion.scrim }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={localize("Đóng menu đính kèm", "Close attachment menu")} onPress={() => dismiss()} style={styles.scrim}/>
      </Animated.View>
      <Animated.View accessibilityRole="menu" accessibilityLabel={localize("Menu đính kèm", "Attachment menu")} style={[styles.card, origin, styles.inset, { width: motion.width, height: motion.height, borderRadius: motion.radius, transform: [{ translateX: motion.inset }, { translateY: motion.lift }, { rotate: motion.lean }] }]}>
        <Animated.View pointerEvents="box-none" style={[styles.content, { width: to.width, height: cardHeight, opacity: Animated.multiply(motion.fade, reveal), transform: [{ scale: motion.scale }] }]}>
          {items.map(item => <View key={item.id} onLayout={event => setRowWidth(current => Math.max(current, event.nativeEvent.layout.width))}>
            <Pressable accessibilityRole="menuitem" accessibilityLabel={item.label} accessibilityState={{ disabled: item.disabled === true }} disabled={item.disabled} onPress={() => dismiss(item.onPress)} style={[styles.row, item.disabled && styles.disabled]}>
              <View style={styles.bubble}>
                <Icon name={item.icon} size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={colors.icon}/>
              </View>
              <View style={styles.label}>
                <Text numberOfLines={1} style={styles.labelText}>{item.label}</Text>
                {item.detail && <Text numberOfLines={1} style={styles.detail}>{item.detail}</Text>}
              </View>
            </Pressable>
          </View>)}
        </Animated.View>
        <Pressable accessibilityRole="button" accessibilityLabel={localize("Đóng menu", "Close menu")} onPress={() => dismiss()} style={styles.close}>
          <Animated.View style={{ transform: [{ rotate: motion.spin }] }}>
            <Icon name="plus" size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={colors.icon}/>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  card: { position: 'absolute', overflow: 'hidden', backgroundColor: colors.fill, transformOrigin: 'left bottom' },
  inset: { marginBottom: -metrics.bubbleInset, marginLeft: -metrics.bubbleInset },
  content: { position: 'absolute', left: 0, bottom: 0, flexDirection: 'column-reverse', alignItems: 'flex-start', paddingBottom: step, gap: metrics.bubbleGap, transformOrigin: 'left bottom' },
  close: { position: 'absolute', left: 0, bottom: 0, width: metrics.bubbleSize, height: metrics.bubbleSize, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: metrics.labelGap },
  disabled: { opacity: metrics.disabledOpacity },
  bubble: { width: metrics.bubbleSize, height: metrics.bubbleSize, borderRadius: metrics.bubbleRadius, backgroundColor: colors.fill, alignItems: 'center', justifyContent: 'center' },
  label: { minHeight: metrics.labelMinHeight, minWidth: metrics.labelMinWidth, flexShrink: 0, paddingHorizontal: metrics.labelPaddingHorizontal, borderRadius: metrics.labelRadius, backgroundColor: colors.labelSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.labelBorder, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.labelGap },
  labelText: { flexShrink: 0, color: horizonColors.text, fontSize: metrics.labelFontSize, fontWeight: metrics.labelFontWeight },
  detail: { flexShrink: 0, color: colors.detail, fontSize: metrics.detailFontSize },
});
