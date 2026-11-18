import type { BookingPhase, CustomerBookingStatus, CustomerSettlementStatus } from '@/features/shared';

export type BookingAction = 'prepare' | 'consent';

export type BookingView = {
  phase: BookingPhase;
  holdId: string;
  intentId: string | null;
  title: string;
  body: string;
  action: BookingAction | null;
  agreedAmountMinor: number;
  depositMinor: number | null;
  collectedMinor: number;
  refundRequestedMinor: number;
  refundSucceededMinor: number;
  holdExpiresAt: string | null;
};

export type SettlementView = {
  status: CustomerSettlementStatus['status'];
  title: string;
  body: string;
  agreedMinor: number;
  depositCreditMinor: number;
  balanceDueMinor: number;
  balanceCollectedMinor: number;
  refundRequestedMinor: number;
  refundSucceededMinor: number;
};

export const vnd = (minor: number): string => `${minor.toLocaleString('vi-VN')} ₫`;

const noQr = 'Ứng dụng chưa kích hoạt mã QR hay liên kết thanh toán. Chỉ khoản tiền được hệ thống xác minh mới được tính; đừng chuyển tiền theo mã QR bên ngoài.';

const copy: Record<BookingPhase, { title: string; body: string; action: BookingAction | null }> = {
  awaiting_deposit_terms: { title: 'Thợ đang giữ lịch cho bạn', body: 'Chưa có khoản cọc nào và lịch hẹn chưa được xác nhận. Hãy xem điều khoản đặt cọc để tiếp tục.', action: 'prepare' },
  awaiting_consent: { title: 'Chờ bạn đồng ý điều khoản đặt cọc', body: 'Lịch hẹn chưa được xác nhận. Xem điều khoản, rồi đồng ý nếu bạn muốn tiếp tục.', action: 'consent' },
  awaiting_payment: { title: 'Chờ khoản cọc được xác minh', body: noQr, action: null },
  payment_unconfirmed: { title: 'Đã ghi nhận khoản thanh toán, đang xác nhận lịch hẹn', body: 'Lịch hẹn và thợ chưa được xác nhận cho đến khi hệ thống hoàn tất bước này.', action: null },
  confirming: { title: 'Đang xác nhận lịch hẹn', body: 'Lịch hẹn chưa được xác nhận cho đến khi hệ thống hoàn tất bước này.', action: null },
  confirmed: { title: 'Lịch hẹn đã được xác nhận', body: 'Hệ thống đã xác nhận lịch hẹn sau khi xác minh khoản cọc.', action: null },
  hold_expired: { title: 'Lịch giữ chỗ đã hết hạn', body: 'Không có lịch hẹn nào được xác nhận.', action: null },
  hold_released: { title: 'Lịch giữ chỗ đã được hủy', body: 'Không có lịch hẹn nào được xác nhận.', action: null },
  unwound: { title: 'Lịch hẹn đã được hoàn tác', body: 'Lịch hẹn không còn hiệu lực.', action: null },
};

const pad = (value: number) => String(value).padStart(2, '0');

export function vietnamTime(iso: string): string {
  const local = new Date(Date.parse(iso) + 7 * 3600000);
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())} ${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
}

const attemptsText = (count: number, last: string | null) => {
  const attempts = count === 1 ? 'một lần' : `${count} lần`;
  return `${attempts} thanh toán chưa thành công${last ? ` (gần nhất lúc ${vietnamTime(last)})` : ''}`;
};

const failedAttempts = (count: number, collected: number, last: string | null) => {
  const outcome = collected > 0 ? 'Khoản đã thu được xác minh riêng' : 'Khoản cọc vẫn chưa được thu';
  return `Hệ thống đã ghi nhận ${attemptsText(count, last)}. ${outcome} và lịch hẹn chưa được xác nhận.`;
};

const failureHistory = (count: number, last: string | null) => `Trước đó hệ thống đã ghi nhận ${attemptsText(count, last)}.`;

const ended: ReadonlySet<BookingPhase> = new Set(['hold_expired', 'hold_released', 'unwound']);
const open: ReadonlySet<BookingPhase> = new Set(['awaiting_deposit_terms', 'awaiting_consent', 'awaiting_payment']);

export function refundSummary(requested: number, succeeded: number, collected: number): string | null {
  if (collected <= 0 && requested <= 0) return null;
  if (succeeded > 0 && succeeded >= collected) return `Đã hoàn ${vnd(succeeded)}.`;
  if (succeeded > 0) return `Đã hoàn ${vnd(succeeded)}; còn lại đang được xử lý.`;
  if (requested > 0) return `Đã yêu cầu hoàn ${vnd(requested)}; chưa có khoản nào được hoàn.`;
  return `Hệ thống đã ghi nhận ${vnd(collected)}; chưa có yêu cầu hoàn tiền.`;
}

export function toBookingView(status: CustomerBookingStatus, now: Date): BookingView {
  const base = copy[status.phase];
  const live = open.has(status.phase) && Date.parse(status.hold_expires_at) > now.getTime();
  const refund = ended.has(status.phase) ? refundSummary(status.refund_requested_minor, status.refund_succeeded_minor, status.collected_minor) : null;
  const failure = status.phase === 'awaiting_payment' && status.payment_failure_count > 0
    ? failedAttempts(status.payment_failure_count, status.collected_minor, status.last_payment_failure_at)
    : null;
  const history = ended.has(status.phase) && status.payment_failure_count > 0
    ? failureHistory(status.payment_failure_count, status.last_payment_failure_at)
    : null;
  const closing = [refund, history].filter(Boolean).join(' ');
  return {
    phase: status.phase,
    holdId: status.hold_id,
    intentId: status.intent_id,
    title: failure ? 'Thanh toán cọc chưa thành công' : base.title,
    body: closing ? `${base.body} ${closing}` : failure ? `${failure} ${base.body}` : base.body,
    action: live ? base.action : null,
    agreedAmountMinor: status.amount_minor,
    depositMinor: status.deposit_minor,
    collectedMinor: status.collected_minor,
    refundRequestedMinor: status.refund_requested_minor,
    refundSucceededMinor: status.refund_succeeded_minor,
    holdExpiresAt: open.has(status.phase) ? status.hold_expires_at : null,
  };
}

export function toSettlementView(status: CustomerSettlementStatus): SettlementView {
  const closed = status.status === 'closed';
  const failed = status.status === 'balance_failed';
  return {
    status: status.status,
    title: closed ? 'Đã quyết toán' : failed ? 'Thanh toán phần còn lại gặp sự cố' : 'Chờ thanh toán phần còn lại',
    body: closed
      ? 'Hệ thống đã xác minh khoản thanh toán và đóng quyết toán.'
      : failed
        ? 'Hệ thống chưa xác minh được khoản thanh toán. Bộ phận hỗ trợ sẽ kiểm tra; không có khoản nào được coi là đã thanh toán.'
        : `Phần còn lại chưa được xác minh là đã thanh toán. ${noQr}`,
    agreedMinor: status.agreed_minor,
    depositCreditMinor: status.deposit_credit_minor,
    balanceDueMinor: status.balance_due_minor,
    balanceCollectedMinor: status.balance_collected_minor,
    refundRequestedMinor: status.refund_requested_minor,
    refundSucceededMinor: status.refund_succeeded_minor,
  };
}
