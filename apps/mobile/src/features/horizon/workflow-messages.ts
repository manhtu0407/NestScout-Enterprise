import { WorkflowError, type WorkflowFailure } from '@/features/shared';

const definitive: Record<Exclude<WorkflowFailure, 'unknown'>, string> = {
  forbidden: 'Bạn không có quyền làm việc này.',
  phone_required: 'Cần xác minh số điện thoại trước.',
  stale: 'Thông tin vừa thay đổi. Kiểm tra lại nhé.',
  expired: 'Báo giá đã hết hạn. Nhờ Kael báo giá lại nhé.',
  unavailable: 'Việc này không còn khả dụng. Làm mới nhé.',
  capacity: 'Đã nhận đủ số việc hoặc trùng lịch.',
  early: 'Chưa đến lúc làm bước này.',
  invalid: 'Thông tin chưa hợp lệ. Kiểm tra lại nhé.',
  revision_used: 'Bạn đã dùng lượt sửa lại miễn phí. Hãy nghiệm thu hoặc khiếu nại để NestScout xử lý.',
  warranty_expired: 'Công việc này đã hết hạn bảo hành.',
  worker_paused: 'Bạn đang tạm dừng nhận việc do điểm vi phạm.',
  open_limit: 'Bạn đang có 5 yêu cầu chưa xong. Hoàn tất hoặc hủy bớt trước nhé.',
  daily_limit: 'Bạn đã gửi đủ 10 yêu cầu trong ngày. Thử lại sau nhé.',
  rejected: 'Bước này không còn khả dụng. Làm mới nhé.',
};

export const uncertainMessage = 'Chưa rõ kết quả. Kiểm tra trước khi thử lại.';

export function workflowMessage(error: unknown): string {
  return error instanceof WorkflowError && error.failure !== 'unknown' ? definitive[error.failure] : uncertainMessage;
}
