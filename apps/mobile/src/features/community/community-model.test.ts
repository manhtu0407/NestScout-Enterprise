import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  ageOf,
  buildThreads,
  communityStickers,
  draftProblems,
  historySteps,
  isTopicLabel,
  parseComment,
  parsePost,
  parsePostHistory,
  parseProfile,
  parseState,
  replyProblems,
  splitSticker,
  suggestTopicLabels,
  topicName,
  writeGate,
  type CommunityComment,
  type CommunityPostHistory,
} from './community-model';

const author = { id: 'user-1', role: 'customer', display_name: 'Lan', trade: null, area: null, verified: false };

const postRow = {
  id: 'post-1',
  topic: 'electric',
  body: 'Ổ cắm bị nóng',
  status: 'published',
  reason_code: null,
  media_count: 0,
  media: [],
  helpful_count: 2,
  comment_count: 1,
  viewer_helpful: false,
  created_at: '2026-12-14T10:00:00Z',
  published_at: '2026-12-14T10:00:01Z',
  author,
};

const commentRow = {
  id: 'comment-1',
  parent_id: null,
  body: 'Tắt cầu dao trước nhé',
  status: 'published',
  helpful_count: 0,
  viewer_helpful: false,
  created_at: '2026-12-14T10:05:00Z',
  author,
};

function comment(id: string, parentId: string | null): CommunityComment {
  const parsed = parseComment({ ...commentRow, id, parent_id: parentId });
  if (parsed === null) throw new Error('fixture invalid');
  return parsed;
}

const decisionRow = { verdict: 'reject', reason_code: 'contact_or_offplatform', decided_by: 'rule', created_at: '2026-12-14T10:01:00Z' };

function historyOf(value: unknown): CommunityPostHistory {
  const parsed = parsePostHistory(value);
  if (parsed === null) throw new Error('fixture invalid');
  return parsed;
}

describe('parsePostHistory', () => {
  it('keeps the decisions in server order with camel-cased fields', () => {
    const history = historyOf({ post: { ...postRow, status: 'rejected', reason_code: 'contact_or_offplatform' }, decisions: [decisionRow] });

    expect(history.decisions).toEqual([{ verdict: 'reject', reasonCode: 'contact_or_offplatform', decidedBy: 'rule', createdAt: '2026-12-14T10:01:00Z' }]);
  });

  it('rejects a decision with an unknown verdict or decider instead of rendering it', () => {
    expect(parsePostHistory({ post: postRow, decisions: [{ ...decisionRow, verdict: 'approve' }] })).toBeNull();
    expect(parsePostHistory({ post: postRow, decisions: [{ ...decisionRow, decided_by: 'admin' }] })).toBeNull();
  });

  it('rejects a payload without a decisions list or with an invalid post', () => {
    expect(parsePostHistory({ post: postRow })).toBeNull();
    expect(parsePostHistory({ post: { ...postRow, topic: 'crypto' }, decisions: [] })).toBeNull();
  });
});

describe('historySteps', () => {
  it('shows a pending post as submitted and still under review', () => {
    const history = historyOf({ post: { ...postRow, status: 'pending' }, decisions: [] });

    expect(historySteps(history).map(step => step.kind)).toEqual(['submitted', 'reviewing']);
  });

  it('drops the review step once a decision is final and keeps the decisions in order', () => {
    const history = historyOf({
      post: { ...postRow, status: 'published' },
      decisions: [
        { ...decisionRow, verdict: 'held', reason_code: 'reports', decided_by: 'system' },
        { ...decisionRow, verdict: 'publish', reason_code: null, decided_by: 'operator' },
      ],
    });

    expect(historySteps(history).map(step => (step.kind === 'decision' ? step.decision.verdict : step.kind))).toEqual(['submitted', 'held', 'publish']);
  });
});

describe('writeGate', () => {
  it.each([
    [null, 'loading'],
    ['guest', 'sign_in'],
    ['worker_incomplete', 'complete_profile'],
    ['muted', 'muted'],
    ['customer', 'open'],
    ['worker', 'open'],
  ] as const)('maps %s to %s', (state, gate) => {
    expect(writeGate(state)).toBe(gate);
  });
});

describe('parseState', () => {
  it('accepts only the server state vocabulary', () => {
    expect(parseState({ state: 'worker' })).toBe('worker');
    expect(parseState({ state: 'admin' })).toBeNull();
    expect(parseState('worker')).toBeNull();
  });
});

