import { StyleSheet, Text } from 'react-native';

import { MoneyRow, PanelRule, RulePanel } from '@/features/shared';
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

type Props = { receipt?: Receipt; settled: boolean; gross: string; saving: { label: string; amount: string } | null; earnings: string | null; orderReference?: string };

export function PaymentReceipt({ receipt, settled, gross, saving, earnings, orderReference }: Props) {
  const reduced = receipt?.reduction != null && receipt.reduction !== '0';
  return <RulePanel>
    {receipt ? <>
      <Text accessibilityRole="header" style={styles.title}>{settled ? 'Phiếu thanh toán' : 'Chi tiết đơn'}</Text>
      <MoneyRow label="Tiền công" value={vnd(Number(receipt.labour))} {...(reduced ? { note: `Đã giảm ${vnd(Number(receipt.reduction))} sau khi xử lý khiếu nại` } : {})} />
      {receipt.lines.map((line, index) => <MoneyRow key={index} label={line.name} value={vnd(Number(line.amount))}
        note={`${line.quantity} × ${vnd(Number(line.unit_price))}${line.evidenced ? ' · Có ảnh hóa đơn' : ''}`} />)}
      <PanelRule />
    </> : null}
    <MoneyRow strong label="Giá đã thỏa thuận" value={vnd(Number(gross))} />
    {saving ? <MoneyRow tone="good" label={saving.label} value={'−' + vnd(Number(saving.amount))} /> : null}
    {receipt && receipt.commission !== null && receipt.commission_base !== null
      ? <MoneyRow label="Hoa hồng NestScout" note={`Tính trên ${vnd(Number(receipt.commission_base))}`} value={vnd(Number(receipt.commission))} /> : null}
    {earnings !== null ? <MoneyRow tone="good" label="Thu nhập theo đơn" value={vnd(Number(earnings))} /> : null}
    {settled ? <>
      <PanelRule />
      {orderReference ? <Text selectable style={styles.note}>{`Mã đơn ${orderReference}`}</Text> : null}
      {receipt ? <Text style={styles.note}>Đây là biên nhận của NestScout, không phải hóa đơn thuế.</Text> : null}
    </> : null}
  </RulePanel>;
}

const parts = horizonLayout.ruleParts;
const styles = StyleSheet.create({
  title: { color: horizonColors.text, fontSize: horizonLayout.requestsScreen.cardTitleSize, fontWeight: horizonLayout.requestsScreen.cardTitleWeight },
  note: { color: horizonColors.muted, fontSize: parts.noteSize, lineHeight: parts.noteLine },
});
