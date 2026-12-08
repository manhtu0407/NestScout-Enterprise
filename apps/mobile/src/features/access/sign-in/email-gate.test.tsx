import { fireEvent, render, screen } from '@testing-library/react-native';

import { EmailGate, type EmailGateProps } from './email-gate';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View };
});

const base: EmailGateProps = {
  role: 'client',
  onRoleChange: jest.fn(),
  mode: 'signup',
  onModeChange: jest.fn(),
  email: '',
  onEmailChange: jest.fn(),
  password: '',
  onPasswordChange: jest.fn(),
  confirm: '',
  onConfirmChange: jest.fn(),
  errors: { email: null, password: null, confirm: null },
  failure: null,
  busy: false,
  onSubmit: jest.fn(),
  onBack: jest.fn(),
};

test('sign up asks for the password twice and shows no inbox notice', async () => {
  await render(<EmailGate {...base} onModeChange={jest.fn()} />);
  expect(screen.getByLabelText('Nhập lại mật khẩu')).toBeTruthy();
  expect(screen.queryByText(/xác nhận/i)).toBeNull();
});

test('the footer switches between signing in and creating an account', async () => {
  const onModeChange = jest.fn();
  const view = await render(<EmailGate {...base} onModeChange={onModeChange} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Đã có tài khoản? Đăng nhập' }));
  await view.rerender(<EmailGate {...base} mode="signin" onModeChange={onModeChange} />);
  expect(screen.queryByLabelText('Nhập lại mật khẩu')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Chưa có tài khoản? Tạo tài khoản' }));
  expect(onModeChange.mock.calls).toEqual([['signin'], ['signup']]);
});

test('a password stays hidden until the person asks to see it', async () => {
  await render(<EmailGate {...base} mode="signin" password="matkhau-thu" />);
  expect(screen.getByLabelText('Mật khẩu').props.secureTextEntry).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: 'Hiện mật khẩu' }));
  expect(screen.getByLabelText('Mật khẩu').props.secureTextEntry).toBe(false);
});
