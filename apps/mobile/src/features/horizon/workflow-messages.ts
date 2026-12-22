import { WorkflowError, type WorkflowFailure } from '@/features/shared';

const definitive: Record<Exclude<WorkflowFailure, 'unknown'>, string> = {
  forbidden: 'Bạn không có quyền làm việc này.',
  phone_required: 'Cần xác minh số điện thoại trước.',
  stale: 'Thông tin vừa thay đổi. Kiểm tra lại nhé.',
  expired: 'Báo giá đã hết hạn. Chờ báo giá mới.',
  unavailable: 'Việc này không còn khả dụng. Làm mới nhé.',
  capacity: 'Đã nhận đủ số việc hoặc trùng lịch.',
  early: 'Chưa đến lúc làm bước này.',
  invalid: 'Thông tin chưa hợp lệ. Kiểm tra lại nhé.',
  rejected: 'Bước này không còn khả dụng. Làm mới nhé.',
};

export const uncertainMessage = 'Chưa rõ kết quả. Kiểm tra trước khi thử lại.';

export function workflowMessage(error: unknown): string {
  return error instanceof WorkflowError && error.failure !== 'unknown' ? definitive[error.failure] : uncertainMessage;
}
