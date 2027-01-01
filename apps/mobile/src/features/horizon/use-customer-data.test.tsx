import { act, render, renderHook, waitFor } from '@testing-library/react-native';

import {
  WorkflowError, markNotificationsRead, readAccountPhone, readCustomerActivity, readCustomerProfile, readCustomerSettings, readDispatchSummaries, readJobWorkerCards, readNotifications, readPinnedRequestIds,
  readCustomerBookingHolds, readCustomerBookingStatus, readCustomerSettlementStatus, readQuotes, readRequestPhotos, readRequests, readSavedWorkers, type DispatchSummary,
} from '@/features/shared';

import { SectionCacheGuard, forgetCustomerData, requestSummaries } from './customer-cache';
import { useCustomerData } from './use-customer-data';

jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));
let mockUserId: string | null = 'customer-1';
jest.mock('@/features/access', () => ({ useAccess: () => ({ userId: mockUserId }) }));
jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  markNotificationsRead: jest.fn(),
  readRequests: jest.fn(),
  readQuotes: jest.fn(),
  readCustomerActivity: jest.fn(),
  readPinnedRequestIds: jest.fn(),
  readNotifications: jest.fn(),
  readCustomerProfile: jest.fn(),
  readSavedWorkers: jest.fn(),
  readCustomerSettings: jest.fn(),
  readAccountPhone: jest.fn(),
  readJobWorkerCards: jest.fn(),
  readRequestPhotos: jest.fn(),
  readDispatchSummaries: jest.fn(),
  readCustomerBookingHolds: jest.fn(),
  readCustomerBookingStatus: jest.fn(),
  readCustomerSettlementStatus: jest.fn(),
}));

const start = new Date('2026-11-13T10:00:00.000Z');

function summary(overrides: Partial<DispatchSummary> = {}): DispatchSummary {
  return {
    requestId: 'r1', state: 'recovering', openInvites: 0, earliestExpiry: null, rounds: 1, canRetry: false, canCancel: true, canReclassify: false,
    nextRetryAt: null, retriesLeft: 2, lastOutcome: null, canReassign: false, reassignAt: null, jobStage: null, canEscalate: false, escalateAt: null,
    escalatedAt: null, escalationStatus: null, escalationResolution: null, ...overrides,
  } as DispatchSummary;
}

beforeEach(() => {
  jest.clearAllMocks();
  forgetCustomerData();
  mockUserId = 'customer-1';
  jest.useFakeTimers();
  jest.setSystemTime(start);
  jest.mocked(readRequests).mockResolvedValue([{ id: 'r1' }] as never);
  jest.mocked(readCustomerBookingHolds).mockResolvedValue([]);
  jest.mocked(readCustomerBookingStatus).mockResolvedValue([]);
  jest.mocked(readCustomerSettlementStatus).mockResolvedValue([]);
  jest.mocked(readQuotes).mockResolvedValue([] as never);
  jest.mocked(readCustomerActivity).mockResolvedValue({ jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } as never);
  jest.mocked(readPinnedRequestIds).mockResolvedValue([] as never);
  jest.mocked(readNotifications).mockResolvedValue([] as never);
  jest.mocked(readCustomerProfile).mockResolvedValue(null as never);
  jest.mocked(readSavedWorkers).mockResolvedValue([] as never);
  jest.mocked(readCustomerSettings).mockResolvedValue(null as never);
  jest.mocked(readAccountPhone).mockResolvedValue('' as never);
  jest.mocked(readJobWorkerCards).mockResolvedValue([] as never);
  jest.mocked(readRequestPhotos).mockResolvedValue(new Map() as never);
});

afterEach(() => {
  jest.useRealTimers();
});

test('booking and settlement read failures do not hide the other customer data', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readCustomerBookingStatus).mockRejectedValue(new Error('booking unavailable'));
  jest.mocked(readCustomerSettlementStatus).mockRejectedValue(new Error('settlement unavailable'));
  const { result } = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.data.requests).toHaveLength(1);
  expect(result.current.data.bookingStatusUnavailable).toBe(true);
  expect(result.current.data.settlementStatusUnavailable).toBe(true);
  expect(result.current.data.bookings).toBeUndefined();
  expect(result.current.data.settlements).toBeUndefined();
});

test('notifications load without waiting for requests, profile or payment reads', async () => {
  jest.mocked(readRequests).mockImplementation(() => new Promise(() => undefined));
  const { result } = await renderHook(() => useCustomerData('customer-1', 'notifications'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(readNotifications).toHaveBeenCalledWith('customer-1', expect.any(AbortSignal));
  expect(readRequests).not.toHaveBeenCalled();
  expect(readCustomerProfile).not.toHaveBeenCalled();
  expect(readCustomerSettlementStatus).not.toHaveBeenCalled();
});

test('a stalled request detail read retains the verified request list', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readQuotes).mockImplementation(() => new Promise(() => undefined));
  const view = await renderHook(() => useCustomerData('customer-1', 'requests'));
  await waitFor(() => expect(view.result.current.data.requestDetailsPending).toBe(true));
  expect(view.result.current.data.requests).toHaveLength(1);
  expect(view.result.current.data.requestDetailsUnavailable).toBeUndefined();
  await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
  expect(view.result.current.data.requestDetailsUnavailable).toBe(true);
  expect(view.result.current.status).toBe('error');
  await view.unmount();
});

