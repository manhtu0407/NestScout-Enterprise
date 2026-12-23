import { randomUUID } from 'expo-crypto';
import { Fragment, useEffect, useRef, useState } from 'react';
import { TextInput } from 'react-native';

import { ActionButton } from './ui/action-button';
import { BodyText, ErrorText } from './ui/text';
import { OrderReference } from './ui/order-reference';
import { DraftRecovery } from './ui/draft-recovery';
import { consentResume, decideScope, decideSubmission, openAftercare, type CaseOutcome, type CustomerJob, type JobPause, type Submission, type SupportCase } from './customer-activity-repository';
import type { JobReport } from './job-reports';
import { canApproveScope, type ScopeChange } from './scope-changes';
import type { JobTerms } from './job-terms';
import { isFixtureBasis, isItemizedBasis } from './fixture-basis';
import { ReceiptImages } from './ui/receipt-images';
import { RuleLine } from './ui/rule-art';
import { failureMessage, isDefinitiveFailure } from './workflow-error';
import { useDraftRecovery } from './use-draft-recovery';
import { deviceStorage } from '@/lib/device-storage';

type PendingCase = { key: string; reason: string };

type Props = {
  userId: string;
  job: CustomerJob;
  submissions: Submission[];
  cases: SupportCase[];
  changes?: ScopeChange[];
  reports?: JobReport[];
  pause?: JobPause;
  showSubmissionDecisions?: boolean;
  language?: 'en' | 'vi';
  onFailure?: (error: unknown) => string;
  onRefresh(): void;
};

function ItemizedTerms({ change, userId, vi }: { change: ScopeChange; userId: string; vi: boolean }) {
  const money = (value: number) => `${value.toLocaleString('vi-VN')} ₫`;
  const materials = change.materials ?? [];
  return (
    <>
      <BodyText>{`${vi ? 'Tiền công' : 'Labour'}: ${money(change.labour_minor ?? 0)}`}</BodyText>
      {materials.map(item => (
        <BodyText key={item.position}>{`${item.name}: ${item.quantity} × ${money(item.unit_price_minor)} = ${money(item.amount_minor)}`}</BodyText>
      ))}
      <BodyText>{`${vi ? 'Tổng cộng' : 'Total'}: ${money(change.new_amount_minor)}`}</BodyText>
      <ReceiptImages userId={userId} label={vi ? 'Hóa đơn vật tư' : 'Material receipt'} paths={materials.flatMap(item => (item.receipt_path === null ? [] : [item.receipt_path]))} />
    </>
  );
}

export function CustomerJobActivity(props: Props) {
  const storageKey = `nestscout.aftercare.${props.userId}.${props.job.id}`;
  return <CustomerJobDraft key={storageKey} storageKey={storageKey} {...props} />;
}

const caseOutcomeCopy: Record<CaseOutcome, string> = {
  accepted: 'Support reviewed the dispute and recorded the work as complete. A refund appears in your payment status only after the payment provider confirms it.',
  revision_requested: 'Support reviewed the dispute and asked the Worker to revise the work.',
  resolved: 'Support recorded the warranty request as handled. A refund appears in your payment status only after the payment provider confirms it.',
  declined: 'Support did not accept the warranty request.',
};

const caseOutcomeCopyVi: Record<CaseOutcome, string> = {
  accepted: 'Nhân viên đã xem khiếu nại và ghi nhận công việc hoàn tất. Khoản hoàn tiền chỉ hiện khi nhà cung cấp thanh toán xác nhận.',
  revision_requested: 'Nhân viên đã xem khiếu nại và yêu cầu thợ sửa lại.',
  resolved: 'Nhân viên đã ghi nhận yêu cầu bảo hành được xử lý. Khoản hoàn tiền chỉ hiện khi nhà cung cấp thanh toán xác nhận.',
  declined: 'Nhân viên không chấp nhận yêu cầu bảo hành.',
};

const dayLabel = (iso: string, vi: boolean) => new Intl.DateTimeFormat(vi ? 'vi-VN' : 'en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function WarrantyTerms({ terms, expired, vi }: { terms: JobTerms; expired: boolean; vi: boolean }) {
  return (
    <>
      {terms.auto_accepted ? <RuleLine id="deadline"><BodyText>{vi ? 'Công việc được tự động nghiệm thu sau 48 giờ không có phản hồi.' : 'This work was accepted automatically after 48 hours without a response.'}</BodyText></RuleLine> : null}
      {terms.warranty_until === null ? null : <RuleLine id="warranty"><BodyText>{expired
        ? vi ? `Đã hết bảo hành từ ${dayLabel(terms.warranty_until, vi)}.` : `The warranty ended on ${dayLabel(terms.warranty_until, vi)}.`
        : vi ? `Bảo hành đến ${dayLabel(terms.warranty_until, vi)}. Lỗi tay nghề được thợ làm lại miễn phí; vật tư theo bảo hành của hãng.`
          : `Under warranty until ${dayLabel(terms.warranty_until, vi)}. The Worker redoes faulty workmanship for free; materials follow the manufacturer warranty.`}</BodyText></RuleLine>}
    </>
  );
}

