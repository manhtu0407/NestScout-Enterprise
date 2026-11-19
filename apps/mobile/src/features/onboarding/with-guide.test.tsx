import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard, StyleSheet, Text } from 'react-native';

import { contextualGuides, guideActionTargets } from './onboarding-guides';
import { WithGuide } from './with-guide';

const mockAccess = { phase: 'client', identity: 'verified', userId: 'customer-a' };
const mockGlass = { reduceMotion: false };
const mockPreferences = { language: 'vi' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: () => mockGlass }));
jest.mock('@/lib/preferences-provider', () => ({ usePreferences: () => mockPreferences }));
jest.mock('./default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));

const quotes = contextualGuides.quotes;
const offers = contextualGuides.offers;

type Props = Partial<Parameters<typeof WithGuide>[0]>;

function Screen({ onOpenSection = jest.fn(), ...props }: Props) {
  return <WithGuide guide={quotes} ready onOpenSection={onOpenSection} {...props}>
    <Text>screen body</Text>
  </WithGuide>;
}

async function elapse(milliseconds: number) {
  await act(async () => { jest.advanceTimersByTime(milliseconds); });
}

async function open(props: Props = {}) {
  const view = await render(<Screen {...props}/>);
  await elapse(1000);
  return view;
}

let keyboardHandlers: Record<string, () => void> = {};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAccess.phase = 'client';
  mockAccess.identity = 'verified';
  mockAccess.userId = 'customer-a';
  mockGlass.reduceMotion = false;
  mockPreferences.language = 'vi';
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  keyboardHandlers = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, handler: () => void) => {
    keyboardHandlers[event] = handler;
    return { remove: jest.fn() };
  }) as unknown as typeof Keyboard.addListener);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('screen guide appearance', () => {
  test('always renders the screen it wraps', async () => {
    await open({ guide: null });
    expect(screen.getByText('screen body')).toBeTruthy();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
    expect(mockService.evaluate).not.toHaveBeenCalled();
  });

  test('waits for the data to load, then shows once after the reveal delay', async () => {
    const view = await render(<Screen ready={false}/>);
    await elapse(2000);
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
    await view.rerender(<Screen ready/>);
    await elapse(300);
    expect(screen.queryByTestId('screen-guide')).toBeNull();
    await elapse(700);
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
    expect(screen.getByText(quotes.steps[0]!.copy.vi.title)).toBeTruthy();
    expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', quotes.ref, expect.any(AbortSignal));
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(expect.stringContaining(quotes.title.vi));
  });

  test('does not show to an account that has already seen it', async () => {
    mockService.evaluate.mockResolvedValue({ show: false });
    await open();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('stays hidden when the seen-state cannot be read', async () => {
    mockService.evaluate.mockRejectedValue(new Error('offline'));
    await open();
    expect(screen.getByText('screen body')).toBeTruthy();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('resumes at the step the account stopped at', async () => {
    mockService.evaluate.mockResolvedValue({ show: true, step: 1 });
    await open();
    expect(screen.getByText(quotes.steps[1]!.copy.vi.title)).toBeTruthy();
  });

  test('follows the language preference', async () => {
    mockPreferences.language = 'en';
    await open();
    expect(screen.getByText(quotes.steps[0]!.copy.en.title)).toBeTruthy();
  });
});

describe('screen guide eligibility', () => {
  test('a customer guide is not evaluated while the service pro role is active', async () => {
    mockAccess.phase = 'worker';
    await open();
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('a service pro guide is not evaluated while the customer role is active', async () => {
    await open({ guide: offers });
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('a service pro guide is evaluated for the service pro role under its own key', async () => {
    mockAccess.phase = 'worker';
    mockAccess.userId = 'pro-a';
    await open({ guide: offers });
    expect(mockService.evaluate).toHaveBeenCalledWith('pro-a', offers.ref, expect.any(AbortSignal));
    expect(screen.getByText(offers.steps[0]!.copy.vi.title)).toBeTruthy();
  });

  test.each(['guest', 'booting', 'signedOut'])('is not evaluated in the %s phase', async phase => {
    mockAccess.phase = phase;
    await open();
    expect(mockService.evaluate).not.toHaveBeenCalled();
  });

  test('is not evaluated for an unverified identity', async () => {
    mockAccess.identity = 'unverified';
    await open();
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('switching accounts removes the guide and judges the new account afresh', async () => {
    const view = await open();
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
    mockService.evaluate.mockResolvedValue({ show: false });
    mockAccess.userId = 'customer-b';
    await view.rerender(<Screen/>);
    await elapse(1000);
    expect(mockService.evaluate).toHaveBeenLastCalledWith('customer-b', quotes.ref, expect.any(AbortSignal));
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('switching from the customer role to the service pro role removes the customer guide', async () => {
    const view = await open();
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
    mockAccess.phase = 'worker';
    await view.rerender(<Screen/>);
    await elapse(1000);
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('signing out removes the guide', async () => {
    const view = await open();
    mockAccess.identity = 'unverified';
    await view.rerender(<Screen/>);
    await elapse(1000);
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });
});

describe('screen guide interaction', () => {
  test('next and back move through the steps and save each step', async () => {
    await open();
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    expect(screen.getByText(quotes.steps[1]!.copy.vi.title)).toBeTruthy();
    expect(mockService.progress).toHaveBeenLastCalledWith('customer-a', quotes.ref, 1);
    await fireEvent.press(screen.getByLabelText('Quay lại'));
    expect(screen.getByText(quotes.steps[0]!.copy.vi.title)).toBeTruthy();
    expect(mockService.progress).toHaveBeenLastCalledWith('customer-a', quotes.ref, 0);
  });

  test('later records the guide as skipped and closes it', async () => {
    await open();
    await fireEvent.press(screen.getByLabelText('Để sau'));
    await elapse(400);
    expect(mockService.conclude).toHaveBeenCalledTimes(1);
    expect(mockService.conclude).toHaveBeenCalledWith('customer-a', quotes.ref, 'skipped');
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('finishing records the guide as completed and closes it', async () => {
    mockService.evaluate.mockResolvedValue({ show: true, step: quotes.steps.length - 1 });
    await open();
    await fireEvent.press(screen.getByLabelText('Đã hiểu'));
    await elapse(400);
    expect(mockService.conclude).toHaveBeenCalledTimes(1);
    expect(mockService.conclude).toHaveBeenCalledWith('customer-a', quotes.ref, 'completed');
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });

  test('a second press while closing does not conclude twice', async () => {
    await open();
    const later = screen.getByLabelText('Để sau');
    await fireEvent.press(later);
    await fireEvent.press(later);
    await elapse(400);
    expect(mockService.conclude).toHaveBeenCalledTimes(1);
  });

  test('an action opens its section and neither concludes the guide nor does anything else', async () => {
    const onOpenSection = jest.fn();
    await open({ onOpenSection });
    await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
    expect(onOpenSection).toHaveBeenCalledTimes(1);
    expect(onOpenSection).toHaveBeenCalledWith(guideActionTargets.openQuotes);
    expect(mockService.conclude).not.toHaveBeenCalled();
    expect(mockService.progress).not.toHaveBeenCalled();
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
  });

  test('a failing save never breaks the guide', async () => {
    mockService.progress.mockRejectedValue(new Error('disk full'));
    mockService.conclude.mockRejectedValue(new Error('disk full'));
    await open();
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    await fireEvent.press(screen.getByLabelText('Để sau'));
    await elapse(400);
    expect(screen.queryByTestId('screen-guide')).toBeNull();
    expect(screen.getByText('screen body')).toBeTruthy();
  });

  test('does not return after it was concluded on the same screen', async () => {
    const view = await open();
    await fireEvent.press(screen.getByLabelText('Để sau'));
    await elapse(400);
    mockService.evaluate.mockResolvedValue({ show: false });
    await view.rerender(<Screen/>);
    await elapse(1500);
    expect(screen.queryByTestId('screen-guide')).toBeNull();
  });
});

describe('screen guide accessibility and motion', () => {
  test('hides while the keyboard is open and comes back after it closes', async () => {
    await open();
    expect(screen.getByTestId('screen-guide').props.pointerEvents).toBe('auto');
    await act(async () => { keyboardHandlers.keyboardDidShow?.(); });
    expect(screen.getByTestId('screen-guide').props.pointerEvents).toBe('none');
    await act(async () => { keyboardHandlers.keyboardDidHide?.(); });
    expect(screen.getByTestId('screen-guide').props.pointerEvents).toBe('auto');
  });

  test('slides in by default', async () => {
    await open();
    const style = StyleSheet.flatten(screen.getByTestId('screen-guide').props.style);
    expect(style.transform).toHaveLength(1);
  });

  test('uses no movement when Reduce Motion is on', async () => {
    mockGlass.reduceMotion = true;
    await open();
    const style = StyleSheet.flatten(screen.getByTestId('screen-guide').props.style);
    expect(style.transform).toEqual([]);
    expect(screen.getByText(quotes.steps[0]!.copy.vi.title)).toBeTruthy();
  });

  test('exposes the card as an accessible, labelled group', async () => {
    await open();
    expect(screen.getByLabelText(`Hướng dẫn: ${quotes.title.vi}`)).toBeTruthy();
  });
});
