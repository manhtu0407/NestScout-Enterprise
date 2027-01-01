import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AuthSessionError, WorkflowError, acceptQuote, cancelRequest, consentToServiceDeposit, prepareServiceDeposit, readCustomerBookingStatus, readCustomerSettlementStatus, readDepositTerms, clearKaelHistory, markNotificationsRead, readAccountPhone, readCustomerActivity, readCustomerProfile, readCustomerSettings, readDispatchSummaries, readJobWorkerCards,
  readAvatarSource, readCustomerBookingHolds, readNotifications, readPinnedRequestIds, readQuotes, readRequestPhotos, readRequests, readSavedWorkers, rejectQuote, removeAvatar, escalateJob, requestReassignment, retryDispatchRequest, setRequestService,
  reviewJobWorker, saveCustomerProfile, uploadAvatar,
  saveCustomerSettings, saveWorker, setRequestPinned, unsaveWorker,
  type CustomerActivity, type CustomerBookingHold, type CustomerBookingStatus, type CustomerSettlementStatus, type DepositTerms, type CustomerNotification, type CustomerProfile, type CustomerSettings, type DispatchServiceId, type DispatchSummary, type JobReview, type JobWorkerCard, type MediaFile, type RetryResult,
  type SavedWorkerRecord, type ServiceQuote, type ServiceRequest, type StorageSource, type StoredCustomerProfile,
} from '@/features/shared';

import { forgetCustomerData, recallCustomerData, rememberCustomerData } from './customer-cache';
import { announceProfileChange } from './profile-changes';

export type CustomerDataStatus = 'idle' | 'loading' | 'ready' | 'error';

export type CustomerData = {
  requests: readonly ServiceRequest[];
  holds?: readonly CustomerBookingHold[];
  bookings?: readonly CustomerBookingStatus[];
  settlements?: readonly CustomerSettlementStatus[];
  bookingStatusUnavailable?: boolean;
  settlementStatusUnavailable?: boolean;
  requestDetailsPending?: boolean;
  requestDetailsUnavailable?: boolean;
  quotes: readonly ServiceQuote[];
  activity: CustomerActivity;
  pinnedIds: ReadonlySet<string>;
  notifications: readonly CustomerNotification[];
  profile: StoredCustomerProfile | null;
  avatar: StorageSource | null;
  photos: ReadonlyMap<string, readonly StorageSource[]>;
  savedWorkers: readonly SavedWorkerRecord[];
  settings: CustomerSettings | null;
  phone: string;
  jobWorkers: readonly JobWorkerCard[];
  dispatch: ReadonlyMap<string, DispatchSummary>;
};

const emptyActivity: CustomerActivity = { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] };

const emptyData: CustomerData = { requests: [], quotes: [], activity: emptyActivity, pinnedIds: new Set(), notifications: [], profile: null, avatar: null, photos: new Map(), savedWorkers: [], settings: null, phone: '', jobWorkers: [], dispatch: new Map() };

export type CustomerDataController = {
  data: CustomerData;
  status: CustomerDataStatus;
  loaded: boolean;
  requestsReady?: boolean;
  refresh: () => void;
  togglePin: (requestId: string) => Promise<void>;
  decideQuote: (quote: { id: string; version: number }, decision: 'accepted' | 'rejected') => Promise<void>;
  markRead: (ids: readonly string[]) => Promise<void>;
  saveProfile: (profile: CustomerProfile) => Promise<void>;
  removeSavedWorker: (profileId: string) => Promise<void>;
  saveSettings: (settings: CustomerSettings) => Promise<void>;
  clearChatHistory: () => Promise<void>;
  changeAvatar: (file: MediaFile) => Promise<void>;
  clearAvatar: () => Promise<void>;
  setWorkerSaved: (profileId: string, saved: boolean) => Promise<void>;
  reviewJob: (jobId: string, review: JobReview) => Promise<void>;
  retryDispatch: (requestId: string) => Promise<RetryResult>;
  reassignRequest: (requestId: string) => Promise<void>;
  escalateRequest: (requestId: string) => Promise<void>;
  classifyRequest: (requestId: string, serviceId: DispatchServiceId) => Promise<void>;
  cancelServiceRequest: (requestId: string) => Promise<void>;
  prepareDeposit: (holdId: string) => Promise<string>;
  loadDepositTerms: (intentId: string) => Promise<DepositTerms>;
  consentDeposit: (intentId: string, termsHash: string) => Promise<void>;
};