describe('parsePost', () => {
  it('accepts a complete published post row', () => {
    expect(parsePost(postRow)?.topic).toBe('electric');
  });

  it('keeps the author photo path and version the server sends', () => {
    const parsed = parsePost({ ...postRow, author: { ...author, avatar_path: 'user-1/avatar', avatar_version: '2026-12-14T09:00:00Z' } });
    expect(parsed?.author).toMatchObject({ avatarPath: 'user-1/avatar', avatarVersion: '2026-12-14T09:00:00Z' });
  });

  it('treats a missing or empty author photo as no photo', () => {
    expect(parsePost(postRow)?.author).toMatchObject({ avatarPath: null, avatarVersion: null });
    expect(parsePost({ ...postRow, author: { ...author, avatar_path: '', avatar_version: '' } })?.author).toMatchObject({ avatarPath: null, avatarVersion: null });
  });

  it('rejects a topic outside the catalog instead of rendering it', () => {
    expect(parsePost({ ...postRow, topic: 'crypto' })).toBeNull();
  });

  it('keeps the typed name only for the custom topic', () => {
    expect(parsePost({ ...postRow, topic: 'other', topic_label: 'Thuê nhà' })?.topicLabel).toBe('Thuê nhà');
    expect(parsePost({ ...postRow, topic_label: 'Thuê nhà' })?.topicLabel).toBeNull();
  });

  it('rejects a custom topic row that has no typed name', () => {
    expect(parsePost({ ...postRow, topic: 'other', topic_label: null })).toBeNull();
  });

  it('rejects a negative or fractional count instead of showing it', () => {
    expect(parsePost({ ...postRow, helpful_count: -1 })).toBeNull();
    expect(parsePost({ ...postRow, comment_count: 1.5 })).toBeNull();
  });

  it('rejects an author whose role is not customer or worker', () => {
    expect(parsePost({ ...postRow, author: { ...author, role: 'operator' } })).toBeNull();
  });
});

describe('parseComment', () => {
  it('keeps a null parent as a root comment', () => {
    expect(parseComment(commentRow)?.parentId).toBeNull();
  });

  it('rejects a missing parent field rather than treating it as root', () => {
    const withoutParent: Record<string, unknown> = { ...commentRow };
    delete withoutParent.parent_id;
    expect(parseComment(withoutParent)).toBeNull();
  });
});

describe('parseProfile', () => {
  it('accepts profile counts and the follow flags', () => {
    const profile = parseProfile({ ...author, role: 'worker', followers: 3, following: 1, post_count: 2, is_following: true, is_self: false });
    expect(profile).toMatchObject({ followers: 3, isFollowing: true, isSelf: false });
  });

  it('rejects a profile without a boolean follow flag', () => {
    expect(parseProfile({ ...author, followers: 0, following: 0, post_count: 0, is_following: 'yes', is_self: false })).toBeNull();
  });
});

describe('buildThreads', () => {
  it('groups one-level replies under their root comment', () => {
    const threads = buildThreads([comment('a', null), comment('b', 'a'), comment('c', 'a')]);
    expect(threads.map(thread => thread.comment.id)).toEqual(['a']);
    expect(threads[0]?.replies.map(reply => reply.id)).toEqual(['b', 'c']);
  });

  it('keeps a reply whose root is missing as its own thread instead of dropping it', () => {
    const threads = buildThreads([comment('orphan', 'gone')]);
    expect(threads.map(thread => thread.comment.id)).toEqual(['orphan']);
  });
});

describe('draftProblems', () => {
  it('requires a topic and a non-empty body', () => {
    expect(draftProblems({ topic: null, topicLabel: '', body: '   ', imageCount: 0 })).toEqual(['topic', 'body_empty']);
  });

  it('counts the body in characters, so a 2000-character Vietnamese post is allowed', () => {
    expect(draftProblems({ topic: 'water', topicLabel: '', body: 'ệ'.repeat(2000), imageCount: 0 })).toEqual([]);
    expect(draftProblems({ topic: 'water', topicLabel: '', body: 'ệ'.repeat(2001), imageCount: 0 })).toEqual(['body_long']);
  });

  it('caps the image count at four', () => {
    expect(draftProblems({ topic: 'water', topicLabel: '', body: 'ok', imageCount: 5 })).toEqual(['images']);
  });

  it('requires a usable name when the custom topic is chosen', () => {
    expect(draftProblems({ topic: 'other', topicLabel: '', body: 'ok', imageCount: 0 })).toEqual(['topic_label']);
    expect(draftProblems({ topic: 'other', topicLabel: 'Thuê nhà', body: 'ok', imageCount: 0 })).toEqual([]);
  });

  it('ignores a typed name when a catalog topic is chosen', () => {
    expect(draftProblems({ topic: 'water', topicLabel: '0909', body: 'ok', imageCount: 0 })).toEqual([]);
  });
});

