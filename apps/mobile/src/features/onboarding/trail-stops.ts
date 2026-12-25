import type { Language } from '@/lib/preferences';

import type { GuideRef, OnboardingRole } from './onboarding-record';

export type TrailRole = OnboardingRole | 'guest';

export type TrailGuide = TrailRole | 'kael';

export type TrailPlace = 'home' | 'menu' | 'me' | 'security' | 'requests' | 'quotes' | 'worker-profile' | 'worker-offers' | 'worker-earnings';

export type TrailTargetId =
  | 'composer'
  | 'attach'
  | 'kael-mode'
  | 'menu'
  | 'tab-me'
  | 'me-security'
  | 'me-sign-in'
  | 'ai-note'
  | 'ai-sharing'
  | 'nav-requests'
  | 'nav-quotes'
  | 'nav-services'
  | 'nav-offers'
  | 'nav-earnings'
  | 'availability'
  | 'quotes-empty'
  | 'profile-create'
  | 'job-stages'
  | 'requests-tabs'
  | 'quotes-first'
  | 'profile-tabs'
  | 'earnings-summary';

type TrailGesture = 'type' | 'tap' | 'slide' | 'look';

export type TrailArt =
  | 'messages' | 'photo' | 'kael' | 'secure' | 'share' | 'love' | 'requests' | 'steps' | 'price' | 'agree'
  | 'profile' | 'idea' | 'area' | 'offers' | 'notify' | 'wallet' | 'pay' | 'services' | 'person' | 'roles' | 'celebrate' | 'hello';

export type TrailFacts = Readonly<{ consentNeeded: boolean; profileMissing: boolean }>;

type Localized<T> = Readonly<Record<Language, T>>;

type TrailLine = Readonly<{ title: string; body: string }>;

export type TrailStop = Readonly<{
  id: string;
  station: number;
  place: TrailPlace;
  targets: readonly TrailTargetId[];
  gesture: TrailGesture;
  art: TrailArt;
  copy: Localized<TrailLine>;
  leads?: TrailPlace;
  when?: (facts: TrailFacts) => boolean;
  settled?: Readonly<{ art: TrailArt; copy: Localized<TrailLine> }>;
}>;

export type TrailStation = Readonly<{ art: TrailArt; label: Localized<string> }>;

export type TrailFinale = Readonly<{
  copy: Localized<TrailLine>;
  action: Readonly<{ label: Localized<string>; to: TrailPlace }>;
  missing: number | null;
}>;

export type Trail = Readonly<{
  start: Localized<TrailLine>;
  stations: readonly TrailStation[];
  stops: readonly TrailStop[];
  finale: ((facts: TrailFacts) => TrailFinale) | null;
}>;

export const welcomeGuides: Readonly<Record<TrailRole, GuideRef>> = {
  client: { role: 'client', id: 'welcome', version: 1 },
  worker: { role: 'worker', id: 'welcome', version: 1 },
  guest: { role: 'client', id: 'guest', version: 1 },
};

const line = (viTitle: string, viBody: string, enTitle: string, enBody: string): Localized<TrailLine> => ({
  vi: { title: viTitle, body: viBody },
  en: { title: enTitle, body: enBody },
});

const consentNeeded = (facts: TrailFacts) => facts.consentNeeded;
const profileMissing = (facts: TrailFacts) => facts.profileMissing;
const profileReady = (facts: TrailFacts) => !facts.profileMissing;
const consentGiven = (facts: TrailFacts) => !facts.consentNeeded;

type TrailVisit = Omit<TrailStop, 'station'>;

const securityDoor: TrailVisit = { id: 'open-security', place: 'me', targets: ['me-security'], gesture: 'tap', art: 'secure', leads: 'security', copy: line('Vào Đăng nhập và bảo mật', 'Công tắc của Kael ở trong này.', 'Open Sign-in and security', 'The switch for Kael is in here.') };

const consentSwitch: TrailVisit = { id: 'share', place: 'security', targets: ['ai-note', 'ai-sharing'], gesture: 'slide', art: 'share', when: consentNeeded, copy: line('Bạn bật, Kael mới trả lời', 'Đọc phần sáng rồi gạt. Đổi ý lúc nào cũng được.', 'Your switch, your choice', 'Read the lit part, then slide. Change it any time.'), settled: { art: 'love', copy: line('Kael nghe bạn rồi!', 'Từ giờ bạn nhắn là Kael trả lời.', 'Kael is listening!', 'From now on, Kael replies when you write.') } };

