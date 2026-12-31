import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { AmountHero, bareDigits, fieldText, financeRpc, groupDigits, MoneyRow, PressScale, RuleArt, RuleButton, RulePanel, signJobCompletion, SmallPill } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { isReceipt, PaymentReceipt, type Receipt } from './payment-receipt';
import { SignatureSheet, type SignatureOutcome } from './signature-sheet';
import type { Strokes } from './signature-strokes';
import { SyntheticFinanceCode } from './synthetic-finance-code';

type Method = 'direct' | 'enterprise_qr';
type Preview = { discount: string; payable: string; promotion_bps: number };
type Ready = { preview?: Preview; state: 'ready'; gross: string; syntheticQr: boolean; autoAccepted?: boolean; terms?: { labour: string; materials: string } };
type SignatureWindow = { deadline: number; summary: string; outcome: SignatureOutcome };
type Order = {
  state: 'awaiting_payment' | 'review' | 'settled';
  reference: string;
  order_reference?: string;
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
    && (row.order_reference === undefined || typeof row.order_reference === 'string')
    && isMoney(row.payable) && isMoney(row.discount) && (row.worker_earnings === null || isMoney(row.worker_earnings))
    && typeof row.confirmed === 'boolean' && typeof row.sandbox === 'boolean'
    && (row.qr_payload == null || (row.sandbox && typeof row.qr_payload === 'string' && row.qr_payload.startsWith('NS-SYNTHETIC:')))
    && (row.refund == null || ((row.sandbox || row.receipt !== undefined) && row.state === 'settled' && isRefund(row.refund)))
    && (row.receipt === undefined || isReceipt(row.receipt))
    && (row.cash_review === undefined || typeof row.cash_review === 'boolean')
    && (row.promotion_bps == null || row.promotion_bps === 1499 || row.promotion_bps === 1000)) return row as Order;
  throw new Error('Invalid checkout response');
}

async function readCheckout(userId: string, jobId: string, signal: AbortSignal, customer: boolean, retryPreview = true): Promise<Checkout> {
  const raw = await financeRpc(userId, 'finance_checkout_read', { p_job: jobId }, signal);
  const value = parseCheckout(raw);
  if (!customer || value.state !== 'ready' || (raw as { revision?: number }).revision !== 3) return value;
  const response = await authenticatedFunctionRequest(userId, 'finance', { job_id: jobId, action: 'preview' }, signal, fetch);
  if (response.status === 503 && retryPreview && !signal.aborted) {
    return readCheckout(userId, jobId, signal, customer, false);
  }
  if (!response.ok) throw new Error('Checkout preview unavailable');
  const row = await response.json() as Record<string, unknown>;
  if (row.state !== 'preview' || row.gross !== value.gross || !isMoney(row.discount) || !isMoney(row.payable)
    || Number(row.discount) + Number(row.payable) !== Number(value.gross)
    || (row.promotion_bps !== 0 && row.promotion_bps !== 1499 && row.promotion_bps !== 1000)) throw new Error('Invalid checkout preview');
  return { ...value, preview: { discount: row.discount, payable: row.payable, promotion_bps: row.promotion_bps } };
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
      disabled={busy} onPress={() => void reserve()} style={[styles.primary, styles.secondary]}>
      <Text style={[styles.primaryLabel, styles.secondaryLabel]}>Giữ trước lựa chọn thanh toán tiền mặt</Text>
    </PressScale> : null}
    {failed ? <Text accessibilityRole="alert" style={styles.copy}>Chưa xác nhận được lựa chọn. Vui lòng thử lại.</Text> : null}
  </View>;
}

