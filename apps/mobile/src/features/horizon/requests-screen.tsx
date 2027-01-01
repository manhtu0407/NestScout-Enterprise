import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { useMemo, useState } from 'react';
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { Chip, CustomerJobActivity, type CustomerActivity, type DispatchServiceId, type EscalationResolution, type EscalationStatus, Icon, type JobReview, OrderReference, PressScale, useGlassAccessibility, SwipeView } from '@/features/shared';
import { ArrivalPanel } from './arrival-panel';
import { ActiveCheckout, FinalCheckout } from './final-checkout';
import { FadeIn } from './earnings-motion';
import { JobPhotoHeader } from './job-photo-header';
import { LedgerRow } from './ledger-row';
import { BookingPanel, type DepositActions } from './booking-panel';
import { DepositComingSoon } from './deposit-coming-soon';
import type { BookingView, SettlementView } from './booking-views';
import type { ServiceCategoryId } from './service-catalog';
import { requestStateImages, serviceIconImage } from './sidebar-icon-assets';
import { useOnboardingTarget } from '@/features/onboarding';
import type { EmptyArtId } from './empty-art';
import { ScreenHeader, SupportEmpty } from './support-shell';
import { JobChangePanel, type JobChangesApi } from './job-change-panel';
import { evenFrames, fluidTrackStyle, useFluidTabs } from './fluid-tabs';
import { formatVisit, PreferredVisitPicker } from './preferred-visit-picker';
import { CancelRequestButton, RequestDispatchPanel } from './request-dispatch-panel';
import { SubmissionDecisionPanel, type SubmissionDecision } from './submission-decision-panel';
import { WorkerReviewPanel, type RequestWorker } from './worker-review-panel';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.requestsScreen;
const colors = horizonColors.requestsScreen;

export type RequestStage = 'waiting' | 'active' | 'done';

export type PhotoSource = { uri: string; headers: Readonly<Record<string, string>> };

export type ServiceRequest = {
  id: string;
  title: string;
  service: ServiceCategoryId;
  meta: string;
  status: string;
  stage: RequestStage;
  showCancel?: boolean;
  quoteCount?: number;
  unverifiedProposal?: boolean;
  awaitingScope?: boolean;
  awaitingResume?: boolean;
  step: number;
  nextAction: string;
  description: string;
  location?: string;
  createdLabel: string;
  orderReference?: string;
  photoCount?: number;
  photos?: readonly PhotoSource[];
  photoNote?: string;
  worker?: RequestWorker;
  preferredVisitAt?: string | null;
  pendingSubmission?: { id: string; evidence: string; jobVersion: number; reviewDueAt?: string | null; revisionUsed?: boolean };
  bookingHold?: { expiresAt: string; agreedAmountMinor: number; currency: 'VND' };
  booking?: BookingView;
  settlement?: SettlementView;
  closed?: 'cancelled';
  dispatch?: { canRetry: boolean; canCancel: boolean; assigned?: boolean; canReclassify?: boolean; canReassign?: boolean; reassignAt?: string | null; canEscalate?: boolean; escalateAt?: string | null; escalatedAt?: string | null; escalationStatus?: EscalationStatus | null; escalationResolution?: EscalationResolution | null; nextRetryAt?: string | null; retriesLeft?: number };
};

export const workflowSteps: readonly string[] = ['Đã gửi', 'Có báo giá', 'Chấp nhận', 'Ghép thợ', 'Thực hiện', 'Nghiệm thu'];

const tabs: readonly { stage: RequestStage; label: string; emptyArt: EmptyArtId; emptyTitle: string; emptyBody: string }[] = [
  { stage: 'waiting', label: 'Đang chờ', emptyArt: 'request', emptyTitle: 'Chưa có yêu cầu đang chờ', emptyBody: 'Nhờ Kael tạo yêu cầu để có báo giá.' },
  { stage: 'active', label: 'Đang làm', emptyArt: 'active', emptyTitle: 'Chưa có việc đang làm', emptyBody: 'Việc thợ đang làm sẽ hiện ở đây.' },
  { stage: 'done', label: 'Đã xong', emptyArt: 'done', emptyTitle: 'Chưa có việc hoàn tất', emptyBody: 'Việc đã xong sẽ được lưu ở đây.' },
];

