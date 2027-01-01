import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { deleteMyPost, readAccess, readComments, readFeed, readMyPostHistory, readMyPosts, readPost } from './community-api';
import type { CommunityComment, CommunityPost } from './community-model';
import { CommunityView } from './community-view';
import { listenForSwipes, swipe } from '@/testing/swipe';
import { horizonLayout } from '@/theme/layout';

const safeAreaMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderInSafeArea = (ui: React.ReactElement) => render(<SafeAreaProvider initialMetrics={safeAreaMetrics}>{ui}</SafeAreaProvider>);

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  deleteMyPost: jest.fn(),
  readAccess: jest.fn(),
  readComments: jest.fn(),
  readFeed: jest.fn(),
  readMyPostHistory: jest.fn(),
  readMyPosts: jest.fn(),
  readPost: jest.fn(),
}));

jest.mock('@/lib/preferences-provider', () => ({
  ...jest.requireActual('@/lib/preferences-provider'),
  useLocalizedCopy: () => (vietnamese: string) => vietnamese,
}));

const deleteMyPostMock = deleteMyPost as jest.Mock;
const readFeedMock = readFeed as jest.Mock;
const readPostMock = readPost as jest.Mock;
const readCommentsMock = readComments as jest.Mock;
const readAccessMock = readAccess as jest.Mock;
const readMyPostsMock = readMyPosts as jest.Mock;
const readMyPostHistoryMock = readMyPostHistory as jest.Mock;

const post: CommunityPost = {
  id: 'post-1',
  topic: 'electric',
  topicLabel: null,
  body: 'Aptomat nhảy liên tục khi bật bếp',
  status: 'published',
  reasonCode: null,
  mediaPaths: [],
  mediaCount: 0,
  helpfulCount: 4,
  commentCount: 3,
  viewerHelpful: false,
  createdAt: '2026-12-14T10:00:00Z',
  author: { id: 'worker-1', role: 'worker', displayName: 'Anh Nam', trade: 'Thợ điện', area: 'Quận 7', verified: true, avatarPath: null, avatarVersion: null },
};

const comment: CommunityComment = {
  id: 'comment-1',
  parentId: null,
  body: 'Tắt cầu dao trước nhé',
  status: 'published',
  helpfulCount: 1,
  viewerHelpful: false,
  createdAt: '2026-12-14T10:05:00Z',
  author: { id: 'customer-1', role: 'customer', displayName: 'Lan', trade: null, area: null, verified: false, avatarPath: null, avatarVersion: null },
};

const noop = () => undefined;

