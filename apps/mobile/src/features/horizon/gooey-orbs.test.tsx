import { fireEvent, render, screen } from '@testing-library/react-native';

import { horizonLayout } from '@/theme/layout';
import { ChatComposer } from './chat-composer';
import { ComposerMenu, placeComposerMenu } from './composer-menu';

const anchor = { x: 16, bottom: 96 };

test('the attach menu lists its rows and keeps unavailable ones disabled', async () => {
  const items = [
    { id: 'photos', label: 'Thêm ảnh/tệp', icon: 'attach', onPress: jest.fn() },
    { id: 'camera', label: 'Chụp ảnh', icon: 'camera', disabled: true, onPress: jest.fn() },
  ] as const;
  await render(<ComposerMenu anchor={anchor} items={items} onClose={jest.fn()}/>);
  expect(screen.getByLabelText('Thêm ảnh/tệp')).toBeTruthy();
  expect(screen.getByLabelText('Chụp ảnh').props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByLabelText('Đóng menu đính kèm')).toBeTruthy();
});

test('the plus button opens the attach menu with the camera entry enabled', async () => {
  await render(<ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText('Đính kèm'));
  expect(screen.getByLabelText('Menu đính kèm')).toBeTruthy();
  expect(screen.getByLabelText('Thêm ảnh/tệp')).toBeTruthy();
  expect(screen.queryByLabelText('Tìm kiếm web')).toBeNull();
  expect(screen.getByLabelText('Chụp ảnh').props.accessibilityState).not.toMatchObject({ disabled: true });
});

test('the sheet lines up with the plus button\'s left edge', () => {
  expect(placeComposerMenu(18, 402)).toEqual({ left: 18, width: horizonLayout.conversationMenu.width });
});

test('the sheet stays on screen near either edge and on narrow windows', () => {
  const { edgeGap } = horizonLayout.composerMenu;
  const { width } = horizonLayout.conversationMenu;
  expect(placeComposerMenu(0, 402).left).toBe(edgeGap);
  expect(placeComposerMenu(390, 402).left).toBe(402 - width - edgeGap);
  expect(placeComposerMenu(18, 300)).toEqual({ left: edgeGap, width: 300 - edgeGap * 2 });
});
