import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { FadeIn } from './earnings-motion';
import type { KaelRecoveryKind } from './use-kael-conversation';

const metrics = horizonLayout.kaelFailure;
const colors = horizonColors.kaelFailure;

export type KaelFailure = Readonly<{ message: string; recovery: KaelRecoveryKind | null }>;

const actionLabels: Readonly<Record<KaelRecoveryKind, readonly [string, string]>> = {
  retry: ['Thử lại', 'Try again'],
  continue: ['Tiếp tục', 'Continue'],
  reload: ['Kiểm tra lại', 'Check again'],
  settings: ['Mở Cài đặt', 'Open Settings'],
};

export function KaelFailureNote({ failure, onRecover }: { failure: KaelFailure; onRecover?: () => void | Promise<void> }) {
  const localize = useLocalizedCopy();
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const recover = async () => {
    setPending(true);
    try {
      await onRecover?.();
    } finally {
      if (mounted.current) setPending(false);
    }
  };
  const { message, recovery } = failure;
  return <FadeIn>
    <View testID="kael-failure-note" style={styles.note}>
      <View style={styles.row}>
        <View style={styles.glyph}><Icon name="alert" size={metrics.icon} color={colors.glyph} strokeWidth={metrics.iconStroke}/></View>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
      </View>
      {recovery !== null && onRecover && <PressScale accessibilityRole="button" accessibilityState={{ disabled: pending, busy: pending }} disabled={pending} hitSlop={metrics.actionSlop} onPress={recover} wrapperStyle={styles.actionWrap} style={styles.action}>
        <Text style={styles.actionText}>{pending && recovery === 'reload' ? localize('Đang kiểm tra…', 'Checking…') : localize(...actionLabels[recovery])}</Text>
      </PressScale>}
    </View>
  </FadeIn>;
}

const styles = StyleSheet.create({
  note: { gap: metrics.gap, paddingHorizontal: horizonLayout.kaelHomeScreen.replyInset },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.rowGap },
  glyph: { height: metrics.line, justifyContent: 'center' },
  message: { flex: 1, color: colors.message, fontSize: metrics.size, lineHeight: metrics.line },
  actionWrap: { alignSelf: 'flex-start', marginLeft: metrics.icon + metrics.rowGap },
  action: { height: metrics.actionHeight, paddingHorizontal: metrics.actionPadding, borderRadius: metrics.actionRadius, justifyContent: 'center', backgroundColor: colors.actionSurface },
  actionText: { color: colors.message, fontSize: metrics.actionSize, fontWeight: metrics.actionWeight },
});
