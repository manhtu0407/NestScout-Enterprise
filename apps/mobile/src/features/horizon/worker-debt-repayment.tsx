import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { MoneyRow, PressScale } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportRow, supportStyles } from './support-shell';
import { SyntheticFinanceCode } from './synthetic-finance-code';
import { isBusinessTransfer, transferPayload, type BusinessTransfer } from './transfer-payload';

type Repayment = { reference: string; amount: string; state: 'awaiting_payment' | 'review' | 'settled'; transfer?: BusinessTransfer };

function parse(value: unknown): Repayment {
  if (typeof value === 'object' && value !== null) {
    const row = value as Record<string, unknown>;
    if (typeof row.reference === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(row.reference)
      && typeof row.amount === 'string' && /^[1-9][0-9]{0,15}$/u.test(row.amount) && Number.isSafeInteger(Number(row.amount))
      && (row.state === 'awaiting_payment' || row.state === 'review' || row.state === 'settled')
      && (row.transfer === undefined || isBusinessTransfer(row.transfer))) return row as Repayment;
  }
  throw new Error('Invalid debt repayment');
}

export function WorkerDebtRepayment({ userId, available, onChange }: { userId: string; available: boolean; onChange: () => void }) {
  const [repayment, setRepayment] = useState<Repayment>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const inFlight = useRef(false);

  async function submit() {
    if (inFlight.current || (!available && !repayment)) return;
    if (repayment?.transfer) {
      setRepayment(undefined);
      onChange();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const payload = repayment ? { action: 'simulate_debt_repayment', reference: repayment.reference } : { action: 'open_debt_repayment' };
      const response = await authenticatedFunctionRequest(userId, 'finance', payload, controller.signal, fetch);
      if (!response.ok) throw new Error('Debt repayment unavailable');
      const result = parse(await response.json());
      setRepayment(result);
      if (result.state === 'settled') onChange();
    } catch {
      setFailure(true);
    } finally {
      clearTimeout(timeout);
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!available && !repayment) return null;
  const waiting = repayment?.state === 'awaiting_payment';
  const transfer = repayment?.transfer;
  const suffix = transfer ? '' : ' thử nghiệm';
  const action = busy ? 'Đang xử lý' : waiting ? transfer ? 'Tải lại số nợ' : 'Xác nhận trả hoa hồng thử nghiệm' : 'Mở mã QR trả hoa hồng';
  return <SupportCard>
    {repayment ? <SupportRow leading={<PayoutArt id="receipt" />} title={vnd(Number(repayment.amount))}
      detail={repayment.state === 'settled' ? 'Đã đối soát khoản trả hoa hồng' + suffix
        : repayment.state === 'review' ? `Khoản trả hoa hồng${suffix} đang được xem xét` : 'Chờ xác nhận khoản trả hoa hồng' + suffix} /> : null}
    {!repayment || waiting || failure ? <View style={styles.body}>
    {waiting ? <View style={styles.code}>{transfer
      ? <SyntheticFinanceCode label="Mã QR trả hoa hồng cho NestScout" payload={transferPayload(transfer, repayment.amount)} />
      : <SyntheticFinanceCode payload={'NS-SYNTHETIC:DEBT:' + repayment.reference} />}</View> : null}
    {waiting && transfer ? <>
      <MoneyRow selectable label="Ngân hàng" value={transfer.bank_name} />
      <MoneyRow selectable label="Số tài khoản" value={transfer.account_number} />
      <MoneyRow selectable label="Chủ tài khoản" value={transfer.account_holder} />
      <MoneyRow selectable label="Nội dung" value={transfer.memo} />
      <Text style={styles.text}>Chuyển đúng số tiền và nội dung. NestScout đối soát rồi mới trừ nợ, nên đừng chuyển lần hai trong lúc chờ.</Text>
    </> : null}
    {!repayment || waiting ? <PressScale accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
      onPress={() => void submit()} style={[transfer ? supportStyles.secondary : supportStyles.primary, busy && styles.disabled]}>
      <Text style={transfer ? supportStyles.secondaryLabel : supportStyles.primaryLabel}>{action}</Text>
    </PressScale> : null}
    {failure ? <Text accessibilityRole="alert" style={styles.text}>
      Chưa xác định được kết quả trả hoa hồng. Thử lại để kiểm tra giao dịch này.
    </Text> : null}
    </View> : null}
  </SupportCard>;
}

const metrics = horizonLayout.supportScreens;
const styles = StyleSheet.create({
  body: { padding: metrics.workerCardPadding, gap: metrics.workerCardGap },
  code: { alignItems: 'center' },
  disabled: { opacity: metrics.saveDisabledOpacity },
  text: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
});
