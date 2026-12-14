import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { CommunityError, createPost, readPost, requestModeration } from './community-api';
import { ComposeSheet } from './community-compose';
import type { CommunityPost } from './community-model';

jest.mock('./community-api', () => ({
  ...jest.requireActual('./community-api'),
  createPost: jest.fn(),
  requestModeration: jest.fn(),
  readPost: jest.fn(),
}));

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

let mockUuidCount = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockUuidCount).padStart(12, '0')}` }));

const createPostMock = createPost as jest.Mock;
const requestModerationMock = requestModeration as jest.Mock;
const readPostMock = readPost as jest.Mock;

const localize = (vi: string) => vi;

const rejectedPost = { reasonCode: 'contact_or_offplatform' } as CommunityPost;

async function renderSheet() {
  const onPublished = jest.fn();
  await render(<ComposeSheet visible userId="user-1" localize={localize} onClose={jest.fn()} onPublished={onPublished} />);
  return { onPublished };
}

async function writeAndPickTopic(text: string) {
  await fireEvent.press(screen.getByLabelText('Nước'));
  await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), text);
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('ComposeSheet', () => {
  it('does not send a post until a topic and some text are provided', async () => {
    await renderSheet();
    await fireEvent.press(screen.getByLabelText('Đăng'));
    expect(createPostMock).not.toHaveBeenCalled();
  });

  it('publishes the trimmed body with its topic and reports the verdict', async () => {
    createPostMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('published');
    const { onPublished } = await renderSheet();

    await writeAndPickTopic('  Vòi nước rò rỉ  ');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('published'));
    expect(createPostMock).toHaveBeenCalledWith('user-1', expect.objectContaining({ topic: 'water', body: 'Vòi nước rò rỉ' }), expect.anything());
  });

  it('keeps the sheet open and explains the rejection when moderation refuses the post', async () => {
    createPostMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('rejected');
    readPostMock.mockResolvedValue(rejectedPost);
    const { onPublished } = await renderSheet();

    await writeAndPickTopic('Gọi 0901234567 để báo giá');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    expect(await screen.findByText(/Bài có SĐT, Zalo, liên kết/)).toBeTruthy();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it('retries a network failure with the same post identity so the server cannot create a duplicate', async () => {
    createPostMock.mockRejectedValueOnce(new CommunityError('network')).mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValue('pending');
    const { onPublished } = await renderSheet();

    await writeAndPickTopic('Điều hòa kêu to');
    await fireEvent.press(screen.getByLabelText('Đăng'));
    await screen.findByText('Mất kết nối. Thử lại sau.');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('pending'));
    const first = createPostMock.mock.calls[0]?.[1];
    const second = createPostMock.mock.calls[1]?.[1];
    expect(first.postId).toEqual(expect.any(String));
    expect(second.postId).toBe(first.postId);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
  });

  it('gives an edited draft new identifiers so a retry cannot return the earlier text', async () => {
    createPostMock.mockRejectedValueOnce(new CommunityError('network')).mockResolvedValueOnce(undefined);
    requestModerationMock.mockResolvedValue('pending');
    const { onPublished } = await renderSheet();

    await writeAndPickTopic('Điều hòa kêu to');
    await fireEvent.press(screen.getByLabelText('Đăng'));
    await screen.findByText('Mất kết nối. Thử lại sau.');
    await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), 'Điều hòa kêu to và chảy nước');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('pending'));
    const first = createPostMock.mock.calls[0]?.[1];
    const second = createPostMock.mock.calls[1]?.[1];
    expect(second.body).toBe('Điều hòa kêu to và chảy nước');
    expect(second.postId).not.toBe(first.postId);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });
});
