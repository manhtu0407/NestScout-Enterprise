import type { KaelFailureCode } from '@/features/shared';
import type { Language } from '@/lib/preferences';

const vi: Record<KaelFailureCode, string> = {
  unauthenticated: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục.',
  invalid_request: 'Tin nhắn chưa gửi được. Hãy thử lại.',
  rate_limited: 'Bạn gửi tin nhắn hơi nhanh. Đợi một chút rồi thử lại.',
  busy: 'Kael đang trả lời tin nhắn trước. Vui lòng chờ thêm.',
  provider_unavailable: 'Kael chưa thể trả lời lúc này. Hãy thử lại sau.',
  provider_error: 'Kael gặp trục trặc khi trả lời. Bạn có thể thử lại.',
  incomplete_output: 'Câu trả lời bị ngắt giữa chừng và có thể chưa đầy đủ. Bạn có thể thử lại.',
  budget_exhausted: 'Kael đã dừng vì việc này cần nhiều bước hơn mức cho phép trong một lượt. Các thao tác đã xác nhận vẫn được giữ. Bạn hãy nhắn lại một việc cụ thể cần làm tiếp, hoặc xem Yêu cầu của tôi và Báo giá để biết tình trạng hiện tại.',
  approval_invalid: 'Xác nhận đã hết hiệu lực. Chưa có thay đổi nào được thực hiện.',
  consent_required: 'Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư nếu bạn đồng ý gửi nội dung này đến dịch vụ AI bên ngoài.',
  cancelled: 'Yêu cầu đã được dừng.',
  internal: 'Kael gặp trục trặc nên chưa xác nhận được kết quả. Hãy kiểm tra yêu cầu, báo giá hoặc công việc liên quan trước khi thử lại.',
};

const en: Record<KaelFailureCode, string> = {
  unauthenticated: 'Your sign-in has expired. Sign in again to continue.',
  invalid_request: 'Your message could not be sent. Please try again.',
  rate_limited: 'You are sending messages too quickly. Wait a moment, then try again.',
  busy: 'Kael is still replying to your previous message. Please wait.',
  provider_unavailable: 'Kael cannot reply right now. Please try again later.',
  provider_error: 'Kael ran into a problem while replying. You can try again.',
  incomplete_output: 'The reply stopped early and may be incomplete. You can try again.',
  budget_exhausted: 'Kael stopped because this needed more steps than one turn allows. Confirmed actions are still saved. Send one specific next step, or check My requests and Quotes for the current status.',
  approval_invalid: 'This confirmation has expired. No changes were made.',
  consent_required: 'Your message was not sent. Turn on “Share data with Kael” in Settings › Privacy if you agree to send it and related details to an external AI service.',
  cancelled: 'Your request was stopped.',
  internal: 'Kael ran into a problem and could not confirm the result. Check the related request, quote, or job before trying again.',
};

export function kaelFailureMessage(code: KaelFailureCode, language: Language): string {
  return (language === 'en' ? en : vi)[code];
}
