import type { Appearance, Language } from '@/lib/preferences';

export type SettingsStrings = {
  title: string;
  notifications: string;
  push: string;
  pushDetail: string;
  quotes: string;
  messages: string;
  promotions: string;
  general: string;
  language: string;
  appearance: string;
  reduceMotion: string;
  privacy: string;
  location: string;
  locationDetail: string;
  clearHistory: string;
  about: string;
  terms: string;
  privacyPolicy: string;
  version: string;
  editProfile: string;
  profileLabel: (name: string) => string;
  saveError: string;
  appearanceNames: Record<Appearance, string>;
  languageNames: Record<Language, string>;
  languageNote: string;
  appearanceNote: string;
  themeToDark: string;
  themeToLight: string;
  selected: string;
  clearTitle: string;
  clearBody: string;
  clearConfirm: string;
  clearCancel: string;
  clearBusy: string;
  clearDone: string;
  clearFailed: string;
  clearActive: string;
  clearSignedOut: string;
  holdPrompt: string;
  holdConfirm: string;
  holdCancel: string;
  holdRetry: string;
  locationOpenFailed: string;
  legalSummary: string;
  back: string;
  deleteAccount: string;
  deleteTitle: string;
  deleteBody: string;
  deleteConfirm: string;
  deleteCancel: string;
  deleteKeep: string;
  deleteBusy: string;
  deleteLoading: string;
  deleteFailed: string;
  deleteLoadFailed: string;
  deleteSignedOut: string;
  deleteRequestedOn: (date: string) => string;
  aiShare: string;
  aiShareDetail: string;
  aiShareFailed: string;
  aiShareLoading: string;
  exportData: string;
  exportTitle: string;
  exportBody: string;
  exportRun: string;
  exportBusy: string;
  exportDone: string;
  exportFailed: string;
  exportSignedOut: string;
  exportShare: string;
  consentTitle: string;
  consentBody: readonly string[];
  consentNeeded: string;
  consentFailed: string;
  consentChecking: string;
};

