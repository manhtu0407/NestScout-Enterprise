import { guideCapacity, guideKey, isGuideKey, marksFromUser, metadataForGuides, parseEntry, parseGuideMarks, parseMark } from './onboarding-record';

const at = '2026-11-14T08:00:00.000Z';

describe('guide keys', () => {
  test('name the role, the guide and the version', () => {
    expect(guideKey({ role: 'client', id: 'welcome', version: 1 })).toBe('client.welcome@1');
    expect(guideKey({ role: 'worker', id: 'readiness', version: 12 })).toBe('worker.readiness@12');
  });

  test.each(['client.welcome@1', 'worker.earnings@999', 'client.a1-b@3'])('accepts %s', key => {
    expect(isGuideKey(key)).toBe(true);
  });

  test.each(['', 'admin.welcome@1', 'client.welcome', 'client.welcome@0', 'client.Welcome@1', 'client.@1', 'client.welcome@1;drop', 'client.welcome@10000'])('rejects %j', key => {
    expect(isGuideKey(key)).toBe(false);
  });
});

describe('legacy onboarding mark', () => {
  test.each([
    ['a missing value', undefined],
    ['null', null],
    ['a string', 'completed'],
    ['an unknown version', { v: 2, outcome: 'completed', at }],
    ['an unversioned record', { outcome: 'completed', at }],
    ['an unknown outcome', { v: 1, outcome: 'abandoned', at }],
    ['a missing outcome', { v: 1, at }],
    ['an unparseable timestamp', { v: 1, outcome: 'completed', at: 'yesterday' }],
    ['a non-string timestamp', { v: 1, outcome: 'completed', at: 1731571200000 }],
  ])('is rejected with %s', (_name, value) => {
    expect(parseMark(value)).toBeNull();
  });

  test('is read from the user metadata beside the new guide marks', () => {
    const user = { user_metadata: { onboarding: { v: 1, outcome: 'skipped', at }, ...metadataForGuides({ 'worker.welcome@1': { outcome: 'completed', at } }) } };
    expect(marksFromUser(user)).toEqual({ legacy: { outcome: 'skipped', at }, guides: { 'worker.welcome@1': { outcome: 'completed', at } } });
  });
});

describe('guide marks', () => {
  test('round-trip through the metadata they write', () => {
    const guides = { 'client.welcome@1': { outcome: 'completed', at }, 'worker.welcome@1': { outcome: 'skipped', at } } as const;
    expect(marksFromUser({ user_metadata: metadataForGuides(guides) })).toEqual({ legacy: null, guides });
  });

  test('write only the versioned guides key', () => {
    expect(metadataForGuides({ 'client.welcome@1': { outcome: 'skipped', at } })).toEqual({ onboarding_guides: { v: 2, marks: { 'client.welcome@1': { outcome: 'skipped', at } } } });
  });

  test.each([
    ['no user', null],
    ['a non-object user', 'user'],
    ['no metadata', {}],
    ['null metadata', { user_metadata: null }],
    ['metadata without the keys', { user_metadata: { display_name: 'An' } }],
    ['malformed guide marks', { user_metadata: { onboarding_guides: 'x' } }],
  ])('are empty for %s', (_name, user) => {
    expect(marksFromUser(user)).toEqual({ legacy: null, guides: {} });
  });

  test.each([
    ['an unknown record version', { v: 3, marks: { 'client.welcome@1': { outcome: 'completed', at } } }],
    ['a missing map', { v: 2 }],
    ['a null map', { v: 2, marks: null }],
  ])('are ignored for %s', (_name, value) => {
    expect(parseGuideMarks(value)).toEqual({});
  });

  test('drop bad keys, outcomes and timestamps and keep the valid marks', () => {
    expect(parseGuideMarks({
      v: 2,
      marks: {
        'client.welcome@1': { outcome: 'completed', at },
        'owner.welcome@1': { outcome: 'completed', at },
        'worker.welcome@1': { outcome: 'abandoned', at },
        'worker.jobs@1': { outcome: 'skipped', at: 'later' },
        'worker.offers@1': { outcome: 'skipped', at },
      },
    })).toEqual({ 'client.welcome@1': { outcome: 'completed', at }, 'worker.offers@1': { outcome: 'skipped', at } });
  });

  test('stop at the stored capacity', () => {
    const marks = Object.fromEntries(Array.from({ length: guideCapacity + 10 }, (_, index) => [`client.g${index}@1`, { outcome: 'completed', at }]));
    expect(Object.keys(parseGuideMarks({ v: 2, marks }))).toHaveLength(guideCapacity);
  });
});

describe('local entries', () => {
  test.each([
    [{ state: 'existing' }, { state: 'existing' }],
    [{ state: 'progress', step: 2 }, { state: 'progress', step: 2 }],
    [{ state: 'progress', step: 0 }, { state: 'progress', step: 0 }],
    [{ state: 'done', outcome: 'completed', at }, { state: 'done', outcome: 'completed', at }],
  ])('parse %j', (value, expected) => {
    expect(parseEntry(value)).toEqual(expected);
  });

  test.each([
    ['null', null],
    ['an unknown state', { state: 'seen' }],
    ['a negative step', { state: 'progress', step: -1 }],
    ['a fractional step', { state: 'progress', step: 1.5 }],
    ['a textual step', { state: 'progress', step: '1' }],
    ['a done entry without a timestamp', { state: 'done', outcome: 'completed' }],
    ['a done entry with an unknown outcome', { state: 'done', outcome: 'abandoned', at }],
  ])('reject an entry with %s', (_name, value) => {
    expect(parseEntry(value)).toBeNull();
  });
});
