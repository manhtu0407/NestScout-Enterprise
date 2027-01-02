import type { AdminClient } from './client';
import { ReadError } from './data.ts';
import { formatDate, label, numberFormat } from './labels.ts';

export const queues = {
  operator_open_service_cases: { path: 'ho-tro/tranh-chap', column: 'case_id', title: 'Tranh chấp và hậu mãi', limit: 200 },
  operator_escalation_queue: { path: 'ho-tro/chuyen-xu-ly', column: 'escalation_id', title: 'Sự cố chuyển xử lý', limit: 100 },
  operator_finance_exceptions: { path: 'hoa-hong/doi-soat', column: 'subject_id', title: 'Đối soát và hoàn tiền', limit: 500 },
  operator_pending_worker_payouts: { path: 'rut-tien/cho-chi', column: 'payout_id', title: 'Khoản chờ chi', limit: 200 },
  operator_payable_settlements: { path: 'rut-tien/quyet-toan', column: 'settlement_id', title: 'Quyết toán chờ chi', limit: 200 },
} as const;
export type Queue = keyof typeof queues;
export const actionLabels = {
  claim: 'Nhận xử lý', release: 'Trả lại hàng đợi', escalate: 'Chuyển cấp cao',
  accepted: 'Công nhận công việc đã hoàn thành', revision_requested: 'Yêu cầu thợ chỉnh sửa',
  resolved: 'Ghi nhận đã xử lý bảo hành', declined: 'Từ chối bảo hành',
  review: 'Nhận xem xét', takeover: 'Tiếp quản sự cố', proceed: 'Cho thợ tiếp tục',
  replace_worker: 'Đổi thợ khác', dismiss: 'Đóng sự cố',
  request_payout: 'Yêu cầu chi trả', approve_payout: 'Duyệt chi trả', approve_refund: 'Duyệt hoàn tiền',
} as const;
export type OperatorAction = keyof typeof actionLabels;

export type QueueItem = {
  actions: OperatorAction[];
  notice?: string;
  claimUntil?: string;
  amount?: number;
  id: string;
  title: string;
  status: string;
  date: string;
  fields: Record<string, string>;
  request?: string;
};

const exceptions = {
  unmatched_payment: 'Thanh toán chưa khớp', deposit_payment_failed: 'Đặt cọc thất bại',
  paid_unconfirmed: 'Đã trả tiền, chưa xác nhận', balance_failed: 'Thanh toán phần còn lại thất bại',
  refund_requested: 'Chờ duyệt hoàn tiền', refund_approved: 'Đã duyệt hoàn tiền',
  refund_processing: 'Đang hoàn tiền', refund_unknown: 'Chưa rõ kết quả hoàn tiền',
  refund_failed: 'Hoàn tiền thất bại', worker_clawback_required: 'Cần thu hồi khoản đã chi cho thợ',
};
const reviews = { unclaimed: 'Chưa tiếp nhận', mine: 'Bạn đang xử lý', held: 'Đã có người nhận', stale: 'Quá hạn tiếp nhận' };
const payouts = { requested: 'Chờ duyệt', approved: 'Đã duyệt', processing: 'Đang chuyển tiền', unknown: 'Chưa rõ kết quả' };

function valid(condition: boolean): asserts condition {
  if (!condition) throw new ReadError(false);
}
function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ReadError(false);
  return value;
}
function lookup(labels: Record<string, string>, key: unknown) {
  const name = text(key);
  valid(Object.hasOwn(labels, name));
  return labels[name]!;
}
function amount(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ReadError(false);
  return value;
}
function money(value: unknown) {
  return numberFormat.format(amount(value)) + ' ₫';
}
function date(value: unknown) {
  const iso = text(value);
  valid(Number.isFinite(Date.parse(iso)));
  return formatDate(iso);
}
const optionalDate = (value: unknown) => value === null ? '—' : date(value);

