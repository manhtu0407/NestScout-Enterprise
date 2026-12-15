import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import { readAvatarSource } from '@/features/shared';

import { CommunityError, readFeed, setHelpful } from './community-api';
import { myPostsIconImage } from './community-art';
import { CommunityFeed } from './community-feed';
import type { CommunityPost } from './community-model';

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  readFeed: jest.fn(),
  setHelpful: jest.fn(),
}));

jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readAvatarSource: jest.fn(),
}));

const readFeedMock = readFeed as jest.Mock;
const setHelpfulMock = setHelpful as jest.Mock;
const readAvatarSourceMock = readAvatarSource as jest.Mock;

const localize = (vi: string) => vi;

const post: CommunityPost = {
  id: 'post-1',
  topic: 'electric',
  topicLabel: null,
  body: 'Ổ cắm bị nóng khi bật máy lạnh',
  status: 'published',
  reasonCode: null,
  mediaPaths: [],
  mediaCount: 0,
  helpfulCount: 2,
  commentCount: 0,
  viewerHelpful: false,
  createdAt: '2026-12-14T10:00:00Z',
  author: { id: 'worker-1', role: 'worker', displayName: 'Minh', trade: 'Điện', area: 'Q7', verified: true, avatarPath: null, avatarVersion: null },
};

async function renderFeed(overrides: Partial<React.ComponentProps<typeof CommunityFeed>> = {}) {
  const props = {
    userId: null,
    gate: 'sign_in' as const,
    canWrite: false,
    localize,
    onCompose: jest.fn(),
    onMine: jest.fn(),
    onOpenPost: jest.fn(),
    onAuthor: jest.fn(),
    onWriteBlocked: jest.fn(),
    onMenu: jest.fn(),
    onGateAction: jest.fn(),
    ...overrides,
  };
  await render(<CommunityFeed {...props} />);
  return props;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('CommunityFeed for a guest', () => {
  it('shows posts to guests and asks them to sign in before they can mark anything helpful', async () => {
    readFeedMock.mockResolvedValue([post]);
    const props = await renderFeed();

    expect(await screen.findByText(post.body)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Hữu ích, 2'));

    expect(props.onWriteBlocked).toHaveBeenCalledTimes(1);
    expect(setHelpfulMock).not.toHaveBeenCalled();
  });

  it('routes the sign-in notice action to the sign-in gate', async () => {
    readFeedMock.mockResolvedValue([]);
    const props = await renderFeed();

    await fireEvent.press(await screen.findByLabelText('Đăng nhập'));

    expect(props.onGateAction).toHaveBeenCalledWith('sign_in');
  });
});

describe('CommunityFeed for a worker who is not yet eligible', () => {
  it('replaces the feed with a complete-profile block when the server refuses the read', async () => {
    readFeedMock.mockRejectedValue(new CommunityError('worker_incomplete'));
    const props = await renderFeed({ userId: 'worker-1', gate: 'complete_profile', canWrite: false });

    expect(await screen.findByText('Hoàn thiện hồ sơ thợ để xem và tham gia Cộng đồng.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Hoàn thiện hồ sơ'));

    await waitFor(() => expect(props.onGateAction).toHaveBeenCalledWith('complete_profile'));
    expect(screen.queryByText(post.body)).toBeNull();
  });
});

describe('CommunityFeed composer avatar', () => {
  const avatarUri = 'https://example.test/storage/v1/object/authenticated/avatars/worker-1/avatar?v=1';
  const avatarHeaders = { apikey: 'key', Authorization: 'Bearer token' };

  it('shows the signed-in account avatar with its request headers in the composer circle', async () => {
    readFeedMock.mockResolvedValue([post]);
    await renderFeed({ userId: 'worker-1', gate: 'open', canWrite: true, profileName: 'Minh', avatarUri, avatarHeaders });

    expect(within(await screen.findByTestId('composer-avatar')).getByLabelText('Ảnh đại diện').props.source).toEqual({ uri: avatarUri, headers: avatarHeaders });
  });

  it('falls back to the initial of the account name when the account has no photo', async () => {
    readFeedMock.mockResolvedValue([post]);
    await renderFeed({ userId: 'worker-1', gate: 'open', canWrite: true, profileName: 'Minh' });

    expect(within(await screen.findByTestId('composer-avatar')).getByText('M')).toBeTruthy();
  });
});

describe('CommunityFeed author avatars', () => {
  const photoUri = 'https://example.test/storage/v1/object/authenticated/avatars/worker-1/avatar?v=2026-12-14T09%3A00%3A00Z';
  const photoHeaders = { apikey: 'key', Authorization: 'Bearer token' };
  const photoPost: CommunityPost = { ...post, author: { ...post.author, avatarPath: 'worker-1/avatar', avatarVersion: '2026-12-14T09:00:00Z' } };

  beforeEach(() => {
    readAvatarSourceMock.mockReset();
  });

  it("shows the author's own account photo to a signed-in viewer", async () => {
    readFeedMock.mockResolvedValue([photoPost]);
    readAvatarSourceMock.mockResolvedValue({ uri: photoUri, headers: photoHeaders });
    await renderFeed({ userId: 'viewer-1', gate: 'open', canWrite: true });

    const photo = await screen.findByLabelText('Ảnh đại diện');
    expect(readAvatarSourceMock).toHaveBeenCalledWith('viewer-1', 'worker-1/avatar', '2026-12-14T09:00:00Z', expect.any(AbortSignal));
    expect(photo.props.source).toEqual({ uri: photoUri, headers: photoHeaders });
  });

  it('shows the initial to guests, who have no session to load a photo with', async () => {
    readFeedMock.mockResolvedValue([photoPost]);
    await renderFeed();

    expect(await screen.findByText('M')).toBeTruthy();
    expect(readAvatarSourceMock).not.toHaveBeenCalled();
  });

  it('shows the initial when the author has not set a photo', async () => {
    readFeedMock.mockResolvedValue([post]);
    await renderFeed({ userId: 'viewer-1', gate: 'open', canWrite: true });

    expect(await screen.findByText('M')).toBeTruthy();
    expect(readAvatarSourceMock).not.toHaveBeenCalled();
  });

  it('keeps the initial when the photo cannot be loaded', async () => {
    readFeedMock.mockResolvedValue([photoPost]);
    readAvatarSourceMock.mockRejectedValue(new Error('network'));
    await renderFeed({ userId: 'viewer-1', gate: 'open', canWrite: true });

    expect(await screen.findByText('M')).toBeTruthy();
    expect(screen.queryByLabelText('Ảnh đại diện')).toBeNull();
  });
});

describe('CommunityFeed "My posts" entry', () => {
  it('is not offered to guests', async () => {
    readFeedMock.mockResolvedValue([post]);
    await renderFeed();

    expect(await screen.findByText(post.body)).toBeTruthy();
    expect(screen.queryByLabelText('Bài của tôi')).toBeNull();
  });

  it('shows the three-dimensional My posts icon in its row for a signed-in member', async () => {
    readFeedMock.mockResolvedValue([post]);
    await renderFeed({ userId: 'worker-1', gate: 'open', canWrite: true });

    expect((await screen.findByTestId('my-posts-icon')).props.source).toBe(myPostsIconImage);
  });

  it('opens the list of own posts for a signed-in member', async () => {
    readFeedMock.mockResolvedValue([post]);
    const props = await renderFeed({ userId: 'worker-1', gate: 'open', canWrite: true });

    await fireEvent.press(await screen.findByLabelText('Bài của tôi'));

    expect(props.onMine).toHaveBeenCalledTimes(1);
  });
});
