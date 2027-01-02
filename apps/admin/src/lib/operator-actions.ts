import type { AdminClient } from './client';
import { ReadError } from './data.ts';
import { loadQueue, type OperatorAction, type Queue, type QueueItem } from './operator-queues.ts';

export type Draft = { action: OperatorAction; note: string; amount: string; workerFault: boolean };
export type Operation = { source: Queue; item: QueueItem; draft: Draft; key: string; actor: string };

export const staleMessage = 'Dữ liệu đã thay đổi. Tải lại danh sách để kiểm tra trước khi xử lý.';
export const unknownMessage = 'Chưa xác nhận được kết quả. Hãy tải lại và kiểm tra trạng thái trước khi thao tác tiếp.';
export class OperationError extends Error {}

export function noteRule(action: OperatorAction) {
  switch (action) {
    case 'accepted': case 'revision_requested': case 'resolved': case 'declined':
      return { limit: 2000, required: true, label: 'Ghi chú xử lý hồ sơ' };
    case 'escalate': return { limit: 500, required: true, label: 'Lý do chuyển cấp' };
    case 'request_payout': return { limit: 500, required: true, label: 'Lý do chi trả' };
    case 'proceed': case 'replace_worker': case 'dismiss':
      return { limit: 500, required: false, label: 'Ghi chú (khách và thợ có thể đọc toàn bộ)' };
    default: return null;
  }
}

export function draftError(item: QueueItem, draft: Draft) {
  const { action, workerFault } = draft;
  const note = draft.note.trim();
  const amount = draft.amount.trim();
  if (!item.actions.includes(action)) return staleMessage;
  const rule = noteRule(action);
  if (rule?.required && !note) return 'Vui lòng nhập ghi chú.';
  if (note.length > (rule?.limit ?? 0)) return 'Ghi chú không hợp lệ hoặc quá dài.';
  if (amount && (!['accepted', 'resolved'].includes(action) || !/^\d{1,12}$/.test(amount))) {
    return 'Nhập số tiền nguyên đồng, tối đa 12 chữ số, không dùng dấu phân cách.';
  }
  if (workerFault && action !== 'resolved') return 'Chỉ ghi nhận lỗi tay nghề khi đã xử lý bảo hành.';
  return null;
}

function requireCanary() {
  if (process.env.NEXT_PUBLIC_ADMIN_TARGET !== 'canary') throw new OperationError('Thao tác chỉ dành cho Canary.');
}

async function currentActor(client: AdminClient) {
  const session = await client.auth.getSession();
  if (session.error || !session.data.session?.user.id) throw new ReadError(true);
  return session.data.session.user.id;
}

export async function operatorContext(client: AdminClient, source: Queue, id: string, signal: AbortSignal) {
  requireCanary();
  const actor = await currentActor(client);
  if (source === 'operator_open_service_cases') {
    const result = await client.rpc(source).select('case_id,reason').eq('case_id', id).abortSignal(signal);
    if (result.error || result.data?.length !== 1 || result.data[0]?.case_id !== id) throw new ReadError(result.status === 401);
    return { actor, description: result.data[0].reason };
  }
  if (source === 'operator_escalation_queue') {
    const result = await client.rpc(source).select('escalation_id,description,note,worker_name').eq('escalation_id', id).abortSignal(signal);
    if (result.error || result.data?.length !== 1 || result.data[0]?.escalation_id !== id) throw new ReadError(result.status === 401);
    const row = result.data[0];
    return { actor, description: [row.description, row.note, row.worker_name && 'Thợ phụ trách · ' + row.worker_name].filter(Boolean).join('\n') };
  }
  return { actor, description: '' };
}

const errors = new Map([
  ['second approver required', 'Người tạo yêu cầu không được tự duyệt. Cần một điều phối viên khác.'],
  ['operator unavailable', 'Bạn có liên quan tới đơn này nên không thể xử lý.'],
  ['senior operator required', 'Hồ sơ này cần điều phối viên cấp cao.'],
  ['finance authority not enabled', 'Tài khoản chưa được cấp quyền xử lý tiền.'],
  ['refund above authority', 'Số tiền vượt hạn mức được phép.'],
  ['no verified funds', 'Chưa có khoản thu đã xác minh để hoàn tiền.'],
  ['refund exceeds collected funds', 'Số tiền hoàn vượt khoản đã thu.'],
  ['adjustment exceeds agreed price', 'Mức giảm phải nhỏ hơn giá đã thỏa thuận.'],
  ['open case blocks payout', 'Hồ sơ đang mở nên chưa thể chi trả.'],
  ['case claimed', 'Quyền giữ hồ sơ đã thay đổi. Hãy tải lại danh sách.'],
  ['review held by another operator', 'Một điều phối viên khác đã tiếp quản sự cố.'],
]);

async function response(query: PromiseLike<{ data: unknown; status: number; error: { code: string; message: string } | null }>) {
  const { data, error, status } = await query;
  if (status === 401) throw new ReadError(true);
  if (error) {
    const known = errors.get(error.message);
    if (known) throw new OperationError(known);
    if (error.code === '42501' || status === 403) throw new OperationError('Không đủ quyền thực hiện thao tác này.');
    if (error.code === '40001' || error.code === '22023') throw new OperationError('Hệ thống từ chối thao tác. Kiểm tra lại dữ liệu và trạng thái hồ sơ.');
    throw new OperationError(unknownMessage);
  }
  return data;
}

function receipt(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new OperationError(unknownMessage);
  return data as Record<string, unknown>;
}

