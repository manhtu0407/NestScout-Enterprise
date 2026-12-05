import type { PhoneRejection } from '../phone/vietnam-phone';
import type { AuthFailure } from './auth-gateway';
import type { Language } from '@/lib/preferences';

export const phoneMessages: Record<PhoneRejection, string> = {
  empty: 'Nhập số điện thoại di động của bạn.',
  invalid_characters: 'Chỉ dùng chữ số, có thể bắt đầu bằng dấu +.',
  unsupported_country: 'Hiện chỉ hỗ trợ số di động Việt Nam (+84).',
  invalid_number: 'Đây không phải số di động Việt Nam hợp lệ.',
};

export const authMessages: Record<AuthFailure, string> = {
  invalid_code: 'Mã chưa đúng. Kiểm tra lại và thử lần nữa.',
  expired_code: 'Mã không đúng hoặc đã hết hạn. Kiểm tra lại hoặc yêu cầu mã mới.',
  rate_limited: 'Bạn thử quá nhiều lần. Vui lòng chờ một lát.',
  signup_disabled: 'Hiện chưa thể tạo tài khoản mới. Vui lòng thử lại sau.',
  provider_unavailable: 'Cách đăng nhập này hiện chưa dùng được. Hãy thử cách khác.',
  network: 'Không kết nối được. Kiểm tra mạng rồi thử lại.',
  cancelled: 'Bạn đã hủy đăng nhập. Chọn lại một cách đăng nhập để tiếp tục.',
  invalid_credentials: 'Email hoặc mật khẩu chưa đúng.',
  email_not_confirmed: 'Email này chưa được xác nhận. Mở liên kết xác nhận trong hộp thư rồi đăng nhập lại.',
  email_taken: 'Email này đã được dùng. Hãy đăng nhập hoặc dùng Email khác.',
  weak_password: 'Mật khẩu quá dễ đoán. Hãy chọn mật khẩu dài và khó đoán hơn.',
  unknown: 'Đăng nhập chưa thành công. Vui lòng thử lại.',
};

export const signInCopy = {
  roles: {
    client: { label: 'Khách hàng', title: 'Chào mừng trở lại' },
    worker: { label: 'Thợ', title: 'Sẵn sàng nhận việc' },
  },
  switchLabel: 'Đăng nhập với vai trò',
  phoneLabel: 'Số điện thoại di động',
  phonePlaceholder: '912 345 678',
  phonePrefix: '+84',
  or: 'hoặc',
  wrongNumber: 'Nhầm số?',
  sendCode: 'Gửi mã xác thực',
  codeTitle: 'Nhập mã xác thực',
  codeLabel: 'Mã xác thực 6 chữ số',
  verify: 'Xác nhận',
  verified: 'Đã xác thực',
  resend: 'Gửi lại mã',
  resendIn: (seconds: number) => `Gửi lại mã sau ${seconds}s`,
  changeNumber: 'Dùng số khác',
  back: 'Quay lại',
  codeSent: (masked: string) => `Mã gồm 6 chữ số đã được gửi tới ${masked}.`,
  enterAllDigits: 'Nhập đủ 6 chữ số.',
  footnote: 'Bằng việc tiếp tục, bạn đồng ý để NestScout gửi một tin nhắn xác thực tới số này.',
} as const;

export const emailMessages = {
  email_empty: 'Nhập địa chỉ Email của bạn.',
  email_invalid: 'Địa chỉ Email chưa hợp lệ.',
  password_empty: 'Nhập mật khẩu.',
  password_too_short: (min: number) => `Mật khẩu cần ít nhất ${min} ký tự.`,
  password_weak: 'Mật khẩu chưa đủ mạnh. Thêm chữ hoa, chữ số hoặc ký tự đặc biệt.',
  confirm_empty: 'Nhập lại mật khẩu để xác nhận.',
  confirm_mismatch: 'Mật khẩu nhập lại chưa khớp.',
} as const;

export const emailCopy = {
  signUpTitle: 'Tạo tài khoản',
  signInTitle: 'Đăng nhập bằng Email',
  signUpSubtitle: 'Dùng Email và mật khẩu nếu bạn không muốn dùng số điện thoại, Google hay Apple.',
  signInSubtitle: 'Nhập Email và mật khẩu bạn đã dùng để tạo tài khoản.',
  emailLabel: 'Email',
  emailPlaceholder: 'ten@gmail.com',
  passwordLabel: 'Mật khẩu',
  passwordPlaceholder: 'Ít nhất 8 ký tự',
  confirmLabel: 'Nhập lại mật khẩu',
  confirmPlaceholder: 'Nhập lại mật khẩu',
  showPassword: 'Hiện mật khẩu',
  hidePassword: 'Ẩn mật khẩu',
  signUp: 'Tạo tài khoản',
  signIn: 'Đăng nhập',
  haveAccountPrompt: 'Đã có tài khoản?',
  needAccountPrompt: 'Chưa có tài khoản?',
  haveAccount: 'Đã có tài khoản? Đăng nhập',
  needAccount: 'Chưa có tài khoản? Tạo tài khoản',
  sentTitle: 'Kiểm tra Email của bạn',
  sentBody: (email: string) => `Chúng tôi đã gửi liên kết xác nhận tới ${email}. Sau khi xác nhận, quay lại đây và đăng nhập bằng Email và mật khẩu.`,
  footnote: 'Bằng việc tiếp tục, bạn đồng ý để NestScout tạo tài khoản bằng Email này.',
} as const;

