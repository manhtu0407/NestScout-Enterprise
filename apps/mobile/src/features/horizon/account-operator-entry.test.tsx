import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { readOperatorAccess } from '@/features/shared';

import { MeRoute } from './me-route';
import { MeScreen } from './me-screen';

const safeAreaMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderInSafeArea = (ui: React.ReactElement) => render(<SafeAreaProvider initialMetrics={safeAreaMetrics}>{ui}</SafeAreaProvider>);

const mockPush = jest.fn();
const mockCustomerRead = jest.fn();
let mockSaved: { profile: { display_name: string } | null; professional?: { display_name: string } } = { profile: null };
let mockIdentity: { identity: string; userId?: string; phase: string } = { identity: 'verified', userId: 'operator-1', phase: 'client' };

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn(), dismissTo: jest.fn() }), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
jest.mock('@/features/access', () => ({
  ...jest.requireActual('@/features/access'),
  useAccess: () => ({ ...mockIdentity, setIntent: jest.fn(), signOut: jest.fn(), notice: null, pendingMode: null, switchMode: jest.fn(), cancelModeRequest: jest.fn() }),
}));
jest.mock('./use-customer-data', () => ({ useCustomerData: (...args: unknown[]) => { mockCustomerRead(...args); return { data: { profile: mockSaved.profile, avatar: null, notifications: [] } }; } }));
jest.mock('./use-worker-data', () => ({ useWorkerData: () => ({ data: { notifications: [], profile: mockSaved.professional } }) }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), readOperatorAccess: jest.fn() }));

const handlers = { onNavigate: jest.fn(), onNotifications: jest.fn(), onChooseMode: jest.fn(), onSignIn: jest.fn(), modeLabel: 'Khách hàng', unreadCount: 0 };

beforeEach(() => {
  jest.clearAllMocks();
  mockSaved = { profile: null };
  mockIdentity = { identity: 'verified', userId: 'operator-1', phase: 'client' };
});

test('an operator sees a persistent entry with the number of waiting cases, even when empty, and other accounts see none', async () => {
  const onOpenOperator = jest.fn();
  const view = await render(<MeScreen mode="client" operatorCases={3} onOpenOperator={onOpenOperator} {...handlers} />);
  expect(screen.getByText('Xử lý sự cố')).toBeTruthy();
  expect(screen.getByText('3 sự cố đang chờ')).toBeTruthy();
  await fireEvent.press(screen.getByText('Xử lý sự cố'));
  expect(onOpenOperator).toHaveBeenCalledTimes(1);
  await view.rerender(<MeScreen mode="worker" operatorCases={0} onOpenOperator={onOpenOperator} {...handlers} />);
  expect(screen.getByText('Không có sự cố nào đang chờ')).toBeTruthy();
  await view.rerender(<MeScreen mode="client" operatorCases={null} onOpenOperator={onOpenOperator} {...handlers} />);
  expect(screen.queryByText('Xử lý sự cố')).toBeNull();
  await view.rerender(<MeScreen mode="client" operatorCases={undefined} onOpenOperator={onOpenOperator} {...handlers} />);
  expect(screen.queryByText('Xử lý sự cố')).toBeNull();
});

test('each account row opens its own section and a guest is offered none of them', async () => {
  const view = await render(<MeScreen mode="client" {...handlers} />);
  await fireEvent.press(screen.getByRole('button', { name: /^Thông tin cá nhân/ }));
  await fireEvent.press(screen.getByRole('button', { name: /^Đăng nhập và bảo mật/ }));
  await fireEvent.press(screen.getByRole('button', { name: /^Cài đặt/ }));
  expect(handlers.onNavigate.mock.calls).toEqual([['personal-info'], ['security'], ['settings']]);
  await view.rerender(<MeScreen mode="guest" {...handlers} />);
  expect(screen.queryByText('Thông tin cá nhân')).toBeNull();
  expect(screen.queryByText('Đăng nhập và bảo mật')).toBeNull();
  expect(screen.queryByText('Thông báo')).toBeNull();
  expect(screen.getByRole('button', { name: /^Cài đặt/ })).toBeTruthy();
});

test('the Me tab preloads the account details its rows open in the professional role too', async () => {
  jest.mocked(readOperatorAccess).mockResolvedValue(null);
  mockIdentity = { identity: 'verified', userId: 'worker-1', phase: 'worker' };
  await renderInSafeArea(<MeRoute />);
  expect(mockCustomerRead).toHaveBeenLastCalledWith('worker-1', 'settings');
});

test('the Me tab names a professional by the name they saved, and by the professional name once there is one', async () => {
  jest.mocked(readOperatorAccess).mockResolvedValue(null);
  mockIdentity = { identity: 'verified', userId: 'worker-1', phase: 'worker' };
  mockSaved = { profile: { display_name: 'Nguyễn Minh' } };
  const saved = await renderInSafeArea(<MeRoute />);
  expect(screen.getByText('Nguyễn Minh')).toBeTruthy();
  expect(screen.queryByText('Tài khoản của bạn')).toBeNull();
  await saved.unmount();
  mockSaved = { profile: { display_name: 'Nguyễn Minh' }, professional: { display_name: 'Thợ Minh' } };
  await renderInSafeArea(<MeRoute />);
  expect(screen.getByText('Thợ Minh')).toBeTruthy();
});

test('the Me tab reads operator access and opens the queue from the entry', async () => {
  jest.mocked(readOperatorAccess).mockResolvedValue({ expiresAt: '2026-12-13T09:00:00.000Z', openCases: 2 });
  await renderInSafeArea(<MeRoute />);
  expect(await screen.findByText('2 sự cố đang chờ')).toBeTruthy();
  expect(readOperatorAccess).toHaveBeenCalledWith('operator-1', expect.any(AbortSignal));
  await fireEvent.press(screen.getByText('Xử lý sự cố'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/section', params: { id: 'operator-escalations' } });
});

test('an ordinary account is not offered the queue', async () => {
  jest.mocked(readOperatorAccess).mockResolvedValue(null);
  await renderInSafeArea(<MeRoute />);
  await waitFor(() => expect(readOperatorAccess).toHaveBeenCalled());
  expect(screen.queryByText('Xử lý sự cố')).toBeNull();
});

test('a failed access check hides the entry instead of guessing', async () => {
  jest.mocked(readOperatorAccess).mockRejectedValue(new Error('offline'));
  await renderInSafeArea(<MeRoute />);
  await waitFor(() => expect(readOperatorAccess).toHaveBeenCalled());
  expect(screen.queryByText('Xử lý sự cố')).toBeNull();
});

test('a guest session never probes operator access', async () => {
  mockIdentity = { identity: 'guest', phase: 'guest' };
  await renderInSafeArea(<MeRoute />);
  expect(readOperatorAccess).not.toHaveBeenCalled();
});
