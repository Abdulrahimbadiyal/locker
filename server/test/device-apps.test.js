import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { setPolicy } from '../src/services/apppolicy.js';

const J = { 'content-type': 'application/json' };

async function enrolled() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: J, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const H = { ...J, cookie: login.headers.get('set-cookie').split(';')[0] };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9' }) })).json();
  const enr = await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: J,
    body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9', consent: { customerName: 'C', agreed: true, signatureText: 'C' } }) })).json();
  return { db, srv, base, deviceId: dev.id, DH: { ...J, authorization: `Bearer ${enr.deviceToken}` } };
}

test('device can report apps and read policy from /state', async () => {
  let srv;
  try {
    const { db, srv: s_, base, deviceId, DH } = await enrolled();
    srv = s_;
    const rep = await fetch(base + '/api/device/apps', { method: 'POST', headers: DH, body: JSON.stringify({ apps: [
      { package: 'com.instagram.android', label: 'IG', system: false },
      { package: 'com.android.dialer', label: 'Phone', system: true },
    ] }) });
    assert.equal(rep.status, 200);
    const body = await rep.json();
    assert.equal(body.ok, true);
    assert.equal(body.count, 2);
    let st = await (await fetch(base + '/api/device/state', { headers: DH })).json();
    assert.deepEqual(st.blockedPackages, []);
    assert.equal(st.cameraDisabled, false);
    assert.equal(st.locked, false);
    setPolicy(db, deviceId, ['com.instagram.android'], true);
    st = await (await fetch(base + '/api/device/state', { headers: DH })).json();
    assert.deepEqual(st.blockedPackages, ['com.instagram.android']);
    assert.equal(st.cameraDisabled, true);
    assert.equal(typeof st.locked, 'boolean');
    assert.equal(st.locked, false);
    assert.ok('lockMessage' in st);
    assert.equal(st.contact, null);
  } finally { srv?.close(); }
});

test('reporting apps requires a device token', async () => {
  let srv;
  try {
    const { srv: s_, base } = await enrolled();
    srv = s_;
    const res = await fetch(base + '/api/device/apps', { method: 'POST', headers: J, body: JSON.stringify({ apps: [] }) });
    assert.equal(res.status, 401);
  } finally { srv?.close(); }
});

test('non-array apps is rejected with 400 and bad entries never 500', async () => {
  let srv;
  try {
    const e = await enrolled(); srv = e.srv;
    const bad = await fetch(e.base + '/api/device/apps', { method: 'POST', headers: e.DH, body: JSON.stringify({ apps: 'nope' }) });
    assert.equal(bad.status, 400);
    const mixed = await fetch(e.base + '/api/device/apps', { method: 'POST', headers: e.DH, body: JSON.stringify({ apps: [null, 5, { package: 7 }, { package: 'a.b', label: { x: 1 } }] }) });
    assert.equal(mixed.status, 200);
    assert.equal((await mixed.json()).count, 1);
  } finally { srv?.close(); }
});

test('duplicate packages store one row; empty report does not wipe the list', async () => {
  let srv;
  try {
    const e = await enrolled(); srv = e.srv;
    const post = (apps) => fetch(e.base + '/api/device/apps', { method: 'POST', headers: e.DH, body: JSON.stringify({ apps }) });
    await post([{ package: 'a.b', label: 'A' }, { package: 'a.b', label: 'A2' }]);
    assert.equal(e.db.prepare('SELECT COUNT(*) n FROM device_apps WHERE device_id=?').get(e.deviceId).n, 1);
    const r = await (await post([])).json();
    assert.equal(r.count, 0);
    assert.equal(e.db.prepare('SELECT COUNT(*) n FROM device_apps WHERE device_id=?').get(e.deviceId).n, 1);
  } finally { srv?.close(); }
});
