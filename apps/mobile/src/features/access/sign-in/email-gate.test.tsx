import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import * as aurora from './aurora-backdrop';
import { EmailGate, type EmailGateProps } from './email-gate';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View };
});

afterEach(() => jest.restoreAllMocks());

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

test('the backdrop switches to the success tone only once the confirmation email is sent', async () => {
  const backdrop = jest.spyOn(aurora, 'AuroraBackdrop');
  const view = await render(<EmailGate {...base} />);
  expect(backdrop.mock.lastCall?.[0].success).toBe(false);
  expect(screen.queryByTestId('kael-success-halo')).toBeNull();
  await view.rerender(<EmailGate {...base} confirmationEmail="ten@example.invalid" />);
  expect(backdrop.mock.lastCall?.[0].success).toBe(true);
  expect(screen.getByTestId('kael-success-halo', { includeHiddenElements: true })).toBeTruthy();
});