const englishTabs: Readonly<Record<RequestStage, { label: string; emptyTitle: string; emptyBody: string }>> = {
  waiting: { label: 'Pending', emptyTitle: 'No pending requests', emptyBody: 'Ask Kael to create a request.' },
  active: { label: 'In progress', emptyTitle: 'No jobs in progress', emptyBody: 'Jobs being worked on will appear here.' },
  done: { label: 'Completed', emptyTitle: 'No completed jobs', emptyBody: 'Completed jobs will be saved here.' },
};

const englishWorkflowSteps = ['Submitted', 'Quoted', 'Accepted', 'Matched', 'In progress', 'Review'];

type Props = {
  loading?: boolean;
  showKael?: boolean;
  requests?: readonly ServiceRequest[];
  onBack: () => void;
  onViewQuotes?: () => void;
  onAskKael?: (request: ServiceRequest) => void;
  onSetPreferredVisit?: (request: ServiceRequest, at: Date | null) => Promise<void>;
  onDecideSubmission?: (request: ServiceRequest, decision: SubmissionDecision, reason: string | null) => Promise<void>;
  onToggleSaveWorker?: (worker: RequestWorker) => Promise<void>;
  onReviewWorker?: (worker: RequestWorker, review: JobReview) => Promise<void>;
  onRetryDispatch?: (request: ServiceRequest) => Promise<void | string>;
  onSetRequestService?: (request: ServiceRequest, serviceId: DispatchServiceId) => Promise<void>;
  onCancelRequest?: (request: ServiceRequest) => Promise<void>;
  onReassign?: (request: ServiceRequest) => Promise<void>;
  onEscalate?: (request: ServiceRequest) => Promise<void>;
  jobChanges?: { userId: string; api: JobChangesApi };
  deposit?: DepositActions;
  focusId?: string;
  bookingStatusUnavailable?: boolean;
  settlementStatusUnavailable?: boolean;
  financeFailed?: boolean;
  activity?: { userId: string; financeEnabled?: boolean; data: CustomerActivity; onRefresh: () => void };
};

