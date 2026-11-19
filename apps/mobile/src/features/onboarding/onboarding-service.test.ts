import type { AsyncStringStorage } from '@/lib/chunked-storage';

import { createOnboardingLocalStore, onboardingStorageKey, type OnboardingLocalStore } from './onboarding-local-store';
import { baselineKey, type GuideRef, type OnboardingMark, type OnboardingMarks } from './onboarding-record';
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

const clientWelcome: GuideRef = { role: 'client', id: 'welcome', version: 1, gated: true };
const workerWelcome: GuideRef = { role: 'worker', id: 'welcome', version: 1, gated: true };
const clientQuotes: GuideRef = { role: 'client', id: 'quotes', version: 1, gated: true };
const clientWelcomeV2: GuideRef = { ...clientWelcome, version: 2 };
const clientJourney: GuideRef = { role: 'client', id: 'journey', version: 1, gated: false };

const mark: OnboardingMark = { outcome: 'completed', at: '2026-11-01T00:00:00.000Z' };
const clientWelcomeKey = 'client.welcome@1';
const workerWelcomeKey = 'worker.welcome@1';
const clientQuotesKey = 'client.quotes@1';
const clientBaseline = baselineKey('client');
const workerBaseline = baselineKey('worker');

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

describe('onboarding service decisions for a genuinely new account', () => {
  test('shows the welcome tour from the first step and records that the role is new', async () => {
    const { service, local, remote } = setup();
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 0 });
    expect(remote.freshMarks).toHaveBeenCalledWith('user-a');
    expect(remote.hasHistory).toHaveBeenCalledWith('user-a', 'client', live);
    expect(await local.read('user-a', clientBaseline)).toEqual({ state: 'done', outcome: 'completed', at: stamp.toISOString() });
    expect(remote.writeMark).toHaveBeenCalledWith('user-a', clientBaseline, { outcome: 'completed', at: stamp.toISOString() });
  });

  test('a contextual guide is shown on first encounter to a new account', async () => {
    const { service } = setup();
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
  });

  test('a new account stays new after it starts using the app, so later guides still appear', async () => {
    const { service, remote } = setup();
    await service.evaluate('user-a', clientWelcome, live);
    remote.hasHistory.mockResolvedValue(true);
    remote.hasHistory.mockClear();
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('a non-gated guide never consults the role baseline', async () => {
    const { service, remote } = setup({ history: true });
    expect(await service.evaluate('user-a', clientJourney, live)).toEqual({ show: true, step: 0 });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });
});

describe('onboarding service decisions for an account that already used the role', () => {
  test('never shows a gated guide to an account with earlier history in that role, and remembers that', async () => {
    const { service, local, remote } = setup({ history: true });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientBaseline)).toEqual({ state: 'existing' });
    expect(remote.writeMark).toHaveBeenCalledWith('user-a', clientBaseline, { outcome: 'skipped', at: stamp.toISOString() });
    remote.hasHistory.mockClear();
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('an existing role also suppresses every contextual guide of that role', async () => {
    const { service } = setup({ history: true });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
  });

  test('a baseline the server already holds as existing is trusted and cached', async () => {
    const { service, local, remote } = setup({ marks: { legacy: null, guides: { [clientBaseline]: { outcome: 'skipped', at: mark.at } } } });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientBaseline)).toEqual({ state: 'existing' });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('a baseline the server already holds as new is trusted even when history has appeared since', async () => {
    const { service, remote } = setup({ history: true, marks: { legacy: null, guides: { [clientBaseline]: { outcome: 'completed', at: mark.at } } } });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: true, step: 0 });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });
});

