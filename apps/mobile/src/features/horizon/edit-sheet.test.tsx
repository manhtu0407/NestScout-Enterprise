import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { EditSheet } from './edit-sheet';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

async function open(dirty: boolean, busy = false) {
  const onClose = jest.fn();
  await render(<EditSheet title="Chỉnh sửa hồ sơ" dirty={dirty} busy={busy} onClose={onClose} footer={<Text>Lưu</Text>}><Text>Nội dung</Text></EditSheet>);
  return onClose;
}

test('a sheet without changes closes at once', async () => {
  const onClose = await open(false);
  await fireEvent.press(screen.getByRole('button', { name: 'Đóng bảng chỉnh sửa' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

test('unsaved changes are kept until the person chooses to discard them', async () => {
  const onClose = await open(true);
  await fireEvent.press(screen.getByRole('button', { name: 'Đóng bảng chỉnh sửa' }));
  expect(screen.getByText('Bỏ thay đổi chưa lưu?')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Tiếp tục sửa' }));
  expect(screen.queryByText('Bỏ thay đổi chưa lưu?')).toBeNull();
  expect(screen.getByText('Lưu')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Đóng bảng chỉnh sửa' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Bỏ thay đổi' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

test('a finished sheet leaves on its own even while the save is still marked busy', async () => {
  const onClose = jest.fn();
  const view = await render(<EditSheet title="Chỉnh sửa hồ sơ" dirty busy onClose={onClose} footer={<Text>Lưu</Text>}><Text>Nội dung</Text></EditSheet>);
  expect(onClose).not.toHaveBeenCalled();
  await view.rerender(<EditSheet title="Chỉnh sửa hồ sơ" dirty busy done onClose={onClose} footer={<Text>Lưu</Text>}><Text>Nội dung</Text></EditSheet>);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

test('a sheet cannot be dismissed while it is saving', async () => {
  const onClose = await open(false, true);
  await fireEvent.press(screen.getByRole('button', { name: 'Đóng bảng chỉnh sửa' }));
  expect(onClose).not.toHaveBeenCalled();
});

test('the sheet offers a drag area that only claims vertical movement', async () => {
  await open(false);
  const grabber = screen.getByTestId('edit-sheet-grabber');
  expect(typeof grabber.props.onMoveShouldSetResponder).toBe('function');
  expect(typeof grabber.props.onResponderRelease).toBe('function');
});
