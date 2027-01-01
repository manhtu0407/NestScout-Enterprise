import { hasCommercialQuoteTerms, isFixtureBasis, isStaffBasis } from '../fixture-basis';

import { BodyText } from './text';

export function BasisNotice({ basis, noun, productionPriceVerified = false }: { basis: string; noun: 'quote' | 'offer'; productionPriceVerified?: boolean }) {
  return (
    <BodyText muted>
      {isFixtureBasis(basis)
        ? `Test ${noun} — not a real price or commitment.`
        : basis === 'kael_evidence' && productionPriceVerified
          ? 'Kael prepared these terms from market evidence. A Worker is found after you accept this exact scope and price.'
          : isStaffBasis(basis) && productionPriceVerified
            ? 'NestScout staff prepared these terms. A Worker is found after you accept this exact scope and price.'
          : hasCommercialQuoteTerms(basis, productionPriceVerified)
            ? `This ${noun} uses a verified official price.`
            : `This ${noun} has no verified official price and cannot be accepted here.`}
    </BodyText>
  );
}
