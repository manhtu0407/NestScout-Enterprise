import type { IconName } from '@/features/shared';
import type { Language } from '@/lib/preferences';

import type { GuideRef, OnboardingRole } from './onboarding-record';

export type GuideStatus = 'active' | 'upcoming' | 'unconfirmed';

export type GuideTargetId =
  | 'requests-tabs'
  | 'requests-first'
  | 'quotes-first'
  | 'saved-first'
  | 'notifications-list'
  | 'profile-tabs'
  | 'jobs-first'
  | 'earnings-summary';

export type GuideCapability = 'deposit' | 'paymentConfirmation' | 'payout';

export type GuideCapabilities = Readonly<Record<GuideCapability, boolean | null>>;

export const defaultCapabilities: GuideCapabilities = { deposit: false, paymentConfirmation: false, payout: null };

export type GuideActionKind =
  | 'openRequests'
  | 'openQuotes'
  | 'openSaved'
  | 'openSettings'
  | 'openProfile'
  | 'openAreas'
  | 'openOffers'
  | 'openHolding'
  | 'openAssigned'
  | 'openEarnings'
  | 'openPayout';

export const guideActionTargets: Readonly<Record<GuideActionKind, string>> = {
  openRequests: 'requests',
  openQuotes: 'quotes',
  openSaved: 'saved',
  openSettings: 'settings',
  openProfile: 'worker-profile',
  openAreas: 'worker-areas',
  openOffers: 'worker-offers',
  openHolding: 'worker-holding',
  openAssigned: 'worker-assigned',
  openEarnings: 'worker-earnings',
  openPayout: 'worker-payout',
};

type Localized<T> = Readonly<Record<Language, T>>;

type StepCopy = Localized<Readonly<{ title: string; body: string; note?: string }>>;

export type GuideStep = Readonly<{
  id: string;
  icon: IconName;
  capability?: GuideCapability;
  target?: GuideTargetId;
  copy: StepCopy;
  readyCopy?: StepCopy;
  action?: Readonly<{ kind: GuideActionKind; label: Localized<string> }>;
}>;

export function stepStatus(step: GuideStep, capabilities: GuideCapabilities): GuideStatus {
  if (step.capability === undefined) return 'active';
  const state = capabilities[step.capability];
  return state === null ? 'unconfirmed' : state ? 'active' : 'upcoming';
}

export function stepCopy(step: GuideStep, language: Language, capabilities: GuideCapabilities): StepCopy[Language] {
  return stepStatus(step, capabilities) === 'active' && step.readyCopy !== undefined ? step.readyCopy[language] : step.copy[language];
}

export type GuideKind = 'contextual' | 'journey';

export type GuideDefinition = Readonly<{
  ref: GuideRef;
  kind: GuideKind;
  title: Localized<string>;
  summary: Localized<string>;
  steps: readonly GuideStep[];
}>;

export type GuideChrome = Readonly<{
  later: string;
  back: string;
  next: string;
  done: string;
  close: string;
  upcoming: string;
  targetMissing: string;
  targetOffscreen: string;
  targetCovered: string;
  stepOf: (step: number, total: number) => string;
  dialog: (title: string) => string;
}>;

const chromeByLanguage: Localized<GuideChrome> = {
  vi: {
    later: 'Để sau',
    back: 'Quay lại',
    next: 'Tiếp',
    done: 'Đã hiểu',
    close: 'Đóng',
    upcoming: 'Sắp có',
    targetMissing: 'Phần được nhắc tới chưa hiển thị lúc này, ví dụ khi chưa có mục nào để xem.',
    targetOffscreen: 'Phần được nhắc tới đang nằm ngoài màn hình. Hãy cuộn để xem.',
    targetCovered: 'Thẻ hướng dẫn đang che phần được nhắc tới. Hãy cuộn để đưa nó ra chỗ trống.',
    stepOf: (step, total) => `${step}/${total}`,
    dialog: title => `Hướng dẫn: ${title}`,
  },
  en: {
    later: 'Later',
    back: 'Back',
    next: 'Next',
    done: 'Got it',
    close: 'Close',
    upcoming: 'Coming soon',
    targetMissing: 'The part mentioned is not on screen right now, for example when there is nothing to show yet.',
    targetOffscreen: 'The part mentioned is off screen. Scroll to see it.',
    targetCovered: 'This card is covering the part mentioned. Scroll to bring it into a clear spot.',
    stepOf: (step, total) => `${step}/${total}`,
    dialog: title => `Guide: ${title}`,
  },
};

