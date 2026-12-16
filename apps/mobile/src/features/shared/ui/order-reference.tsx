import { useState } from 'react';
import { Platform, View } from 'react-native';

import { ActionButton } from './action-button';
import { AppText, BodyText } from './text';

export function OrderReference({ reference, language }: { reference: string; language: 'en' | 'vi' }) {
  const vi = language === 'vi';
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(reference);
      setStatus(vi ? 'Đã sao chép mã đơn.' : 'Order reference copied.');
    } catch {
      setStatus(vi ? 'Hãy chọn mã đơn để sao chép.' : 'Select the reference to copy it.');
    }
  }

  return <View>
    <BodyText muted>{vi ? 'Mã đơn' : 'Order reference'}</BodyText>
    <AppText selectable>{reference}</AppText>
    {Platform.OS === 'web' && <ActionButton secondary label={vi ? 'Sao chép mã đơn' : 'Copy order reference'} onPress={() => void copy()} />}
    {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}
  </View>;
}