const clientTrail: Trail = {
  start: line('Để Kael dẫn bạn đi nhé!', 'Ba chặng ngắn, chạm theo là xong.', 'Let Kael show you around', 'Three short stages. Just tap along.'),
  stations: [
    { art: 'messages', label: { vi: 'Kể việc', en: 'Tell Kael' } },
    { art: 'kael', label: { vi: 'Bật Kael', en: 'Turn on Kael' } },
    { art: 'requests', label: { vi: 'Theo dõi', en: 'Follow up' } },
  ],
  stops: [
    { id: 'tell', station: 0, place: 'home', targets: ['composer'], gesture: 'type', art: 'messages', copy: line('Kể việc ở đây', 'Gõ hoặc nói, như nhắn bạn bè.', 'Say it here', 'Type or speak, like to a friend.') },
    { id: 'photo', station: 0, place: 'home', targets: ['attach'], gesture: 'tap', art: 'photo', copy: line('Gửi kèm một tấm ảnh', 'Kael nhìn ảnh để hiểu chỗ hỏng.', 'Add a photo', 'Kael looks at it to see what is broken.') },
    { id: 'open-me', station: 1, place: 'home', targets: ['tab-me'], gesture: 'tap', art: 'person', leads: 'me', when: consentNeeded, copy: line('Mở Cá nhân', 'Bạn cho phép thì Kael mới trả lời.', 'Open Me', 'Kael replies only after you allow it.') },
    { ...securityDoor, station: 1, when: consentNeeded },
    { ...consentSwitch, station: 1 },
    { id: 'open-menu', station: 2, place: 'home', targets: ['menu'], gesture: 'tap', art: 'requests', leads: 'menu', copy: line('Mở menu', 'Yêu cầu, báo giá ở trong này.', 'Open the menu', 'Requests and quotes are in here.') },
    { id: 'open-requests', station: 2, place: 'menu', targets: ['nav-requests'], gesture: 'tap', art: 'requests', leads: 'requests', copy: line('Vào Yêu cầu của tôi', 'Mỗi việc bạn gửi là một thẻ.', 'Open My requests', 'Each job you send is a card.') },
    { id: 'stages', station: 2, place: 'requests', targets: ['requests-tabs'], gesture: 'look', art: 'steps', copy: line('Việc đi qua ba bước', 'Đang chờ, đang làm, rồi đã xong.', 'A job has three steps', 'Waiting, in progress, then done.') },
    { id: 'open-quotes', station: 2, place: 'menu', targets: ['nav-quotes'], gesture: 'tap', art: 'price', leads: 'quotes', copy: line('Vào Báo giá', 'Có giá mới là hiện số ngay cạnh.', 'Open Quotes', 'A number appears here when a price arrives.') },
    { id: 'agree', station: 2, place: 'quotes', targets: ['quotes-first', 'quotes-empty'], gesture: 'look', art: 'agree', copy: line('Bạn duyệt giá, thợ mới làm', 'Đồng ý giá chưa phải là trả tiền.', 'You approve the price first', 'Accepting a quote does not charge you.') },
  ],
  finale: facts => facts.consentNeeded
    ? { copy: line('Bạn thuộc đường rồi!', 'Bật Kael nữa là nhắn được ngay.', 'You know the way!', 'Turn on Kael and you can start.'), action: { label: { vi: 'Bật Kael', en: 'Turn on Kael' }, to: 'security' }, missing: 1 }
    : { copy: line('Bạn thuộc đường rồi!', 'Nhà có gì cần sửa, nhắn Kael nhé.', 'You know the way!', 'Tell Kael what needs fixing at home.'), action: { label: { vi: 'Kể việc đầu tiên', en: 'Tell Kael now' }, to: 'home' }, missing: null },
};

