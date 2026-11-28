import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function enrolledDevice() {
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
  return { db, srv, base, H, key: keys[0].key, deviceId: dev.id };
}

test('enrol refuses without consent', async () => {
  const { srv, base, key } = await enrolledDevice();
  const res = await fetch(base + '/api/device/enrol', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ licenseKey: key, imei: '1', model: 'm', phoneNumber: '9', consent: { agreed: false } }) });
  assert.equal(res.status, 400);
  srv.close();
});

test('device enrols, receives a queued LOCK, acks, reports status', async () => {
  const { srv, base, H, key, deviceId } = await enrolledDevice();
  const enr = await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ licenseKey: key, imei: '1', model: 'm', phoneNumber: '9', consent: { customerName: 'C', agreed: true, signatureText: 'C' } }) })).json();
  assert.ok(enr.deviceToken);
  const DH = { authorization: `Bearer ${enr.deviceToken}` };
  await fetch(base + `/api/admin/devices/${deviceId}/lock`, { method: 'POST', headers: H });
  const cmds = await (await fetch(base + '/api/device/commands', { headers: DH })).json();
  assert.equal(cmds.length, 1);
  assert.equal(cmds[0].type, 'LOCK');
  const a = await fetch(base + `/api/device/commands/${cmds[0].id}/ack`, { method: 'POST', headers: { ...DH, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, detail: 'locked' }) });
  assert.equal(a.status, 200);
  const s = await fetch(base + '/api/device/status', { method: 'POST', headers: { ...DH, 'content-type': 'application/json' }, body: JSON.stringify({ locked: true, deviceOwner: false, appVersion: '0.1.0' }) });
  assert.equal(s.status, 200);
  srv.close();
});

const J = { 'content-type': 'application/json' };
async function enrolOne(base, key) {
  return (await fetch(base + '/api/device/enrol', { method: 'POST', headers: J,
    body: JSON.stringify({ licenseKey: key, imei: '1', model: 'm', phoneNumber: '9', consent: { customerName: 'C', agreed: true, signatureText: 'C' } }) })).json();
}

test('device status report never clears the admin lock; state endpoint is server-authoritative', async () => {
  const { db, srv, base, H, key, deviceId } = await enrolledDevice();
  const enr = await enrolOne(base, key);
  const DH = { authorization: `Bearer ${enr.deviceToken}`, ...J };
  await fetch(base + `/api/admin/devices/${deviceId}/lock`, { method: 'POST', headers: H });
  await fetch(base + '/api/device/status', { method: 'POST', headers: DH, body: JSON.stringify({ locked: false }) });
  const row = db.prepare('SELECT status, reported_locked FROM devices WHERE id=?').get(deviceId);
  assert.equal(row.status, 'locked');
  assert.equal(row.reported_locked, 0);
  let st = await (await fetch(base + '/api/device/state', { headers: DH })).json();
  assert.equal(st.locked, true);
  await fetch(base + `/api/admin/devices/${deviceId}/unlock`, { method: 'POST', headers: H });
  st = await (await fetch(base + '/api/device/state', { headers: DH })).json();
  assert.equal(st.locked, false);
  srv.close();
});

test('enrol activates the device the key was issued for', async () => {
  const { srv, base, H, deviceId } = await enrolledDevice();
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'R2' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id, count: 2 }) })).json();
  const d1 = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: 'a', model: 'm', phoneNumber: '1' }) })).json();
  const d2 = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[1].key, imei: 'b', model: 'm', phoneNumber: '2' }) })).json();
  const enr = await enrolOne(base, keys[1].key);
  assert.equal(enr.deviceId, d2.id);
  assert.notEqual(enr.deviceId, d1.id);
  srv.close();
});