export function guideChrome(language: Language): GuideChrome {
  return chromeByLanguage[language];
}

function step(id: string, icon: IconName, capability: GuideCapability | null, vi: { title: string; body: string; note?: string }, en: { title: string; body: string; note?: string }, action?: { kind: GuideActionKind; vi: string; en: string }, ready?: { vi: { title: string; body: string; note?: string }; en: { title: string; body: string; note?: string } }): GuideStep {
  return {
    id,
    icon,
    copy: { vi, en },
    ...(capability === null ? {} : { capability }),
    ...(ready === undefined ? {} : { readyCopy: ready }),
    ...(action === undefined ? {} : { action: { kind: action.kind, label: { vi: action.vi, en: action.en } } }),
  };
}

function aim<T extends Readonly<Record<string, GuideStep>>>(steps: T, targets: Readonly<Partial<Record<keyof T, GuideTargetId>>>): T {
  return Object.fromEntries(Object.entries(steps).map(([key, value]) => {
    const target = targets[key as keyof T];
    return [key, target === undefined ? value : { ...value, target }];
  })) as T;
}

const customerSteps = {
  ask: step('ask', 'chat', null,
    { title: 'Kể việc cần làm cho Kael', body: 'Mô tả bằng lời của bạn, ví dụ “vòi nước bếp bị rò”. Kael hỏi lại những gì còn thiếu rồi chuẩn bị bản nháp yêu cầu. Chọn một dịch vụ trong menu cũng điền sẵn phần mở đầu cho bạn.' },
    { title: 'Tell Kael what needs doing', body: 'Describe it in your own words, like “the kitchen tap is leaking”. Kael asks about anything missing, then prepares a draft request. Picking a service in the menu also fills in an opening line for you.' }),
  confirm: step('confirm', 'check', null,
    { title: 'Bạn xác nhận trước khi gửi', body: 'Kael chỉ chuẩn bị bản nháp. Yêu cầu chỉ được gửi đi sau khi bạn tự xác nhận trong ứng dụng.', note: 'Để Kael trả lời, hãy bật “Chia sẻ dữ liệu với AI” trong Cài đặt › Quyền riêng tư.' },
    { title: 'You confirm before anything is sent', body: 'Kael only prepares the draft. The request is sent only after you confirm it yourself in the app.', note: 'For Kael to reply, turn on “Share data with AI” in Settings › Privacy.' },
    { kind: 'openSettings', vi: 'Mở Cài đặt', en: 'Open Settings' }),
  dispatch: step('dispatch', 'bolt', null,
    { title: 'Hệ thống mời thợ phù hợp', body: 'Sau khi gửi, yêu cầu nằm ở tab Đang chờ trong lúc thợ phù hợp được mời. Nếu chưa ai trả lời, bạn có thể mời lại, chọn đúng loại dịch vụ hoặc hủy yêu cầu khi nút đó hiện ra.' },
    { title: 'The system invites suitable workers', body: 'Once sent, the request waits under Pending while suitable workers are invited. If nobody answers you can invite again, choose the right service type or cancel when those options appear.' }),
  quotes: step('quotes', 'receipt', null,
    { title: 'Xem kỹ báo giá rồi mới quyết định', body: 'Báo giá ghi phạm vi, số tiền và thời hạn hiệu lực, và có thể có nhiều phiên bản. Chấp nhận báo giá là thỏa thuận về phạm vi và giá, chưa phải thanh toán và chưa tự có lịch hay thợ.', note: 'Hướng dẫn này không chấp nhận hay từ chối báo giá nào.' },
    { title: 'Read each quote before deciding', body: 'A quote states the scope, the amount and how long it stays valid, and can have several versions. Accepting a quote agrees the scope and price only. It is not a payment and does not by itself create a booking or a worker.', note: 'This guide never accepts or declines a quote for you.' },
    { kind: 'openQuotes', vi: 'Mở Báo giá', en: 'Open Quotes' }),
  deposit: step('deposit', 'wallet', 'deposit',
    { title: 'Đặt cọc giữ lịch', body: 'Khi thợ giữ lịch cho bạn, bạn sẽ xem điều khoản đặt cọc và hoàn tiền. Đặt cọc bằng mã QR sắp ra mắt: hiện ứng dụng chưa nhận khoản thanh toán nào và không có mã nào để chuyển tiền.' },
    { title: 'Deposit to hold the slot', body: 'When a worker holds a slot for you, you will see the deposit and refund terms. Paying the deposit by QR code is coming soon: the app does not take any payment yet and there is no code to transfer money to.' },
    undefined,
    {
      vi: { title: 'Đặt cọc giữ lịch', body: 'Khi thợ giữ lịch cho bạn, bạn xem điều khoản đặt cọc và hoàn tiền rồi tự quyết định có đặt cọc hay không. Lịch chỉ được giữ chắc sau khi khoản cọc được ghi nhận.' },
      en: { title: 'Deposit to hold the slot', body: 'When a worker holds a slot for you, you see the deposit and refund terms and decide yourself whether to pay. The slot is only secured once the deposit is recorded.' },
    }),
  track: step('track', 'requests', null,
    { title: 'Theo dõi từng bước', body: 'Mỗi yêu cầu đi qua các bước: Đã gửi, Có báo giá, Chấp nhận, Ghép thợ, Thực hiện, Nghiệm thu. Chạm vào một yêu cầu để xem chi tiết, chọn giờ ưu tiên hoặc đề nghị đổi lịch. Đổi lịch hay hủy việc đã giao chỉ có hiệu lực khi bên kia đồng ý.' },
    { title: 'Follow each step', body: 'Every request moves through Sent, Quoted, Accepted, Matched, In progress and Review. Tap a request for details, a preferred time or a reschedule proposal. Rescheduling or cancelling an assigned job only takes effect once the other side agrees.' },
    { kind: 'openRequests', vi: 'Mở Yêu cầu của tôi', en: 'Open My requests' }),
  accept: step('accept', 'check', null,
    { title: 'Nghiệm thu kết quả', body: 'Khi thợ gửi kết quả, bạn có thể nghiệm thu, yêu cầu thợ sửa lại hoặc khiếu nại. Nghiệm thu không phải là thanh toán. Khiếu nại chỉ ghi nhận bất đồng để nhân viên xem xét; Kael không phán quyết và không hoàn tiền.' },
    { title: 'Review the finished work', body: 'When the worker submits the result you can accept it, ask for a correction or dispute it. Accepting is not a payment. A dispute only records the disagreement for staff review; Kael does not decide it or refund anything.' }),
  review: step('review', 'star', null,
    { title: 'Đánh giá và lưu thợ', body: 'Sau khi việc xong, bạn có thể đánh giá thợ và lưu lại để tìm nhanh lần sau trong mục Thợ đã lưu.' },
    { title: 'Rate and save your worker', body: 'Once a job is done you can rate the worker and save them, so they are easy to find later under Saved workers.' },
    { kind: 'openSaved', vi: 'Mở Thợ đã lưu', en: 'Open Saved workers' }),
  aftercare: step('aftercare', 'help', null,
    { title: 'Nếu có vấn đề sau khi xong việc', body: 'Bạn có thể nhờ Kael mở yêu cầu hậu mãi cho việc đã hoàn tất, sau khi bạn xác nhận. Đây chỉ là yêu cầu để nhân viên xem xét, không phải cam kết bảo hành, miễn phí hay hoàn tiền.', note: 'Nếu Kael báo chưa hỗ trợ, hãy gửi yêu cầu hỗ trợ trong Trợ giúp.' },
    { title: 'If something is wrong after the job', body: 'You can ask Kael to open an aftercare request for a completed job, once you confirm. It is only a request for staff to review, not a warranty, free work or a refund.', note: 'If Kael says it cannot do this yet, send a support request from Help.' }),
  notify: step('notify', 'bell', null,
    { title: 'Thông báo giúp bạn không bỏ lỡ', body: 'Báo giá mới, thay đổi trạng thái và nhắc việc xuất hiện ở đây và trên biểu tượng menu. Chạm vào thông báo để mở đúng yêu cầu.' },
    { title: 'Notifications keep you in the loop', body: 'New quotes, status changes and reminders appear here and as a badge on the menu. Tap a notification to open the matching request.' }),
};

