import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';

import { useAccess } from '@/features/access';
import {
  CheckMark, fieldText, PressScale, caseNoteLimit, caseOutcomesByKind, escalationNoteLimit, claimOperatorServiceCase, escalateOperatorServiceCase, readOperatorCaseAudit, readOperatorServiceCases,
  releaseOperatorServiceCase, resolveOperatorServiceCase,
  type CaseAuditEntry, type CaseResolutionInput, type CaseResolutionOutcome, type JobStage, type OperatorServiceCase,
} from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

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

const stageLabels: Record<JobStage, string> = {
  assigned: 'Đã nhận việc',
  en_route: 'Đang đến',
  arrived: 'Đã đến nơi',
  working: 'Đang làm',
  paused: 'Tạm dừng',
  submitted: 'Chờ khách duyệt',
  completed: 'Hoàn tất',
};

const kindLabels = { dispute: 'Khiếu nại công việc', aftercare: 'Yêu cầu bảo hành' } as const;

const outcomeLabels: Record<CaseResolutionOutcome, string> = {
  accepted: 'Ghi nhận công việc đã hoàn thành',
  revision_requested: 'Yêu cầu thợ chỉnh sửa lại',
  resolved: 'Ghi nhận đã xử lý bảo hành',
  declined: 'Không chấp nhận bảo hành',
};

const auditLabels: Record<CaseAuditEntry['event'], string> = {
  opened: 'Hồ sơ được mở',
  claimed: 'Một người vận hành nhận xử lý',
  released: 'Người vận hành trả lại hồ sơ',
  escalated: 'Chuyển lên người vận hành cấp cao',
  resolved: 'Hồ sơ được giải quyết',
  refund_requested: 'Ghi nhận yêu cầu hoàn tiền',
  adjustment_recorded: 'Ghi nhận điều chỉnh giá',
};

export type CaseDeskActions = {
  onClaim: (item: OperatorServiceCase) => Promise<void>;
  onRelease: (item: OperatorServiceCase) => Promise<void>;
  onEscalate: (item: OperatorServiceCase, note: string) => Promise<void>;
  onResolve: (item: OperatorServiceCase, input: CaseResolutionInput) => Promise<void>;
  onAudit: (item: OperatorServiceCase) => Promise<CaseAuditEntry[]>;
};

type CardProps = CaseDeskActions & { item: OperatorServiceCase; now: Date };

function parseMinor(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  return /^\d{1,12}$/.test(trimmed) ? Number(trimmed) : null;
}

function moneyFieldFor(item: OperatorServiceCase, outcome: CaseResolutionOutcome | null): { label: string; field: 'refund' | 'adjustment' } | null {
  if (item.kind === 'aftercare' && outcome === 'resolved') return { label: 'Số tiền hoàn lại (₫, không bắt buộc)', field: 'refund' };
  if (item.kind === 'dispute' && outcome === 'accepted') return { label: 'Số tiền giảm giá (₫, không bắt buộc)', field: 'adjustment' };
  return null;
}

function auditLine(entry: CaseAuditEntry): string {
  const amount = typeof entry.detail.amount_minor === 'number' ? ` · ${entry.detail.amount_minor.toLocaleString('vi-VN')} ₫` : '';
  const reduction = typeof entry.detail.reduction_minor === 'number' ? ` · giảm ${entry.detail.reduction_minor.toLocaleString('vi-VN')} ₫` : '';
  return `${auditLabels[entry.event]}${amount}${reduction}`;
}

