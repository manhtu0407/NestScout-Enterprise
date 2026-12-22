export const communityTopics = [
  { id: 'electric', vi: 'Điện', en: 'Electric' },
  { id: 'water', vi: 'Nước', en: 'Water' },
  { id: 'aircon', vi: 'Điều hòa', en: 'Air conditioning' },
  { id: 'cleaning', vi: 'Vệ sinh', en: 'Cleaning' },
  { id: 'sofa-carpet', vi: 'Sofa – thảm', en: 'Sofa & carpet' },
  { id: 'minor-repair', vi: 'Sửa chữa nhỏ', en: 'Minor repairs' },
  { id: 'home-qa', vi: 'Hỏi đáp nhà cửa', en: 'Home Q&A' },
] as const;

export const communityStickers = [
  { id: 'hello', vi: 'Xin chào', en: 'Hello' },
  { id: 'happy', vi: 'Vui quá', en: 'So happy' },
  { id: 'laugh', vi: 'Cười lớn', en: 'Laughing' },
  { id: 'wink', vi: 'Nháy mắt', en: 'Wink' },
  { id: 'love', vi: 'Yêu quá', en: 'Love it' },
  { id: 'send-heart', vi: 'Gửi tim', en: 'Sending love' },
  { id: 'shy', vi: 'Ngại quá', en: 'Shy' },
  { id: 'wow', vi: 'Đỉnh quá', en: 'Amazing' },
  { id: 'surprised', vi: 'Ơ kìa', en: 'Surprised' },
  { id: 'thinking', vi: 'Để Kael nghĩ', en: 'Thinking' },
  { id: 'question', vi: 'Gì vậy', en: 'What is that' },
  { id: 'sleepy', vi: 'Buồn ngủ', en: 'Sleepy' },
  { id: 'sad', vi: 'Buồn ghê', en: 'Sad' },
  { id: 'cry', vi: 'Khóc luôn', en: 'Crying' },
  { id: 'angry', vi: 'Bực mình', en: 'Annoyed' },
  { id: 'sorry', vi: 'Xin lỗi nha', en: 'Sorry' },
  { id: 'nervous', vi: 'Toát mồ hôi', en: 'Nervous' },
  { id: 'dizzy', vi: 'Chóng mặt', en: 'Dizzy' },
  { id: 'cool', vi: 'Ngầu chưa', en: 'Cool' },
  { id: 'calm', vi: 'Bình tĩnh', en: 'Calm' },
  { id: 'idea', vi: 'Có ý này', en: 'Idea' },
  { id: 'done', vi: 'Xong rồi', en: 'Done' },
  { id: 'no', vi: 'Không được', en: 'No way' },
  { id: 'celebrate', vi: 'Chúc mừng', en: 'Congrats' },
  { id: 'music', vi: 'Yêu đời', en: 'Cheerful' },
  { id: 'wait', vi: 'Chờ chút nha', en: 'Hold on' },
  { id: 'notify', vi: 'Nhắc nhẹ', en: 'Reminder' },
  { id: 'secure', vi: 'An tâm nha', en: 'All safe' },
  { id: 'gift', vi: 'Tặng bạn', en: 'A gift' },
  { id: 'rating', vi: '5 sao', en: 'Five stars' },
  { id: 'quote', vi: 'Báo giá đây', en: 'Here is the quote' },
  { id: 'payment', vi: 'Ví đây', en: 'Wallet' },
  { id: 'plumbing', vi: 'Sửa nước', en: 'Plumbing' },
  { id: 'electric', vi: 'Sửa điện', en: 'Electrical' },
  { id: 'cleaning', vi: 'Dọn nhà', en: 'Cleaning' },
  { id: 'aircon', vi: 'Máy lạnh', en: 'Air conditioner' },
  { id: 'photo', vi: 'Gửi ảnh nha', en: 'Send a photo' },
] as const;

