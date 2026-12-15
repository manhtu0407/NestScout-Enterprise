import { authenticatedFunctionRequest, authenticatedRequest, authenticatedStorageRequest } from '@/lib/authenticated-rest';
import { loadConfig } from '@/lib/config';

import {
  parseComment,
  parsePost,
  parsePostHistory,
  parseProfile,
  parseState,
  type CommunityComment,
  type CommunityPost,
  type CommunityPostHistory,
  type CommunityProfile,
  type CommunityReportReason,
  type CommunityState,
  type CommunityTopic,
} from './community-model';
import { communityMockEnabled, mockRpc } from './community-mock';

export type CommunityErrorCode = 'unavailable' | 'unverified' | 'worker_incomplete' | 'muted' | 'invalid' | 'rate_limited' | 'duplicate' | 'upload' | 'network' | 'unknown';

export class CommunityError extends Error {
  readonly code: CommunityErrorCode;

  constructor(code: CommunityErrorCode) {
    super(`community:${code}`);
    this.name = 'CommunityError';
    this.code = code;
  }
}

const serverCodes = new Map<string, CommunityErrorCode>([
  ['community_unavailable', 'unavailable'],
  ['community_unverified', 'unverified'],
  ['community_worker_incomplete', 'worker_incomplete'],
  ['community_muted', 'muted'],
  ['community_invalid', 'invalid'],
  ['community_rate_limited', 'rate_limited'],
  ['community_duplicate', 'duplicate'],
]);

