import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { CommunityError, createComment, readComments, readPost, requestModeration, setHelpful } from './community-api';
import type { CommunityComment, CommunityPost } from './community-model';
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
const setHelpfulMock = setHelpful as jest.Mock;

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
  commentCount: 1,
  viewerHelpful: false,
  createdAt: '2026-12-14T10:00:00Z',
  author: { id: 'worker-1', role: 'worker', displayName: 'Minh', trade: 'Điện', area: 'Q7', verified: true, avatarPath: null, avatarVersion: null },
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

async function renderThread(overrides: Partial<React.ComponentProps<typeof PostThread>> = {}) {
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
    ...overrides,
  };
  await render(<PostThread {...props} />);
  return props;
}

beforeEach(() => {
  jest.clearAllMocks();
  readPostMock.mockResolvedValue(post);
  readCommentsMock.mockResolvedValue([comment]);
});

describe('PostThread replies', () => {
  it('offers an empty top-level comment field before anyone is replied to', async () => {
    await renderThread();

    expect(await screen.findByText(comment.body)).toBeTruthy();
    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('');
    expect(screen.queryByLabelText('Gửi')).toBeNull();
  });

  it('lets a member comment on a post that has no comments yet', async () => {
    readCommentsMock.mockResolvedValueOnce([]);
    createCommentMock.mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValueOnce('published');
    await renderThread();

    expect(await screen.findByText('Chưa có bình luận.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Mình cũng gặp lỗi này');
    await fireEvent.press(screen.getByLabelText('Gửi'));

    await waitFor(() => expect(createCommentMock).toHaveBeenCalledTimes(1));
    expect(createCommentMock.mock.calls[0]?.[1]).toMatchObject({ postId: 'post-1', parentId: null, body: 'Mình cũng gặp lỗi này' });
  });

  it('tells the author when a sent comment still waits for review', async () => {
    readCommentsMock.mockResolvedValue([]);
    createCommentMock.mockResolvedValueOnce(undefined);
    requestModerationMock.mockRejectedValueOnce(new CommunityError('unknown'));
    await renderThread();

    await fireEvent.changeText(await screen.findByLabelText('Viết bình luận'), 'Mình cũng gặp lỗi này');
    await fireEvent.press(screen.getByLabelText('Gửi'));

    expect(await screen.findByText('Bình luận đang được kiểm duyệt và sẽ hiện khi được duyệt.')).toBeTruthy();
    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('');
  });

  it('opens the reply with the author mention in the field and no separate reply header', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));

    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('@Lan ');
    expect(screen.getByText('@Lan')).toBeTruthy();
    expect(screen.queryByText('Trả lời Lan')).toBeNull();
    expect(screen.queryByText('Đang trả lời Lan')).toBeNull();
  });

  it('puts the caret after the mention so the first typed letters follow it', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    expect(screen.getByLabelText('Viết bình luận').props.selection).toEqual({ start: 5, end: 5 });

    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), '@Lan Xin chào');

    expect(screen.getByLabelText('Viết bình luận').props.selection).toBeUndefined();
  });

  it('sets the reply field in the same type size and line height as the app chat composer', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));

    expect(StyleSheet.flatten(screen.getByLabelText('Viết bình luận').props.style)).toMatchObject({
      fontSize: horizonLayout.chatComposer.inputFontSize,
      lineHeight: horizonLayout.chatComposer.inputLineHeight,
    });
  });

  it('opens the attachment menu from the plus button and explains that photos are not supported yet', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.press(screen.getByLabelText('Đính kèm'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Thêm ảnh' }));

    expect(await screen.findByText('Ảnh trong bình luận chưa được hỗ trợ.')).toBeTruthy();
  });

  it('shows the mention in the link colour so it reads apart from the typed reply', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));

    expect(StyleSheet.flatten(screen.getByText('@Lan').props.style).color).toBe(horizonColors.supportScreens.mention);
  });

  it('clears the mention when the same comment is tapped again', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('@Lan ');
    await fireEvent.press(screen.getByLabelText('Trả lời'));

    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('');
    expect(screen.queryByText('@Lan')).toBeNull();
  });

  it('explains that images are not supported in comments', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.press(screen.getByLabelText('Thêm ảnh'));

    expect(screen.getByText('Ảnh trong bình luận chưa được hỗ trợ.')).toBeTruthy();
    expect(createCommentMock).not.toHaveBeenCalled();
  });

  it('sends a picked sticker on its own, without the reply mention, and shows stickers in comments', async () => {
    readCommentsMock.mockResolvedValue([{ ...comment, body: 'Cảm ơn nhé\n[kael:love]' }]);
    createCommentMock.mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValueOnce('published');
    await renderThread();

    expect(await screen.findByLabelText('Sticker: Yêu quá')).toBeTruthy();
    expect(screen.queryByText(/kael:/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Trả lời'));
    await fireEvent.press(screen.getByLabelText('Thêm sticker'));
    await fireEvent.press(screen.getByLabelText('Sticker Xong rồi'));
    await fireEvent.press(screen.getByLabelText('Gửi'));

    await waitFor(() => expect(createCommentMock).toHaveBeenCalledTimes(1));
    expect(createCommentMock.mock.calls[0]?.[1]).toMatchObject({ parentId: 'comment-1', body: '[kael:done]' });
  });

  it('shows the media tools instead of send while the reply body is empty', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));

    expect(screen.getByLabelText('Thêm ảnh')).toBeTruthy();
    expect(screen.queryByLabelText('Gửi')).toBeNull();
    expect(screen.queryByLabelText('Thêm GIF')).toBeNull();
  });

  it('keeps the mention in the field when the typed reply is cleared', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Đã thử');
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), '');

    expect(screen.getByLabelText('Viết bình luận').props.value).toBe('@Lan ');
    expect(screen.getByLabelText('Thêm ảnh')).toBeTruthy();
  });

  it('keeps the send button disabled when the typed reply is only spaces', async () => {
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), '   ');

    expect(screen.getByLabelText('Gửi').props.accessibilityState).toEqual({ disabled: true });
  });

  it('gives an edited reply new identifiers so a retry cannot return the earlier text', async () => {
    createCommentMock.mockRejectedValueOnce(new CommunityError('network')).mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValue('published');
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Đã thử thay pin');
    await fireEvent.press(screen.getByLabelText('Gửi'));
    await screen.findByText('Mất kết nối. Thử lại sau.');
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Đã thử thay pin và kiểm tra');
    await fireEvent.press(screen.getByLabelText('Gửi'));

    await waitFor(() => expect(createCommentMock).toHaveBeenCalledTimes(2));
    const first = createCommentMock.mock.calls[0]?.[1];
    const second = createCommentMock.mock.calls[1]?.[1];
    expect(second.parentId).toBe('comment-1');
    expect(second.body).toBe('@Lan Đã thử thay pin và kiểm tra');
    expect(second.commentId).not.toBe(first.commentId);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('reports a saved reply as sent when only the refresh fails', async () => {
    createCommentMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('published');
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Trả lời'));
    await fireEvent.changeText(screen.getByLabelText('Viết bình luận'), 'Đã thay pin');
    readPostMock.mockRejectedValueOnce(new CommunityError('network'));
    await fireEvent.press(screen.getByLabelText('Gửi'));

    expect(await screen.findByText('Đã gửi bình luận. Mở lại bài viết để xem.')).toBeTruthy();
    expect(screen.queryByText('Mất kết nối. Thử lại sau.')).toBeNull();
  });

  it('asks a guest to sign in instead of opening a reply', async () => {
    const props = await renderThread({ userId: null, canWrite: false });

    await fireEvent.press(await screen.findByLabelText('Trả lời'));

    expect(props.onWriteBlocked).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Viết bình luận')).toBeNull();
    expect(createCommentMock).not.toHaveBeenCalled();
  });

  it('shows a guest a sign-in bar in place of the comment field on a post with no comments', async () => {
    readCommentsMock.mockResolvedValueOnce([]);
    const props = await renderThread({ userId: null, canWrite: false });

    await fireEvent.press(await screen.findByLabelText('Đăng nhập để bình luận'));

    expect(props.onWriteBlocked).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Viết bình luận')).toBeNull();
  });
});

describe('PostThread helpful marks', () => {
  it('marks a comment helpful for a signed-in member', async () => {
    setHelpfulMock.mockResolvedValue(undefined);
    await renderThread();

    await fireEvent.press(await screen.findByLabelText('Hữu ích, 1'));

    expect(setHelpfulMock).toHaveBeenCalledWith('user-1', 'comment', 'comment-1', true, expect.anything());
  });

  it('asks a guest to sign in instead of marking a comment helpful', async () => {
    const props = await renderThread({ userId: null, canWrite: false });

    await fireEvent.press(await screen.findByLabelText('Hữu ích, 1'));

    expect(props.onWriteBlocked).toHaveBeenCalledTimes(1);
    expect(setHelpfulMock).not.toHaveBeenCalled();
  });
});
