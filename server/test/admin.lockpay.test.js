import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function withDeviceAndOverduePlan() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9' }) })).json();
  // one instalment already overdue (start in the past)
  await fetch(base + `/api/admin/devices/${dev.id}/plan`, { method: 'POST', headers: H, body: JSON.stringify({ totalPrice: 100000, downPayment: 0, instalmentAmount: 100000, months: 1, startDate: '2020-01-01' }) });
  return { db, srv, base, H, deviceId: dev.id };
}

test('lock then pay the overdue instalment auto-unlocks', async () => {
  const { db, srv, base, H, deviceId } = await withDeviceAndOverduePlan();
  const lock = await (await fetch(base + `/api/admin/devices/${deviceId}/lock`, { method: 'POST', headers: H })).json();
  assert.ok(lock.commandId);
  assert.equal(db.prepare('SELECT status FROM devices WHERE id=?').get(deviceId).status, 'locked');
  const inst = db.prepare('SELECT i.id FROM instalments i JOIN emi_plans p ON p.id=i.plan_id WHERE p.device_id=?').get(deviceId);
  const pay = await (await fetch(base + `/api/admin/instalments/${inst.id}/pay`, { method: 'POST', headers: H })).json();
  assert.equal(pay.autoUnlocked, true);
  assert.equal(db.prepare('SELECT status FROM devices WHERE id=?').get(deviceId).status, 'unlocked');
  srv.close();
});
