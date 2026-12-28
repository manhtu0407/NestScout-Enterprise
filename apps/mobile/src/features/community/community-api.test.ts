import { authenticatedFunctionRequest, authenticatedRequest, authenticatedStorageRequest } from '@/lib/authenticated-rest';

import { createComment, createPost, deleteMyPost, readAccess, readMyPostHistory, requestModeration } from './community-api';

jest.mock('@/lib/authenticated-rest', () => ({
  authenticatedRequest: jest.fn(),
  authenticatedFunctionRequest: jest.fn(),
  authenticatedStorageRequest: jest.fn(),
}));

jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'https://project.example.test', supabasePublishableKey: 'publishable-key' }),
}));

const rest = authenticatedRequest as jest.Mock;
const storage = authenticatedStorageRequest as jest.Mock;
const kael = authenticatedFunctionRequest as jest.Mock;

function reply(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body, body: null } as unknown as Response;
}

const signal = new AbortController().signal;

const newPost = { postId: 'post-1', idempotencyKey: 'key-1', topic: 'water' as const, topicLabel: null, body: 'Nước yếu', images: [] };

beforeEach(() => {
  jest.clearAllMocks();
});

describe('guest reads', () => {
  it('send only the publishable key and never a user token', async () => {
    const fetchMock = jest.fn().mockResolvedValue(reply(200, { state: 'guest' }));
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(readAccess(null, signal)).resolves.toBe('guest');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://project.example.test/rest/v1/rpc/community_access');
    expect(init.headers).toEqual({ apikey: 'publishable-key', 'Content-Type': 'application/json' });
    expect(rest).not.toHaveBeenCalled();
  });
});

describe('server rejections', () => {
  it('maps a muted rejection to the muted code the UI branches on', async () => {
    rest.mockResolvedValue(reply(403, { message: 'community_muted', code: '42501' }));
    await expect(createComment('user-1', { commentId: 'c', idempotencyKey: 'k', postId: 'p', parentId: null, body: 'hi' }, signal))
      .rejects.toMatchObject({ code: 'muted' });
  });

  it('maps an unrecognised server message to unknown rather than trusting it', async () => {
    rest.mockResolvedValue(reply(500, { message: 'boom' }));
    await expect(createComment('user-1', { commentId: 'c', idempotencyKey: 'k', postId: 'p', parentId: null, body: 'hi' }, signal))
      .rejects.toMatchObject({ code: 'unknown' });
  });

  it('treats a bare 401 as unavailable', async () => {
    rest.mockResolvedValue(reply(401, {}));
    await expect(createComment('user-1', { commentId: 'c', idempotencyKey: 'k', postId: 'p', parentId: null, body: 'hi' }, signal))
      .rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('createPost', () => {
  it('rejects an unsupported image type before any network call', async () => {
    await expect(createPost('user-1', { ...newPost, images: [{ uri: 'file:///a.gif', mimeType: 'image/gif' }] }, signal))
      .rejects.toMatchObject({ code: 'invalid' });
    expect(storage).not.toHaveBeenCalled();
    expect(rest).not.toHaveBeenCalled();
  });

  it('uploads each image under the owner-post-index path before creating the post', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => ({}) }) as unknown as typeof fetch;
    storage.mockResolvedValue(reply(200, {}));
    rest.mockResolvedValue(reply(200, 'post-1'));

    await createPost('user-1', { ...newPost, images: [{ uri: 'file:///a.png', mimeType: 'image/png' }] }, signal);

    expect(storage).toHaveBeenCalledWith('user-1', 'community-media/user-1/post-1/1.png', expect.objectContaining({ method: 'POST', contentType: 'image/png' }));
    const [, , init] = rest.mock.calls[0] as [string, string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ p_post_id: 'post-1', p_media_paths: ['user-1/post-1/1.png'] });
  });

  it('does not create the post when an upload fails', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: async () => ({}) }) as unknown as typeof fetch;
    storage.mockResolvedValue(reply(400, {}));

    await expect(createPost('user-1', { ...newPost, images: [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }] }, signal))
      .rejects.toMatchObject({ code: 'upload' });
    expect(rest).not.toHaveBeenCalled();
  });
});

