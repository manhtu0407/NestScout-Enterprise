import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

export const fieldText = StyleSheet.create({
  line: { paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' },
  area: { paddingVertical: horizonLayout.fieldText.areaPadding, includeFontPadding: false, textAlignVertical: 'top' },
});