describe('custom topic names', () => {
  it('accepts a short typed name in letters and spaces', () => {
    expect(isTopicLabel('Thuê nhà')).toBe(true);
    expect(isTopicLabel('Phong thủy')).toBe(true);
  });

  it('refuses names that are too short, too long or carry numbers, symbols or contact channels', () => {
    expect(isTopicLabel('A')).toBe(false);
    expect(isTopicLabel('a'.repeat(41))).toBe(false);
    expect(isTopicLabel('Gọi 0909 123')).toBe(false);
    expect(isTopicLabel('Nhắn qua Zalo')).toBe(false);
    expect(isTopicLabel('inbox@mail')).toBe(false);
    expect(isTopicLabel('https://example')).toBe(false);
  });

  it('suggests home-life topics that go beyond the service trades, matching without accents', () => {
    const pick = (vi: string) => vi;
    expect(suggestTopicLabels('thue', pick)).toContain('Thuê và cho thuê nhà');
    expect(suggestTopicLabels('phong', pick)).toContain('Phong thủy');
    expect(suggestTopicLabels('', pick).length).toBeLessThanOrEqual(8);
    expect(suggestTopicLabels('', pick).length).toBeGreaterThan(0);
  });

  it('does not suggest the exact text that is already typed', () => {
    expect(suggestTopicLabels('Phong thủy', value => value)).not.toContain('Phong thủy');
  });

  it('names a post by its catalog label, or by the typed name for the custom topic', () => {
    const pick = (vi: string) => vi;
    expect(topicName('water', null, pick)).toBe('Nước');
    expect(topicName('other', 'Thuê nhà', pick)).toBe('Thuê nhà');
  });
});

describe('ageOf', () => {
  const created = '2026-12-14T10:00:00Z';
  const at = (minutes: number) => Date.parse(created) + minutes * 60_000;

  it('reports under a minute as now, and minutes, hours and days within a week', () => {
    expect(ageOf(created, at(0.5))).toEqual({ unit: 'now' });
    expect(ageOf(created, at(45))).toEqual({ unit: 'minutes', value: 45 });
    expect(ageOf(created, at(60 * 5))).toEqual({ unit: 'hours', value: 5 });
    expect(ageOf(created, at(60 * 24 * 3))).toEqual({ unit: 'days', value: 3 });
  });

  it('switches to the calendar date once a post is a week old', () => {
    expect(ageOf(created, at(60 * 24 * 8))).toEqual({ unit: 'date', day: 14, month: 12 });
  });

  it('treats an unparseable timestamp as now instead of showing NaN', () => {
    expect(ageOf('not-a-date', at(0))).toEqual({ unit: 'now' });
  });
});

describe('replyProblems', () => {
  it('rejects an empty reply and one over 1000 characters', () => {
    expect(replyProblems('  ')).toEqual(['body_empty']);
    expect(replyProblems('a'.repeat(1001))).toEqual(['body_long']);
    expect(replyProblems('a'.repeat(1000))).toEqual([]);
  });
});

describe('community stickers', () => {
  it('reads only a known sticker at the end of a body', () => {
    expect(splitSticker('[kael:love]')).toEqual({ text: '', sticker: 'love' });
    expect(splitSticker('[kael:zalo]')).toEqual({ text: '[kael:zalo]', sticker: null });
    expect(splitSticker('[kael:love] nhé')).toEqual({ text: '[kael:love] nhé', sticker: null });
  });

  it('offers exactly the stickers that moderation and the duplicate guard recognise', () => {
    const rust = readFileSync(path.resolve(__dirname, '../../../../../services/kael-core/durable/src/community_moderation.rs'), 'utf8');
    const list = /const STICKERS[^=]*= \[([^\]]*)\]/.exec(rust)?.[1] ?? '';

    expect([...list.matchAll(/"([a-z-]+)"/g)].map(match => match[1])).toEqual(communityStickers.map(entry => entry.id));
    const sql = readFileSync(path.resolve(__dirname, '../../../../../supabase/migrations/20261222110000_community_sticker_duplicate_allowlist.sql'), 'utf8');
    expect(/kael:\(([a-z|-]+)\)/.exec(sql)?.[1]?.split('|')).toEqual(communityStickers.map(entry => entry.id));
  });
});