const workerSteps = {
  access: step('access', 'user', null,
    { title: 'Quyền Thợ', body: 'Vai trò Thợ chỉ mở khi tài khoản đã được NestScout cấp quyền. Nếu chưa có quyền, bạn vẫn dùng đầy đủ vai trò Khách hàng.' },
    { title: 'Service pro access', body: 'The Service pro role only opens once NestScout has granted your account access. Without it you can still use the Customer role in full.' }),
  profile: step('profile', 'user', null,
    { title: 'Hoàn thiện hồ sơ nghề', body: 'Hồ sơ cần giới thiệu bản thân, ít nhất một kỹ năng và một dịch vụ nhận. Giấy tờ tùy thân chỉ nhân viên xác minh xem được và cần có để niêm yết hồ sơ công khai.' },
    { title: 'Complete your trade profile', body: 'Your profile needs an introduction, at least one skill and one service you take. Your ID is visible to verification staff only and is needed to list your profile publicly.' },
    { kind: 'openProfile', vi: 'Mở Hồ sơ', en: 'Open Profile' }),
  areas: step('areas', 'grid', null,
    { title: 'Chọn khu vực và dịch vụ', body: 'Tab Khu vực cho bạn chọn dịch vụ nhận. Việc chỉ được mời khi khớp khu vực và dịch vụ bạn chọn.' },
    { title: 'Choose areas and services', body: 'The Areas tab lets you choose the services you take. You are only invited to jobs that match your area and services.' },
    { kind: 'openAreas', vi: 'Mở Khu vực', en: 'Open Areas' }),
  online: step('online', 'bolt', null,
    { title: 'Bật “Đang nhận việc”', body: 'Công tắc ở đầu menu cho hệ thống biết bạn sẵn sàng nhận việc. Nếu hồ sơ còn thiếu mục, chạm công tắc sẽ đưa bạn tới phần cần bổ sung thay vì bật.' },
    { title: 'Turn on “Accepting jobs”', body: 'The switch at the top of the menu tells the system you are ready for work. If your profile is missing items, tapping it takes you to what is missing instead of switching on.' }),
  offers: step('offers', 'bolt', null,
    { title: 'Đọc kỹ lời mời nhận việc', body: 'Mỗi lời mời có mô tả, khu vực, số tiền và thời hạn trả lời. Bạn tự quyết định nhận hay từ chối; việc hết hạn sẽ tự biến mất.', note: 'Hướng dẫn này không nhận hay từ chối việc nào thay bạn.' },
    { title: 'Read each job offer carefully', body: 'Each offer shows a description, the area, the amount and how long you have to answer. You decide to accept or decline; an expired offer simply disappears.', note: 'This guide never accepts or declines a job for you.' },
    { kind: 'openOffers', vi: 'Mở Việc mới', en: 'Open New jobs' }),
  hold: step('hold', 'clock', 'deposit',
    { title: 'Chờ khách đặt cọc', body: 'Khi nhận một việc cần đặt cọc, lịch của bạn chỉ được giữ tạm trong thời gian ngắn. Việc chưa được giao cho đến khi khách đặt cọc. Đặt cọc bằng mã QR sắp ra mắt, nên hiện chưa có khoản cọc nào được ghi nhận trong ứng dụng.' },
    { title: 'Waiting for the customer’s deposit', body: 'When you accept a job that needs a deposit, your slot is only held briefly. The job is not yours until the customer pays the deposit. Deposit by QR is coming soon, so no deposit can be recorded in the app yet.' },
    { kind: 'openHolding', vi: 'Mở Chờ khách cọc', en: 'Open Awaiting deposit' },
    {
      vi: { title: 'Chờ khách đặt cọc', body: 'Khi nhận một việc cần đặt cọc, lịch của bạn chỉ được giữ tạm trong thời gian ngắn. Việc chỉ thuộc về bạn sau khi khoản cọc của khách được ghi nhận.' },
      en: { title: 'Waiting for the customer’s deposit', body: 'When you accept a job that needs a deposit, your slot is only held briefly. The job is only yours once the customer’s deposit is recorded.' },
    }),
  progress: step('progress', 'pin', null,
    { title: 'Từ nhận việc đến làm việc', body: 'Với việc đã nhận, bạn lần lượt báo Đang đến, Đã đến nơi và Bắt đầu làm. Có thể tạm dừng khi gián đoạn hoặc lo ngại an toàn, báo chậm, và đề xuất đổi phạm vi hay giá để khách duyệt.' },
    { title: 'From accepted to working', body: 'For an accepted job you mark On the way, Arrived and Started in turn. You can pause for an interruption or a safety concern, report a delay, and propose a scope or price change for the customer to approve.' },
    { kind: 'openAssigned', vi: 'Mở Đã nhận việc', en: 'Open Accepted jobs' }),
  submit: step('submit', 'check', null,
    { title: 'Nộp kết quả', body: 'Khi xong, bạn nộp mô tả kết quả để khách nghiệm thu. Khách có thể nghiệm thu, yêu cầu chỉnh sửa hoặc khiếu nại. Nghiệm thu chưa phải là thanh toán.' },
    { title: 'Submit your result', body: 'When finished you submit a description of the result for the customer to review. They can accept it, ask for a correction or dispute it. Acceptance is not a payment.' }),
  earnings: step('earnings', 'wallet', 'paymentConfirmation',
    { title: 'Thu nhập', body: 'Màn hình này ghi nhận các việc khách đã nghiệm thu. Việc được nghiệm thu chưa tạo ra số dư: số dư chỉ có khi thanh toán được xác nhận, và phần xác nhận thanh toán hiện chưa kết nối.' },
    { title: 'Earnings', body: 'This screen records the jobs customers accepted. An accepted job does not create a balance: a balance only exists once a payment is confirmed, and payment confirmation is not connected yet.' },
    { kind: 'openEarnings', vi: 'Mở Thu nhập', en: 'Open Earnings' },
    {
      vi: { title: 'Thu nhập', body: 'Màn hình này ghi nhận các việc khách đã nghiệm thu và các khoản thanh toán đã được xác nhận. Số dư chỉ gồm khoản đã được xác nhận.' },
      en: { title: 'Earnings', body: 'This screen records the jobs customers accepted and the payments that were confirmed. Your balance only includes confirmed payments.' },
    }),
  payout: step('payout', 'send', 'payout',
    { title: 'Rút tiền', body: 'Bạn có thể lưu tài khoản ngân hàng chính chủ kèm mã QR để đối chiếu. Rút tiền chỉ mở khi quy trình chi trả được NestScout phê duyệt và có số dư.' },
    { title: 'Payout', body: 'You can save your own bank account with a QR code for verification. Withdrawals only open once NestScout approves the payout process and you have a balance.' },
    { kind: 'openPayout', vi: 'Mở Rút tiền', en: 'Open Payout' },
    {
      vi: { title: 'Rút tiền', body: 'NestScout đã bật quy trình chi trả. Với việc khách trả đủ tiền, sẽ có một thời gian chờ quy định, rồi mới được yêu cầu chi trả và cần người vận hành thứ hai duyệt. Trạng thái từng việc hiện ở phần Quyết toán; nút rút tiền trong ứng dụng vẫn chưa mở.' },
      en: { title: 'Payout', body: 'NestScout has enabled the payout process. A job the customer paid in full waits for a set period, then a payout is requested and a second operator must approve it. Each job shows its status under Settlement; the withdraw button in the app is still not open.' },
    }),
};

