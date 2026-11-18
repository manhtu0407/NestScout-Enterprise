import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale, type DepositTerms } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { refundSummary, vnd, type BookingView, type SettlementView } from './booking-views';
import { formatVisit } from './preferred-visit-picker';
import { SlideToConfirm } from './slide-to-confirm';
import { supportStyles } from './support-shell';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

export type DepositActions = {
  onPrepare: (holdId: string) => Promise<string>;
  onLoadTerms: (intentId: string) => Promise<DepositTerms>;
  onConsent: (intentId: string, termsHash: string) => Promise<void>;
};

type Props = {
  booking: BookingView | null;
  settlement: SettlementView | null;
  deposit?: DepositActions;
};

function Line({ label, value }: { label: string; value: string }) {
  return <View style={styles.line}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.value}>{value}</Text>
  </View>;
}

export function BookingPanel({ booking, settlement, deposit }: Props) {
  const [terms, setTerms] = useState<DepositTerms | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  if (booking === null && settlement === null) return null;

  const run = (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    action().then(undefined, (failure: unknown) => {
      setError(workflowMessage(failure));
      setAttempt(count => count + 1);
    }).finally(() => setBusy(false));
  };

  const showTerms = (current: BookingView) => run(async () => {
    if (!deposit) return;
    const intentId = current.intentId ?? await deposit.onPrepare(current.holdId);
    setTerms(await deposit.onLoadTerms(intentId));
  });

  const settlementRefund = settlement ? refundSummary(settlement.refundRequestedMinor, settlement.refundSucceededMinor, settlement.depositCreditMinor) : null;

  return <View style={styles.root}>
    {booking ? <View style={styles.block}>
      <Text style={styles.title}>{booking.title}</Text>
      <Text style={styles.body}>{booking.body}</Text>
      <Line label="Giá dịch vụ đã thỏa thuận" value={vnd(booking.agreedAmountMinor)} />
      {booking.depositMinor !== null ? <Line label="Tiền cọc theo điều khoản" value={vnd(booking.depositMinor)} /> : null}
      <Line label="Đã được xác minh" value={vnd(booking.collectedMinor)} />
      {booking.holdExpiresAt ? <Line label="Giữ chỗ đến" value={formatVisit(booking.holdExpiresAt)} /> : null}
      {booking.action && deposit && terms === null ? (
        <PressScale accessibilityRole="button" accessibilityLabel="Xem điều khoản đặt cọc" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => showTerms(booking)} style={[supportStyles.primary, busy && styles.disabled]}>
          <Text style={supportStyles.primaryLabel}>{busy ? 'Đang tải…' : 'Xem điều khoản đặt cọc'}</Text>
        </PressScale>
      ) : null}
      {terms !== null && !terms.consented ? <View style={styles.terms}>
        <Text style={styles.title}>Điều khoản đặt cọc</Text>
        <Line label="Tiền cọc" value={vnd(terms.amount_minor)} />
        <Line label="Hiệu lực đến" value={formatVisit(terms.expires_at)} />
        <Text style={styles.body}>{terms.refund_terms ?? 'Chưa có điều khoản hoàn tiền được phê duyệt.'}</Text>
        <Text style={styles.caption}>Đồng ý điều khoản chưa phải là thanh toán và chưa xác nhận lịch hẹn.</Text>
        <SlideToConfirm key={attempt} label="Trượt để đồng ý điều khoản" accessibilityLabel="Đồng ý điều khoản đặt cọc" disabled={busy}
          onConfirm={() => run(async () => { await deposit?.onConsent(terms.id, terms.terms_hash); setTerms(null); })} />
      </View> : null}
    </View> : null}
    {settlement ? <View style={styles.block}>
      <Text style={styles.title}>{settlement.title}</Text>
      <Text style={styles.body}>{settlement.body}</Text>
      <Line label="Giá trị công việc" value={vnd(settlement.agreedMinor)} />
      <Line label="Tiền cọc được trừ" value={vnd(settlement.depositCreditMinor)} />
      <Line label="Phần còn lại" value={vnd(settlement.balanceDueMinor)} />
      <Line label="Phần còn lại đã xác minh" value={vnd(settlement.balanceCollectedMinor)} />
      {settlementRefund ? <Text style={styles.caption}>{settlementRefund}</Text> : null}
    </View> : null}
    {error !== null ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: metrics.rowGap },
  block: { gap: metrics.rowGap },
  terms: { gap: metrics.rowGap },
  title: { color: colors.text, fontSize: metrics.bodySize, lineHeight: metrics.bodyLine, fontWeight: metrics.titleWeight },
  body: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  caption: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: metrics.gap },
  label: { flexShrink: 1, color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  value: { color: colors.text, fontSize: metrics.captionSize, lineHeight: metrics.captionLine, fontWeight: metrics.titleWeight },
  disabled: { opacity: metrics.lockedOpacity },
  error: { color: colors.dangerFg, fontSize: metrics.captionSize },
});