const imageTypes = new Map<string, string>([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);

export type PickedImage = { uri: string; mimeType?: string | null };

export type FeedQuery = { topic: CommunityTopic | null; followingOnly: boolean; before: string | null; limit: number };

async function rejection(response: Response): Promise<CommunityError> {
  const fallback: CommunityErrorCode = response.status === 401 || response.status === 403 ? 'unavailable' : 'unknown';
  try {
    const body: unknown = await response.json();
    const message = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : undefined;
    return new CommunityError(typeof message === 'string' ? (serverCodes.get(message) ?? fallback) : fallback);
  } catch {
    return new CommunityError(fallback);
  }
}

async function send(userId: string | null, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
  const body = JSON.stringify(args);
  try {
    if (userId !== null) return await authenticatedRequest(userId, `rpc/${name}`, { method: 'POST', body, signal });
    const config = loadConfig();
    return await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
      method: 'POST',
      signal,
      body,
      headers: { apikey: config.supabasePublishableKey, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new CommunityError('network');
  }
}

async function callMock(userId: string | null, name: string, args: Record<string, unknown>): Promise<unknown> {
  await new Promise(resolve => setTimeout(resolve, 250));
  const outcome = mockRpc(userId, name, args);
  if (outcome.ok) return outcome.value;
  throw new CommunityError(serverCodes.get(outcome.message) ?? 'unknown');
}

async function call(userId: string | null, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (communityMockEnabled) return callMock(userId, name, args);
  const response = await send(userId, name, args, signal);
  if (!response.ok) throw await rejection(response);
  return response.json();
}

function rows<T>(value: unknown, parse: (row: unknown) => T | null): T[] {
  if (!Array.isArray(value)) throw new CommunityError('unknown');
  return value.map(row => {
    const item = parse(row);
    if (item === null) throw new CommunityError('unknown');
    return item;
  });
}

export async function readAccess(userId: string | null, signal: AbortSignal): Promise<CommunityState> {
  const state = parseState(await call(userId, 'community_access', {}, signal));
  if (state === null) throw new CommunityError('unknown');
  return state;
}

export async function readFeed(userId: string | null, query: FeedQuery, signal: AbortSignal): Promise<CommunityPost[]> {
  const value = await call(userId, 'community_feed', {
    p_topic: query.topic,
    p_following_only: query.followingOnly,
    p_before: query.before,
    p_limit: query.limit,
  }, signal);
  return rows(value, parsePost);
}

export async function readPost(userId: string | null, postId: string, signal: AbortSignal): Promise<CommunityPost | null> {
  const value = await call(userId, 'community_post_detail', { p_post_id: postId }, signal);
  if (value === null) return null;
  const post = parsePost(value);
  if (post === null) throw new CommunityError('unknown');
  return post;
}

export async function readComments(userId: string | null, postId: string, signal: AbortSignal): Promise<CommunityComment[]> {
  return rows(await call(userId, 'community_post_comments', { p_post_id: postId }, signal), parseComment);
}

export async function readProfile(userId: string | null, authorId: string, signal: AbortSignal): Promise<CommunityProfile | null> {
  const value = await call(userId, 'community_author_profile', { p_user: authorId }, signal);
  if (value === null) return null;
  const profile = parseProfile(value);
  if (profile === null) throw new CommunityError('unknown');
  return profile;
}

export async function readMyPosts(userId: string, signal: AbortSignal): Promise<CommunityPost[]> {
  return rows(await call(userId, 'community_my_posts', { p_limit: 50 }, signal), parsePost);
}

export async function readMyPostHistory(userId: string, postId: string, signal: AbortSignal): Promise<CommunityPostHistory | null> {
  const value = await call(userId, 'community_my_post_history', { p_post_id: postId }, signal);
  if (value === null) return null;
  const history = parsePostHistory(value);
  if (history === null) throw new CommunityError('unknown');
  return history;
}

async function uploadImage(userId: string, postId: string, index: number, image: PickedImage, signal: AbortSignal): Promise<string> {
  const mimeType = image.mimeType ?? 'image/jpeg';
  const extension = imageTypes.get(mimeType);
  if (extension === undefined) throw new CommunityError('invalid');
  const path = `${userId}/${postId}/${index}.${extension}`;
  if (communityMockEnabled) return path;
  const source = await fetch(image.uri, { signal });
  if (!source.ok) throw new CommunityError('upload');
  const body = await source.blob();
  const response = await authenticatedStorageRequest(userId, `community-media/${path}`, { method: 'POST', signal, body, contentType: mimeType, upsert: true });
  if (!response.ok) throw new CommunityError('upload');
  return path;
}

export type NewPost = { postId: string; idempotencyKey: string; topic: CommunityTopic; topicLabel: string | null; body: string; images: readonly PickedImage[] };

export async function createPost(userId: string, post: NewPost, signal: AbortSignal): Promise<void> {
  const mediaPaths: string[] = [];
  for (const [position, image] of post.images.entries()) {
    mediaPaths.push(await uploadImage(userId, post.postId, position + 1, image, signal));
  }
  await call(userId, 'community_create_post', {
    p_post_id: post.postId,
    p_idempotency_key: post.idempotencyKey,
    p_topic: post.topic,
    p_topic_label: post.topicLabel,
    p_body: post.body,
    p_media_paths: mediaPaths,
  }, signal);
}

export type NewComment = { commentId: string; idempotencyKey: string; postId: string; parentId: string | null; body: string };

export async function createComment(userId: string, comment: NewComment, signal: AbortSignal): Promise<void> {
  await call(userId, 'community_create_comment', {
    p_comment_id: comment.commentId,
    p_idempotency_key: comment.idempotencyKey,
    p_post_id: comment.postId,
    p_parent_id: comment.parentId,
    p_body: comment.body,
  }, signal);
}

export async function setHelpful(userId: string, kind: 'post' | 'comment', target: string, on: boolean, signal: AbortSignal): Promise<void> {
  await call(userId, 'community_set_helpful', { p_kind: kind, p_target: target, p_on: on }, signal);
}

export async function setFollow(userId: string, target: string, on: boolean, signal: AbortSignal): Promise<void> {
  await call(userId, 'community_set_follow', { p_user: target, p_on: on }, signal);
}

export async function setBlock(userId: string, target: string, on: boolean, signal: AbortSignal): Promise<void> {
  await call(userId, 'community_set_block', { p_user: target, p_on: on }, signal);
}

export async function reportItem(userId: string, kind: 'post' | 'comment', target: string, reason: CommunityReportReason, signal: AbortSignal): Promise<void> {
  await call(userId, 'community_report', { p_kind: kind, p_target: target, p_reason: reason, p_detail: '' }, signal);
}

export type ModerationOutcome = 'pending' | 'published' | 'rejected' | 'held';

export async function requestModeration(userId: string, kind: 'post' | 'comment', id: string, signal: AbortSignal): Promise<ModerationOutcome> {
  if (communityMockEnabled) return 'published';
  const response = await authenticatedFunctionRequest(userId, 'kael', { kind, id }, signal, (url, init) => fetch(url, {
    ...init,
    headers: { ...init.headers, 'x-kael-operation': 'community-moderate' },
  }));
  if (!response.ok && response.status !== 202) throw new CommunityError('unknown');
  const body: unknown = await response.json();
  const status = typeof body === 'object' && body !== null ? (body as { status?: unknown }).status : undefined;
  if (status === 'pending' || status === 'published' || status === 'rejected' || status === 'held') return status;
  throw new CommunityError('unknown');
}
