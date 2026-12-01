import { appUsageKey, createAppUsageClock, usageBeatMs } from './app-usage';

jest.mock('@/lib/device-storage', () => ({ deviceStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }));

function harness(seed?: string) {
  const values = new Map<string, string>();
  if (seed !== undefined) values.set(appUsageKey, seed);
  const storage = {
    getItem: jest.fn(async (key: string) => values.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { values.delete(key); }),
  };
  let time = 1_000_000;
  const clock = createAppUsageClock(storage, () => time);
  const pass = (ms: number) => { time += ms; };
  const run = (ms: number) => {
    for (let left = ms; left > 0; left -= usageBeatMs) {
      pass(Math.min(left, usageBeatMs));
      clock.beat();
    }
  };
  const saved = () => {
    const raw = values.get(appUsageKey);
    return raw === undefined ? null : JSON.parse(raw) as { userId: string; ms: number };
  };
  return { clock, storage, pass, run, saved };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('nothing is counted before anyone is signed in', () => {
  const { clock, run, storage } = harness();
  clock.setForeground(true);
  run(120_000);
  expect(clock.read()).toBeNull();
  expect(storage.setItem).not.toHaveBeenCalled();
});

test('only the time the app is in front is counted', async () => {
  const { clock, run, pass, saved } = harness();
  clock.setForeground(true);
  clock.setUser('u1');
  await settle();
  run(90_000);
  clock.setForeground(false);
  pass(3_600_000);
  clock.beat();
  clock.setForeground(true);
  run(30_000);
  expect(clock.read()).toBe(120_000);
  expect(saved()).toEqual({ userId: 'u1', ms: 120_000 });
});

test('time that passed while the device slept is not added in one jump', async () => {
  const { clock, run, pass } = harness();
  clock.setForeground(true);
  clock.setUser('u1');
  await settle();
  run(30_000);
  pass(8 * 3_600_000);
  clock.beat();
  expect(clock.read()).toBe(30_000 + usageBeatMs * 2);
});

test('a restored session carries on from the stored time without losing what passed while it loaded', async () => {
  const { clock, pass, saved } = harness(JSON.stringify({ userId: 'u1', ms: 600_000 }));
  clock.setForeground(true);
  clock.setUser('u1');
  pass(5_000);
  clock.beat();
  expect(saved()).toEqual({ userId: 'u1', ms: 600_000 });
  await settle();
  expect(clock.read()).toBe(605_000);
  expect(saved()).toEqual({ userId: 'u1', ms: 605_000 });
});

test('signing out removes the stored time, so the next sign-in starts at zero', async () => {
  const { clock, run, saved } = harness();
  clock.setForeground(true);
  clock.setUser('u1');
  await settle();
  run(60_000);
  clock.setUser(null);
  await settle();
  expect(saved()).toBeNull();
  expect(clock.read()).toBeNull();
  clock.setUser('u1');
  await settle();
  expect(clock.read()).toBe(0);
});

test('another account never inherits the stored time', async () => {
  const { clock, saved } = harness(JSON.stringify({ userId: 'u1', ms: 600_000 }));
  clock.setForeground(true);
  clock.setUser('u2');
  await settle();
  expect(clock.read()).toBe(0);
  expect(saved()).toEqual({ userId: 'u2', ms: 0 });
});

test('a stored value that arrives after sign-out is ignored', async () => {
  const { clock, saved } = harness(JSON.stringify({ userId: 'u1', ms: 600_000 }));
  clock.setUser('u1');
  clock.setUser(null);
  clock.setUser('u1');
  await settle();
  expect(clock.read()).toBe(0);
  expect(saved()).toEqual({ userId: 'u1', ms: 0 });
});

test.each(['not json', JSON.stringify({ userId: 'u1', ms: -5 }), JSON.stringify({ userId: 'u1', ms: 'long' }), 'null'])('a damaged stored value starts at zero: %s', async raw => {
  const { clock } = harness(raw);
  clock.setUser('u1');
  await settle();
  expect(clock.read()).toBe(0);
});