describe('guest reading', () => {
  it('opens a post thread without a signed-in viewer', async () => {
    readFeedMock.mockResolvedValue([post]);
    readPostMock.mockResolvedValue(post);
    readCommentsMock.mockResolvedValue([]);

    await renderInSafeArea(<CommunityView userId={null} tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Bình luận, 3'));

    await waitFor(() => expect(readPostMock).toHaveBeenCalledWith(null, 'post-1', expect.anything()));
    expect(await screen.findByText('Aptomat nhảy liên tục khi bật bếp')).toBeTruthy();
  });
});

describe('guest actions', () => {
  it('asks a guest to sign in before reporting a post', async () => {
    readFeedMock.mockResolvedValue([post]);

    await renderInSafeArea(<CommunityView userId={null} tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Tùy chọn khác'));
    await fireEvent.press(await screen.findByText('Báo cáo bài viết'));

    expect(await screen.findByText('Đăng nhập với tư cách khách hàng')).toBeTruthy();
    expect(screen.queryByText('Spam hoặc quảng cáo')).toBeNull();
  });

  it('asks a guest to sign in before reporting a comment', async () => {
    readFeedMock.mockResolvedValue([post]);
    readPostMock.mockResolvedValue(post);
    readCommentsMock.mockResolvedValue([comment]);

    await renderInSafeArea(<CommunityView userId={null} tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Bình luận, 3'));
    await fireEvent.press(await screen.findByLabelText('Báo cáo bình luận'));

    expect(await screen.findByText('Đăng nhập với tư cách khách hàng')).toBeTruthy();
    expect(screen.queryByText('Spam hoặc quảng cáo')).toBeNull();
  });
});

describe('member history flow', () => {
  it('goes from My posts to the history, opens the post, and returns to that same history', async () => {
    readAccessMock.mockResolvedValue('customer');
    readFeedMock.mockResolvedValue([post]);
    readMyPostsMock.mockResolvedValue([post]);
    readMyPostHistoryMock.mockResolvedValue({ post, decisions: [] });
    readPostMock.mockResolvedValue(post);
    readCommentsMock.mockResolvedValue([]);

    await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Bài của tôi'));
    await fireEvent.press(await screen.findByLabelText('Đã đăng: Aptomat nhảy liên tục khi bật bếp'));
    expect(await screen.findByText('Lịch sử bài viết')).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText('Xem bài viết'));
    await waitFor(() => expect(readPostMock).toHaveBeenCalledWith('customer-1', 'post-1', expect.anything()));
    await fireEvent.press(await screen.findByLabelText('Quay về'));

    expect(await screen.findByText('Lịch sử bài viết')).toBeTruthy();
    expect(readMyPostHistoryMock).toHaveBeenCalledTimes(2);
  });
});

describe('deleting an own post', () => {
  const mine: CommunityPost = { ...post, author: { ...post.author, id: 'customer-1', role: 'customer' } };

  beforeEach(() => {
    deleteMyPostMock.mockReset();
    readAccessMock.mockResolvedValue('customer');
    readMyPostHistoryMock.mockResolvedValue({ post: mine, decisions: [] });
  });

  it('deletes from the feed menu only after a confirmation, then reloads the feed without the post', async () => {
    readFeedMock.mockResolvedValueOnce([mine]).mockResolvedValue([]);
    deleteMyPostMock.mockResolvedValue(undefined);

    await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Tùy chọn khác'));
    expect(screen.queryByText('Báo cáo bài viết')).toBeNull();
    await fireEvent.press(await screen.findByLabelText('Xoá bài'));
    expect(await screen.findByText('Xoá bài này? Bài và bình luận sẽ không hiện lại nữa.')).toBeTruthy();
    expect(deleteMyPostMock).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Xoá bài'));

    expect(deleteMyPostMock).toHaveBeenCalledWith('customer-1', 'post-1', expect.anything());
    expect(await screen.findByText('Đã xoá bài.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Aptomat nhảy liên tục khi bật bếp')).toBeNull());
  });

  it('lets the success notice leave by itself instead of covering the next page header', async () => {
    jest.useFakeTimers();
    try {
      readFeedMock.mockResolvedValueOnce([mine]).mockResolvedValue([]);
      deleteMyPostMock.mockResolvedValue(undefined);

      await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
      await fireEvent.press(await screen.findByLabelText('Tùy chọn khác'));
      await fireEvent.press(await screen.findByLabelText('Xoá bài'));
      await screen.findByText('Xoá bài này? Bài và bình luận sẽ không hiện lại nữa.');
      await fireEvent.press(screen.getByLabelText('Xoá bài'));
      expect(await screen.findByText('Đã xoá bài.')).toBeTruthy();

      await act(async () => { jest.advanceTimersByTime(horizonLayout.notificationBanner.autoDismiss); });
      expect(screen.queryByText('Đã xoá bài.')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns to My posts after deleting from the history page', async () => {
    readFeedMock.mockResolvedValue([]);
    readMyPostsMock.mockResolvedValueOnce([mine]).mockResolvedValue([]);
    deleteMyPostMock.mockResolvedValue(undefined);

    await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Bài của tôi'));
    await fireEvent.press(await screen.findByLabelText('Đã đăng: Aptomat nhảy liên tục khi bật bếp'));
    await fireEvent.press(await screen.findByLabelText('Xoá bài'));
    await screen.findByText('Xoá bài này? Bài và bình luận sẽ không hiện lại nữa.');
    await fireEvent.press(screen.getAllByLabelText('Xoá bài').at(-1)!);

    expect(await screen.findByText('Đã xoá bài.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Lịch sử bài viết')).toBeNull());
    expect(screen.queryByLabelText('Đã đăng: Aptomat nhảy liên tục khi bật bếp')).toBeNull();
  });

  it('keeps the post on screen and says so when the server refuses', async () => {
    readFeedMock.mockResolvedValue([mine]);
    deleteMyPostMock.mockRejectedValue(new Error('offline'));

    await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} />);
    await fireEvent.press(await screen.findByLabelText('Tùy chọn khác'));
    await fireEvent.press(await screen.findByLabelText('Xoá bài'));
    await screen.findByText('Xoá bài này? Bài và bình luận sẽ không hiện lại nữa.');
    await fireEvent.press(screen.getByLabelText('Xoá bài'));

    expect(await screen.findByText('Không xoá được bài. Thử lại.')).toBeTruthy();
    expect(screen.getByText('Aptomat nhảy liên tục khi bật bếp')).toBeTruthy();
  });
});

describe('swipes', () => {
  it('moves between tabs from the feed and goes back from a sub page with a rightward swipe', async () => {
    const spy = listenForSwipes();
    readAccessMock.mockResolvedValue('customer');
    readFeedMock.mockResolvedValue([post]);
    readMyPostsMock.mockResolvedValue([post]);
    const toChat = jest.fn();
    const toMe = jest.fn();

    await renderInSafeArea(<CommunityView userId="customer-1" tabBar={null} onSignIn={noop} onCompleteProfile={noop} onAskKael={noop} onSwipeToChat={toChat} onSwipeToMe={toMe} />);
    await screen.findByLabelText('Bài của tôi');
    await swipe(screen.getByTestId('community-pages'), -120, 0);
    await swipe(screen.getByTestId('community-pages'), 120, 0);
    expect(toMe).toHaveBeenCalledTimes(1);
    expect(toChat).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByLabelText('Bài của tôi'));
    await screen.findByLabelText('Đã đăng: Aptomat nhảy liên tục khi bật bếp');
    await swipe(screen.getByTestId('community-pages'), 120, 0);
    expect(await screen.findByLabelText('Bài của tôi')).toBeTruthy();
    expect(toChat).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
