import { useRef } from 'react';
import { ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { SwipeView } from '@/features/shared';
import { useOnboardingTarget } from '@/features/onboarding';
import type { StorageSource, WorkerQualificationStatus } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { WorkerRewards } from './worker-rewards';
import { WorkerFinanceAccount } from './worker-finance-account';
import { formatMoney } from './content';
import { EarningsChartCard } from './earnings-chart-card';
import { EarningsContributionsCard } from './earnings-contributions-card';
import { PayoutArt } from './payout-art';
import type { PayoutIconId } from './sidebar-icon-assets';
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
  payoutDenied?: boolean;
  qualificationStatus?: WorkerQualificationStatus;
  onOpenProfile?: () => void;
  settlements?: WorkerSettlementsState;
  performPayout: WorkerPayoutPerform;
  loadQr?: (path: string, version: string, signal: AbortSignal) => Promise<StorageSource>;
  sample?: boolean;
  onBack: () => void;
};

type PayoutTarget = 'settlements' | 'account';
type PayoutStep = { icon: PayoutIconId; target?: PayoutTarget; title: string; detail: string; state: string; done: boolean };

type AccountLock = { title: string; detail: string; step: string; state: string };

function accountLock(status: WorkerQualificationStatus | undefined): AccountLock {
  switch (status) {
    case 'incomplete':
    case 'rejected': return { title: 'Cần được duyệt hồ sơ trước', detail: 'Mở Hồ sơ nghề để gửi xét duyệt.', step: 'Cần duyệt hồ sơ', state: 'Chưa duyệt' };
    case 'pending_review': return { title: 'Hồ sơ đang chờ duyệt', detail: 'Xem trạng thái ở Hồ sơ nghề.', step: 'Hồ sơ đang chờ duyệt', state: 'Chờ duyệt' };
    default: return { title: 'Chưa mở cho tài khoản này', detail: 'Xem trạng thái ở Hồ sơ nghề.', step: 'Xem Hồ sơ nghề', state: 'Chưa mở' };
  }
}

function accountStep(payout: WorkerPayoutView | null, lock: AccountLock | null, unavailable: boolean, loading: boolean): Pick<PayoutStep, 'detail' | 'state' | 'done'> {
  if (loading) return { detail: 'Vui lòng chờ', state: 'Đang tải', done: false };
  if (lock !== null) return { detail: lock.step, state: lock.state, done: false };
  if (unavailable) return { detail: 'Chưa tải được', state: 'Chưa rõ', done: false };
  if (payout === null) return { detail: 'Nơi nhận tiền', state: 'Chưa liên kết', done: false };
  return { detail: payout.bankName, state: payout.statusLabel, done: payout.status === 'verified' };
}

function payoutSteps(account: Pick<PayoutStep, 'detail' | 'state' | 'done'>, approved: boolean | null): readonly PayoutStep[] {
  return [
    { icon: 'receipt', target: 'settlements', title: 'Xác nhận thanh toán', detail: 'Theo từng việc', state: 'Xem', done: false },
    { icon: 'bank', target: 'account', title: 'Tài khoản ngân hàng', ...account },
    { icon: 'approval', title: 'Quy trình chi trả', detail: 'Cần được phê duyệt', state: approved === null ? 'Chưa rõ' : approved ? 'Đã bật' : 'Chưa bật', done: approved === true },
  ];
}

