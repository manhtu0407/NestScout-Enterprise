import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';

import { useAccess } from '@/features/access';
import { acceptTerms, readTermsAcceptance } from '@/features/shared';

import { termsVi } from './terms-vi';
import { requiredTermsVersion, TermsGate, useTermsCleared } from './terms-gate';

jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('@/features/access', () => ({ useAccess: jest.fn() }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), acceptTerms: jest.fn(), readTermsAcceptance: jest.fn() }));

const access = jest.mocked(useAccess);
const read = jest.mocked(readTermsAcceptance);
const accept = jest.mocked(acceptTerms);
const signOut = jest.fn();
const agreement = 'Tôi đủ 18 tuổi và đồng ý với Điều khoản dịch vụ';
let foreground: (state: string) => void = () => undefined;

function session(userId: string | null, identity: 'verified' | 'unverified' = 'verified') {
  access.mockReturnValue({ userId, identity, signOut } as unknown as ReturnType<typeof useAccess>);
}

const tree = () => <TermsGate hosts={<Text>ký nhận</Text>}><Text>ứng dụng</Text></TermsGate>;

async function mount() {
  const view = await render(tree());
  await act(async () => undefined);
  return view;
}

const consent = () => screen.queryByTestId('terms-consent');
const confirm = () => screen.getByRole('button', { name: 'Đồng ý và tiếp tục' });

beforeEach(() => {
  jest.clearAllMocks();
  session('user-1');
  read.mockResolvedValue(false);
  accept.mockResolvedValue('2026-12-23T10:00:00.000Z');
  signOut.mockResolvedValue({ ok: true, value: undefined });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    foreground = handler as (state: string) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

test('an account without the current terms cannot reach the app until it ticks and confirms', async () => {
  const user = userEvent.setup();
  await mount();
  expect(read).toHaveBeenCalledWith('user-1', termsVi.versionId, expect.any(AbortSignal));
  expect(screen.queryByText('ứng dụng')).toBeNull();
  expect(screen.getByText('ứng dụng', { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByText('ký nhận')).toBeNull();
  expect(confirm()).toBeDisabled();
  await user.press(confirm());
  expect(accept).not.toHaveBeenCalled();

  await user.press(screen.getByRole('checkbox', { name: agreement }));
  expect(screen.getByRole('checkbox', { name: agreement })).toBeChecked();
  await user.press(confirm());
  expect(accept).toHaveBeenCalledWith('user-1', requiredTermsVersion, expect.any(AbortSignal));
  expect(consent()).toBeNull();
  expect(screen.getByText('ứng dụng')).toBeOnTheScreen();
  expect(screen.getByText('ký nhận')).toBeOnTheScreen();
});

test('an accepted, guest or unverified account sees the app without the question', async () => {
  read.mockResolvedValue(true);
  const view = await mount();
  expect(consent()).toBeNull();
  expect(screen.getByText('ứng dụng')).toBeOnTheScreen();

  read.mockClear();
  read.mockResolvedValue(false);
  session(null);
  await view.rerender(tree());
  session('user-1', 'unverified');
  await view.rerender(tree());
  await act(async () => undefined);
  expect(read).not.toHaveBeenCalled();
  expect(consent()).toBeNull();
});

test('a failed read leaves the app open and asks again when the app returns', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  await mount();
  expect(consent()).toBeNull();
  await act(async () => { foreground('background'); });
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => { foreground('active'); });
  expect(read).toHaveBeenCalledTimes(2);
  expect(consent()).toBeOnTheScreen();
});

test('a failed confirmation keeps the question and can be retried', async () => {
  const user = userEvent.setup();
  accept.mockRejectedValueOnce(new Error('offline'));
  await mount();
  await user.press(screen.getByRole('checkbox', { name: agreement }));
  await user.press(confirm());
  expect(screen.getByRole('alert')).toHaveTextContent('Chưa lưu được sự đồng ý của bạn. Kiểm tra kết nối rồi thử lại.');
  await user.press(confirm());
  expect(accept).toHaveBeenCalledTimes(2);
  expect(consent()).toBeNull();
});

test('both documents can be read in full before agreeing', async () => {
  const user = userEvent.setup();
  await mount();
  await user.press(screen.getByRole('button', { name: 'Điều khoản dịch vụ' }));
  expect(screen.getByText(termsVi.sections[0]!.heading)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Quay về' }));
  await user.press(screen.getByRole('button', { name: 'Chính sách quyền riêng tư' }));
  await user.press(screen.getByRole('button', { name: 'Quay về' }));
  expect(screen.getByRole('checkbox', { name: agreement })).not.toBeChecked();
});

test('someone who does not agree can sign out, and the next account gets its own question', async () => {
  const user = userEvent.setup();
  signOut.mockResolvedValueOnce({ ok: false, failure: 'network' });
  const view = await mount();
  await user.press(screen.getByRole('button', { name: 'Đăng xuất' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Chưa đăng xuất được. Kiểm tra kết nối rồi thử lại.');
  await user.press(screen.getByRole('button', { name: 'Đăng xuất' }));
  expect(signOut).toHaveBeenCalledTimes(2);
  expect(accept).not.toHaveBeenCalled();

  session('user-2');
  read.mockResolvedValue(true);
  await view.rerender(tree());
  await act(async () => undefined);
  expect(read).toHaveBeenLastCalledWith('user-2', requiredTermsVersion, expect.any(AbortSignal));
  expect(consent()).toBeNull();
});

describe('what waits behind the terms', () => {
  function Waiting() {
    return <Text>{useTermsCleared() ? 'đã thông' : 'còn chờ'}</Text>;
  }
  const behind = () => <TermsGate><Waiting/></TermsGate>;
  const word = () => screen.getByText(/đã thông|còn chờ/, { includeHiddenElements: true });

  test('stays back until this account has agreed', async () => {
    const user = userEvent.setup();
    await render(behind());
    expect(word()).toHaveTextContent('còn chờ');
    await act(async () => undefined);
    expect(word()).toHaveTextContent('còn chờ');
    await user.press(screen.getByRole('checkbox', { name: agreement }));
    await user.press(confirm());
    expect(word()).toHaveTextContent('đã thông');
  });

  test('stays back while the answer is unknown, and is open to a guest at once', async () => {
    read.mockRejectedValue(new Error('offline'));
    const view = await render(behind());
    await act(async () => undefined);
    expect(word()).toHaveTextContent('còn chờ');
    session(null);
    await view.rerender(behind());
    expect(word()).toHaveTextContent('đã thông');
  });
});