test('reloading after an action keeps the page that is already open until the new details arrive', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readQuotes).mockResolvedValue([]);
  const { result } = await renderHook(() => useCustomerData('customer-1', 'requests'));
  await waitFor(() => expect(result.current.data.requestDetailsPending).toBeFalsy());
  const seen: (boolean | undefined)[] = [];
  let answer: (quotes: never[]) => void = () => undefined;
  jest.mocked(readQuotes).mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  jest.mocked(readRequests).mockClear();
  await act(async () => result.current.refresh());
  await waitFor(() => expect(readRequests).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  seen.push(result.current.data.requestDetailsPending);
  await act(async () => answer([]));
  expect(seen).toEqual([undefined]);
  jest.mocked(readQuotes).mockRejectedValue(new Error('offline'));
  await act(async () => result.current.refresh());
  await waitFor(() => expect(result.current.data.requestDetailsUnavailable).toBe(true));
});

test('a failed detail read preserves the request list and exposes a retry state', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readQuotes).mockRejectedValue(new Error('offline'));
  const { result } = await renderHook(() => useCustomerData('customer-1', 'requests'));
  await waitFor(() => expect(result.current.data.requestDetailsUnavailable).toBe(true));
  expect(result.current.data.requests).toHaveLength(1);
  expect(result.current.data.requestDetailsPending).toBe(false);
  expect(result.current.status).toBe('error');
});

test('request details do not wait on unrelated profile, notification or settings reads', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readCustomerProfile).mockImplementation(() => new Promise(() => undefined));
  const { result } = await renderHook(() => useCustomerData('customer-1', 'requests'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.data.requests).toHaveLength(1);
  expect(readCustomerProfile).not.toHaveBeenCalled();
  expect(readNotifications).not.toHaveBeenCalled();
  expect(readCustomerSettings).not.toHaveBeenCalled();
});

test('changing section does not reuse stale data from the previous section', async () => {
  let finish: (value: Awaited<ReturnType<typeof readSavedWorkers>>) => void = () => undefined;
  jest.mocked(readSavedWorkers).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  let section: 'saved' | 'notifications' = 'saved';
  const view = await renderHook(() => useCustomerData('customer-1', section));
  section = 'notifications';
  await view.rerender(undefined);
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  await act(async () => { finish([]); });
  expect(view.result.current.data.notifications).toEqual([]);
  expect(view.result.current.status).toBe('ready');
  expect(readRequests).not.toHaveBeenCalled();
});

test('the dispatch summary is read again once a retry deadline passes so the control can open', async () => {
  jest.mocked(readDispatchSummaries)
    .mockResolvedValueOnce([summary({ nextRetryAt: '2026-11-13T10:05:00.000Z' })])
    .mockResolvedValue([summary({ canRetry: true })]);
  const { result } = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.data.dispatch.get('r1')?.canRetry).toBe(false);
  expect(readDispatchSummaries).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(4 * 60 * 1000); });
  expect(readDispatchSummaries).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(61 * 1000); });
  await waitFor(() => expect(result.current.data.dispatch.get('r1')?.canRetry).toBe(true));
  expect(readDispatchSummaries).toHaveBeenCalledTimes(2);
});

test('a deadline already in the past schedules no refresh', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([summary({ nextRetryAt: '2026-11-13T09:00:00.000Z' })]);
  const { result } = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => { await jest.advanceTimersByTimeAsync(10 * 60 * 1000); });
  expect(readDispatchSummaries).toHaveBeenCalledTimes(1);
});

test('an expiring Worker hold refreshes Customer status without manual reload', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readCustomerBookingHolds)
    .mockResolvedValueOnce([{
      id: 'hold-1', request_id: 'r1', quote_id: 'quote-1', quote_version: 1, worker_id: 'worker-1',
      scope: 'Sửa vòi', amount_minor: 300000, currency: 'VND', expires_at: '2026-11-13T10:02:00.000Z',
    }])
    .mockResolvedValue([]);
  const { result } = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.data.holds).toHaveLength(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(121000); });
  await waitFor(() => expect(readCustomerBookingHolds).toHaveBeenCalledTimes(2));
  expect(result.current.data.holds).toBeUndefined();
});

test('an expiring booking phase refreshes Customer status at its hold deadline', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  const booking = {
    request_id: 'r1', hold_id: 'hold-1', hold_state: 'held', quote_version: 1, amount_minor: 300000, currency: 'VND',
    hold_expires_at: '2026-11-13T10:02:00.000Z', intent_id: null, intent_status: null, deposit_minor: null, consented_at: null,
    collected_minor: 0, refund_requested_minor: 0, refund_succeeded_minor: 0, phase: 'awaiting_deposit_terms',
    payment_failure_count: 0, last_payment_failure_at: null,
  };
  jest.mocked(readCustomerBookingStatus)
    .mockResolvedValueOnce([booking] as never)
    .mockResolvedValue([{ ...booking, hold_state: 'expired', phase: 'hold_expired' }] as never);
  const { result } = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.data.bookings?.[0]?.phase).toBe('awaiting_deposit_terms');
  await act(async () => { await jest.advanceTimersByTimeAsync(121000); });
  await waitFor(() => expect(readCustomerBookingStatus).toHaveBeenCalledTimes(2));
  expect(result.current.data.bookings?.[0]?.phase).toBe('hold_expired');
});