export function FinalCheckout({ userId, jobId, audience, caseOpen = false, onOpened }: { userId: string; jobId: string; audience: 'customer' | 'worker'; caseOpen?: boolean; onOpened?: (opened: boolean) => void }) {
  const [checkout, setCheckout] = useState<Checkout>();
  const [amount, setAmount] = useState('');
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [signature, setSignature] = useState<SignatureWindow>();

  useEffect(() => {
    const control = new AbortController();
    const failed = () => setFailure('Chưa tải được thanh toán. Vui lòng thử lại.');
    const timeout = setTimeout(() => {
      control.abort();
      failed();
    }, 25_000);
    readCheckout(userId, jobId, control.signal, audience === 'customer').then(
      value => {
        if (control.signal.aborted) return;
        setFailure('');
        setCheckout(value);
        onOpened?.('reference' in value);
      },
      () => { if (!control.signal.aborted) failed(); },
    ).finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      control.abort();
    };
  }, [audience, jobId, onOpened, revision, userId]);

  function refresh() {
    setCheckout(undefined);
    setFailure('');
    setRevision(value => value + 1);
  }

  async function open(method: Method | 'simulate', signal: AbortSignal) {
    const expected = checkout?.state === 'ready' && checkout.preview ? { expected_payable: checkout.preview.payable } : {};
    const response = await authenticatedFunctionRequest(userId, 'finance',
      method === 'simulate' ? { job_id: jobId, action: 'simulate_qr' } : { job_id: jobId, method, ...expected }, signal, fetch);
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
      if (checkout.state === 'ready' && checkout.preview) setCheckout(undefined);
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

  const onHold = checkout?.state === 'unavailable' && audience === 'customer' && caseOpen;
  if (checkout?.state === 'unavailable' && audience === 'customer' && !onHold) return null;
  const loading = checkout === undefined && !failure;
  const order = checkout && 'reference' in checkout ? checkout : null;
  const worker = audience === 'worker';
  const ready = checkout?.state === 'ready' && !worker;
  const collecting = checkout?.state === 'ready' && worker && checkout.autoAccepted === true;
  const needsSignature = checkout?.state === 'signature_required' && !worker;
  const canConfirm = order?.method === 'direct' && (order.state === 'awaiting_payment' || order.cash_review === true) && !order.confirmed;
  const canSimulate = !worker && order?.method === 'enterprise_qr' && order.state === 'awaiting_payment' && order.qr_payload;
  const pricing = order ?? (ready ? checkout.preview : undefined);
  const promotion = pricing?.promotion_bps === 1499 ? ' 14,99%' : pricing?.promotion_bps === 1000 ? ' 10%' : '';
  const saving = !worker && pricing && pricing.discount !== '0' ? { label: `Ưu đãi NestScout${promotion}`, amount: pricing.discount } : null;
  const status = onHold ? 'Tạm dừng thanh toán cho đến khi nhân viên xử lý xong hồ sơ hỗ trợ. Bạn chưa cần trả tiền lúc này.' : order === null
    ? worker ? collecting ? 'Đã tự động nghiệm thu' : 'Chưa có giao dịch để xác nhận.' : needsSignature ? 'Ký xác nhận trước khi trả tiền.' : 'Chọn cách trả tiền cho thợ.'
    : order.method === 'enterprise_qr' && order.state === 'awaiting_payment' ? 'Chờ xác minh khoản thanh toán QR'
      : order.state === 'awaiting_payment' && order.confirmed ? `Bạn đã xác nhận. Đang chờ ${worker ? 'khách' : 'thợ'} xác nhận.`
        : order.state === 'awaiting_payment' && order.auto_accepted === true ? worker ? 'Chờ bạn xác nhận đã nhận tiền' : 'Chờ thợ xác nhận đã nhận tiền' : stateLabel[order.state];
  const payable = order && (!worker || order.method === 'direct') ? order.payable : ready || collecting ? checkout.preview?.payable ?? checkout.gross : null;
  const payableLabel = order?.state === 'settled' ? 'Đã thanh toán' : worker ? 'Số tiền cần nhận' : 'Số tiền cần trả';
  const method = order === null ? '' : order.method === 'enterprise_qr' ? ' · QR thử nghiệm' : ' · Tiền mặt';
  const amountLabel = worker ? 'Số tiền thực nhận' : 'Số tiền đã trả';

  return <View style={styles.card}>
    <View style={styles.head}>
      <RuleArt id="payment-receipt" />
      <View style={styles.headCopy}>
        <Text accessibilityRole="header" style={styles.title}>Thanh toán</Text>
        {checkout || loading ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{loading ? 'Đang tải thông tin thanh toán…' : status}</Text> : null}
      </View>
      {!loading && order?.state !== 'settled' ? <SmallPill label="Tải lại" accessibilityLabel="Tải lại thanh toán" disabled={busy} onPress={refresh} /> : null}
    </View>
    {payable !== null ? <AmountHero label={payableLabel + method} value={vnd(Number(payable))} /> : null}
    {ready && saving ? <RulePanel>
      <MoneyRow label="Giá đã thỏa thuận" value={vnd(Number(checkout.gross))} />
      <MoneyRow tone="good" label={saving.label} value={'−' + vnd(Number(saving.amount))} />
    </RulePanel> : null}
    {ready && checkout.terms && checkout.terms.materials !== '0' ? <RulePanel>
      <MoneyRow label="Tiền công" value={vnd(Number(checkout.terms.labour))} />
      <MoneyRow label="Vật tư" value={vnd(Number(checkout.terms.materials))} />
    </RulePanel> : null}
    {collecting ? <Text style={styles.copy}>Khách không phản hồi trong 48 giờ. Chỉ ghi nhận khi bạn đã cầm đủ tiền; nếu chưa nhận được, hãy gửi yêu cầu hỗ trợ.</Text> : null}
    {order ? <>
      <PaymentReceipt settled={order.state === 'settled'} gross={order.gross} saving={saving} earnings={order.worker_earnings} {...(order.order_reference ? { orderReference: order.order_reference } : {})} {...(order.receipt ? { receipt: order.receipt } : {})} />
      {order.sandbox ? <Text style={styles.copy}>Giao dịch thử nghiệm</Text> : null}
      {order.refund ? <View accessibilityLiveRegion="polite"><MoneyRow value={vnd(Number(order.refund.amount))}
        label={(order.refund.state === 'posted' ? 'Đã ghi nhận hoàn tiền' : 'Hoàn tiền đang được xem xét') + (order.sandbox ? ' thử nghiệm' : '')} /></View> : null}
    </> : null}
    {order?.cash_review ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{order.confirmed
      ? 'Đã ghi nhận xác nhận lại. Đang chờ bên còn lại.' : 'Hai bên cần xác nhận lại đúng số tiền của đơn.'}</Text> : null}
    {canSimulate ? <View style={styles.code}><SyntheticFinanceCode payload={canSimulate} /></View> : null}
    {canConfirm ? <TextInput accessibilityLabel={amountLabel} editable={!busy} keyboardType="number-pad" maxLength={amountLength} placeholder={amountLabel}
      onChangeText={value => setAmount(bareDigits(value))} placeholderTextColor={horizonColors.muted} style={[fieldText.line, styles.input]} value={groupDigits(amount)} /> : null}
    {failure ? <Text accessibilityRole="alert" style={styles.problem}>{failure}</Text> : null}
    {needsSignature ? <RuleButton label="Ký xác nhận hoàn tất dịch vụ" busy={busy} onPress={() => void submit()} /> : null}
    {ready ? <RuleButton label="Chọn thanh toán tiền mặt" busy={busy} onPress={() => void submit('direct')} /> : null}
    {collecting ? <RuleButton label="Ghi nhận khách trả tiền mặt" busy={busy} onPress={() => void submit('direct')} /> : null}
    {ready && checkout.syntheticQr ? <RuleButton label="Chọn thanh toán QR thử nghiệm" busy={busy} secondary onPress={() => void submit('enterprise_qr')} /> : null}
    {canSimulate ? <RuleButton label="Xác nhận giao dịch thử nghiệm" busy={busy} onPress={() => void submit('simulate')} /> : null}
    {canConfirm ? <RuleButton label={order?.cash_review ? 'Xác nhận lại số tiền' : worker ? 'Xác nhận đã nhận tiền' : 'Xác nhận đã trả tiền'} busy={busy} blocked={!isMoney(amount)} onPress={() => void submit()} /> : null}
    {signature ? <SignatureSheet {...signature} paymentPending onClose={() => setSignature(undefined)} onSign={sign} /> : null}
  </View>;
}