function CaseCard({ item, now, onClaim, onRelease, onEscalate, onResolve, onAudit }: CardProps) {
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState<CaseResolutionOutcome | null>(null);
  const [amount, setAmount] = useState('');
  const [workerFault, setWorkerFault] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [audit, setAudit] = useState<CaseAuditEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const asksFault = item.kind === 'aftercare' && outcome === 'resolved';
  const money = moneyFieldFor(item, outcome);
  const parsedAmount = money === null ? 0 : parseMinor(amount);
  const ready = outcome !== null && note.trim() !== '' && parsedAmount !== null;

  const run = (action: () => Promise<void>, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    action().then(done, (failure: unknown) => {
      setError(workflowMessage(failure));
      setAttempt(count => count + 1);
    }).finally(() => setBusy(false));
  };

  const resolve = () => {
    if (outcome === null || parsedAmount === null) return;
    const input: CaseResolutionInput = {
      outcome, note, refundMinor: money?.field === 'refund' ? parsedAmount : 0, adjustmentMinor: money?.field === 'adjustment' ? parsedAmount : 0,
      ...(asksFault && workerFault ? { workerFault: true } : {}),
    };
    run(() => onResolve(item, input));
  };

  const leaseMinutes = item.claimExpiresAt === null ? null : Math.max(1, Math.ceil((Date.parse(item.claimExpiresAt) - now.getTime()) / 60000));

  return <SupportSection title={`${kindLabels[item.kind]} · ${item.reason}`}>
    <SupportCard>
      <SupportRow icon="help" title={item.reason} detail={`${stageLabels[item.jobStage]}\n${relativeTimeLabel(item.openedAt, now)}`} danger={!item.claimedByMe && !item.claimedByOther} />
      {item.escalatedAt !== null ? <SupportRow icon="clock" title="Đã chuyển lên cấp cao" detail="Chỉ người vận hành cấp cao mới xử lý được hồ sơ này." danger /> : null}
    </SupportCard>
    <View style={styles.actions}>
      {audit !== null ? <SupportCard>
        {audit.length === 0 ? <SupportRow icon="clock" title="Chưa có nhật ký" /> : audit.map((entry, index) => (
          <SupportRow key={`${entry.createdAt}-${index}`} icon="check" title={auditLine(entry)} detail={relativeTimeLabel(entry.createdAt, now)} />
        ))}
      </SupportCard> : null}
      <PressScale accessibilityRole="button" accessibilityLabel={`${audit === null ? 'Xem' : 'Ẩn'} nhật ký hồ sơ ${item.reason}`} accessibilityState={{ disabled: busy }} disabled={busy}
        onPress={() => (audit === null ? run(async () => { setAudit(await onAudit(item)); }) : setAudit(null))} style={supportStyles.secondary}>
        <Text style={supportStyles.secondaryLabel}>{audit === null ? 'Xem nhật ký' : 'Ẩn nhật ký'}</Text>
      </PressScale>
      {item.claimedByOther ? (
        <Text style={styles.caption}>{`Một người vận hành khác đang xử lý hồ sơ này${leaseMinutes === null ? '' : `. Bạn có thể nhận lại sau khoảng ${leaseMinutes} phút nếu họ chưa xong`}.`}</Text>
      ) : !item.claimedByMe ? (
        <PressScale accessibilityRole="button" accessibilityLabel={`Nhận xử lý hồ sơ ${item.reason}`} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run(() => onClaim(item))} style={[supportStyles.primary, busy && styles.disabled]}>
          <Text style={supportStyles.primaryLabel}>{busy ? 'Đang nhận…' : 'Nhận xử lý'}</Text>
        </PressScale>
      ) : <>
        <Text style={styles.caption}>{`Bạn đang giữ hồ sơ này${leaseMinutes === null ? '' : ` thêm khoảng ${leaseMinutes} phút`}. Mọi bước được ghi vào nhật ký.`}</Text>
        <TextInput
          accessibilityLabel={`Ghi chú xử lý hồ sơ ${item.reason}`}
          style={[fieldText.area, styles.noteInput, webInputStyle]}
          value={note}
          onChangeText={setNote}
          placeholder="Ghi chú gửi khách (bắt buộc)"
          placeholderTextColor={fieldColors.searchPlaceholder}
          maxLength={caseNoteLimit}
          multiline
          editable={!busy}
        />
        {escalating ? <>
          <Text style={styles.caption}>{`Chuyển hồ sơ lên người vận hành cấp cao? Từ lúc này chỉ cấp cao mới xử lý được hồ sơ. Ghi chú ở trên sẽ được lưu lại và dài tối đa ${escalationNoteLimit} ký tự.`}</Text>
          <SlideToConfirm key={`escalate-${attempt}`} label="Trượt để chuyển cấp cao" accessibilityLabel={`Xác nhận chuyển cấp cao hồ sơ ${item.reason}`} disabled={busy || note.trim() === '' || note.trim().length > escalationNoteLimit}
            onConfirm={() => run(() => onEscalate(item, note), () => setEscalating(false))} />
          <PressScale accessibilityRole="button" accessibilityLabel="Chưa chuyển cấp cao" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => { setEscalating(false); setError(null); }} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>Chưa chuyển</Text>
          </PressScale>
        </> : confirming ? <>
          <Text style={styles.caption}>{`${outcome === null ? '' : outcomeLabels[outcome]}${money !== null && parsedAmount ? ` · ${parsedAmount.toLocaleString('vi-VN')} ₫` : ''}${asksFault && workerFault ? ' · Lỗi tay nghề của thợ' : ''}. Kết quả được gửi cho khách${item.kind === 'dispute' ? ' và thợ' : ''}, không thể hoàn tác. Tiền chỉ được ghi nhận khi nhà cung cấp thanh toán xác nhận.`}</Text>
          <SlideToConfirm key={`resolve-${attempt}`} label="Trượt để ghi nhận kết quả" accessibilityLabel={`Xác nhận kết quả hồ sơ ${item.reason}`} disabled={busy || !ready} onConfirm={resolve} />
          <PressScale accessibilityRole="button" accessibilityLabel="Chưa ghi nhận kết quả" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => { setConfirming(false); setError(null); }} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>Chưa ghi nhận</Text>
          </PressScale>
        </> : <>
          {caseOutcomesByKind[item.kind].map(option => (
            <PressScale key={option} accessibilityRole="radio" accessibilityLabel={outcomeLabels[option]} accessibilityState={{ selected: outcome === option, disabled: busy }} disabled={busy}
              onPress={() => { setOutcome(option); setAmount(''); setWorkerFault(false); }} style={outcome === option ? supportStyles.primary : supportStyles.secondary}>
              <Text style={outcome === option ? supportStyles.primaryLabel : supportStyles.secondaryLabel}>{outcomeLabels[option]}</Text>
            </PressScale>
          ))}
          {asksFault ? <>
            <PressScale accessibilityRole="checkbox" accessibilityLabel="Lỗi tay nghề của thợ" accessibilityState={{ checked: workerFault, disabled: busy }} disabled={busy}
              onPress={() => setWorkerFault(fault => !fault)} style={styles.fault}>
              <CheckMark checked={workerFault} />
              <View style={styles.faultCopy}>
                <Text style={styles.faultTitle}>Lỗi tay nghề của thợ</Text>
                <Text style={styles.caption}>Chỉ chọn khi đã xác minh. Đơn này sẽ không tính vào mốc thưởng tháng.</Text>
              </View>
            </PressScale>
          </> : null}
          {money !== null ? <>
            <TextInput
              accessibilityLabel={money.label}
              style={[fieldText.line, styles.noteInput, webInputStyle]}
              value={amount}
              onChangeText={setAmount}
              placeholder={money.label}
              placeholderTextColor={fieldColors.searchPlaceholder}
              keyboardType="number-pad"
              editable={!busy}
            />
            {parsedAmount === null ? <Text accessibilityLiveRegion="polite" style={styles.error}>Nhập số nguyên đồng, không có dấu cách hoặc ký tự khác.</Text> : null}
            <Text style={styles.caption}>Chỉ áp dụng khi quyền xử lý tiền đã được NestScout bật và số tiền nằm trong hạn mức. Nếu chưa, hệ thống sẽ từ chối.</Text>
          </> : null}
          <PressScale accessibilityRole="button" accessibilityLabel={`Xem lại kết quả hồ sơ ${item.reason}`} accessibilityState={{ disabled: busy || !ready }} disabled={busy || !ready}
            onPress={() => setConfirming(true)} style={[supportStyles.primary, (busy || !ready) && styles.disabled]}>
            <Text style={supportStyles.primaryLabel}>Ghi nhận kết quả</Text>
          </PressScale>
          {item.escalatedAt === null ? (
            <PressScale accessibilityRole="button" accessibilityLabel={`Chuyển cấp cao hồ sơ ${item.reason}`} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => setEscalating(true)} style={supportStyles.secondary}>
              <Text style={supportStyles.secondaryLabel}>Chuyển cấp cao</Text>
            </PressScale>
          ) : null}
          <PressScale accessibilityRole="button" accessibilityLabel={`Trả lại hồ sơ ${item.reason}`} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run(() => onRelease(item))} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>Trả lại hàng đợi</Text>
          </PressScale>
        </>}
      </>}
      {error !== null ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>
  </SupportSection>;
}