const vi: SettingsStrings = {
  title: 'Cài đặt',
  notifications: 'Thông báo',
  push: 'Thông báo đẩy',
  pushDetail: 'Nhận cập nhật ngay trên thiết bị',
  quotes: 'Báo giá mới',
  messages: 'Tin nhắn từ thợ và Kael',
  promotions: 'Ưu đãi và tin tức',
  general: 'Chung',
  language: 'Ngôn ngữ',
  appearance: 'Giao diện',
  reduceMotion: 'Giảm chuyển động',
  privacy: 'Quyền riêng tư',
  location: 'Vị trí',
  locationDetail: 'Quản lý trong cài đặt thiết bị',
  clearHistory: 'Xoá lịch sử trò chuyện',
  about: 'Giới thiệu',
  terms: 'Điều khoản dịch vụ',
  privacyPolicy: 'Chính sách quyền riêng tư',
  version: 'Phiên bản',
  editProfile: 'Chỉnh sửa',
  profileLabel: name => `Thông tin cá nhân, ${name}`,
  saveError: 'Chưa lưu được cài đặt. Kiểm tra kết nối rồi thử lại.',
  appearanceNames: { system: 'Theo hệ thống', light: 'Sáng', dark: 'Tối' },
  languageNames: { vi: 'Tiếng Việt', en: 'English' },
  languageNote: 'Cài đặt và tài liệu pháp lý sẽ theo lựa chọn này. Một số màn hình khác hiện vẫn chỉ có tiếng Việt.',
  appearanceNote: 'Giao diện tối chưa áp dụng cho tất cả màn hình.',
  themeToDark: 'Chuyển sang giao diện tối',
  themeToLight: 'Chuyển sang giao diện sáng',
  selected: 'Đang chọn',
  clearTitle: 'Xoá lịch sử trò chuyện?',
  clearBody: 'Toàn bộ tin nhắn của bạn với Kael ở chế độ này sẽ bị xoá và không thể khôi phục. Một số thông tin cần thiết để bảo đảm an toàn có thể vẫn được lưu.',
  clearConfirm: 'Xoá lịch sử',
  clearCancel: 'Huỷ',
  clearBusy: 'Đang xoá…',
  clearDone: 'Đã xoá lịch sử trò chuyện.',
  clearFailed: 'Chưa xoá được lịch sử. Kiểm tra kết nối rồi thử lại.',
  clearActive: 'Kael đang trả lời. Hãy thử lại sau khi hoàn tất.',
  clearSignedOut: 'Đăng nhập để xoá lịch sử trò chuyện.',
  holdPrompt: 'Giữ nút để xác nhận',
  holdConfirm: 'Giữ để xác nhận',
  holdCancel: 'Huỷ',
  holdRetry: 'Thử lại',
  locationOpenFailed: 'Không mở được cài đặt thiết bị.',
  legalSummary: 'Tóm tắt',
  back: 'Quay về',
  deleteAccount: 'Xoá tài khoản',
  deleteTitle: 'Xoá tài khoản?',
  deleteBody: 'Bạn có thể gửi yêu cầu xoá tài khoản và dữ liệu cá nhân. Một số thông tin vẫn phải được giữ theo quy định pháp luật hoặc để giải quyết tranh chấp; xem Chính sách quyền riêng tư. Bạn có thể huỷ yêu cầu trước khi xử lý.',
  deleteConfirm: 'Gửi yêu cầu xoá',
  deleteCancel: 'Huỷ yêu cầu xoá',
  deleteKeep: 'Giữ tài khoản',
  deleteBusy: 'Đang xử lý…',
  deleteLoading: 'Đang kiểm tra trạng thái…',
  deleteFailed: 'Chưa gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.',
  deleteLoadFailed: 'Chưa kiểm tra được trạng thái yêu cầu xoá. Kiểm tra kết nối rồi thử lại.',
  deleteSignedOut: 'Đăng nhập để gửi yêu cầu xoá tài khoản.',
  deleteRequestedOn: date => `Đã gửi yêu cầu xoá tài khoản ngày ${date}. Chúng tôi sẽ xử lý theo pháp luật và bạn có thể huỷ yêu cầu bất cứ lúc nào trước đó.`,
  aiShare: 'Chia sẻ dữ liệu với AI',
  aiShareDetail: 'Tin nhắn, lịch sử trò chuyện và thông tin liên quan được gửi tới dịch vụ AI bên ngoài để Kael trả lời',
  aiShareFailed: 'Chưa lưu được lựa chọn. Kiểm tra kết nối rồi thử lại.',
  aiShareLoading: 'Đang kiểm tra…',
  exportData: 'Tải dữ liệu của tôi',
  exportTitle: 'Tải dữ liệu của tôi',
  exportBody: 'Tạo bản sao thông tin NestScout đang lưu về bạn, gồm hồ sơ, yêu cầu, thông báo, lịch sử Kael, lựa chọn đồng ý và các bản ghi liên quan. Bạn có thể lưu hoặc chia sẻ tệp này.',
  exportRun: 'Tạo bản sao dữ liệu',
  exportBusy: 'Đang tạo…',
  exportDone: 'Bản sao đã sẵn sàng.',
  exportFailed: 'Chưa tạo được bản sao dữ liệu. Kiểm tra kết nối rồi thử lại.',
  exportSignedOut: 'Đăng nhập để tải dữ liệu của bạn.',
  exportShare: 'Lưu hoặc chia sẻ',
  consentTitle: 'Cách Kael sử dụng dữ liệu',
  consentBody: [
    'Để trả lời, Kael gửi tin nhắn của bạn, các tin nhắn trước trong cuộc trò chuyện, thông tin yêu cầu hoặc công việc liên quan và lựa chọn trả lời bạn đã bật tới dịch vụ AI bên ngoài.',
    'Bạn có thể tắt chia sẻ bất cứ lúc nào tại đây. Khi tắt, Kael sẽ không thể trả lời. Không gửi mật khẩu hoặc thông tin thanh toán trong tin nhắn. Xem Chính sách quyền riêng tư để biết thêm.',
  ],
  consentNeeded: 'Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với AI” trong Cài đặt › Quyền riêng tư nếu bạn đồng ý chia sẻ tin nhắn và thông tin liên quan với dịch vụ AI bên ngoài.',
  consentFailed: 'Chưa kiểm tra được trạng thái đồng ý. Kiểm tra kết nối rồi thử lại.',
  consentChecking: 'Đang kiểm tra lựa chọn chia sẻ. Hãy thử gửi lại sau giây lát.',
};

