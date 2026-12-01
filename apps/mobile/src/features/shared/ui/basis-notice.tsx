import { hasVerifiedProductionPricing, isFixtureBasis } from '../fixture-basis';

import { BodyText } from './text';

export function BasisNotice({ basis, noun, productionPriceVerified = false }: { basis: string; noun: 'quote' | 'offer'; productionPriceVerified?: boolean }) {
  return (
    <BodyText muted>
      {isFixtureBasis(basis)
        ? `Test ${noun} — not a real price or commitment.`
        : hasVerifiedProductionPricing(basis, productionPriceVerified)
          ? `This ${noun} uses a verified official price.`
          : `This ${noun} has no verified official price and cannot be accepted here.`}
    </BodyText>
  );
}