const workerTrail: Trail = {
  start: line('Để Kael dẫn bạn đi nhé!', 'Ba chặng ngắn, từ hồ sơ đến tiền công.', 'Let Kael show you around', 'Three short stages, from profile to pay.'),
  stations: [
    { art: 'profile', label: { vi: 'Hồ sơ', en: 'Profile' } },
    { art: 'offers', label: { vi: 'Nhận việc', en: 'Take jobs' } },
    { art: 'wallet', label: { vi: 'Thu nhập', en: 'Earnings' } },
  ],
  stops: [
    { id: 'open-menu-profile', station: 0, place: 'home', targets: ['menu'], gesture: 'tap', art: 'profile', leads: 'menu', copy: line('Mở menu', 'Hồ sơ, việc và tiền đều ở đây.', 'Open the menu', 'Profile, jobs and pay are in here.') },
    { id: 'open-profile', station: 0, place: 'menu', targets: ['availability'], gesture: 'tap', art: 'idea', leads: 'worker-profile', when: profileMissing, copy: line('Cần hồ sơ để nhận việc', 'Chạm công tắc để đi tạo hồ sơ.', 'You need a profile first', 'Tap this switch to go and make one.') },
    { id: 'availability', station: 0, place: 'menu', targets: ['availability'], gesture: 'look', art: 'idea', when: profileReady, copy: line('Công tắc nhận việc', 'Rảnh thì bật, bận thì tắt.', 'Your job switch', 'On when you are free, off when you are busy.') },
    { id: 'create-profile', station: 0, place: 'worker-profile', targets: ['profile-create'], gesture: 'tap', art: 'profile', when: profileMissing, copy: line('Tạo hồ sơ nghề ở đây', 'Được duyệt là khách thấy bạn.', 'Create your profile here', 'Customers see it once it is approved.') },
    { id: 'areas', station: 0, place: 'worker-profile', targets: ['profile-tabs'], gesture: 'look', art: 'area', when: profileMissing, copy: line('Chọn nơi bạn muốn làm', 'Có hồ sơ là chỉnh ở Khu vực.', 'Choose where you work', 'Once you have a profile, set it in Khu vực.') },
    { id: 'open-menu-offers', station: 1, place: 'home', targets: ['menu'], gesture: 'tap', art: 'offers', leads: 'menu', copy: line('Mở menu', 'Tiếp theo là chỗ nhận việc.', 'Open the menu', 'Next, where jobs arrive.') },
    { id: 'open-offers', station: 1, place: 'menu', targets: ['nav-offers'], gesture: 'tap', art: 'offers', leads: 'worker-offers', copy: line('Vào Việc mới', 'Việc hợp với bạn sẽ hiện ở đây.', 'Open New jobs', 'Jobs that suit you appear here.') },
    { id: 'job-stages', station: 1, place: 'worker-offers', targets: ['job-stages'], gesture: 'look', art: 'notify', copy: line('Một việc đi từng bước', 'Nhận, làm, rồi chờ khách duyệt.', 'A job moves step by step', 'Accept it, do it, then the customer approves.') },
    { id: 'open-menu-earnings', station: 2, place: 'home', targets: ['menu'], gesture: 'tap', art: 'wallet', leads: 'menu', copy: line('Mở menu', 'Chặng cuối là tiền công của bạn.', 'Open the menu', 'The last stage is your pay.') },
    { id: 'open-earnings', station: 2, place: 'menu', targets: ['nav-earnings'], gesture: 'tap', art: 'wallet', leads: 'worker-earnings', copy: line('Vào Thu nhập', 'Tiền công từng ngày ở trong này.', 'Open Earnings', 'Your pay for each day is in here.') },
    { id: 'earnings', station: 2, place: 'worker-earnings', targets: ['earnings-summary'], gesture: 'look', art: 'pay', copy: line('Xem tiền công mỗi ngày', 'Khách duyệt xong là cộng vào.', 'See each day of pay', 'It adds up once the customer approves.') },
  ],
  finale: facts => facts.profileMissing
    ? { copy: line('Còn một bước nữa thôi!', 'Tạo hồ sơ nghề để bắt đầu nhận việc.', 'Just one more step!', 'Create your profile to start taking jobs.'), action: { label: { vi: 'Tạo hồ sơ nghề', en: 'Create my profile' }, to: 'worker-profile' }, missing: 0 }
    : { copy: line('Bạn thuộc đường rồi!', 'Xem thử có việc nào hợp với bạn.', 'You know the way!', 'See if a job suits you.'), action: { label: { vi: 'Xem việc mới', en: 'See new jobs' }, to: 'worker-offers' }, missing: null },
};

