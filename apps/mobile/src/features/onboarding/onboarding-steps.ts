import type { Language } from '@/lib/preferences';

import type { GuideTargetId } from './onboarding-guides';
import type { OnboardingRole } from './onboarding-record';

export type { OnboardingRole };
export type OnboardingTargetId = 'composer' | 'autonomy' | 'menu' | 'screen-header' | GuideTargetId;
export type OnboardingAction = 'next' | 'finish' | 'openMenu' | 'openPrivacy' | 'openProfile' | 'openHelp';

export type OnboardingStepAction = Readonly<{ label: string; action: OnboardingAction }>;

export type OnboardingStep = Readonly<{
  id: string;
  target: OnboardingTargetId | null;
  title: string;
  body: string;
  note?: string;
  primary: OnboardingStepAction;
  links: readonly OnboardingStepAction[];
}>;

export type OnboardingContext = Readonly<{
  language: Language;
  consentNeeded: boolean;
  profileIncomplete: boolean;
  available: ReadonlySet<OnboardingTargetId>;
}>;

export type OnboardingChrome = Readonly<{ skip: string; back: string; stepOf: (step: number, total: number) => string; dialog: string }>;

type Copy = Readonly<{
  chrome: OnboardingChrome;
  next: string;
  start: string;
  finish: string;
  openMenu: string;
  openPrivacy: string;
  openProfile: string;
  openHelp: string;
  client: Readonly<{ welcomeTitle: string; welcomeBody: string; composerTitle: string; composerBody: string; consentNote: string; autonomyTitle: string; autonomyBody: string; menuTitle: string; menuBody: string }>;
  worker: Readonly<{ welcomeTitle: string; welcomeBody: string; composerTitle: string; composerBody: string; consentNote: string; autonomyTitle: string; autonomyBody: string; menuTitle: string; menuBody: string; menuProfileBody: string }>;
}>;

const vi: Copy = {
  chrome: { skip: 'Bỏ qua', back: 'Quay lại', stepOf: (step, total) => `${step}/${total}`, dialog: 'Hướng dẫn làm quen NestScout' },
  next: 'Tiếp',
  start: 'Bắt đầu',
  finish: 'Bắt đầu với Kael',
  openMenu: 'Mở menu',
  openPrivacy: 'Mở Quyền riêng tư',
  openProfile: 'Hoàn thiện hồ sơ',
  openHelp: 'Xem hướng dẫn chi tiết',
  client: {
    welcomeTitle: 'Chào mừng đến NestScout',
    welcomeBody: 'Kael giúp bạn đi từ việc cần làm đến thợ phù hợp và báo giá rõ ràng. Xem nhanh cách bắt đầu, chưa đầy một phút.',
    composerTitle: 'Kể cho Kael việc cần làm',
    composerBody: 'Mô tả bằng lời của bạn, ví dụ “vòi nước bếp bị rò”. Kael sẽ hỏi lại những gì còn thiếu rồi chuẩn bị bản nháp. Yêu cầu chỉ được gửi sau khi bạn xác nhận.',
    consentNote: 'Lần đầu, hãy bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư để Kael có thể trả lời.',
    autonomyTitle: 'Chọn cách Kael làm việc',
    autonomyBody: 'Bạn có thể để Kael hỏi từng thông tin, hoặc tiếp tục chuẩn bị yêu cầu rồi hỏi bạn trước khi chốt thông tin, thợ hoặc giá. Bạn đổi lựa chọn này bất cứ lúc nào.',
    menuTitle: 'Mọi thứ trong menu',
    menuBody: 'Chọn dịch vụ có sẵn, theo dõi yêu cầu, quyết định báo giá, xem thông báo và quay lại các cuộc trò chuyện cũ.',
  },
  worker: {
    welcomeTitle: 'Chào mừng bạn đến với vai trò Thợ',
    welcomeBody: 'NestScout mời bạn những việc phù hợp. Kael giúp bạn theo dõi việc và thu nhập; bạn luôn là người quyết định. Xem nhanh cách bắt đầu.',
    composerTitle: 'Hỏi Kael về công việc',
    composerBody: 'Hỏi về việc được giao, bước tiếp theo hay cách xử lý một tình huống. Kael giải thích và gợi ý, quyết định vẫn là của bạn.',
    consentNote: 'Lần đầu, hãy bật “Chia sẻ dữ liệu với Kael” trong Cài đặt › Quyền riêng tư để Kael có thể trả lời.',
    autonomyTitle: 'Chọn mức Kael hỗ trợ',
    autonomyBody: 'Nút ở khung nhập quyết định mức Kael tự xử lý lời mời giúp bạn, chạm một lần là đổi ngay. Hướng dẫn này không đổi lựa chọn của bạn. Mọi việc nhận được đều hiện trong Đã nhận việc, và thông báo cho bạn biết khi có thay đổi.',
    menuTitle: 'Việc, thu nhập và hồ sơ trong menu',
    menuBody: 'Bật “Đang nhận việc”, xem Việc mới, Thu nhập và Rút tiền, và quản lý hồ sơ nghề của bạn. Thanh toán chưa kết nối, nên thu nhập hiện chỉ ghi nhận việc đã nghiệm thu.',
    menuProfileBody: 'Hồ sơ của bạn còn thiếu một số mục. Hoàn thiện hồ sơ để bật “Đang nhận việc” và bắt đầu nhận việc.',
  },
};

