import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { hashToken, newDeviceToken, signAdmin, verifyAdmin } from '../src/auth.js';

test('hashToken is stable and newDeviceToken matches its hash', () => {
  const { raw, hash } = newDeviceToken();
  assert.equal(hashToken(raw), hash);
  assert.notEqual(raw, hash);
});

test('admin jwt round-trips and rejects tampering', () => {
  const jwt = signAdmin({ id: 1, role: 'super' });
  assert.equal(verifyAdmin(jwt).role, 'super');
  assert.equal(verifyAdmin(jwt + 'x'), null);
});