export type CommunityStickerId = (typeof communityStickers)[number]['id'];

export type CommunityBodyParts = { text: string; sticker: CommunityStickerId | null };

const stickerSuffix = /(?:^|\n)\[kael:([a-z-]+)\]$/;

export function splitSticker(body: string): CommunityBodyParts {
  const match = stickerSuffix.exec(body);
  const sticker = communityStickers.find(entry => entry.id === match?.[1])?.id ?? null;
  return match && sticker !== null ? { text: body.slice(0, match.index).trim(), sticker } : { text: body, sticker: null };
}

export function composeBody(text: string, sticker: CommunityStickerId | null): string {
  return [text.trim(), sticker === null ? '' : `[kael:${sticker}]`].filter(Boolean).join('\n');
}

export function stickerName(id: CommunityStickerId, pick: (vi: string, en: string) => string): string {
  const entry = communityStickers.find(candidate => candidate.id === id);
  return entry ? pick(entry.vi, entry.en) : id;
}

export function bodySummary(body: string, pick: (vi: string, en: string) => string): string {
  const { text, sticker } = splitSticker(body);
  return [text, sticker === null ? '' : `Sticker: ${stickerName(sticker, pick)}`].filter(Boolean).join(' · ');
}

export const customTopicId = 'other' as const;

export type CommunityTopic = (typeof communityTopics)[number]['id'] | typeof customTopicId;

export const communityLimits = { bodyMax: 2000, replyMax: 1000, imagesMax: 4, topicLabelMin: 2, topicLabelMax: 40 } as const;

export const topicSuggestions = [
  { vi: 'Thuê và cho thuê nhà', en: 'Renting a home' },
  { vi: 'Nội thất', en: 'Furniture' },
  { vi: 'Trang trí nhà', en: 'Home decor' },
  { vi: 'Phong thủy', en: 'Feng shui' },
  { vi: 'Chống thấm', en: 'Waterproofing' },
  { vi: 'Cây cảnh sân vườn', en: 'Garden and plants' },
  { vi: 'Bảo hiểm nhà', en: 'Home insurance' },
  { vi: 'Giấy phép xây dựng', en: 'Building permits' },
  { vi: 'Vật liệu xây dựng', en: 'Building materials' },
  { vi: 'Tiết kiệm năng lượng', en: 'Saving energy' },
  { vi: 'An ninh gia đình', en: 'Home security' },
  { vi: 'Bảo trì định kỳ', en: 'Routine maintenance' },
  { vi: 'Chuyển nhà', en: 'Moving house' },
  { vi: 'Cải tạo nhà', en: 'Home renovation' },
] as const;

const topicLabelBlocked = new RegExp('[0-9@/:.+#_]|https?|www|zalo|facebook|telegram|messenger', 'i');

export function foldTopicText(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase().trim();
}

export function isTopicLabel(value: string): boolean {
  const label = value.trim();
  const length = [...label].length;
  return length >= communityLimits.topicLabelMin && length <= communityLimits.topicLabelMax && !topicLabelBlocked.test(label);
}

export function suggestTopicLabels(query: string, pick: (vi: string, en: string) => string): string[] {
  const typed = foldTopicText(query);
  return topicSuggestions
    .map(entry => pick(entry.vi, entry.en))
    .filter(label => foldTopicText(label).includes(typed) && foldTopicText(label) !== typed)
    .slice(0, 8);
}

export function topicName(topic: CommunityTopic, topicLabel: string | null, pick: (vi: string, en: string) => string): string {
  if (topic === customTopicId) return topicLabel ?? pick('Chủ đề khác', 'Other topic');
  const entry = communityTopics.find(candidate => candidate.id === topic);
  return entry ? pick(entry.vi, entry.en) : topic;
}

export const communityStates = ['guest', 'worker_incomplete', 'muted', 'customer', 'worker'] as const;
export type CommunityState = (typeof communityStates)[number];

