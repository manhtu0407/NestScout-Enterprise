import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { horizonLayout } from '@/theme/layout';
import { SessionActions, placeSessionMenu } from './session-actions';

const window = { width: 400, height: 900 };
const width = horizonLayout.conversationMenu.width;
const { anchorGap, edgeGap } = horizonLayout.sessionMenu;

test('opens below the more button with its right edge lined up to the button', () => {
  const frame = { x: 350, y: 200, width: 30, height: 30 };
  expect(placeSessionMenu(frame, 260, window)).toEqual({ top: 230 + anchorGap, right: 20, width, opensUp: false });
});

test('opens upward from the button when the space below is too short', () => {
  const frame = { x: 350, y: 760, width: 30, height: 30 };
  expect(placeSessionMenu(frame, 260, window)).toEqual({ top: 760 - anchorGap - 260, right: 20, width, opensUp: true });
});

test('stays inside the screen on narrow windows and without a measured button', () => {
  const narrow = { width: 300, height: 600 };
  const placement = placeSessionMenu({ x: 0, y: 100, width: 30, height: 30 }, 200, narrow);
  expect(placement.width).toBe(300 - edgeGap * 2);
  expect(placement.right).toBe(edgeGap);
  expect(placeSessionMenu(null, 200, narrow)).toEqual({ top: horizonLayout.sessionMenu.fallbackTop, right: edgeGap, width: 300 - edgeGap * 2, opensUp: false });
});

const deleteProps = () => ({
  title: 'Sửa vòi nước',
  pinned: false,
  archived: false,
  trigger: null,
  onClose: jest.fn(),
  onRename: jest.fn(async () => ({ ok: true as const })),
  onPin: jest.fn(async () => ({ ok: true as const })),
  onArchive: jest.fn(async () => ({ ok: true as const })),
  onDelete: jest.fn(async () => ({ ok: true as const })),
});

test('deleting asks for confirmation first, then runs the delete once and closes', async () => {
  const props = deleteProps();
  await render(<SessionActions {...props}/>);
  await fireEvent.press(screen.getByLabelText('Xóa'));
  expect(screen.getByText('Xóa cuộc trò chuyện?')).toBeTruthy();
  expect(screen.getByText('Không thể hoàn tác.')).toBeTruthy();
  expect(props.onDelete).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Xác nhận xóa cuộc trò chuyện'));
  expect(props.onDelete).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
});

test('tapping outside the confirmation keeps the conversation', async () => {
  const props = deleteProps();
  await render(<SessionActions {...props}/>);
  await fireEvent.press(screen.getByLabelText('Xóa'));
  await fireEvent.press(screen.getByLabelText('Đóng tùy chọn cuộc trò chuyện'));
  await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
  expect(props.onDelete).not.toHaveBeenCalled();
});