export function WorkerEarningsScreen({ initialMode, financeUserId, financeFailed, earnings, payout, payoutUnavailable = false, payoutLoading = false, payoutDenied = false, qualificationStatus, onOpenProfile, settlements, performPayout, loadQr, onBack }: Props) {
  const entries = earnings.entries.month;
  const approved = settlements?.status === 'ready' && settlements.items.length > 0 ? settlements.items.some(item => item.payoutEnabled) : null;
  const lock = payoutDenied ? accountLock(qualificationStatus) : null;
  const payoutMode = initialMode === 'payout';
  const scroller = useRef<ScrollViewInstance>(null);
  const offsets = useRef<Partial<Record<PayoutTarget, number>>>({});
  const reveal = (target: PayoutTarget) => scroller.current?.scrollTo({ y: Math.max((offsets.current[target] ?? 0) - metrics.cardGap, 0), animated: true });
  const targetFor = (step: PayoutStep) => step.target === 'settlements' && settlements === undefined ? undefined : step.target;
  const summaryTarget = useOnboardingTarget('earnings-summary');

  return (
    <SwipeView style={styles.root} onSwipeRight={onBack}>
      <View style={styles.header}>
        <ScreenHeader title={payoutMode ? 'Rút tiền' : 'Thu nhập'} onBack={onBack} />
      </View>
      <ScrollView ref={scroller} style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {payoutMode ? (
          <>
            {financeFailed ? <SupportEmpty art={<PayoutArt id="alert" hero />} title="Không xác minh được quyền tài chính" body="Mở lại mục này để thử lại." /> : null}
            {financeUserId ? <View {...summaryTarget}>
              <WorkerFinanceAccount key={financeUserId} userId={financeUserId} />
            </View> : <View {...summaryTarget} style={styles.balance}>
              <View style={styles.hero}>
                <View style={styles.heroCopy}>
                  <Text style={styles.balanceLabel}>Số dư có thể rút</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit accessibilityLabel="Số dư có thể rút chưa có thông tin" style={styles.balanceAmount}>Chưa có thông tin</Text>
                </View>
                <PayoutArt id="cash" hero />
              </View>
              <Text style={styles.balanceMeta}>Xem quyết toán từng việc bên dưới.</Text>
              <ActionButton secondary disabled label="Rút về ngân hàng" accessibilityLabel="Rút về ngân hàng, chưa mở" onPress={() => undefined} />
            </View>}
            <SupportSection title="Điều kiện để rút tiền">
              <SupportCard>
                {payoutSteps(accountStep(payout, lock, payoutUnavailable, payoutLoading), approved).map(step => {
                  const target = targetFor(step);
                  return <SupportRow key={step.title} leading={<PayoutArt id={step.icon} />} title={step.title} detail={step.detail} onPress={target === undefined ? undefined : () => reveal(target)} trailing={<View style={[styles.state, step.done && styles.stateDone]}><Text style={[styles.stateText, step.done && styles.stateDoneText]}>{step.state}</Text></View>} />;
                })}
              </SupportCard>
            </SupportSection>
            {settlements === undefined ? null : <View onLayout={event => { offsets.current.settlements = event.nativeEvent.layout.y; }}><WorkerSettlements state={settlements} /></View>}
            <View onLayout={event => { offsets.current.account = event.nativeEvent.layout.y; }}><SupportSection title="Tài khoản nhận tiền">
              {payoutLoading ? <SupportCard><SupportRow leading={<PayoutArt id="bank" />} title="Đang tải tài khoản nhận tiền" detail="Vui lòng chờ trong giây lát." /></SupportCard> : lock !== null ? <SupportCard><SupportRow leading={<PayoutArt id="bank" />} title={lock.title} detail={lock.detail} onPress={onOpenProfile} /></SupportCard> : payoutUnavailable ? <SupportCard><SupportRow leading={<PayoutArt id="bank" />} title="Không tải được tài khoản nhận tiền" detail="Kiểm tra kết nối rồi mở lại mục này." /></SupportCard> : <WorkerPayoutSection payout={payout} perform={performPayout} loadQr={loadQr} />}
            </SupportSection></View>
          </>
        ) : (
          <>
            {financeFailed ? <SupportEmpty icon="clock" title="Không xác minh được quyền tài chính" body="Mở lại mục này để thử lại." /> : null}
            <View {...summaryTarget}><EarningsChartCard earnings={earnings} /></View>
            <EarningsContributionsCard earnings={earnings} />
            {financeUserId ? <WorkerRewards key={'rewards-' + financeUserId} userId={financeUserId} /> : null}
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
    </SwipeView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: card.paddingHorizontal },
  list: { flex: 1 },
  listContent: { gap: metrics.cardGap, paddingHorizontal: card.paddingHorizontal, paddingTop: card.listPaddingTop, paddingBottom: card.listPaddingBottom },
  balance: { gap: horizonLayout.workerEarningsScreenStyle.balanceGap, padding: metrics.cardPadding, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill },
  hero: { flexDirection: 'row', alignItems: 'center', gap: horizonLayout.workerEarningsScreenStyle.heroGap },
  heroCopy: { flex: 1, minWidth: 0, gap: horizonLayout.workerEarningsScreenStyle.heroCopyGap },
  balanceLabel: { color: colors.heroLabel, fontSize: metrics.heroLabelSize, fontWeight: horizonLayout.workerEarningsScreenStyle.balanceLabelFontWeight },
  balanceAmount: { color: colors.heroAmount, fontSize: metrics.payoutAmountSize, fontWeight: metrics.heroAmountWeight, letterSpacing: metrics.heroAmountTracking, fontVariant: ['tabular-nums'] },
  balanceMeta: { color: colors.heroMeta, fontSize: metrics.heroMetaSize, lineHeight: horizonLayout.workerEarningsScreenStyle.balanceMetaLineHeight },
  state: { height: metrics.stateHeight, borderRadius: metrics.stateRadius, width: metrics.stateWidth, backgroundColor: colors.stateFill, alignItems: 'center', justifyContent: 'center' },
  stateDone: { backgroundColor: colors.stateDoneFill },
  stateDoneText: { color: colors.stateDoneText },
  stateText: { color: colors.stateText, fontSize: metrics.stateSize, fontWeight: horizonLayout.workerEarningsScreenStyle.stateTextFontWeight },
  entryAmount: { color: colors.amount, fontSize: metrics.listAmountSize, fontWeight: metrics.listAmountWeight, fontVariant: ['tabular-nums'] },
  footnote: { color: horizonColors.muted, fontSize: jobs.footnoteSize, lineHeight: jobs.footnoteLineHeight, textAlign: 'center' },
});
