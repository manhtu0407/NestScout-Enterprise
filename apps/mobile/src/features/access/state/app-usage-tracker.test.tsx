import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { usageBeatMs, type AppUsageClock } from '@/lib/app-usage';

import { useAccess } from './access-provider';
import { AppUsageTracker } from './app-usage-tracker';

jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));
jest.mock('./access-provider', () => ({ useAccess: jest.fn() }));

const access = jest.mocked(useAccess);
let appStateChange: ((state: string) => void) | null = null;
const remove = jest.fn();

function session(phase: string, userId: string | null) {
  access.mockReturnValue({ phase, userId } as unknown as ReturnType<typeof useAccess>);
}

function fakeClock() {
  return { setForeground: jest.fn(), setUser: jest.fn(), beat: jest.fn(), read: jest.fn(() => null) } satisfies AppUsageClock;
}

beforeEach(() => {
  jest.useFakeTimers();
  remove.mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
    appStateChange = handler;
    return { remove };
  }) as never);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('the clock is left alone until the stored session has been restored', async () => {
  const clock = fakeClock();
  session('bootstrapping', null);
  const view = await render(<AppUsageTracker clock={clock}/>);
  expect(clock.setUser).not.toHaveBeenCalled();
  session('resolving', 'u1');
  await view.rerender(<AppUsageTracker clock={clock}/>);
  expect(clock.setUser).toHaveBeenLastCalledWith('u1');
});

test('signing out tells the clock there is no one to count for', async () => {
  const clock = fakeClock();
  session('client', 'u1');
  const view = await render(<AppUsageTracker clock={clock}/>);
  session('guest', null);
  await view.rerender(<AppUsageTracker clock={clock}/>);
  expect(clock.setUser).toHaveBeenLastCalledWith(null);
});

test('switching between customer and worker keeps the same count', async () => {
  const clock = fakeClock();
  session('client', 'u1');
  const view = await render(<AppUsageTracker clock={clock}/>);
  session('worker', 'u1');
  await view.rerender(<AppUsageTracker clock={clock}/>);
  expect(clock.setUser).toHaveBeenCalledTimes(1);
});

test('foreground changes and the heartbeat reach the clock, and unmounting stops both', async () => {
  const clock = fakeClock();
  session('client', 'u1');
  const view = await render(<AppUsageTracker clock={clock}/>);
  await act(async () => { appStateChange?.('background'); });
  expect(clock.setForeground).toHaveBeenLastCalledWith(false);
  await act(async () => { appStateChange?.('active'); });
  expect(clock.setForeground).toHaveBeenLastCalledWith(true);
  await act(async () => { jest.advanceTimersByTime(usageBeatMs * 2); });
  expect(clock.beat).toHaveBeenCalledTimes(2);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(clock.setForeground).toHaveBeenLastCalledWith(false);
  await act(async () => { jest.advanceTimersByTime(usageBeatMs * 2); });
  expect(clock.beat).toHaveBeenCalledTimes(2);
});
