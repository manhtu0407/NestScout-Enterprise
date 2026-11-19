import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard, View } from 'react-native';

import { GuideTarget } from './guide-spotlight';
import { contextualGuides, guideChrome, type GuideTargetId } from './onboarding-guides';
import { useOnboardingTarget } from './onboarding-targets';
import { WithGuide } from './with-guide';

const mockAccess = { phase: 'client', identity: 'verified', userId: 'customer-a' };
const mockGlass = { reduceMotion: false };
const mockPreferences = { language: 'vi' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: () => mockGlass }));
jest.mock('@/lib/preferences-provider', () => ({ usePreferences: () => mockPreferences }));
jest.mock('./default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));

const area = { width: 400, height: 800 };
let rect = { x: 20, y: 100, width: 300, height: 80 };
let keyboardHandlers: Record<string, () => void> = {};

const quotes = contextualGuides.quotes;
const chrome = guideChrome('vi');

beforeAll(() => {
  Object.assign(View.prototype, {
    measureInWindow(this: { props?: { testID?: string } }, callback: (x: number, y: number, width: number, height: number) => void) {
      if (this.props?.testID === 'guide-spotlight-area') callback(0, 0, area.width, area.height);
      else if (this.props?.testID === 'screen-header') callback(0, 40, area.width, 60);
      else callback(rect.x, rect.y, rect.width, rect.height);
    },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  rect = { x: 20, y: 100, width: 300, height: 80 };
  mockAccess.phase = 'client';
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

async function elapse(milliseconds: number) {
  await act(async () => { jest.advanceTimersByTime(milliseconds); });
}

async function layOut() {
  await fireEvent(screen.getByTestId('guide-spotlight-area'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...area } } });
  await elapse(0);
}

function Header() {
  return <View {...useOnboardingTarget('screen-header')} testID="screen-header"/>;
}

function Screen({ target, header = true }: { target: GuideTargetId | null; header?: boolean }) {
  return <WithGuide guide={quotes} ready onOpenSection={jest.fn()}>
    {header ? <Header/> : null}
    {target === null ? null : <GuideTarget id={target}><View testID="quote-card"/></GuideTarget>}
  </WithGuide>;
}

async function open(target: GuideTargetId | null = 'quotes-first', header = true) {
  const view = await render(<Screen target={target} header={header}/>);
  await elapse(1000);
  await layOut();
  return view;
}

const hidden = { includeHiddenElements: true };
const ring = () => screen.getByTestId('guide-spotlight', hidden);
const noRing = () => expect(screen.queryByTestId('guide-spotlight', hidden)).toBeNull();

describe('spotlight on a real control', () => {
  test('rings the registered control with padding and keeps the explanation in the card', async () => {
    await open();
    expect(ring().props.style).toEqual(expect.objectContaining({ left: 16, top: 96, width: 308, height: 88 }));
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
    expect(screen.queryByTestId('guide-target-note')).toBeNull();
  });

  test('the ring never takes touches and is hidden from screen readers', async () => {
    await open();
    expect(ring().props.pointerEvents).toBe('none');
    expect(ring().props.accessibilityElementsHidden).toBe(true);
    expect(ring().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByTestId('guide-spotlight-area').props.pointerEvents).toBe('none');
  });

  test('follows the control when it moves, for example while scrolling', async () => {
    await open();
    rect = { x: 20, y: 160, width: 300, height: 80 };
    await elapse(500);
    expect(ring().props.style).toEqual(expect.objectContaining({ top: 156 }));
  });

  test('stops highlighting a control that scrolls out of view and says so', async () => {
    await open();
    rect = { x: 20, y: 1600, width: 300, height: 80 };
    await elapse(500);
    noRing();
    expect(screen.getByText(chrome.targetOffscreen)).toBeTruthy();
  });

  test('does not highlight a control that is not on screen and explains instead', async () => {
    await open(null);
    noRing();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
    expect(screen.getByTestId('screen-guide')).toBeTruthy();
  });

  test('a control with no size is treated as missing', async () => {
    rect = { x: 0, y: 0, width: 0, height: 0 };
    await open();
    noRing();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
  });

  test('the missing-control note goes away once the control appears', async () => {
    const view = await open(null);
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
    await view.rerender(<Screen target="quotes-first"/>);
    await elapse(500);
    expect(screen.queryByText(chrome.targetMissing)).toBeNull();
    expect(ring()).toBeTruthy();
  });

  test('a step without a control shows no ring and no note', async () => {
    await open();
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    await elapse(500);
    noRing();
    expect(screen.queryByTestId('guide-target-note')).toBeNull();
  });

  test('the ring is hidden while the keyboard is open and returns after', async () => {
    await open();
    await act(async () => { keyboardHandlers.keyboardDidShow?.(); });
    noRing();
    await act(async () => { keyboardHandlers.keyboardDidHide?.(); });
    await elapse(500);
    expect(ring()).toBeTruthy();
  });

  test('moves the card to the top when the control sits where the card would be', async () => {
    rect = { x: 20, y: 600, width: 300, height: 100 };
    await open();
    await fireEvent(screen.getByTestId('screen-guide'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 300 } } });
    await elapse(500);
    expect(ring()).toBeTruthy();
    expect(screen.queryByTestId('guide-target-note')).toBeNull();
    let node = screen.getByTestId('screen-guide').parent;
    const styles: string[] = [];
    for (let depth = 0; depth < 4 && node; depth += 1, node = node.parent) styles.push(JSON.stringify(node.props.style));
    expect(styles.some(style => style.includes('"top":112'))).toBe(true);
  });

  test('never guesses where the header is: without a measured header the card stays at the bottom and the control is reported covered', async () => {
    rect = { x: 20, y: 600, width: 300, height: 100 };
    await open('quotes-first', false);
    await fireEvent(screen.getByTestId('screen-guide'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 300 } } });
    await elapse(500);
    noRing();
    expect(screen.getByText(chrome.targetCovered)).toBeTruthy();
  });

  test('docks below the measured header, never over it', async () => {
    rect = { x: 20, y: 600, width: 300, height: 100 };
    await open();
    await fireEvent(screen.getByTestId('screen-guide'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 300 } } });
    await elapse(500);
    let node = screen.getByTestId('screen-guide').parent;
    const tops: number[] = [];
    for (let depth = 0; depth < 4 && node; depth += 1, node = node.parent) {
      const found = /"top":(\d+)/.exec(JSON.stringify(node.props.style));
      if (found?.[1]) tops.push(Number(found[1]));
    }
    expect(Math.min(...tops)).toBeGreaterThanOrEqual(100);
  });

  test('drops the ring and explains when the card would cover the control wherever it sits', async () => {
    rect = { x: 20, y: 100, width: 300, height: 600 };
    await open();
    await fireEvent(screen.getByTestId('screen-guide'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 300 } } });
    await elapse(500);
    noRing();
    expect(screen.getByText(chrome.targetCovered)).toBeTruthy();
  });

  test('Reduce Motion keeps the highlight and moves nothing', async () => {
    mockGlass.reduceMotion = true;
    await open();
    expect(ring()).toBeTruthy();
    expect(JSON.stringify(screen.getByTestId('screen-guide').props.style)).not.toContain('translateY');
  });

  test('the fallback note follows the chosen language', async () => {
    mockPreferences.language = 'en';
    await open(null);
    expect(screen.getByText(guideChrome('en').targetMissing)).toBeTruthy();
    expect(screen.queryByText(chrome.targetMissing)).toBeNull();
  });

  test('measuring runs only for a step that has a control and stops when the step moves on', async () => {
    const started = jest.spyOn(globalThis, 'setInterval');
    const cleared = jest.spyOn(globalThis, 'clearInterval');
    await open();
    const whileTargeted = started.mock.calls.length;
    expect(whileTargeted).toBeGreaterThanOrEqual(1);
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    await elapse(500);
    expect(cleared).toHaveBeenCalled();
    expect(started.mock.calls.length).toBe(whileTargeted);
  });

  test('switching to the other role removes the ring and the card', async () => {
    const view = await open();
    expect(ring()).toBeTruthy();
    mockAccess.phase = 'worker';
    await view.rerender(<Screen target="quotes-first"/>);
    await elapse(500);
    noRing();
    expect(screen.queryByTestId('screen-guide', hidden)).toBeNull();
  });

  test('unmounting mid-guide clears the measuring timer and records nothing', async () => {
    const view = await open();
    const cleared = jest.spyOn(globalThis, 'clearInterval');
    await view.unmount();
    await elapse(2000);
    expect(cleared).toHaveBeenCalled();
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('skipping records the outcome for this guide and removes the ring', async () => {
    await open();
    await fireEvent.press(screen.getByLabelText('Để sau'));
    await elapse(500);
    expect(mockService.conclude).toHaveBeenCalledWith('customer-a', quotes.ref, 'skipped');
    noRing();
  });
});