const amountLength = 21;
const metrics = horizonLayout.requestsScreen;
const styles = StyleSheet.create({
  card: { gap: metrics.cardGap, paddingVertical: metrics.cardGap },
  title: { color: horizonColors.text, fontSize: metrics.cardTitleSize, fontWeight: metrics.cardTitleWeight },
  head: { flexDirection: 'row', alignItems: 'center', gap: metrics.cardGap },
  headCopy: { flex: 1, minWidth: 0, gap: metrics.metaGap },
  copy: { color: horizonColors.muted, fontSize: metrics.metaSize, lineHeight: metrics.stateTextLineHeight },
  problem: { color: horizonColors.designKit.dangerFg, fontSize: metrics.metaSize, lineHeight: metrics.stateTextLineHeight },
  code: { alignItems: 'center' },
  primary: { minHeight: metrics.actionHeight, borderRadius: metrics.actionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: horizonColors.requestsScreen.actionFill },
  primaryLabel: { color: horizonColors.requestsScreen.actionLabel, fontSize: metrics.actionSize, fontWeight: metrics.actionWeight },
  secondary: { backgroundColor: horizonColors.requestsScreen.actionSecondaryFill },
  secondaryLabel: { color: horizonColors.requestsScreen.actionSecondaryLabel },
  locked: { opacity: metrics.actionLockedOpacity },
  input: { color: horizonColors.text, paddingHorizontal: metrics.cardPadding, minHeight: metrics.actionHeight, borderRadius: horizonLayout.ruleParts.panelRadius, backgroundColor: horizonColors.requestsScreen.tileFill, fontSize: horizonLayout.ruleParts.strongSize, fontVariant: ['tabular-nums'] },
});
