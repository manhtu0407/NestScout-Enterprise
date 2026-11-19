import type { AsyncStringStorage } from '@/lib/chunked-storage';

import { createOnboardingLocalStore, onboardingStorageKey, type OnboardingLocalStore } from './onboarding-local-store';
import type { GuideRef, OnboardingMark, OnboardingMarks } from './onboarding-record';
import type { OnboardingRemote } from './onboarding-remote';
import { createOnboardingService, OnboardingPersistError } from './onboarding-service';

function memoryStorage() {
  const data = new Map<string, string>();
  const storage: AsyncStringStorage = {
    getItem: async key => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async key => {
      data.delete(key);
    },
  };
  return storage;
}

const clientWelcome: GuideRef = { role: 'client', id: 'welcome', version: 1, inheritsLegacy: true, skipsExisting: true };
const workerWelcome: GuideRef = { role: 'worker', id: 'welcome', version: 1, inheritsLegacy: true, skipsExisting: true };
const clientQuotes: GuideRef = { role: 'client', id: 'quotes', version: 1, inheritsLegacy: false, skipsExisting: false };
const clientWelcomeV2: GuideRef = { ...clientWelcome, version: 2 };

const mark: OnboardingMark = { outcome: 'completed', at: '2026-11-01T00:00:00.000Z' };
const clientWelcomeKey = 'client.welcome@1';
const workerWelcomeKey = 'worker.welcome@1';
const clientQuotesKey = 'client.quotes@1';

type RemoteOptions = { marks?: OnboardingMarks; cached?: OnboardingMarks; history?: boolean };

const emptyMarks: OnboardingMarks = { legacy: null, guides: {} };

function fakeRemote(options: RemoteOptions = {}) {
  const remote = {
    cachedMarks: jest.fn(async () => options.cached ?? emptyMarks),
    freshMarks: jest.fn(async () => options.marks ?? emptyMarks),
    writeMark: jest.fn(async () => undefined),
    hasHistory: jest.fn(async (_userId: string, _role: string, _signal: AbortSignal) => options.history ?? false),
  };
  return remote satisfies OnboardingRemote;
}

const live = new AbortController().signal;
const stamp = new Date('2026-11-14T08:30:00.000Z');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function setup(options: RemoteOptions = {}) {
  const local = createOnboardingLocalStore(memoryStorage());
  const remote = fakeRemote(options);
  return { local, remote, service: createOnboardingService(local, remote, () => stamp) };
}

const brokenLocal: OnboardingLocalStore = {
  read: async () => null,
  readLegacy: async () => null,
  write: async () => {
    throw new Error('disk full');
  },
};

