import { Platform } from 'react-native';

import type { CommunityState, CommunityTopic } from './community-model';

export function communityMockAllowed(input: { development: boolean; platform: string; target: string | undefined }): boolean {
  return input.development && input.platform === 'web' && input.target === 'hosted-canary';
}

export const communityMockEnabled = communityMockAllowed({
  development: __DEV__,
  platform: Platform.OS,
  target: process.env.EXPO_PUBLIC_NESTSCOUT_TARGET,
});

const mockViewerStates: readonly CommunityState[] = ['customer', 'worker', 'unverified', 'worker_incomplete', 'muted'];

export function mockViewerState(): CommunityState {
  const requested = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('viewer');
  return mockViewerStates.find(state => state === requested) ?? 'customer';
}

export const mockMemberId = 'mock-member';

export function previewMemberId(requested: unknown): string | null {
  return communityMockEnabled && requested === 'member' ? mockMemberId : null;
}

type Row = Record<string, unknown>;
type Author = { id: string; role: 'customer' | 'worker'; display_name: string; trade: string | null; area: string | null; verified: boolean };
export type Outcome = { ok: true; value: unknown } | { ok: false; message: string };

type DecisionRecord = { verdict: 'publish' | 'reject' | 'held'; reason_code: string | null; decided_by: 'rule' | 'ai' | 'operator' | 'system' | 'timeout'; created_at: string };
type PostRecord = { id: string; topic: CommunityTopic; topicLabel?: string; body: string; author: Author; createdAt: string; media: string[]; baseline: number; status?: 'pending' | 'held' | 'rejected'; reason?: string; decisions?: DecisionRecord[] };
type CommentRecord = { id: string; postId: string; parentId: string | null; body: string; author: Author; createdAt: string; baseline: number };

const bootedAt = Date.now();

function minutesAgo(minutes: number): string {
  return new Date(bootedAt - minutes * 60_000).toISOString();
}

const nam: Author = { id: 'mock-worker-nam', role: 'worker', display_name: 'Anh Nam', trade: 'Thợ điện', area: 'Quận 7', verified: true };
const hoa: Author = { id: 'mock-worker-hoa', role: 'worker', display_name: 'Chị Hoa', trade: 'Thợ nước', area: 'Bình Thạnh', verified: true };
const linh: Author = { id: 'mock-customer-linh', role: 'customer', display_name: 'Linh', trade: null, area: null, verified: false };
const minh: Author = { id: 'mock-customer-minh', role: 'customer', display_name: 'Minh', trade: null, area: null, verified: false };