export async function submitOperation(client: AdminClient, operation: Operation, signal: AbortSignal) {
  requireCanary();
  const { source, item, draft, key, actor } = operation;
  const problem = draftError(item, draft);
  if (problem) throw new OperationError(problem);
  if (await currentActor(client) !== actor) throw new ReadError(true);
  const admin = await client.rpc('admin_access').abortSignal(signal);
  if (admin.error || admin.data !== true) throw new ReadError(admin.status === 401 || admin.status === 403 || admin.data === false);
  const access = await client.rpc('operator_access').abortSignal(signal);
  if (access.status === 401) throw new ReadError(true);
  if (access.error || access.data?.length !== 1 || !(Date.parse(access.data[0]!.expires_at) > Date.now())) {
    throw new OperationError('Không xác minh được quyền điều phối còn hiệu lực.');
  }
  const rows = await loadQueue(client, source, signal);
  const fresh = Array.isArray(rows) && rows.find(row => row.id === item.id && row.title === item.title);
  if (!fresh || JSON.stringify(fresh) !== JSON.stringify(item) || !fresh.actions.includes(draft.action)
    || (fresh.claimUntil && Date.parse(fresh.claimUntil) <= Date.now())) throw new OperationError(staleMessage);
  if (await currentActor(client) !== actor) throw new ReadError(true);
  signal.throwIfAborted();
  const id = item.id;
  const note = draft.note.trim();
  const amount = Number(draft.amount.trim());
  const action = draft.action;
  switch (action) {
    case 'claim': {
      const data = receipt(await response(client.rpc('operator_claim_service_case', { p_case_id: id, p_key: key }).abortSignal(signal)));
      if (data.case_id !== id || typeof data.claimed_until !== 'string' || !(Date.parse(data.claimed_until) > Date.now())) throw new OperationError(unknownMessage);
      return 'Đã nhận xử lý hồ sơ.';
    }
    case 'release':
      if (await response(client.rpc('operator_release_service_case', { p_case_id: id }).abortSignal(signal)) !== true) throw new OperationError(staleMessage);
      return 'Đã trả hồ sơ về hàng đợi.';
    case 'escalate': {
      const data = receipt(await response(client.rpc('operator_escalate_service_case', { p_case_id: id, p_note: note, p_key: key }).abortSignal(signal)));
      if (data.case_id !== id || data.escalated !== true) throw new OperationError(unknownMessage);
      return 'Đã chuyển hồ sơ lên cấp cao.';
    }
    case 'accepted': case 'revision_requested': case 'resolved': case 'declined': {
      const data = receipt(await response(client.rpc('operator_resolve_service_case', {
        p_case_id: id, p_outcome: action, p_key: key, p_note: note,
        p_refund_minor: action === 'resolved' ? amount : 0, p_adjustment_minor: action === 'accepted' ? amount : 0,
        ...(draft.workerFault ? { p_worker_fault: true } : {}),
      }).abortSignal(signal)));
      if (data.case_id !== id || data.outcome !== action) throw new OperationError(unknownMessage);
      if (data.adjustment_minor !== (action === 'accepted' ? amount : 0)) throw new OperationError(unknownMessage);
      if (action === 'resolved' && amount > 0
        ? typeof data.refund_id !== 'string' || !data.refund_id.trim()
        : data.refund_id !== null) throw new OperationError(unknownMessage);
      return action === 'resolved' && amount > 0 ? 'Đã xử lý bảo hành và ghi nhận yêu cầu hoàn tiền.' : 'Đã ghi nhận kết quả xử lý hồ sơ.';
    }
    case 'review': case 'takeover': {
      const data = receipt(await response(client.rpc('review_service_escalation', { p_escalation_id: id, p_key: key }).abortSignal(signal)));
      if (data.outcome === 'already_resolved' || data.outcome === 'already_reviewing') throw new OperationError(staleMessage);
      if (data.outcome !== 'reviewing' && data.outcome !== 'taken_over') throw new OperationError(unknownMessage);
      return 'Đã nhận xem xét sự cố.';
    }
    case 'proceed': case 'replace_worker': case 'dismiss': {
      const data = receipt(await response(client.rpc('resolve_service_escalation', {
        p_escalation_id: id, p_resolution: action, p_note: note, p_key: key,
      }).abortSignal(signal)));
      if (data.outcome === 'already_resolved') throw new OperationError(staleMessage);
      if (data.outcome !== 'resolved' || data.resolution !== action) throw new OperationError(unknownMessage);
      return 'Đã xử lý sự cố.';
    }
    case 'request_payout': {
      const data = receipt(await response(client.rpc('operator_request_worker_payout', { p_settlement_id: id, p_note: note, p_key: key }).abortSignal(signal)));
      if (typeof data.id !== 'string' || !data.id || data.status !== 'requested') throw new OperationError(unknownMessage);
      const net = data.amount_minor;
      const fee = data.fee_minor;
      if (typeof net !== 'number' || !Number.isSafeInteger(net) || net <= 0
        || typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0
        || net + fee !== item.amount) throw new OperationError(unknownMessage);
      return 'Đã ghi nhận yêu cầu chi trả, chờ người khác duyệt.';
    }
    case 'approve_payout': case 'approve_refund': {
      const query = action === 'approve_payout' ? client.rpc('approve_worker_payout', { p_payout_id: id })
        : client.rpc('approve_service_refund', { p_refund_id: id });
      const data = receipt(await response(query.abortSignal(signal)));
      if (data.id !== id) throw new OperationError(unknownMessage);
      if (data.void_reason === 'terms_changed') throw new OperationError('Điều kiện quyết toán đã thay đổi. Khoản chi bị hủy, hãy tải lại danh sách.');
      if (data.status !== 'approved' || data.amount_minor !== item.amount) throw new OperationError(unknownMessage);
      return (action === 'approve_payout' ? 'Đã duyệt chi trả.' : 'Đã duyệt hoàn tiền.') + ' Đang chờ nhà cung cấp xác nhận.';
    }
  }
}
