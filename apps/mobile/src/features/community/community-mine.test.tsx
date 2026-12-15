import { fireEvent, render, screen } from '@testing-library/react-native';

import { CommunityError, readMyPosts } from './community-api';
import { MyPosts } from './community-mine';
import type { CommunityPost } from './community-model';

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  readMyPosts: jest.fn(),
}));

const readMyPostsMock = readMyPosts as jest.Mock;

const localize = (vi: string) => vi;

function post(overrides: Partial<CommunityPost>): CommunityPost {
  return {
    id: 'post-1',
    topic: 'electric',
    topicLabel: null,
    body: 'Ổ cắm bị nóng khi bật máy lạnh',
    status: 'published',
    reasonCode: null,
    mediaPaths: [],
    mediaCount: 0,
    helpfulCount: 0,
    commentCount: 0,
    viewerHelpful: false,
    createdAt: '2026-12-14T10:00:00Z',
    author: { id: 'user-1', role: 'customer', displayName: 'Lan', trade: null, area: null, verified: false, avatarPath: null, avatarVersion: null },
    ...overrides,
  };
}

async function renderMine(onOpenHistory = jest.fn(), onBack = jest.fn()) {
  await render(<MyPosts userId="user-1" localize={localize} onBack={onBack} onOpenHistory={onOpenHistory} />);
  return { onOpenHistory, onBack };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('MyPosts', () => {
  it('lists every own post with its status and the reason it was not published', async () => {
    readMyPostsMock.mockResolvedValue([
      post({ id: 'post-1', status: 'rejected', reasonCode: 'contact_or_offplatform', body: 'Gọi Zalo 0901234567' }),
      post({ id: 'post-2', status: 'pending', body: 'Sofa bị ố nước' }),
    ]);
    await renderMine();

    expect(await screen.findByText('Gọi Zalo 0901234567')).toBeTruthy();
    expect(screen.getByText('Bài có SĐT, Zalo, liên kết hoặc nhắc kéo giao dịch ra ngoài app.')).toBeTruthy();
    expect(screen.getByText('Chưa được đăng')).toBeTruthy();
    expect(screen.getByText('Đang kiểm duyệt')).toBeTruthy();
  });

  it('opens the history of the post that was pressed', async () => {
    const target = post({ id: 'post-9', body: 'Điều hòa kêu to' });
    readMyPostsMock.mockResolvedValue([target]);
    const { onOpenHistory } = await renderMine();

    await fireEvent.press(await screen.findByLabelText('Đã đăng: Điều hòa kêu to'));

    expect(onOpenHistory).toHaveBeenCalledWith(target);
  });

  it('says so when the account has no posts yet', async () => {
    readMyPostsMock.mockResolvedValue([]);
    await renderMine();

    expect(await screen.findByText('Bạn chưa có bài viết nào.')).toBeTruthy();
  });

  it('shows the matching message when the list cannot load', async () => {
    readMyPostsMock.mockRejectedValue(new CommunityError('network'));
    await renderMine();

    expect(await screen.findByText('Mất kết nối. Thử lại sau.')).toBeTruthy();
  });

  it('returns to the feed from the header back control', async () => {
    readMyPostsMock.mockResolvedValue([]);
    const { onBack } = await renderMine();

    await fireEvent.press(await screen.findByLabelText('Quay về'));

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
