import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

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
  confirmationEmail: null,
  onSubmit: jest.fn(),
  onBack: jest.fn(),
};

test('the confirmation title is kept to a single line at a size that fits the sheet', async () => {
  await render(<EmailGate {...base} confirmationEmail="ten@example.invalid" />);
  const title = screen.getByRole('header');
  expect(title.props.numberOfLines).toBe(1);
  expect(title.props.adjustsFontSizeToFit).toBe(true);
  expect(StyleSheet.flatten(title.props.style).fontSize).toBe(horizonLayout.signIn.sentTitleSize);
});

test('the card moves from sign up to the confirmation notice and offers a way to sign in', async () => {
  const onModeChange = jest.fn();
  const view = await render(<EmailGate {...base} onModeChange={onModeChange} />);
  expect(screen.getByLabelText('Nhập lại mật khẩu')).toBeTruthy();
  await view.rerender(<EmailGate {...base} onModeChange={onModeChange} confirmationEmail="ten@example.invalid" />);
  expect(screen.queryByLabelText('Mật khẩu')).toBeNull();
  expect(screen.getByText(/ten@example\.invalid/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Đã có tài khoản? Đăng nhập' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Đăng nhập' }));
  expect(onModeChange).toHaveBeenCalledWith('signin');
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