const posts: PostRecord[] = [
  {
    id: 'mock-post-1',
    topic: 'electric',
    body: 'Aptomat nhảy liên tục thường do quá tải hoặc chập ở một nhánh. Hãy tắt hết thiết bị, bật lại từng nhánh để tìm nhánh gây lỗi. Nếu aptomat nóng khi chạm vào thì phải thay ngay, đừng cố dùng tiếp.',
    author: nam,
    createdAt: minutesAgo(35),
    media: [],
    baseline: 23,
  },
  {
    id: 'mock-post-2',
    topic: 'aircon',
    body: 'Điều hòa 12000 BTU cho phòng khoảng 20m² thì bao lâu nên vệ sinh một lần? Mình bật lần đầu sau mùa mưa thấy có mùi khó chịu.',
    author: linh,
    createdAt: minutesAgo(70),
    media: [],
    baseline: 8,
  },
  {
    id: 'mock-post-3',
    topic: 'water',
    body: 'Vòi ở tầng cao yếu nước thường không phải do áp lực tổng. Hay gặp nhất là van một chiều bị kẹt hoặc lưới lọc đầu vòi bị bẩn. Kiểm tra hai chỗ này trước khi thay bơm nhé.',
    author: hoa,
    createdAt: minutesAgo(180),
    media: [],
    baseline: 15,
  },
  {
    id: 'mock-post-4',
    topic: 'cleaning',
    body: 'Có ai dùng dịch vụ tổng vệ sinh sau khi sửa nhà chưa? Mình cần chọn đơn vị làm sạch bụi xi măng, nên hỏi gì trước khi đặt?',
    author: minh,
    createdAt: minutesAgo(300),
    media: [],
    baseline: 5,
  },
  {
    id: 'mock-post-5',
    topic: 'sofa-carpet',
    body: 'Ghế sofa da bị bong lớp phủ ở tay vịn. Nên dán lại bằng keo chuyên dụng hay thay lớp phủ mới? Mình đính kèm hai ảnh.',
    author: linh,
    createdAt: minutesAgo(600),
    media: ['mock/sofa-1.jpg', 'mock/sofa-2.jpg'],
    baseline: 3,
  },
  {
    id: 'mock-post-6',
    topic: 'home-qa',
    body: 'Nhà mình mới thuê, bếp đôi khi có mùi gas nhẹ dù van đã khóa. Mình nên gọi ai trước và có cần tạm ngừng dùng bếp không?',
    author: minh,
    createdAt: minutesAgo(2880),
    media: [],
    baseline: 11,
  },
  {
    id: 'mock-post-7',
    topic: 'minor-repair',
    body: 'Vòi sen phòng tắm tầng 2 bị rò nước ở chân van. Ai gần Quận 2 có thể giới thiệu thợ sửa nhanh không?',
    author: viewerAuthor('mock-member'),
    createdAt: minutesAgo(15),
    media: [],
    baseline: 0,
    status: 'held',
    decisions: [{ verdict: 'held', reason_code: null, decided_by: 'ai', created_at: minutesAgo(14) }],
  },
  {
    id: 'mock-post-8',
    topic: 'home-qa',
    body: 'Ai có thợ sửa bếp gas ở Quận 9 không? Nhắn mình qua Zalo nhé, mình cần gấp.',
    author: viewerAuthor('mock-member'),
    createdAt: minutesAgo(190),
    media: [],
    baseline: 0,
    status: 'rejected',
    reason: 'contact_or_offplatform',
    decisions: [{ verdict: 'reject', reason_code: 'contact_or_offplatform', decided_by: 'rule', created_at: minutesAgo(189) }],
  },
  {
    id: 'mock-post-9',
    topic: 'water',
    body: 'Đường ống sau nhà kêu lọc xọc mỗi khi đóng vòi, có phải áp lực nước quá cao không?',
    author: viewerAuthor('mock-member'),
    createdAt: minutesAgo(1500),
    media: [],
    baseline: 2,
    decisions: [{ verdict: 'publish', reason_code: null, decided_by: 'ai', created_at: minutesAgo(1499) }],
  },
  {
    id: 'mock-post-10',
    topic: 'aircon',
    body: 'Máy lạnh chảy nước ra tường phòng ngủ, nên tự xử lý trước hay gọi thợ luôn?',
    author: viewerAuthor('mock-member'),
    createdAt: minutesAgo(3000),
    media: [],
    baseline: 0,
    status: 'held',
    reason: 'reports',
    decisions: [
      { verdict: 'publish', reason_code: null, decided_by: 'ai', created_at: minutesAgo(2999) },
      { verdict: 'held', reason_code: 'reports', decided_by: 'system', created_at: minutesAgo(60) },
    ],
  },
  {
    id: 'mock-post-11',
    topic: 'sofa-carpet',
    body: 'Thảm phòng khách có mùi ẩm sau mưa, nên phơi nắng hay dùng máy hút ẩm?',
    author: viewerAuthor('mock-member'),
    createdAt: minutesAgo(1),
    media: [],
    baseline: 0,
    status: 'pending',
    decisions: [],
  },
];

