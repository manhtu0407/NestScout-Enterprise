import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { financeRpc, PressScale, signJobCompletion } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { isReceipt, PaymentReceipt, type Receipt } from './payment-receipt';
import { SignatureSheet, type SignatureOutcome } from './signature-sheet';
import type { Strokes } from './signature-strokes';
import { SyntheticFinanceCode } from './synthetic-finance-code';

type Method = 'direct' | 'enterprise_qr';
type Ready = { state: 'ready'; gross: string; syntheticQr: boolean; autoAccepted?: boolean; terms?: { labour: string; materials: string } };
type SignatureWindow = { deadline: number; summary: string; outcome: SignatureOutcome };
type Order = {
  state: 'awaiting_payment' | 'review' | 'settled';
  reference: string;
  method: Method;
  gross: string;
  payable: string;
  discount: string;
  worker_earnings: string | null;
  confirmed: boolean;
  sandbox: boolean;
  qr_payload?: string | null;
  promotion_bps?: number | null;
  refund?: { state: 'posted' | 'manual_review'; amount: string } | null;
  cash_review?: boolean;
  auto_accepted?: boolean;
  receipt?: Receipt;
};
type Checkout = Ready | Order | { state: 'unavailable' | 'signature_required' };

const digits = /^\d{1,16}$/u;

function isMoney(value: unknown): value is string {
  return typeof value === 'string' && digits.test(value) && Number.isSafeInteger(Number(value));
}

function isRefund(value: unknown): value is NonNullable<Order['refund']> {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (row.state === 'posted' || row.state === 'manual_review') && isMoney(row.amount);
}

function parseCheckout(value: unknown): Checkout {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid checkout response');
  const row = value as Record<string, unknown>;
  if (row.state === 'unavailable') return { state: 'unavailable' };
  if (row.state === 'signature_required') return { state: 'signature_required' };
  if (row.state === 'ready' && isMoney(row.gross)) {
    const itemized = isMoney(row.labour) && isMoney(row.materials) ? { terms: { labour: row.labour, materials: row.materials } } : {};
    return { state: 'ready', gross: row.gross, syntheticQr: row.synthetic_qr === true, ...(row.auto_accepted === true ? { autoAccepted: true } : {}), ...itemized };
  }
  if ((row.state === 'awaiting_payment' || row.state === 'review' || row.state === 'settled')
    && (row.method === 'direct' || row.method === 'enterprise_qr') && typeof row.reference === 'string' && isMoney(row.gross)
    && isMoney(row.payable) && isMoney(row.discount) && (row.worker_earnings === null || isMoney(row.worker_earnings))
    && typeof row.confirmed === 'boolean' && typeof row.sandbox === 'boolean'
    && (row.qr_payload == null || (row.sandbox && typeof row.qr_payload === 'string' && row.qr_payload.startsWith('NS-SYNTHETIC:')))
    && (row.refund == null || ((row.sandbox || row.receipt !== undefined) && row.state === 'settled' && isRefund(row.refund)))
    && (row.receipt === undefined || isReceipt(row.receipt))
    && (row.cash_review === undefined || typeof row.cash_review === 'boolean')
    && (row.promotion_bps == null || row.promotion_bps === 1499 || row.promotion_bps === 1000)) return row as Order;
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

type Commitment = 'unavailable' | 'eligible' | 'reserved' | 'qr_available';

async function directCommitment(userId: string, jobId: string, reserve: boolean, signal: AbortSignal): Promise<Commitment> {
  const result = await financeRpc(userId, 'finance_direct_commitment', { p_job: jobId, p_reserve: reserve }, signal);
  if (typeof result === 'object' && result !== null && 'state' in result) {
    const { state } = result;
    if (state === 'unavailable' || state === 'eligible' || state === 'reserved' || state === 'qr_available') return state;
  }
  throw new Error('Invalid direct payment commitment');
}

export function ActiveCheckout({ userId, jobId }: { userId: string; jobId: string }) {
  const [state, setState] = useState<Commitment>('unavailable');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void directCommitment(userId, jobId, false, controller.signal).then(
      value => { if (!controller.signal.aborted) setState(value); },
      () => undefined,
    );
    return () => controller.abort();
  }, [jobId, userId]);

  async function reserve() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      setState(await directCommitment(userId, jobId, true, controller.signal));
    } catch {
      setFailed(true);
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  if (state === 'unavailable') return null;
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>Thanh toán thử nghiệm sau khi hoàn tất</Text>
    {state === 'reserved' ? <Text accessibilityLiveRegion="polite" style={styles.copy}>Đã giữ lựa chọn thanh toán tiền mặt theo giá hiện tại.</Text> : null}
    {state === 'qr_available' ? <Text accessibilityLiveRegion="polite" style={styles.copy}>Đơn này có thể thanh toán bằng QR thử nghiệm sau khi ký xác nhận.</Text> : null}
    {state === 'eligible' ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      disabled={busy} onPress={() => void reserve()} style={styles.action}>
      <Text style={styles.copy}>Giữ trước lựa chọn thanh toán tiền mặt</Text>
    </PressScale> : null}
    {failed ? <Text accessibilityRole="alert" style={styles.copy}>Chưa xác nhận được lựa chọn. Vui lòng thử lại.</Text> : null}
  </View>;
}

