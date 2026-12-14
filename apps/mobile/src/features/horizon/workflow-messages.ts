import { WorkflowError, type WorkflowFailure } from '@/features/shared';

const definitive: Record<Exclude<WorkflowFailure, 'unknown'>, string> = {
  forbidden: 'Bạn không thể thực hiện việc này với yêu cầu hiện tại.',
  phone_required: 'Cần xác minh số điện thoại trước khi thực hiện việc này.',
  stale: 'Thông tin vừa thay đổi. Hãy kiểm tra lại trước khi thử tiếp.',
  expired: 'Báo giá này đã hết hạn. Hãy chờ báo giá mới.',
  unavailable: 'Việc này không còn khả dụng. Hãy làm mới danh sách để xem thông tin mới.',
  capacity: 'Bạn đã nhận đủ số việc cho phép hoặc lịch hẹn bị trùng. Hoàn tất hoặc rút khỏi một việc rồi thử lại.',
  early: 'Chưa đến lúc thực hiện việc này. Hãy đợi thợ có thời gian đến hoặc bắt đầu công việc.',
  invalid: 'Thông tin bạn nhập chưa hợp lệ. Hãy kiểm tra lại rồi thử lại.',
  rejected: 'Bước này không còn khả dụng. Hãy làm mới danh sách để xem thông tin mới.',
};

export const uncertainMessage = 'Chưa rõ thao tác đã hoàn tất chưa. Mở lại mục này để kiểm tra trước khi thử lại.';

export function workflowMessage(error: unknown): string {
  return error instanceof WorkflowError && error.failure !== 'unknown' ? definitive[error.failure] : uncertainMessage;
}