const comments: CommentRecord[] = [
  { id: 'mock-comment-1', postId: 'mock-post-1', parentId: null, body: 'Cảm ơn anh, em thử bật từng nhánh xem sao.', author: linh, createdAt: minutesAgo(20), baseline: 1 },
  { id: 'mock-comment-2', postId: 'mock-post-1', parentId: 'mock-comment-1', body: 'Nếu nhánh bếp là thủ phạm thì khả năng cao dây cũ bị hở. Nên gọi thợ kiểm tra.', author: nam, createdAt: minutesAgo(12), baseline: 0 },
  { id: 'mock-comment-3', postId: 'mock-post-1', parentId: null, body: 'Aptomat nóng thì thay ngay đúng không anh?', author: minh, createdAt: minutesAgo(8), baseline: 0 },
  { id: 'mock-comment-4', postId: 'mock-post-2', parentId: null, body: 'Mùi khi mới bật thường do dàn lạnh có bụi ẩm. Nên vệ sinh dàn lạnh và thay lưới lọc trước mùa nóng.', author: hoa, createdAt: minutesAgo(50), baseline: 4 },
  { id: 'mock-comment-5', postId: 'mock-post-3', parentId: null, body: 'Đúng rồi, kiểm tra lưới lọc đầu vòi là ra ngay.', author: minh, createdAt: minutesAgo(90), baseline: 1 },
  { id: 'mock-comment-6', postId: 'mock-post-4', parentId: null, body: 'Nên hỏi về khâu hút bụi, đồ bảo hộ và có làm vệ sinh lần hai không.', author: nam, createdAt: minutesAgo(200), baseline: 2 },
];

const reactions = new Set<string>();
const follows = new Set<string>(['mock-customer-minh|mock-worker-nam', 'mock-customer-linh|mock-worker-hoa']);
const blocks = new Set<string>();

const ok = (value: unknown): Outcome => ({ ok: true, value });
const fail = (message: string): Outcome => ({ ok: false, message });

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function viewerAuthor(viewer: string): Author {
  return { id: viewer, role: 'customer', display_name: 'Bạn', trade: null, area: null, verified: false };
}

function knownAuthor(id: string): Author | null {
  return [nam, hoa, linh, minh, ...posts.map(post => post.author), ...comments.map(comment => comment.author)].find(author => author.id === id) ?? null;
}

function countReactions(kind: 'post' | 'comment', target: string): number {
  return [...reactions].filter(key => key.endsWith(`|${kind}|${target}`)).length;
}

function visibleTo(viewer: string | null, authorId: string): boolean {
  if (viewer === null) return true;
  return !blocks.has(`${viewer}|${authorId}`) && !blocks.has(`${authorId}|${viewer}`);
}

function postRow(post: PostRecord, viewer: string | null): Row {
  return {
    id: post.id,
    topic: post.topic,
    topic_label: post.topicLabel ?? null,
    body: post.body,
    status: post.status ?? 'published',
    reason_code: post.reason ?? null,
    media: post.media,
    media_count: post.media.length,
    helpful_count: post.baseline + countReactions('post', post.id),
    comment_count: comments.filter(comment => comment.postId === post.id).length,
    viewer_helpful: viewer !== null && reactions.has(`${viewer}|post|${post.id}`),
    created_at: post.createdAt,
    author: post.author,
  };
}

function commentRow(comment: CommentRecord, viewer: string | null): Row {
  return {
    id: comment.id,
    parent_id: comment.parentId,
    body: comment.body,
    status: 'published',
    helpful_count: comment.baseline + countReactions('comment', comment.id),
    viewer_helpful: viewer !== null && reactions.has(`${viewer}|comment|${comment.id}`),
    created_at: comment.createdAt,
    author: comment.author,
  };
}

function feedRows(viewer: string | null, args: Record<string, unknown>): Row[] {
  const topic = typeof args.p_topic === 'string' ? args.p_topic : null;
  const followingOnly = args.p_following_only === true;
  const before = typeof args.p_before === 'string' ? Date.parse(args.p_before) : Number.POSITIVE_INFINITY;
  const limit = typeof args.p_limit === 'number' ? args.p_limit : 20;
  if (followingOnly && viewer === null) return [];
  return posts
    .filter(post => (post.status ?? 'published') === 'published')
    .filter(post => topic === null || post.topic === topic)
    .filter(post => visibleTo(viewer, post.author.id))
    .filter(post => !followingOnly || follows.has(`${viewer}|${post.author.id}`))
    .filter(post => Date.parse(post.createdAt) < before)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map(post => postRow(post, viewer));
}

