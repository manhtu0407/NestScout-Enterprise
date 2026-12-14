import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { CommunityError, createComment, readComments, readPost, requestModeration } from './community-api';
import type { CommunityPost } from './community-model';
import { PostThread } from './community-thread';

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  createComment: jest.fn(),
  readComments: jest.fn(),
  readPost: jest.fn(),
  requestModeration: jest.fn(),
  setHelpful: jest.fn(),
}));

let mockUuidCount = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockUuidCount).padStart(12, '0')}` }));

const createCommentMock = createComment as jest.Mock;
const readCommentsMock = readComments as jest.Mock;
const readPostMock = readPost as jest.Mock;
const requestModerationMock = requestModeration as jest.Mock;

const localize = (vi: string) => vi;

const post: CommunityPost = {
  id: 'post-1',
  topic: 'electric',
  body: 'Ổ cắm bị nóng khi bật máy lạnh',
  status: 'published',
  reasonCode: null,
  mediaPaths: [],
  mediaCount: 0,
  helpfulCount: 2,
  commentCount: 0,
  viewerHelpful: false,
  createdAt: '2026-12-14T10:00:00Z',
  author: { id: 'worker-1', role: 'worker', displayName: 'Minh', trade: 'Điện', area: 'Q7', verified: true },
};

async function renderThread() {
  const props = {
    userId: 'user-1',
    localize,
    postId: 'post-1',
    canWrite: true,
    onBack: jest.fn(),
    onAuthor: jest.fn(),
    onPostMenu: jest.fn(),
    onCommentReport: jest.fn(),
    onWriteBlocked: jest.fn(),
  };
  await render(<PostThread {...props} />);
  return props;
}

beforeEach(() => {
  jest.clearAllMocks();
  readPostMock.mockResolvedValue(post);
  readCommentsMock.mockResolvedValue([]);
});

describe('PostThread comment sending', () => {
  it('gives an edited comment new identifiers so a retry cannot return the earlier text', async () => {
    createCommentMock.mockRejectedValueOnce(new CommunityError('network')).mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValue('published');
    await renderThread();

    await fireEvent.changeText(await screen.findByLabelText('Viết bình luận'), 'Đã thử thay pin');
    await fireEvent.press(screen.getByLabelText('Gửi'));
    await screen.findByText('Mất kết nối. Thử lại sau.');
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Đã thử thay pin và kiểm tra');
    await fireEvent.press(screen.getByLabelText('Gửi'));

    await waitFor(() => expect(createCommentMock).toHaveBeenCalledTimes(2));
    const first = createCommentMock.mock.calls[0]?.[1];
    const second = createCommentMock.mock.calls[1]?.[1];
    expect(second.body).toBe('Đã thử thay pin và kiểm tra');
    expect(second.commentId).not.toBe(first.commentId);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('reports a saved comment as sent when only the refresh fails', async () => {
    createCommentMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('published');
    await renderThread();

    await fireEvent.changeText(await screen.findByLabelText('Viết bình luận'), 'Đã thay pin');
    readPostMock.mockRejectedValueOnce(new CommunityError('network'));
    await fireEvent.press(screen.getByLabelText('Gửi'));

    expect(await screen.findByText('Đã gửi bình luận. Mở lại bài viết để xem.')).toBeTruthy();
    expect(screen.queryByText('Mất kết nối. Thử lại sau.')).toBeNull();
  });
});
