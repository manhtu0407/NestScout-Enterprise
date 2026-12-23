import { randomUUID } from 'expo-crypto';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { fieldText, financeRpc, PressScale } from '@/features/shared';
import { deviceStorage } from '@/lib/device-storage';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';

const status = {
  requested: 'Chờ xử lý',
  processing: 'Đang xử lý',
  uncertain: 'Đang giữ để đối soát',
  paid: 'Đã đối soát',
  rejected: 'Đã từ chối',
  failed: 'Không phát sinh chuyển tiền',
} as const;

type Item = { id: string; amount: string; state: keyof typeof status };
type Ledger = { minimum: string | null; maximum: string | null; items: Item[] };

const amountPattern = /^[1-9]\d{0,12}$/u;

function isItem(value: unknown): value is Item {
  const row = typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
  return row !== null && typeof row.id === 'string' && typeof row.amount === 'string' && amountPattern.test(row.amount)
    && typeof row.state === 'string' && Object.hasOwn(status, row.state);
}

function data(value: unknown): Ledger {
  if (typeof value === 'object' && value !== null) {
    const row = value as Record<string, unknown>;
    const minimumValid = row.minimum === null || (typeof row.minimum === 'string' && amountPattern.test(row.minimum));
    const maximumValid = row.maximum === null || row.maximum === '0' || (typeof row.maximum === 'string' && amountPattern.test(row.maximum));
    if (minimumValid && maximumValid && Array.isArray(row.items) && row.items.every(isItem)) return row as Ledger;
  }
  throw new Error('Invalid withdrawal data');
}

export function WorkerWithdrawals({ userId, onChange }: { userId: string; onChange: () => void }) {
  const [ledger, setLedger] = useState<Ledger>();
  const [amount, setAmount] = useState('');
  const [request, setRequest] = useState<{ key: string; amount: string }>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);

  const storageKey = 'nestscout.pending-withdrawal.' + userId;

  useEffect(() => {
    const control = new AbortController();
    Promise.all([financeRpc(userId, 'finance_my_withdrawals', {}, control.signal).then(data), deviceStorage.getItem(storageKey)])
      .then(([value, saved]) => {
        if (control.signal.aborted) return;
        if (saved) {
          const pending = JSON.parse(saved) as { key: string; amount: string };
          if (typeof pending.key !== 'string' || !/^[0-9a-f-]{36}$/iu.test(pending.key) || !amountPattern.test(pending.amount)) {
            throw new Error('Invalid pending withdrawal');
          }
          setRequest(pending);
          setAmount(pending.amount);
        }
        setLedger(value);
      })
      .catch(() => {
        if (!control.signal.aborted) {
          setLedger(previous => previous && { ...previous, maximum: null });
          setFailure('Chưa tải được yêu cầu rút tiền.');
        }
      })
      .finally(() => { if (!control.signal.aborted) setRefreshing(false); });
    return () => control.abort();
  }, [revision, storageKey, userId]);

  const minimum = ledger?.minimum;
  const maximum = ledger?.maximum;
  const enabled = Boolean(request || !refreshing && minimum && maximum && maximum !== '0');
  const canRequest = Boolean(request) || enabled && amountPattern.test(amount) && Number(amount) >= Number(minimum) && Number(amount) <= Number(maximum);

  async function submit() {
    if (!canRequest || busy) return;
    const command = request ?? { key: randomUUID(), amount };
    setRequest(command);
    setBusy(true);
    setFailure('');
    const control = new AbortController();
    const timeout = setTimeout(() => control.abort(), 15_000);
    try {
      await deviceStorage.setItem(storageKey, JSON.stringify(command));
      const response = await authenticatedFunctionRequest(userId, 'finance', { action: 'withdraw', ...command }, control.signal, fetch);
      if (response.status === 409) {
        await deviceStorage.removeItem(storageKey);
        setRequest(undefined);
        setFailure('Chưa thể giữ khoản tiền này. Kiểm tra số dư và tài khoản nhận tiền.');
        return;
      }
      if (!response.ok) throw new Error('Uncertain withdrawal');
      const item: unknown = await response.json();
      if (!isItem(item)) throw new Error('Invalid withdrawal confirmation');
      setLedger(previous => previous ? { ...previous, items: [item, ...previous.items.filter(entry => entry.id !== item.id)] } : previous);
      await deviceStorage.removeItem(storageKey);
      setRefreshing(true);
      setRequest(undefined);
      setAmount('');
      setRevision(value => value + 1);
      onChange();
    } catch {
      setFailure('Chưa xác định được kết quả. Gửi lại cùng số tiền để kiểm tra yêu cầu này.');
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  return <SupportSection title="Rút về ngân hàng"><View style={styles.stack}>
    {refreshing ? <Text accessibilityLiveRegion="polite" style={styles.text}>Đang cập nhật số dư khả dụng.</Text> : null}
    {!refreshing && !request && maximum === '0' ? <Text style={styles.text}>Chưa có số dư khả dụng để rút.</Text> : null}
    {enabled ? <SupportCard><View style={styles.form}>
      {request ? <Text style={styles.text}>Kiểm tra yêu cầu {vnd(Number(request.amount))}.</Text> : <Text style={styles.text}>Từ {vnd(Number(minimum))} đến {vnd(Number(maximum))}</Text>}
      <TextInput accessibilityLabel="Số tiền muốn rút" editable={!busy && request === undefined} keyboardType="number-pad" maxLength={13}
        onChangeText={setAmount} placeholder="Số tiền muốn rút" placeholderTextColor={horizonColors.workerJobs.placeholder}
        style={[fieldText.line, styles.field]} value={amount} />
      <PressScale accessibilityRole="button" accessibilityState={{ disabled: !canRequest || busy, busy }} disabled={!canRequest || busy}
        style={[supportStyles.secondary, (!canRequest || busy) && styles.disabled]} onPress={() => void submit()}><Text style={supportStyles.secondaryLabel}>Gửi yêu cầu</Text></PressScale>
    </View></SupportCard> : <PressScale accessibilityRole="button" accessibilityLabel="Rút về ngân hàng, chưa mở" accessibilityState={{ disabled: true }}
      disabled style={[supportStyles.secondary, styles.disabled]}><Text style={supportStyles.secondaryLabel}>Rút về ngân hàng</Text></PressScale>}
    {failure ? <Text accessibilityRole="alert" style={styles.text}>{failure}</Text> : null}
    {ledger?.items.length ? <SupportCard>{ledger.items.map(item => (
      <SupportRow key={item.id} leading={<PayoutArt id="cash" />} title={vnd(Number(item.amount))} detail={status[item.state]} />
    ))}</SupportCard> : null}
  </View></SupportSection>;
}

const metrics = horizonLayout.supportScreens;
const webField = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });
const styles = StyleSheet.create({
  stack: { gap: metrics.contactGap },
  disabled: { opacity: metrics.saveDisabledOpacity },
  form: { padding: metrics.workerCardPadding, gap: metrics.workerCardGap },
  field: { ...webField, minHeight: metrics.fieldHeight, borderRadius: metrics.fieldRadius, paddingHorizontal: metrics.fieldPaddingHorizontal, backgroundColor: horizonColors.profileKit.tileFill, color: horizonColors.workerJobs.fieldText, fontSize: metrics.fieldFontSize },
  text: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
});