function RequestCard({ loading, showKael, request, expanded, onToggle, onViewQuotes, onAskKael, onSetPreferredVisit, onDecideSubmission, onToggleSaveWorker, onReviewWorker, onRetryDispatch, onSetRequestService, onCancelRequest, onReassign, onEscalate, jobChanges, deposit, bookingStatusUnavailable, activity }: CardProps) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const photos = useMemo(() => (request.photos ?? []).map(photo => ({ uri: photo.uri, headers: { ...photo.headers } })), [request.photos]);
  const finished = request.step >= workflowSteps.length;
  const stepNumber = request.step + 1;
  const stepCount = workflowSteps.length;
  const cancelled = request.closed === 'cancelled';
  const caption = finished ? localize(`Đủ ${stepCount}/${stepCount} bước`, `${stepCount} of ${stepCount} steps complete`)
    : localize(`Bước ${stepNumber}/${stepCount} · ${workflowSteps[request.step]}`, `Step ${stepNumber} of ${stepCount} · ${englishWorkflowSteps[request.step]}`);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const submission = onDecideSubmission ? request.pendingSubmission : undefined;
  const needsYou = submission !== undefined || request.awaitingScope === true || request.awaitingResume === true || (Boolean(request.quoteCount) && !request.unverifiedProposal);
  const stateArt = cancelled ? 'cancelled' : finished ? 'done' : submission || (request.awaitingResume && !request.awaitingScope) ? 'inspect' : needsYou ? 'quote' : 'waiting';
  const canPickVisit = !bookingStatusUnavailable && request.stage === 'waiting' && !request.worker && !request.bookingHold && !request.booking && onSetPreferredVisit !== undefined;
  const visitLabel = request.worker ? localize('Lịch hẹn', 'Appointment') : localize('Mong muốn', 'Preferred time');
  const visitValue = request.preferredVisitAt
    ? request.worker ? formatVisit(request.preferredVisitAt) : localize(`${formatVisit(request.preferredVisitAt)} · chưa phải lịch hẹn đã xác nhận`, `${formatVisit(request.preferredVisitAt)} · appointment not yet confirmed`) : null;
  const status = request.unverifiedProposal ? localize(request.status, 'Price proposal is locked') : request.status;
  const nextAction = request.unverifiedProposal
    ? localize(request.nextAction, 'Turn on “Share data with Kael” in Settings › Privacy to accept this price.') : request.nextAction;
  return (
    <View style={styles.card}>
      {photos.length > 0 ? <JobPhotoHeader photos={photos} title={request.title} /> : null}
      <View style={styles.cardBody}>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${request.title}, ${request.meta}, ${status}`}
          disabled={loading}
          accessibilityState={{ expanded, busy: loading, disabled: loading }}
          onPress={onToggle}
          style={styles.cardTop}
        >
          <View style={styles.iconSlot}>
            <Image accessibilityIgnoresInvertColors testID="request-service-icon" source={serviceIconImage(request.service)} style={styles.serviceIcon} />
          </View>
          <View style={styles.cardCopy}>
            <Text numberOfLines={1} style={styles.cardTitle}>{request.title}</Text>
            <Text numberOfLines={1} style={styles.cardMeta}>{request.meta}</Text>
          </View>
          <View style={[styles.toggle, { transform: [{ rotate: expanded ? metrics.toggleOpenRotation : metrics.toggleClosedRotation }] }]}>
            <Icon name="chevron" size={metrics.toggleSize} color={colors.toggleIcon} strokeWidth={metrics.toggleStroke} />
          </View>
        </PressScale>
        <View style={styles.state}>
          <View style={[styles.stateIcon, needsYou && styles.stateIconCentered]}>
            <Image accessibilityIgnoresInvertColors testID={`request-state-${stateArt}`} source={requestStateImages[stateArt]} style={styles.stateArt} />
          </View>
          <View style={styles.stateCopy}>
            {needsYou ? <Text style={styles.stateLabel}>{localize('Việc của bạn', "Your next step")}</Text> : null}
            <Text style={styles.stateTitle}>{status}</Text>
            {finished ? activity?.financeEnabled && !expanded ? <Text style={styles.stateText}>{localize('Mở đơn để xem thanh toán và bảo hành.', 'Open to see payment and warranty.')}</Text> : null
              : needsYou ? null : <Text style={styles.stateText}>{nextAction}</Text>}
          </View>
          {request.quoteCount && request.unverifiedProposal ? <Chip label={localize('Đề xuất giá', 'Price proposal')} /> : null}
        </View>
        {loading ? request.showCancel && !cancelled ? <CancelRequestButton title={request.title} /> : null : <>
        {submission && onDecideSubmission ? expanded
        ? <SubmissionDecisionPanel key={submission.id} evidence={submission.evidence} reviewDueAt={submission.reviewDueAt} revisionUsed={submission.revisionUsed} onDecide={(decision, reason) => onDecideSubmission(request, decision, reason)} />
          : <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem kết quả và nghiệm thu ${request.title}`, "Review and approve work for " + (request.title))} onPress={onToggle} style={styles.action}>
            <Text style={styles.actionLabel}>{localize("Xem kết quả và nghiệm thu", "Review completed work")}</Text>
          </PressScale> : null}
      {request.awaitingScope && !expanded ? <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem báo giá mới của ${request.title}`, "Review the new price for " + (request.title))} onPress={onToggle} style={styles.action}>
        <Text style={styles.actionLabel}>{localize("Xem báo giá và quyết định", "Review the new price")}</Text>
      </PressScale> : null}
      {request.awaitingResume && !request.awaitingScope && !expanded ? <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem và đồng ý làm tiếp ${request.title}`, "Review and let work continue on " + (request.title))} onPress={onToggle} style={styles.action}>
        <Text style={styles.actionLabel}>{localize("Xem và đồng ý làm tiếp", "Review and let work continue")}</Text>
      </PressScale> : null}
        {request.quoteCount ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xem báo giá của ${request.title}`, "View quotes for " + (request.title))} onPress={() => onViewQuotes?.()} style={styles.action}>
            <Text style={styles.actionLabel}>{localize("Xem báo giá", "View quotes")}</Text>
          </PressScale>
        ) : null}
        {request.dispatch && !request.closed && onRetryDispatch && onCancelRequest ? (
          <RequestDispatchPanel
            title={request.title}
            canRetry={request.dispatch.canRetry}
            canCancel={request.dispatch.canCancel}
          assigned={request.dispatch.assigned === true}
            canReclassify={request.dispatch.canReclassify === true && onSetRequestService !== undefined}
            canReassign={request.dispatch.canReassign === true && onReassign !== undefined}
            reassignAt={request.dispatch.reassignAt ?? null}
            canEscalate={request.dispatch.canEscalate === true && onEscalate !== undefined}
            escalateAt={request.dispatch.escalateAt ?? null}
            escalatedAt={request.dispatch.escalatedAt ?? null}
            escalationStatus={request.dispatch.escalationStatus ?? null}
            escalationResolution={request.dispatch.escalationResolution ?? null}
            nextRetryAt={request.dispatch.nextRetryAt ?? null}
            retriesLeft={request.dispatch.retriesLeft ?? null}
            onRetry={() => onRetryDispatch(request)}
            onSetService={serviceId => onSetRequestService ? onSetRequestService(request, serviceId) : Promise.resolve()}
            onCancel={() => onCancelRequest(request)}
            onReassign={() => onReassign ? onReassign(request) : Promise.resolve()}
            onEscalate={() => onEscalate ? onEscalate(request) : Promise.resolve()}
          />
        ) : null}
        </>}
        {cancelled ? null : <View style={styles.progress}>
          <PressScale disabled={loading} accessibilityRole="button" accessibilityLabel={caption} accessibilityHint={localize('Xem đủ các bước', 'Show every step')} accessibilityState={{ expanded: stepsOpen, disabled: loading }} onPress={() => setStepsOpen(open => !open)} style={styles.progressToggle}>
            <View style={styles.segments}>
              {workflowSteps.map((label, index) => (
                <View key={label} style={[styles.segment, index < request.step && styles.segmentDone, index === request.step && styles.segmentCurrent]} />
              ))}
            </View>
            <View style={styles.captionRow}>
              <Text style={styles.caption}>{caption}</Text>
              <View style={{ transform: [{ rotate: stepsOpen ? metrics.toggleOpenRotation : metrics.toggleClosedRotation }] }}>
                <Icon name="chevron" size={metrics.stepChevronSize} color={colors.infoLabel} strokeWidth={metrics.toggleStroke} />
              </View>
            </View>
          </PressScale>
          {stepsOpen ? <FadeIn>
            {workflowSteps.map((label, index) => {
              const done = index < request.step;
              const current = index === request.step;
              const last = index === workflowSteps.length - 1;
              return (
                <View key={label} style={styles.timelineRow}>
                  <View style={styles.timelineRail}>
                    <View style={[styles.timelineDot, done && styles.timelineDotDone, current && styles.timelineDotCurrent]}>
                      {done ? <Icon name="check" size={metrics.timelineDotIcon} color={colors.timelineDoneIcon} strokeWidth={metrics.timelineDotStroke} /> : null}
                    </View>
                    {last ? null : <View style={[styles.timelineLine, done && styles.timelineLineDone]} />}
                  </View>
                  <Text style={[styles.timelineLabel, !done && !current && styles.timelineLabelPending, current && styles.timelineLabelCurrent]}>{localize(label, englishWorkflowSteps[index] ?? label)}</Text>
                </View>
              );
            })}
          </FadeIn> : null}
        </View>}
        {!loading && expanded ? (
          <View style={styles.detail}>
            <Text style={styles.detailTitle}>{localize("Thông tin yêu cầu", "Request details")}</Text>
            {request.orderReference ? <OrderReference reference={request.orderReference} language={language} /> : null}
            <View>
              {request.description.trim() === request.title ? null : <Info label={visitValue ? localize('Mô tả ban đầu', 'Original request') : localize("Mô tả", "Description")} value={request.description} />}
              {request.location ? <Info label={localize("Địa điểm", "Location")} value={request.location} /> : null}
              <Info label={localize("Gửi lúc", "Submitted at")} value={request.createdLabel} />
              {request.photoCount !== undefined ? <Info label={localize("Ảnh đính kèm", "Attached photos")} value={request.photoCount > 0 ? localize(`${request.photoCount} ảnh`, "Photos: " + (request.photoCount)) : localize('Không có', "None")} /> : null}
              {request.photoNote ? <Info label={localize('Kael thấy trong ảnh', 'What Kael saw')} value={request.photoNote} /> : null}
              {canPickVisit ? <LedgerRow label={visitLabel} value={visitValue ?? localize('Chưa chọn', 'Not chosen')} missing={visitValue === null}
                trailing={<PressScale accessibilityRole="button" accessibilityLabel={localize('Chọn thời gian mong muốn', 'Choose a preferred time')} accessibilityState={{ expanded: visitOpen }} hitSlop={metrics.blockGap} onPress={() => setVisitOpen(open => !open)}>
                  <Text style={styles.rowAction}>{visitOpen ? localize('Đóng', 'Close') : visitValue === null ? localize('Chọn', 'Choose') : localize('Đổi', 'Change')}</Text>
                </PressScale>} />
                : visitValue !== null ? <Info label={visitLabel} value={visitValue} /> : null}
            </View>
            {canPickVisit && visitOpen && onSetPreferredVisit ? <FadeIn><PreferredVisitPicker value={request.preferredVisitAt ?? null} onSave={at => onSetPreferredVisit(request, at)} /></FadeIn> : null}
            {request.booking || request.settlement ? (
              <View style={styles.detail}>
                <Text style={styles.detailTitle}>{localize("Đặt lịch và thanh toán", "Booking and payment")}</Text>
                <BookingPanel
                  booking={request.booking ?? null}
                  settlement={request.settlement ?? null}
                  deposit={deposit}
                />
              </View>
            ) : null}
            {!request.booking && request.bookingHold ? (
              <View style={styles.detail}>
                <Text style={styles.detailTitle}>{localize("Thợ đã đồng ý giữ lịch", "The professional agreed to hold the appointment")}</Text>
                <Info label={localize("Giá dịch vụ đã thỏa thuận", "Agreed service price")} value={`${request.bookingHold.agreedAmountMinor.toLocaleString('vi-VN')} ₫`} />
                <Info label={localize("Giữ chỗ đến", "Booking held until")} value={formatVisit(request.bookingHold.expiresAt)} />
                <Text style={styles.note}>{bookingStatusUnavailable ? localize('Đây không phải số tiền cọc. Chưa tải được trạng thái thanh toán; không tự chuyển tiền.', "This is not the deposit amount. The payment status is unavailable. Do not transfer money on your own.") : localize('Không phải số tiền cọc. Chưa có QR hoặc khoản thanh toán đã xác minh; không tự chuyển tiền.', "This is not the deposit amount. There is no business QR code or verified payment. Do not transfer money on your own.")}</Text>
              </View>
            ) : !request.booking && !request.settlement && !bookingStatusUnavailable && request.worker && !request.closed && request.stage !== 'done' ? (
              <View style={styles.detail}>
                <Text style={styles.detailTitle}>{localize("Đặt lịch và thanh toán", "Booking and payment")}</Text>
                <DepositComingSoon audience="customer" />
              </View>
            ) : null}
            {activity?.data.jobs.filter(job => job.request_id === request.id).map(job => <View key={job.id} style={styles.detail}>
              {job.stage !== 'assigned' && job.stage !== 'en_route' ? <ArrivalPanel key={activity.userId + job.id} jobId={job.id} userId={activity.userId} waiting={job.stage === 'arrived'} /> : null}
              {activity.financeEnabled && (job.stage === 'completed' ? <FinalCheckout key={activity.userId} userId={activity.userId} jobId={job.id} audience="customer"
                caseOpen={activity.data.cases.some(item => item.job_id === job.id && item.status === 'open')} />
                : <ActiveCheckout key={activity.userId} userId={activity.userId} jobId={job.id} />)}
              <Text style={styles.detailTitle}>{localize("Phạm vi và hỗ trợ công việc", "Job scope and support")}</Text>
              <CustomerJobActivity userId={activity.userId} job={job} showSubmissionDecisions={false} language="vi" onFailure={workflowMessage}
                submissions={activity.data.submissions.filter(item => item.job_id === job.id)}
                cases={activity.data.cases.filter(item => item.job_id === job.id)}
                changes={activity.data.changes.filter(item => item.job_id === job.id)}
                reports={activity.data.reports.filter(item => item.job_id === job.id)}
                pause={activity.data.pauses.find(item => item.job_id === job.id)} onRefresh={activity.onRefresh} />
            </View>)}
            {request.worker && onToggleSaveWorker && onReviewWorker ? (
              <WorkerReviewPanel worker={request.worker} finished={request.stage === 'done'} onToggleSave={onToggleSaveWorker} onReview={onReviewWorker} />
            ) : null}
            {request.worker && jobChanges && request.stage !== 'done' ? <JobChangePanel jobId={request.worker.jobId} userId={jobChanges.userId} counterpart="worker" api={jobChanges.api} started={request.worker.started} /> : null}
            {cancelled ? null : <Text style={styles.note}>{localize("Chấp nhận báo giá chưa thu tiền. Chỉ khoản đã xác minh mới được ghi nhận.", "Accepting the quote does not charge you. Only verified payments are recorded.")}</Text>}
          </View>
        ) : null}
        {onAskKael || (loading && showKael) ? <PressScale disabled={loading} accessibilityState={{ disabled: loading }} accessibilityRole="button" accessibilityLabel={localize(`Hỏi Kael về ${request.title}`, "Ask Kael about " + (request.title))} onPress={() => onAskKael?.(request)} style={[styles.action, styles.actionSecondary]}>
          <Text style={[styles.actionLabel, styles.actionSecondaryLabel]}>{localize("Hỏi Kael", "Ask Kael")}</Text>
        </PressScale> : null}
      </View>
    </View>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <LedgerRow label={label} value={value} />
  );
}

type CardProps = {
  loading: boolean;
  showKael: boolean;
  request: ServiceRequest;
  expanded: boolean;
  onToggle: () => void;
  onViewQuotes?: () => void;
  onAskKael?: (request: ServiceRequest) => void;
  onSetPreferredVisit?: (request: ServiceRequest, at: Date | null) => Promise<void>;
  onDecideSubmission?: (request: ServiceRequest, decision: SubmissionDecision, reason: string | null) => Promise<void>;
  onToggleSaveWorker?: (worker: RequestWorker) => Promise<void>;
  onReviewWorker?: (worker: RequestWorker, review: JobReview) => Promise<void>;
  onRetryDispatch?: (request: ServiceRequest) => Promise<void | string>;
  onSetRequestService?: (request: ServiceRequest, serviceId: DispatchServiceId) => Promise<void>;
  onCancelRequest?: (request: ServiceRequest) => Promise<void>;
  onReassign?: (request: ServiceRequest) => Promise<void>;
  onEscalate?: (request: ServiceRequest) => Promise<void>;
  jobChanges?: { userId: string; api: JobChangesApi };
  deposit?: DepositActions;
  bookingStatusUnavailable?: boolean;
  activity?: { userId: string; financeEnabled?: boolean; data: CustomerActivity; onRefresh: () => void };
};

export function RequestsScreen({ loading = false, showKael = false, requests = [], onBack, onViewQuotes, onAskKael, onSetPreferredVisit, onDecideSubmission, onToggleSaveWorker, onReviewWorker, onRetryDispatch, onSetRequestService, onCancelRequest, onReassign, onEscalate, jobChanges, deposit, focusId, bookingStatusUnavailable, settlementStatusUnavailable, activity, financeFailed }: Props) {
  const localize = useLocalizedCopy();
  const focused = requests.find(request => request.id === focusId);
  const [expandedIds, setExpandedIds] = useState<readonly string[]>(focused ? [focused.id] : []);
  const { reduceMotion } = useGlassAccessibility();
  const [index, setIndex] = useState(() => Math.max(0, tabs.findIndex(tab => tab.stage === focused?.stage)));
  const [trackWidth, setTrackWidth] = useState(0);
  const frames = useMemo(() => evenFrames(trackWidth, metrics.tabsPadding, tabs.length), [trackWidth]);
  const fluid = useFluidTabs({ frames, index, onChange: setIndex, draggable: true, reduceMotion });

  const pending = loading && requests.length === 0;
  const current = tabs[index] ?? tabs[0];
  const visible = requests.filter(request => request.stage === current?.stage).sort((a, b) => Number(b === focused) - Number(a === focused));
  const tabsTarget = useOnboardingTarget('requests-tabs');
  const handleLayout = (event: LayoutChangeEvent) => setTrackWidth(event.nativeEvent.layout.width);

  return (
    <SwipeView style={styles.root} onSwipeRight={onBack}>
      <ScreenHeader title={localize("Yêu cầu của tôi", "My requests")} onBack={onBack} />
      <View style={styles.headerGap} />
      <View {...tabsTarget} {...fluid.panHandlers} accessibilityRole="tablist" onLayout={handleLayout} style={[styles.tabs, fluidTrackStyle]}>
        {fluid.placed && (
          <Animated.View
            pointerEvents="none"
            style={[styles.indicator, { left: fluid.left, width: fluid.width, transform: [{ scale: fluid.scale }] }]}
          />
        )}
        {tabs.map((tab, tabIndex) => {
          const count = pending ? '…' : requests.filter(request => request.stage === tab.stage).length;
          const selected = tabIndex === index;
          const lit = tabIndex === fluid.activeIndex;
          return (
            <View key={tab.stage} onStartShouldSetResponderCapture={() => fluid.touch(tabIndex)} style={styles.tabSlot}>
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel={`${localize(tab.label, englishTabs[tab.stage].label)}, ${count}`}
                accessibilityState={{ selected }}
                onPress={() => setIndex(tabIndex)}
                onPressIn={fluid.pressIn}
                onPressOut={fluid.pressOut}
                style={styles.tab}
              >
                <Text style={[styles.tabLabel, lit && styles.tabLabelActive]}>{localize(tab.label, englishTabs[tab.stage].label)}</Text>
                <Text style={[styles.tabLabel, lit && styles.tabLabelActive]}>{count}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      <SwipeView testID="requests-pages" style={styles.list} onSwipeLeft={index < tabs.length - 1 ? () => setIndex(index + 1) : undefined} onSwipeRight={index > 0 ? () => setIndex(index - 1) : undefined}>
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
        {bookingStatusUnavailable ? <Text accessibilityLiveRegion="polite" style={styles.note}>{localize("Chưa tải được trạng thái đặt lịch. Kiểm tra kết nối rồi thử lại.", "Could not load the booking status. Check your connection, then reopen this section.")}</Text> : null}
        {settlementStatusUnavailable ? <Text accessibilityLiveRegion="polite" style={styles.note}>{localize("Chưa tải được trạng thái quyết toán. Kiểm tra kết nối rồi thử lại.", "Could not load the settlement status. Check your connection, then reopen this section.")}</Text> : null}
        {financeFailed ? <Text accessibilityLiveRegion="polite" style={styles.note}>{localize("Không xác minh được quyền tài chính. Mở lại mục này để thử lại.", "Could not verify finance access. Reopen this section to try again.")}</Text> : null}
        {pending ? (
          <View accessibilityRole="progressbar" accessibilityLabel={localize('Đang tải yêu cầu', 'Loading requests')} style={styles.placeholders}>
            {[0, 1].map(index => <View key={index} style={[styles.card, styles.cardBody]}>
              <View style={styles.cardTop}>
                <View style={styles.toggle} />
                <View style={styles.cardCopy}>
                  <View style={[styles.line, styles.shortLine]} />
                  <View style={styles.line} />
                </View>
              </View>
              <View style={[styles.line, styles.shortLine]} />
              <View style={styles.line} />
              <View style={styles.line} />
              <View style={styles.progressToggle} />
              <View style={[styles.action, styles.actionSecondary]} />
            </View>)}
          </View>
        ) : visible.length > 0 ? (
          visible.map(request => (
            <RequestCard
              key={request.id}
              request={request}
              loading={loading}
              showKael={showKael}
              expanded={expandedIds.includes(request.id)}
              onToggle={() => setExpandedIds(current => (current.includes(request.id) ? current.filter(id => id !== request.id) : [...current, request.id]))}
              onViewQuotes={onViewQuotes}
              onAskKael={onAskKael}
              onSetPreferredVisit={onSetPreferredVisit}
              onDecideSubmission={onDecideSubmission}
              onToggleSaveWorker={onToggleSaveWorker}
              onReviewWorker={onReviewWorker}
              onRetryDispatch={onRetryDispatch}
              onSetRequestService={onSetRequestService}
              onCancelRequest={onCancelRequest}
              onReassign={onReassign}
              onEscalate={onEscalate}
              jobChanges={jobChanges}
              deposit={deposit}
              bookingStatusUnavailable={bookingStatusUnavailable}
              activity={activity}
            />
          ))
        ) : (
          current ? <SupportEmpty art={current.emptyArt} title={localize(current.emptyTitle, englishTabs[current.stage].emptyTitle)} body={localize(current.emptyBody, englishTabs[current.stage].emptyBody)} /> : null
        )}
      </ScrollView>
      </SwipeView>
    </SwipeView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: metrics.paddingHorizontal },
  headerGap: { height: metrics.titleMarginBottom },
  tabs: { flexDirection: 'row', padding: metrics.tabsPadding, borderRadius: metrics.tabsRadius, backgroundColor: colors.tabsFill },
  indicator: {
    position: 'absolute',
    top: metrics.tabsPadding,
    bottom: metrics.tabsPadding,
    borderRadius: metrics.tabRadius,
    backgroundColor: colors.indicator,
    boxShadow: colors.indicatorShadow,
  },
  tabSlot: { flex: 1 },
  tab: { minHeight: metrics.tabHeight, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.tabGap },
  tabLabel: { color: colors.tabText, fontSize: metrics.tabFontSize, fontWeight: metrics.tabFontWeight },
  tabLabelActive: { color: colors.tabTextActive },
  list: { flex: 1 },
  listContent: { gap: metrics.listGap, paddingTop: metrics.listPaddingTop, paddingBottom: metrics.listPaddingBottom },
  placeholders: { gap: metrics.listGap },
  line: { height: metrics.tabFontSize, borderRadius: metrics.tabFontSize, backgroundColor: colors.toggleFill },
  shortLine: { marginRight: metrics.stateArtSize },
  card: { overflow: 'hidden', borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill },
  cardBody: { padding: metrics.cardPadding, gap: metrics.cardGap },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: metrics.cardGap },
  toggle: { width: metrics.toggleHitSize, height: metrics.toggleHitSize, alignItems: 'center', justifyContent: 'center', borderRadius: metrics.toggleHitSize, backgroundColor: colors.toggleFill },
  state: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.cardGap, marginTop: metrics.stateInset },
  stateIcon: { width: metrics.tileSize, height: metrics.stateLineHeight, alignItems: 'center', justifyContent: 'center' },
  stateIconCentered: { alignSelf: 'center' },
  stateArt: { width: metrics.stateArtSize, height: metrics.stateArtSize },
  stateCopy: { flex: 1, minWidth: 0, gap: metrics.stateGap },
  stateLabel: { color: colors.nextAccent, fontSize: metrics.stateLabelSize, fontWeight: metrics.detailTitleWeight },
  stateTitle: { color: horizonColors.text, fontSize: metrics.stateTitleSize, lineHeight: metrics.stateLineHeight, fontWeight: metrics.cardTitleWeight },
  stateText: { color: horizonColors.muted, fontSize: metrics.stateTextSize, lineHeight: metrics.stateTextLineHeight },
  progress: { gap: metrics.cardGap, marginTop: metrics.stateInset },
  progressToggle: { minHeight: metrics.actionHeight, justifyContent: 'center', gap: metrics.blockGap },
  segments: { flexDirection: 'row', gap: metrics.stepSegmentGap },
  segment: { flex: 1, height: metrics.stepSegmentHeight, borderRadius: metrics.stepSegmentRadius, backgroundColor: colors.stepTrack },
  segmentDone: { backgroundColor: colors.stepFill },
  segmentCurrent: { backgroundColor: colors.timelineCurrent },
  captionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  caption: { color: colors.stepCaption, fontSize: metrics.stepCaptionSize, fontWeight: metrics.stepCaptionWeight },
  rowAction: { color: horizonColors.text, fontSize: metrics.infoValueSize, fontWeight: metrics.detailTitleWeight },
  detail: { gap: metrics.infoGap },
  detailTitle: { color: colors.infoLabel, fontSize: metrics.detailTitleSize, fontWeight: metrics.detailTitleWeight },
  timelineRow: { flexDirection: 'row', gap: metrics.timelineGap, minHeight: metrics.timelineRowMinHeight },
  timelineRail: { alignItems: 'center', width: metrics.timelineDot },
  timelineDot: { width: metrics.timelineDot, height: metrics.timelineDot, borderRadius: metrics.timelineDot, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.timelinePending },
  timelineDotDone: { backgroundColor: colors.timelineDone },
  timelineDotCurrent: { backgroundColor: colors.timelineCurrent },
  timelineLine: { flex: 1, width: metrics.timelineLine, backgroundColor: colors.timelineLine },
  timelineLineDone: { backgroundColor: colors.timelineDone },
  timelineLabel: { color: horizonColors.text, fontSize: metrics.timelineLabelSize, fontWeight: metrics.timelineLabelWeight, lineHeight: metrics.timelineDot },
  timelineLabelPending: { color: colors.timelinePendingText },
  timelineLabelCurrent: { fontWeight: metrics.detailTitleWeight },
  note: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.noteLineHeight },
  action: { minHeight: metrics.actionHeight, borderRadius: metrics.actionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.actionFill },
  actionSecondary: { backgroundColor: colors.actionSecondaryFill },
  actionLabel: { color: colors.actionLabel, fontSize: metrics.actionSize, fontWeight: metrics.actionWeight },
  actionSecondaryLabel: { color: colors.actionSecondaryLabel },
  iconSlot: {
    width: metrics.tileSize,
    height: metrics.tileSize,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceIcon: { width: metrics.serviceIconSize, height: metrics.serviceIconSize },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { color: horizonColors.text, fontSize: metrics.cardTitleSize, fontWeight: metrics.cardTitleWeight },
  cardMeta: { color: horizonColors.muted, fontSize: metrics.metaSize, marginTop: metrics.metaGap },
});
