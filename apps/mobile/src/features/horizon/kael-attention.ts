import type { KaelApproval, KaelTask } from '@/features/shared';

export type KaelAttentionKind = 'verify' | 'confirm' | 'expired' | 'receipt';
export type KaelAttentionTone = 'wait' | 'warn' | 'ok';

export type KaelAttention = { kind: KaelAttentionKind; tone: KaelAttentionTone; title: string; body: string; countdown: string | null; actionLabel: string | null; receiptId: string | null };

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
  if (approvals.some(approval => approval.kind === 'reconcile')) {
    return { kind: 'verify', tone: 'warn', title: 'Cần kiểm tra lại', body: 'Chưa rõ đã gửi chưa. Đừng tạo yêu cầu mới.', countdown: null, actionLabel: null, receiptId: null };
  }
  if (receipt !== null && receipt !== dismissedReceipt) {
    return { kind: 'receipt', tone: 'ok', title: 'Đã gửi yêu cầu', body: 'Chưa có thợ hay lịch hẹn. Chờ báo giá nhé.', countdown: null, actionLabel: 'Đóng', receiptId: receipt };
  }
  const confirm = approvals.find(approval => approval.kind === 'confirm');
  if (confirm) {
    const countdown = confirm.expires_at === null ? null : formatCountdown(confirm.expires_at, now);
    return { kind: 'confirm', tone: 'wait', title: 'Chờ bạn xác nhận', body: 'Yêu cầu chưa gửi. Trượt để xác nhận.', countdown, actionLabel: null, receiptId: null };
  }
  if (notice === null && tasks.some(task => task.status === 'waiting_for_approval')) {
    return { kind: 'expired', tone: 'warn', title: 'Xác nhận không còn hiệu lực', body: 'Yêu cầu chưa gửi. Nhờ Kael chuẩn bị lại.', countdown: null, actionLabel: null, receiptId: null };
  }
  return null;
}