const customer = aim(customerSteps, { dispatch: 'requests-tabs', track: 'requests-tabs', accept: 'requests-first', quotes: 'quotes-first', review: 'saved-first', notify: 'notifications-list' });

const worker = aim(workerSteps, { profile: 'profile-tabs', areas: 'profile-tabs', offers: 'jobs-first', hold: 'jobs-first', progress: 'jobs-first', submit: 'jobs-first', earnings: 'earnings-summary', payout: 'earnings-summary' });

const kael = {
  what: step('what', 'chat', null,
    { title: 'Kael là gì', body: 'Kael là trợ lý trong NestScout: giải thích, hỏi lại điều còn thiếu, chuẩn bị bản nháp và tra cứu công việc của chính bạn. Kael có thể sai, hãy kiểm tra những gì quan trọng.' },
    { title: 'What Kael is', body: 'Kael is the assistant inside NestScout: it explains, asks about what is missing, prepares drafts and looks up your own work. Kael can be wrong, so check anything important.' }),
  consent: step('consent', 'gear', null,
    { title: 'Bật chia sẻ dữ liệu với AI', body: 'Kael chỉ trả lời khi bạn đã bật “Chia sẻ dữ liệu với AI” trong Cài đặt › Quyền riêng tư. Bạn có thể tắt bất cứ lúc nào.' },
    { title: 'Turn on data sharing with AI', body: 'Kael only replies once you turn on “Share data with AI” in Settings › Privacy. You can turn it off at any time.' },
    { kind: 'openSettings', vi: 'Mở Cài đặt', en: 'Open Settings' }),
  confirm: step('confirm', 'check', null,
    { title: 'Kael chuẩn bị, bạn quyết định', body: 'Gửi yêu cầu, quyết định báo giá, nhận việc hay nghiệm thu đều cần bạn xác nhận trong ứng dụng. Kael không thanh toán, không phán quyết khiếu nại và không hoàn tiền.' },
    { title: 'Kael prepares, you decide', body: 'Sending a request, deciding on a quote, accepting a job or accepting work all need your confirmation in the app. Kael never pays, never rules on a dispute and never refunds.' }),
  autonomy: step('autonomy', 'bolt', null,
    { title: 'Hỏi từng bước hay Tự động', body: 'Nút ở khung nhập cho bạn chọn. Với Khách, Tự động nghĩa là Kael tiếp tục chuẩn bị rồi hỏi trước khi chốt thông tin, thợ hoặc giá. Với Thợ, lựa chọn này quyết định mức Kael tự xử lý lời mời giúp bạn. Hướng dẫn này không đổi lựa chọn của bạn; mọi việc nhận được đều hiện trong Đã nhận việc.' },
    { title: 'Ask each step or Automatic', body: 'The button by the message box lets you choose. For customers, Automatic means Kael keeps preparing and asks before confirming details, the worker or the price. For service pros, the choice sets how much of an invitation Kael handles for you. This guide never changes your choice, and every job you take shows under Accepted jobs.' }),
  memory: step('memory', 'user', null,
    { title: 'Ghi nhớ do bạn kiểm soát', body: 'Kael chỉ ghi nhớ sở thích trả lời khi bạn bật, tách riêng cho từng vai trò. Bạn xem, tắt hoặc xóa trong màn hình ghi nhớ của Kael.' },
    { title: 'Memory you control', body: 'Kael only remembers reply preferences when you turn it on, separately for each role. You can review, switch off or clear it in Kael’s memory screen.' }),
  attention: step('attention', 'bell', null,
    { title: 'Thẻ “cần bạn quyết định”', body: 'Khi Kael cần xác nhận, một thẻ hiện ở đầu màn hình, có thể kèm đếm ngược. Hết thời gian mà bạn chưa xác nhận thì không có gì được thực hiện.' },
    { title: 'The “needs your decision” card', body: 'When Kael needs a confirmation, a card appears at the top of the screen, sometimes with a countdown. If time runs out without your confirmation, nothing is carried out.' }),
  limits: step('limits', 'help', null,
    { title: 'Những việc Kael chưa làm được', body: 'Kael hiện chưa xem được ảnh bạn gửi, hãy mô tả bằng lời. Một số hành động của Kael có thể chưa bật; khi đó hãy dùng các màn hình trong ứng dụng hoặc gửi yêu cầu hỗ trợ trong Trợ giúp.' },
    { title: 'What Kael cannot do yet', body: 'Kael cannot look at photos you send yet, so describe them in words. Some Kael actions may not be switched on; then use the screens in the app or send a support request from Help.' }),
};

