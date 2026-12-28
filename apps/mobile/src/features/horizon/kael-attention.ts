import type { KaelApproval, KaelTask } from '@/features/shared';

export type KaelAttentionKind = 'verify' | 'confirm' | 'expired' | 'receipt';

export type KaelAttention = { kind: KaelAttentionKind; title: string; body: string; countdown: string | null; actionLabel: string | null; receiptId: string | null };

export type KaelAttentionInput = {
  approvals: readonly KaelApproval[];
  tasks: readonly KaelTask[];
  running: boolean;
  notice: string | null;
  receipt: string | null;
  dismissedReceipt: string | null;
  now: number;
};

export function formatCountdown(expiresAt: string, now: number): string {
  const remaining = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  return `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
}

export function deriveKaelAttention({ approvals, tasks, running, notice, receipt, dismissedReceipt, now }: KaelAttentionInput): KaelAttention | null {
  if (running) return null;
  const unsure = approvals.find(approval => approval.kind === 'reconcile');
  if (unsure) {
    return { kind: 'verify', title: 'Cần kiểm tra lại', body: unsure.tool === 'service_request_submit' ? 'Chưa rõ đã gửi chưa. Đừng tạo yêu cầu mới.' : 'Chưa rõ đã xong chưa. Đừng làm lại lần nữa.', countdown: null, actionLabel: null, receiptId: null };
  }
  if (receipt !== null && receipt !== dismissedReceipt) {
    return { kind: 'receipt', title: 'Đã gửi yêu cầu', body: 'Chưa có thợ hay lịch hẹn. Bước tiếp theo là giá.', countdown: null, actionLabel: 'Đóng', receiptId: receipt };
  }
  const confirm = approvals.find(approval => approval.kind === 'confirm');
  if (confirm) {
    const countdown = confirm.expires_at === null ? null : formatCountdown(confirm.expires_at, now);
    return { kind: 'confirm', title: 'Chờ bạn xác nhận', body: `${confirm.tool === 'service_request_submit' ? 'Yêu cầu chưa gửi' : 'Chưa có gì thay đổi'}. Trượt để xác nhận.`, countdown, actionLabel: null, receiptId: null };
  }
  const last = tasks.at(-1);
  if (notice === null && last?.status === 'waiting_for_approval') {
    return { kind: 'expired', title: 'Xác nhận không còn hiệu lực', body: `${last.kind === 'service_request' ? 'Yêu cầu chưa gửi' : 'Chưa có gì thay đổi'}. Nhờ Kael chuẩn bị lại.`, countdown: null, actionLabel: null, receiptId: null };
  }
  return null;
}