function queueItem(source: Queue, row: Record<string, unknown>): QueueItem {
  switch (source) {
    case 'operator_open_service_cases': {
      const mine = row.claimed_by_me;
      const other = row.claimed_by_other;
      valid(typeof mine === 'boolean' && typeof other === 'boolean' && !(mine && other)
        && (mine || other) === (row.claim_expires_at !== null));
      const actions: OperatorAction[] = [];
      if (mine) {
        if (row.kind === 'dispute') actions.push('accepted', 'revision_requested');
        else actions.push('resolved', 'declined');
        if (row.escalated_at === null) actions.push('escalate');
        actions.push('release');
      } else if (!other) actions.push('claim');
      return {
        actions, claimUntil: mine ? text(row.claim_expires_at) : undefined,
        notice: other ? 'Một người khác đang xử lý hồ sơ này.' : row.escalated_at ? 'Chỉ điều phối viên cấp cao được xử lý hồ sơ đã chuyển cấp.' : undefined,
        id: text(row.case_id), title: lookup({ dispute: 'Tranh chấp', aftercare: 'Hậu mãi' }, row.kind),
        status: mine ? reviews.mine : other ? reviews.held : reviews.unclaimed, date: date(row.opened_at),
        fields: { 'Mã công việc': text(row.job_id), 'Giai đoạn': label(text(row.job_stage)),
          'Hạn tiếp nhận': optionalDate(row.claim_expires_at), 'Chuyển xử lý lúc': optionalDate(row.escalated_at) },
      };
    }
    case 'operator_escalation_queue': {
      const request = text(row.request_id);
      valid(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(request));
      return {
        actions: row.review_state === 'mine' ? ['proceed', 'replace_worker', 'dismiss']
          : row.review_state === 'stale' ? ['takeover'] : row.review_state === 'unclaimed' ? ['review'] : [],
        notice: row.review_state === 'held' ? 'Một người khác đang xem xét sự cố này.' : undefined,
        id: text(row.escalation_id), title: lookup({ open: 'Sự cố mới', reviewing: 'Đang xem xét' }, row.status),
        status: lookup(reviews, row.review_state), date: date(row.created_at), request,
        fields: { 'Mã yêu cầu': request, 'Mã công việc': text(row.job_id),
          'Giai đoạn': label(row.job_stage === null ? null : text(row.job_stage)),
          'Hạn xử lý': optionalDate(row.review_expires_at), 'Lượt tiếp quản': String(amount(row.takeover_count)) },
      };
    }
    case 'operator_finance_exceptions':
      return {
        actions: row.kind === 'refund_requested' && row.status === 'requested' ? ['approve_refund'] : [],
        amount: amount(row.amount_minor),
        id: text(row.subject_id), title: lookup(exceptions, row.kind), status: money(row.amount_minor), date: date(row.created_at),
        fields: { 'Mã thanh toán': row.intent_id === null ? '—' : text(row.intent_id), 'Mã trạng thái': text(row.status) },
      };
    case 'operator_pending_worker_payouts':
      valid(amount(row.gross_minor) === amount(row.fee_minor) + amount(row.amount_minor)
        && typeof row.requested_by_me === 'boolean');
      return {
        actions: row.status === 'requested' && !row.requested_by_me ? ['approve_payout'] : [],
        notice: row.status === 'requested' && row.requested_by_me ? 'Bạn đã tạo yêu cầu này. Cần một điều phối viên khác duyệt.' : undefined,
        amount: amount(row.amount_minor),
        id: text(row.payout_id), title: lookup(payouts, row.status), status: money(row.amount_minor), date: date(row.created_at),
        fields: { 'Mã quyết toán': text(row.settlement_id), 'Mã công việc': text(row.job_id),
          'Trước phí': money(row.gross_minor), 'Phí': money(row.fee_minor), 'Bạn tạo yêu cầu': row.requested_by_me ? 'Có' : 'Không' },
      };
    case 'operator_payable_settlements': {
      valid(typeof row.payout_enabled === 'boolean' && typeof row.open_case === 'boolean'
        && (row.hold_elapsed === null || typeof row.hold_elapsed === 'boolean'));
      const net = Math.max(0, amount(row.agreed_minor) - amount(row.clawback_minor));
      const title = !row.payout_enabled ? 'Chưa bật chi trả' : row.open_case ? 'Còn hồ sơ chưa xử lý'
        : row.eligible_at === null ? 'Chưa cấu hình thời gian giữ tiền' : !row.hold_elapsed ? 'Đang giữ tiền'
        : net === 0 ? 'Không còn tiền phải chi' : 'Đã hết thời gian giữ tiền';
      return {
        actions: row.payout_enabled && !row.open_case && row.eligible_at && row.hold_elapsed && net > 0 ? ['request_payout'] : [],
        amount: net,
        id: text(row.settlement_id), title, status: money(net) + ' trước phí', date: date(row.closed_at),
        fields: { 'Mã công việc': text(row.job_id), 'Đã thỏa thuận': money(row.agreed_minor),
          'Thu hồi': money(row.clawback_minor), 'Hết hạn giữ tiền': optionalDate(row.eligible_at),
          'Hồ sơ đang mở': row.open_case ? 'Có' : 'Không' },
      };
    }
  }
}

export async function queueSize(client: AdminClient, source: Queue, signal: AbortSignal) {
  const { column, limit } = queues[source];
  const { data, error, status } = await client.rpc(source).select(column).abortSignal(signal);
  if (error) return queueError(error.code, status);
  if (!Array.isArray(data)) throw new ReadError(false);
  return numberFormat.format(data.length) + (data.length >= limit ? '+' : '');
}

export async function loadQueue(client: AdminClient, source: Queue, signal: AbortSignal) {
  const selected = source === 'operator_escalation_queue'
    ? client.rpc(source).select('escalation_id,request_id,job_id,created_at,status,job_stage,review_state,review_expires_at,takeover_count')
    : source === 'operator_open_service_cases'
      ? client.rpc(source).select('case_id,job_id,kind,opened_at,job_stage,claimed_by_me,claimed_by_other,claim_expires_at,escalated_at')
      : client.rpc(source);
  const { data, error, status } = await selected.abortSignal(signal);
  if (error) return queueError(error.code, status);
  if (!Array.isArray(data) || data.length > queues[source].limit) throw new ReadError(false);
  return data.map(row => queueItem(source, row));
}

const events = {
  opened: 'Mở hồ sơ', claimed: 'Tiếp nhận', released: 'Trả lại hàng chờ', escalated: 'Chuyển xử lý',
  resolved: 'Đã giải quyết', refund_requested: 'Yêu cầu hoàn tiền', adjustment_recorded: 'Ghi nhận điều chỉnh',
};

export async function loadCaseHistory(client: AdminClient, id: string, signal: AbortSignal) {
  const { data, error, status } = await client.rpc('operator_case_audit', { p_case_id: id })
    .select('event,created_at').abortSignal(signal);
  if (error) return queueError(error.code, status);
  if (!Array.isArray(data)) throw new ReadError(false);
  return data.map(row => ({ title: lookup(events, row.event), at: date(row.created_at) }));
}

function queueError(code: string, status: number): 'restricted' | 'unavailable' {
  if (status === 401) throw new ReadError(true);
  if (status === 403 || code === '42501') return 'restricted';
  if (code === 'PGRST202') return 'unavailable';
  throw new ReadError(false);
}