function contextual(role: OnboardingRole, id: string, title: Localized<string>, summary: Localized<string>, steps: readonly GuideStep[]): GuideDefinition {
  return { ref: { role, id, version: 1, gated: true }, kind: 'contextual', title, summary, steps };
}

function journey(role: OnboardingRole, id: string, title: Localized<string>, summary: Localized<string>, steps: readonly GuideStep[]): GuideDefinition {
  return { ref: { role, id, version: 1, gated: false }, kind: 'journey', title, summary, steps };
}

export const welcomeGuides: Readonly<Record<OnboardingRole, GuideRef>> = {
  client: { role: 'client', id: 'welcome', version: 1, gated: true },
  worker: { role: 'worker', id: 'welcome', version: 1, gated: true },
};

export const contextualGuides = {
  requests: contextual('client', 'requests',
    { vi: 'Yêu cầu của tôi', en: 'My requests' },
    { vi: 'Theo dõi yêu cầu từ lúc gửi đến khi nghiệm thu.', en: 'Follow a request from sending to review.' },
    [customer.track, customer.dispatch, customer.accept, customer.aftercare]),
  quotes: contextual('client', 'quotes',
    { vi: 'Báo giá', en: 'Quotes' },
    { vi: 'Cách đọc và quyết định báo giá.', en: 'How to read and decide on a quote.' },
    [customer.quotes, customer.deposit]),
  saved: contextual('client', 'saved',
    { vi: 'Thợ đã lưu', en: 'Saved workers' },
    { vi: 'Tìm lại thợ bạn tin tưởng.', en: 'Find the workers you trust again.' },
    [customer.review]),
  notifications: contextual('client', 'notifications',
    { vi: 'Thông báo', en: 'Notifications' },
    { vi: 'Không bỏ lỡ cập nhật về yêu cầu của bạn.', en: 'Never miss an update on your requests.' },
    [customer.notify]),
  readiness: contextual('worker', 'readiness',
    { vi: 'Hồ sơ nghề', en: 'Trade profile' },
    { vi: 'Những gì cần có để nhận việc.', en: 'What you need before taking work.' },
    [worker.profile, worker.areas, worker.online]),
  offers: contextual('worker', 'offers',
    { vi: 'Việc mới', en: 'New jobs' },
    { vi: 'Cách đọc lời mời và quyết định nhận việc.', en: 'How to read an offer and decide.' },
    [worker.offers, worker.hold]),
  jobs: contextual('worker', 'jobs',
    { vi: 'Công việc của bạn', en: 'Your jobs' },
    { vi: 'Từ nhận việc đến nộp kết quả.', en: 'From accepting to submitting.' },
    [worker.progress, worker.submit]),
  earnings: contextual('worker', 'earnings',
    { vi: 'Thu nhập và rút tiền', en: 'Earnings and payout' },
    { vi: 'Cái gì đã hoạt động và cái gì sắp có.', en: 'What works today and what is coming.' },
    [worker.earnings, worker.payout]),
} as const;