export const communityStatuses = ['pending', 'published', 'rejected', 'held', 'removed'] as const;
export type CommunityStatus = (typeof communityStatuses)[number];

export const communityReportReasons = [
  { id: 'off_topic', vi: 'Không liên quan nhà cửa hoặc dịch vụ', en: 'Not about home services' },
  { id: 'spam_ad', vi: 'Spam hoặc quảng cáo', en: 'Spam or advertising' },
  { id: 'off_platform_or_scam', vi: 'Kéo giao dịch ra ngoài hoặc lừa đảo', en: 'Moves deals off-app or scam' },
  { id: 'harassment', vi: 'Quấy rối hoặc xúc phạm', en: 'Harassment or insults' },
  { id: 'unsafe', vi: 'Nguy hiểm hoặc gây hại', en: 'Unsafe or harmful' },
  { id: 'other', vi: 'Lý do khác', en: 'Other' },
] as const;

export type CommunityReportReason = (typeof communityReportReasons)[number]['id'];

export type CommunityAuthor = {
  id: string;
  role: 'customer' | 'worker';
  displayName: string;
  trade: string | null;
  area: string | null;
  verified: boolean;
  avatarPath: string | null;
  avatarVersion: string | null;
};

export type CommunityPost = {
  id: string;
  topic: CommunityTopic;
  topicLabel: string | null;
  body: string;
  status: CommunityStatus;
  reasonCode: string | null;
  mediaPaths: string[];
  mediaCount: number;
  helpfulCount: number;
  commentCount: number;
  viewerHelpful: boolean;
  createdAt: string;
  author: CommunityAuthor;
};

export type CommunityComment = {
  id: string;
  parentId: string | null;
  body: string;
  status: CommunityStatus;
  helpfulCount: number;
  viewerHelpful: boolean;
  createdAt: string;
  author: CommunityAuthor;
};

export type CommunityProfile = {
  author: CommunityAuthor;
  followers: number;
  following: number;
  postCount: number;
  isFollowing: boolean;
  isSelf: boolean;
};

export type CommunityThread = { comment: CommunityComment; replies: CommunityComment[] };

export type WriteGate = 'loading' | 'open' | 'sign_in' | 'complete_profile' | 'muted';

export function writeGate(state: CommunityState | null): WriteGate {
  if (state === null) return 'loading';
  if (state === 'customer' || state === 'worker') return 'open';
  if (state === 'guest') return 'sign_in';
  if (state === 'worker_incomplete') return 'complete_profile';
  return 'muted';
}

export function parseState(value: unknown): CommunityState | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = (value as { state?: unknown }).state;
  return communityStates.find(candidate => candidate === state) ?? null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function topicOf(value: unknown): CommunityTopic | null {
  if (value === customTopicId) return customTopicId;
  return communityTopics.find(topic => topic.id === value)?.id ?? null;
}

function statusOf(value: unknown): CommunityStatus | null {
  return communityStatuses.find(status => status === value) ?? null;
}

export function parseAuthor(value: unknown): CommunityAuthor | null {
  const row = record(value);
  if (!row) return null;
  const id = text(row.id);
  const displayName = text(row.display_name);
  const role = row.role === 'worker' || row.role === 'customer' ? row.role : null;
  if (!id || displayName === null || role === null || typeof row.verified !== 'boolean') return null;
  return {
    id,
    role,
    displayName,
    trade: text(row.trade),
    area: text(row.area),
    verified: row.verified,
    avatarPath: text(row.avatar_path) || null,
    avatarVersion: text(row.avatar_version) || null,
  };
}

