import { guideKey, isGuideKey } from './onboarding-record';
import { nextStop, onwardStop, stationProgress, trailPosition, trails, trailSummary, welcomeGuides, type TrailFacts, type TrailGuide, type TrailPlace } from './trail-stops';

const guides: readonly TrailGuide[] = ['client', 'worker', 'guest', 'kael'];
const facts = (overrides: Partial<TrailFacts> = {}): TrailFacts => ({ consentNeeded: false, profileMissing: false, ...overrides });

function road(role: TrailGuide, known: TrailFacts): readonly string[] {
  const { stops } = trails[role];
  const walked: string[] = [];
  for (let index = nextStop(stops, 0, known); index < stops.length; index = nextStop(stops, index + 1, known)) walked.push(stops[index]!.id);
  return walked;
}

function indexOf(role: TrailGuide, id: string): number {
  return trails[role].stops.findIndex(stop => stop.id === id);
}

function linesOf(role: TrailGuide) {
  const trail = trails[role];
  const finales = trail.finale === null ? [] : [facts(), facts({ consentNeeded: true, profileMissing: true })].map(trail.finale);
  return [trail.start, ...trail.stops.flatMap(stop => [stop.copy, ...(stop.settled === undefined ? [] : [stop.settled.copy])]), ...finales.map(finale => finale.copy)];
}

describe('the road for each role', () => {
  test('a customer is led to say the job, turn Kael on when it is off, then follow requests and quotes', () => {
    expect(road('client', facts({ consentNeeded: true }))).toEqual(['tell', 'photo', 'open-me', 'open-security', 'share', 'open-menu', 'open-requests', 'stages', 'open-quotes', 'agree']);
    expect(road('client', facts())).toEqual(['tell', 'photo', 'open-menu', 'open-requests', 'stages', 'open-quotes', 'agree']);
  });

  test('a worker without a profile is led to make one, and a worker with one is shown the job switch instead', () => {
    expect(road('worker', facts({ profileMissing: true }))).toEqual(['open-menu-profile', 'open-profile', 'create-profile', 'areas', 'open-menu-offers', 'open-offers', 'job-stages', 'open-menu-earnings', 'open-earnings', 'earnings']);
    expect(road('worker', facts())).toEqual(['open-menu-profile', 'availability', 'open-menu-offers', 'open-offers', 'job-stages', 'open-menu-earnings', 'open-earnings', 'earnings']);
  });

  test('a guest is led to try the box, see the services and end at sign-in', () => {
    expect(road('guest', facts())).toEqual(['tell', 'open-menu', 'services', 'open-me', 'sign-in']);
    expect(trails.guest.finale).toBeNull();
  });

  test('the road about Kael shows where to write, how Kael works and where to turn Kael on or off', () => {
    expect(road('kael', facts({ consentNeeded: true }))).toEqual(['talk', 'mode', 'open-me', 'open-security', 'share']);
    expect(road('kael', facts())).toEqual(['talk', 'mode', 'open-me', 'open-security', 'control']);
  });

  test('the last card offers the one thing this person still has to do', () => {
    expect(trails.client.finale?.(facts({ consentNeeded: true }))).toMatchObject({ action: { to: 'security' }, missing: trails.client.stations.findIndex(station => station.art === 'kael') });
    expect(trails.client.finale?.(facts()).action.to).toBe('home');
    expect(trails.worker.finale?.(facts({ profileMissing: true })).action.to).toBe('worker-profile');
    expect(trails.worker.finale?.(facts()).action.to).toBe('worker-offers');
    expect(trails.kael.finale?.(facts({ consentNeeded: true }))).toMatchObject({ action: { to: 'security' }, missing: trails.kael.stations.findIndex(station => station.art === 'secure') });
    expect(trails.kael.finale?.(facts()).action.to).toBe('home');
  });

  test('each first walk keeps the storage key that earlier records use', () => {
    expect([guideKey(welcomeGuides.client), guideKey(welcomeGuides.worker), guideKey(welcomeGuides.guest)]).toEqual(['client.welcome@1', 'worker.welcome@1', 'client.guest@1']);
    expect(isGuideKey(guideKey(welcomeGuides.guest))).toBe(true);
  });
});

describe('the words', () => {
  test.each(guides)('the %s road says one short thing at a time in both languages', role => {
    const wordy = linesOf(role).flatMap(({ vi, en }) => [vi, en]).filter(({ title, body }) => title.length > 28 || body.length > 50);
    expect(wordy).toEqual([]);
  });

  test.each(guides)('the %s road never promises that Kael accepts jobs, pays or guarantees an outcome', role => {
    const said = linesOf(role).flatMap(({ vi, en }) => [vi.title, vi.body, en.title, en.body]).join(' ');
    expect(said).not.toMatch(/tự nhận|nhận việc phù hợp|accept jobs that fit|accepts jobs for you|automatically accept|đảm bảo|guarantee/i);
  });
});

