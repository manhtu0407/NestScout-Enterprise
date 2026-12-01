import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useAccess } from '@/features/access';
import { readCustomerJobSignoffs, readCustomerSettlementStatus, signJobCompletion, signoffEvents, WorkflowError, type CustomerJobSignoff, type CustomerSettlementStatus } from '@/features/shared';

import { JobSignoffHost, signoffPollMs, signoffRetryCapMs } from './job-signoff-host';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('@/features/access', () => ({ useAccess: jest.fn() }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), readCustomerJobSignoffs: jest.fn(), readCustomerSettlementStatus: jest.fn(), signJobCompletion: jest.fn() }));
jest.mock('./signature-sheet', () => {
  const { Pressable, Text, View } = jest.requireActual('react-native');
  return {
    SignatureSheet: ({ summary, deadline, outcome, onSign, onClose }: { summary: string; deadline: number; outcome: string; onSign: (strokes: unknown) => Promise<void>; onClose: () => void }) => (
      <View>
        <Text>{`sheet ${summary} ${outcome} ${Math.round((deadline - Date.now()) / 1000)}`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="sign" onPress={() => { onSign([[[1, 1], [50, 50]]]).catch(() => mockFailed()); }}><Text>sign</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="leave" onPress={onClose}><Text>leave</Text></Pressable>
      </View>
    ),
  };
});

const mockFailed = jest.fn();
const access = jest.mocked(useAccess);
const windows = jest.mocked(readCustomerJobSignoffs);
const settlements = jest.mocked(readCustomerSettlementStatus);
const sign = jest.mocked(signJobCompletion);
let appStateChange: (state: string) => void = () => undefined;

const start = Date.parse('2026-12-01T09:00:00.000Z');

function window(job: string, overrides: Partial<CustomerJobSignoff> = {}): CustomerJobSignoff {
  return {
    job_id: job, request_id: `request-${job}`, request_summary: job, state: 'awaiting', opened_at: '2026-12-01T11:00:00.000Z',
    expires_at: '2026-12-01T11:10:00.000Z', signed_at: null, server_now: '2026-12-01T11:04:00.000Z', ...overrides,
  };
}

const settlement = (status: CustomerSettlementStatus['status']) => ({ job_id: 'a', request_id: 'request-a', status }) as CustomerSettlementStatus;

function session(phase: string, identity: string, userId: string | null) {
  access.mockReturnValue({ phase, identity, userId } as unknown as ReturnType<typeof useAccess>);
}

async function mount() {
  const view = await render(<JobSignoffHost/>);
  await pass(0);
  return view;
}

async function pass(ms: number) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

async function appBecomes(state: string) {
  await act(async () => { appStateChange(state); });
  await pass(0);
}

async function emit(event: Parameters<typeof signoffEvents.emit>[0]) {
  await act(async () => { signoffEvents.emit(event); });
  await pass(0);
}

async function press(name: string) {
  await userEvent.press(screen.getByRole('button', { name }));
  await pass(0);
}

const shown = () => screen.queryByText(/^sheet /)?.props.children ?? null;

beforeEach(() => {
  jest.useFakeTimers({ now: start });
  jest.clearAllMocks();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
    appStateChange = handler;
    return { remove: jest.fn() };
  }) as never);
  session('client', 'verified', 'customer-a');
  windows.mockResolvedValue([]);
  settlements.mockResolvedValue([]);
  sign.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  ['a worker', 'worker', 'verified', 'worker-a'],
  ['a guest', 'guest', 'anonymous', null],
  ['a customer still being checked', 'client', 'checking', 'customer-a'],
])('%s is never asked about signatures', async (_label, phase, identity, userId) => {
  session(phase, identity, userId);
  await mount();
  await emit({ type: 'work-accepted' });
  expect(windows).not.toHaveBeenCalled();
  expect(settlements).not.toHaveBeenCalled();
});

test('an open window brings the sheet up on its own with the time the server leaves', async () => {
  windows.mockResolvedValue([window('a')]);
  await mount();
  expect(shown()).toBe('sheet a awaiting 360');
});

test('signed and expired windows stay out of the way', async () => {
  windows.mockResolvedValue([window('a', { state: 'signed' }), window('b', { state: 'expired' })]);
  await mount();
  expect(shown()).toBeNull();
});

test('a project without the signature feature is asked once and left alone', async () => {
  windows.mockResolvedValue(null);
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  await mount();
  await pass(signoffPollMs * 3);
  await emit({ type: 'work-accepted' });
  expect(windows).toHaveBeenCalledTimes(1);
  expect(shown()).toBeNull();
});

test('with nothing waiting for payment the app does not keep asking', async () => {
  settlements.mockResolvedValue([settlement('closed')]);
  await mount();
  await pass(signoffPollMs * 5);
  expect(windows).toHaveBeenCalledTimes(1);
});

test('while a payment is outstanding the app looks again until the window opens', async () => {
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  await mount();
  expect(shown()).toBeNull();
  settlements.mockResolvedValue([settlement('closed')]);
  windows.mockResolvedValue([window('a')]);
  await pass(signoffPollMs);
  expect(shown()).toBe('sheet a awaiting 360');
  await pass(signoffPollMs * 3);
  expect(windows).toHaveBeenCalledTimes(2);
});

test('the payment is read before the windows so a payment landing in between is not missed', async () => {
  const order: string[] = [];
  settlements.mockImplementation(async () => { order.push('payment'); return []; });
  windows.mockImplementation(async () => { order.push('windows'); return []; });
  await mount();
  expect(order).toEqual(['payment', 'windows']);
});

test('a failed look is tried again while a payment is outstanding', async () => {
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  windows.mockRejectedValueOnce(new Error('offline'));
  await mount();
  windows.mockResolvedValue([window('a')]);
  await pass(signoffPollMs);
  expect(shown()).toBe('sheet a awaiting 360');
});

