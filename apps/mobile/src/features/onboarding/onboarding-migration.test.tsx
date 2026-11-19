import { act, renderHook } from '@testing-library/react-native';

import type { AsyncStringStorage } from '@/lib/chunked-storage';

import { createOnboardingLocalStore, onboardingStorageKey } from './onboarding-local-store';
import { contextualGuides, welcomeGuides } from './onboarding-guides';
import { createSupabaseOnboardingRemote } from './onboarding-remote';
import { createOnboardingService } from './onboarding-service';
import { useOnboarding } from './use-onboarding';

type SupabaseClient = Parameters<typeof createSupabaseOnboardingRemote>[0];

const at = '2026-10-01T08:00:00.000Z';
const live = new AbortController().signal;
const stamp = new Date('2026-11-19T08:00:00.000Z');
const legacyMetadata = { onboarding: { v: 1, outcome: 'completed', at } };
const legacySkippedMetadata = { onboarding: { v: 1, outcome: 'skipped', at } };
const legacyLocal = (entry: unknown, userId = 'user-a') => JSON.stringify({ v: 1, accounts: { [userId]: entry } });

type Server = {
  metadata: Map<string, Record<string, unknown>>;
  history: Map<string, { client: boolean; worker: boolean; workerWork?: boolean }>;
  offline: boolean;
  signedIn: string;
};

function newServer(): Server {
  return { metadata: new Map(), history: new Map(), offline: false, signedIn: 'user-a' };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: AsyncStringStorage = {
    getItem: async key => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async key => {
      data.delete(key);
    },
  };
  return { data, storage };
}

function appOn(server: Server, storage: AsyncStringStorage) {
  const userNow = () => ({ id: server.signedIn, user_metadata: server.metadata.get(server.signedIn) ?? {} });
  const auth = {
    getSession: async () => ({ data: { session: { user: userNow() } }, error: null }),
    getUser: async () => (server.offline ? { data: {}, error: new Error('offline') } : { data: { user: userNow() }, error: null }),
    updateUser: async ({ data }: { data: Record<string, unknown> }) => {
      if (server.offline) return { data: {}, error: new Error('offline') };
      server.metadata.set(server.signedIn, { ...(server.metadata.get(server.signedIn) ?? {}), ...data });
      return { data: { user: userNow() }, error: null };
    },
  };
  const request = async (userId: string, path: string) => {
    if (server.offline) throw new Error('offline');
    const history = server.history.get(userId) ?? { client: false, worker: false };
    const clientMode = path.includes('mode=eq.client') || path.startsWith('service_requests');
    const found = path.startsWith('rpc/') ? history.workerWork === true : clientMode ? history.client : history.worker;
    return { ok: true, status: 200, json: async () => (found ? [{ id: 'x' }] : []) } as Response;
  };
  const remote = createSupabaseOnboardingRemote({ auth } as unknown as SupabaseClient, request as never);
  return createOnboardingService(createOnboardingLocalStore(storage), remote, () => stamp);
}

const welcomeClient = welcomeGuides.client;
const welcomeWorker = welcomeGuides.worker;
const quotes = contextualGuides.quotes.ref;
const offers = contextualGuides.offers.ref;
const jobs = contextualGuides.jobs.ref;

describe('fresh accounts', () => {
  test('see the customer welcome tour and each screen guide once, in order of use', async () => {
    const { storage } = memoryStorage();
    const service = appOn(newServer(), storage);
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: true, step: 0 });
    await service.conclude('user-a', welcomeClient, 'completed');
    expect(await service.evaluate('user-a', quotes, live)).toEqual({ show: true, step: 0 });
    await service.conclude('user-a', quotes, 'skipped');
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', quotes, live)).toEqual({ show: false });
  });

  test('keep their screen guides after they send their first request', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    await service.conclude('user-a', welcomeClient, 'completed');
    server.history.set('user-a', { client: true, worker: false });
    expect(await service.evaluate('user-a', quotes, live)).toEqual({ show: true, step: 0 });
  });

  test('are not shown anything while the server cannot be reached, and are shown once it can', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    server.offline = true;
    await expect(service.evaluate('user-a', welcomeClient, live)).rejects.toThrow();
    await expect(service.evaluate('user-a', quotes, live)).rejects.toThrow();
    server.offline = false;
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: true, step: 0 });
  });
});

