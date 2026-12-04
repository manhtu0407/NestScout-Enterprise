import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useOnboardingTarget } from '@/features/onboarding';
import type { StorageSource } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { WorkerRewards } from './worker-rewards';
import { WorkerFinanceAccount } from './worker-finance-account';
import { ReferralSection } from './referral-section';
import { formatMoney } from './content';
import { EarningsChartCard } from './earnings-chart-card';
import { EarningsContributionsCard } from './earnings-contributions-card';
import { ScreenHeader, SupportCard, SupportEmpty, SupportRow, SupportSection } from './support-shell';
import { ActionButton } from './worker-action-button';
import { WorkerSettlements, type WorkerSettlementsState } from './worker-settlements';
import { WorkerPayoutSection } from './worker-payout-section';
import type { WorkerPayoutPerform, WorkerPayoutView } from './worker-payout';
import type { EarningsView } from './worker-earnings';

const metrics = horizonLayout.workerEarnings;
const colors = horizonColors.workerEarnings;
const jobs = horizonLayout.workerJobs;
const card = horizonLayout.requestsScreen;

export type EarningsMode = 'overview' | 'payout';

type Props = {
  initialMode: EarningsMode;
  financeUserId?: string;
  financeFailed?: boolean;
  earnings: EarningsView;
  payout: WorkerPayoutView | null;
  payoutUnavailable?: boolean;
  payoutLoading?: boolean;
  settlements?: WorkerSettlementsState;
  performPayout: WorkerPayoutPerform;
  loadQr?: (path: string, version: string, signal: AbortSignal) => Promise<StorageSource>;
  sample?: boolean;
  onBack: () => void;
};

type PayoutStep = { icon: 'receipt' | 'wallet' | 'help'; title: string; detail: string; state: string; done: boolean };

function payoutSteps(payout: WorkerPayoutView | null, approved: boolean | null, payoutUnavailable: boolean, payoutLoading: boolean): readonly PayoutStep[] {
  return [
    { icon: 'receipt', title: 'Xác nhận thanh toán', detail: 'Kiểm tra trạng thái thanh toán của từng việc', state: 'Xem quyết toán', done: false },
    { icon: 'wallet', title: 'Tài khoản ngân hàng', detail: payoutLoading ? 'Đang tải tài khoản nhận tiền' : payoutUnavailable ? 'Không tải được tài khoản nhận tiền' : payout === null ? 'Nơi nhận tiền khi rút' : `${payout.bankName} · ${payout.accountHolder}`, state: payoutLoading ? 'Đang tải' : payoutUnavailable ? 'Chưa rõ' : payout === null ? 'Chưa liên kết' : payout.statusLabel, done: payout?.status === 'verified' },
    { icon: 'help', title: 'Quy trình chi trả', detail: 'Phụ thuộc cấu hình và phê duyệt', state: approved === null ? 'Chưa rõ' : approved ? 'Đã bật' : 'Chưa bật', done: approved === true },
  ];
}

