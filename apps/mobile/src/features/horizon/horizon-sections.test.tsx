import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { TextInput } from 'react-native';

import { RequestsRoute, SectionRoute } from './horizon-sections';

jest.mock('@/features/access', () => ({ useAccess: () => ({ identity: 'unverified', userId: null, phase: 'guest' }) }));

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

function Home() {
  return <TextInput accessibilityLabel="Draft" />;
}

function mount() {
  return renderRouter({ index: Home, requests: RequestsRoute, section: SectionRoute }, { initialUrl: '/' });
}

test('a section opens as its own stack entry and the back button returns to home', async () => {
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id: 'worker-earnings' } }));
  expect(screen).toHavePathname('/section');
  expect(screen.getByText('Thu nhập')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Quay về' }));
  expect(screen).toHavePathname('/');
});

test('the requests route goes back to the home route', async () => {
  await mount();
  await act(() => router.push('/requests'));
  expect(screen).toHavePathname('/requests');
  await act(() => router.back());
  expect(screen).toHavePathname('/');
});

test('a customer section asks a guest to sign in instead of showing data', async () => {
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id: 'quotes' } }));
  expect(screen.getByText('Báo giá')).toBeTruthy();
  expect(screen.getByText('Cần đăng nhập')).toBeTruthy();
  expect(screen.getByText('Đăng nhập để xem mục này.')).toBeTruthy();
  expect(screen.queryByText(/số điện thoại/)).toBeNull();
});

test('the job preview lets a worker accept a sample order in development and never appears in a release build', async () => {
  await mount();
  await act(() => router.push({ pathname: '/section', params: { id: 'worker-offers', sample: '1' } }));
  expect(screen.getByText(/Dữ liệu mẫu/)).toBeTruthy();
  expect(screen.getByLabelText('Việc mới, 5')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Nhận việc Sửa vòi nước bồn rửa'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(await screen.findByLabelText('Đã nhận, 3')).toBeTruthy();
  await act(() => router.back());
  const flags = globalThis as unknown as { __DEV__: boolean };
  flags.__DEV__ = false;
  try {
    await act(() => router.push({ pathname: '/section', params: { id: 'worker-offers', sample: '1' } }));
    expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
    expect(screen.getByText('Chỉ dành cho Thợ')).toBeTruthy();
  } finally {
    flags.__DEV__ = true;
  }
});
