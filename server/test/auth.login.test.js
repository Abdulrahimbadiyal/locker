import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function start() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const { port } = srv.address();
  return { db, srv, base: `http://127.0.0.1:${port}` };
}

test('login succeeds with seeded super admin and sets cookie', async () => {
  const { srv, base } = await start();
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' })
  });
  assert.equal(res.status, 200);
  assert.ok((res.headers.get('set-cookie') || '').includes('locker_admin='));
  assert.equal((await res.json()).role, 'super');
  srv.close();
});

test('login fails with wrong password', async () => {
  const { srv, base } = await start();
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'nope' })
  });
  assert.equal(res.status, 401);
  srv.close();
});
