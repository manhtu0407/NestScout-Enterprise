import { StyleSheet, Text, View } from 'react-native';

import { RuleLine } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';

type Line = { name: string; quantity: number; unit_price: string; amount: string; evidenced: boolean };
export type Receipt = { labour: string; materials: string; reduction: string | null; commission: string | null; commission_base: string | null; lines: Line[] };

const money = (value: unknown): value is string => typeof value === 'string' && /^\d{1,16}$/u.test(value) && Number.isSafeInteger(Number(value));

export function isReceipt(value: unknown): value is Receipt {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return money(row.labour) && money(row.materials) && [row.reduction, row.commission, row.commission_base].every(item => item === null || money(item))
    && Array.isArray(row.lines) && row.lines.every((item: unknown) => {
      if (typeof item !== 'object' || item === null) return false;
      const line = item as Record<string, unknown>;
      return typeof line.name === 'string' && Number.isSafeInteger(line.quantity) && money(line.unit_price) && money(line.amount) && typeof line.evidenced === 'boolean';
    });
}

function Row({ label, value }: { label: string; value: string }) {
  return <View accessible accessibilityLabel={`${label} ${value}`} style={styles.row}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.value}>{value}</Text>
  </View>;
}

export function PaymentReceipt({ receipt, settled }: { receipt: Receipt; settled: boolean }) {
  return <View style={styles.block}>
    <RuleLine id="payment-receipt"><Text accessibilityRole="header" style={styles.title}>{settled ? 'Phiếu thanh toán' : 'Chi tiết đơn'}</Text></RuleLine>
    <Row label="Tiền công" value={vnd(Number(receipt.labour))} />
    {receipt.lines.map((line, index) => <Row key={index} label={`${line.name} · ${line.quantity} × ${vnd(Number(line.unit_price))}${line.evidenced ? ' · Có ảnh hóa đơn' : ''}`} value={vnd(Number(line.amount))} />)}
    {receipt.reduction !== null && receipt.reduction !== '0' ? <Row label="Giảm sau khi xử lý khiếu nại" value={'−' + vnd(Number(receipt.reduction))} /> : null}
    {receipt.commission !== null && receipt.commission_base !== null
      ? <Row label={`Hoa hồng NestScout, tính trên ${vnd(Number(receipt.commission_base))}`} value={vnd(Number(receipt.commission))} /> : null}
    {settled ? <Text style={styles.label}>Đây là biên nhận của NestScout, không phải hóa đơn thuế.</Text> : null}
  </View>;
}

const metrics = horizonLayout.requestsScreen;
const styles = StyleSheet.create({
  block: { gap: metrics.blockGap },
  title: { color: horizonColors.text, fontSize: metrics.cardTitleSize, fontWeight: metrics.cardTitleWeight },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: metrics.cardGap },
  label: { flex: 1, minWidth: 0, color: horizonColors.muted, fontSize: metrics.metaSize },
  value: { color: horizonColors.text, fontSize: metrics.metaSize, fontVariant: ['tabular-nums'] },
});