const historyPost = {
  id: 'post-1',
  topic: 'water',
  body: 'Nước yếu',
  status: 'rejected',
  reason_code: 'contact_or_offplatform',
  media_count: 0,
  media: [],
  helpful_count: 0,
  comment_count: 0,
  viewer_helpful: false,
  created_at: '2026-12-14T10:00:00Z',
  published_at: null,
  author: { id: 'user-1', role: 'customer', display_name: 'Lan', trade: null, area: null, verified: false },
};

describe('readMyPostHistory', () => {
  it('reads one owned post through the signed-in RPC with the post id only', async () => {
    rest.mockResolvedValue(reply(200, { post: historyPost, decisions: [{ verdict: 'reject', reason_code: 'contact_or_offplatform', decided_by: 'rule', created_at: '2026-12-14T10:01:00Z' }] }));

    const history = await readMyPostHistory('user-1', 'post-1', signal);

    expect(history?.decisions).toHaveLength(1);
    expect(history?.post.id).toBe('post-1');
    expect(rest).toHaveBeenCalledWith('user-1', 'rpc/community_my_post_history', expect.objectContaining({ method: 'POST', body: JSON.stringify({ p_post_id: 'post-1' }) }));
  });

  it('returns null when the server does not hand back a post this account owns', async () => {
    rest.mockResolvedValue(reply(200, null));

    await expect(readMyPostHistory('user-1', 'post-2', signal)).resolves.toBeNull();
  });

  it('fails closed when the history payload does not match the model', async () => {
    rest.mockResolvedValue(reply(200, { post: historyPost, decisions: 'none' }));

    await expect(readMyPostHistory('user-1', 'post-1', signal)).rejects.toMatchObject({ code: 'unknown' });
  });
});

describe('deleteMyPost', () => {
  it('asks the server to delete one owned post by its id', async () => {
    rest.mockResolvedValue(reply(200, true));

    await deleteMyPost('user-1', 'post-1', signal);

    expect(rest).toHaveBeenCalledWith('user-1', 'rpc/community_delete_post', expect.objectContaining({ method: 'POST', body: JSON.stringify({ p_post_id: 'post-1' }) }));
  });

  it('reports a refusal instead of pretending the post is gone', async () => {
    rest.mockResolvedValue(reply(403, { message: 'community_unavailable' }));

    await expect(deleteMyPost('user-1', 'post-2', signal)).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('requestModeration', () => {
  it('routes through the kael function with the community-moderate operation header', async () => {
    kael.mockImplementation((_user: string, _name: string, _body: unknown, control: AbortSignal, fetcher: (url: string, init: RequestInit) => Promise<Response>) =>
      fetcher('https://project.example.test/functions/v1/kael', { method: 'POST', headers: { Authorization: 'Bearer token' }, body: '{}', signal: control }));
    const fetchMock = jest.fn().mockResolvedValue(reply(200, { status: 'rejected' }));
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(requestModeration('user-1', 'post', 'post-1', signal)).resolves.toBe('rejected');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://project.example.test/functions/v1/kael',
      expect.objectContaining({ headers: expect.objectContaining({ 'x-kael-operation': 'community-moderate', Authorization: 'Bearer token' }) }),
    );
  });

  it('fails closed when the verdict body carries no known status', async () => {
    kael.mockImplementation((_user: string, _name: string, _body: unknown, control: AbortSignal, fetcher: (url: string, init: RequestInit) => Promise<Response>) =>
      fetcher('https://project.example.test/functions/v1/kael', { method: 'POST', headers: {}, body: '{}', signal: control }));
    global.fetch = jest.fn().mockResolvedValue(reply(200, { status: 'approved' })) as unknown as typeof fetch;

    await expect(requestModeration('user-1', 'post', 'post-1', signal)).rejects.toMatchObject({ code: 'unknown' });
  });
});
