import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { OnboardingDecision } from './onboarding-service';
import { TrailProvider, useTrail, useTrailActions, useTrailHold } from './trail-provider';
import { trails, welcomeGuides, type TrailFacts, type TrailGuide, type TrailPlace, type TrailRole } from './trail-stops';

const mockGuest = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn(), retire: jest.fn() };
jest.mock('./default-onboarding-service', () => ({ getDefaultOnboardingService: jest.fn(), getGuestOnboardingService: () => mockGuest }));

const service = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };
const onTravel = jest.fn();
const onSwitch = jest.fn();

type World = { role: TrailRole | null; userId: string | null; place: TrailPlace | null; facts: TrailFacts | null; held: boolean };

const settled: TrailFacts = { consentNeeded: false, profileMissing: false };
const world = (overrides: Partial<World> = {}): World => ({ role: 'client', userId: 'user-a', place: 'home', facts: settled, held: false, ...overrides });

const showing = (decision: OnboardingDecision) => {
  service.evaluate.mockResolvedValue(decision);
  mockGuest.evaluate.mockResolvedValue(decision);
};

async function enter(initial: Partial<World> = {}) {
  let current = world(initial);
  const wrapper = ({ children }: { children: ReactNode }) => <TrailProvider role={current.role} userId={current.userId} place={current.place} facts={current.facts} onTravel={onTravel} onSwitch={onSwitch} service={service}>{children}</TrailProvider>;
  const hook = await renderHook(({ held }: { held: boolean }) => {
    useTrailHold(held);
    return { trail: useTrail(), actions: useTrailActions() };
  }, { wrapper, initialProps: { held: current.held } });
  return {
    trail: () => hook.result.current.trail,
    actions: () => hook.result.current.actions,
    stop: () => {
      const view = hook.result.current.trail?.view;
      return view?.kind === 'stop' ? view.stop.id : view?.kind ?? null;
    },
    begin: () => act(async () => hook.result.current.trail?.begin()),
    next: () => act(async () => hook.result.current.trail?.next()),
    leave: () => act(async () => hook.result.current.trail?.skip()),
    replay: (guide: TrailGuide) => act(async () => hook.result.current.actions?.replay(guide)),
    seen: () => act(async () => {
      const view = hook.result.current.trail?.view;
      if (view?.kind === 'stop') hook.result.current.trail?.seen(view.index);
    }),
    move: async (overrides: Partial<World>) => {
      current = { ...current, ...overrides };
      await hook.rerender({ held: current.held });
    },
  };
}

const stepOf = (guide: TrailGuide, id: string) => trails[guide].stops.findIndex(stop => stop.id === id);

beforeEach(() => {
  jest.clearAllMocks();
  showing({ show: true, step: 0 });
  for (const write of [service.progress, service.conclude, mockGuest.progress, mockGuest.conclude, mockGuest.retire]) write.mockResolvedValue(undefined);
});

describe('starting', () => {
  test('a new account is asked first, and nothing is recorded until it answers', async () => {
    const app = await enter();
    expect(app.trail()?.view).toEqual({ kind: 'start', resume: false });
    expect(service.evaluate).toHaveBeenCalledWith('user-a', welcomeGuides.client, expect.any(AbortSignal));
    await app.begin();
    expect(app.stop()).toBe('tell');
    expect(service.progress).not.toHaveBeenCalled();
    expect(service.conclude).not.toHaveBeenCalled();
  });

  test('"later" puts the guide away for good', async () => {
    const app = await enter();
    await act(async () => app.trail()?.skip());
    expect(app.trail()?.view).toBeNull();
    expect(service.conclude).toHaveBeenCalledWith('user-a', welcomeGuides.client, 'skipped');
  });

  test('an account that must not see it is left alone', async () => {
    showing({ show: false });
    const app = await enter();
    expect(app.trail()?.view).toBeNull();
    await app.begin();
    expect(app.trail()?.view).toBeNull();
  });

  test('it stays quiet away from home, while a control asks for quiet, and until the account is known', async () => {
    const app = await enter({ facts: null });
    expect(app.trail()?.view).toBeNull();
    await app.move({ facts: settled, place: 'quotes' });
    expect(app.trail()?.view).toBeNull();
    await app.move({ place: 'home', held: true });
    expect(app.trail()?.view).toBeNull();
    await app.move({ held: false });
    expect(app.trail()?.view?.kind).toBe('start');
  });

  test('an interrupted walk offers to carry on and returns to the stop it reached', async () => {
    showing({ show: true, step: stepOf('client', 'open-menu') });
    const app = await enter();
    expect(app.trail()?.view).toEqual({ kind: 'start', resume: true });
    await app.begin();
    expect(app.stop()).toBe('open-menu');
  });

  test('each role is judged and stored under its own guide', async () => {
    const app = await enter({ role: 'worker', facts: { consentNeeded: false, profileMissing: true } });
    expect(service.evaluate).toHaveBeenCalledWith('user-a', welcomeGuides.worker, expect.any(AbortSignal));
    await app.begin();
    expect(app.stop()).toBe('open-menu-profile');
    await act(async () => app.trail()?.skip());
    expect(service.conclude).toHaveBeenCalledTimes(1);
    expect(service.conclude).toHaveBeenCalledWith('user-a', welcomeGuides.worker, 'skipped');
  });
});

