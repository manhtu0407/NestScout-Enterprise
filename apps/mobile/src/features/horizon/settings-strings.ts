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
  privacyDetail: string;
  location: string;
  locationDetail: string;
  clearHistory: string;
  about: string;
  terms: string;
  privacyPolicy: string;
  privacyHeader: string;
  version: string;
  releaseEmpty: string;
  releaseCount: (count: number) => string;
  editProfile: string;
  profileLabel: (name: string) => string;
  saveError: string;
  appearanceNames: Record<Appearance, string>;
  languageNames: Record<Language, string>;
  languageNote: string;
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
  forgetLocations: string;
  forgetLocationsDetail: string;
  forgetLocationsBusy: string;
  forgetLocationsDone: string;
  forgetLocationsFailed: string;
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
  privacyDetail: 'Dữ liệu với Kael, tải xuống và xoá tài khoản',
  location: 'Vị trí',
  locationDetail: 'Quản lý trong cài đặt thiết bị',
  clearHistory: 'Xoá lịch sử trò chuyện',
  about: 'Giới thiệu',
  terms: 'Điều khoản dịch vụ',
  privacyPolicy: 'Chính sách quyền riêng tư',
  privacyHeader: 'Chính sách',
  version: 'Phiên bản',
  releaseEmpty: 'Phiên bản này chưa có ghi chú thay đổi.',
  releaseCount: count => `${count} thay đổi`,
  editProfile: 'Chỉnh sửa',
  profileLabel: name => `Thông tin cá nhân, ${name}`,
  saveError: 'Chưa lưu được cài đặt. Kiểm tra kết nối rồi thử lại.',
  appearanceNames: { system: 'Theo hệ thống', light: 'Sáng', dark: 'Tối' },
  languageNames: { vi: 'Tiếng Việt', en: 'English' },
  languageNote: 'Lựa chọn này áp dụng cho các màn hình đã có bản dịch.',
  themeToDark: 'Chuyển sang giao diện tối',
  themeToLight: 'Chuyển sang giao diện sáng',
  selected: 'Đang chọn',
  clearTitle: 'Xoá lịch sử trò chuyện?',
  clearBody: 'Tin nhắn với Kael ở chế độ này sẽ bị xoá vĩnh viễn. Một số thông tin an toàn vẫn có thể được lưu.',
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
  deleteBody: 'Sau 15 ngày, dữ liệu cá nhân sẽ bị xoá và tài khoản bị khóa. Nếu còn đơn đang mở hoặc khiếu nại, việc xoá chờ đến khi xử lý xong. Bạn có thể huỷ trong thời gian này. Sổ nợ và chứng từ vẫn được giữ theo pháp luật.',
  deleteConfirm: 'Gửi yêu cầu xoá',
  deleteCancel: 'Huỷ yêu cầu xoá',
  deleteKeep: 'Giữ tài khoản',
  deleteBusy: 'Đang xử lý…',
  deleteLoading: 'Đang kiểm tra trạng thái…',
  deleteFailed: 'Chưa gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.',
  deleteLoadFailed: 'Chưa kiểm tra được trạng thái yêu cầu xoá. Kiểm tra kết nối rồi thử lại.',
  deleteSignedOut: 'Đăng nhập để gửi yêu cầu xoá tài khoản.',
  deleteRequestedOn: date => `Đã gửi yêu cầu xoá tài khoản ngày ${date}. Sau 15 ngày kể từ ngày đó, dữ liệu cá nhân sẽ bị xoá và tài khoản không đăng nhập được nữa; nếu còn đơn đang mở hoặc khiếu nại thì chờ xử lý xong. Bạn có thể huỷ yêu cầu trước thời điểm đó.`,
  aiShare: 'Chia sẻ dữ liệu với Kael',
  aiShareDetail: 'Cần bật để Kael trả lời bạn',
  aiShareFailed: 'Chưa lưu được lựa chọn. Kiểm tra kết nối rồi thử lại.',
  forgetLocations: 'Xóa vị trí đã lưu',
  forgetLocationsDetail: 'Vị trí gửi kèm yêu cầu và điểm xuất phát của thợ',
  forgetLocationsBusy: 'Đang xóa…',
  forgetLocationsDone: 'Không còn vị trí nào được lưu.',
  forgetLocationsFailed: 'Chưa xóa được. Bấm để thử lại.',
  aiShareLoading: 'Đang kiểm tra…',
  exportData: 'Tải dữ liệu của tôi',
  exportTitle: 'Tải dữ liệu của tôi',
  exportBody: 'Tạo bản sao dữ liệu NestScout lưu về bạn: hồ sơ, yêu cầu, thông báo, lịch sử Kael và lựa chọn đồng ý.',
  exportRun: 'Tạo bản sao dữ liệu',
  exportBusy: 'Đang tạo…',
  exportDone: 'Bản sao đã sẵn sàng.',
  exportFailed: 'Chưa tạo được bản sao dữ liệu. Kiểm tra kết nối rồi thử lại.',
  exportSignedOut: 'Đăng nhập để tải dữ liệu của bạn.',
  exportShare: 'Lưu hoặc chia sẻ',
  consentBody: [
    'Kael gửi tin nhắn, ngữ cảnh trò chuyện tới dịch vụ AI bên ngoài để trả lời. Tắt bất cứ lúc nào, Kael sẽ không trả lời được. Đừng gửi mật khẩu, thông tin thanh toán.',
  ],
  consentNeeded: 'Tin nhắn chưa được gửi. Bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư.',
  consentFailed: 'Chưa kiểm tra được. Thử lại nhé.',
  consentChecking: 'Đang kiểm tra. Gửi lại sau giây lát.',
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
  privacyDetail: 'Kael data, downloads, and account deletion',
  location: 'Location',
  locationDetail: 'Manage in device settings',
  clearHistory: 'Clear chat history',
  about: 'About',
  terms: 'Terms of Service',
  privacyPolicy: 'Privacy Policy',
  privacyHeader: 'Policy',
  version: 'Version',
  releaseEmpty: 'No change notes for this version.',
  releaseCount: count => count === 1 ? '1 change' : `${count} changes`,
  editProfile: 'Edit',
  profileLabel: name => `Personal information, ${name}`,
  saveError: 'Could not save settings. Check your connection and try again.',
  appearanceNames: { system: 'System', light: 'Light', dark: 'Dark' },
  languageNames: { vi: 'Tiếng Việt', en: 'English' },
  languageNote: 'This choice applies to screens that have been translated.',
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
  deleteBody: 'You can request deletion of your account and personal data. After 15 days your personal data is deleted and the account can no longer sign in. If a job or dispute is still open, deletion waits until it is settled. You can cancel during those 15 days. Debt and payment records are kept as the law requires; see the Privacy Policy.',
  deleteConfirm: 'Send deletion request',
  deleteCancel: 'Cancel deletion request',
  deleteKeep: 'Keep account',
  deleteBusy: 'Working…',
  deleteLoading: 'Checking status…',
  deleteFailed: 'Could not send the request. Check your connection and try again.',
  deleteLoadFailed: 'Could not check the deletion request status. Check your connection and try again.',
  deleteSignedOut: 'Sign in to request account deletion.',
  deleteRequestedOn: date => `Account deletion requested on ${date}. 15 days after that date your personal data is deleted and the account can no longer sign in, or later if a job or dispute is still open. You can cancel before then.`,
  aiShare: 'Share data with Kael',
  aiShareDetail: 'Turn on so Kael can reply',
  aiShareFailed: 'Could not save your choice. Check your connection and try again.',
  forgetLocations: 'Delete saved locations',
  forgetLocationsDetail: 'Locations sent with requests and your work starting point',
  forgetLocationsBusy: 'Deleting…',
  forgetLocationsDone: 'No saved locations remain.',
  forgetLocationsFailed: 'Could not delete. Tap to try again.',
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
  consentBody: [
    'Kael sends your messages and chat context to an external AI service to reply. Turn it off anytime; Kael then cannot reply. Never send passwords or payment details.',
  ],
  consentNeeded: 'Your message was not sent. Turn on “Share data with Kael” in Settings › Privacy.',
  consentFailed: 'Could not check. Try again.',
  consentChecking: 'Checking. Send again in a moment.',
};

export function settingsStrings(language: Language): SettingsStrings {
  return language === 'en' ? en : vi;
}
