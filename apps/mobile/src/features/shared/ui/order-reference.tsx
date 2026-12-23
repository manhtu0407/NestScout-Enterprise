import { type ComponentRef, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { PressScale } from './glass-controls';
import { SmallPill } from './rule-parts';
import { AppText } from './text';

const metrics = horizonLayout.workerJobs;

function selectContents(node: unknown) {
  const selection = globalThis.getSelection?.();
  if (!node || !selection || typeof document === 'undefined') return;
  const range = document.createRange();
  range.selectNodeContents(node as Node);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function OrderReference({ reference, language, compact = false }: { reference: string; language: 'en' | 'vi'; compact?: boolean }) {
  const vi = language === 'vi';
  const [status, setStatus] = useState('');
  const referenceText = useRef<ComponentRef<typeof View>>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(reference);
      setStatus(vi ? 'Đã sao chép mã đơn.' : 'Order reference copied.');
    } catch {
      selectContents(referenceText.current);
      setStatus(vi ? 'Hãy chọn mã đơn để sao chép.' : 'Select the reference to copy it.');
    }
  }

  if (compact) return <View>
    <View style={styles.compactRow}>
      <Text style={styles.quiet}>{vi ? 'Mã đơn' : 'Order'}</Text>
      <View ref={referenceText} style={styles.reference}><Text selectable style={styles.code}>{reference}</Text></View>
      {Platform.OS === 'web' && <PressScale accessibilityRole="button" accessibilityLabel={vi ? 'Sao chép mã đơn' : 'Copy order reference'} hitSlop={metrics.referenceHitSlop} onPress={() => void copy()}><Text style={styles.copyLabel}>{vi ? 'Sao chép' : 'Copy'}</Text></PressScale>}
    </View>
    {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}
  </View>;

  return <View>
    <View style={styles.row}>
      <View style={styles.copy}>
        <AppText variant="caption" muted>{vi ? 'Mã đơn' : 'Order reference'}</AppText>
        <View ref={referenceText}><AppText selectable>{reference}</AppText></View>
      </View>
      {Platform.OS === 'web' && <SmallPill label={vi ? 'Sao chép' : 'Copy'} accessibilityLabel={vi ? 'Sao chép mã đơn' : 'Copy order reference'} onPress={() => void copy()} />}
    </View>
    {status ? <AppText variant="caption" accessibilityLiveRegion="polite">{status}</AppText> : null}
  </View>;
}

const styles = StyleSheet.create({
  compactRow: { flexDirection: 'row', alignItems: 'center', gap: metrics.factGap },
  reference: { flex: 1, minWidth: 0 },
  quiet: { color: horizonColors.muted, fontSize: metrics.noticeSize },
  code: { color: horizonColors.text, fontSize: metrics.noticeSize },
  copyLabel: { color: horizonColors.text, fontSize: metrics.noticeSize, fontWeight: metrics.choiceWeight },
  row: { flexDirection: 'row', alignItems: 'center', gap: horizonLayout.ruleParts.gap },
  copy: { flex: 1, minWidth: 0 },
});
