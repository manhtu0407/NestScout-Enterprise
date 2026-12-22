import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.ledger;
const colors = horizonColors.ledger;

type Props = { label: string; value: string; missing?: boolean; trailing?: ReactNode };

export function LedgerRow({ label, value, missing = false, trailing }: Props) {
  return <View style={styles.row}>
    <Text style={styles.label}>{label}</Text>
    <Text style={[styles.value, missing && styles.missing]}>{value}</Text>
    {trailing}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: metrics.gap, paddingVertical: metrics.paddingVertical, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.rule },
  label: { width: metrics.labelWidth, color: colors.label, fontSize: metrics.labelSize, lineHeight: metrics.line },
  value: { flex: 1, minWidth: 0, color: colors.value, fontSize: metrics.valueSize, lineHeight: metrics.line },
  missing: { color: colors.label },
});