describe('legacy accounts', () => {
  test.each([
    ['completed the old tour on this device', legacyLocal({ state: 'done', outcome: 'completed', at }), {}],
    ['skipped the old tour on this device', legacyLocal({ state: 'done', outcome: 'skipped', at }), {}],
    ['were recognised as existing users on this device', legacyLocal({ state: 'existing' }), {}],
    ['completed the old tour on another device', undefined, legacyMetadata],
    ['skipped the old tour on another device', undefined, legacySkippedMetadata],
  ])('who %s are not interrupted by the customer tour or any customer screen guide', async (_name, localRaw, metadata) => {
    const server = newServer();
    server.metadata.set('user-a', metadata);
    const { storage } = memoryStorage(localRaw === undefined ? {} : { [onboardingStorageKey]: localRaw });
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', quotes, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', contextualGuides.requests.ref, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', contextualGuides.saved.ref, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', contextualGuides.notifications.ref, live)).toEqual({ show: false });
  });

  test('stay uninterrupted after the app restarts and after a logout and login', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    const { storage } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    expect(await appOn(server, storage).evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    const restarted = appOn(server, storage);
    expect(await restarted.evaluate('user-a', quotes, live)).toEqual({ show: false });
    server.signedIn = 'user-b';
    expect(await restarted.evaluate('user-b', welcomeClient, live)).toEqual({ show: true, step: 0 });
    server.signedIn = 'user-a';
    expect(await restarted.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await appOn(server, memoryStorage().storage).evaluate('user-a', quotes, live)).toEqual({ show: false });
  });

  test('migrate their old record into the new format without losing it', async () => {
    const server = newServer();
    server.metadata.set('user-a', { ...legacyMetadata, display_name: 'An' });
    const { storage, data } = memoryStorage();
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    expect(server.metadata.get('user-a')).toMatchObject({ display_name: 'An', onboarding: legacyMetadata.onboarding });
    const stored = JSON.parse(data.get(onboardingStorageKey) ?? '{}');
    expect(stored.v).toBe(2);
    expect(stored.accounts['user-a'].guides['client.baseline@1']).toEqual({ state: 'existing' });
  });

  test('are shown the service pro tour when they activate that role for the first time', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    const { storage } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: true, step: 0 });
    expect(await service.evaluate('user-a', offers, live)).toEqual({ show: true, step: 0 });
  });

  test('are not interrupted in a service pro role they already used', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    server.history.set('user-a', { client: true, worker: true });
    const { storage } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', offers, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', jobs, live)).toEqual({ show: false });
  });

  test('are not interrupted in the service pro role when only job or offer records prove earlier use', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    server.history.set('user-a', { client: true, worker: false, workerWork: true });
    const { storage } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', offers, live)).toEqual({ show: false });
  });

  test('a genuinely new service pro with no conversation, offer or job still gets the role tour', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: true, step: 0 });
  });

  test('a failed worker history lookup is not remembered and a later attempt still shows the tour to a new service pro', async () => {
    const server = newServer();
    const { storage, data } = memoryStorage();
    const service = appOn(server, storage);
    server.offline = true;
    await expect(service.evaluate('user-a', welcomeWorker, live)).rejects.toThrow();
    expect([...data.values()].join('')).not.toContain('worker.baseline');
    expect(server.metadata.get('user-a')).toBeUndefined();
    server.offline = false;
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: true, step: 0 });
  });

  test('a failed worker history lookup never marks an established service pro as new either', async () => {
    const server = newServer();
    server.history.set('user-a', { client: false, worker: false, workerWork: true });
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    server.offline = true;
    await expect(service.evaluate('user-a', welcomeWorker, live)).rejects.toThrow();
    server.offline = false;
    expect(await service.evaluate('user-a', welcomeWorker, live)).toEqual({ show: false });
  });

  test('are shown nothing for the service pro role when its first-time status cannot be established', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    const { storage } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    const service = appOn(server, storage);
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    server.offline = true;
    await expect(service.evaluate('user-a', welcomeWorker, live)).rejects.toThrow();
    await expect(service.evaluate('user-a', offers, live)).rejects.toThrow();
  });

  test('without a legacy record but with earlier history are not interrupted either', async () => {
    const server = newServer();
    server.history.set('user-a', { client: true, worker: false });
    const service = appOn(server, memoryStorage().storage);
    expect(await service.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', quotes, live)).toEqual({ show: false });
  });
});

