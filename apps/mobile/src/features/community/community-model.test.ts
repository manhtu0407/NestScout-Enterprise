import {
  ageOf,
  buildThreads,
  draftProblems,
  parseComment,
  parsePost,
  parseProfile,
  parseState,
  replyProblems,
  writeGate,
  type CommunityComment,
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

describe('writeGate', () => {
  it.each([
    [null, 'loading'],
    ['guest', 'sign_in'],
    ['unverified', 'verify_phone'],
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

  it('rejects a topic outside the catalog instead of rendering it', () => {
    expect(parsePost({ ...postRow, topic: 'crypto' })).toBeNull();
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
    expect(draftProblems({ topic: null, body: '   ', imageCount: 0 })).toEqual(['topic', 'body_empty']);
  });

  it('counts the body in characters, so a 2000-character Vietnamese post is allowed', () => {
    expect(draftProblems({ topic: 'water', body: 'ệ'.repeat(2000), imageCount: 0 })).toEqual([]);
    expect(draftProblems({ topic: 'water', body: 'ệ'.repeat(2001), imageCount: 0 })).toEqual(['body_long']);
  });

  it('caps the image count at four', () => {
    expect(draftProblems({ topic: 'water', body: 'ok', imageCount: 5 })).toEqual(['images']);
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
