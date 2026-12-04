import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { KEYS, getRestrictions, setRestrictions } from '../src/services/restrictions.js';

const J = { 'content-type': 'application/json' };

async function setup() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = async (email, password) => {
    const r = await fetch(base + '/api/admin/login', { method: 'POST', headers: J, body: JSON.stringify({ email, password }) });
    return { ...J, cookie: r.headers.get('set-cookie').split(';')[0] };
  };
  const SH = await login('a@b.c', 'pw123456');
  const post = (path, H, body) => fetch(base + path, { method: 'POST', headers: H, body: JSON.stringify(body || {}) });
  const get = (path, H) => fetch(base + path, { headers: H });
  const mk = async (name, imei) => {
    const rt = await (await post('/api/admin/retailers', SH, { name })).json();
    const keys = await (await post('/api/admin/license-keys', SH, { retailerId: rt.id })).json();
    const dev = await (await post('/api/admin/devices', SH, { licenseKey: keys[0].key, imei, model: 'm', phoneNumber: '9', lockMessage: 'pay up' })).json();
    const enr = await (await post('/api/device/enrol', J, { licenseKey: keys[0].key, imei, model: 'm', phoneNumber: '9', consent: { agreed: true, customerName: 'C' } })).json();
    const email = `r${rt.id}@x.y`;
    db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at) VALUES(?,?,?,?,?)')
      .run(rt.id, email, (await import('bcryptjs')).default.hashSync('pw123456', 4), 'retailer', new Date().toISOString());
    return { deviceId: dev.id, DH: { ...J, authorization: `Bearer ${enr.deviceToken}` }, RH: await login(email, 'pw123456') };
  };
  return { db, srv, post, get, mk };
}
const events = (db, id, kind) => db.prepare('SELECT * FROM events WHERE device_id=? AND kind=?').all(id, kind);

test('service: key set, defaults, validation, coercion', async () => {
  const { db, srv, mk } = await setup();
  const a = await mk('A', '1');
  assert.deepEqual(KEYS, ['wifiConfig', 'usbTransfer', 'appInstall', 'uninstall', 'factoryReset', 'safeBoot', 'devOptions']);
  assert.deepEqual(getRestrictions(db, a.deviceId), Object.fromEntries(KEYS.map(k => [k, false])));
  assert.throws(() => setRestrictions(db, a.deviceId, { wifiConfig: 1 }));
  assert.throws(() => setRestrictions(db, a.deviceId, { wifiConfig: 'false' }));
  const out = setRestrictions(db, a.deviceId, { wifiConfig: true, safeBoot: true });
  assert.equal(out.wifiConfig, true);
  assert.equal(out.usbTransfer, false);
  assert.deepEqual(getRestrictions(db, a.deviceId), out);
  assert.throws(() => setRestrictions(db, a.deviceId, { nope: true }));
  assert.throws(() => setRestrictions(db, a.deviceId, [true]));
  srv.close();
});

test('admin: get/set restrictions, unknown key 400, event logged', async () => {
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const g0 = await (await get(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH)).json();
  assert.equal(Object.keys(g0).length, 7);
  assert.ok(Object.values(g0).every(v => v === false));
  const bad = await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: true, bogus: true });
  assert.equal(bad.status, 400);
  assert.equal(events(db, a.deviceId, 'restrictions_set').length, 0);
  const ok = await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: true, factoryReset: true });
  assert.equal(ok.status, 200);
  const g1 = await (await get(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH)).json();
  assert.equal(g1.wifiConfig, true);
  assert.equal(g1.factoryReset, true);
  assert.equal(g1.safeBoot, false);
  assert.equal(events(db, a.deviceId, 'restrictions_set').length, 1);
  srv.close();
});

test('device /state carries restrictions and keeps existing fields', async () => {
  const { srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const s0 = await (await get('/api/device/state', a.DH)).json();
  assert.equal(Object.keys(s0.restrictions).length, 7);
  assert.ok(Object.values(s0.restrictions).every(v => v === false));
  for (const f of ['locked', 'blockedPackages', 'cameraDisabled', 'pendingNotifications', 'alarm']) assert.ok(f in s0, f);
  await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { usbTransfer: true });
  const s1 = await (await get('/api/device/state', a.DH)).json();
  assert.equal(s1.restrictions.usbTransfer, true);
  assert.equal(s1.restrictions.wifiConfig, false);
  srv.close();
});

