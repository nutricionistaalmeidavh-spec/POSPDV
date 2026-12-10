import test from 'node:test';
import assert from 'node:assert/strict';
import { createPairings } from '../server/pairing.js';
test('pairing is scoped, one-time, expires and respects revocation', () => {
  let now = 1000;
  const p = createPairings({ now: () => now, ttl: 500 });
  const token = 'a'.repeat(64);
  const code = p.issue(token, 'waiter');
  assert.notEqual(code, token);
  assert.equal(
    p.consume(code, 'kitchen', () => true),
    null,
  );
  assert.equal(
    p.consume(code, 'waiter', () => true),
    token,
  );
  assert.equal(
    p.consume(code, 'waiter', () => true),
    null,
  );
  const expired = p.issue(token, 'waiter');
  now += 501;
  assert.equal(
    p.consume(expired, 'waiter', () => true),
    null,
  );
  const revoked = p.issue(token, 'waiter');
  assert.equal(
    p.consume(revoked, 'waiter', () => false),
    null,
  );
});
