import type { AsyncStringStorage } from '@/lib/chunked-storage';

import { createOnboardingLocalStore, onboardingAccountCapacity, onboardingStorageKey } from './onboarding-local-store';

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

const done = { state: 'done', outcome: 'completed', at: '2026-11-14T08:00:00.000Z' } as const;
const client = 'client.welcome@1';
const worker = 'worker.welcome@1';

describe('onboarding local store', () => {
  test('keeps each account entry apart', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    await store.write('user-a', client, done);
    await store.write('user-b', client, { state: 'progress', step: 2 });
    expect(await store.read('user-a', client)).toEqual(done);
    expect(await store.read('user-b', client)).toEqual({ state: 'progress', step: 2 });
    expect(await store.read('user-c', client)).toBeNull();
  });

  test('keeps each role and each tour version of one account apart', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    await store.write('user-a', client, done);
    await store.write('user-a', worker, { state: 'progress', step: 1 });
    expect(await store.read('user-a', client)).toEqual(done);
    expect(await store.read('user-a', worker)).toEqual({ state: 'progress', step: 1 });
    expect(await store.read('user-a', 'client.welcome@2')).toBeNull();
    expect(await store.read('user-a', 'client.quotes@1')).toBeNull();
  });

  test('overwrites an entry for the same account and guide', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    await store.write('user-a', client, { state: 'progress', step: 1 });
    await store.write('user-a', client, done);
    expect(await store.read('user-a', client)).toEqual(done);
  });

  test('persists across store instances over the same storage', async () => {
    const { storage } = memoryStorage();
    await createOnboardingLocalStore(storage).write('user-a', client, done);
    expect(await createOnboardingLocalStore(storage).read('user-a', client)).toEqual(done);
  });

  test('keeps every write when several are issued at once', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    await Promise.all([store.write('user-a', client, done), store.write('user-a', worker, { state: 'existing' }), store.write('user-c', client, { state: 'progress', step: 1 })]);
    expect(await store.read('user-a', client)).toEqual(done);
    expect(await store.read('user-a', worker)).toEqual({ state: 'existing' });
    expect(await store.read('user-c', client)).toEqual({ state: 'progress', step: 1 });
  });

  test('evicts the oldest account once capacity is exceeded', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    for (let index = 0; index <= onboardingAccountCapacity; index += 1) await store.write(`user-${index}`, client, { state: 'existing' });
    expect(await store.read('user-0', client)).toBeNull();
    expect(await store.read('user-1', client)).toEqual({ state: 'existing' });
    expect(await store.read(`user-${onboardingAccountCapacity}`, client)).toEqual({ state: 'existing' });
  });

  test('a rewritten account becomes the newest and survives eviction', async () => {
    const store = createOnboardingLocalStore(memoryStorage().storage);
    for (let index = 0; index < onboardingAccountCapacity; index += 1) await store.write(`user-${index}`, client, { state: 'existing' });
    await store.write('user-0', client, done);
    await store.write('user-new', client, { state: 'existing' });
    expect(await store.read('user-0', client)).toEqual(done);
    expect(await store.read('user-1', client)).toBeNull();
  });

  test.each([
    ['unparseable text', 'not json'],
    ['a non-object', JSON.stringify('x')],
    ['a missing accounts map', JSON.stringify({ v: 2 })],
    ['a non-object accounts map', JSON.stringify({ v: 2, accounts: 3 })],
  ])('reads nothing from %s', async (_name, raw) => {
    const store = createOnboardingLocalStore(memoryStorage({ [onboardingStorageKey]: raw }).storage);
    expect(await store.read('user-a', client)).toBeNull();
    expect(await store.readLegacy('user-a')).toBeNull();
  });

  test('reads a record written before roles existed as the legacy entry only', async () => {
    const raw = JSON.stringify({ v: 1, accounts: { 'user-a': done, 'user-b': { state: 'existing' }, 'user-c': { state: 'progress', step: 2 } } });
    const store = createOnboardingLocalStore(memoryStorage({ [onboardingStorageKey]: raw }).storage);
    expect(await store.readLegacy('user-a')).toEqual(done);
    expect(await store.readLegacy('user-b')).toEqual({ state: 'existing' });
    expect(await store.readLegacy('user-c')).toEqual({ state: 'progress', step: 2 });
    expect(await store.read('user-a', client)).toBeNull();
    expect(await store.read('user-a', worker)).toBeNull();
  });

  test('keeps the legacy entry when a role guide is written beside it', async () => {
    const raw = JSON.stringify({ v: 1, accounts: { 'user-a': done } });
    const { data, storage } = memoryStorage({ [onboardingStorageKey]: raw });
    const store = createOnboardingLocalStore(storage);
    await store.write('user-a', worker, { state: 'progress', step: 1 });
    expect(await store.readLegacy('user-a')).toEqual(done);
    expect(await store.read('user-a', worker)).toEqual({ state: 'progress', step: 1 });
    expect(JSON.parse(data.get(onboardingStorageKey) ?? '{}')).toMatchObject({ v: 2 });
  });

  test('drops malformed entries and guide keys and keeps the valid ones', async () => {
    const raw = JSON.stringify({
      v: 2,
      accounts: {
        'user-a': { legacy: null, guides: { [client]: { state: 'existing' }, 'client.welcome@0': { state: 'existing' }, 'admin.welcome@1': { state: 'existing' }, [worker]: { state: 'progress', step: -3 } } },
        'user-b': 7,
      },
    });
    const store = createOnboardingLocalStore(memoryStorage({ [onboardingStorageKey]: raw }).storage);
    expect(await store.read('user-a', client)).toEqual({ state: 'existing' });
    expect(await store.read('user-a', worker)).toBeNull();
    expect(await store.read('user-a', 'client.welcome@0')).toBeNull();
    expect(await store.read('user-a', 'admin.welcome@1')).toBeNull();
    expect(await store.read('user-b', client)).toBeNull();
  });

  test('treats a failing read as an empty store', async () => {
    const storage: AsyncStringStorage = {
      getItem: async () => { throw new Error('storage offline'); },
      setItem: async () => undefined,
      removeItem: async () => undefined,
    };
    expect(await createOnboardingLocalStore(storage).read('user-a', client)).toBeNull();
    expect(await createOnboardingLocalStore(storage).readLegacy('user-a')).toBeNull();
  });

  test('surfaces a failing write and stays usable afterwards', async () => {
    const { data } = memoryStorage();
    let failing = true;
    const storage: AsyncStringStorage = {
      getItem: async key => data.get(key) ?? null,
      setItem: async (key, value) => {
        if (failing) throw new Error('disk full');
        data.set(key, value);
      },
      removeItem: async () => undefined,
    };
    const store = createOnboardingLocalStore(storage);
    await expect(store.write('user-a', client, done)).rejects.toThrow('disk full');
    failing = false;
    await store.write('user-a', client, done);
    expect(await store.read('user-a', client)).toEqual(done);
  });

  test('a write never replaces records it could not read', async () => {
    const { data } = memoryStorage({ [onboardingStorageKey]: JSON.stringify({ v: 2, accounts: { 'user-a': { legacy: null, guides: { [client]: done } } } }) });
    let reading = false;
    const storage: AsyncStringStorage = {
      getItem: async key => {
        if (reading) throw new Error('storage offline');
        return data.get(key) ?? null;
      },
      setItem: async (key, value) => { data.set(key, value); },
      removeItem: async () => undefined,
    };
    const store = createOnboardingLocalStore(storage);
    reading = true;
    await expect(store.write('user-b', client, done)).rejects.toThrow('storage offline');
    reading = false;
    expect(await store.read('user-a', client)).toEqual(done);
    expect(await store.read('user-b', client)).toBeNull();
  });

  test('honours a custom storage key', async () => {
    const { data, storage } = memoryStorage();
    await createOnboardingLocalStore(storage, 'custom.key').write('user-a', client, done);
    expect([...data.keys()]).toEqual(['custom.key']);
  });
});
