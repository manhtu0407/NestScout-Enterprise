import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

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

  it("shows the signed-in account's photo in the writing circle", async () => {
    const headers = { apikey: 'key', Authorization: 'Bearer token' };
    await render(<ComposeSheet visible userId="user-1" localize={localize} profileName="Minh" avatarUri="https://example.test/avatar" avatarHeaders={headers} onClose={jest.fn()} onPublished={jest.fn()} />);

    expect(within(screen.getByTestId('composer-avatar')).getByLabelText('Ảnh đại diện').props.source).toEqual({ uri: 'https://example.test/avatar', headers });
  });

  it("shows the account's initial in the writing circle when it has no photo", async () => {
    await render(<ComposeSheet visible userId="user-1" localize={localize} profileName="Minh" onClose={jest.fn()} onPublished={jest.fn()} />);

    expect(within(screen.getByTestId('composer-avatar')).getByText('M')).toBeTruthy();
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

  it('adds a picked sticker after the post text and still requires text', async () => {
    createPostMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('published');
    const { onPublished } = await renderSheet();

    await writeAndPickTopic('');
    await fireEvent.press(screen.getByLabelText('Thêm sticker'));
    await fireEvent.press(screen.getByLabelText('Sticker Gì vậy'));
    await fireEvent.press(screen.getByLabelText('Đăng'));
    expect(createPostMock).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), 'Vòi nước rò rỉ');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('published'));
    expect(createPostMock).toHaveBeenCalledWith('user-1', expect.objectContaining({ body: 'Vòi nước rò rỉ\n[kael:question]' }), expect.anything());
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

  it('posts a typed topic name with the custom topic, picking a suggestion for it', async () => {
    createPostMock.mockResolvedValue(undefined);
    requestModerationMock.mockResolvedValue('published');
    const { onPublished } = await renderSheet();

    await fireEvent.press(screen.getByLabelText('Khác'));
    await fireEvent.changeText(screen.getByLabelText('Tên chủ đề'), 'Thuê');
    await fireEvent.press(screen.getByLabelText('Thuê và cho thuê nhà'));
    await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), 'Hợp đồng thuê nhà cần lưu ý gì?');
    await fireEvent.press(screen.getByLabelText('Đăng'));

    await waitFor(() => expect(onPublished).toHaveBeenCalledWith('published'));
    expect(createPostMock).toHaveBeenCalledWith('user-1', expect.objectContaining({ topic: 'other', topicLabel: 'Thuê và cho thuê nhà' }), expect.anything());
  });

  it('suggests home-life topics without accents while a name is typed', async () => {
    await renderSheet();
    await fireEvent.press(screen.getByLabelText('Khác'));
    await fireEvent.changeText(screen.getByLabelText('Tên chủ đề'), 'phong');
    expect(screen.getByLabelText('Phong thủy')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Phong thủy'));
    expect(screen.getByLabelText('Tên chủ đề').props.value).toBe('Phong thủy');
  });

  it('keeps Đăng disabled until the custom topic has a usable name', async () => {
    await renderSheet();
    await fireEvent.press(screen.getByLabelText('Khác'));
    await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), 'Hỏi về nhà');
    await fireEvent.changeText(screen.getByLabelText('Tên chủ đề'), 'Gọi 0909');
    expect(screen.getByLabelText('Đăng').props.accessibilityState).toEqual({ disabled: true });
    expect(createPostMock).not.toHaveBeenCalled();
  });

  it('names the first missing item while Đăng stays disabled', async () => {
    await renderSheet();
    await fireEvent.changeText(screen.getByLabelText('Nội dung bài viết'), 'Điều hòa kêu to');
    expect(screen.getByText('Chọn chủ đề trước khi đăng.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Khác'));
    await fireEvent.changeText(screen.getByLabelText('Tên chủ đề'), 'Gọi 0909');
    expect(screen.getByText('Tên chủ đề dài 2 đến 40 ký tự, không gồm số hay ký hiệu.')).toBeTruthy();
    expect(screen.getByLabelText('Đăng').props.accessibilityState).toEqual({ disabled: true });
  });

  it('shows no reason on an untouched draft', async () => {
    await renderSheet();
    expect(screen.queryByText('Chọn chủ đề trước khi đăng.')).toBeNull();
    expect(screen.queryByText('Nhập nội dung trước khi đăng.')).toBeNull();
  });
});
