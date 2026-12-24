import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AvatarPanel, avatarPanelClockMs } from './avatar-panel';

jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));

const morning = new Date(2026, 11, 1, 8, 5);
const minute = 60_000;

function props(overrides: Partial<Parameters<typeof AvatarPanel>[0]> = {}) {
  return { profileName: 'Nguyễn Minh', closeRequest: 0, onClose: jest.fn(), onOpenAccount: jest.fn(), readUsage: () => 12 * minute, readNow: () => morning, ...overrides };
}

const finish = () => act(async () => { jest.runOnlyPendingTimers(); await Promise.resolve(); jest.advanceTimersByTime(2000); });

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('the panel shows the greeting, the date, the time used and the account row, and without anyone signed in no usage row', async () => {
  const view = await render(<AvatarPanel {...props()}/>);
  expect(screen.getByText('Chào buổi sáng, Minh')).toBeTruthy();
  expect(screen.getByText('Thứ Ba, 1 tháng 12 · 08:05')).toBeTruthy();
  expect(screen.getByLabelText('Thời gian dùng: 12 phút')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tài khoản' })).toBeTruthy();
  await view.unmount();
  await render(<AvatarPanel {...props({ readUsage: () => null })}/>);
  expect(screen.queryByLabelText(/Thời gian dùng/)).toBeNull();
  expect(screen.queryByText('Thời gian dùng')).toBeNull();
  expect(screen.getByRole('button', { name: 'Tài khoản' })).toBeTruthy();
});

test('the time and the usage move on while the panel stays open', async () => {
  let used = 12 * minute;
  let current = morning;
  await render(<AvatarPanel {...props({ readUsage: () => used, readNow: () => current })}/>);
  used += minute;
  current = new Date(2026, 11, 1, 8, 6);
  await act(async () => { jest.advanceTimersByTime(avatarPanelClockMs); });
  expect(screen.getByText('Thứ Ba, 1 tháng 12 · 08:06')).toBeTruthy();
  expect(screen.getByLabelText('Thời gian dùng: 13 phút')).toBeTruthy();
});

test('the account row closes the panel before opening the account, once', async () => {
  const order: string[] = [];
  await render(<AvatarPanel {...props({ onClose: () => order.push('close'), onOpenAccount: () => order.push('account') })}/>);
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Tài khoản' }));
    fireEvent.press(screen.getByRole('button', { name: 'Tài khoản' }));
  });
  await finish();
  expect(order).toEqual(['close', 'account']);
});

test('pressing outside and the back request close it without opening the account', async () => {
  const outside = props();
  const first = await render(<AvatarPanel {...outside}/>);
  await act(async () => { fireEvent.press(screen.getByTestId('avatar-panel-scrim', { includeHiddenElements: true })); });
  await finish();
  expect(outside.onClose).toHaveBeenCalledTimes(1);
  expect(outside.onOpenAccount).not.toHaveBeenCalled();
  await first.unmount();
  const back = props();
  const second = await render(<AvatarPanel {...back}/>);
  expect(back.onClose).not.toHaveBeenCalled();
  await second.rerender(<AvatarPanel {...back} closeRequest={1}/>);
  await finish();
  expect(back.onClose).toHaveBeenCalledTimes(1);
  expect(back.onOpenAccount).not.toHaveBeenCalled();
});

test('each profile detail has its own picture, is named for a screen reader, keeps its order and shows a readable phone number', async () => {
  await render(<AvatarPanel {...props({ profileDetails: [
    { kind: 'phone', value: '0912345678' },
    { kind: 'email', value: 'minh@example.com' },
    { kind: 'address', value: '12 Lê Lợi, Quận 1' },
    { kind: 'bio', value: 'Thích nhà gọn' },
  ] })}/>);
  expect(screen.getByText('0912 345 678')).toBeTruthy();
  const rows = screen.getAllByLabelText(/^(Số điện thoại|Email|Địa chỉ|Giới thiệu): /);
  const pictures = rows.map(row => JSON.stringify(row.queryAll(node => node.props.source !== undefined).map(node => node.props.source)));
  expect(new Set(pictures).size).toBe(4);
  expect(pictures).not.toContain('[]');
  expect(rows.map(row => row.props.accessibilityLabel)).toEqual([
    'Số điện thoại: 0912 345 678', 'Email: minh@example.com', 'Địa chỉ: 12 Lê Lợi, Quận 1', 'Giới thiệu: Thích nhà gọn',
  ]);
});

test('a phone number that is not a ten-digit local number is shown as it was saved', async () => {
  await render(<AvatarPanel {...props({ profileDetails: [{ kind: 'phone', value: '+14155550123' }] })}/>);
  expect(screen.getByText('+14155550123')).toBeTruthy();
});
