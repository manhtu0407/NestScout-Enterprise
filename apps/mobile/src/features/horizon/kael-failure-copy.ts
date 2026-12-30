import type { KaelFailureCode } from '@/features/shared';
import type { Language } from '@/lib/preferences';

const vi: Record<KaelFailureCode, string> = {
  unauthenticated: 'Phiên đã hết hạn. Đăng nhập lại nhé.',
  invalid_request: 'Tin nhắn chưa gửi được. Hãy thử lại.',
  rate_limited: 'Bạn gửi hơi nhanh. Đợi một chút nhé.',
  busy: 'Kael đang trả lời. Đợi một chút nhé.',
  provider_unavailable: 'Kael chưa trả lời được. Thử lại sau nhé.',
  provider_error: 'Kael gặp trục trặc. Thử lại nhé.',
  incomplete_output: 'Câu trả lời chưa đầy đủ. Thử lại nhé.',
  budget_exhausted: 'Kael đã chạm giới hạn xử lý. Thử lại sau nhé.',
  approval_invalid: 'Xác nhận hết hiệu lực. Chưa có gì thay đổi.',
  consent_required: 'Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư.',
  cancelled: 'Đã dừng.',
  internal: 'Chưa rõ kết quả. Kiểm tra trước khi thử lại.',
};

const en: Record<KaelFailureCode, string> = {
  unauthenticated: 'Session expired. Sign in again.',
  invalid_request: 'Message not sent. Try again.',
  rate_limited: 'Too fast. Wait a moment.',
  busy: 'Kael is still replying.',
  provider_unavailable: 'Kael cannot reply right now. Try later.',
  provider_error: 'Something went wrong. Try again.',
  incomplete_output: 'Reply incomplete. Try again.',
  budget_exhausted: 'Kael reached its limit. Try again later.',
  approval_invalid: 'Confirmation expired. Nothing changed.',
  consent_required: 'Your message was not sent. Turn on “Share data with Kael” in Settings › Privacy.',
  cancelled: 'Stopped.',
  internal: 'Result unclear. Check before trying again.',
};

export function kaelFailureMessage(code: KaelFailureCode, language: Language): string {
  return (language === 'en' ? en : vi)[code];
}
