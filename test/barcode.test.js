import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeEAN, eanCheck } from '../src/barcode.js';
test('EAN checksums, guard bars and dimensions', () => {
  assert.equal(eanCheck('400638133393'), 1);
  const a = encodeEAN('4006381333931');
  assert.equal(a.length, 95);
  assert.equal(a.slice(0, 3), '101');
  assert.equal(a.slice(45, 50), '01010');
  assert.equal(a.slice(-3), '101');
  assert.equal(encodeEAN('96385074').length, 67);
  assert.equal(encodeEAN('4006381333932'), null);
  assert.equal(encodeEAN('ABC'), null);
});