const en: SettingsStrings = {
  title: 'Settings',
  notifications: 'Notifications',
  push: 'Push notifications',
  pushDetail: 'Get updates right on your device',
  quotes: 'New quotes',
  messages: 'Messages from workers and Kael',
  promotions: 'Offers and news',
  general: 'General',
  language: 'Language',
  appearance: 'Appearance',
  reduceMotion: 'Reduce motion',
  privacy: 'Privacy',
  location: 'Location',
  locationDetail: 'Manage in device settings',
  clearHistory: 'Clear chat history',
  about: 'About',
  terms: 'Terms of Service',
  privacyPolicy: 'Privacy Policy',
  version: 'Version',
  editProfile: 'Edit',
  profileLabel: name => `Personal information, ${name}`,
  saveError: 'Could not save settings. Check your connection and try again.',
  appearanceNames: { system: 'System', light: 'Light', dark: 'Dark' },
  languageNames: { vi: 'Tiếng Việt', en: 'English' },
  languageNote: 'Settings and legal documents follow this choice. Some other screens are still in Vietnamese.',
  appearanceNote: 'Dark appearance is not available on every screen yet.',
  themeToDark: 'Switch to dark appearance',
  themeToLight: 'Switch to light appearance',
  selected: 'Selected',
  clearTitle: 'Clear chat history?',
  clearBody: 'All your messages with Kael in this mode will be deleted and cannot be restored. Some information needed for safety may still be kept.',
  clearConfirm: 'Clear history',
  clearCancel: 'Cancel',
  clearBusy: 'Clearing…',
  clearDone: 'Chat history cleared.',
  clearFailed: 'Could not clear history. Check your connection and try again.',
  clearActive: 'Kael is replying. Try again once it finishes.',
  clearSignedOut: 'Sign in to clear chat history.',
  holdPrompt: 'Press and hold to confirm',
  holdConfirm: 'Hold to confirm',
  holdCancel: 'Cancel',
  holdRetry: 'Retry',
  locationOpenFailed: 'Could not open device settings.',
  legalSummary: 'Summary',
  back: 'Back',
  deleteAccount: 'Delete account',
  deleteTitle: 'Delete account?',
  deleteBody: 'You can request deletion of your account and personal data. Some records must be kept by law or for disputes; see the Privacy Policy. You can cancel before the request is processed.',
  deleteConfirm: 'Send deletion request',
  deleteCancel: 'Cancel deletion request',
  deleteKeep: 'Keep account',
  deleteBusy: 'Working…',
  deleteLoading: 'Checking status…',
  deleteFailed: 'Could not send the request. Check your connection and try again.',
  deleteLoadFailed: 'Could not check the deletion request status. Check your connection and try again.',
  deleteSignedOut: 'Sign in to request account deletion.',
  deleteRequestedOn: date => `Account deletion requested on ${date}. We will handle it in line with the law and you can cancel before then.`,
  aiShare: 'Share data with AI',
  aiShareDetail: 'Your messages, chat history and related details go to an external AI service so Kael can reply',
  aiShareFailed: 'Could not save your choice. Check your connection and try again.',
  aiShareLoading: 'Checking…',
  exportData: 'Download my data',
  exportTitle: 'Download my data',
  exportBody: 'Create a copy of the information NestScout holds about you, including your profile, requests, notifications, Kael history, consent choices and related records. You can save or share the file.',
  exportRun: 'Create data copy',
  exportBusy: 'Creating…',
  exportDone: 'Your copy is ready.',
  exportFailed: 'Could not create the data copy. Check your connection and try again.',
  exportSignedOut: 'Sign in to download your data.',
  exportShare: 'Save or share',
  consentTitle: 'How Kael uses your data',
  consentBody: [
    'To reply, Kael sends your message, earlier messages in the conversation, related request or job details, and enabled reply preferences to an external AI service.',
    'You can turn sharing off here at any time. When it is off, Kael cannot reply. Do not send passwords or payment details in messages. See the Privacy Policy for details.',
  ],
  consentNeeded: 'Your message was not sent. Turn on “Share data with AI” in Settings › Privacy if you agree to share your message and related details with an external AI service.',
  consentFailed: 'Could not check your agreement. Check your connection and try again.',
  consentChecking: 'Checking your sharing choice. Try sending again in a moment.',
};

export function settingsStrings(language: Language): SettingsStrings {
  return language === 'en' ? en : vi;
}
