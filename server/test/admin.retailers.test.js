import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function loginSuper() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' })
  });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { db, srv, base, cookie };
}

test('super creates retailer then license keys', async () => {
  const { srv, base, cookie } = await loginSuper();
  const r = await fetch(base + '/api/admin/retailers', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Shop A', phone: '0800' })
  });
  assert.equal(r.status, 201);
  const retailer = await r.json();
  const k = await fetch(base + '/api/admin/license-keys', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ retailerId: retailer.id, count: 2 })
  });
  assert.equal(k.status, 201);
  const keys = await k.json();
  assert.equal(keys.length, 2);
  assert.equal(keys[0].status, 'assigned');
  srv.close();
});
