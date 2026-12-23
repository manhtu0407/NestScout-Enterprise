const labels: Record<string, string> = {
  active: 'Có quyền làm thợ', revoked: 'Đã thu hồi',
  customer: 'Khách hàng', worker: 'Thợ', other: 'Nguồn khác',
  support: 'Yêu cầu hỗ trợ', dispute: 'Tranh chấp', aftercare: 'Hậu mãi', escalation: 'Chuyển xử lý',
  open: 'Đang mở', escalated: 'Đã chuyển xử lý', reviewing: 'Đang xem xét', resolved: 'Đã xử lý',
  declined: 'Đã từ chối', accepted: 'Đã chấp nhận', revision_requested: 'Yêu cầu chỉnh sửa',
  requested: 'Đã gửi yêu cầu', cancelled: 'Đã hủy', quoted: 'Có báo giá',
  quote_accepted: 'Đã chấp nhận báo giá', quote_rejected: 'Đã từ chối báo giá', quote_expired: 'Báo giá hết hạn',
  held: 'Giữ lịch', hold_expired: 'Giữ lịch hết hạn', released: 'Đã nhả lịch', confirmed: 'Đã xác nhận', expired: 'Đã hết hạn',
  assigned: 'Đã phân công', en_route: 'Thợ đang đến', arrived: 'Thợ đã đến', working: 'Đang thực hiện',
  paused: 'Tạm dừng', submitted: 'Đã gửi kết quả', completed: 'Đã hoàn tất công việc',
  invited: 'Đã mời thợ', matched: 'Đã tìm được thợ', exhausted: 'Hết lượt tìm thợ',
  no_eligible_worker: 'Chưa có thợ đủ điều kiện', limit_reached: 'Hết lượt điều phối',
  scope_proposed: 'Đã đề xuất thay đổi', scope_approved: 'Đã duyệt thay đổi', scope_rejected: 'Đã từ chối thay đổi',
  disputed: 'Đã mở tranh chấp', delay_reported: 'Đã báo chậm', absence_reported: 'Đã báo vắng mặt',
  safety_escalated: 'Đã chuyển xử lý an toàn', safety_cleared: 'Đã xử lý sự cố an toàn',
  resume_requested: 'Đã yêu cầu tiếp tục', resumed: 'Đã tiếp tục', rescheduled: 'Đã đổi lịch',
  job_released: 'Đã kết thúc phân công', auto_accepted: 'Đã tự động nghiệm thu', customer_cancelled: 'Khách đã hủy', agreed_cancellation: 'Đã hủy theo thỏa thuận', safety_termination: 'Đã dừng vì an toàn',
  awaiting_balance: 'Chờ số dư thanh toán', balance_failed: 'Thanh toán số dư thất bại', closed: 'Đã chốt quyết toán',
  signoff_opened: 'Đã mở ký xác nhận', signed: 'Đã ký xác nhận', signoff_expired: 'Đã hết hạn ký xác nhận',
  request: 'Yêu cầu', quote: 'Báo giá', dispatch: 'Điều phối', hold: 'Giữ lịch', job: 'Công việc',
  settlement: 'Quyết toán', signoff: 'Ký xác nhận', release: 'Kết thúc phân công',
};

export function label(value: string | null) {
  return value === null ? 'Chưa ghi nhận' : labels[value] ?? 'Trạng thái chưa có nhãn';
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});

export function formatDate(value: string | null) {
  return value ? dateFormat.format(new Date(value)) : '—';
}

export const numberFormat = new Intl.NumberFormat('vi-VN');
export const pageSize = 25;

export const financeUnavailable = {
  withdrawals: 'Chưa hỗ trợ yêu cầu rút tiền do thợ khởi tạo. Chi trả do điều phối viên tạo và khoản đủ điều kiện chi trả là các luồng riêng.',
  commission: 'Chưa có nguồn xác minh hoa hồng thực nhận theo đơn.',
} as const;