export type ContextualGuideId = keyof typeof contextualGuides;

export const journeyGuides = {
  client: journey('client', 'journey',
    { vi: 'Hướng dẫn cho Khách hàng', en: 'Customer guide' },
    { vi: 'Từ kể việc cần làm đến khi hoàn tất và hậu mãi.', en: 'From describing the job to completion and aftercare.' },
    [customer.ask, customer.confirm, customer.dispatch, customer.quotes, customer.deposit, customer.track, customer.accept, customer.review, customer.aftercare, customer.notify]),
  worker: journey('worker', 'journey',
    { vi: 'Hướng dẫn cho Thợ', en: 'Service pro guide' },
    { vi: 'Từ hoàn thiện hồ sơ đến hoàn tất việc và thu nhập.', en: 'From completing your profile to finishing jobs and earnings.' },
    [worker.access, worker.profile, worker.areas, worker.online, worker.offers, worker.hold, worker.progress, worker.submit, worker.earnings, worker.payout]),
  kael: journey('client', 'kael',
    { vi: 'Hướng dẫn dùng Kael', en: 'Using Kael' },
    { vi: 'Kael làm được gì, không làm gì và bạn kiểm soát ra sao.', en: 'What Kael does, what it does not, and how you stay in control.' },
    [kael.what, kael.consent, kael.confirm, kael.autonomy, kael.memory, kael.attention, kael.limits]),
} as const;

export type JourneyGuideId = keyof typeof journeyGuides;

export const journeyGuideIds: readonly JourneyGuideId[] = ['client', 'worker', 'kael'];

export function sectionGuide(role: OnboardingRole, sectionId: string): GuideDefinition | null {
  if (role === 'client') {
    if (sectionId === 'requests') return contextualGuides.requests;
    if (sectionId === 'quotes') return contextualGuides.quotes;
    if (sectionId === 'saved') return contextualGuides.saved;
    if (sectionId === 'notifications') return contextualGuides.notifications;
    return null;
  }
  if (sectionId === 'worker-profile' || sectionId === 'worker-areas') return contextualGuides.readiness;
  if (sectionId === 'worker-offers' || sectionId === 'worker-holding') return contextualGuides.offers;
  if (sectionId === 'worker-assigned' || sectionId === 'worker-active' || sectionId === 'worker-review') return contextualGuides.jobs;
  if (sectionId === 'worker-earnings' || sectionId === 'worker-payout') return contextualGuides.earnings;
  return null;
}