export function parsePost(value: unknown): CommunityPost | null {
  const row = record(value);
  if (!row) return null;
  const topic = topicOf(row.topic);
  const status = statusOf(row.status);
  const author = parseAuthor(row.author);
  const helpfulCount = count(row.helpful_count);
  const commentCount = count(row.comment_count);
  const mediaCount = count(row.media_count);
  const id = text(row.id);
  const body = text(row.body);
  const createdAt = text(row.created_at);
  const media = Array.isArray(row.media) && row.media.every(item => typeof item === 'string') ? (row.media as string[]) : null;
  const topicLabel = text(row.topic_label);
  if (!id || !topic || (topic === customTopicId && topicLabel === null) || !status || !author || body === null || createdAt === null || helpfulCount === null || commentCount === null || mediaCount === null || media === null || typeof row.viewer_helpful !== 'boolean') return null;
  return {
    id,
    topic,
    topicLabel: topic === customTopicId ? topicLabel : null,
    body,
    status,
    reasonCode: text(row.reason_code),
    mediaPaths: media,
    mediaCount,
    helpfulCount,
    commentCount,
    viewerHelpful: row.viewer_helpful,
    createdAt,
    author,
  };
}

export function parseComment(value: unknown): CommunityComment | null {
  const row = record(value);
  if (!row) return null;
  const status = statusOf(row.status);
  const author = parseAuthor(row.author);
  const helpfulCount = count(row.helpful_count);
  const id = text(row.id);
  const body = text(row.body);
  const createdAt = text(row.created_at);
  const parentId = row.parent_id === null ? null : typeof row.parent_id === 'string' ? row.parent_id : undefined;
  if (!id || !status || !author || body === null || createdAt === null || helpfulCount === null || parentId === undefined || typeof row.viewer_helpful !== 'boolean') return null;
  return { id, parentId, body, status, helpfulCount, viewerHelpful: row.viewer_helpful, createdAt, author };
}

export function parseProfile(value: unknown): CommunityProfile | null {
  const row = record(value);
  if (!row) return null;
  const author = parseAuthor(row);
  const followers = count(row.followers);
  const following = count(row.following);
  const postCount = count(row.post_count);
  if (!author || followers === null || following === null || postCount === null || typeof row.is_following !== 'boolean' || typeof row.is_self !== 'boolean') return null;
  return { author, followers, following, postCount, isFollowing: row.is_following, isSelf: row.is_self };
}

export const communityDecisionVerdicts = ['publish', 'reject', 'held'] as const;
export type CommunityDecisionVerdict = (typeof communityDecisionVerdicts)[number];

export const communityDecisionSources = ['rule', 'ai', 'operator', 'system', 'timeout'] as const;
export type CommunityDecisionSource = (typeof communityDecisionSources)[number];

export type CommunityDecision = { verdict: CommunityDecisionVerdict; reasonCode: string | null; decidedBy: CommunityDecisionSource; createdAt: string };

export type CommunityPostHistory = { post: CommunityPost; decisions: CommunityDecision[] };

export type HistoryStep = { kind: 'submitted'; at: string } | { kind: 'decision'; decision: CommunityDecision } | { kind: 'reviewing' };

function decisionOf(value: unknown): CommunityDecision | null {
  const row = record(value);
  if (!row) return null;
  const verdict = communityDecisionVerdicts.find(candidate => candidate === row.verdict);
  const decidedBy = communityDecisionSources.find(candidate => candidate === row.decided_by);
  const createdAt = text(row.created_at);
  if (!verdict || !decidedBy || createdAt === null) return null;
  return { verdict, reasonCode: text(row.reason_code), decidedBy, createdAt };
}

export function parsePostHistory(value: unknown): CommunityPostHistory | null {
  const row = record(value);
  if (!row || !Array.isArray(row.decisions)) return null;
  const post = parsePost(row.post);
  if (post === null) return null;
  const decisions: CommunityDecision[] = [];
  for (const entry of row.decisions) {
    const decision = decisionOf(entry);
    if (decision === null) return null;
    decisions.push(decision);
  }
  return { post, decisions };
}

