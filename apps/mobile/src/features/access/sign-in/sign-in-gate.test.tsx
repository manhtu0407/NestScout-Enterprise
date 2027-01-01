import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';

import { defaultPreferences } from '@/lib/preferences';
import { PreferencesProvider } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';

import { SignInGate, type SignInGateProps } from './sign-in-gate';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View };
});

const base: SignInGateProps = {
  role: 'client',
  onRoleChange: jest.fn(),
  onSocialSignIn: jest.fn(),
  step: 'phone',
  digits: '',
  onDigitsChange: jest.fn(),
  code: '',
  onCodeChange: jest.fn(),
  maskedPhone: '+84 ••• ••• 678',
  busy: false,
  success: false,
  phoneError: null,
  codeError: null,
  failure: null,
  shakeKey: 0,
  resendSeconds: 0,
  onSubmitPhone: jest.fn(),
  onSubmitCode: jest.fn(),
  onResend: jest.fn(),
  onChangeNumber: jest.fn(),
};

async function renderGate(overrides: Partial<SignInGateProps> = {}) {
  const props = { ...base, onSubmitPhone: jest.fn(), onSubmitCode: jest.fn(), onRoleChange: jest.fn(), onResend: jest.fn(), onChangeNumber: jest.fn(), ...overrides };
  const view = await render(<SignInGate {...props} />);
  return { ...props, view };
}

describe('sign-in gate phone step', () => {
  test('keeps the send action disabled until the number is complete, then sends', async () => {
    const incomplete = await renderGate({ digits: '91234' });
    const button = screen.getByRole('button', { name: 'Gửi mã xác thực' });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(button);
    expect(incomplete.onSubmitPhone).not.toHaveBeenCalled();
    await incomplete.view.unmount();
    const complete = await renderGate({ digits: '912345678' });
    await fireEvent.press(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    expect(complete.onSubmitPhone).toHaveBeenCalledTimes(1);
  });

  test('switches role from the segmented control', async () => {
    const props = await renderGate();
    await fireEvent.press(screen.getByRole('radio', { name: 'Thợ' }));
    expect(props.onRoleChange).toHaveBeenCalledWith('worker');
    expect(screen.getByRole('radio', { name: 'Khách hàng' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  test('offers every sign-in method on the first card', async () => {
    const onSocialSignIn = jest.fn();
    const onEmailSignUp = jest.fn();
    await renderGate({ onSocialSignIn, onEmailSignUp });
    expect(screen.getByLabelText('Số điện thoại di động')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Tiếp tục với Google' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Tiếp tục với Apple' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Tạo tài khoản bằng Email' }));
    expect(onSocialSignIn.mock.calls).toEqual([['google'], ['apple']]);
    expect(onEmailSignUp).toHaveBeenCalledTimes(1);
  });

  test('names every sign-in method in English when English is chosen', async () => {
    await render(<PreferencesProvider store={{ load: async () => ({ ...defaultPreferences, language: 'en' }), save: async () => undefined }}>
      <SignInGate {...base} onEmailSignUp={jest.fn()} />
    </PreferencesProvider>);
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with Apple' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create an account with email' })).toBeTruthy();
  });
});

describe('sign-in gate Vietnam flag', () => {
  const { breezeDuration, gustDuration } = horizonLayout.signIn.flag;

  async function typeOneDigit(reduceMotion: boolean) {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
    const settled = await renderGate();
    await act(async () => undefined);
    await settled.view.unmount();
    const timing = jest.spyOn(Animated, 'timing');
    const { view } = await renderGate({ digits: '91' });
    await act(async () => undefined);
    const runs = (duration: number) => timing.mock.calls.filter(([, config]) => config.duration === duration).length;
    const before = { breeze: runs(breezeDuration), gust: runs(gustDuration) };
    await view.rerender(<SignInGate {...base} digits="912" />);
    const after = { breeze: runs(breezeDuration), gust: runs(gustDuration) };
    await view.unmount();
    return { before, after };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  test('shows the flag beside +84 without announcing it', async () => {
    await renderGate();
    expect(screen.getByText('+84')).toBeTruthy();
    expect(screen.queryByTestId('vietnam-flag')).toBeNull();
    expect(screen.getByTestId('vietnam-flag', { includeHiddenElements: true })).toBeTruthy();
  });

  test('waves in the breeze and sends one gust for each digit typed', async () => {
    const { before, after } = await typeOneDigit(false);
    expect(before).toEqual({ breeze: 1, gust: 0 });
    expect(after).toEqual({ breeze: 1, gust: 1 });
  });

  test('keeps gusts apart while a key is held, so they never pile up', async () => {
    const { view } = await renderGate({ digits: '912345' });
    await act(async () => undefined);
    const timing = jest.spyOn(Animated, 'timing');
    for (const digits of ['91234', '9123', '912']) await view.rerender(<SignInGate {...base} digits={digits} />);
    expect(timing.mock.calls.filter(([, config]) => config.duration === gustDuration)).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(gustDuration); });
    await view.rerender(<SignInGate {...base} digits="91" />);
    expect(timing.mock.calls.filter(([, config]) => config.duration === gustDuration)).toHaveLength(2);
    await view.unmount();
  });

  test('holds still when the person asks for less motion', async () => {
    const { after } = await typeOneDigit(true);
    expect(after).toEqual({ breeze: 0, gust: 0 });
  });
});

describe('sign-in gate code step', () => {
  test('names the masked destination and offers resend only after the cooldown', async () => {
    await renderGate({ step: 'code', resendSeconds: 42 });
    expect(screen.getByText('Mã gồm 6 chữ số đã được gửi tới +84 ••• ••• 678.')).toBeTruthy();
    expect(screen.getByText('Gửi lại mã sau 42s')).toBeTruthy();
  });

  test('lets the person go back to change the number from the card footer', async () => {
    const props = await renderGate({ step: 'code' });
    await fireEvent.press(screen.getByRole('button', { name: 'Dùng số khác' }));
    expect(props.onChangeNumber).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Tạo tài khoản bằng Email' })).toBeNull();
  });

  test('confirms only with the complete code and surfaces failures', async () => {
    const incomplete = await renderGate({ step: 'code', code: '123' });
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận' }));
    expect(incomplete.onSubmitCode).not.toHaveBeenCalled();
    await incomplete.view.unmount();
    const props = await renderGate({ step: 'code', code: '123456', failure: 'Mã chưa đúng.' });
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận' }));
    expect(props.onSubmitCode).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Mã chưa đúng.')).toBeTruthy();
  });

  test('locks the actions while verifying', async () => {
    await renderGate({ step: 'code', code: '123456', busy: true });
    expect(screen.getByRole('button', { name: 'Xác nhận' }).props.accessibilityState).toMatchObject({ disabled: true, busy: true });
  });
});