export function FinalCheckout({ userId, jobId, audience, onOpened }: { userId: string; jobId: string; audience: 'customer' | 'worker'; onOpened?: (opened: boolean) => void }) {
  const [checkout, setCheckout] = useState<Checkout>();
  const [amount, setAmount] = useState('');
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [signature, setSignature] = useState<SignatureWindow>();

  useEffect(() => {
    const control = new AbortController();
    readCheckout(userId, jobId, control.signal).then(
      value => {
        if (control.signal.aborted) return;
        setCheckout(value);
        onOpened?.('reference' in value);
      },
      () => { if (!control.signal.aborted) setFailure('Chưa tải được thanh toán. Vui lòng thử lại.'); },
    );
    return () => control.abort();
  }, [jobId, onOpened, revision, userId]);

  function refresh() {
    setFailure('');
    setRevision(value => value + 1);
  }

  async function open(method: Method | 'simulate', signal: AbortSignal) {
    const response = await authenticatedFunctionRequest(userId, 'finance',
      method === 'simulate' ? { job_id: jobId, action: 'simulate_qr' } : { job_id: jobId, method }, signal, fetch);
    if (response.ok) return parseCheckout(await response.json());
    const error: unknown = await response.json().catch(() => null);
    if (response.status === 409 && typeof error === 'object' && error !== null
      && 'code' in error && error.code === 'direct_unavailable') {
      throw new Error('Hiện chưa thể chọn thanh toán tiền mặt cho đơn này.');
    }
    throw new Error('Chưa mở được thanh toán. Hãy tải lại trước khi thử lại.');
  }

  async function submit(method?: Method | 'simulate') {
    if (busy || !checkout || checkout.state === 'unavailable') return;
    setFailure('');
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      if (checkout.state === 'signature_required') {
        const raw = await financeRpc(userId, 'finance_request_signature', { p_job: jobId }, controller.signal);
        if (typeof raw !== 'object' || raw === null || !('summary' in raw) || typeof raw.summary !== 'string'
          || !('expires_at' in raw) || typeof raw.expires_at !== 'string'
          || !('server_now' in raw) || typeof raw.server_now !== 'string') throw new Error('Invalid signature window');
        const remaining = Date.parse(raw.expires_at) - Date.parse(raw.server_now);
        if (!Number.isFinite(remaining)) throw new Error('Invalid signature clock');
        if ('state' in raw && raw.state === 'signed') refresh();
        else setSignature({ deadline: Date.now() + remaining, summary: raw.summary, outcome: 'awaiting' });
      } else if (method) {
        setCheckout(await open(method, controller.signal));
      } else if ('reference' in checkout && checkout.method === 'direct' && isMoney(amount)) {
        const result = await financeRpc(userId, checkout.cash_review ? 'finance_reconfirm_direct' : 'finance_confirm_direct', {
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

  async function sign(strokes: Strokes) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      await signJobCompletion(userId, jobId, strokes, controller.signal);
      setSignature(current => current && { ...current, outcome: 'signed' });
      refresh();
    } finally {
      clearTimeout(timeout);
    }
  }

  if (checkout?.state === 'unavailable' && audience === 'customer') return null;
  if (checkout === undefined && !failure) return null;
  const order = checkout && 'reference' in checkout ? checkout : null;
  const worker = audience === 'worker';
  const ready = checkout?.state === 'ready' && !worker;
  const collecting = checkout?.state === 'ready' && worker && checkout.autoAccepted === true;
  const needsSignature = checkout?.state === 'signature_required' && !worker;
  const canConfirm = order?.method === 'direct' && (order.state === 'awaiting_payment' || order.cash_review === true) && !order.confirmed;
  const canSimulate = !worker && order?.method === 'enterprise_qr' && order.state === 'awaiting_payment' && order.qr_payload;
  const promotion = order?.promotion_bps === 1499 ? '14,99%' : order?.promotion_bps === 1000 ? '10%' : '';

  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>Thanh toán sau khi hoàn tất</Text>
    {ready ? <Text style={styles.copy}>Giá đã thỏa thuận {vnd(Number(checkout.gross))}</Text> : null}
    {ready && checkout.terms && checkout.terms.materials !== '0' ? <Text style={styles.copy}>
      {`Gồm tiền công ${vnd(Number(checkout.terms.labour))} và vật tư ${vnd(Number(checkout.terms.materials))}`}
    </Text> : null}
    {collecting ? <Text style={styles.copy}>
      {`Khách không phản hồi trong 48 giờ nên công việc đã được tự động nghiệm thu. Số tiền theo đơn là ${vnd(Number(checkout.gross))}. Chỉ ghi nhận khi bạn đã cầm đủ tiền; nếu chưa nhận được, hãy gửi yêu cầu hỗ trợ.`}
    </Text> : null}
    {needsSignature ? <PressScale accessibilityRole="button" disabled={busy} accessibilityState={{ busy, disabled: busy }}
      onPress={() => void submit()} style={styles.primary}><Text style={styles.primaryLabel}>Ký xác nhận hoàn tất dịch vụ</Text></PressScale> : null}
    {order ? <>
      {order.sandbox ? <Text style={styles.copy}>Giao dịch thử nghiệm</Text> : null}
      <Text accessibilityLiveRegion="polite" style={styles.copy}>{order.method === 'enterprise_qr' && order.state === 'awaiting_payment'
        ? 'Chờ xác minh khoản thanh toán QR'
        : order.state === 'awaiting_payment' && order.confirmed ? `Bạn đã xác nhận. Đang chờ ${worker ? 'khách' : 'thợ'} xác nhận.`
          : order.state === 'awaiting_payment' && order.auto_accepted === true ? worker ? 'Chờ bạn xác nhận đã nhận tiền' : 'Chờ thợ xác nhận đã nhận tiền' : stateLabel[order.state]}</Text>
      <Text style={styles.copy}>{order.method === 'enterprise_qr' ? 'Thanh toán QR thử nghiệm' : 'Thanh toán tiền mặt'}</Text>
      <Text style={styles.copy}>Giá đã thỏa thuận {vnd(Number(order.gross))}</Text>
      {!worker && order.discount !== '0' ? <Text style={styles.copy}>
        {promotion ? `Ưu đãi NestScout ${promotion}` : 'Ưu đãi NestScout'} {vnd(Number(order.discount))}
      </Text> : null}
      {!worker || order.method === 'direct' ? <Text style={styles.title}>{order.state === 'settled' ? 'Đã thanh toán' : worker ? 'Số tiền cần nhận' : 'Số tiền cần trả'} {vnd(Number(order.payable))}</Text> : null}
      {order.worker_earnings ? <Text style={styles.copy}>Thu nhập theo đơn {vnd(Number(order.worker_earnings))}</Text> : null}
      {order.state === 'settled' ? <Text selectable style={styles.copy}>Mã thanh toán {order.reference}</Text> : null}
      {order.receipt ? <PaymentReceipt receipt={order.receipt} settled={order.state === 'settled'} /> : null}
      {order.refund ? <Text accessibilityLiveRegion="polite" style={styles.copy}>
        {(order.refund.state === 'posted' ? 'Đã ghi nhận hoàn tiền' : 'Hoàn tiền đang được xem xét') + (order.sandbox ? ' thử nghiệm' : '')}
        {' · ' + vnd(Number(order.refund.amount))}
      </Text> : null}
    </> : null}
    {checkout?.state === 'unavailable' && worker ? <Text style={styles.copy}>Chưa có giao dịch để xác nhận.</Text> : null}
    {order?.cash_review ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{order.confirmed
      ? 'Đã ghi nhận xác nhận lại. Đang chờ bên còn lại.' : 'Hai bên cần xác nhận lại đúng số tiền của đơn.'}</Text> : null}
    {canConfirm ? <TextInput accessibilityLabel={worker ? 'Số tiền thực nhận' : 'Số tiền đã trả'}
      editable={!busy} keyboardType="number-pad" maxLength={16} onChangeText={setAmount} placeholder={worker ? 'Số tiền thực nhận' : 'Số tiền đã trả'}
      placeholderTextColor={horizonColors.muted} style={styles.input} value={amount} /> : null}
    {ready ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      onPress={() => void submit('direct')} disabled={busy} style={styles.primary}>
      <Text style={styles.primaryLabel}>Chọn thanh toán tiền mặt</Text>
    </PressScale> : null}
    {collecting ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      onPress={() => void submit('direct')} disabled={busy} style={styles.primary}>
      <Text style={styles.primaryLabel}>Ghi nhận khách trả tiền mặt</Text>
    </PressScale> : null}
    {ready && checkout.syntheticQr ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      onPress={() => void submit('enterprise_qr')} disabled={busy} style={styles.primary}>
      <Text style={styles.primaryLabel}>Chọn thanh toán QR thử nghiệm</Text>
    </PressScale> : null}
    {canSimulate ? <>
      <SyntheticFinanceCode payload={canSimulate} />
      <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
        onPress={() => void submit('simulate')} disabled={busy} style={styles.primary}>
        <Text style={styles.primaryLabel}>Xác nhận giao dịch thử nghiệm</Text>
      </PressScale>
    </> : null}
    {canConfirm ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy || !isMoney(amount) }}
      onPress={() => void submit()} disabled={busy || !isMoney(amount)} style={[styles.primary, !isMoney(amount) && styles.locked]}>
      <Text style={styles.primaryLabel}>{order?.cash_review ? 'Xác nhận lại số tiền' : worker ? 'Xác nhận đã nhận tiền' : 'Xác nhận đã trả tiền'}</Text>
    </PressScale> : null}
    {failure ? <Text accessibilityRole="alert" style={styles.copy}>{failure}</Text> : null}
    {order?.state !== 'settled' ? <PressScale accessibilityRole="button" accessibilityState={{ disabled: busy }}
      onPress={refresh} disabled={busy} style={styles.action}><Text style={styles.copy}>Tải lại thanh toán</Text></PressScale> : null}
    {signature ? <SignatureSheet {...signature} paymentPending onClose={() => setSignature(undefined)} onSign={sign} /> : null}
  </View>;
}

const metrics = horizonLayout.requestsScreen;
const styles = StyleSheet.create({
  card: { gap: metrics.cardGap, padding: metrics.cardPadding, borderRadius: metrics.cardRadius, backgroundColor: horizonColors.requestsScreen.cardFill },
  title: { color: horizonColors.text, fontSize: metrics.cardTitleSize, fontWeight: metrics.cardTitleWeight },
  copy: { color: horizonColors.text, fontSize: metrics.metaSize },
  action: { paddingVertical: metrics.cardPadding, minHeight: metrics.actionHeight, justifyContent: 'center' },
  primary: { minHeight: metrics.actionHeight, borderRadius: metrics.actionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: horizonColors.requestsScreen.actionFill },
  primaryLabel: { color: horizonColors.requestsScreen.actionLabel, fontSize: metrics.actionSize, fontWeight: metrics.actionWeight },
  locked: { opacity: metrics.actionLockedOpacity },
  input: { color: horizonColors.text, padding: metrics.cardPadding, minHeight: metrics.actionHeight, borderRadius: metrics.cardRadius, backgroundColor: horizonColors.requestsScreen.tileFill },
});
