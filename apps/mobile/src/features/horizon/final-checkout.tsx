import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { financeRpc, PressScale } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';

type Ready = { state: 'ready'; gross: string };
type Order = {
  state: 'awaiting_payment' | 'review' | 'settled';
  reference: string;
  method: 'direct';
  gross: string;
  payable: string;
  discount: string;
  worker_earnings: string | null;
  confirmed: boolean;
  sandbox: boolean;
};
type Checkout = Ready | Order | { state: 'unavailable' };

const digits = /^\d{1,16}$/u;

function isMoney(value: unknown): value is string {
  return typeof value === 'string' && digits.test(value) && Number.isSafeInteger(Number(value));
}

function parseCheckout(value: unknown): Checkout {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid checkout response');
  const row = value as Record<string, unknown>;
  if (row.state === 'unavailable') return { state: 'unavailable' };
  if (row.state === 'ready' && isMoney(row.gross)) return { state: 'ready', gross: row.gross };
  if ((row.state === 'awaiting_payment' || row.state === 'review' || row.state === 'settled')
    && row.method === 'direct' && typeof row.reference === 'string' && isMoney(row.gross)
    && isMoney(row.payable) && isMoney(row.discount) && (row.worker_earnings === null || isMoney(row.worker_earnings))
    && typeof row.confirmed === 'boolean' && typeof row.sandbox === 'boolean') return row as Order;
  throw new Error('Invalid checkout response');
}

function readCheckout(userId: string, jobId: string, signal: AbortSignal) {
  return financeRpc(userId, 'finance_checkout_read', { p_job: jobId }, signal).then(parseCheckout);
}

const stateLabel = {
  awaiting_payment: 'Chờ khách và thợ xác nhận thanh toán',
  review: 'Đang xem xét khoản thanh toán',
  settled: 'Đã xác nhận thanh toán',
} as const;

export function FinalCheckout({ userId, jobId, audience }: { userId: string; jobId: string; audience: 'customer' | 'worker' }) {
  const [checkout, setCheckout] = useState<Checkout>();
  const [amount, setAmount] = useState('');
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const control = new AbortController();
    readCheckout(userId, jobId, control.signal).then(
      value => { if (!control.signal.aborted) setCheckout(value); },
      () => { if (!control.signal.aborted) setFailure('Chưa tải được thanh toán. Vui lòng thử lại.'); },
    );
    return () => control.abort();
  }, [jobId, revision, userId]);

  function refresh() {
    setFailure('');
    setRevision(value => value + 1);
  }

  async function open(signal: AbortSignal) {
    const response = await authenticatedFunctionRequest(userId, 'finance', { job_id: jobId }, signal, fetch);
    if (response.ok) return parseCheckout(await response.json());
    const error: unknown = await response.json().catch(() => null);
    if (response.status === 409 && typeof error === 'object' && error !== null
      && 'code' in error && error.code === 'direct_unavailable') {
      throw new Error('Hiện chưa thể chọn thanh toán tiền mặt cho đơn này.');
    }
    throw new Error('Chưa mở được thanh toán. Hãy tải lại trước khi thử lại.');
  }

  async function submit() {
    if (busy || !checkout || checkout.state === 'unavailable') return;
    setFailure('');
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      if (checkout.state === 'ready') {
        setCheckout(await open(controller.signal));
      } else if (isMoney(amount)) {
        const result = await financeRpc(userId, 'finance_confirm_direct', {
          p_job: jobId, p_reference: checkout.reference, p_amount: Number(amount),
        }, controller.signal);
        setCheckout(parseCheckout(result));
      }
    } catch (error) {
      setFailure(checkout.state === 'ready' && error instanceof Error
        && error.message === 'Hiện chưa thể chọn thanh toán tiền mặt cho đơn này.'
        ? error.message : 'Chưa cập nhật được thanh toán. Hãy tải lại để kiểm tra.');
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  if (checkout?.state === 'unavailable' && audience === 'customer') return null;
  if (checkout === undefined && !failure) return null;
  const order = checkout && 'reference' in checkout ? checkout : null;
  const ready = checkout?.state === 'ready' && audience === 'customer';
  const canConfirm = order?.state === 'awaiting_payment' && !order.confirmed;
  const worker = audience === 'worker';

  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>Thanh toán sau khi hoàn tất</Text>
    {ready ? <Text style={styles.copy}>Giá đã thỏa thuận {vnd(Number(checkout.gross))}</Text> : null}
    {order ? <>
      {order.sandbox ? <Text style={styles.copy}>Giao dịch thử nghiệm</Text> : null}
      <Text accessibilityLiveRegion="polite" style={styles.copy}>{stateLabel[order.state]}</Text>
      <Text style={styles.copy}>Thanh toán tiền mặt</Text>
      <Text style={styles.copy}>Giá đã thỏa thuận {vnd(Number(order.gross))}</Text>
      {!worker && order.discount !== '0' ? <Text style={styles.copy}>Ưu đãi NestScout {vnd(Number(order.discount))}</Text> : null}
      <Text style={styles.title}>{order.state === 'settled' ? 'Đã thanh toán' : worker ? 'Số tiền cần nhận' : 'Số tiền cần trả'} {vnd(Number(order.payable))}</Text>
      {order.worker_earnings ? <Text style={styles.copy}>Thu nhập theo đơn {vnd(Number(order.worker_earnings))}</Text> : null}
      {order.state === 'settled' ? <Text selectable style={styles.copy}>Mã thanh toán {order.reference}</Text> : null}
    </> : null}
    {checkout?.state === 'unavailable' && worker ? <Text style={styles.copy}>Chưa có giao dịch để xác nhận.</Text> : null}
    {canConfirm ? <TextInput accessibilityLabel={worker ? 'Số tiền thực nhận' : 'Số tiền đã trả'}
      editable={!busy} keyboardType="number-pad" maxLength={16} onChangeText={setAmount} placeholder={worker ? 'Số tiền thực nhận' : 'Số tiền đã trả'}
      placeholderTextColor={horizonColors.muted} style={styles.input} value={amount} /> : null}
    {ready || canConfirm ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy || (!ready && !isMoney(amount)) }}
      onPress={() => void submit()} disabled={busy || (!ready && !isMoney(amount))} style={styles.action}>
      <Text style={styles.title}>{ready ? 'Chọn thanh toán tiền mặt' : worker ? 'Xác nhận đã nhận tiền' : 'Xác nhận đã trả tiền'}</Text>
    </PressScale> : null}
    {failure ? <Text accessibilityRole="alert" style={styles.copy}>{failure}</Text> : null}
    {order?.state !== 'settled' ? <PressScale accessibilityRole="button" accessibilityState={{ disabled: busy }}
      onPress={refresh} disabled={busy} style={styles.action}><Text style={styles.copy}>Tải lại thanh toán</Text></PressScale> : null}
  </View>;
}

const metrics = horizonLayout.requestsScreen;
const styles = StyleSheet.create({
  card: { gap: metrics.cardGap, padding: metrics.cardPadding, borderRadius: metrics.cardRadius, backgroundColor: horizonColors.requestsScreen.cardFill },
  title: { color: horizonColors.text, fontSize: metrics.cardTitleSize, fontWeight: metrics.cardTitleWeight },
  copy: { color: horizonColors.text, fontSize: metrics.metaSize },
  action: { paddingVertical: metrics.cardPadding, minHeight: metrics.actionHeight, justifyContent: 'center' },
  input: { color: horizonColors.text, padding: metrics.cardPadding, minHeight: metrics.actionHeight },
});
