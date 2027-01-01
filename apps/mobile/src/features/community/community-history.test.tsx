import { fireEvent, render, screen } from '@testing-library/react-native';

import { readMyPostHistory } from './community-api';
import { MyPostHistory } from './community-history';
import type { CommunityPost, CommunityPostHistory } from './community-model';

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  readMyPostHistory: jest.fn(),
}));

const readMyPostHistoryMock = readMyPostHistory as jest.Mock;

const localize = (vi: string) => vi;

function post(overrides: Partial<CommunityPost>): CommunityPost {
  return {
    id: 'post-1',
    topic: 'water',
    topicLabel: null,
    body: 'Nước yếu ở tầng 3',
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

async function renderHistory(onOpenPost = jest.fn()) {
  await render(<MyPostHistory userId="user-1" postId="post-1" localize={localize} onBack={jest.fn()} onOpenPost={onOpenPost} onDelete={jest.fn()} />);
  return { onOpenPost };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('MyPostHistory', () => {
  it('walks a rejected post through submission and the rule decision with its reason', async () => {
    const history: CommunityPostHistory = {
      post: post({ status: 'rejected', reasonCode: 'contact_or_offplatform', body: 'Gọi Zalo 0901234567' }),
      decisions: [{ verdict: 'reject', reasonCode: 'contact_or_offplatform', decidedBy: 'rule', createdAt: '2026-12-14T10:01:00Z' }],
    };
    readMyPostHistoryMock.mockResolvedValue(history);
    await renderHistory();

    expect(await screen.findByText('Đã gửi bài')).toBeTruthy();
    expect(screen.getAllByText('Chưa được đăng')).toHaveLength(2);
    expect(screen.getByText(/Kiểm duyệt tự động$/)).toBeTruthy();
    expect(screen.getAllByText('Bài có SĐT, Zalo, liên kết hoặc nhắc kéo giao dịch ra ngoài app.')).toHaveLength(2);
    expect(screen.queryByText('Bài chưa hiển thị với người khác cho tới khi kiểm duyệt xong.')).toBeNull();
  });

  it('names the moderator when a person made the final decision', async () => {
    readMyPostHistoryMock.mockResolvedValue({
      post: post({ status: 'published' }),
      decisions: [{ verdict: 'publish', reasonCode: null, decidedBy: 'operator', createdAt: '2026-12-14T10:02:00Z' }],
    });
    await renderHistory();

    expect(await screen.findByText(/Quản trị viên$/)).toBeTruthy();
  });

  it('keeps a pending post in review and says others cannot see it yet', async () => {
    readMyPostHistoryMock.mockResolvedValue({ post: post({ status: 'pending' }), decisions: [] });
    await renderHistory();

    expect(await screen.findByText('Bài chưa hiển thị với người khác cho tới khi kiểm duyệt xong.')).toBeTruthy();
    expect(screen.getAllByText('Đang kiểm duyệt')).toHaveLength(2);
  });

  it('says the post could not be found when the server returns no history', async () => {
    readMyPostHistoryMock.mockResolvedValue(null);
    await renderHistory();

    expect(await screen.findByText('Không tìm thấy bài viết này.')).toBeTruthy();
  });

  it('opens the post itself from the summary card', async () => {
    readMyPostHistoryMock.mockResolvedValue({ post: post({ id: 'post-1' }), decisions: [] });
    const { onOpenPost } = await renderHistory();

    await fireEvent.press(await screen.findByLabelText('Xem bài viết'));

    expect(onOpenPost).toHaveBeenCalledWith('post-1');
  });
});
