import { hasVerifiedProductionPricing, isFixtureBasis } from '../fixture-basis';

import { BodyText } from './text';

export function BasisNotice({ basis, noun, productionPriceVerified = false }: { basis: string; noun: 'quote' | 'offer'; productionPriceVerified?: boolean }) {
  return (
    <BodyText muted>
      {isFixtureBasis(basis)
        ? `Test ${noun} — not a real price or commitment.`
        : hasVerifiedProductionPricing(basis, productionPriceVerified)
          ? `This ${noun} uses a verified production price source.`
          : `This ${noun} has no verified production price source and cannot be accepted here.`}
    </BodyText>
  );
}
