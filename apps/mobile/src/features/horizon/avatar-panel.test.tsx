import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';

import { AvatarPanel, avatarPanelClockMs, avatarPanelDate, avatarPanelGreeting, avatarPanelUsage } from './avatar-panel';

jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));

const morning = new Date(2026, 11, 1, 8, 5);
const minute = 60_000;

function props(overrides: Partial<Parameters<typeof AvatarPanel>[0]> = {}) {
  return { profileName: 'Nguyễn Minh', closeRequest: 0, onClose: jest.fn(), onOpenAccount: jest.fn(), readUsage: () => 12 * minute, readNow: () => morning, ...overrides };
}

const finish = () => act(async () => { jest.runOnlyPendingTimers(); await Promise.resolve(); jest.advanceTimersByTime(2000); });

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('the greeting follows the hour and uses the given name', () => {
  const at = (hour: number) => new Date(2026, 11, 1, hour, 0);
  expect([4, 5, 10, 11, 12, 13, 17, 18, 23].map(hour => avatarPanelGreeting(at(hour)))).toEqual([
    'Chào buổi tối', 'Chào buổi sáng', 'Chào buổi sáng', 'Chào buổi trưa', 'Chào buổi trưa', 'Chào buổi chiều', 'Chào buổi chiều', 'Chào buổi tối', 'Chào buổi tối',
  ]);
  expect(avatarPanelGreeting(morning, '  Nguyễn Văn Minh ')).toBe('Chào buổi sáng, Minh');
  expect(avatarPanelGreeting(morning, '   ')).toBe('Chào buổi sáng');
});

test('the date line spells the weekday, day, month and time', () => {
  expect(avatarPanelDate(morning)).toBe('Thứ Ba, 1 tháng 12 · 08:05');
  expect(avatarPanelDate(new Date(2027, 0, 3, 23, 59))).toBe('Chủ nhật, 3 tháng 1 · 23:59');
});

test('usage time reads in minutes and then hours', () => {
  expect([0, 59_999, minute, 59 * minute, 60 * minute, 65 * minute + 30_000, 27 * 60 * minute].map(avatarPanelUsage)).toEqual([
    'Dưới 1 phút', 'Dưới 1 phút', '1 phút', '59 phút', '1 giờ', '1 giờ 5 phút', '27 giờ',
  ]);
});

test('the panel shows the greeting, the date, the time used and the account row', async () => {
  await render(<AvatarPanel {...props()}/>);
  expect(screen.getByText('Chào buổi sáng, Minh')).toBeTruthy();
  expect(screen.getByText('Thứ Ba, 1 tháng 12 · 08:05')).toBeTruthy();
  expect(screen.getByLabelText('Thời gian dùng app: 12 phút')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tài khoản' })).toBeTruthy();
});

test('without anyone signed in there is no usage row', async () => {
  await render(<AvatarPanel {...props({ readUsage: () => null })}/>);
  expect(screen.queryByText('Thời gian dùng app')).toBeNull();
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
  expect(screen.getByLabelText('Thời gian dùng app: 13 phút')).toBeTruthy();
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

test('with Reduce Motion the panel only fades, with no spring and no stretching neck', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const spring = jest.spyOn(Animated, 'spring');
  await render(<AvatarPanel {...props()}/>);
  await act(async () => { await Promise.resolve(); });
  spring.mockClear();
  await finish();
  expect(spring).not.toHaveBeenCalled();
  expect(screen.queryByTestId('avatar-panel-neck', { includeHiddenElements: true })).toBeNull();
});

test('without Reduce Motion the panel springs out of the avatar on a neck that detaches', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const spring = jest.spyOn(Animated, 'spring');
  await render(<AvatarPanel {...props()}/>);
  expect(spring).toHaveBeenCalled();
  expect(screen.getByTestId('avatar-panel-neck', { includeHiddenElements: true })).toBeTruthy();
});