type ScreenProps = CaseDeskActions & {
  cases: readonly OperatorServiceCase[];
  loaded: boolean;
  failure: string | null;
  now: Date;
  onBack: () => void;
  onRefresh: () => void;
};

export function OperatorCaseDeskScreen({ cases, loaded, failure, now, onBack, onRefresh, ...actions }: ScreenProps) {
  return <SupportShell title="Hồ sơ khiếu nại và bảo hành" subtitle="Nhận hồ sơ, ghi kết quả và xem nhật ký. Mọi bước được lưu lại." onBack={onBack}>
    {failure !== null && !loaded ? <>
      <SupportEmpty icon="clock" title="Không mở được hồ sơ" body={failure} />
      <PressScale accessibilityRole="button" accessibilityLabel="Tải lại" onPress={onRefresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>Tải lại</Text>
      </PressScale>
    </> : !loaded ? <SupportEmpty icon="clock" title="Đang tải" body="Vui lòng chờ trong giây lát." />
      : <>
        {failure !== null ? <SupportEmpty icon="clock" title="Chưa cập nhật được" body={failure} /> : null}
        {cases.length === 0 ? <SupportEmpty icon="check" title="Không có hồ sơ nào đang chờ" body="Khi khách mở khiếu nại hoặc yêu cầu bảo hành, hồ sơ sẽ hiện ở đây." />
          : cases.map(item => <CaseCard key={item.caseId} item={item} now={now} {...actions} />)}
        <PressScale accessibilityRole="button" accessibilityLabel="Tải lại hồ sơ" onPress={onRefresh} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>Tải lại hồ sơ</Text>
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

export function OperatorCaseDeskSection({ onBack }: { onBack: () => void }) {
  const access = useAccess();
  const userId = access.identity === 'verified' ? access.userId : null;
  const [now, setNow] = useState(() => new Date());
  const [cases, setCases] = useState<readonly OperatorServiceCase[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const keys = useRef<Keys>(new Map());

  useEffect(() => {
    if (userId === null) return undefined;
    const controller = new AbortController();
    readOperatorServiceCases(userId, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setCases(next);
      setNow(new Date());
      setFailure(null);
      setLoaded(true);
    }, (error: unknown) => {
      if (!controller.signal.aborted) setFailure(workflowMessage(error));
    });
    return () => controller.abort();
  }, [userId, reads]);

  const reload = useCallback(() => {
    setFailure(null);
    setReads(count => count + 1);
  }, []);

  useEffect(() => {
    if (userId === null) return undefined;
    const timer = setInterval(reload, queueRefreshMs);
    return () => clearInterval(timer);
  }, [reload, userId]);

  const claim = useCallback(async (item: OperatorServiceCase) => {
    if (userId === null) return;
    const scope = `${item.caseId}:claim`;
    await claimOperatorServiceCase(userId, item.caseId, keyFor(keys.current, scope), new AbortController().signal);
    keys.current.delete(scope);
    reload();
  }, [reload, userId]);

  const release = useCallback(async (item: OperatorServiceCase) => {
    if (userId === null) return;
    await releaseOperatorServiceCase(userId, item.caseId, new AbortController().signal);
    reload();
  }, [reload, userId]);

  const escalate = useCallback(async (item: OperatorServiceCase, note: string) => {
    if (userId === null) return;
    const scope = `${item.caseId}:escalate:${note.trim()}`;
    await escalateOperatorServiceCase(userId, item.caseId, note, keyFor(keys.current, scope), new AbortController().signal);
    keys.current.delete(scope);
    reload();
  }, [reload, userId]);

  const resolve = useCallback(async (item: OperatorServiceCase, input: CaseResolutionInput) => {
    if (userId === null) return;
    const scope = `${item.caseId}:resolve:${input.outcome}:${input.refundMinor}:${input.adjustmentMinor}:${input.workerFault === true}:${input.note.trim()}`;
    await resolveOperatorServiceCase(userId, item.caseId, input, keyFor(keys.current, scope), new AbortController().signal);
    keys.current.delete(scope);
    reload();
  }, [reload, userId]);

  const audit = useCallback(async (item: OperatorServiceCase) => {
    if (userId === null) throw new Error('Not signed in');
    return readOperatorCaseAudit(userId, item.caseId, new AbortController().signal);
  }, [userId]);

  if (userId === null) {
    return <SupportShell title="Hồ sơ khiếu nại và bảo hành" onBack={onBack}>
      <SupportEmpty icon="user" title="Cần đăng nhập" body="Đăng nhập bằng tài khoản được cấp quyền vận hành để xem mục này." />
    </SupportShell>;
  }
  return <OperatorCaseDeskScreen cases={cases} loaded={loaded} failure={failure} now={now} onBack={onBack} onRefresh={reload}
    onClaim={claim} onRelease={release} onEscalate={escalate} onResolve={resolve} onAudit={audit} />;
}

const styles = StyleSheet.create({
  actions: { gap: metrics.rowGap, marginTop: metrics.rowGap },
  caption: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  disabled: { opacity: metrics.lockedOpacity },
  error: { color: colors.dangerFg, fontSize: metrics.captionSize },
  fault: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap, minHeight: fieldMetrics.searchHeight },
  faultCopy: { flex: 1, minWidth: 0 },
  faultTitle: { color: horizonColors.text, fontSize: fieldMetrics.searchFontSize },
  noteInput: {
    borderRadius: fieldMetrics.searchRadius, paddingHorizontal: fieldMetrics.searchPaddingHorizontal, backgroundColor: fieldColors.searchFill,
    color: horizonColors.text, fontSize: fieldMetrics.searchFontSize, minHeight: fieldMetrics.searchHeight,
  },
});