test('SIM change: first report no flag, same no flag, different flags and logs', async () => {
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const dev = () => db.prepare('SELECT last_sim, sim_changed_at FROM devices WHERE id=?').get(a.deviceId);
  await post('/api/device/status', a.DH, { locked: false });
  assert.equal(dev().last_sim, null);
  await post('/api/device/status', a.DH, { sim: 'SIM-1' });
  assert.equal(dev().last_sim, 'SIM-1');
  assert.equal(dev().sim_changed_at, null);
  await post('/api/device/status', a.DH, { sim: 'SIM-1' });
  assert.equal(dev().sim_changed_at, null);
  assert.equal(events(db, a.deviceId, 'sim_changed').length, 0);
  const r = await post('/api/device/status', a.DH, { sim: 'SIM-2', locked: false });
  assert.equal(r.status, 200);
  assert.equal(dev().last_sim, 'SIM-2');
  assert.ok(dev().sim_changed_at);
  assert.equal(events(db, a.deviceId, 'sim_changed').length, 1);
  const list = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(list[0].simChanged, true);
  srv.close();
});

test('device list restrictionCount, sim-ack clears flag', async () => {
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  let list = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(list[0].restrictionCount, 0);
  assert.equal(list[0].simChanged, false);
  await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: true, safeBoot: true, devOptions: false });
  await post('/api/device/status', a.DH, { sim: 'X' });
  await post('/api/device/status', a.DH, { sim: 'Y' });
  list = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(list[0].restrictionCount, 2);
  assert.equal(list[0].simChanged, true);
  const ack = await post(`/api/admin/devices/${a.deviceId}/sim-ack`, a.RH);
  assert.equal(ack.status, 200);
  list = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(list[0].simChanged, false);
  assert.equal(events(db, a.deviceId, 'sim_ack').length, 1);
  srv.close();
});

test('retailer isolation on restrictions and sim-ack', async () => {
  const { srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const b = await mk('B', '2');
  assert.equal((await get(`/api/admin/devices/${a.deviceId}/restrictions`, b.RH)).status, 403);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/restrictions`, b.RH, { wifiConfig: true })).status, 403);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/sim-ack`, b.RH)).status, 403);
  assert.equal((await get('/api/admin/devices/9999/restrictions', b.RH)).status, 404);
  srv.close();
});

test('POST restrictions rejects non-boolean values with 400', async () => {
  const { srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: 1 })).status, 400);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: 'false' })).status, 400);
  const g = await (await get(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH)).json();
  assert.equal(g.wifiConfig, false);
  srv.close();
});

test('POST restrictions has replace semantics; owner can GET/POST (200)', async () => {
  const { srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: true, safeBoot: true })).status, 200);
  await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { usbTransfer: true });
  const g = await get(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH);
  assert.equal(g.status, 200);
  const m = await g.json();
  assert.equal(m.usbTransfer, true);
  assert.equal(m.wifiConfig, false);
  assert.equal(m.safeBoot, false);
  srv.close();
});

test('/devices hides SIM and raw JSON; sim event detail has no raw SIM; no-sim status keeps last_sim', async () => {
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  await post(`/api/admin/devices/${a.deviceId}/restrictions`, a.RH, { wifiConfig: true });
  await post('/api/device/status', a.DH, { sim: 'SECRET-SIM-1' });
  await post('/api/device/status', a.DH, { locked: false });
  assert.equal(db.prepare('SELECT last_sim FROM devices WHERE id=?').get(a.deviceId).last_sim, 'SECRET-SIM-1');
  assert.equal(events(db, a.deviceId, 'sim_changed').length, 0);
  await post('/api/device/status', a.DH, { sim: 'SECRET-SIM-2' });
  const ev = events(db, a.deviceId, 'sim_changed');
  assert.equal(ev.length, 1);
  assert.ok(!JSON.stringify(ev[0]).includes('SECRET-SIM'));
  const body = JSON.stringify(await (await get('/api/admin/devices', a.RH)).json());
  assert.ok(!body.includes('SECRET-SIM'));
  const [d] = JSON.parse(body);
  for (const k of ['last_sim', 'sim_changed_at', 'restrictions_json']) assert.ok(!(k in d), k);
  assert.equal(d.restrictions.wifiConfig, true);
  assert.equal(d.restrictionCount, 1);
  assert.equal(d.simChanged, true);
  srv.close();
});