const guestTrail: Trail = {
  start: line('Chào bạn, Kael đây!', 'Đi một vòng rồi đăng nhập nhé.', 'Hi, I am Kael!', 'Take a quick look, then sign in.'),
  stations: [
    { art: 'messages', label: { vi: 'Kể việc', en: 'Tell Kael' } },
    { art: 'services', label: { vi: 'Dịch vụ', en: 'Services' } },
    { art: 'person', label: { vi: 'Đăng nhập', en: 'Sign in' } },
  ],
  stops: [
    { id: 'tell', station: 0, place: 'home', targets: ['composer'], gesture: 'type', art: 'messages', copy: line('Kể việc ở đây', 'Gõ thử nhé. Kael trả lời khi bạn đăng nhập.', 'Say it here', 'Try typing. Kael replies once you sign in.') },
    { id: 'open-menu', station: 1, place: 'home', targets: ['menu'], gesture: 'tap', art: 'services', leads: 'menu', copy: line('Mở menu', 'Xem NestScout giúp được gì.', 'Open the menu', 'See what we can help with.') },
    { id: 'services', station: 1, place: 'menu', targets: ['nav-services'], gesture: 'look', art: 'services', copy: line('Chọn một việc', 'Chạm là Kael viết sẵn lời nhắn.', 'Pick a service', 'Tap one and Kael drafts the message.') },
    { id: 'open-me', station: 2, place: 'home', targets: ['tab-me'], gesture: 'tap', art: 'person', leads: 'me', copy: line('Mở Cá nhân', 'Đăng nhập để Kael giúp bạn.', 'Open Me', 'Sign in so Kael can start helping.') },
    { id: 'sign-in', station: 2, place: 'me', targets: ['me-sign-in'], gesture: 'look', art: 'roles', copy: line('Cần thợ hay làm thợ?', 'Chọn đúng vai để vào đúng chỗ.', 'Need help, or offer it?', 'Pick your role to get to the right place.') },
  ],
  finale: null,
};

const kaelTrail: Trail = {
  start: line('Làm quen với Kael nhé!', 'Ba chặng ngắn để hiểu cách Kael giúp bạn.', 'Get to know Kael', 'Three short stages on how Kael helps you.'),
  stations: [
    { art: 'messages', label: { vi: 'Trò chuyện', en: 'Chat' } },
    { art: 'kael', label: { vi: 'Cách làm', en: 'How it works' } },
    { art: 'secure', label: { vi: 'Cho phép', en: 'Your control' } },
  ],
  stops: [
    { id: 'talk', station: 0, place: 'home', targets: ['composer'], gesture: 'type', art: 'messages', copy: line('Nhắn Kael ở đây', 'Gõ, nói hoặc gửi ảnh đều được.', 'Talk to Kael here', 'Type, speak or send a photo.') },
    { id: 'mode', station: 1, place: 'home', targets: ['kael-mode'], gesture: 'look', art: 'kael', copy: line('Chọn cách Kael làm việc', 'Ask hỏi bạn từng bước, Auto tự làm tiếp.', 'Choose how Kael works', 'Ask checks each step. Auto keeps going.') },
    { id: 'open-me', station: 2, place: 'home', targets: ['tab-me'], gesture: 'tap', art: 'person', leads: 'me', copy: line('Mở Cá nhân', 'Bạn giữ quyền của Kael ở đây.', 'Open Me', 'What Kael may use is up to you, in here.') },
    { ...securityDoor, station: 2 },
    { id: 'control', station: 2, place: 'security', targets: ['ai-sharing'], gesture: 'look', art: 'share', when: consentGiven, copy: line('Công tắc luôn ở tay bạn', 'Muốn Kael dừng, gạt tắt ở đây.', 'The switch stays with you', 'Slide it off here to stop Kael replying.') },
    { ...consentSwitch, station: 2 },
  ],
  finale: facts => facts.consentNeeded
    ? { copy: line('Bạn hiểu Kael rồi!', 'Bật Kael nữa là nhắn được ngay.', 'Now you know Kael!', 'Turn on Kael and you can start.'), action: { label: { vi: 'Bật Kael', en: 'Turn on Kael' }, to: 'security' }, missing: 2 }
    : { copy: line('Bạn hiểu Kael rồi!', 'Có việc gì, cứ nhắn Kael nhé.', 'Now you know Kael!', 'Message Kael whenever you need to.'), action: { label: { vi: 'Nhắn Kael', en: 'Message Kael' }, to: 'home' }, missing: null },
};