async function loadAll(userId: string, signal: AbortSignal, onListReady: (data: CustomerData) => void): Promise<CustomerData> {
  const [list, pinned, notifications, profile, savedWorkers, settings, phone] = await Promise.all([
    loadRequestList(userId, signal, readRequests(userId, signal)).then(data => {
      onListReady(data);
      return data;
    }),
    readPinnedRequestIds(userId, signal),
    readNotifications(userId, signal),
    readCustomerProfile(userId, signal),
    readSavedWorkers(userId, signal),
    readCustomerSettings(userId, signal),
    readAccountPhone(userId, signal),
  ]);
  const avatar = profile && profile.avatar_path ? await readAvatarSource(userId, profile.avatar_path, profile.updated_at, signal) : null;
  return { ...list, pinnedIds: new Set(pinned), notifications, profile, avatar, savedWorkers, settings, phone };
}

export type CustomerDataScope = 'all' | 'requests' | 'quotes' | 'saved' | 'notifications' | 'settings' | 'help';

async function loadScope(userId: string, scope: CustomerDataScope, signal: AbortSignal, onRequests: (requests: readonly ServiceRequest[]) => void, onListReady: (data: CustomerData) => void): Promise<CustomerData> {
  if (scope === 'all') return loadAll(userId, signal, onListReady);
  if (scope === 'help') return emptyData;
  if (scope === 'saved') return { ...emptyData, savedWorkers: await readSavedWorkers(userId, signal) };
  if (scope === 'notifications') return { ...emptyData, notifications: await readNotifications(userId, signal) };
  if (scope === 'settings') {
    const [profile, settings, phone] = await Promise.all([readCustomerProfile(userId, signal), readCustomerSettings(userId, signal), readAccountPhone(userId, signal)]);
    const avatar = profile && profile.avatar_path ? await readAvatarSource(userId, profile.avatar_path, profile.updated_at, signal) : null;
    return { ...emptyData, profile, settings, phone, avatar };
  }
  const listed = readRequests(userId, signal);
  if (scope === 'quotes') {
    const [requests, quotes] = await Promise.all([listed, readQuotes(userId, signal)]);
    return { ...emptyData, requests, quotes };
  }
  return loadRequestList(userId, signal, listed, onRequests);
}

async function loadRequestList(userId: string, signal: AbortSignal, listed: ReturnType<typeof readRequests>, onRequests?: (requests: readonly ServiceRequest[]) => void): Promise<CustomerData> {
  const details = Promise.all([
    readQuotes(userId, signal), listed.then(items => readCustomerActivity(userId, items.map(request => request.id), signal)), readJobWorkerCards(userId, signal),
    readRequestPhotos(userId, signal), listed.then(items => readDispatchSummaries(userId, items.map(request => request.id), signal)), readCustomerBookingHolds(userId, signal),
    readCustomerBookingStatus(userId, signal).then(value => ({ ok: true as const, value }), () => ({ ok: false as const })),
    readCustomerSettlementStatus(userId, signal).then(value => ({ ok: true as const, value }), () => ({ ok: false as const })),
  ]);
  details.catch(() => undefined);
  const requests = await listed;
  onRequests?.(requests);
  const [quotes, activity, jobWorkers, photos, summaries, holds, bookings, settlements] = await details;
  return { ...emptyData, requests, quotes, activity, jobWorkers, photos, dispatch: new Map(summaries.map(item => [item.requestId, item])),
    ...(holds.length ? { holds } : {}), ...(bookings.ok ? { bookings: bookings.value } : { bookingStatusUnavailable: true }),
    ...(settlements.ok ? { settlements: settlements.value } : { settlementStatusUnavailable: true }) };
}

const dispatchRefreshSlackMs = 1000;
const maxTimerMs = 2 ** 31 - 1;