test.each([
  ['neither read answers', true, true],
  ['only the payment read fails', true, false],
  ['only the window read fails', false, true],
])('when %s on the first look the app tries again until it knows', async (_label, paymentFails, windowFails) => {
  if (paymentFails) settlements.mockRejectedValueOnce(new Error('offline'));
  if (windowFails) windows.mockRejectedValueOnce(new Error('offline'));
  settlements.mockResolvedValue([settlement('closed')]);
  await mount();
  expect(shown()).toBeNull();
  windows.mockResolvedValue([window('a')]);
  await pass(signoffPollMs);
  expect(shown()).toBe('sheet a awaiting 360');
  await pass(signoffPollMs * 10);
  expect(windows).toHaveBeenCalledTimes(2);
});

test('looking again slows down while the reads keep failing', async () => {
  settlements.mockRejectedValue(new Error('offline'));
  windows.mockRejectedValue(new Error('offline'));
  await mount();
  await pass(signoffPollMs * 15);
  expect(windows).toHaveBeenCalledTimes(5);
  await pass(signoffRetryCapMs);
  expect(windows).toHaveBeenCalledTimes(6);
  await pass(signoffRetryCapMs);
  expect(windows).toHaveBeenCalledTimes(7);
});

test('nothing is asked while the app is in the background', async () => {
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  await mount();
  await appBecomes('background');
  await pass(signoffPollMs * 5);
  expect(windows).toHaveBeenCalledTimes(1);
});

test('accepting the work looks at once, for jobs the deposit already covers', async () => {
  await mount();
  windows.mockResolvedValue([window('a')]);
  await emit({ type: 'work-accepted' });
  expect(shown()).toBe('sheet a awaiting 360');
});

test('a closed sheet stays closed until the app is opened again', async () => {
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  windows.mockResolvedValue([window('a')]);
  await mount();
  await press('leave');
  await pass(signoffPollMs * 2);
  expect(shown()).toBeNull();
  await appBecomes('inactive');
  await appBecomes('active');
  expect(shown()).toBeNull();
  await appBecomes('background');
  await appBecomes('active');
  expect(shown()).toBe('sheet a awaiting 360');
});

test('tapping the Kael notice brings a closed sheet back', async () => {
  windows.mockResolvedValue([window('a')]);
  await mount();
  await press('leave');
  expect(shown()).toBeNull();
  await emit({ type: 'open-requested', requestId: 'request-a' });
  expect(shown()).toBe('sheet a awaiting 360');
});

test('tapping a notice that is too late explains that the time is over', async () => {
  windows.mockResolvedValue([window('a', { state: 'expired' })]);
  await mount();
  await emit({ type: 'open-requested', requestId: 'request-a' });
  expect(shown()).toMatch(/^sheet a expired /);
});

test('tapping the notice of a signed job opens nothing', async () => {
  windows.mockResolvedValue([window('a', { state: 'signed' })]);
  await mount();
  await emit({ type: 'open-requested', requestId: 'request-a' });
  expect(shown()).toBeNull();
});

test('a newer window does not replace the one being signed and follows once it closes', async () => {
  settlements.mockResolvedValue([settlement('awaiting_balance')]);
  windows.mockResolvedValue([window('a')]);
  await mount();
  windows.mockResolvedValue([window('b'), window('a')]);
  await pass(signoffPollMs);
  expect(shown()).toMatch(/^sheet a awaiting /);
  await press('leave');
  expect(shown()).toBe('sheet b awaiting 360');
});

test('a window signed elsewhere is shown as signed', async () => {
  windows.mockResolvedValue([window('a')]);
  await mount();
  windows.mockResolvedValue([window('a', { state: 'signed' })]);
  await emit({ type: 'work-accepted' });
  expect(shown()).toMatch(/^sheet a signed /);
});

test('signing sends the strokes for the job on screen', async () => {
  windows.mockResolvedValue([window('a')]);
  await mount();
  await press('sign');
  expect(sign).toHaveBeenCalledWith('customer-a', 'a', [[[1, 1], [50, 50]]], expect.any(AbortSignal));
  expect(shown()).toMatch(/^sheet a signed /);
});

test('a signature refused as late is shown as expired', async () => {
  windows.mockResolvedValue([window('a')]);
  sign.mockRejectedValue(new WorkflowError('expired'));
  await mount();
  await press('sign');
  expect(shown()).toMatch(/^sheet a expired /);
  expect(mockFailed).not.toHaveBeenCalled();
});

test('a lost reply after the server saved the signature counts as signed', async () => {
  windows.mockResolvedValue([window('a')]);
  sign.mockRejectedValue(new Error('connection lost'));
  await mount();
  windows.mockResolvedValue([window('a', { state: 'signed' })]);
  await press('sign');
  expect(shown()).toMatch(/^sheet a signed /);
  expect(mockFailed).not.toHaveBeenCalled();
});

test('a save that really failed is handed back so it can be retried', async () => {
  windows.mockResolvedValue([window('a')]);
  sign.mockRejectedValue(new Error('connection lost'));
  await mount();
  await press('sign');
  expect(shown()).toMatch(/^sheet a awaiting /);
  expect(mockFailed).toHaveBeenCalledTimes(1);
});

test('an answer that arrives after signing out shows nothing', async () => {
  let answer: (value: CustomerJobSignoff[]) => void = () => undefined;
  windows.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  const view = await mount();
  session('guest', 'anonymous', null);
  await view.rerender(<JobSignoffHost/>);
  await act(async () => { answer([window('a')]); });
  expect(shown()).toBeNull();
  expect(windows.mock.calls[0]?.[1].aborted).toBe(true);
});