const stageVi: Record<string, string> = { assigned: 'Đã giao', en_route: 'Đang đến', arrived: 'Đã đến', working: 'Đang làm', paused: 'Tạm dừng', submitted: 'Chờ nghiệm thu', completed: 'Đã hoàn tất' };
const decisionVi: Record<ScopeChange['decision'], string> = { pending: 'Chờ quyết định', approved: 'Đã đồng ý', rejected: 'Đã từ chối' };

function CustomerJobDraft({ storageKey, userId, job, submissions, cases, changes = [], reports = [], pause, showSubmissionDecisions = true, language = 'en', onFailure, onRefresh }: Props & { storageKey: string }) {
  const vi = language === 'vi';
  const [openedAt] = useState(() => Date.now());
  const warrantyExpired = job.terms?.warranty_until != null && Date.parse(job.terms.warranty_until) <= openedAt;
  const [reason, setReason] = useState('');
  const [pendingCase, setPendingCase] = useState<PendingCase | null>(null);
  const canOpenCase = (job.stage === 'completed' && !warrantyExpired) || pendingCase !== null;
  const [ready, setReady] = useState(false);
  const { attempt, unreadable, setUnreadable, retry } = useDraftRecovery();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const running = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setUnreadable(false);
    deviceStorage.getItem(storageKey).then((raw) => {
      if (cancelled) return;
      if (raw !== null) {
        const value: unknown = JSON.parse(raw);
        if (typeof value !== 'object' || value === null) throw new Error('Invalid case');
        const item = value as Record<string, unknown>;
        if (typeof item.key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.key)
          || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 4000) throw new Error('Invalid case');
        setPendingCase({ key: item.key, reason: item.reason });
        setReason(item.reason);
      }
      setReady(true);
    }).catch(() => {
      if (!cancelled) {
        setUnreadable(true);
        setMessage(language === 'vi' ? 'Không đọc được yêu cầu hỗ trợ đang lưu trên thiết bị.' : 'Could not read the pending support case on this device.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [storageKey, attempt, setUnreadable, language]);

  const discardSaved = () => {
    void deviceStorage.removeItem(storageKey).then(() => {
      if (!active.current) return;
      setUnreadable(false);
      setPendingCase(null);
      setMessage(null);
      setReady(true);
    }, () => {
      if (active.current) setMessage(vi ? 'Không xóa được bản nháp đã lưu trên thiết bị.' : 'Could not discard the saved draft on this device.');
    });
  };

  const run = async (operation: (signal: AbortSignal) => Promise<void>, success: string) => {
    if (running.current) return;
    running.current = true;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setMessage(null);
    try {
      await operation(request.signal);
      if (active.current) setMessage(success);
    } catch (error) {
      if (active.current) setMessage(onFailure ? onFailure(error) : failureMessage(error, 'The result was not confirmed. Refresh before trying again.'));
    } finally {
      running.current = false;
      if (active.current) {
        setBusy(false);
        onRefresh();
      }
    }
  };

  const decide = (submission: Submission, decision: 'accepted' | 'revision_requested' | 'disputed') => {
    const detail = decision === 'accepted' ? null : reason.trim();
    if (decision !== 'accepted' && !detail) {
      setMessage(vi ? 'Hãy mô tả điều cần sửa hoặc lý do khiếu nại.' : 'Explain the correction or dispute.');
      return;
    }
    void run((signal) => decideSubmission(userId, submission.id, job.version, decision, detail, signal), vi ? 'Đã ghi nhận quyết định. Trạng thái thanh toán được hiển thị riêng.' : 'Decision recorded. Check payment status separately.');
  };

  const aftercare = () => {
    const item = pendingCase ?? { key: randomUUID(), reason: reason.trim() };
    if (!item.reason) {
      setMessage(vi ? 'Hãy mô tả yêu cầu hỗ trợ.' : 'Describe the support request.');
      return;
    }
    void run(async (signal) => {
      if (!pendingCase) await deviceStorage.setItem(storageKey, JSON.stringify(item));
      if (!active.current || signal.aborted) throw new Error('Cancelled');
      setPendingCase(item);
      try {
        await openAftercare(userId, job.id, item.key, item.reason, signal);
      } catch (error) {
        if (isDefinitiveFailure(error)) {
          await deviceStorage.removeItem(storageKey).then(() => { if (active.current) setPendingCase(null); }, () => undefined);
        }
        throw error;
      }
      await deviceStorage.removeItem(storageKey);
      if (active.current) setPendingCase(null);
    }, vi ? 'Đã gửi yêu cầu hỗ trợ. Phạm vi bảo hành chưa được xác định.' : 'Support case opened. Warranty coverage has not been determined.');
  };

  const decideChange = (change: ScopeChange, decision: 'approved' | 'rejected') => {
    if (decision === 'approved' && !canApproveScope(change)) {
      setMessage(vi ? 'Chưa thể đồng ý với phạm vi này. Cần có giá chính thức đã xác minh.' : 'This scope cannot be approved until its official price is verified.');
      return;
    }
    void run((signal) => decideScope(userId, change.id, job.version, change.sequence, decision, signal),
      vi ? 'Đã ghi nhận quyết định cho phạm vi. Hãy tải lại để kiểm tra trạng thái mới nhất.' : 'Scope decision recorded. Refresh to verify the latest state.');
  };

  return (
    <>
      {job.order_reference ? <OrderReference key={job.order_reference} reference={job.order_reference} language={language} /> : null}
      <BodyText>{vi ? `Trạng thái công việc: ${stageVi[job.stage] ?? job.stage}. Xem trạng thái thanh toán riêng.` : `Work stage: ${job.stage}. Check payment status separately.`}</BodyText>
      {job.stage === 'completed' && job.terms ? <WarrantyTerms terms={job.terms} expired={warrantyExpired} vi={vi} /> : null}
      {submissions.map((submission) => (
        <BodyText key={submission.id}>{vi ? `Kết quả thợ gửi: ${submission.evidence}` : `Work evidence: ${submission.evidence}; decision: ${submission.decision}`}</BodyText>
      ))}
      {cases.map((item) => (
        <Fragment key={item.id}>
          <BodyText>{vi ? `${item.kind === 'aftercare' ? 'Yêu cầu bảo hành' : 'Hồ sơ khiếu nại'}: ${item.reason}` : `Support case (${item.kind}): ${item.reason}`}</BodyText>
          {item.status === 'resolved' && item.outcome
            ? <BodyText>{vi ? caseOutcomeCopyVi[item.outcome] : caseOutcomeCopy[item.outcome]}</BodyText>
            : item.status === 'open' ? <BodyText>{vi ? 'Nhân viên chưa xử lý xong hồ sơ này.' : 'A support operator has not resolved this case yet.'}</BodyText> : null}
        </Fragment>
      ))}
      {submissions.some((submission) => submission.decision === 'disputed' && !cases.some((item) => item.kind === 'dispute')) || cases.some((item) => item.kind === 'dispute' && item.status !== 'resolved')
        ? <BodyText>{vi ? 'Công việc đang có khiếu nại. Nhân viên sẽ xem xét; chưa áp dụng hoàn tiền, phí hay thay đổi giá cho đến khi có kết quả.' : 'This job is under dispute. A support operator reviews it; no refund, fee or price change applies until a resolution is recorded.'}</BodyText> : null}
      {reports.some((report) => report.kind === 'customer_absent')
        ? <BodyText>{vi ? 'Thợ đã báo không liên hệ được. Chưa áp dụng phí hoặc hủy việc; nhân viên cần hỗ trợ xử lý.' : 'A no-answer report was filed. No fee or cancellation was applied; work cannot start until a manual recovery process outside this app is available.'}</BodyText> : null}
      {job.stage === 'paused' ? (
        !pause ? <BodyText>{vi ? 'Chưa xác minh được trạng thái tạm dừng. Hãy tải lại trước khi quyết định.' : 'The pause state of this job could not be verified. Refresh before acting.'}</BodyText>
          : pause.category === 'safety_concern' && !pause.safety_cleared
            ? <BodyText>{vi ? 'Công việc tạm dừng vì lo ngại an toàn. Chỉ nhân viên hỗ trợ mới có thể gỡ dừng hoặc kết thúc việc này.' : 'Work was stopped for a safety concern. Only a support operator can clear this stop or end the job; work cannot resume until then.'}</BodyText>
            : (
              <>
                <BodyText>{vi ? (pause.resume_requested ? 'Thợ xin làm tiếp. Bạn cần đồng ý trước khi công việc tiếp tục theo phạm vi hiện tại.' : pause.safety_cleared ? 'Nhân viên đã gỡ dừng an toàn. Thợ cần xin làm tiếp và bạn cần đồng ý.' : 'Công việc đang tạm dừng. Thợ chưa xin làm tiếp.') : pause.resume_requested
                  ? `The Worker asks to resume work${pause.safety_cleared ? ' after support cleared the safety stop' : ''}. Agreeing resumes this job on its current version and approved scope.`
                  : pause.safety_cleared
                    ? 'Support cleared the safety stop. Work resumes only if the Worker asks and you agree.'
                    : 'Work is paused for an ordinary interruption. The Worker has not asked to resume.'}</BodyText>
                {pause.resume_requested ? (
                  <ActionButton label={vi ? 'Đồng ý làm tiếp' : 'Agree to resume work'} disabled={busy} onPress={() => void run((signal) => consentResume(userId, job, signal), vi ? 'Đã ghi nhận đồng ý làm tiếp. Đang tải trạng thái mới.' : 'Resume agreed. Refreshing the current state.')} />
                ) : null}
              </>
            )
      ) : null}
      {reports.map((report) => <BodyText key={report.id}>{vi ? `Thợ báo (${report.kind}): ${report.details}. Nội dung này chưa được xác minh độc lập.` : `Worker report (${report.kind}): ${report.details}. This report has not been independently verified.`}</BodyText>)}
      {changes.map((change) => (
        <Fragment key={change.id}>
          <BodyText>{vi ? `${isFixtureBasis(change.basis) ? 'Thay đổi phạm vi thử nghiệm' : 'Thay đổi phạm vi'} ${change.sequence}: ${change.old_scope} (${change.old_amount_minor.toLocaleString('vi-VN')} ₫) → ${change.new_scope} (${change.new_amount_minor.toLocaleString('vi-VN')} ₫); chênh lệch ${(change.new_amount_minor - change.old_amount_minor).toLocaleString('vi-VN')} ₫. ${change.rationale}. ${decisionVi[change.decision]}.` : `${isFixtureBasis(change.basis) ? 'Fixture scope change' : 'Scope change'} ${change.sequence}: ${change.old_scope} (${change.old_amount_minor} VND) → ${change.new_scope} (${change.new_amount_minor} VND); difference ${change.new_amount_minor - change.old_amount_minor} VND. ${change.rationale}. Status: ${decisionVi[change.decision]}`}</BodyText>
          {isItemizedBasis(change.basis) ? <ItemizedTerms change={change} userId={userId} vi={vi} /> : null}
          {change.decision === 'pending' && (job.stage === 'working' || job.stage === 'paused' || (job.stage === 'arrived' && isItemizedBasis(change.basis))) ? (
            <>
              {canApproveScope(change) ? null : <BodyText>{vi ? 'Chưa có giá chính thức đã xác minh. Bạn vẫn có thể xem hoặc từ chối thay đổi phạm vi; chưa thể đồng ý.' : 'The official price has not been verified yet. You can review or reject this scope change, but approval is unavailable.'}</BodyText>}
              <ActionButton label={vi ? 'Đồng ý phạm vi' : 'Approve scope'} disabled={busy || !canApproveScope(change)} onPress={() => decideChange(change, 'approved')} />
              <ActionButton secondary label={vi ? 'Từ chối phạm vi' : 'Reject scope'} disabled={busy} onPress={() => decideChange(change, 'rejected')} />
            </>
          ) : null}
        </Fragment>
      ))}
      {((showSubmissionDecisions && job.stage === 'submitted') || canOpenCase) ? (
        <TextInput accessibilityLabel={vi ? 'Nội dung yêu cầu hỗ trợ' : 'Correction or support details'} value={reason} onChangeText={setReason}
          editable={!busy && !pendingCase} multiline maxLength={4000} />
      ) : null}
      {submissions.filter((submission) => showSubmissionDecisions && submission.decision === 'pending' && job.stage === 'submitted').map((submission) => (
        <Fragment key={submission.id}>
          <ActionButton label="Accept submitted work" disabled={busy} onPress={() => decide(submission, 'accepted')} />
          {job.terms?.revision_used ? null : <ActionButton secondary label="Request correction" disabled={busy} onPress={() => decide(submission, 'revision_requested')} />}
          <ActionButton secondary label="Open dispute" disabled={busy} onPress={() => decide(submission, 'disputed')} />
        </Fragment>
      ))}
      {canOpenCase ? (
        <ActionButton secondary label={vi ? pendingCase ? 'Thử gửi lại yêu cầu hỗ trợ' : 'Gửi yêu cầu hỗ trợ' : pendingCase ? 'Retry support case' : 'Open support case'} disabled={busy || !ready} onPress={aftercare} />
      ) : null}
      {unreadable ? vi ? <>
        <BodyText>Không đọc được bản nháp trên thiết bị. Hãy thử lại trước; xóa bản nháp sẽ xóa khóa gửi lại, nên cần kiểm tra trạng thái yêu cầu trước khi xóa.</BodyText>
        <ActionButton secondary label="Thử đọc lại bản nháp" onPress={() => { setMessage(null); retry(); }} />
        <ActionButton secondary label="Xóa bản nháp" onPress={discardSaved} />
      </> : <DraftRecovery onRetry={() => { setMessage(null); retry(); }} onDiscard={discardSaved} /> : null}
      {message ? <ErrorText>{message}</ErrorText> : null}
    </>
  );
}
