import { describe, expect, test } from '@jest/globals';

import { FIXTURE_BASIS, hasVerifiedProductionPricing, isFixtureBasis } from './fixture-basis';

describe('commercial pricing verification', () => {
  test('fixture, missing, malformed and unverified prices are not approved', () => {
    expect(isFixtureBasis(FIXTURE_BASIS)).toBe(true);
    for (const [basis, verified] of [
      [FIXTURE_BASIS, true],
      [undefined, true],
      [null, true],
      ['unknown', true],
      ['production_catalog', undefined],
      ['production_catalog', false],
      ['production_catalog', 'true'],
    ] as const) {
      expect(hasVerifiedProductionPricing(basis, verified)).toBe(false);
    }
  });

  test('only an explicit verified production catalog price is affirmative', () => {
    expect(hasVerifiedProductionPricing('production_catalog', true)).toBe(true);
  });
});
