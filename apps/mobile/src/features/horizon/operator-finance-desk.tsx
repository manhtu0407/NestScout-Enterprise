import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';

import { useAccess } from '@/features/access';
import {
  fieldText, PressScale, approveServiceRefund, approveWorkerPayout, payoutNoteLimit, readFinanceExceptions, readPayableSettlements, readPendingWorkerPayouts,
  requestWorkerPayout,
  type FinanceException, type FinanceExceptionKind, type PayableSettlement, type PendingWorkerPayout,
} from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { relativeTimeLabel } from './request-views';
import { SlideToConfirm } from './slide-to-confirm';
import { SupportCard, SupportEmpty, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;
const fieldMetrics = horizonLayout.supportScreens;
const fieldColors = horizonColors.supportScreens;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;
const queueRefreshMs = 60000;

const exceptionLabels: Record<FinanceExceptionKind, string> = {
  unmatched_payment: 'Khoản tiền chưa khớp với yêu cầu nào',
  deposit_payment_failed: 'Thanh toán cọc không thành công, khách có thể thử lại',
  paid_unconfirmed: 'Đã thu tiền nhưng chưa xác nhận đặt lịch',
  balance_failed: 'Thu phần còn lại không thành công, cần xử lý',
  refund_requested: 'Hoàn tiền chờ duyệt',
  refund_approved: 'Hoàn tiền đã duyệt, chờ nhà cung cấp thanh toán',
  refund_processing: 'Hoàn tiền đang được nhà cung cấp xử lý',
  refund_unknown: 'Chưa rõ kết quả hoàn tiền, cần đối soát',
  refund_failed: 'Hoàn tiền thất bại',
  worker_clawback_required: 'Hoàn tiền sau khi đã chi trả cho thợ, cần xử lý thu hồi',
};

const payoutStatusLabels: Record<PendingWorkerPayout['status'], string> = {
  requested: 'Chờ người duyệt thứ hai',
  approved: 'Đã duyệt, chờ nhà cung cấp chuyển tiền',
  processing: 'Nhà cung cấp đang chuyển tiền',
  unknown: 'Chưa rõ kết quả chuyển tiền, cần đối soát',
};

export type FinanceDeskActions = {
  onApproveRefund: (item: FinanceException) => Promise<void>;
  onApprovePayout: (item: PendingWorkerPayout) => Promise<void>;
  onRequestPayout: (item: PayableSettlement, note: string) => Promise<void>;
};

function useAction() {
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<void>, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    action().then(done, (failure: unknown) => {
      setError(workflowMessage(failure));
      setAttempt(count => count + 1);
    }).finally(() => setBusy(false));
  };
  return { busy, attempt, error, run };
}

function RefundCard({ item, now, onApproveRefund }: { item: FinanceException; now: Date } & Pick<FinanceDeskActions, 'onApproveRefund'>) {
  const { busy, attempt, error, run } = useAction();
  return <SupportCard>
    <SupportRow icon="receipt" title={`${exceptionLabels[item.kind]} · ${vnd(item.amountMinor)}`} detail={relativeTimeLabel(item.createdAt, now)} danger={item.kind === 'refund_failed' || item.kind === 'refund_unknown' || item.kind === 'worker_clawback_required'} />
    {item.kind === 'refund_requested' ? <View style={styles.actions}>
      <Text style={styles.caption}>Người yêu cầu hoàn tiền không thể tự duyệt. Tiền chỉ được ghi nhận là đã hoàn khi nhà cung cấp thanh toán xác nhận.</Text>
      <SlideToConfirm key={`refund-${attempt}`} label="Trượt để duyệt hoàn tiền" accessibilityLabel={`Duyệt hoàn tiền ${vnd(item.amountMinor)}`} disabled={busy}
        onConfirm={() => run(() => onApproveRefund(item))} />
      {error !== null ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View> : null}
  </SupportCard>;
}

function PayoutCard({ item, now, onApprovePayout }: { item: PendingWorkerPayout; now: Date } & Pick<FinanceDeskActions, 'onApprovePayout'>) {
  const { busy, attempt, error, run } = useAction();
  const waiting = item.status === 'requested' && item.requestedByMe;
  const approvable = item.status === 'requested' && !item.requestedByMe;
  return <SupportCard>
    <SupportRow icon="wallet" title={`Chi trả ${vnd(item.amountMinor)} · phí ${vnd(item.feeMinor)}`}
      detail={`${waiting ? 'Bạn đã yêu cầu khoản này, cần một người vận hành khác duyệt.' : payoutStatusLabels[item.status]}\nTổng ${vnd(item.grossMinor)} · ${relativeTimeLabel(item.createdAt, now)}`}
      danger={item.status === 'unknown'} />
    {approvable ? <View style={styles.actions}>
      <Text style={styles.caption}>Duyệt xác nhận số tiền và phí ở trên. Khoản chi trả chỉ được ghi nhận khi nhà cung cấp thanh toán xác nhận.</Text>
      <SlideToConfirm key={`payout-${attempt}`} label="Trượt để duyệt chi trả" accessibilityLabel={`Duyệt chi trả ${vnd(item.amountMinor)}`} disabled={busy}
        onConfirm={() => run(() => onApprovePayout(item))} />
      {error !== null ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View> : null}
  </SupportCard>;
}

function remainingLabel(iso: string, now: Date): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(iso) - now.getTime()) / 60000));
  if (minutes < 60) return `sau khoảng ${minutes} phút`;
  const hours = Math.ceil(minutes / 60);
  return hours < 48 ? `sau khoảng ${hours} giờ` : `sau khoảng ${Math.ceil(hours / 24)} ngày`;
}