function nextDispatchDeadline(dispatch: ReadonlyMap<string, DispatchSummary>, now: number): number | null {
  let earliest: number | null = null;
  for (const summary of dispatch.values()) {
    for (const value of [summary.earliestExpiry, summary.nextRetryAt, summary.reassignAt, summary.escalateAt]) {
      const at = value === null ? Number.NaN : Date.parse(value);
      if (Number.isFinite(at) && at > now && (earliest === null || at < earliest)) earliest = at;
    }
  }
  return earliest;
}

type Snapshot = { owner: string | null; scope: CustomerDataScope; data: CustomerData; loaded: boolean; seeded?: boolean };

const emptySnapshot: Snapshot = { owner: null, scope: 'all', data: emptyData, loaded: false };

function seedSnapshot(owner: string, scope: CustomerDataScope): Snapshot | null {
  const recalled = recallCustomerData(owner, scope);
  if (recalled === null) return null;
  return { owner, scope, data: { ...emptyData, ...recalled, ...(scope === 'requests' ? { requestDetailsPending: true } : {}) }, loaded: true, seeded: true };
}

function detailsKnown({ loaded, data }: Snapshot): boolean {
  return loaded && !data.requestDetailsPending && !data.requestDetailsUnavailable;
}

function isDenied(error: unknown): boolean {
  return error instanceof AuthSessionError || (error instanceof WorkflowError && error.failure === 'forbidden');
}