const en: Copy = {
  chrome: { skip: 'Skip', back: 'Back', stepOf: (step, total) => `${step}/${total}`, dialog: 'NestScout welcome tour' },
  next: 'Next',
  start: 'Get started',
  finish: 'Start with Kael',
  openMenu: 'Open the menu',
  openPrivacy: 'Open Privacy',
  openProfile: 'Complete your profile',
  openHelp: 'Open the detailed guides',
  client: {
    welcomeTitle: 'Welcome to NestScout',
    welcomeBody: 'Kael takes you from the job you need done to the right worker and a clear quote. A quick look, under a minute.',
    composerTitle: 'Tell Kael what needs doing',
    composerBody: 'Describe it in your own words, like “the kitchen tap is leaking”. Kael asks about anything missing, then prepares a draft. Nothing is sent until you confirm.',
    consentNote: 'The first time, turn on “Share data with Kael” in Settings › Privacy so Kael can reply.',
    autonomyTitle: 'Choose how Kael works',
    autonomyBody: 'Kael can check with you at each step, or keep preparing your request and ask before confirming details, the worker or the price. You can change this choice at any time.',
    menuTitle: 'Find everything in the menu',
    menuBody: 'Pick a service, follow your requests, decide on quotes, read notifications and return to earlier conversations.',
  },
  worker: {
    welcomeTitle: 'Welcome to NestScout for service pros',
    welcomeBody: 'NestScout invites you to jobs that fit. Kael helps you follow your work and earnings, and you always decide. Here’s a quick guide to get started.',
    composerTitle: 'Ask Kael about your jobs',
    composerBody: 'Ask about an assigned job, the next step or how to handle a situation. Kael explains and suggests; the decision stays yours.',
    consentNote: 'The first time, turn on “Share data with Kael” in Settings › Privacy so Kael can reply.',
    autonomyTitle: 'Choose how much Kael handles',
    autonomyBody: 'The button by the message box sets how much of an invitation Kael handles for you, and one tap switches it. This guide never changes your choice. Every job you take shows under Accepted jobs, and notifications tell you when something changes.',
    menuTitle: 'Find jobs, earnings and your profile in the menu',
    menuBody: 'Turn on “Accepting jobs”, open New jobs, Earnings and Payout, and manage your trade profile. Payments are not connected yet, so earnings only record accepted jobs for now.',
    menuProfileBody: 'Your profile is missing a few items. Complete it to turn on “Accepting jobs” and start taking work.',
  },
};

const copyByLanguage: Readonly<Record<Language, Copy>> = { vi, en };

export function onboardingChrome(language: Language): OnboardingChrome {
  return copyByLanguage[language].chrome;
}

export function onboardingSteps(role: OnboardingRole, context: OnboardingContext): readonly OnboardingStep[] {
  const copy = copyByLanguage[context.language];
  const text = role === 'worker' ? copy.worker : copy.client;
  const next = { label: copy.next, action: 'next' } as const;
  const privacyLink: OnboardingStepAction = { label: copy.openPrivacy, action: 'openPrivacy' };
  const menuLinks: OnboardingStepAction[] = [{ label: copy.openMenu, action: 'openMenu' }, { label: copy.openHelp, action: 'openHelp' }];
  if (role === 'worker' && context.profileIncomplete) menuLinks.push({ label: copy.openProfile, action: 'openProfile' });
  if (context.consentNeeded) menuLinks.push(privacyLink);
  const menuBody = role === 'worker' && context.profileIncomplete ? copy.worker.menuProfileBody : text.menuBody;
  const steps: OnboardingStep[] = [
    { id: 'welcome', target: null, title: text.welcomeTitle, body: text.welcomeBody, primary: { label: copy.start, action: 'next' }, links: [] },
    { id: 'composer', target: 'composer', title: text.composerTitle, body: text.composerBody, ...(context.consentNeeded ? { note: text.consentNote } : {}), primary: next, links: [] },
    { id: 'autonomy', target: 'autonomy', title: text.autonomyTitle, body: text.autonomyBody, primary: next, links: [] },
    { id: 'menu', target: 'menu', title: text.menuTitle, body: menuBody, primary: { label: copy.finish, action: 'finish' }, links: menuLinks },
  ];
  const visible = steps.filter(step => step.target === null || context.available.has(step.target));
  const last = visible[visible.length - 1];
  if (last === undefined || last.primary.action !== 'next') return visible;
  return [...visible.slice(0, -1), { ...last, primary: { label: copy.finish, action: 'finish' } }];
}