function blockedReason(item: PayableSettlement, now: Date): string | null {
  if (!item.payoutEnabled) return 'Chi trả cho thợ chưa được NestScout bật.';
  if (item.openCase) return 'Còn hồ sơ khiếu nại hoặc bảo hành chưa giải quyết.';
  if (item.eligibleAt === null) return 'Thời gian giữ tiền chưa được NestScout cấu hình.';
  if (!item.holdElapsed) return `Chưa hết thời gian giữ tiền. Đủ điều kiện ${remainingLabel(item.eligibleAt, now)}.`;
  return null;
}

function SettlementCard({ item, now, onRequestPayout }: { item: PayableSettlement; now: Date } & Pick<FinanceDeskActions, 'onRequestPayout'>) {
  const [note, setNote] = useState('');
  const { busy, attempt, error, run } = useAction();
  const blocked = blockedReason(item, now);
  const payable = Math.max(0, item.agreedMinor - item.clawbackMinor);
  return <SupportCard>
    <SupportRow icon="receipt" title={`Quyết toán ${vnd(item.agreedMinor)}`}
      detail={`${item.clawbackMinor > 0 ? `Đã trừ hoàn tiền ${vnd(item.clawbackMinor)}, còn ${vnd(payable)} trước phí.` : `Còn ${vnd(payable)} trước phí.`}\nĐóng ${relativeTimeLabel(item.closedAt, now)}`} />
    {blocked !== null ? <View style={styles.actions}><Text style={styles.caption}>{blocked}</Text></View> : <View style={styles.actions}>
      <TextInput
        accessibilityLabel={`Ghi chú chi trả quyết toán ${vnd(item.agreedMinor)}`}
        style={[fieldText.area, styles.noteInput, webInputStyle]}
        value={note}
        onChangeText={setNote}
        placeholder="Ghi chú lý do chi trả (bắt buộc)"
        placeholderTextColor={fieldColors.searchPlaceholder}
        maxLength={payoutNoteLimit}
        multiline
        editable={!busy}
      />
      <Text style={styles.caption}>Yêu cầu này cần một người vận hành khác duyệt. Số phí được hệ thống tính, không nhập tay.</Text>
      <SlideToConfirm key={`request-${attempt}`} label="Trượt để yêu cầu chi trả" accessibilityLabel={`Yêu cầu chi trả quyết toán ${vnd(item.agreedMinor)}`} disabled={busy || note.trim() === ''}
        onConfirm={() => run(() => onRequestPayout(item, note))} />
      {error !== null ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>}
  </SupportCard>;
}

type ScreenProps = FinanceDeskActions & {
  exceptions: readonly FinanceException[];
  payouts: readonly PendingWorkerPayout[];
  settlements: readonly PayableSettlement[];
  loaded: boolean;
  failure: string | null;
  pending?: readonly string[];
  now: Date;
  onBack: () => void;
  onRefresh: () => void;
};

export function OperatorFinanceDeskScreen({ exceptions, payouts, settlements, loaded, failure, pending = [], now, onBack, onRefresh, onApproveRefund, onApprovePayout, onRequestPayout }: ScreenProps) {
  const refunds = exceptions.filter(item => item.kind === 'refund_requested');
  const watched = exceptions.filter(item => item.kind !== 'refund_requested');
  const empty = refunds.length === 0 && watched.length === 0 && payouts.length === 0 && settlements.length === 0;
  return <SupportShell title="Tài chính" subtitle="Duyệt hoàn tiền, chi trả cho thợ và theo dõi các khoản cần đối soát." onBack={onBack}>
    {failure !== null && !loaded ? <>
      <SupportEmpty icon="clock" title="Không mở được dữ liệu tài chính" body={failure} />
      <PressScale accessibilityRole="button" accessibilityLabel="Tải lại" onPress={onRefresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>Tải lại</Text>
      </PressScale>
    </> : !loaded ? <SupportEmpty icon="clock" title="Đang tải" body="Vui lòng chờ trong giây lát." />
      : <>
        {failure !== null ? <SupportEmpty icon="clock" title="Không tải được một phần dữ liệu" body={failure} /> : null}
        {pending.length > 0 ? <SupportEmpty icon="clock" title="Đang tải thêm dữ liệu" body={`Đang tải: ${pending.join(', ')}.`} /> : null}
        {empty && failure === null && pending.length === 0 ? <SupportEmpty icon="check" title="Không có khoản nào cần xử lý" body="Khi có hoàn tiền, chi trả hoặc khoản cần đối soát, chúng sẽ hiện ở đây." /> : null}
        {refunds.length > 0 ? <SupportSection title="Hoàn tiền chờ duyệt">
          {refunds.map(item => <RefundCard key={item.subjectId} item={item} now={now} onApproveRefund={onApproveRefund} />)}
        </SupportSection> : null}
        {payouts.length > 0 ? <SupportSection title="Chi trả cho thợ đang xử lý">
          {payouts.map(item => <PayoutCard key={item.payoutId} item={item} now={now} onApprovePayout={onApprovePayout} />)}
        </SupportSection> : null}
        {settlements.length > 0 ? <SupportSection title="Quyết toán có thể chi trả">
          {settlements.map(item => <SettlementCard key={item.settlementId} item={item} now={now} onRequestPayout={onRequestPayout} />)}
        </SupportSection> : null}
        {watched.length > 0 ? <SupportSection title="Cần theo dõi và đối soát">
          {watched.map(item => <RefundCard key={`${item.kind}-${item.subjectId}`} item={item} now={now} onApproveRefund={onApproveRefund} />)}
        </SupportSection> : null}
        <PressScale accessibilityRole="button" accessibilityLabel="Tải lại dữ liệu tài chính" onPress={onRefresh} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>Tải lại</Text>
        </PressScale>
      </>}
  </SupportShell>;
}

type Keys = Map<string, string>;

function keyFor(keys: Keys, scope: string): string {
  const existing = keys.get(scope);
  if (existing !== undefined) return existing;
  const created = randomUUID();
  keys.set(scope, created);
  return created;
}

type FinanceSource = 'hoàn tiền và đối soát' | 'chi trả đang xử lý' | 'quyết toán có thể chi trả';
type Snapshot = { owner: string | null; generation: number; exceptions: readonly FinanceException[]; payouts: readonly PendingWorkerPayout[]; settlements: readonly PayableSettlement[]; pending: readonly FinanceSource[]; failed: readonly FinanceSource[] };
const emptySnapshot: Snapshot = { owner: null, generation: 0, exceptions: [], payouts: [], settlements: [], pending: [], failed: [] };
const financeSources: readonly FinanceSource[] = ['hoàn tiền và đối soát', 'chi trả đang xử lý', 'quyết toán có thể chi trả'];
const loadingFinance = (owner: string, generation: number): Snapshot => ({ ...emptySnapshot, owner, generation, pending: financeSources });

export function OperatorFinanceDeskSection({ onBack }: { onBack: () => void }) {
  const access = useAccess();
  const userId = access.identity === 'verified' ? access.userId : null;
  const [now, setNow] = useState(() => new Date());
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [reads, setReads] = useState(0);
  const keys = useRef<Keys>(new Map());

  useEffect(() => {
    if (userId === null) return undefined;
    const controller = new AbortController();
    const complete = (source: FinanceSource, patch: Partial<Snapshot>, failed: boolean) => {
      if (controller.signal.aborted) return;
      setSnapshot(previous => {
        if (controller.signal.aborted) return previous;
        const base = previous.owner === userId && previous.generation === reads ? previous : loadingFinance(userId, reads);
        return { ...base, ...patch, pending: base.pending.filter(item => item !== source), failed: failed ? [...base.failed, source] : base.failed };
      });
      setNow(new Date());
    };
    void readFinanceExceptions(userId, controller.signal).then(value => complete('hoàn tiền và đối soát', { exceptions: value }, false), () => complete('hoàn tiền và đối soát', {}, true));
    void readPendingWorkerPayouts(userId, controller.signal).then(value => complete('chi trả đang xử lý', { payouts: value }, false), () => complete('chi trả đang xử lý', {}, true));
    void readPayableSettlements(userId, controller.signal).then(value => complete('quyết toán có thể chi trả', { settlements: value }, false), () => complete('quyết toán có thể chi trả', {}, true));
    return () => controller.abort();
  }, [userId, reads]);

  const reload = useCallback(() => {
    setReads(count => count + 1);
  }, []);

  useEffect(() => {
    if (userId === null) return undefined;
    const timer = setInterval(reload, queueRefreshMs);
    return () => clearInterval(timer);
  }, [reload, userId]);

  const approveRefund = useCallback(async (item: FinanceException) => {
    if (userId === null) return;
    await approveServiceRefund(userId, item.subjectId, new AbortController().signal);
    reload();
  }, [reload, userId]);

  const approvePayout = useCallback(async (item: PendingWorkerPayout) => {
    if (userId === null) return;
    await approveWorkerPayout(userId, item.payoutId, new AbortController().signal);
    reload();
  }, [reload, userId]);

  const requestPayout = useCallback(async (item: PayableSettlement, note: string) => {
    if (userId === null) return;
    const scope = `${item.settlementId}:payout:${note.trim()}`;
    await requestWorkerPayout(userId, item.settlementId, note, keyFor(keys.current, scope), new AbortController().signal);
    keys.current.delete(scope);
    reload();
  }, [reload, userId]);

  if (userId === null) {
    return <SupportShell title="Tài chính" onBack={onBack}>
      <SupportEmpty icon="user" title="Cần đăng nhập" body="Đăng nhập bằng tài khoản được cấp quyền vận hành để xem mục này." />
    </SupportShell>;
  }
  const owned = snapshot.owner === userId && snapshot.generation === reads;
  const visible = owned ? snapshot : loadingFinance(userId, reads);
  const loaded = owned && visible.pending.length < 3 && visible.failed.length < 3;
  const failure = owned && visible.failed.length ? `Không tải được: ${visible.failed.join(', ')}. Kiểm tra quyền truy cập và kết nối rồi thử lại.` : null;
  return <OperatorFinanceDeskScreen exceptions={visible.exceptions} payouts={visible.payouts} settlements={visible.settlements} loaded={loaded} failure={failure} pending={visible.pending} now={now}
    onBack={onBack} onRefresh={reload} onApproveRefund={approveRefund} onApprovePayout={approvePayout} onRequestPayout={requestPayout} />;
}

const styles = StyleSheet.create({
  actions: { gap: metrics.rowGap, marginTop: metrics.rowGap },
  caption: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  error: { color: colors.dangerFg, fontSize: metrics.captionSize },
  noteInput: {
    borderRadius: fieldMetrics.searchRadius, paddingHorizontal: fieldMetrics.searchPaddingHorizontal, backgroundColor: fieldColors.searchFill,
    color: horizonColors.text, fontSize: fieldMetrics.searchFontSize, minHeight: fieldMetrics.searchHeight,
  },
});
