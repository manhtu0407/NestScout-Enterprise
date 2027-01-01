import type { CustomerActivity, CustomerBookingHold, CustomerBookingStatus, CustomerSettlementStatus, CustomerJob, CustomerNotification, DispatchSummary, EscalationResolution, EscalationStatus, IconName, JobWorkerCard, NotificationKind, SavedWorkerRecord, ServiceQuote, ServiceRequest as RequestRecord } from '@/features/shared';
import { canApproveScope, isStaffBasis, shortTitle } from '@/features/shared';
import type { Language } from '@/lib/preferences';

import { toBookingView, toSettlementView } from './booking-views';
import type { NotificationItem, QuoteItem, QuoteStatus, SavedWorker } from './content';
import { clockLabel } from './dispatch-copy';
import { workflowSteps, type PhotoSource, type RequestStage, type ServiceRequest } from './requests-screen';
import { categoryOfService, type ServiceCategoryId } from './service-catalog';

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;
const maxTitleLength = 48;

export function workStarted(stage: string): boolean {
  return stage === 'working' || stage === 'submitted';
}

export type RequestProgress = {
  step: number;
  stage: RequestStage;
  status: string;
  nextAction: string;
  quoteCount: number;
  unverifiedProposal?: boolean;
  closed?: 'cancelled';
  dispatch?: { canRetry: boolean; canCancel: boolean; canReclassify?: boolean; canReassign?: boolean; reassignAt?: string | null; canEscalate?: boolean; escalateAt?: string | null; escalatedAt?: string | null; escalationStatus?: EscalationStatus | null; escalationResolution?: EscalationResolution | null; nextRetryAt?: string | null; retriesLeft?: number };
};

