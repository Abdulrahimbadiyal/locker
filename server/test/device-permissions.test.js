import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

const J = { 'content-type': 'application/json' };

async function setup() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await (await fetch(base + '/api/admin/login', { method: 'POST', headers: J, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) })).json();
  const H = { ...J, authorization: `Bearer ${login.token}` };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9' }) })).json();
  const enr = await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: J, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9', consent: { customerName: 'C', agreed: true, signatureText: 'C' } }) })).json();
  return { db, srv, base, H, deviceId: dev.id, token: enr.deviceToken };
}

test('the phone reports its permission grants and the admin list surfaces them', async () => {
  const { srv, base, H, deviceId, token } = await setup();
  const DH = { ...J, authorization: `Bearer ${token}` };
  const r = await fetch(base + '/api/device/status', { method: 'POST', headers: DH, body: JSON.stringify({
    locked: false, deviceOwner: false, appVersion: '0.4.0',
    permissions: { notifications: true, location: true, sms: false, deviceAdmin: true, bogus: true },
  }) });
  assert.equal(r.status, 200);

  const devices = await (await fetch(base + '/api/admin/devices', { headers: H })).json();
  const d = devices.find(x => x.id === deviceId);
  assert.ok(d.permissions, 'permissions present on the device');
  assert.equal(d.permissions.notifications, true);
  assert.equal(d.permissions.location, true);
  assert.equal(d.permissions.sms, false);
  assert.equal(d.permissions.deviceAdmin, true);
  assert.equal('bogus' in d.permissions, false, 'unknown keys are dropped');
  srv.close();
});
