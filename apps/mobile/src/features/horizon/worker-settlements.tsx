import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { readWorkerSettlements, type WorkerSettlement } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatMoney } from './content';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportRow, SupportSection } from './support-shell';

const metrics = horizonLayout.workerEarnings;
const colors = horizonColors.workerEarnings;

export type WorkerSettlementsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; items: readonly WorkerSettlement[] };

export type SettlementLine = { title: string; detail: string; state: string; done: boolean };

export function describeSettlement(settlement: WorkerSettlement): SettlementLine {
  const title = `Giá thỏa thuận ${formatMoney(settlement.agreedMinor, settlement.currency)}`;
  const payout = settlement.payout;
  if (payout !== null) {
    const amount = payout.amountMinor === null ? '' : formatMoney(payout.amountMinor, settlement.currency);
    const fee = payout.feeMinor === null ? '' : formatMoney(payout.feeMinor, settlement.currency);
    switch (payout.status) {
      case 'succeeded': return { title, detail: `Đã chuyển ${amount}, sau phí ${fee}. Chỉ tính là đã nhận khi nhà cung cấp thanh toán xác nhận.`, state: 'Đã chuyển', done: true };
      case 'unknown': return { title, detail: 'Chưa rõ kết quả chuyển tiền. NestScout đang đối soát; khoản này chưa được tính là đã nhận.', state: 'Đang đối soát', done: false };
      case 'processing': return { title, detail: 'Lệnh chuyển tiền đã gửi đi nhưng chưa có xác nhận. Khoản này chưa được tính là đã nhận.', state: 'Đang chuyển', done: false };
      case 'approved': return { title, detail: 'Chi trả đã được duyệt và đang chờ gửi đi.', state: 'Đã duyệt', done: false };
      case 'requested': return { title, detail: 'Đã có yêu cầu chi trả, đang chờ người vận hành thứ hai duyệt.', state: 'Chờ duyệt', done: false };
    }
  }
  switch (settlement.status) {
    case 'awaiting_balance': return { title, detail: 'Khách chưa thanh toán phần còn lại của việc này.', state: 'Chờ khách', done: false };
    case 'balance_failed': return { title, detail: 'Khoản thu phần còn lại chưa thành công. Chưa có chi trả cho việc này.', state: 'Cần xử lý', done: false };
    case 'closed': return settlement.payoutEnabled
      ? { title, detail: 'Khách đã thanh toán đủ. Chi trả cho thợ sẽ được yêu cầu sau thời gian chờ quy định.', state: 'Chờ chi trả', done: false }
      : { title, detail: 'Khách đã thanh toán đủ. Chi trả cho thợ chưa được NestScout bật nên chưa có tiền chuyển.', state: 'Chưa mở', done: false };
  }
}

export function WorkerSettlements({ state }: { state: WorkerSettlementsState }) {
  return (
    <SupportSection title="Quyết toán đơn có đặt cọc">
      <SupportCard>
        {state.status === 'loading' ? <SupportRow leading={<PayoutArt id="receipt" />} title="Đang tải" detail="Vui lòng chờ trong giây lát." />
          : state.status === 'error' ? <SupportRow leading={<PayoutArt id="receipt" />} title="Không tải được quyết toán" detail="Kiểm tra kết nối rồi mở lại mục này." danger />
            : state.items.length === 0 ? <SupportRow leading={<PayoutArt id="receipt" />} title="Chưa có đơn đặt cọc đã quyết toán" detail="Hiện ở đây sau khi quyết toán." />
              : state.items.map(settlement => {
                const line = describeSettlement(settlement);
                return (
                  <SupportRow
                    key={settlement.jobId}
                    leading={<PayoutArt id="receipt" />}
                    title={line.title}
                    detail={line.detail}
                    trailing={<View style={[styles.state, line.done && styles.stateDone]}><Text style={[styles.stateText, line.done && styles.stateDoneText]}>{line.state}</Text></View>}
                  />
                );
              })}
      </SupportCard>
    </SupportSection>
  );
}

export function useWorkerSettlements(userId: string | null, enabled: boolean): WorkerSettlementsState {
  const [state, setState] = useState<WorkerSettlementsState>({ status: 'loading' });
  useEffect(() => {
    if (userId === null || !enabled) return undefined;
    const controller = new AbortController();
    readWorkerSettlements(userId, controller.signal).then(
      items => { if (!controller.signal.aborted) setState({ status: 'ready', items }); },
      () => { if (!controller.signal.aborted) setState({ status: 'error' }); },
    );
    return () => controller.abort();
  }, [userId, enabled]);
  return state;
}

const styles = StyleSheet.create({
  state: { height: metrics.stateHeight, borderRadius: metrics.stateRadius, width: metrics.stateWidth, backgroundColor: colors.stateFill, alignItems: 'center', justifyContent: 'center' },
  stateDone: { backgroundColor: colors.stateDoneFill },
  stateText: { color: colors.stateText, fontSize: metrics.stateSize, fontWeight: horizonLayout.workerEarningsScreenStyle.stateTextFontWeight },
  stateDoneText: { color: colors.stateDoneText },
});
