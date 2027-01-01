import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isQuoteQueue, readQuoteTerms } from './quotes.ts';

const waiting = {
  request_id: 'r', service_id: 'water', area: null, description: 'Sửa vòi sen', photo_note: null, preferred_visit_at: null,
  created_at: '2026-12-28T00:00:00Z', photo_count: 0, last_amount_minor: null, last_outcome: null,
};

test('a price is read only when it is a whole number of thousands inside the limits with a written scope', () => {
  const scope = 'Vệ sinh 1 máy giặt, chỉ gồm tiền công';
  assert.deepEqual(readQuoteTerms('350.000', ` ${scope} `), { amount: 350_000, scope });
  assert.deepEqual(readQuoteTerms('10000', scope), { amount: 10_000, scope });
  assert.equal(readQuoteTerms('9000', scope), null);
  assert.equal(readQuoteTerms('100001000', scope), null);
  assert.equal(readQuoteTerms('350500', scope), null);
  assert.equal(readQuoteTerms('-350000', scope), null);
  assert.equal(readQuoteTerms('350k', scope), null);
  assert.equal(readQuoteTerms('350000', 'Vệ sinh'), null);
});

test('a pricing queue with a malformed row is rejected', () => {
  assert.equal(isQuoteQueue({ total: 1, items: [waiting] }), true);
  assert.equal(isQuoteQueue({ total: 1, items: [{ ...waiting, last_outcome: 'rejected', last_amount_minor: 400_000 }] }), true);
  assert.equal(isQuoteQueue({ total: 1, items: [{ ...waiting, last_outcome: 'accepted' }] }), false);
  assert.equal(isQuoteQueue({ total: 1, items: [{ ...waiting, description: null }] }), false);
  assert.equal(isQuoteQueue({ items: [] }), false);
  assert.equal(isQuoteQueue(null), false);
});
