import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, View } from 'react-native';

import { WithGuide, contextualGuides, guideChrome, sectionGuide } from '@/features/onboarding';

import { NotificationsScreen } from './notifications-screen';
import { QuotesScreen } from './quotes-screen';
import { sampleNotifications, sampleQuotes, sampleSavedWorkers } from './content';
import { SavedWorkersScreen } from './saved-workers-screen';

const mockAccess = { phase: 'client', identity: 'verified', userId: 'customer-a' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));

const area = { width: 400, height: 800 };
const chrome = guideChrome('vi');
const hidden = { includeHiddenElements: true };

beforeAll(() => {
  Object.assign(View.prototype, {
    measureInWindow(this: { props?: { testID?: string } }, callback: (x: number, y: number, width: number, height: number) => void) {
      if (this.props?.testID === 'guide-spotlight-area') callback(0, 0, area.width, area.height);
      else callback(20, 120, 360, 100);
    },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAccess.phase = 'client';
  mockService.evaluate.mockResolvedValue({ show: true, step: 0 });
  mockService.progress.mockResolvedValue(undefined);
  mockService.conclude.mockResolvedValue(undefined);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function elapse(milliseconds: number) {
  await act(async () => { jest.advanceTimersByTime(milliseconds); });
}

async function open(sectionId: string, body: React.ReactElement, ready = true) {
  const view = await render(<WithGuide guide={sectionGuide('client', sectionId)} ready={ready} onOpenSection={jest.fn()}>{body}</WithGuide>);
  await elapse(1000);
  if (screen.queryByTestId('guide-spotlight-area', hidden) !== null) {
    await fireEvent(screen.getByTestId('guide-spotlight-area', hidden), 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...area } } });
    await elapse(500);
  }
  return view;
}

const ring = () => screen.queryByTestId('guide-spotlight', hidden);

describe('Customer quotes', () => {
  test('rings the first quote and the guide asks nothing of the user', async () => {
    await open('quotes', <QuotesScreen items={sampleQuotes} onBack={jest.fn()}/>);
    expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.quotes.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('with no quote yet it explains instead of highlighting', async () => {
    await open('quotes', <QuotesScreen items={[]} onBack={jest.fn()}/>);
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });

  test('the deposit step is labelled coming soon and has no control to ring', async () => {
    await open('quotes', <QuotesScreen items={sampleQuotes} onBack={jest.fn()}/>);
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    await elapse(500);
    expect(screen.getByText(chrome.upcoming)).toBeTruthy();
    expect(ring()).toBeNull();
  });
});

describe('Customer saved workers', () => {
  test('rings the first saved worker', async () => {
    await open('saved', <SavedWorkersScreen items={sampleSavedWorkers} onBack={jest.fn()}/>);
    expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.saved.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
  });

  test('an empty list explains instead of highlighting', async () => {
    await open('saved', <SavedWorkersScreen items={[]} onBack={jest.fn()}/>);
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });
});

describe('Customer notifications', () => {
  test('rings the first notification without marking anything as read', async () => {
    const onMarkRead = jest.fn().mockResolvedValue(undefined);
    await open('notifications', <NotificationsScreen items={sampleNotifications} onBack={jest.fn()} onMarkRead={onMarkRead}/>);
    expect(mockService.evaluate).toHaveBeenCalledWith('customer-a', contextualGuides.notifications.ref, expect.any(AbortSignal));
    expect(ring()).not.toBeNull();
    expect(onMarkRead).not.toHaveBeenCalled();
  });

  test('an empty inbox explains instead of highlighting', async () => {
    await open('notifications', <NotificationsScreen items={[]} onBack={jest.fn()}/>);
    expect(ring()).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });

  test('no guide appears while the data has not loaded', async () => {
    await open('notifications', <NotificationsScreen items={[]} onBack={jest.fn()}/>, false);
    expect(mockService.evaluate).not.toHaveBeenCalled();
  });

  test('the ring does not intercept a press on the notification underneath', async () => {
    const onOpenTarget = jest.fn();
    const items = [{ ...sampleNotifications[0]!, target: 'quotes' }];
    await open('notifications', <NotificationsScreen items={items} onBack={jest.fn()} onOpenTarget={onOpenTarget}/>);
    expect(ring()?.props.pointerEvents).toBe('none');
    await fireEvent.press(screen.getByText(items[0]!.title));
    expect(onOpenTarget).toHaveBeenCalledWith('quotes');
  });

  test('a worker session never gets the customer guide', async () => {
    mockAccess.phase = 'worker';
    await open('notifications', <NotificationsScreen items={sampleNotifications} onBack={jest.fn()}/>);
    expect(mockService.evaluate).not.toHaveBeenCalled();
    expect(ring()).toBeNull();
  });
});
