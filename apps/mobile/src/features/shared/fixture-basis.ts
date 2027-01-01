export const FIXTURE_BASIS = 'local_fixture';

export function isFixtureBasis(basis: string): boolean {
  return basis === FIXTURE_BASIS;
}

export function isItemizedBasis(basis: unknown): boolean {
  return basis === 'worker_itemized';
}

export function hasVerifiedProductionPricing(basis: unknown, verified: unknown): boolean {
  return basis === 'production_catalog' && verified === true;
}

export function isStaffBasis(basis: unknown): boolean {
  return basis === 'staff_quote';
}

export function isOpenPriceBasis(basis: unknown): boolean {
  return basis === 'kael_evidence' || isStaffBasis(basis);
}

export function hasCommercialQuoteTerms(basis: unknown, verified: unknown): boolean {
  return verified === true && (isOpenPriceBasis(basis) || hasVerifiedProductionPricing(basis, verified));
}