const never = () => new Promise<never>(() => undefined);
const unread = [{ id: 'n1', read_at: null }] as never;

async function openAndLeave(scope: 'all' | 'notifications') {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  const view = await renderHook(() => useCustomerData('customer-1', scope));
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  await view.unmount();
}

test('a section opens at once from data the previous screen loaded, then shows the fresh read', async () => {
  jest.mocked(readAccountPhone).mockResolvedValue('+84912345678');
  await openAndLeave('all');
  let finish: (value: string) => void = () => undefined;
  jest.mocked(readAccountPhone).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { result } = await renderHook(() => useCustomerData('customer-1', 'settings'));
  expect(result.current.loaded).toBe(true);
  expect(result.current.data.phone).toBe('+84912345678');
  await act(async () => { finish('+84987654321'); });
  await waitFor(() => expect(result.current.data.phone).toBe('+84987654321'));
});

test('the first menu can open real request cards before unrelated account data is ready', async () => {
  jest.mocked(readDispatchSummaries).mockResolvedValue([]);
  jest.mocked(readAccountPhone).mockImplementationOnce(never);
  const view = await renderHook(() => useCustomerData('customer-1'));
  await waitFor(() => expect(view.result.current.requestsReady).toBe(true));
  expect(view.result.current.loaded).toBe(false);
  expect(requestSummaries('customer-1')?.get('r1')?.stage).toBe('waiting');
  expect(jest.mocked(readRequests)).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('remembered requests stay unverified and remembered quotes are never offered before a fresh read', async () => {
  await openAndLeave('all');
  jest.mocked(readRequests).mockImplementation(never);
  const requests = await renderHook(() => useCustomerData('customer-1', 'requests'));
  expect(requests.result.current.data.requests).toHaveLength(1);
  expect(requests.result.current.data.requestDetailsPending).toBe(true);
  expect(requestSummaries('customer-1')?.get('r1')).toMatchObject({ stage: 'waiting', step: 0 });
  expect(requestSummaries('customer-1')?.get('r1')).not.toHaveProperty('dispatch');
  expect(requestSummaries('customer-2')).toBeUndefined();
  const quotes = await renderHook(() => useCustomerData('customer-1', 'quotes'));
  expect(quotes.result.current.loaded).toBe(false);
});

test('remembered data is dropped for another account, after sign-out and when access is denied', async () => {
  jest.mocked(readNotifications).mockResolvedValue(unread);
  await openAndLeave('notifications');
  jest.mocked(readNotifications).mockImplementation(never);
  const other = await renderHook(() => useCustomerData('customer-2', 'notifications'));
  expect(other.result.current.loaded).toBe(false);
  jest.mocked(readNotifications).mockRejectedValue(new WorkflowError('forbidden'));
  const denied = await renderHook(() => useCustomerData('customer-1', 'notifications'));
  await waitFor(() => expect(denied.result.current.status).toBe('error'));
  expect(denied.result.current.loaded).toBe(false);
  expect(denied.result.current.data.notifications).toEqual([]);
  await denied.unmount();
  jest.mocked(readNotifications).mockResolvedValue(unread);
  const guard = await render(<SectionCacheGuard />);
  await openAndLeave('notifications');
  mockUserId = null;
  await guard.rerender(<SectionCacheGuard />);
  jest.mocked(readNotifications).mockImplementation(never);
  const returned = await renderHook(() => useCustomerData('customer-1', 'notifications'));
  expect(returned.result.current.loaded).toBe(false);
});

test('a read that started before a change was saved cannot undo it', async () => {
  jest.mocked(readNotifications).mockResolvedValue(unread);
  await openAndLeave('notifications');
  let finishRead: (value: never) => void = () => undefined;
  let finishWrite: () => void = () => undefined;
  jest.mocked(readNotifications).mockImplementation(() => new Promise(resolve => { finishRead = resolve; }));
  jest.mocked(markNotificationsRead).mockImplementation(() => new Promise(resolve => { finishWrite = () => resolve(undefined as never); }));
  const { result } = await renderHook(() => useCustomerData('customer-1', 'notifications'));
  await act(async () => { void result.current.markRead(['n1']); });
  await act(async () => { finishRead(unread); });
  expect(result.current.data.notifications[0]?.read_at).not.toBeNull();
  jest.mocked(readNotifications).mockResolvedValue([{ id: 'n1', read_at: 'server' }] as never);
  await act(async () => { finishWrite(); });
  await waitFor(() => expect(result.current.data.notifications[0]?.read_at).toBe('server'));
});