export function useCustomerData(userId: string | null, scope: CustomerDataScope = 'all'): CustomerDataController {
  const [preparedFor, setPreparedFor] = useState<string | null>(null);
  if (preparedFor !== null && preparedFor !== userId) setPreparedFor(null);
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const mounted = useRef(true);
  const profileOrigin = useRef({}).current;
  const writes = useRef({ started: 0, pending: 0, reload: false });
  const remembered = useRef<Snapshot | null>(null);
  const matches = snapshot.owner === userId && snapshot.scope === scope;
  const seed = userId === null || matches ? null : seedSnapshot(userId, scope);
  if (seed !== null) setSnapshot(seed);
  const current = matches ? snapshot : seed ?? emptySnapshot;
  const data = current.data;
  const failureKey = `${userId}:${scope}`;
  const status: CustomerDataStatus = userId === null ? 'idle' : failedFor === failureKey ? 'error' : current.loaded ? 'ready' : 'loading';

  const patch = useCallback((update: (value: CustomerData) => CustomerData) => {
    setSnapshot(previous => (previous.owner === userId && previous.scope === scope ? { ...previous, data: update(previous.data) } : previous));
  }, [userId, scope]);

  const refresh = useCallback(() => {
    setFailedFor(null);
    setReloadKey(key => key + 1);
  }, []);

  const trackWrite = useCallback(async (write: Promise<void>) => {
    const state = writes.current;
    state.started += 1;
    state.pending += 1;
    let saved = false;
    try {
      await write;
      saved = true;
    } finally {
      if (!saved || !mounted.current) forgetCustomerData();
      state.pending -= 1;
      if (state.pending === 0 && state.reload) {
        state.reload = false;
        refresh();
      }
    }
  }, [refresh]);

  useEffect(() => {
    if (snapshot.owner === null || snapshot.owner !== userId || !snapshot.loaded || snapshot.seeded) return;
    const previous = remembered.current;
    rememberCustomerData(snapshot.owner, snapshot.scope, snapshot.data, previous?.owner === snapshot.owner && previous.scope === snapshot.scope ? previous.data : null);
    remembered.current = snapshot;
  }, [snapshot, userId]);

  useEffect(() => {
    mounted.current = true;
    if (userId === null) return undefined;
    const controller = new AbortController();
    const state = writes.current;
    const startedWrites = state.started;
    const timeout = scope === 'requests' ? setTimeout(() => {
      controller.abort();
      setFailedFor(failureKey);
      setSnapshot(previous => previous.owner === userId && previous.scope === scope && previous.loaded
        ? { ...previous, data: { ...previous.data, requestDetailsPending: false, requestDetailsUnavailable: true } } : previous);
    }, 20_000) : undefined;
    loadScope(userId, scope, controller.signal, requests => {
      if (!controller.signal.aborted) setSnapshot(previous => previous.owner === userId && previous.scope === scope && detailsKnown(previous) ? previous
        : { owner: userId, scope, data: { ...emptyData, requests, requestDetailsPending: true }, loaded: true });
    }, list => {
      if (controller.signal.aborted || state.started !== startedWrites || remembered.current?.owner === userId) return;
      rememberCustomerData(userId, 'requests', list, null);
      setPreparedFor(userId);
    }).then(
      next => {
        clearTimeout(timeout);
        if (controller.signal.aborted) return;
        if (state.started !== startedWrites) {
          if (state.pending > 0) state.reload = true;
          else refresh();
          return;
        }
        setSnapshot({ owner: userId, scope, data: next, loaded: true });
        setFailedFor(null);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) {
          controller.abort();
          setFailedFor(failureKey);
          if (isDenied(error)) {
            setPreparedFor(null);
            forgetCustomerData();
            setSnapshot(previous => previous.seeded ? { ...emptySnapshot, owner: userId, scope } : previous);
          }
          setSnapshot(previous => previous.owner === userId && previous.scope === scope && (previous.data.requestDetailsPending || (scope === 'requests' && detailsKnown(previous)))
            ? { ...previous, data: { ...previous.data, requestDetailsPending: false, requestDetailsUnavailable: true } } : previous);
        }
      },
    );
    return () => {
      mounted.current = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [userId, scope, failureKey, reloadKey, refresh]);

  useEffect(() => {
    const now = Date.now();
    const dispatchDeadline = nextDispatchDeadline(data.dispatch, now);
    const openPhases: readonly string[] = ['awaiting_deposit_terms', 'awaiting_consent', 'awaiting_payment'];
    const holdExpiries = [
      ...(data.holds ?? []).map(hold => Date.parse(hold.expires_at)),
      ...(data.bookings ?? []).filter(booking => openPhases.includes(booking.phase)).map(booking => Date.parse(booking.hold_expires_at)),
    ].filter(time => Number.isFinite(time) && time > now);
    const holdDeadline = holdExpiries.length > 0 ? Math.min(...holdExpiries) : null;
    const deadline = dispatchDeadline === null ? holdDeadline
      : holdDeadline === null ? dispatchDeadline : Math.min(dispatchDeadline, holdDeadline);
    if (deadline === null) return undefined;
    const timer = setTimeout(refresh, Math.min(Math.max(deadline - Date.now(), 0) + dispatchRefreshSlackMs, maxTimerMs));
    return () => clearTimeout(timer);
  }, [data.dispatch, data.holds, data.bookings, refresh]);

  const requireOwner = useCallback((): string => {
    if (userId === null) throw new WorkflowError('forbidden');
    return userId;
  }, [userId]);

  const togglePin = useCallback(async (requestId: string) => {
    const id = requireOwner();
    const pinned = !data.pinnedIds.has(requestId);
    const apply = (value: boolean) => patch(previous => {
      const next = new Set(previous.pinnedIds);
      if (value) next.add(requestId);
      else next.delete(requestId);
      return { ...previous, pinnedIds: next };
    });
    apply(pinned);
    try {
      await setRequestPinned(id, requestId, pinned, new AbortController().signal);
    } catch (error) {
      if (mounted.current) apply(!pinned);
      throw error;
    }
  }, [data.pinnedIds, patch, requireOwner]);

  const decideQuote = useCallback(async (quote: { id: string; version: number }, decision: 'accepted' | 'rejected') => {
    const id = requireOwner();
    const signal = new AbortController().signal;
    try {
      if (decision === 'accepted') await acceptQuote(id, quote.id, quote.version, signal);
      else await rejectQuote(id, quote.id, quote.version, signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const markRead = useCallback(async (ids: readonly string[]) => {
    const id = requireOwner();
    const targets = new Set(ids);
    const readAt = new Date().toISOString();
    patch(previous => ({
      ...previous,
      notifications: previous.notifications.map(item => (targets.has(item.id) && item.read_at === null ? { ...item, read_at: readAt } : item)),
    }));
    try {
      await trackWrite(markNotificationsRead(id, ids, new AbortController().signal));
    } catch (error) {
      refresh();
      throw error;
    }
  }, [patch, refresh, requireOwner, trackWrite]);

  const saveProfile = useCallback(async (profile: CustomerProfile) => {
    const id = requireOwner();
    await trackWrite(saveCustomerProfile(id, profile, new AbortController().signal));
    announceProfileChange(id, profileOrigin);
    if (mounted.current) patch(previous => ({ ...previous, profile: { avatar_path: '', updated_at: new Date().toISOString(), ...previous.profile, ...profile } }));
  }, [patch, profileOrigin, requireOwner, trackWrite]);

  const removeSavedWorker = useCallback(async (profileId: string) => {
    const id = requireOwner();
    try {
      await unsaveWorker(id, profileId, new AbortController().signal);
    } finally {
      forgetCustomerData();
      refresh();
    }
  }, [refresh, requireOwner]);

  const changeAvatar = useCallback(async (file: MediaFile) => {
    const id = requireOwner();
    try {
      await uploadAvatar(id, file, new AbortController().signal);
    } finally {
      forgetCustomerData();
      announceProfileChange(id, profileOrigin);
      refresh();
    }
  }, [profileOrigin, refresh, requireOwner]);

  const clearAvatar = useCallback(async () => {
    const id = requireOwner();
    try {
      await removeAvatar(id, new AbortController().signal);
    } finally {
      forgetCustomerData();
      announceProfileChange(id, profileOrigin);
      refresh();
    }
  }, [profileOrigin, refresh, requireOwner]);

  const saveSettings = useCallback(async (settings: CustomerSettings) => {
    const id = requireOwner();
    const previous = data.settings;
    patch(value => ({ ...value, settings }));
    try {
      await trackWrite(saveCustomerSettings(id, settings, new AbortController().signal));
    } catch (error) {
      if (mounted.current) patch(value => ({ ...value, settings: previous }));
      throw error;
    }
  }, [data.settings, patch, requireOwner, trackWrite]);

  const clearChatHistory = useCallback(async () => {
    const id = requireOwner();
    await clearKaelHistory(id, 'client', new AbortController().signal);
  }, [requireOwner]);

  const setWorkerSaved = useCallback(async (profileId: string, saved: boolean) => {
    const id = requireOwner();
    const signal = new AbortController().signal;
    try {
      if (saved) await saveWorker(id, profileId, signal);
      else await unsaveWorker(id, profileId, signal);
    } finally {
      forgetCustomerData();
      refresh();
    }
  }, [refresh, requireOwner]);

  const reviewJob = useCallback(async (jobId: string, review: JobReview) => {
    const id = requireOwner();
    try {
      await reviewJobWorker(id, jobId, review, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const retryDispatch = useCallback(async (requestId: string) => {
    const id = requireOwner();
    try {
      return await retryDispatchRequest(id, requestId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const reassignRequest = useCallback(async (requestId: string) => {
    const id = requireOwner();
    try {
      await requestReassignment(id, requestId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const escalateRequest = useCallback(async (requestId: string) => {
    const id = requireOwner();
    try {
      await escalateJob(id, requestId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const classifyRequest = useCallback(async (requestId: string, serviceId: DispatchServiceId) => {
    const id = requireOwner();
    try {
      await setRequestService(id, requestId, serviceId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const cancelServiceRequest = useCallback(async (requestId: string) => {
    const id = requireOwner();
    try {
      await cancelRequest(id, requestId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const prepareDeposit = useCallback(async (holdId: string) => {
    const id = requireOwner();
    try {
      return await prepareServiceDeposit(id, holdId, new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  const loadDepositTerms = useCallback((intentId: string) => readDepositTerms(requireOwner(), intentId, new AbortController().signal), [requireOwner]);

  const consentDeposit = useCallback(async (intentId: string, termsHash: string) => {
    const id = requireOwner();
    try {
      await consentToServiceDeposit(id, intentId, termsHash, randomUUID(), new AbortController().signal);
    } finally {
      refresh();
    }
  }, [refresh, requireOwner]);

  return {
    data, status, loaded: current.loaded, requestsReady: userId !== null && preparedFor === userId, refresh, togglePin, decideQuote, markRead, saveProfile, removeSavedWorker, saveSettings, clearChatHistory, changeAvatar, clearAvatar, setWorkerSaved, reviewJob, retryDispatch, reassignRequest, escalateRequest, classifyRequest, cancelServiceRequest, prepareDeposit, loadDepositTerms, consentDeposit,
  };
}