export function WorkerEarningsScreen({ initialMode, financeUserId, financeFailed, earnings, payout, payoutUnavailable = false, payoutLoading = false, settlements, performPayout, loadQr, onBack }: Props) {
  const entries = earnings.entries.month;
  const approved = settlements?.status === 'ready' && settlements.items.length > 0 ? settlements.items.some(item => item.payoutEnabled) : null;
  const payoutMode = initialMode === 'payout';
  const summaryTarget = useOnboardingTarget('earnings-summary');

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <ScreenHeader title={payoutMode ? 'Rút tiền' : 'Thu nhập'} onBack={onBack} />
      </View>
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {payoutMode ? (
          <>
            {financeFailed ? <SupportEmpty icon="clock" title="Không xác minh được quyền tài chính" body="Mở lại mục này để thử lại." /> : null}
            {financeUserId ? <View {...summaryTarget}>
              <WorkerFinanceAccount key={financeUserId} userId={financeUserId} />
            </View> : <View {...summaryTarget} style={styles.balance}>
              <Text style={styles.balanceLabel}>Số dư có thể rút</Text>
              <Text accessibilityLabel="Số dư có thể rút chưa có thông tin" style={styles.balanceAmount}>Chưa có thông tin</Text>
              <Text style={styles.balanceMeta}>Chưa có thông tin số dư có thể rút. Xem trạng thái quyết toán từng việc bên dưới.</Text>
              <ActionButton disabled label="Rút về ngân hàng" accessibilityLabel="Rút về ngân hàng, chưa mở" onPress={() => undefined} />
            </View>}
            {settlements === undefined ? null : <WorkerSettlements state={settlements} />}
            <SupportSection title="Tài khoản nhận tiền">
              {payoutLoading ? <SupportEmpty icon="clock" title="Đang tải tài khoản nhận tiền" body="Vui lòng chờ trong giây lát." /> : payoutUnavailable ? <SupportEmpty icon="clock" title="Không tải được tài khoản nhận tiền" body="Kiểm tra kết nối rồi mở lại mục này." /> : <WorkerPayoutSection payout={payout} perform={performPayout} loadQr={loadQr} />}
            </SupportSection>
            <SupportSection title="Điều kiện để rút tiền">
              <SupportCard>
                {payoutSteps(payout, approved, payoutUnavailable, payoutLoading).map(step => (
                  <SupportRow key={step.title} icon={step.icon} title={step.title} detail={step.detail} trailing={<View style={[styles.state, step.done && styles.stateDone]}><Text style={[styles.stateText, step.done && styles.stateDoneText]}>{step.state}</Text></View>} />
                ))}
              </SupportCard>
            </SupportSection>
          </>
        ) : (
          <>
            {financeFailed ? <SupportEmpty icon="clock" title="Không xác minh được quyền tài chính" body="Mở lại mục này để thử lại." /> : null}
            <View {...summaryTarget}><EarningsChartCard earnings={earnings} /></View>
            <EarningsContributionsCard earnings={earnings} />
            {financeUserId ? <WorkerRewards key={'rewards-' + financeUserId} userId={financeUserId} /> : null}
            {financeUserId ? <ReferralSection key={'referral-' + financeUserId} userId={financeUserId} claim={false} /> : null}
            {entries.length > 0 ? (
              <SupportSection title="Việc khách đã nghiệm thu trong tháng">
                <SupportCard>
                  {entries.map(entry => (
                    <SupportRow key={entry.id} icon="check" title={entry.title} detail={`${entry.dayLabel} · xem trạng thái thanh toán trong quyết toán`} trailing={<Text style={styles.entryAmount}>{formatMoney(entry.amountMinor, 'VND')}</Text>} />
                  ))}
                </SupportCard>
              </SupportSection>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: card.paddingHorizontal },
  list: { flex: 1 },
  listContent: { gap: metrics.cardGap, paddingHorizontal: card.paddingHorizontal, paddingTop: card.listPaddingTop, paddingBottom: card.listPaddingBottom },
  balance: { gap: horizonLayout.workerEarningsScreenStyle.balanceGap, padding: metrics.cardPadding, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill },
  balanceLabel: { color: colors.heroLabel, fontSize: metrics.heroLabelSize, fontWeight: horizonLayout.workerEarningsScreenStyle.balanceLabelFontWeight },
  balanceAmount: { color: colors.heroAmount, fontSize: metrics.payoutAmountSize, fontWeight: metrics.heroAmountWeight, letterSpacing: metrics.heroAmountTracking, fontVariant: ['tabular-nums'] },
  balanceMeta: { color: colors.heroMeta, fontSize: metrics.heroMetaSize, lineHeight: horizonLayout.workerEarningsScreenStyle.balanceMetaLineHeight, marginBottom: horizonLayout.workerEarningsScreenStyle.balanceMetaMarginBottom },
  state: { height: metrics.stateHeight, borderRadius: metrics.stateRadius, paddingHorizontal: metrics.statePaddingHorizontal, backgroundColor: colors.stateFill, justifyContent: 'center' },
  stateDone: { backgroundColor: colors.stateDoneFill },
  stateDoneText: { color: colors.stateDoneText },
  stateText: { color: colors.stateText, fontSize: metrics.stateSize, fontWeight: horizonLayout.workerEarningsScreenStyle.stateTextFontWeight },
  entryAmount: { color: colors.amount, fontSize: metrics.listAmountSize, fontWeight: metrics.listAmountWeight, fontVariant: ['tabular-nums'] },
  footnote: { color: horizonColors.muted, fontSize: jobs.footnoteSize, lineHeight: jobs.footnoteLineHeight, textAlign: 'center' },
});
