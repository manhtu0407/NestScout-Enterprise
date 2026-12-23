import { useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { materialReceiptThreshold, RuleLine, type MaterialDraft } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatMoney } from './content';
import { ActionButton } from './worker-action-button';
import type { WorkerCommand } from './worker-jobs';

type Row = { id: number; name: string; quantity: string; price: string };
type Props = { formKey: string; currentAmount: number; busy: boolean; error: string | null; onCancel: () => void; onRun: (command: WorkerCommand) => void; onInvalid: (message: string) => void };

const metrics = horizonLayout.workerJobs;
const card = horizonLayout.requestsScreen;
const colors = horizonColors.workerJobs;
const webField = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });
const maxText = 4000;
const maxRows = 30;
const maxMoney = 1_000_000_000;

const whole = (value: string, minimum: number, maximum: number): number | null => {
  const number = /^\d{1,10}$/u.test(value) ? Number(value) : NaN;
  return number >= minimum && number <= maximum ? number : null;
};

function materialOf(row: Row): MaterialDraft | null {
  const name = row.name.trim();
  const quantity = whole(row.quantity, 1, 9999);
  const price = whole(row.price, 1, maxMoney);
  return name === '' || quantity === null || price === null ? null : { name, quantity, unit_price: price };
}

export function ScopeProposalForm({ formKey, currentAmount, busy, error, onCancel, onRun, onInvalid }: Props) {
  const [scope, setScope] = useState('');
  const [labour, setLabour] = useState('');
  const [rationale, setRationale] = useState('');
  const [rows, setRows] = useState<readonly Row[]>([]);
  const [nextId, setNextId] = useState(1);
  const drafts = rows.map(materialOf);
  const materialTotal = drafts.reduce((sum, item) => sum + (item ? item.quantity * item.unit_price : 0), 0);
  const total = materialTotal + (whole(labour, 0, maxMoney) ?? 0);

  const field = (label: string, value: string, onChange: (value: string) => void, options: { multiline?: boolean; number?: boolean; limit?: number; grow?: boolean } = {}) => (
    <View style={[styles.labelled, options.grow === true && styles.grow]}>
      <Text style={styles.hint}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!busy}
        multiline={options.multiline === true}
        keyboardType={options.number === true ? 'number-pad' : 'default'}
        maxLength={options.limit ?? maxText}
        style={[styles.field, options.multiline === true && styles.multiline]}
      />
    </View>
  );
  const change = (id: number, patch: Partial<Row>) => setRows(current => current.map(row => (row.id === id ? { ...row, ...patch } : row)));

  const send = () => {
    const work = scope.trim();
    const reason = rationale.trim();
    const pay = whole(labour, 0, maxMoney);
    if (!work || !reason || pay === null) return onInvalid('Nhập phần việc cần làm, tiền công (chỉ chữ số) và lý do.');
    const materials = drafts.filter(item => item !== null);
    if (materials.length !== rows.length) return onInvalid('Mỗi món vật tư cần có tên, số lượng và đơn giá.');
    if (total < 1 || total > maxMoney) return onInvalid('Tổng tiền phải lớn hơn 0 và không quá 1 tỷ đồng.');
    return onRun({ type: 'propose', scope: work, labour: pay, materials, rationale: reason, key: formKey });
  };

  return (
    <View style={styles.form}>
      <RuleLine id="labour-quote"><Text style={styles.title}>Đề xuất phạm vi và giá</Text></RuleLine>
      <Text style={styles.hint}>{`Giá đang áp dụng ${formatMoney(currentAmount, 'VND')}. Đề xuất này thay cho giá đó khi khách đồng ý.`}</Text>
      {field('Phần việc cần làm', scope, setScope, { multiline: true })}
      {field('Tiền công (VND)', labour, setLabour, { number: true, limit: 10 })}
      {rows.map((row, index) => (
        <View key={row.id} style={styles.row}>
          {field(`Tên vật tư ${index + 1}`, row.name, name => change(row.id, { name }), { limit: 120 })}
          <View style={styles.pair}>
            {field(`Số lượng ${index + 1}`, row.quantity, quantity => change(row.id, { quantity }), { number: true, limit: 4, grow: true })}
            {field(`Đơn giá ${index + 1} (VND)`, row.price, price => change(row.id, { price }), { number: true, limit: 10, grow: true })}
          </View>
          <ActionButton secondary disabled={busy} label="Bỏ món này" accessibilityLabel={`Bỏ vật tư ${index + 1}`} onPress={() => setRows(current => current.filter(item => item.id !== row.id))} />
        </View>
      ))}
      {rows.length < maxRows ? (
        <ActionButton secondary disabled={busy} label="Thêm vật tư" accessibilityLabel="Thêm vật tư" onPress={() => {
          setRows(current => [...current, { id: nextId, name: '', quantity: '1', price: '' }]);
          setNextId(value => value + 1);
        }} />
      ) : null}
      {field('Lý do', rationale, setRationale, { multiline: true })}
      <Text accessibilityLiveRegion="polite" style={styles.title}>{`Tổng khách trả ${formatMoney(total, 'VND')}`}</Text>
      <Text style={styles.hint}>Hoa hồng NestScout chỉ tính trên tiền công. Chờ khách đồng ý rồi hãy mua vật tư.</Text>
      {materialTotal >= materialReceiptThreshold ? <RuleLine id="receipt-photo"><Text style={styles.hint}>{`Vật tư từ ${formatMoney(materialReceiptThreshold, 'VND')} cần có ảnh hóa đơn. Món thiếu ảnh sẽ bị tính hoa hồng như tiền công.`}</Text></RuleLine> : null}
      {error ? <Text accessibilityRole="alert" style={styles.problem}>{error}</Text> : null}
      <View style={styles.pair}>
        <ActionButton secondary disabled={busy} label="Hủy" accessibilityLabel="Hủy đề xuất" onPress={onCancel} />
        <ActionButton disabled={busy} label={busy ? 'Đang gửi…' : 'Gửi khách'} accessibilityLabel="Gửi đề xuất cho khách" onPress={send} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: metrics.composerGap, padding: metrics.composerPadding, borderRadius: metrics.composerRadius, backgroundColor: colors.composerFill },
  row: { gap: metrics.fieldGap },
  labelled: { gap: metrics.fieldGap },
  pair: { flexDirection: 'row', gap: card.actionGap },
  title: { color: horizonColors.text, fontSize: card.statusSize, fontWeight: card.statusWeight },
  hint: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight },
  field: { ...webField, minHeight: metrics.fieldHeight, paddingHorizontal: metrics.fieldPaddingHorizontal, paddingVertical: metrics.composerPadding, borderRadius: metrics.fieldRadius, backgroundColor: colors.fieldFill, color: colors.fieldText, fontSize: metrics.fieldFontSize },
  multiline: { minHeight: metrics.fieldMultilineHeight, textAlignVertical: 'top' },
  grow: { flex: 1, minWidth: 0 },
  problem: { color: colors.waitingText, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight },
});