export const trails: Readonly<Record<TrailGuide, Trail>> = { client: clientTrail, worker: workerTrail, guest: guestTrail, kael: kaelTrail };

export function trailSummary(guide: TrailGuide, language: Language): string {
  const [first = '', ...rest] = trails[guide].stations.map(({ label }) => label[language]);
  return [first, ...rest.map(label => `${label.charAt(0).toLocaleLowerCase(language)}${label.slice(1)}`)].join(', ');
}

export const trailExamples: Localized<readonly string[]> = {
  vi: ['Máy lạnh không mát', 'Vòi nước bị rò', 'Ổ điện hay chập chờn'],
  en: ['The air con is not cooling', 'The tap is leaking', 'A socket keeps cutting out'],
};

export type TrailChrome = Readonly<{
  go: string;
  resume: string;
  resumeTitle: string;
  later: string;
  next: string;
  done: string;
  skip: string;
  close: string;
  road: (station: number, total: number, label: string) => string;
}>;

const chrome: Localized<TrailChrome> = {
  vi: { go: 'Đi thôi', resume: 'Đi tiếp', resumeTitle: 'Mình đi tiếp nhé?', later: 'Để sau', next: 'Tiếp', done: 'Xong', skip: 'Bỏ qua', close: 'Đóng', road: (station, total, label) => `Chặng ${station}/${total}: ${label}` },
  en: { go: 'Let’s go', resume: 'Carry on', resumeTitle: 'Shall we carry on?', later: 'Later', next: 'Next', done: 'Done', skip: 'Skip', close: 'Close', road: (station, total, label) => `Stage ${station} of ${total}: ${label}` },
};

export function trailChrome(language: Language): TrailChrome {
  return chrome[language];
}

export function nextStop(stops: readonly TrailStop[], from: number, facts: TrailFacts): number {
  for (let index = Math.max(0, from); index < stops.length; index += 1) {
    if (stops[index]!.when?.(facts) ?? true) return index;
  }
  return stops.length;
}

export type TrailPosition = Readonly<{ step: number; spot: number | null }>;

export function trailPosition(stops: readonly TrailStop[], from: number, place: TrailPlace | null, facts: TrailFacts, seen: number | null): TrailPosition {
  let step = nextStop(stops, from, facts);
  if (place === null) return { step, spot: null };
  const reached = stops[step];
  if (reached !== undefined && seen === step && reached.leads === undefined && reached.place !== place) step = nextStop(stops, step + 1, facts);
  if (step === stops.length) return { step, spot: place === 'home' ? step : null };
  const current = stops[step]!;
  if (current.place === place) return { step, spot: step };
  let ahead = step;
  while (stops[ahead]?.leads !== undefined) {
    ahead = nextStop(stops, ahead + 1, facts);
    if (stops[ahead]?.place === place) return { step: ahead, spot: ahead };
  }
  for (let back = step - 1; back >= 0 && stops[back]!.station === current.station; back -= 1) {
    const door = stops[back]!;
    if (door.leads !== undefined && door.place === place && (door.when?.(facts) ?? true)) return { step, spot: back };
  }
  return { step, spot: null };
}

export function onwardStop(stops: readonly TrailStop[], from: number, place: TrailPlace, facts: TrailFacts): number {
  const next = nextStop(stops, from + 1, facts);
  const door = stops[next];
  if (door === undefined || place === 'home' || door.place !== 'home' || door.leads !== 'menu') return next;
  if (!stops.slice(0, from).some(stop => stop.place === 'home' && stop.leads === 'menu')) return next;
  const inside = nextStop(stops, next + 1, facts);
  return stops[inside]?.place === 'menu' ? inside : next;
}

export type StationProgress = Readonly<{ state: 'done' | 'current' | 'ahead'; fill: number }>;

export function stationProgress(trail: Trail, step: number, facts: TrailFacts): readonly StationProgress[] {
  const current = trail.stops[step]?.station ?? trail.stations.length;
  return trail.stations.map((_, station) => {
    const own = trail.stops.flatMap((stop, index) => stop.station === station && (stop.when?.(facts) ?? true) ? [index] : []);
    if (station < current || own.length === 0) return { state: 'done', fill: 1 };
    if (station > current) return { state: 'ahead', fill: 0 };
    return { state: 'current', fill: own.filter(index => index < step).length / own.length };
  });
}