describe('role switching, logout and login, and restart', () => {
  test('the two roles of one account are completed independently and survive a restart', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const first = appOn(server, storage);
    await first.evaluate('user-a', welcomeClient, live);
    await first.conclude('user-a', welcomeClient, 'completed');
    expect(await first.evaluate('user-a', welcomeWorker, live)).toEqual({ show: true, step: 0 });
    await first.progress('user-a', welcomeWorker, 2);
    const restarted = appOn(server, storage);
    expect(await restarted.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await restarted.evaluate('user-a', welcomeWorker, live)).toEqual({ show: true, step: 2 });
    await restarted.conclude('user-a', welcomeWorker, 'skipped');
    expect(await appOn(server, storage).evaluate('user-a', welcomeWorker, live)).toEqual({ show: false });
    expect(await appOn(server, storage).evaluate('user-a', offers, live)).toEqual({ show: true, step: 0 });
  });

  test('another account on the same device starts fresh and the first account is unaffected', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    await service.conclude('user-a', welcomeClient, 'completed');
    server.signedIn = 'user-b';
    expect(await service.evaluate('user-b', welcomeClient, live)).toEqual({ show: true, step: 0 });
    await service.conclude('user-b', welcomeClient, 'skipped');
    server.signedIn = 'user-a';
    expect(await appOn(server, storage).evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await appOn(server, storage).evaluate('user-a', quotes, live)).toEqual({ show: true, step: 0 });
  });

  test('a completion made on one device is honoured on a fresh install through the account record', async () => {
    const server = newServer();
    const phone = appOn(server, memoryStorage().storage);
    await phone.evaluate('user-a', welcomeClient, live);
    await phone.conclude('user-a', welcomeClient, 'completed');
    await phone.conclude('user-a', quotes, 'skipped');
    const reinstalled = appOn(server, memoryStorage().storage);
    expect(await reinstalled.evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
    expect(await reinstalled.evaluate('user-a', quotes, live)).toEqual({ show: false });
    expect(await reinstalled.evaluate('user-a', contextualGuides.requests.ref, live)).toEqual({ show: true, step: 0 });
  });

  test('a signed-out device never reuses the previous account state for a new account', async () => {
    const server = newServer();
    const { storage } = memoryStorage();
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    await service.conclude('user-a', welcomeClient, 'completed');
    server.signedIn = 'user-c';
    expect(await appOn(server, storage).evaluate('user-c', welcomeClient, live)).toEqual({ show: true, step: 0 });
  });
});

describe('manual replay', () => {
  test('never changes a stored completion record, locally or on the account', async () => {
    const server = newServer();
    const { storage, data } = memoryStorage();
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    await service.conclude('user-a', welcomeClient, 'completed');
    const localBefore = data.get(onboardingStorageKey);
    const remoteBefore = JSON.stringify(server.metadata.get('user-a'));

    const { result } = await renderHook(() => useOnboarding('user-a', welcomeClient, service));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.requestReplay(); });
    expect(result.current).toMatchObject({ status: 'eligible', replay: true, step: 0 });
    await act(async () => { result.current.begin(); });
    await act(async () => { result.current.go(3); });
    await act(async () => { result.current.conclude('skipped'); });
    await act(async () => { await Promise.resolve(); });

    expect(data.get(onboardingStorageKey)).toBe(localBefore);
    expect(JSON.stringify(server.metadata.get('user-a'))).toBe(remoteBefore);
    expect(await appOn(server, storage).evaluate('user-a', welcomeClient, live)).toEqual({ show: false });
  });

  test('is still available to a legacy account and leaves its legacy record intact', async () => {
    const server = newServer();
    server.metadata.set('user-a', legacyMetadata);
    const { storage, data } = memoryStorage({ [onboardingStorageKey]: legacyLocal({ state: 'done', outcome: 'completed', at }) });
    const service = appOn(server, storage);
    await service.evaluate('user-a', welcomeClient, live);
    const localBefore = data.get(onboardingStorageKey);
    const remoteBefore = JSON.stringify(server.metadata.get('user-a'));

    const { result } = await renderHook(() => useOnboarding('user-a', welcomeClient, service));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.status).toBe('off');
    await act(async () => { result.current.requestReplay(); });
    expect(result.current).toMatchObject({ status: 'eligible', replay: true });
    await act(async () => { result.current.begin(); });
    await act(async () => { result.current.conclude('completed'); });
    await act(async () => { await Promise.resolve(); });

    expect(data.get(onboardingStorageKey)).toBe(localBefore);
    expect(JSON.stringify(server.metadata.get('user-a'))).toBe(remoteBefore);
    expect(server.metadata.get('user-a')).toMatchObject({ onboarding: legacyMetadata.onboarding });
  });
});