const englishPhoneMessages: typeof phoneMessages = {
  empty: 'Enter your mobile phone number.',
  invalid_characters: 'Use digits only. The number can start with +.',
  unsupported_country: 'Only Vietnamese mobile numbers (+84) are currently supported.',
  invalid_number: 'Enter a valid Vietnamese mobile number.',
};

const englishAuthMessages: typeof authMessages = {
  invalid_code: 'That code is incorrect. Check it and try again.',
  expired_code: 'The code is incorrect or expired. Check it or request a new one.',
  rate_limited: 'Too many attempts. Please wait a moment.',
  signup_disabled: 'New accounts are temporarily unavailable. Please try again later.',
  provider_unavailable: 'This sign-in option is currently unavailable. Try another option.',
  network: 'Could not connect. Check your connection and try again.',
  cancelled: 'Sign-in was cancelled. Choose a sign-in option to continue.',
  invalid_credentials: 'The email address or password is incorrect.',
  email_not_confirmed: 'Open the confirmation link in your inbox, then sign in again.',
  email_taken: 'This email address is already in use. Sign in or use a different address.',
  weak_password: 'Choose a longer, harder-to-guess password.',
  unknown: 'Could not sign in. Please try again.',
};

const englishSignInCopy = {
  ...signInCopy,
  roles: {
    client: { label: 'Customer', title: 'Welcome back' },
    worker: { label: 'Professional', title: 'Ready to take jobs' },
  },
  switchLabel: 'Sign in as',
  phoneLabel: 'Mobile phone number',
  or: 'or',
  wrongNumber: 'Wrong number?',
  sendCode: 'Send verification code',
  codeTitle: 'Enter your verification code',
  codeLabel: 'Six-digit verification code',
  verify: 'Verify',
  verified: 'Verified',
  resend: 'Resend code',
  resendIn: (seconds: number) => `Resend code in ${seconds}s`,
  changeNumber: 'Use another number',
  back: 'Back',
  codeSent: (masked: string) => `We sent a six-digit code to ${masked}.`,
  enterAllDigits: 'Enter all six digits.',
  footnote: 'By continuing, you agree to receive a verification text from NestScout at this number.',
};

const englishEmailMessages = {
  email_empty: 'Enter your email address.',
  email_invalid: 'Enter a valid email address.',
  password_empty: 'Enter your password.',
  password_too_short: (min: number) => `Use at least ${min} characters.`,
  password_weak: 'Use a stronger password with uppercase letters, numbers, or symbols.',
  confirm_empty: 'Enter your password again to confirm it.',
  confirm_mismatch: 'The passwords do not match.',
};

const englishEmailCopy = {
  ...emailCopy,
  signUpTitle: 'Create an account',
  signInTitle: 'Sign in with email',
  signUpSubtitle: 'Use email and a password to create your account.',
  signInSubtitle: 'Enter the email address and password you used to create your account.',
  emailPlaceholder: 'name@example.com',
  passwordLabel: 'Password',
  passwordPlaceholder: 'At least 8 characters',
  confirmLabel: 'Confirm password',
  confirmPlaceholder: 'Enter your password again',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  signUp: 'Create account',
  signIn: 'Sign in',
  haveAccountPrompt: 'Already have an account?',
  needAccountPrompt: 'New here?',
  haveAccount: 'Already have an account? Sign in',
  needAccount: 'New here? Create an account',
  sentTitle: 'Check your email',
  sentBody: (email: string) => `We sent a confirmation link to ${email}. Confirm your email, then return here to sign in.`,
  footnote: 'By continuing, you agree to create a NestScout account with this email address.',
};

const vietnameseAuthCopy = { authMessages, phoneMessages, signInCopy, emailMessages, emailCopy };
const englishAuthCopy = { authMessages: englishAuthMessages, phoneMessages: englishPhoneMessages, signInCopy: englishSignInCopy, emailMessages: englishEmailMessages, emailCopy: englishEmailCopy };

export function authCopy(language: Language) {
  return language === 'en' ? englishAuthCopy : vietnameseAuthCopy;
}
