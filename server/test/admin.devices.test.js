import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function ctx() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  return { srv, base, H, key: keys[0].key };
}

test('enrol device then attach EMI plan generates instalments', async () => {
  const { srv, base, H, key } = await ctx();
  const d = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H,
    body: JSON.stringify({ licenseKey: key, imei: '3570', model: 'Pixel', phoneNumber: '900' }) })).json();
  assert.equal(d.status, 'unlocked');
  assert.equal(d.enrolCode, key);
  const p = await fetch(base + `/api/admin/devices/${d.id}/plan`, { method: 'POST', headers: H,
    body: JSON.stringify({ totalPrice: 1200000, downPayment: 200000, instalmentAmount: 500000, months: 2, startDate: '2026-01-10' }) });
  assert.equal(p.status, 201);
  assert.equal((await p.json()).instalments.length, 2);
  srv.close();
});

test('plan with a negative final instalment is rejected', async () => {
  const { srv, base, H, key } = await ctx();
  const d = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H,
    body: JSON.stringify({ licenseKey: key, imei: '3570', model: 'Pixel', phoneNumber: '900' }) })).json();
  const p = await fetch(base + `/api/admin/devices/${d.id}/plan`, { method: 'POST', headers: H,
    body: JSON.stringify({ totalPrice: 1000000, downPayment: 0, instalmentAmount: 600000, months: 3, startDate: '2026-01-10' }) });
  assert.equal(p.status, 400);
  srv.close();
});