function profileRow(target: string, viewer: string | null): Row | null {
  const author = knownAuthor(target);
  if (author === null) return null;
  return {
    ...author,
    followers: [...follows].filter(edge => edge.endsWith(`|${target}`)).length,
    following: [...follows].filter(edge => edge.startsWith(`${target}|`)).length,
    post_count: posts.filter(post => post.author.id === target).length,
    is_following: viewer !== null && follows.has(`${viewer}|${target}`),
    is_self: viewer === target,
  };
}

function toggle(set: Set<string>, key: string, on: boolean): void {
  if (on) set.add(key);
  else set.delete(key);
}

export function mockRpc(viewer: string | null, name: string, args: Record<string, unknown>): Outcome {
  switch (name) {
    case 'community_access':
      return ok({ state: viewer === null ? 'guest' : mockViewerState() });
    case 'community_feed':
      return ok(feedRows(viewer, args));
    case 'community_post_detail': {
      const post = posts.find(candidate => candidate.id === text(args.p_post_id));
      return ok(post && visibleTo(viewer, post.author.id) && ((post.status ?? 'published') === 'published' || post.author.id === viewer) ? postRow(post, viewer) : null);
    }
    case 'community_post_comments':
      return ok(comments
        .filter(comment => comment.postId === text(args.p_post_id) && visibleTo(viewer, comment.author.id))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map(comment => commentRow(comment, viewer)));
    case 'community_author_profile': {
      const profile = profileRow(text(args.p_user), viewer);
      return ok(profile);
    }
    case 'community_my_posts':
      if (viewer === null) return fail('community_unavailable');
      return ok(posts.filter(post => post.author.id === viewer).map(post => postRow(post, viewer)));
    case 'community_my_post_history': {
      if (viewer === null) return fail('community_unavailable');
      const owned = posts.find(candidate => candidate.id === text(args.p_post_id) && candidate.author.id === viewer);
      if (owned === undefined) return ok(null);
      return ok({ post: postRow(owned, viewer), decisions: owned.decisions ?? [] });
    }
    case 'community_create_post': {
      if (viewer === null) return fail('community_unverified');
      const postId = text(args.p_post_id);
      if (!posts.some(post => post.id === postId)) {
        posts.unshift({
          id: postId,
          topic: text(args.p_topic) as CommunityTopic,
          topicLabel: typeof args.p_topic_label === 'string' ? args.p_topic_label : undefined,
          body: text(args.p_body),
          author: viewerAuthor(viewer),
          createdAt: new Date().toISOString(),
          media: list(args.p_media_paths),
          baseline: 0,
        });
      }
      return ok(null);
    }
    case 'community_create_comment': {
      if (viewer === null) return fail('community_unverified');
      const commentId = text(args.p_comment_id);
      if (!comments.some(comment => comment.id === commentId)) {
        comments.push({
          id: commentId,
          postId: text(args.p_post_id),
          parentId: typeof args.p_parent_id === 'string' ? args.p_parent_id : null,
          body: text(args.p_body),
          author: viewerAuthor(viewer),
          createdAt: new Date().toISOString(),
          baseline: 0,
        });
      }
      return ok(null);
    }
    case 'community_set_helpful':
      if (viewer === null) return fail('community_unverified');
      toggle(reactions, `${viewer}|${text(args.p_kind)}|${text(args.p_target)}`, args.p_on === true);
      return ok(null);
    case 'community_set_follow':
      if (viewer === null) return fail('community_unverified');
      toggle(follows, `${viewer}|${text(args.p_user)}`, args.p_on === true);
      return ok(null);
    case 'community_set_block': {
      if (viewer === null) return fail('community_unverified');
      const target = text(args.p_user);
      toggle(blocks, `${viewer}|${target}`, args.p_on === true);
      if (args.p_on === true) {
        follows.delete(`${viewer}|${target}`);
        follows.delete(`${target}|${viewer}`);
      }
      return ok(null);
    }
    case 'community_report':
      return ok(null);
    default:
      return fail('community_unavailable');
  }
}
