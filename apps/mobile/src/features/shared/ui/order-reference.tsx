import { type ComponentRef, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import { SmallPill } from './rule-parts';
import { AppText } from './text';

function selectContents(node: unknown) {
  const selection = globalThis.getSelection?.();
  if (!node || !selection || typeof document === 'undefined') return;
  const range = document.createRange();
  range.selectNodeContents(node as Node);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function OrderReference({ reference, language }: { reference: string; language: 'en' | 'vi' }) {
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
  row: { flexDirection: 'row', alignItems: 'center', gap: horizonLayout.ruleParts.gap },
  copy: { flex: 1, minWidth: 0 },
});