describe('walking', () => {
  test('a door is opened for the person and only arriving there moves the guide on', async () => {
    showing({ show: true, step: stepOf('client', 'open-menu') });
    const app = await enter();
    await app.begin();
    await app.next();
    expect(onTravel).toHaveBeenCalledWith('menu');
    expect(app.stop()).toBe('open-menu');
    expect(service.progress).not.toHaveBeenCalled();
    await app.move({ place: 'menu' });
    expect(app.stop()).toBe('open-requests');
    expect(service.progress).toHaveBeenLastCalledWith('user-a', welcomeGuides.client, stepOf('client', 'open-requests'));
  });

  test('using the real control moves on, and using another one does not', async () => {
    const app = await enter();
    await app.begin();
    await act(async () => app.actions()?.touch('attach'));
    expect(app.stop()).toBe('tell');
    await act(async () => app.actions()?.touch('composer'));
    expect(app.stop()).toBe('photo');
    expect(onTravel).not.toHaveBeenCalled();
  });

  test('going on from a page returns to where the next control is', async () => {
    showing({ show: true, step: stepOf('client', 'stages') });
    const app = await enter();
    await app.begin();
    await app.move({ place: 'requests' });
    expect(app.stop()).toBe('stages');
    await app.next();
    expect(onTravel).toHaveBeenCalledWith('menu');
    await app.move({ place: 'menu' });
    expect(app.stop()).toBe('open-quotes');
  });

  test('leaving a screen on their own after reading it moves on too', async () => {
    showing({ show: true, step: stepOf('worker', 'job-stages') });
    const app = await enter({ role: 'worker' });
    await app.begin();
    await app.move({ place: 'worker-offers' });
    expect(app.stop()).toBe('job-stages');
    await app.seen();
    await app.move({ place: 'menu' });
    expect(app.stop()).toBe('open-earnings');
  });

  test('turning Kael on is answered with thanks, and the guide never turns it on itself', async () => {
    showing({ show: true, step: stepOf('client', 'share') });
    const app = await enter({ facts: { consentNeeded: true, profileMissing: false } });
    await app.begin();
    await app.move({ place: 'security' });
    expect(app.trail()?.view).toMatchObject({ kind: 'stop', settled: false });
    await act(async () => app.actions()?.settle('composer', true));
    expect(app.trail()?.view).toMatchObject({ settled: false });
    await act(async () => app.actions()?.settle('ai-sharing', true));
    expect(app.trail()?.view).toMatchObject({ kind: 'stop', settled: true });
    expect(app.stop()).toBe('share');
    await act(async () => app.actions()?.settle('ai-sharing', false));
    expect(app.trail()?.view).toMatchObject({ kind: 'stop', settled: false });
  });

  test('a write that fails does not break the walk', async () => {
    service.progress.mockRejectedValue(new Error('offline'));
    const app = await enter();
    await app.begin();
    await app.next();
    expect(app.stop()).toBe('photo');
  });
});

describe('ending', () => {
  const atTheEnd = async (overrides: Partial<World> = {}) => {
    showing({ show: true, step: trails[overrides.role ?? 'client'].stops.length });
    const app = await enter(overrides);
    await app.begin();
    expect(app.stop()).toBe('finale');
    return app;
  };

  test('the last button of a customer puts the cursor in the box and closes the guide', async () => {
    const write = jest.fn();
    const app = await atTheEnd();
    await act(async () => { app.actions()?.offerWriter(write); });
    await act(async () => app.trail()?.finish(true));
    expect(write).toHaveBeenCalledTimes(1);
    expect(service.conclude).toHaveBeenCalledWith('user-a', welcomeGuides.client, 'completed');
    expect(app.trail()?.view).toBeNull();
  });

  test('the last button of a worker without a profile opens the profile page', async () => {
    const app = await atTheEnd({ role: 'worker', facts: { consentNeeded: false, profileMissing: true } });
    await act(async () => app.trail()?.finish(true));
    expect(onTravel).toHaveBeenCalledWith('worker-profile');
  });

  test('closing the last card goes nowhere', async () => {
    const app = await atTheEnd({ role: 'worker' });
    await act(async () => app.trail()?.finish(false));
    expect(onTravel).not.toHaveBeenCalled();
    expect(service.conclude).toHaveBeenCalledWith('user-a', welcomeGuides.worker, 'completed');
  });

  test('someone who has just turned Kael on is not asked to turn it on again', async () => {
    showing({ show: false });
    const facts = { consentNeeded: true, profileMissing: false };
    const app = await enter({ facts });
    await app.replay('kael');
    await app.begin();
    await app.next();
    await app.next();
    await app.move({ place: 'security' });
    expect(app.stop()).toBe('share');
    await act(async () => app.actions()?.settle('ai-sharing', true));
    await app.next();
    await app.move({ place: 'home' });
    expect(app.trail()?.view).toEqual({ kind: 'finale', finale: trails.kael.finale?.({ ...facts, consentNeeded: false }) });
  });
});

