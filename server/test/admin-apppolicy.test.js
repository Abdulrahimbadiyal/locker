import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { reportApps } from '../src/services/apppolicy.js';

const J = { 'content-type': 'application/json' };
const APPS = [
  { package: 'com.instagram.android', label: 'IG', system: false },
  { package: 'com.android.dialer', label: 'Phone', system: true },
];

async function loginAs(base, email, password) {
  const res = await fetch(base + '/api/admin/login', { method: 'POST', headers: J, body: JSON.stringify({ email, password }) });
  return { ...J, cookie: res.headers.get('set-cookie').split(';')[0] };
}

async function setup() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const H = await loginAs(base, 'a@b.c', 'pw123456');
  const mk = async (name, imei) => {
    const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name }) })).json();
    const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
    const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei, model: 'm', phoneNumber: '9' }) })).json();
    return { retailerId: rt.id, deviceId: dev.id };
  };
  const a = await mk('A', '1');
  const b = await mk('B', '2');
  reportApps(db, a.deviceId, APPS);
  reportApps(db, b.deviceId, APPS);
  return { db, srv, base, H, a, b };
}

test('admin sets and reads app policy; rejects invalid and denylisted packages', async () => {
  let srv;
  try {
    const { srv: s_, base, H, a } = await setup();
    srv = s_;
    const url = `${base}/api/admin/devices/${a.deviceId}`;
    const list = await (await fetch(url + '/apps', { headers: H })).json();
    assert.equal(list.find(x => x.package === 'com.instagram.android').blockable, true);
    assert.equal(list.find(x => x.package === 'com.android.dialer').blockable, false);

    const ok = await fetch(url + '/app-policy', { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: ['com.instagram.android'], cameraDisabled: true }) });
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.equal(okBody.ok, true);
    const pol = await (await fetch(url + '/app-policy', { headers: H })).json();
    assert.deepEqual(pol.blockedPackages, ['com.instagram.android']);
    assert.equal(pol.cameraDisabled, true);

    const unknown = await fetch(url + '/app-policy', { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: ['not.reported'], cameraDisabled: false }) });
    assert.equal(unknown.status, 400);
    const denied = await fetch(url + '/app-policy', { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: ['com.android.dialer'], cameraDisabled: false }) });
    assert.equal(denied.status, 400);
    const notArray = await fetch(url + '/app-policy', { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: 'x' }) });
    assert.equal(notArray.status, 400);
    // failed posts did not change stored policy
    const after = await (await fetch(url + '/app-policy', { headers: H })).json();
    assert.deepEqual(after.blockedPackages, ['com.instagram.android']);
  } finally { srv?.close(); }
});

test('retailer isolation on app policy', async () => {
  let srv;
  try {
    const { db, srv: s_, base, a, b } = await setup();
    srv = s_;
    db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at) VALUES(?,?,?,?,?)')
      .run(a.retailerId, 'ra@b.c', bcrypt.hashSync('pw123456', 10), 'retailer', new Date().toISOString());
    const RA = await loginAs(base, 'ra@b.c', 'pw123456');
    const own = `${base}/api/admin/devices/${a.deviceId}`;
    const other = `${base}/api/admin/devices/${b.deviceId}`;
    assert.equal((await fetch(own + '/app-policy', { headers: RA })).status, 200);
    assert.equal((await fetch(own + '/apps', { headers: RA })).status, 200);
    const mine = await fetch(own + '/app-policy', { method: 'POST', headers: RA, body: JSON.stringify({ blockedPackages: ['com.instagram.android', 'com.instagram.android'], cameraDisabled: true }) });
    assert.equal(mine.status, 200);
    assert.deepEqual((await mine.json()).blockedPackages, ['com.instagram.android']);
    assert.equal((await fetch(other + '/apps', { headers: RA })).status, 403);
    assert.equal((await fetch(other + '/app-policy', { headers: RA })).status, 403);
    const post = await fetch(other + '/app-policy', { method: 'POST', headers: RA, body: JSON.stringify({ blockedPackages: ['com.instagram.android'], cameraDisabled: true }) });
    assert.equal(post.status, 403);
    assert.deepEqual(db.prepare('SELECT * FROM blocked_apps WHERE device_id=?').all(b.deviceId), []);
  } finally { srv?.close(); }
});

test('devices list includes blockedCount and cameraDisabled', async () => {
  let srv;
  try {
    const { srv: s_, base, H, a, b } = await setup();
    srv = s_;
    await fetch(`${base}/api/admin/devices/${a.deviceId}/app-policy`, { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: ['com.instagram.android'], cameraDisabled: true }) });
    const list = await (await fetch(base + '/api/admin/devices', { headers: H })).json();
    const da = list.find(d => d.id === a.deviceId);
    const dbb = list.find(d => d.id === b.deviceId);
    assert.equal(da.blockedCount, 1);
    assert.equal(da.cameraDisabled, true);
    assert.equal(dbb.blockedCount, 0);
    assert.equal(dbb.cameraDisabled, false);
  } finally { srv?.close(); }
});

test('unknown device id on apps list is 404', async () => {
  let srv;
  try {
    const s = await setup(); srv = s.srv;
    assert.equal((await fetch(s.base + '/api/admin/devices/9999/apps', { headers: s.H })).status, 404);
  } finally { srv?.close(); }
});

test('stale blocked package (uninstalled) can still be re-saved', async () => {
  let srv;
  try {
    const { db, srv: s_, base, H, a } = await setup();
    srv = s_;
    const url = `${base}/api/admin/devices/${a.deviceId}/app-policy`;
    const post = (blocked, cam = false) => fetch(url, { method: 'POST', headers: H, body: JSON.stringify({ blockedPackages: blocked, cameraDisabled: cam }) });
    assert.equal((await post(['com.instagram.android'])).status, 200);
    reportApps(db, a.deviceId, [{ package: 'com.android.dialer', label: 'Phone', system: true }]);
    assert.equal((await post(['com.instagram.android'], true)).status, 200);
    const pol = await (await fetch(url, { headers: H })).json();
    assert.deepEqual(pol.blockedPackages, ['com.instagram.android']);
    assert.equal(pol.cameraDisabled, true);
    assert.equal((await post(['never.seen'])).status, 400);
  } finally { if (srv) srv.close(); }
});
