import type { ImageSourcePropType } from 'react-native';

export type WorkerKaelPrompt = { id: string; art: ImageSourcePropType; title: string; detail: string; prompt: string };

export const workerKaelPrompts: readonly WorkerKaelPrompt[] = [
  { id: 'quote', art: require('../../../assets/kael-guide-art/quote-calculator.png'), title: 'Soạn nội dung báo giá', detail: 'Mô tả việc và vật tư cho khách', prompt: 'Giúp tôi soạn nội dung báo giá cho việc sửa vòi nước bồn rửa' },
  { id: 'today', art: require('../../../assets/kael-guide-art/today-calendar.png'), title: 'Tóm tắt lịch hôm nay', detail: 'Các lịch hẹn và việc đang làm', prompt: 'Tóm tắt lịch hẹn và việc đang làm của tôi hôm nay' },
  { id: 'earnings', art: require('../../../assets/kael-guide-art/earnings-chart.png'), title: 'Giải thích thu nhập', detail: 'Các khoản đã hoàn tất và số dư', prompt: 'Giải thích thu nhập của tôi trong 7 ngày gần nhất' },
  { id: 'safety', art: require('../../../assets/kael-guide-art/onsite-tools.png'), title: 'Hỏi cách xử lý tại chỗ', detail: 'Gợi ý an toàn và cách làm đúng', prompt: 'Cần lưu ý gì khi thay vòi nước bồn rửa để tránh rò lại' },
];

export const workerKaelBoundaries: readonly { id: string; art: ImageSourcePropType; title: string; detail: string }[] = [
  { id: 'decide', art: require('../../../assets/kael-guide-art/decide-signpost.png'), title: 'Bạn quyết định', detail: 'Kael gợi ý, bạn chọn giá, việc và lịch' },
  { id: 'send', art: require('../../../assets/kael-guide-art/send-paused.png'), title: 'Không tự gửi thay bạn', detail: 'Báo giá, tin nhắn chờ bạn xác nhận' },
  { id: 'mistake', art: require('../../../assets/kael-guide-art/mistake-bulb.png'), title: 'Có thể sai sót', detail: 'Kiểm tra lại thông tin quan trọng' },
];
