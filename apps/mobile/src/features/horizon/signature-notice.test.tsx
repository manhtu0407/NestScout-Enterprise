import { fireEvent, render, screen } from '@testing-library/react-native';

import { signoffEvents } from '@/features/shared';

import type { NotificationItem } from './content';
import { NotificationsScreen } from './notifications-screen';
import { openSignatureFrom } from './signature-notice';

jest.mock('@/features/onboarding', () => ({ GuideTarget: ({ children }: { children: unknown }) => children, useOnboardingTarget: () => ({ ref: undefined, onLayout: undefined }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

const heard = jest.fn();
let stop: () => void = () => undefined;

const item = (overrides: Partial<NotificationItem>): NotificationItem => ({
  id: 'n1', icon: 'compose', title: 'Kael mời bạn ký xác nhận hoàn tất', body: 'Mở ứng dụng để ký.', time: 'Vừa xong', unread: false, today: true, ...overrides,
});

beforeEach(() => {
  heard.mockClear();
  stop = signoffEvents.subscribe(heard);
});

afterEach(() => stop());

test('only a signature notice with a job asks for the signature sheet of that job', () => {
  openSignatureFrom({ kind: 'quote_received', requestId: 'request-a' });
  expect(heard).not.toHaveBeenCalled();
  openSignatureFrom({ requestId: 'request-a' });
  expect(heard).not.toHaveBeenCalled();
  openSignatureFrom({ kind: 'signature_requested' });
  expect(heard).not.toHaveBeenCalled();
  openSignatureFrom({ kind: 'signature_requested', requestId: 'request-a' });
  expect(heard.mock.calls).toEqual([[{ type: 'open-requested', requestId: 'request-a' }]]);
});

test('tapping the notice in the list asks for the sheet and still opens the request', async () => {
  const onOpenRequest = jest.fn();
  await render(<NotificationsScreen items={[item({ kind: 'signature_requested', requestId: 'request-a' })]} onBack={jest.fn()} onOpenRequest={onOpenRequest}/>);
  await fireEvent.press(screen.getByText('Kael mời bạn ký xác nhận hoàn tất'));
  expect(heard).toHaveBeenCalledWith({ type: 'open-requested', requestId: 'request-a' });
  expect(onOpenRequest).toHaveBeenCalledWith('request-a');
});

test('an unread notice says so out loud with its text and time, and stops once it has been opened', async () => {
  await render(<NotificationsScreen items={[item({ unread: true })]} onBack={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Chưa đọc, Kael mời bạn ký xác nhận hoàn tất, Mở ứng dụng để ký., Vừa xong'));
  expect(screen.getByLabelText('Kael mời bạn ký xác nhận hoàn tất, Mở ứng dụng để ký., Vừa xong')).toBeTruthy();
  expect(screen.queryByTestId('notification-unread')).toBeNull();
});
