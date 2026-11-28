import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function setup() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id, count: 2 }) })).json();
  const enrol = async (k) => (await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: k.key, imei: '1', model: 'm', phoneNumber: '9' }) })).json()).id;
  return { srv, base, H, keys, enrol };
}

test('lists instalments for a device, empty when no plan', async () => {
  const { srv, base, H, keys, enrol } = await setup();
  const withPlan = await enrol(keys[0]);
  const noPlan = await enrol(keys[1]);
  await fetch(base + `/api/admin/devices/${withPlan}/plan`, { method: 'POST', headers: H, body: JSON.stringify({ totalPrice: 200000, downPayment: 0, instalmentAmount: 100000, months: 2, startDate: '2026-01-10' }) });
  const list = await (await fetch(base + `/api/admin/devices/${withPlan}/instalments`, { headers: H })).json();
  assert.equal(list.length, 2);
  assert.deepEqual(list.map(i => i.seq), [1, 2]);
  assert.ok(list[0].id);
  const none = await (await fetch(base + `/api/admin/devices/${noPlan}/instalments`, { headers: H })).json();
  assert.deepEqual(none, []);
  const missing = await fetch(base + '/api/admin/devices/9999/instalments', { headers: H });
  assert.equal(missing.status, 404);
  srv.close();
});
