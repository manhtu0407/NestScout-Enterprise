import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { bareDigits, FloatingField, groupDigits, Icon, materialReceiptThreshold, MoneyRow, PanelRule, PressScale, RuleLine, SmallPill, type MaterialDraft } from '@/features/shared';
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
const parts = horizonLayout.ruleParts;
const moneyLength = 13;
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
      <RuleLine id="labour-quote">
        <Text style={styles.title}>Đề xuất phạm vi và giá</Text>
        <Text style={styles.hint}>{`Thay giá ${formatMoney(currentAmount, 'VND')} khi khách đồng ý.`}</Text>
      </RuleLine>
      <FloatingField label="Phần việc cần làm" value={scope} onChangeText={setScope} editable={!busy} multiline compact maxLength={maxText} />
      <FloatingField label="Tiền công (VND)" value={groupDigits(labour)} onChangeText={value => setLabour(bareDigits(value))} editable={!busy} keyboardType="number-pad" maxLength={moneyLength} />
      {rows.map((row, index) => {
        const draft = drafts[index] ?? null;
        return (
          <View key={row.id} style={styles.item}>
            <PanelRule />
            <View style={styles.itemHead}>
              <Text style={styles.itemTitle}>{`Vật tư ${index + 1}`}</Text>
              {draft ? <Text style={styles.hint}>{formatMoney(draft.quantity * draft.unit_price, 'VND')}</Text> : null}
              <PressScale accessibilityRole="button" accessibilityLabel={`Bỏ vật tư ${index + 1}`} accessibilityState={{ disabled: busy }} disabled={busy} hitSlop={parts.pillSlop}
                onPress={() => setRows(current => current.filter(item => item.id !== row.id))} style={styles.remove}>
                <Icon name="trash" size={parts.removeIcon} color={horizonColors.muted} />
              </PressScale>
            </View>
            <FloatingField label="Tên món" accessibilityLabel={`Tên vật tư ${index + 1}`} value={row.name} onChangeText={name => change(row.id, { name })} editable={!busy} maxLength={120} />
            <View style={styles.pair}>
              <View style={styles.quantity}><FloatingField label="Số lượng" accessibilityLabel={`Số lượng ${index + 1}`} value={row.quantity} onChangeText={quantity => change(row.id, { quantity })} editable={!busy} keyboardType="number-pad" maxLength={4} /></View>
              <View style={styles.price}><FloatingField label="Đơn giá (VND)" accessibilityLabel={`Đơn giá ${index + 1} (VND)`} value={groupDigits(row.price)} onChangeText={price => change(row.id, { price: bareDigits(price) })} editable={!busy} keyboardType="number-pad" maxLength={moneyLength} /></View>
            </View>
          </View>
        );
      })}
      {rows.length < maxRows ? (
        <View style={styles.pair}>
          <SmallPill label="Thêm vật tư" disabled={busy} onPress={() => {
            setRows(current => [...current, { id: nextId, name: '', quantity: '1', price: '' }]);
            setNextId(value => value + 1);
          }} />
        </View>
      ) : null}
      <FloatingField label="Lý do" value={rationale} onChangeText={setRationale} editable={!busy} multiline compact maxLength={maxText} />
      <View accessibilityLiveRegion="polite" style={styles.total}>
        {materialTotal > 0 ? <>
          <MoneyRow label="Tiền công" value={formatMoney(total - materialTotal, 'VND')} />
          <MoneyRow label="Vật tư" value={formatMoney(materialTotal, 'VND')} />
          <PanelRule />
        </> : null}
        <MoneyRow strong label="Tổng khách trả" value={formatMoney(total, 'VND')} />
        <Text style={styles.hint}>Hoa hồng chỉ tính trên tiền công. Chờ khách đồng ý rồi hãy mua vật tư.</Text>
      </View>
      {materialTotal >= materialReceiptThreshold ? <RuleLine id="receipt-photo"><Text style={styles.hint}>{`Vật tư từ ${formatMoney(materialReceiptThreshold, 'VND')} cần có ảnh hóa đơn. Thiếu ảnh thì tính hoa hồng như tiền công.`}</Text></RuleLine> : null}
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
  item: { gap: metrics.fieldGap },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: card.actionGap },
  itemTitle: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: card.statusSize, fontWeight: card.statusWeight },
  remove: { width: parts.pillHeight, height: parts.pillHeight, borderRadius: parts.pillRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: horizonColors.supportScreens.secondaryFill },
  pair: { flexDirection: 'row', gap: card.actionGap },
  quantity: { flex: parts.quantityFlex, minWidth: 0 },
  price: { flex: parts.priceFlex, minWidth: 0 },
  total: { gap: parts.panelGap, padding: parts.panelPadding, borderRadius: parts.panelRadius, backgroundColor: colors.fieldFill },
  title: { color: horizonColors.text, fontSize: card.cardTitleSize, fontWeight: card.cardTitleWeight },
  hint: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight },
  problem: { color: horizonColors.designKit.dangerFg, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight },
});