describe('starting again from Help', () => {
  test('goes home, walks the same road from its first stop and records nothing', async () => {
    showing({ show: false });
    const app = await enter({ place: null });
    await app.replay('client');
    expect(onTravel).toHaveBeenCalledWith('home');
    expect(onSwitch).not.toHaveBeenCalled();
    await app.move({ place: 'home' });
    expect(app.trail()?.view).toEqual({ kind: 'start', resume: false });
    await app.begin();
    await app.next();
    expect(app.stop()).toBe('photo');
    await app.leave();
    expect(app.trail()?.view).toBeNull();
    expect(service.progress).not.toHaveBeenCalled();
    expect(service.conclude).not.toHaveBeenCalled();
  });

  test('carries on with a first walk that is not finished yet, and still records it', async () => {
    showing({ show: true, step: stepOf('client', 'stages') });
    const app = await enter();
    await app.replay('client');
    expect(app.trail()?.view).toEqual({ kind: 'start', resume: true });
    await app.leave();
    expect(service.conclude).toHaveBeenCalledWith('user-a', welcomeGuides.client, 'skipped');
  });

  test('the road about Kael leaves the unfinished first walk as it was', async () => {
    showing({ show: true, step: stepOf('worker', 'open-menu-offers') });
    const app = await enter({ role: 'worker' });
    await app.replay('kael');
    await app.begin();
    expect(app.stop()).toBe('talk');
    await app.next();
    expect(app.stop()).toBe('mode');
    await app.leave();
    expect(service.progress).not.toHaveBeenCalled();
    expect(service.conclude).not.toHaveBeenCalled();
    expect(app.trail()?.view).toEqual({ kind: 'start', resume: true });
    await app.begin();
    expect(app.stop()).toBe('open-menu-offers');
  });

  test('the road of the other role waits for the switch, and only then goes home', async () => {
    showing({ show: false });
    const app = await enter({ place: null });
    await app.replay('worker');
    expect(onSwitch).toHaveBeenCalledWith('worker');
    expect(onTravel).not.toHaveBeenCalled();
    await app.move({ role: 'worker' });
    expect(onTravel).toHaveBeenCalledTimes(1);
    expect(onTravel).toHaveBeenCalledWith('home');
    await app.move({ place: 'home' });
    await app.begin();
    expect(app.stop()).toBe('open-menu-profile');
  });

  test('does not follow to the next account on this device', async () => {
    showing({ show: false });
    const app = await enter();
    await app.replay('kael');
    await app.begin();
    expect(app.stop()).toBe('talk');
    await app.move({ role: 'client', userId: 'user-b' });
    expect(app.trail()?.view).toBeNull();
  });

  test('a switch that never came does not send the next account home', async () => {
    showing({ show: false });
    const app = await enter({ place: null });
    await app.replay('worker');
    await app.move({ role: 'worker', userId: 'user-b' });
    expect(onTravel).not.toHaveBeenCalled();
  });
});

describe('a guest', () => {
  test('walks on this device only and is done on reaching the sign-in buttons', async () => {
    showing({ show: true, step: stepOf('guest', 'sign-in') });
    const app = await enter({ role: 'guest', userId: null });
    await app.begin();
    await app.move({ place: 'me' });
    expect(app.stop()).toBe('sign-in');
    await act(async () => app.actions()?.touch('me-sign-in'));
    expect(app.trail()?.view).toBeNull();
    expect(mockGuest.conclude).toHaveBeenCalledWith('guest', welcomeGuides.guest, 'completed');
    expect(service.evaluate).not.toHaveBeenCalled();
    expect(service.conclude).not.toHaveBeenCalled();
  });

  test('is not shown the guest road again once someone has signed in on this device', async () => {
    const app = await enter({ role: 'guest', userId: null });
    expect(mockGuest.retire).not.toHaveBeenCalled();
    await app.move({ role: 'client', userId: 'user-a' });
    expect(mockGuest.retire).toHaveBeenCalledWith('guest', welcomeGuides.guest);
  });
});
