import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { createFakeAccessServices, type FakeOptions } from '../testing/fake-access-services';
import { AccessStack } from '../components/access-stack';
import { AccessProvider, accessTimeouts, useAccess } from './access-provider';

let mockPathname = '/phone';

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Stack = ({ children }: { children: React.ReactNode }) => React.createElement(View, { testID: 'access-navigator' }, children);
  Stack.Screen = function Screen() { return null; };
  Stack.Protected = function Protected({ guard, children }: { guard: boolean; children: React.ReactNode }) { return guard ? children : null; };
  return { Stack, usePathname: () => mockPathname };
});

function Probe() {
  const access = useAccess();
  return <Text testID="phase">{`${access.phase}:${access.workerStatus}:${access.identity}`}</Text>;
}

const never = () => new Promise<never>(() => undefined);
const phase = () => screen.getByTestId('phase').props.children as string;
const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

async function mount(options: FakeOptions) {
  const fake = createFakeAccessServices(options);
  await render(
    <AccessProvider services={fake.services}>
      <Probe />
    </AccessProvider>,
  );
  return fake;
}

beforeEach(() => {
  mockPathname = '/phone';
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('hanging backend', () => {
  test('pending restore and identity resolution do not mount a navigator that can discard the requested route', async () => {
    let settleRestore: ((value: null) => void) | undefined;
    const fake = createFakeAccessServices({ restore: () => new Promise<null>(resolve => { settleRestore = resolve; }) });
    const view = await render(<AccessProvider services={fake.services}><Probe /><AccessStack /></AccessProvider>);
    expect(phase()).toBe('bootstrapping:checking:unverified');
    expect(screen.queryByTestId('access-navigator')).toBeNull();
    await act(async () => settleRestore?.(null));
    await advance(0);
    expect(phase()).toBe('guest:checking:unverified');
    expect(screen.getByTestId('access-navigator')).toBeTruthy();
    await view.unmount();
    let settlePreference: ((value: null) => void) | undefined;
    const signedIn = createFakeAccessServices({ session: { userId: 'user-a' } });
    signedIn.services.preferredMode.load = () => new Promise<null>(resolve => { settlePreference = resolve; });
    await render(<AccessProvider services={signedIn.services}><Probe /><AccessStack /></AccessProvider>);
    await advance(0);
    expect(phase().startsWith('resolving:')).toBe(true);
    expect(screen.queryByTestId('access-navigator')).toBeNull();
    await act(async () => settlePreference?.(null));
    await advance(0);
    expect(phase().startsWith('client:')).toBe(true);
    expect(screen.getByTestId('access-navigator')).toBeTruthy();
  });

  test('opening the app mounts the home screen at once, with no loading screen while the session and account are read', async () => {
    mockPathname = '/';
    let settlePreference: ((value: null) => void) | undefined;
    let settleRestore: ((value: { userId: string }) => void) | undefined;
    const signedIn = createFakeAccessServices({ session: { userId: 'user-a' }, restore: () => new Promise(resolve => { settleRestore = resolve; }) });
    signedIn.services.preferredMode.load = () => new Promise<null>(resolve => { settlePreference = resolve; });
    await render(<AccessProvider services={signedIn.services}><Probe /><AccessStack /></AccessProvider>);
    const phases = [phase()];
    expect(screen.getByTestId('access-navigator')).toBeTruthy();
    await act(async () => settleRestore?.({ userId: 'user-a' }));
    await advance(0);
    phases.push(phase());
    expect(screen.getByTestId('access-navigator')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await act(async () => settlePreference?.(null));
    await advance(0);
    phases.push(phase());
    expect(phases.map(value => value.split(':')[0])).toEqual(['bootstrapping', 'resolving', 'client']);
  });

  test('a restore that never answers ends in the guest shell instead of a permanent splash', async () => {
    await mount({ restore: never });
    expect(phase()).toBe('bootstrapping:checking:unverified');
    await advance(accessTimeouts.restoreMs);
    expect(phase()).toBe('guest:checking:unverified');
  });

  test('a re-check that hangs during Worker mode keeps the verified workspace and reports an unknown grant once it times out', async () => {
    let calls = 0;
    const fake = await mount({
      session: { userId: 'user-a' },
      storedMode: { userId: 'user-a', mode: 'worker' },
      capability: () => (calls++ === 0 ? Promise.resolve({ kind: 'resolved', worker: 'active' } as const) : never()),
    });
    await advance(0);
    expect(phase()).toBe('worker:authorized:verified');
    await act(async () => fake.emit({ type: 'refreshed', identity: { userId: 'user-a' } }));
    expect(phase()).toBe('worker:authorized:verified');
    await advance(accessTimeouts.capabilityMs);
    expect(phase()).toBe('worker:unknown:verified');
  });
});
