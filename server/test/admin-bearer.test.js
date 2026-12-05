import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

// The native admin app logs in and then authenticates with Authorization: Bearer <token>
// instead of the browser cookie.
test('login returns a token that authenticates admin routes via Bearer', async () => {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;

  const login = await (await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }),
  })).json();
  assert.ok(typeof login.token === 'string' && login.token.length > 20, 'token in body');

  // No cookie, only the bearer header.
  const prof = await fetch(base + '/api/admin/profile', {
    headers: { authorization: `Bearer ${login.token}` },
  });
  assert.equal(prof.status, 200);
  const me = await prof.json();
  assert.equal(me.role, 'super');
  assert.ok(Array.isArray(me.capabilities));

  // A bad bearer is rejected.
  const bad = await fetch(base + '/api/admin/profile', { headers: { authorization: 'Bearer nope' } });
  assert.equal(bad.status, 401);
  srv.close();
});