describe('onboarding service decisions', () => {
  test('shows the welcome tour from the first step to a genuinely new account', async () => {
    const { service, remote } = setup();
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 0 });
    expect(remote.freshMarks).toHaveBeenCalledWith('user-a');
    expect(remote.hasHistory).toHaveBeenCalledWith('user-a', 'client', live);
  });

  test('never shows a welcome tour to an account with earlier history in that role, and remembers that', async () => {
    const { service, local, remote } = setup({ history: true });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientWelcomeKey)).toEqual({ state: 'existing' });
    remote.hasHistory.mockClear();
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('a contextual guide ignores earlier history and is shown on first encounter', async () => {
    const { service, remote } = setup({ history: true });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('never shows a guide whose server record says it was seen, and caches that locally', async () => {
    const { service, local, remote } = setup({ marks: { legacy: null, guides: { [clientQuotesKey]: mark } } });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientQuotesKey)).toEqual({ state: 'done', outcome: 'completed', at: mark.at });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('does not ask the server again once the device knows the guide was seen', async () => {
    const { service, local, remote } = setup({ cached: { legacy: null, guides: { [clientWelcomeKey]: mark } } });
    await local.write('user-a', clientWelcomeKey, { state: 'done', outcome: 'skipped', at: mark.at });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(remote.freshMarks).not.toHaveBeenCalled();
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('re-sends a device-only completion to the server when the account has no record yet', async () => {
    const { service, local, remote } = setup();
    await local.write('user-a', clientWelcomeKey, { state: 'done', outcome: 'skipped', at: mark.at });
    await service.evaluate('user-a', clientWelcome, live);
    await settle();
    expect(remote.writeMark).toHaveBeenCalledWith('user-a', clientWelcomeKey, { outcome: 'skipped', at: mark.at });
  });

  test('leaves the server alone when it already holds the record', async () => {
    const { service, local, remote } = setup({ cached: { legacy: null, guides: { [clientWelcomeKey]: mark } } });
    await local.write('user-a', clientWelcomeKey, { state: 'done', outcome: 'completed', at: mark.at });
    await service.evaluate('user-a', clientWelcome, live);
    await settle();
    expect(remote.writeMark).not.toHaveBeenCalled();
  });

  test('a failing background re-send does not change the decision', async () => {
    const { service, local, remote } = setup();
    remote.cachedMarks.mockRejectedValue(new Error('offline'));
    await local.write('user-a', clientWelcomeKey, { state: 'done', outcome: 'completed', at: mark.at });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('resumes an interrupted guide at the saved step without a history lookup', async () => {
    const { service, local, remote } = setup();
    await local.write('user-a', clientWelcomeKey, { state: 'progress', step: 2 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 2 });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('a server record beats a saved step from another device', async () => {
    const { service, local } = setup({ marks: { legacy: null, guides: { [clientWelcomeKey]: mark } } });
    await local.write('user-a', clientWelcomeKey, { state: 'progress', step: 1 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('fails closed when the server record cannot be read', async () => {
    const { service, remote } = setup();
    remote.freshMarks.mockRejectedValue(new Error('offline'));
    await expect(service.evaluate('user-a', clientWelcome, live)).rejects.toThrow('offline');
  });

  test('fails closed when the history lookup fails', async () => {
    const { service, remote } = setup();
    remote.hasHistory.mockRejectedValue(new Error('offline'));
    await expect(service.evaluate('user-a', clientWelcome, live)).rejects.toThrow('offline');
  });

  test('stays hidden when the check is aborted before it finishes', async () => {
    const { service, remote } = setup();
    const controller = new AbortController();
    remote.hasHistory.mockImplementation(async () => {
      controller.abort();
      return false;
    });
    expect(await service.evaluate('user-a', clientWelcome, controller.signal)).toEqual({ show: false });
  });

  test('stays hidden when aborted while the server record is being read', async () => {
    const { service, remote } = setup();
    const controller = new AbortController();
    remote.freshMarks.mockImplementation(async () => {
      controller.abort();
      return emptyMarks;
    });
    expect(await service.evaluate('user-a', clientQuotes, controller.signal)).toEqual({ show: false });
  });

  test('judges every account on its own', async () => {
    const { service } = setup();
    await service.conclude('user-a', clientWelcome, 'skipped');
    expect(await service.evaluate('user-b', clientWelcome, live)).toEqual({ show: true, step: 0 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });
});

describe('onboarding service roles, versions and legacy records', () => {
  test('finishing one role leaves the other role of the same account untouched', async () => {
    const { service } = setup();
    await service.conclude('user-a', clientWelcome, 'completed');
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: true, step: 0 });
  });

  test('history in one role does not suppress the welcome tour of the other role', async () => {
    const { service, remote } = setup();
    remote.hasHistory.mockImplementation(async (_userId: string, role: string) => role === 'client');
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: true, step: 0 });
  });

  test('progress is kept per guide', async () => {
    const { service } = setup();
    await service.progress('user-a', clientWelcome, 3);
    await service.progress('user-a', clientQuotes, 1);
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 3 });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 1 });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: true, step: 0 });
  });

  test('a new tour version is shown again to an account that finished the old one', async () => {
    const { service } = setup();
    await service.conclude('user-a', clientWelcome, 'completed');
    expect(await service.evaluate('user-a', clientWelcomeV2, live)).toEqual({ show: true, step: 0 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('a legacy device record suppresses the welcome tour of both roles but no contextual guide', async () => {
    const storage = memoryStorage();
    await storage.setItem(onboardingStorageKey, JSON.stringify({ v: 1, accounts: { 'user-a': { state: 'done', outcome: 'completed', at: mark.at } } }));
    const service = createOnboardingService(createOnboardingLocalStore(storage), fakeRemote(), () => stamp);
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
  });

  test('a legacy server record suppresses the welcome tour of both roles but no contextual guide', async () => {
    const { service, local } = setup({ marks: { legacy: mark, guides: {} } });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
    expect(await local.read('user-a', workerWelcomeKey)).toEqual({ state: 'done', outcome: 'completed', at: mark.at });
  });

  test('a skipped legacy record also suppresses the welcome tour', async () => {
    const { service } = setup({ marks: { legacy: { outcome: 'skipped', at: mark.at }, guides: {} } });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: false });
  });
});

describe('onboarding service writes', () => {
  test('progress records the step on the device only', async () => {
    const { service, local, remote } = setup();
    await service.progress('user-a', clientWelcome, 3);
    expect(await local.read('user-a', clientWelcomeKey)).toEqual({ state: 'progress', step: 3 });
    expect(remote.writeMark).not.toHaveBeenCalled();
  });

  test('concluding stores the outcome on the device and on the account under the guide key', async () => {
    const { service, local, remote } = setup();
    await service.conclude('user-a', workerWelcome, 'skipped');
    expect(await local.read('user-a', workerWelcomeKey)).toEqual({ state: 'done', outcome: 'skipped', at: stamp.toISOString() });
    expect(remote.writeMark).toHaveBeenCalledWith('user-a', workerWelcomeKey, { outcome: 'skipped', at: stamp.toISOString() });
    expect(await local.read('user-a', clientWelcomeKey)).toBeNull();
  });

  test('concluding succeeds when only the account write fails, and the guide does not return', async () => {
    const { service, local, remote } = setup();
    remote.writeMark.mockRejectedValue(new Error('offline'));
    await expect(service.conclude('user-a', clientWelcome, 'completed')).resolves.toBeUndefined();
    expect(await local.read('user-a', clientWelcomeKey)).toMatchObject({ state: 'done', outcome: 'completed' });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('concluding succeeds when only the device write fails', async () => {
    const remote = fakeRemote();
    const service = createOnboardingService(brokenLocal, remote, () => stamp);
    await expect(service.conclude('user-a', clientWelcome, 'completed')).resolves.toBeUndefined();
    expect(remote.writeMark).toHaveBeenCalled();
  });

  test('concluding reports a failure only when nothing could be stored, yet the guide still does not return this session', async () => {
    const remote = fakeRemote();
    remote.writeMark.mockRejectedValue(new Error('offline'));
    const service = createOnboardingService(brokenLocal, remote, () => stamp);
    await expect(service.conclude('user-a', clientWelcome, 'completed')).rejects.toBeInstanceOf(OnboardingPersistError);
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('a session conclusion hides only the guide that was concluded', async () => {
    const remote = fakeRemote();
    remote.writeMark.mockRejectedValue(new Error('offline'));
    const service = createOnboardingService(brokenLocal, remote, () => stamp);
    await expect(service.conclude('user-a', clientWelcome, 'completed')).rejects.toBeInstanceOf(OnboardingPersistError);
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
    expect(await service.evaluate('user-b', clientWelcome, live)).toEqual({ show: true, step: 0 });
  });
});
