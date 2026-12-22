import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, PressScale, useGlassAccessibility, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { SignaturePad } from './signature-pad';
import { hasInk, type Strokes } from './signature-strokes';
import { supportStyles } from './support-shell';

const frame = horizonLayout.editSheet;
const metrics = horizonLayout.signatureSheet;
const frameColors = horizonColors.editSheet;
const colors = horizonColors.signatureSheet;
const enterEasing = Easing.bezier(0.32, 0.72, 0, 1);
const exitEasing = Easing.bezier(0.23, 1, 0.32, 1);
const second = 1000;

export type SignatureOutcome = 'awaiting' | 'signed' | 'expired';

type Props = { summary: string; deadline: number; outcome: SignatureOutcome; onSign: (strokes: Strokes) => Promise<void>; onClose: () => void;
  paymentPending?: boolean };

function remainingLabel(milliseconds: number) {
  const seconds = Math.ceil(milliseconds / second);
  return `Còn ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function SignatureSheet({ summary, deadline, outcome, onSign, onClose, paymentPending = false }: Props) {
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(0));
  const [now, setNow] = useState(() => Date.now());
  const [strokes, setStrokes] = useState<Strokes>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const latestClose = useRef(onClose);
  const remaining = Math.max(0, deadline - now);
  const signed = outcome === 'signed';
  const expired = outcome === 'expired' || (!signed && !saving && remaining === 0);
  const ready = !saving && hasInk(strokes);

  useEffect(() => {
    latestClose.current = onClose;
  });

  useEffect(() => {
    if (outcome !== 'awaiting') return undefined;
    const tick = setInterval(() => setNow(Date.now()), second);
    return () => clearInterval(tick);
  }, [outcome]);

  useEffect(() => {
    if (!signed) return undefined;
    const hold = setTimeout(() => setLeaving(true), metrics.signedHoldMs);
    return () => clearTimeout(hold);
  }, [signed]);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: leaving ? 0 : 1,
      duration: reduceMotion ? 0 : leaving ? frame.exitDuration : frame.enterDuration,
      easing: leaving ? exitEasing : enterEasing,
      useNativeDriver: false,
    });
    animation.start(({ finished }) => { if (finished && leaving) latestClose.current(); });
    return () => animation.stop();
  }, [leaving, progress, reduceMotion]);

  const close = () => { if (!saving) setLeaving(true); };
  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSign(strokes);
    } catch {
      setFailed(true);
    } finally {
      setNow(Date.now());
      setSaving(false);
    }
  };
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : frame.enterOffset, 0] });

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close}>
      <View style={styles.root}>
        <Animated.View style={[styles.scrim, { opacity: progress }]} />
        <Animated.View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, frame.paddingBottom), opacity: progress, transform: [{ translateY }] }]}>
          <SwipeView testID="signature-sheet-grip" onSwipeDown={close}>
          <View accessible={false} style={styles.handle} />
          <View style={styles.header}>
            <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>Ký xác nhận hoàn tất</Text>
            {!signed && !expired ? <View style={styles.countdown}><Text style={styles.countdownLabel}>{remainingLabel(remaining)}</Text></View> : null}
            {!signed && !expired ? <PressScale accessibilityRole="button" accessibilityLabel="Đóng" accessibilityState={{ disabled: saving }} disabled={saving} hitSlop={metrics.closeSlop} onPress={close} style={[styles.close, saving && styles.unavailable]}>
              <Icon name="close" size={metrics.closeIcon} color={colors.countdownText} />
            </PressScale> : null}
          </View>
          </SwipeView>
          <Text numberOfLines={2} style={styles.summary}>{summary}</Text>
          {signed ? (
            <View accessibilityLiveRegion="polite" style={styles.result}>
              <View style={styles.signed}>
                <Icon name="check" size={metrics.signedIconSize} color={colors.signedText} />
                <Text style={styles.signedLabel}>Đã ký</Text>
              </View>
            </View>
          ) : expired ? (
            <>
              <View accessibilityLiveRegion="polite" style={styles.lapsed}>
                <View style={styles.lapsedGlyph}><Icon name="clock" size={metrics.lapsedIcon} color={colors.note} /></View>
                <Text style={styles.expired}>{paymentPending ? 'Đã hết thời gian ký. Bạn có thể mở lại để ký xác nhận.' : 'Đã hết thời gian ký. Công việc đã đóng.'}</Text>
              </View>
              <PressScale accessibilityRole="button" accessibilityLabel="Đóng" onPress={close} style={supportStyles.secondary}>
                <Text style={supportStyles.secondaryLabel}>Đóng</Text>
              </PressScale>
            </>
          ) : (
            <>
              <Text style={[styles.paid, paymentPending && styles.unpaid]}>{paymentPending ? 'Bạn có thể chọn cách thanh toán sau khi ký xác nhận.' : 'Công việc đã được thanh toán đủ.'}</Text>
              <View>
                <SignaturePad strokes={strokes} disabled={saving} onChange={setStrokes} />
                {strokes.length > 0 ? <PressScale accessibilityRole="button" accessibilityLabel="Vẽ lại" accessibilityState={{ disabled: saving }} disabled={saving} hitSlop={metrics.closeSlop} onPress={() => setStrokes([])} wrapperStyle={styles.redraw} style={[styles.redrawTarget, saving && styles.unavailable]}>
                  <Text style={styles.redrawLabel}>Vẽ lại</Text>
                </PressScale> : null}
              </View>
              <Text style={styles.note}>Xác nhận trong ứng dụng, không phải chữ ký số có chứng thực.</Text>
              {failed ? <Text accessibilityLiveRegion="polite" style={styles.failure}>Chưa lưu được chữ ký. Vui lòng thử lại.</Text> : null}
              <PressScale accessibilityRole="button" accessibilityLabel="Hoàn tất" accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={submit} style={[supportStyles.primary, !ready && styles.unavailable]}>
                <Text style={supportStyles.primaryLabel}>{saving ? 'Đang lưu…' : 'Hoàn tất'}</Text>
              </PressScale>
            </>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: frameColors.scrim },
  sheet: { width: frame.fullWidth, maxWidth: frame.maxWidth, alignSelf: 'center', gap: metrics.gap, paddingTop: frame.paddingTop, paddingHorizontal: frame.paddingHorizontal, borderTopLeftRadius: frame.radius, borderTopRightRadius: frame.radius, backgroundColor: frameColors.surface },
  handle: { alignSelf: 'center', width: frame.handleWidth, height: frame.handleHeight, borderRadius: frame.handleRadius, backgroundColor: frameColors.handle },
  header: { minHeight: frame.headerHeight, flexDirection: 'row', alignItems: 'center', gap: frame.headerGap },
  title: { flex: 1, color: frameColors.title, fontSize: frame.titleSize, fontWeight: frame.titleWeight },
  countdown: { paddingHorizontal: metrics.countdownPaddingX, paddingVertical: metrics.countdownPaddingY, borderRadius: metrics.countdownRadius, backgroundColor: colors.countdownFill },
  countdownLabel: { color: colors.countdownText, fontSize: metrics.countdownSize, fontWeight: metrics.countdownWeight, fontVariant: ['tabular-nums'] },
  summary: { color: frameColors.title, fontSize: metrics.summarySize, lineHeight: metrics.summaryLine, fontWeight: metrics.summaryWeight },
  paid: { color: colors.paid, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  note: { color: colors.note, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  failure: { color: horizonColors.supportScreens.danger, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  close: { width: metrics.closeSize, height: metrics.closeSize, borderRadius: metrics.closeRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.countdownFill },
  redraw: { position: 'absolute', top: metrics.redrawInset, right: metrics.redrawInset },
  redrawTarget: { height: metrics.closeSize, paddingHorizontal: metrics.redrawPadding, justifyContent: 'center' },
  redrawLabel: { color: colors.countdownText, fontSize: metrics.noteSize, fontWeight: metrics.summaryWeight },
  unpaid: { color: colors.note },
  lapsed: { flexDirection: 'row', gap: metrics.signedGap, paddingBottom: metrics.lapsedBottom },
  lapsedGlyph: { height: metrics.summaryLine, justifyContent: 'center' },
  unavailable: { opacity: metrics.unavailableOpacity },
  result: { minHeight: metrics.padHeight, alignItems: 'center', justifyContent: 'center' },
  signed: { flexDirection: 'row', alignItems: 'center', gap: metrics.signedGap, paddingHorizontal: metrics.signedPaddingX, paddingVertical: metrics.signedPaddingY, borderRadius: metrics.signedRadius, backgroundColor: colors.signedFill },
  signedLabel: { color: colors.signedText, fontSize: metrics.signedSize, fontWeight: metrics.signedWeight },
  expired: { flex: 1, color: frameColors.confirmText, fontSize: metrics.summarySize, lineHeight: metrics.summaryLine },
});
