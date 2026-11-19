import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { AccessibilityInfo, View } from 'react-native';

import { WithGuide, contextualGuides, guideChrome, journeyGuides } from '@/features/onboarding';

import { RequestsScreen, type ServiceRequest } from './requests-screen';

const mockAccess = { phase: 'client', identity: 'verified', userId: 'customer-a' };
const mockService = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('@/features/onboarding/default-onboarding-service', () => ({ getDefaultOnboardingService: () => mockService }));
jest.mock('@/features/access', () => ({ ...jest.requireActual('@/features/access'), useAccess: () => mockAccess }));

const area = { width: 400, height: 800 };
const tabs = { x: 20, y: 90, width: 360, height: 48 };
const card = { x: 20, y: 160, width: 360, height: 120 };
const chrome = guideChrome('vi');

const request: ServiceRequest = {
  id: 'request-1', icon: 'bolt', meta: 'Gửi 7 phút trước', title: 'Kiểm tra bình nóng lạnh', status: 'Chờ bạn nghiệm thu', stage: 'waiting', step: 5, nextAction: 'Xem kết quả thợ gửi và quyết định.',
  description: 'Bình nóng lạnh rò điện', createdLabel: '7 phút trước',
};

beforeAll(() => {
  Object.assign(View.prototype, {
    measureInWindow(this: { props?: { testID?: string; accessibilityRole?: string } }, callback: (x: number, y: number, width: number, height: number) => void) {
      const props = this.props ?? {};
      if (props.testID === 'guide-spotlight-area') callback(0, 0, area.width, area.height);
      else if (props.accessibilityRole === 'tablist') callback(tabs.x, tabs.y, tabs.width, tabs.height);
      else callback(card.x, card.y, card.width, card.height);
    },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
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

async function openRequests(requests: readonly ServiceRequest[]) {
  await render(<WithGuide guide={contextualGuides.requests} ready onOpenSection={jest.fn()}>
    <RequestsScreen onBack={jest.fn()} requests={requests}/>
  </WithGuide>);
  await elapse(1000);
  await fireEvent(screen.getByTestId('guide-spotlight-area'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...area } } });
  await elapse(500);
}

const hidden = { includeHiddenElements: true };

describe('guides on the real Customer requests screen', () => {
  test('the first step rings the status tabs the user needs to learn', async () => {
    await openRequests([request]);
    expect(screen.getByTestId('guide-spotlight', hidden).props.style).toEqual(expect.objectContaining({ left: tabs.x - 4, top: tabs.y - 4 }));
    expect(screen.queryByTestId('guide-target-note')).toBeNull();
  });

  test('a later step rings the first request when there is one', async () => {
    await openRequests([request]);
    const accept = contextualGuides.requests.steps.findIndex(step => step.target === 'requests-first');
    for (let press = 0; press < accept; press += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
    await elapse(500);
    expect(screen.getByTestId('guide-spotlight', hidden).props.style).toEqual(expect.objectContaining({ left: card.x - 4, top: card.y - 4 }));
  });

  test('with no request yet, that step explains instead of highlighting and nothing is completed for the user', async () => {
    await openRequests([]);
    const accept = contextualGuides.requests.steps.findIndex(step => step.target === 'requests-first');
    for (let press = 0; press < accept; press += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
    await elapse(500);
    expect(screen.queryByTestId('guide-spotlight', hidden)).toBeNull();
    expect(screen.getByText(chrome.targetMissing)).toBeTruthy();
    expect(mockService.conclude).not.toHaveBeenCalled();
  });

  test('the highlighted screen stays usable underneath the guide', async () => {
    const onBack = jest.fn();
    await render(<WithGuide guide={contextualGuides.requests} ready onOpenSection={jest.fn()}>
      <RequestsScreen onBack={onBack} requests={[request]}/>
    </WithGuide>);
    await elapse(1000);
    expect(screen.getByTestId('guide-spotlight-area').props.pointerEvents).toBe('none');
  });
});

describe('every guide target is attached to a real screen control', () => {
  const horizon = __dirname;
  const sources = readdirSync(horizon)
    .filter(file => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
    .map(file => readFileSync(path.join(horizon, file), 'utf8'))
    .join('\n');
  const used = new Set<string>();
  for (const guide of [...Object.values(contextualGuides), ...Object.values(journeyGuides)]) {
    for (const step of guide.steps) if (step.target !== undefined) used.add(step.target);
  }

  test('the catalog targets the controls the screens need to teach', () => {
    expect([...used].sort()).toEqual(['earnings-summary', 'jobs-first', 'notifications-list', 'profile-tabs', 'quotes-first', 'requests-first', 'requests-tabs', 'saved-first']);
  });

  test.each([...used])('%s is registered by a screen', target => {
    const registered = new RegExp(`(GuideTarget[^>]*id="${target}"|useOnboardingTarget\\('${target}'\\))`);
    expect(sources).toMatch(registered);
  });
});
