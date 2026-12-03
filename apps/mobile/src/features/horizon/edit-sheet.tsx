import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import { horizonEasing, horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { createSheetDrag } from './sheet-drag';
import { supportStyles } from './support-shell';

const metrics = horizonLayout.editSheet;
const colors = horizonColors.editSheet;
const enterEasing = Easing.bezier(...horizonEasing.sheetEnter);
const exitEasing = Easing.bezier(...horizonEasing.standard);

type Props = {
  title: string;
  dirty: boolean;
  busy?: boolean;
  done?: boolean;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
  scrollRef?: Ref<ScrollViewInstance>;
};

export function EditSheet({ title, dirty, busy = false, done = false, onClose, footer, children, scrollRef }: Props) {
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(0));
  const [confirming, setConfirming] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const closing = dismissed || done;
  const latestClose = useRef(onClose);
  const [drag] = useState(createSheetDrag);

  useEffect(() => {
    latestClose.current = onClose;
  });

  useEffect(() => () => { drag.stop(); }, [drag]);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: closing ? 0 : 1,
      duration: reduceMotion ? 0 : closing ? metrics.exitDuration : metrics.enterDuration,
      easing: closing ? exitEasing : enterEasing,
      useNativeDriver: false,
    });
    animation.start(({ finished }) => { if (finished && closing) latestClose.current(); });
    return () => animation.stop();
  }, [closing, progress, reduceMotion]);

  const leave = () => setDismissed(true);
  const requestClose = () => {
    if (busy || closing) return;
    if (dirty) setConfirming(true);
    else leave();
  };
  const translateY = Animated.add(progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.enterOffset, 0] }), drag.offset);

  useEffect(() => {
    drag.update({ held: busy || closing, reduceMotion, dismiss: requestClose });
  });

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={requestClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
        <Animated.View style={[styles.scrim, { opacity: progress }]}>
          <Pressable accessible={false} onPress={requestClose} style={styles.scrimTarget} />
        </Animated.View>
        <Animated.View accessibilityViewIsModal onLayout={event => drag.measure(event.nativeEvent.layout.height)} style={[styles.sheet, { marginBottom: Math.max(insets.bottom, metrics.floatGap), opacity: progress, transform: [{ translateY }] }]}>
          <View testID="edit-sheet-grabber" {...drag.handlers}>
            <View accessible={false} style={styles.handle} />
            <View style={styles.header}>
              <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
              <PressScale accessibilityRole="button" accessibilityLabel="Đóng bảng chỉnh sửa" accessibilityState={{ disabled: busy }} onPress={requestClose} style={styles.close}>
                <Icon name="close" size={metrics.closeIconSize} color={colors.closeIcon} />
              </PressScale>
            </View>
          </View>
          <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          <View style={styles.footer}>
            {confirming ? (
              <View accessibilityLiveRegion="polite" style={styles.confirm}>
                <Text style={styles.confirmText}>Bỏ thay đổi chưa lưu?</Text>
                <PressScale accessibilityRole="button" accessibilityLabel="Tiếp tục sửa" onPress={() => setConfirming(false)} style={supportStyles.primary}>
                  <Text style={supportStyles.primaryLabel}>Tiếp tục sửa</Text>
                </PressScale>
                <PressScale accessibilityRole="button" accessibilityLabel="Bỏ thay đổi" onPress={leave} style={styles.discard}>
                  <Text style={styles.discardLabel}>Bỏ thay đổi</Text>
                </PressScale>
              </View>
            ) : footer}
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: metrics.floatGap },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  scrimTarget: { flex: 1 },
  sheet: { maxHeight: metrics.maxHeight, width: metrics.fullWidth, maxWidth: metrics.maxWidth, alignSelf: 'center', paddingTop: metrics.paddingTop, paddingBottom: metrics.paddingBottom, paddingHorizontal: metrics.paddingHorizontal, borderRadius: metrics.radius, borderCurve: 'continuous', backgroundColor: colors.surface },
  handle: { alignSelf: 'center', width: metrics.handleWidth, height: metrics.handleHeight, borderRadius: metrics.handleRadius, backgroundColor: colors.handle },
  header: { minHeight: metrics.headerHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.headerGap },
  title: { flex: 1, color: colors.title, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  close: { width: metrics.closeSize, height: metrics.closeSize, borderRadius: metrics.closeRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.closeFill },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { gap: metrics.bodyGap, paddingBottom: metrics.bodyPaddingBottom },
  footer: { paddingTop: metrics.footerPaddingTop, gap: metrics.footerGap },
  confirm: { gap: metrics.confirmGap },
  confirmText: { color: colors.confirmText, fontSize: metrics.confirmSize, lineHeight: metrics.confirmLine, textAlign: 'center' },
  discard: { minHeight: metrics.confirmButtonHeight, alignItems: 'center', justifyContent: 'center' },
  discardLabel: { color: horizonColors.supportScreens.danger, fontSize: metrics.confirmSize },
});
