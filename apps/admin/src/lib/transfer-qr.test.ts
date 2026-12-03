import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toQR } from 'toqr';

import { transferPayload } from './transfer-qr.ts';

test('VietQR encodes the destination, VND amount, memo and CRC', () => {
  const payload = transferPayload({ bin: '000000', account: '000011110000', amount: '300000', memo: 'NS0123456789ABCDEF0123' });
  assert.equal(payload, '00020101021238560010A0000007270126000600000001120000111100000208QRIBFTTA530370454063000005802VN62260822NS0123456789ABCDEF012363047423');
  const matrix = toQR(payload!);
  assert.ok(Number.isInteger(Math.sqrt(matrix.length)));
  assert.deepEqual(new Set(matrix), new Set([0, 1]));
});

test('invalid bank fields cannot become a transfer code', () => {
  const input = { bin: '000000', account: '000011110000', amount: '300000', memo: 'NS0123456789ABCDEF0123' };
  assert.equal(transferPayload({ ...input, account: 'xxxx100888' }), null);
  assert.equal(transferPayload({ ...input, amount: '-1' }), null);
  assert.equal(transferPayload({ ...input, memo: 'SPACES ARE INVALID' }), null);
});
