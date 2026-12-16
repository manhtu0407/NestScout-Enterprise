import { type ComponentRef, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { ActionButton } from './action-button';
import { AppText, BodyText } from './text';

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
    <BodyText muted>{vi ? 'Mã đơn' : 'Order reference'}</BodyText>
    <View ref={referenceText}><AppText selectable>{reference}</AppText></View>
    {Platform.OS === 'web' && <ActionButton secondary label={vi ? 'Sao chép mã đơn' : 'Copy order reference'} onPress={() => void copy()} />}
    {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}
  </View>;
}