const jobStatus: Record<string, { status: string; nextAction: string }> = {
  assigned: { status: 'Đã có thợ nhận việc', nextAction: 'Thợ sẽ di chuyển tới chỗ bạn theo giờ hẹn.' },
  en_route: { status: 'Thợ đang trên đường tới', nextAction: 'Chờ thợ đến nơi.' },
  arrived: { status: 'Thợ đã đến nơi', nextAction: 'Thợ sắp bắt đầu công việc.' },
  working: { status: 'Đang thực hiện', nextAction: 'Thợ đang làm việc.' },
  paused: { status: 'Công việc đang tạm dừng', nextAction: 'Khi thợ xin làm tiếp, mở chi tiết rồi bấm Đồng ý làm tiếp.' },
  submitted: { status: 'Chờ bạn nghiệm thu', nextAction: 'Xem kết quả thợ gửi và quyết định nghiệm thu.' },
  completed: { status: 'Đã hoàn tất', nextAction: 'Công việc đã hoàn tất.' },
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function englishAgo(count: number, unit: 'minute' | 'hour' | 'day'): string {
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

const englishDate = new Intl.DateTimeFormat('en-GB');

export function relativeTimeLabel(iso: string, now: Date, language: Language = 'vi'): string {
  const then = new Date(iso);
  const elapsed = now.getTime() - then.getTime();
  if (Number.isNaN(elapsed)) return '';
  if (language === 'en') {
    if (elapsed < minuteMs) return 'Just now';
    if (elapsed < hourMs) return englishAgo(Math.floor(elapsed / minuteMs), 'minute');
    if (elapsed < dayMs) return englishAgo(Math.floor(elapsed / hourMs), 'hour');
    if (elapsed < 2 * dayMs) return 'yesterday';
    if (elapsed < 7 * dayMs) return englishAgo(Math.floor(elapsed / dayMs), 'day');
    return englishDate.format(then);
  }
  if (elapsed < minuteMs) return 'Vừa xong';
  if (elapsed < hourMs) return `${Math.floor(elapsed / minuteMs)} phút trước`;
  if (elapsed < dayMs) return `${Math.floor(elapsed / hourMs)} giờ trước`;
  if (elapsed < 2 * dayMs) return 'Hôm qua';
  if (elapsed < 7 * dayMs) return `${Math.floor(elapsed / dayMs)} ngày trước`;
  return `${pad(then.getDate())}/${pad(then.getMonth() + 1)}/${then.getFullYear()}`;
}

export function requestTitle(description: string): string {
  const firstLine = description.split('\n').map(line => line.trim()).find(line => line.length > 0) ?? '';
  return shortTitle(firstLine, maxTitleLength);
}

const serviceCategoryKeywords: readonly { pattern: RegExp; category: ServiceCategoryId }[] = [
  { pattern: /máy lạnh|điều hòa|điều hoà|dàn lạnh|dàn nóng/i, category: 'aircon' },
  { pattern: /điện|bóng đèn|ổ cắm|công tắc|bình nóng lạnh|bình nước nóng/i, category: 'electric' },
  { pattern: /nước|vòi|ống|bồn|toilet|bồn cầu/i, category: 'plumbing' },
  { pattern: /sofa|ghế|nệm/i, category: 'sofa-cleaning' },
  { pattern: /vệ sinh|dọn|lau/i, category: 'house-cleaning' },
  { pattern: /sơn|chống thấm|lắp|sửa|thay|khoá|khóa/i, category: 'minor-repair' },
];

export function requestServiceCategory(description: string): ServiceCategoryId {
  return serviceCategoryKeywords.find(entry => entry.pattern.test(description))?.category ?? 'other';
}

function isExpired(quote: ServiceQuote, now: Date): boolean {
  return quote.accepted_at === null && quote.rejected_at === null && new Date(quote.expires_at).getTime() <= now.getTime();
}

function latestQuote(quotes: readonly ServiceQuote[]): ServiceQuote | undefined {
  return quotes.reduce<ServiceQuote | undefined>((latest, quote) => (!latest || quote.version > latest.version ? quote : latest), undefined);
}

function stageFor(step: number): RequestStage {
  if (step >= workflowSteps.length) return 'done';
  return step >= 4 ? 'active' : 'waiting';
}

function dispatchProgress(summary: DispatchSummary | undefined): Pick<RequestProgress, 'status' | 'nextAction'> {
  const retryHint = summary?.canRetry ? 'Bạn có thể mời thợ lại hoặc hủy yêu cầu.'
    : summary && summary.retriesLeft === 0 ? 'Đã hết lượt mời lại. Bạn có thể hủy yêu cầu.'
    : summary?.nextRetryAt ? `Bạn có thể mời thợ lại sau ${clockLabel(summary.nextRetryAt)} hoặc hủy yêu cầu.`
    : 'Bạn có thể mời thợ lại sau ít phút hoặc hủy yêu cầu.';
  switch (summary?.state) {
    case 'searching':
      return {
        status: `Đã mời ${summary.openInvites} thợ`,
        nextAction: summary.earliestExpiry === null ? 'Chờ thợ nhận việc.' : `Chờ thợ nhận việc. Lời mời hết hạn lúc ${clockLabel(summary.earliestExpiry)}.`,
      };
    case 'no_match':
      return { status: 'Chưa có thợ phù hợp', nextAction: `Chưa có thợ phù hợp với yêu cầu này. ${retryHint}` };
    case 'exhausted':
      return { status: 'Chưa có thợ nhận việc', nextAction: `Các thợ được mời chưa nhận việc. ${retryHint}` };
    case 'recovering':
      return { status: 'Đang cập nhật lời mời', nextAction: 'Lời mời trước đã hết hạn và hệ thống đang cập nhật. Bạn có thể hủy yêu cầu.' };
    case 'needs_service':
      return { status: 'Cần chọn loại dịch vụ', nextAction: 'Chọn loại dịch vụ để hệ thống mời thợ phù hợp. Bạn cũng có thể hủy yêu cầu.' };
    case 'not_dispatched':
      return { status: 'Chưa chuyển cho thợ', nextAction: 'Yêu cầu chưa được gửi tới thợ nào. Bạn có thể hủy yêu cầu.' };
    default:
      return { status: 'Đang ghép thợ', nextAction: 'Chờ thợ nhận việc. Bạn đã chấp nhận báo giá.' };
  }
}

export function deriveRequestProgress(quotes: readonly ServiceQuote[], job: CustomerJob | undefined, now: Date, summary?: DispatchSummary, serviceId?: string | null): RequestProgress {
  if (job) {
    const copy = jobStatus[job.stage] ?? { status: 'Đang xử lý', nextAction: 'Hệ thống đang cập nhật tiến trình.' };
    const step = job.stage === 'completed' ? workflowSteps.length : job.stage === 'submitted' ? 5 : 4;
    const recoverable = summary !== undefined && summary.state === 'assigned'
      && (summary.canCancel || summary.canReassign || summary.reassignAt !== null || summary.canEscalate || summary.escalateAt !== null || summary.escalatedAt !== null);
    const dispatch = recoverable ? {
      canRetry: false, canCancel: summary.canCancel, ...(summary.canCancel ? { assigned: true } : {}), canReassign: summary.canReassign, reassignAt: summary.reassignAt,
      canEscalate: summary.canEscalate, escalateAt: summary.escalateAt, escalatedAt: summary.escalatedAt,
      escalationStatus: summary.escalationStatus, escalationResolution: summary.escalationResolution,
    } : undefined;
    return { step, stage: stageFor(step), quoteCount: 0, ...(dispatch ? { dispatch } : {}), ...copy };
  }
  if (summary?.state === 'cancelled') {
    return { step: 0, stage: 'done', quoteCount: 0, closed: 'cancelled', status: 'Đã hủy yêu cầu', nextAction: 'Bạn đã hủy yêu cầu này. Hỏi Kael để tạo yêu cầu mới.' };
  }
  const dispatch = summary ? { canRetry: summary.canRetry, canCancel: summary.canCancel, canReclassify: summary.canReclassify, canReassign: summary.canReassign, reassignAt: summary.reassignAt, nextRetryAt: summary.nextRetryAt, retriesLeft: summary.retriesLeft } : undefined;
  if (quotes.some(quote => quote.accepted_at !== null)) {
    return { step: 3, stage: 'waiting', quoteCount: 0, dispatch, ...dispatchProgress(summary) };
  }
  const latest = latestQuote(quotes);
  if (!latest && serviceId === 'other') return { step: 0, stage: 'waiting', quoteCount: 0, dispatch, status: 'Đang chờ báo giá', nextAction: 'Nhân viên NestScout sẽ báo giá trong mục Báo giá. Khi bạn đồng ý giá, hệ thống mới tìm thợ. Lịch còn cần thợ xác nhận.' };
  if (!latest) return { step: 0, stage: 'waiting', quoteCount: 0, dispatch, status: 'Đang chờ báo giá', nextAction: 'Chưa có báo giá nào. Hãy nhờ Kael đề xuất giá; việc Kael chưa có giá thì nhân viên NestScout báo giá. Bạn chấp nhận giá rồi hệ thống mới tìm thợ.' };
  const fromStaff = isStaffBasis(latest.basis);
  if (latest.rejected_at !== null) return { step: 1, stage: 'waiting', quoteCount: 0, dispatch, status: 'Bạn đã từ chối báo giá', nextAction: fromStaff ? 'Yêu cầu đã chuyển lại cho nhân viên NestScout xem lại giá. Không cần nữa thì hủy yêu cầu.' : 'Muốn có giá khác, hãy nhờ Kael báo giá lại. Không cần nữa thì hủy yêu cầu.' };
  if (isExpired(latest, now)) return { step: 1, stage: 'waiting', quoteCount: 0, dispatch, status: 'Báo giá đã hết hạn', nextAction: fromStaff ? 'Yêu cầu đã chuyển lại cho nhân viên NestScout báo giá mới. Không cần nữa thì hủy yêu cầu.' : 'Hãy nhờ Kael báo giá lại rồi xem và quyết định.' };
  if (latest.basis === 'kael_evidence' && latest.productionPriceVerified !== true) {
    return { step: 0, stage: 'waiting', quoteCount: 1, dispatch, unverifiedProposal: true,
      status: 'Đề xuất giá đang tạm khoá', nextAction: 'Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư để chấp nhận giá này.' };
  }
  return { step: 1, stage: 'waiting', quoteCount: 1, dispatch, status: 'Có báo giá mới', nextAction: 'Xem báo giá và quyết định. Bạn chấp nhận giá rồi hệ thống mới tìm thợ.' };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

type Records = {
  requests: readonly RequestRecord[];
  quotes: readonly ServiceQuote[];
  activity: CustomerActivity;
  holds?: readonly CustomerBookingHold[];
  bookings?: readonly CustomerBookingStatus[];
  settlements?: readonly CustomerSettlementStatus[];
  workers?: readonly JobWorkerCard[];
  photos?: ReadonlyMap<string, readonly PhotoSource[]>;
  dispatch?: ReadonlyMap<string, DispatchSummary>;
};

export function progressByRequest({ requests, quotes, activity, dispatch, holds }: Records, now: Date): Map<string, RequestProgress> {
  const quotesByRequest = groupBy(quotes, quote => quote.request_id);
  const jobByRequest = new Map(activity.jobs.map(job => [job.request_id, job]));
  const holdByRequest = new Map((holds ?? []).map(hold => [hold.request_id, hold]));
  return new Map(requests.map(request => {
    const hold = holdByRequest.get(request.id);
    const job = jobByRequest.get(request.id);
    if (hold && !job && Date.parse(hold.expires_at) > now.getTime()) {
      return [request.id, {
        step: 3, stage: 'waiting', quoteCount: 0,
        status: 'Thợ đã đồng ý giữ lịch',
        nextAction: 'Đơn chưa xác nhận. Chờ Kael hiển thị điều kiện cọc đã xác minh; đừng chuyển khoản theo hướng dẫn ngoài app.',
        dispatch: { canRetry: false, canCancel: true },
      } satisfies RequestProgress] as const;
    }
    return [request.id, deriveRequestProgress(quotesByRequest.get(request.id) ?? [], job, now, dispatch?.get(request.id), request.service_id)] as const;
  }));
}

const pendingScopeProgress = { status: 'Thợ gửi báo giá mới', nextAction: 'Mở yêu cầu để xem tiền công, vật tư và quyết định.', awaitingScope: true };

function pendingScopeFor(activity: Records['activity'], requestId: string): typeof pendingScopeProgress | undefined {
  const job = activity.jobs.find(item => item.request_id === requestId && ['arrived', 'working', 'paused'].includes(item.stage));
  return job && activity.changes.some(change => change.job_id === job.id && change.decision === 'pending' && canApproveScope(change)) ? pendingScopeProgress : undefined;
}

const pendingResumeProgress = { status: 'Thợ xin làm tiếp', nextAction: 'Mở chi tiết rồi bấm Đồng ý làm tiếp để thợ tiếp tục.', awaitingResume: true };

function pendingResumeFor(activity: Records['activity'], jobId: string | undefined): typeof pendingResumeProgress | undefined {
  return activity.pauses.some(pause => pause.job_id === jobId && pause.resume_requested) ? pendingResumeProgress : undefined;
}

function pendingSubmissionFor(activity: Records['activity'], requestId: string): ServiceRequest['pendingSubmission'] {
  const job = activity.jobs.find(item => item.request_id === requestId && item.stage === 'submitted');
  const submission = job ? activity.submissions.find(item => item.job_id === job.id && item.decision === 'pending') : undefined;
  return job && submission ? { id: submission.id, evidence: submission.evidence, jobVersion: job.version,
    ...(job.terms ? { reviewDueAt: job.terms.review_due_at, revisionUsed: job.terms.revision_used } : {}) } : undefined;
}

export function toRequestViews(records: Records, now: Date, language: Language = 'vi'): ServiceRequest[] {
  const progress = progressByRequest(records, now);
  const workerByRequest = new Map((records.workers ?? []).map(card => [card.request_id, card]));
  const holdByRequest = new Map((records.holds ?? []).filter(hold => Date.parse(hold.expires_at) > now.getTime()).map(hold => [hold.request_id, hold]));
  const bookingByRequest = new Map((records.bookings ?? []).map(booking => [booking.request_id, booking]));
  const settlementByJob = new Map((records.settlements ?? []).map(settlement => [settlement.job_id, settlement]));
  return records.requests.map(request => {
    const current = progress.get(request.id) as RequestProgress;
    const sent = relativeTimeLabel(request.created_at, now, language);
    const card = workerByRequest.get(request.id);
    const hold = holdByRequest.get(request.id);
    const job = records.activity.jobs.find(item => item.request_id === request.id);
    const booking = bookingByRequest.get(request.id);
    const settlement = job ? settlementByJob.get(job.id) : undefined;
    return {
      id: request.id,
      title: requestTitle(request.description),
      service: categoryOfService(request.service_id) ?? requestServiceCategory(request.description),
      meta: language === 'en' ? `Sent ${sent.toLocaleLowerCase('en')}` : `Gửi ${sent.toLocaleLowerCase('vi-VN')}`,
      status: current.status,
      stage: current.stage,
      quoteCount: current.quoteCount > 0 ? current.quoteCount : undefined,
      ...(current.unverifiedProposal ? { unverifiedProposal: true } : {}),
      step: current.step,
      nextAction: current.nextAction,
      closed: current.closed,
      dispatch: current.dispatch,
      description: request.description,
      location: request.location || undefined,
      photoCount: records.photos ? (records.photos.get(request.id)?.length ?? 0) : undefined,
      photos: records.photos ? (records.photos.get(request.id) ?? []) : undefined,
      ...(request.photo_note ? { photoNote: request.photo_note } : {}),
      createdLabel: sent,
      ...(request.order_reference ? { orderReference: request.order_reference } : {}),
      preferredVisitAt: request.preferred_visit_at ?? null,
      worker: card ? { jobId: card.job_id, profileId: card.profile_id, name: card.display_name, saved: card.saved, rating: card.review_rating, listed: card.listed, ...(job && (workStarted(job.stage) || records.activity.pauses.some(pause => pause.job_id === job.id && pause.started)) ? { started: true } : {}) } : undefined,
      ...pendingResumeFor(records.activity, job?.id),
      ...pendingScopeFor(records.activity, request.id),
      pendingSubmission: pendingSubmissionFor(records.activity, request.id),
      ...(booking ? { booking: toBookingView(booking, now) } : hold && !job
        ? { bookingHold: { expiresAt: hold.expires_at, agreedAmountMinor: hold.amount_minor, currency: hold.currency } } : {}),
      ...(settlement ? { settlement: toSettlementView(settlement) } : {}),
    };
  });
}

function expiryLabel(quote: ServiceQuote, status: QuoteStatus, superseded: ServiceQuote | undefined, expired: boolean, now: Date, language: Language): string {
  const english = language === 'en';
  if (status === 'accepted') return english ? 'Accepted' : 'Đã chấp nhận';
  if (status === 'rejected') return english ? 'Declined' : 'Đã từ chối';
  if (superseded) return english ? `Replaced by version ${superseded.version}` : `Đã được thay bằng phiên bản ${superseded.version}`;
  if (expired) return english ? 'Expired' : 'Đã hết hạn';
  const expires = new Date(quote.expires_at);
  const clock = `${pad(expires.getHours())}:${pad(expires.getMinutes())}`;
  const sameDay = expires.toDateString() === now.toDateString();
  const nextDay = expires.toDateString() === new Date(now.getTime() + dayMs).toDateString();
  if (english) return `Valid until ${clock} ${sameDay ? 'today' : nextDay ? 'tomorrow' : englishDate.format(expires)}`;
  if (sameDay) return `Hiệu lực đến ${clock} hôm nay`;
  if (nextDay) return `Hiệu lực đến ${clock} ngày mai`;
  return `Hiệu lực đến ${clock} ${pad(expires.getDate())}/${pad(expires.getMonth() + 1)}`;
}

export function toQuoteItems(requests: readonly RequestRecord[], quotes: readonly ServiceQuote[], now: Date, language: Language = 'vi'): QuoteItem[] {
  const requestById = new Map(requests.map(request => [request.id, request]));
  const quotesByRequest = groupBy(quotes, quote => quote.request_id);
  const moment = (quote: ServiceQuote) => Date.parse(quote.accepted_at ?? quote.rejected_at ?? quote.expires_at);
  return [...quotes].sort((first, second) => moment(second) - moment(first)).flatMap(quote => {
    const request = requestById.get(quote.request_id);
    if (!request) return [];
    const status: QuoteStatus = quote.accepted_at !== null ? 'accepted' : quote.rejected_at !== null ? 'rejected' : 'pending';
    const latest = latestQuote(quotesByRequest.get(quote.request_id) ?? []);
    const superseded = latest && latest.version > quote.version ? latest : undefined;
    const expired = isExpired(quote, now);
    return [{
      id: quote.id,
      requestId: quote.request_id,
      requestTitle: requestTitle(request.description),
      version: quote.version,
      scope: quote.scope,
      amountMinor: quote.amount_minor,
      currency: quote.currency,
      expiresLabel: expiryLabel(quote, status, superseded, expired, now, language),
      expired,
      basis: quote.basis,
      productionPriceVerified: quote.productionPriceVerified === true,
      status,
      time: relativeTimeLabel(request.created_at, now, language),
    }];
  });
}

export function countActionableQuotes(requests: readonly RequestRecord[], quotes: readonly ServiceQuote[], now: Date): number {
  const requestIds = new Set(requests.map(request => request.id));
  const latestByRequest = new Map<string, ServiceQuote>();
  for (const quote of quotes) {
    const current = latestByRequest.get(quote.request_id);
    if (requestIds.has(quote.request_id) && (!current || quote.version > current.version)) latestByRequest.set(quote.request_id, quote);
  }
  return [...latestByRequest.values()].filter(quote => quote.accepted_at === null && quote.rejected_at === null && !isExpired(quote, now)).length;
}

const notificationIcons: Record<NotificationKind, IconName> = {
  quote_received: 'receipt',
  job_assigned: 'briefcase',
  job_progress: 'clock',
  job_en_route: 'clock',
  job_arrived: 'clock',
  job_working: 'clock',
  job_paused: 'clock',
  work_submitted: 'check',
  job_completed: 'check',
  signature_requested: 'compose',
  scope_proposed: 'receipt',
  dispatch_exhausted: 'clock',
  job_released: 'clock',
  job_withdrawn: 'briefcase',
  job_escalated: 'help',
  escalation_received: 'help',
  escalation_resolved: 'check',
  job_offered: 'bolt',
  job_auto_accepted: 'bolt',
  work_approved: 'check',
  revision_requested: 'clock',
  work_disputed: 'help',
  scope_approved: 'receipt',
  scope_rejected: 'receipt',
  resume_agreed: 'briefcase',
  review_received: 'star',
  debt_notice: 'receipt',
  refund_update: 'receipt',
  conduct_notice: 'help',
  change_requested: 'clock',
  change_decided: 'clock',
};

const operatorEscalationsTarget = 'operator-escalations';

export function toNotificationItems(notifications: readonly CustomerNotification[], now: Date, language: Language = 'vi'): NotificationItem[] {
  return notifications.map(item => ({
    id: item.id,
    icon: notificationIcons[item.kind],
    title: item.title,
    body: item.body,
    time: relativeTimeLabel(item.created_at, now, language),
    unread: item.read_at === null,
    today: new Date(item.created_at).toDateString() === now.toDateString(),
    kind: item.kind,
    requestId: item.request_id,
    ...(item.kind === 'escalation_received' ? { target: operatorEscalationsTarget } : {}),
  }));
}

export function countUnreadNotifications(notifications: readonly CustomerNotification[]): number {
  return notifications.filter(item => item.read_at === null).length;
}

function savedLabel(iso: string, now: Date): string {
  const elapsed = relativeTimeLabel(iso, now);
  return elapsed === 'Vừa xong' ? 'Vừa lưu' : `Đã lưu ${elapsed.toLocaleLowerCase('vi-VN')}`;
}

export function toSavedWorkers(records: readonly SavedWorkerRecord[], now: Date): SavedWorker[] {
  return records.map(record => ({
    id: record.profile_id,
    name: record.display_name,
    trade: record.trade,
    area: record.area,
    savedLabel: savedLabel(record.saved_at, now),
    experienceYears: record.experience_years,
    skills: record.skills,
    serviceAreas: record.service_areas,
    reviewCount: record.review_count,
    ratingAverage: record.rating_average,
    completedJobs: record.completed_jobs,
    strengths: record.strengths,
    reviews: record.reviews.map(review => ({ id: review.id, author: review.author, time: relativeTimeLabel(review.created_at, now), service: review.service, text: review.text })),
    basis: record.basis,
  }));
}