describe('onboarding service decisions for the guide itself', () => {
  test('never shows a guide whose server record says it was seen, and caches that locally', async () => {
    const { service, local } = setup({ marks: { legacy: null, guides: { [clientQuotesKey]: mark } } });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientQuotesKey)).toEqual({ state: 'done', outcome: 'completed', at: mark.at });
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

  test('resumes an interrupted guide at the saved step', async () => {
    const { service, local } = setup();
    await local.write('user-a', clientWelcomeKey, { state: 'progress', step: 2 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 2 });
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

  test('fails closed when the history lookup fails and records nothing', async () => {
    const { service, local, remote } = setup();
    remote.hasHistory.mockRejectedValue(new Error('offline'));
    await expect(service.evaluate('user-a', clientWelcome, live)).rejects.toThrow('offline');
    expect(await local.read('user-a', clientBaseline)).toBeNull();
    expect(remote.writeMark).not.toHaveBeenCalled();
  });

  test('stays hidden and records nothing when the check is aborted before it finishes', async () => {
    const { service, local, remote } = setup();
    const controller = new AbortController();
    remote.hasHistory.mockImplementation(async () => {
      controller.abort();
      return false;
    });
    expect(await service.evaluate('user-a', clientWelcome, controller.signal)).toEqual({ show: false });
    expect(await local.read('user-a', clientBaseline)).toBeNull();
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

describe('onboarding service roles and versions', () => {
  test('finishing one role leaves the other role of the same account untouched', async () => {
    const { service } = setup();
    await service.conclude('user-a', clientWelcome, 'completed');
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: true, step: 0 });
  });

  test('history in one role does not suppress the guides of the other role', async () => {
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

  test('a new tour version is shown again to a new account that finished the old one', async () => {
    const { service } = setup();
    await service.evaluate('user-a', clientWelcome, live);
    await service.conclude('user-a', clientWelcome, 'completed');
    expect(await service.evaluate('user-a', clientWelcomeV2, live)).toEqual({ show: true, step: 0 });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('a new tour version is never shown to an account that already used the role', async () => {
    const { service } = setup({ history: true });
    await service.evaluate('user-a', clientWelcome, live);
    expect(await service.evaluate('user-a', clientWelcomeV2, live)).toEqual({ show: false });
  });
});

describe('onboarding service legacy records', () => {
  async function legacyService(raw: unknown, options: RemoteOptions = {}) {
    const storage = memoryStorage();
    await storage.setItem(onboardingStorageKey, JSON.stringify({ v: 1, accounts: { 'user-a': raw } }));
    const local = createOnboardingLocalStore(storage);
    const remote = fakeRemote(options);
    return { local, remote, service: createOnboardingService(local, remote, () => stamp) };
  }

  test.each([
    ['completed on this device', { state: 'done', outcome: 'completed', at: mark.at }],
    ['skipped on this device', { state: 'done', outcome: 'skipped', at: mark.at }],
    ['seen as an existing account on this device', { state: 'existing' }],
  ])('a legacy tour %s suppresses the customer welcome tour and every customer screen guide', async (_name, raw) => {
    const { service, local, remote } = await legacyService(raw);
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientWelcomeV2, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientBaseline)).toEqual({ state: 'existing' });
    expect(remote.hasHistory).not.toHaveBeenCalled();
  });

  test('a legacy server record on a new device suppresses the customer guides too and is remembered', async () => {
    const { service, local } = setup({ marks: { legacy: mark, guides: {} } });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
    expect(await service.evaluate('user-a', clientQuotes, live)).toEqual({ show: false });
    expect(await local.read('user-a', clientBaseline)).toEqual({ state: 'existing' });
  });

  test('a skipped legacy server record suppresses the customer guides', async () => {
    const { service } = setup({ marks: { legacy: { outcome: 'skipped', at: mark.at }, guides: {} } });
    expect(await service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('a legacy record is not read as completion of the service pro role', async () => {
    const { service, remote } = await legacyService({ state: 'done', outcome: 'completed', at: mark.at });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: true, step: 0 });
    expect(remote.hasHistory).toHaveBeenCalledWith('user-a', 'worker', live);
  });

  test('a legacy account that already used the service pro role is not interrupted there either', async () => {
    const { service } = await legacyService({ state: 'done', outcome: 'completed', at: mark.at }, { history: true });
    expect(await service.evaluate('user-a', workerWelcome, live)).toEqual({ show: false });
  });

  test('a legacy account whose service pro history cannot be read sees nothing', async () => {
    const { service, remote } = await legacyService({ state: 'done', outcome: 'completed', at: mark.at });
    remote.hasHistory.mockRejectedValue(new Error('offline'));
    await expect(service.evaluate('user-a', workerWelcome, live)).rejects.toThrow('offline');
  });

  test('a legacy tour interrupted part-way is ambiguous, so history decides', async () => {
    const fresh = await legacyService({ state: 'progress', step: 2 });
    expect(await fresh.service.evaluate('user-a', clientWelcome, live)).toEqual({ show: true, step: 0 });
    const used = await legacyService({ state: 'progress', step: 2 }, { history: true });
    expect(await used.service.evaluate('user-a', clientWelcome, live)).toEqual({ show: false });
  });

  test('a legacy record never hides a different account', async () => {
    const { service } = await legacyService({ state: 'done', outcome: 'completed', at: mark.at });
    expect(await service.evaluate('user-b', clientWelcome, live)).toEqual({ show: true, step: 0 });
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

  test('worker baseline keys never collide with customer baseline keys', () => {
    expect(clientBaseline).not.toBe(workerBaseline);
  });
});

describe('onboarding service baseline synchronisation', () => {
  test('a baseline stored only on this device is sent again on the next evaluation', async () => {
    const { local, remote, service } = setup();
    await local.write('u1', clientBaseline, { state: 'done', outcome: 'completed', at: stamp.toISOString() });
    await service.evaluate('u1', clientWelcome, live);
    await settle();
    expect(remote.writeMark).toHaveBeenCalledWith('u1', clientBaseline, { outcome: 'completed', at: stamp.toISOString() });
  });

  test('an existing-account baseline is also sent again', async () => {
    const { local, remote, service } = setup();
    await local.write('u1', clientBaseline, { state: 'existing' });
    await service.evaluate('u1', clientQuotes, live);
    await settle();
    expect(remote.writeMark).toHaveBeenCalledWith('u1', clientBaseline, { outcome: 'skipped', at: stamp.toISOString() });
  });

  test('a baseline already stored remotely is not written again', async () => {
    const guides = { [clientBaseline]: mark };
    const { local, remote, service } = setup({ cached: { legacy: null, guides } });
    await local.write('u1', clientBaseline, { state: 'done', outcome: 'completed', at: mark.at });
    await service.evaluate('u1', clientWelcome, live);
    await settle();
    expect(remote.writeMark).not.toHaveBeenCalled();
  });
});