describe('the summary shown in Help', () => {
  test('names the stages of the road in the chosen language', () => {
    expect(trailSummary('client', 'vi')).toBe('Kể việc, bật Kael, theo dõi');
    expect(trailSummary('kael', 'en')).toBe('Chat, how it works, your control');
  });
});

describe('where the guide stands', () => {
  const at = (role: TrailGuide, id: string, place: TrailPlace | null, known = facts(), seen: string | null = null) => {
    const { step, spot } = trailPosition(trails[role].stops, indexOf(role, id), place, known, seen === null ? null : indexOf(role, seen));
    const name = (index: number | null) => index === null ? null : trails[role].stops[index]?.id ?? 'end';
    return { step: name(step), spot: name(spot) };
  };

  test('it points only while the person is on the screen that holds the control', () => {
    expect(at('client', 'tell', 'home')).toEqual({ step: 'tell', spot: 'tell' });
    expect(at('client', 'tell', 'worker-offers')).toEqual({ step: 'tell', spot: null });
    expect(at('client', 'tell', null)).toEqual({ step: 'tell', spot: null });
  });

  test('walking through a door moves on to the first stop behind it, even through two doors at once', () => {
    expect(at('client', 'open-menu', 'menu')).toEqual({ step: 'open-requests', spot: 'open-requests' });
    expect(at('client', 'open-menu', 'requests')).toEqual({ step: 'stages', spot: 'stages' });
  });

  test('a person who turned back is shown the door again without losing the stage they reached', () => {
    expect(at('client', 'stages', 'menu')).toEqual({ step: 'stages', spot: 'open-requests' });
    expect(at('client', 'stages', 'home')).toEqual({ step: 'stages', spot: 'open-menu' });
    expect(at('client', 'share', 'home', facts({ consentNeeded: true }))).toEqual({ step: 'share', spot: 'open-me' });
  });

  test('leaving a screen whose stop was seen counts as done, and a door never does', () => {
    expect(at('client', 'stages', 'menu', facts(), 'stages')).toEqual({ step: 'open-quotes', spot: 'open-quotes' });
    expect(at('client', 'open-menu', 'me', facts(), 'open-menu')).toEqual({ step: 'open-menu', spot: null });
  });

  test('turning Kael on elsewhere drops the stops about it', () => {
    expect(at('client', 'open-me', 'home')).toEqual({ step: 'open-menu', spot: 'open-menu' });
  });

  test('the end is shown at home only', () => {
    const { stops } = trails.client;
    expect(trailPosition(stops, stops.length, 'quotes', facts(), null)).toEqual({ step: stops.length, spot: null });
    expect(trailPosition(stops, stops.length, 'home', facts(), null)).toEqual({ step: stops.length, spot: stops.length });
  });

  test('going on from a page skips asking for the menu a second time but never the first time', () => {
    const worker = trails.worker.stops;
    expect(worker[onwardStop(worker, indexOf('worker', 'job-stages'), 'worker-offers', facts())]?.id).toBe('open-earnings');
    const client = trails.client.stops;
    const known = facts({ consentNeeded: true });
    expect(client[onwardStop(client, indexOf('client', 'share'), 'security', known)]?.id).toBe('open-menu');
  });
});

describe('the road meter', () => {
  const meter = (role: TrailGuide, id: string | null, known: TrailFacts) => stationProgress(trails[role], id === null ? trails[role].stops.length : indexOf(role, id), known).map(station => `${station.state} ${station.fill}`);

  test('fills the stage being walked and ticks the ones behind it', () => {
    expect(meter('client', 'tell', facts({ consentNeeded: true }))).toEqual(['current 0', 'ahead 0', 'ahead 0']);
    expect(meter('client', 'photo', facts({ consentNeeded: true }))).toEqual(['current 0.5', 'ahead 0', 'ahead 0']);
    expect(meter('client', 'open-menu', facts({ consentNeeded: true }))).toEqual(['done 1', 'done 1', 'current 0']);
    expect(meter('client', null, facts())).toEqual(['done 1', 'done 1', 'done 1']);
  });

  test('a stage with nothing left to do is ticked from the start', () => {
    expect(meter('client', 'tell', facts())).toEqual(['current 0', 'done 1', 'ahead 0']);
  });
});