export function historySteps(history: CommunityPostHistory): HistoryStep[] {
  const steps: HistoryStep[] = [{ kind: 'submitted', at: history.post.createdAt }];
  for (const decision of history.decisions) steps.push({ kind: 'decision', decision });
  if (history.post.status === 'pending') steps.push({ kind: 'reviewing' });
  return steps;
}

export function buildThreads(comments: readonly CommunityComment[]): CommunityThread[] {
  const roots = comments.filter(comment => comment.parentId === null);
  const known = new Set(roots.map(comment => comment.id));
  const orphans = comments.filter(comment => comment.parentId !== null && !known.has(comment.parentId));
  return [...roots, ...orphans].map(comment => ({
    comment,
    replies: comments.filter(reply => reply.parentId === comment.id),
  }));
}

export type DraftProblem = 'topic' | 'topic_label' | 'body_empty' | 'body_long' | 'images';

export function draftProblems(input: { topic: CommunityTopic | null; topicLabel: string; body: string; imageCount: number }): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (input.topic === null) problems.push('topic');
  else if (input.topic === customTopicId && !isTopicLabel(input.topicLabel)) problems.push('topic_label');
  const length = [...input.body.trim()].length;
  if (splitSticker(input.body.trim()).text === '') problems.push('body_empty');
  if (length > communityLimits.bodyMax) problems.push('body_long');
  if (input.imageCount > communityLimits.imagesMax) problems.push('images');
  return problems;
}

export type PostAge =
  | { unit: 'now' }
  | { unit: 'minutes' | 'hours' | 'days'; value: number }
  | { unit: 'date'; day: number; month: number };

export function ageOf(iso: string, nowMs: number): PostAge {
  const created = Date.parse(iso);
  if (!Number.isFinite(created)) return { unit: 'now' };
  const minutes = Math.floor((nowMs - created) / 60_000);
  if (minutes < 1) return { unit: 'now' };
  if (minutes < 60) return { unit: 'minutes', value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', value: hours };
  const days = Math.floor(hours / 24);
  if (days < 7) return { unit: 'days', value: days };
  const date = new Date(created);
  return { unit: 'date', day: date.getUTCDate(), month: date.getUTCMonth() + 1 };
}

export const moderationReasonCopy = new Map<string, [string, string]>([
  ['contact_or_offplatform', ['Bài có SĐT, Zalo, liên kết hoặc nhắc kéo giao dịch ra ngoài app.', 'The post includes a phone number, Zalo, a link, or asks to move the deal off the app.']],
  ['scam', ['Nội dung có dấu hiệu lừa đảo.', 'The post looks like a scam.']],
  ['ad_spam', ['Nội dung giống quảng cáo hoặc spam.', 'The post looks like an advertisement or spam.']],
  ['harassment', ['Nội dung có lời lẽ xúc phạm.', 'The post contains insulting language.']],
  ['sexual', ['Nội dung không phù hợp.', 'The post is not appropriate.']],
  ['political', ['Nội dung chính trị, không thuộc chủ đề nhà cửa.', 'The post is political and outside home services.']],
  ['off_topic', ['Nội dung không liên quan đến nhà cửa và dịch vụ.', 'The post is not about home services.']],
  ['media_review', ['Ảnh đang chờ kiểm duyệt thủ công trước khi hiển thị.', 'The images are waiting for manual review before they appear.']],
  ['reports', ['Nhiều người dùng đã báo cáo bài này nên bài được tạm ẩn để xem xét.', 'Several people reported this post, so it is hidden for review.']],
  ['review_timeout', ['Kiểm duyệt tự động chưa xong đúng hạn nên bài đang chờ xem xét thủ công.', 'Automatic review did not finish in time, so the post is waiting for manual review.']],
]);

export function replyProblems(body: string): DraftProblem[] {
  const length = [...body.trim()].length;
  const problems: DraftProblem[] = [];
  if (length === 0) problems.push('body_empty');
  if (length > communityLimits.replyMax) problems.push('body_long');
  return problems;
}
