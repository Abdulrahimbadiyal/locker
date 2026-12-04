import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { hashToken } from '../src/auth.js';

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
    return { rt, deviceId: dev.id, enr, DH: { ...J, authorization: `Bearer ${enr.deviceToken}` }, RH: await login(email, 'pw123456') };
  };
  return { db, srv, post, get, mk, SH };
}

test('enrol returns smsSecret once, stores only its hash, keeps old fields', async () => {
  const { db, srv, mk } = await setup();
  const a = await mk('A', '1');
  assert.ok(a.enr.deviceToken && a.enr.deviceId);
  assert.equal(a.enr.lockMessage, 'pay up');
  assert.match(a.enr.smsSecret, /^[0-9a-f]{48}$/);
  assert.notEqual(a.enr.smsSecret, a.enr.deviceToken);
  const row = db.prepare('SELECT sms_secret_hash FROM devices WHERE id=?').get(a.deviceId);
  assert.equal(row.sms_secret_hash, hashToken(a.enr.smsSecret));
  const b = await mk('B', '2');
  assert.notEqual(b.enr.smsSecret, a.enr.smsSecret);
  srv.close();
});

test('POST /location stores, updates last location, rejects bad input', async () => {
  const { db, srv, post, mk } = await setup();
  const a = await mk('A', '1');
  assert.equal((await post('/api/device/location', J, { lat: 1, lng: 2 })).status, 401);
  const ok = await post('/api/device/location', a.DH, { lat: 12.97, lng: 77.59, accuracy: 8.5 });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  const noAcc = await post('/api/device/location', a.DH, { lat: 13, lng: 78 });
  assert.equal(noAcc.status, 200);
  const d = db.prepare('SELECT last_lat,last_lng,last_loc_at FROM devices WHERE id=?').get(a.deviceId);
  assert.equal(d.last_lat, 13); assert.equal(d.last_lng, 78); assert.ok(d.last_loc_at);
  for (const body of [{ lat: '1', lng: 2 }, { lat: 1 }, { lat: null, lng: 2 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 },
    { lat: 1, lng: 2, accuracy: 'x' }, {}]) {
    assert.equal((await post('/api/device/location', a.DH, body)).status, 400, JSON.stringify(body));
  }
  // JSON cannot carry NaN/Infinity: they serialize to null and are rejected
  const raw = await fetch(srv.address() && `http://127.0.0.1:${srv.address().port}/api/device/location`,
    { method: 'POST', headers: a.DH, body: JSON.stringify({ lat: Infinity, lng: NaN }) });
  assert.equal(raw.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM device_locations WHERE device_id=?').get(a.deviceId).n, 2);
  srv.close();
});

test('history is capped to the most recent 50 per device', async () => {
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const b = await mk('B', '2');
  await post('/api/device/location', b.DH, { lat: 5, lng: 5 });
  for (let i = 0; i < 55; i++) await post('/api/device/location', a.DH, { lat: i, lng: i });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM device_locations WHERE device_id=?').get(a.deviceId).n, 50);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM device_locations WHERE device_id=?').get(b.deviceId).n, 1);
  const list = await (await get(`/api/admin/devices/${a.deviceId}/locations`, a.RH)).json();
  assert.equal(list.length, 50);
  assert.equal(list[0].lat, 54);
  assert.equal(list[49].lat, 5);
  assert.deepEqual(Object.keys(list[0]).sort(), ['accuracy', 'at', 'lat', 'lng']);
  srv.close();
});

test('admin: lastLocation on /devices, retailer isolation, no secrets leaked', async () => {
  const { srv, post, get, mk, SH } = await setup();
  const a = await mk('A', '1');
  const b = await mk('B', '2');
  let devs = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(devs[0].lastLocation, null);
  await post('/api/device/location', a.DH, { lat: 1.5, lng: 2.5, accuracy: 3 });
  devs = await (await get('/api/admin/devices', a.RH)).json();
  assert.equal(devs.length, 1);
  assert.equal(devs[0].lastLocation.lat, 1.5);
  assert.equal(devs[0].lastLocation.lng, 2.5);
  assert.ok(devs[0].lastLocation.at);
  assert.equal((await get(`/api/admin/devices/${b.deviceId}/locations`, a.RH)).status, 403);
  assert.equal((await get('/api/admin/devices/9999/locations', a.RH)).status, 404);
  assert.equal((await get(`/api/admin/devices/${a.deviceId}/locations`, { ...J })).status, 401);
  const all = await (await get('/api/admin/devices', SH)).json();
  for (const body of [JSON.stringify(devs), JSON.stringify(all), JSON.stringify(await (await get(`/api/admin/devices/${a.deviceId}/locations`, a.RH)).json())]) {
    assert.ok(!body.includes('sms_secret_hash'));
    assert.ok(!body.includes('device_token_hash'));
    assert.ok(!body.includes(hashToken(a.enr.smsSecret)));
    assert.ok(!body.includes(a.enr.smsSecret));
  }
  assert.equal('last_lat' in all[0], false);
  srv.close();
});

test('/state offlineLockAfter: null, then earliest unpaid due + grace, additive', async () => {
  const { db, srv, post, get, mk, SH } = await setup();
  const a = await mk('A', '1');
  const st = async () => (await get('/api/device/state', a.DH)).json();
  let s = await st();
  assert.equal(s.offlineLockAfter, null);
  assert.equal(s.locked, false);
  assert.ok('restrictions' in s && 'alarm' in s);
  await post(`/api/admin/devices/${a.deviceId}/plan`, SH, { totalPrice: 3000, downPayment: 0, instalmentAmount: 1000, months: 3, startDate: '2026-01-15' });
  assert.equal((await st()).offlineLockAfter, null); // auto-lock disabled: no self-lock policy
  db.prepare("UPDATE settings SET value='1' WHERE key='auto_lock_enabled'").run();
  db.prepare("UPDATE settings SET value='3' WHERE key='auto_lock_grace_days'").run();
  const first = db.prepare('SELECT * FROM instalments ORDER BY seq').get();
  assert.equal(first.due_date, '2026-02-15');
  assert.equal((await st()).offlineLockAfter, '2026-02-18T00:00:00.000Z');
  // paying the first moves it to the next instalment
  db.prepare("UPDATE instalments SET paid_at='2026-02-01T00:00:00Z', status='paid' WHERE id=?").run(first.id);
  assert.equal((await st()).offlineLockAfter, '2026-03-18T00:00:00.000Z');
  // retailer grace override wins
  db.prepare('UPDATE retailers SET auto_lock_grace_days=5 WHERE id=?').run(a.rt.id);
  assert.equal((await st()).offlineLockAfter, '2026-03-20T00:00:00.000Z');
  // all paid: null
  db.prepare("UPDATE instalments SET paid_at='2026-03-01T00:00:00Z', status='paid'").run();
  assert.equal((await st()).offlineLockAfter, null);
  srv.close();
});

test('sms-command: signed text matches independent HMAC, validation, isolation, no leaks, event', async () => {
  const crypto = await import('node:crypto');
  const { db, srv, post, get, mk } = await setup();
  const a = await mk('A', '1');
  const b = await mk('B', '2');
  const r = await post(`/api/admin/devices/${a.deviceId}/sms-command`, a.RH, { cmd: 'LOCK' });
  assert.equal(r.status, 200);
  const out = await r.json();
  const m = out.text.match(/^LOCKER:(LOCK):(\d+):([0-9a-f]{64})$/);
  assert.ok(m, out.text);
  assert.ok(Math.abs(Number(m[2]) - Date.now() / 1000) < 10);
  const hash = db.prepare('SELECT sms_secret_hash FROM devices WHERE id=?').get(a.deviceId).sms_secret_hash;
  assert.equal(hash, hashToken(a.enr.smsSecret));
  // device-side derivation: key = sha256(rawSecret)
  const expected = crypto.createHmac('sha256', hashToken(a.enr.smsSecret)).update(`LOCK:${m[2]}`).digest('hex');
  assert.equal(m[3], expected);
  const un = await (await post(`/api/admin/devices/${a.deviceId}/sms-command`, a.RH, { cmd: 'UNLOCK' })).json();
  assert.match(un.text, /^LOCKER:UNLOCK:\d+:[0-9a-f]{64}$/);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/sms-command`, a.RH, { cmd: 'FOO' })).status, 400);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/sms-command`, a.RH, {})).status, 400);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/sms-command`, b.RH, { cmd: 'LOCK' })).status, 403);
  assert.equal((await post('/api/admin/devices/9999/sms-command', a.RH, { cmd: 'LOCK' })).status, 404);
  assert.equal((await post(`/api/admin/devices/${a.deviceId}/sms-command`, J, { cmd: 'LOCK' })).status, 401);
  db.prepare('UPDATE devices SET sms_secret_hash=NULL WHERE id=?').run(b.deviceId);
  assert.equal((await post(`/api/admin/devices/${b.deviceId}/sms-command`, b.RH, { cmd: 'LOCK' })).status, 409);
  const ev = db.prepare("SELECT detail_json FROM events WHERE device_id=? AND kind='sms_command_issued'").all(a.deviceId);
  assert.equal(ev.length, 2);
  assert.ok(!ev[0].detail_json.includes(m[3]));
  assert.deepEqual(JSON.parse(ev[0].detail_json), { cmd: 'LOCK' });
  const bodies = [JSON.stringify(await (await get('/api/admin/devices', a.RH)).json()),
    JSON.stringify(await (await get(`/api/admin/devices/${a.deviceId}/locations`, a.RH)).json())];
  for (const body of bodies) {
    assert.ok(!body.includes(hash));
    assert.ok(!body.includes(a.enr.smsSecret));
  }
  srv.close();
});

test('location: negative accuracy rejected, report is a heartbeat', async () => {
  const { db, srv, post, mk } = await setup();
  const a = await mk('A', '1');
  assert.equal((await post('/api/device/location', a.DH, { lat: 1, lng: 2, accuracy: -1 })).status, 400);
  assert.equal(db.prepare('SELECT online_last_seen FROM devices WHERE id=?').get(a.deviceId).online_last_seen, null);
  assert.equal((await post('/api/device/location', a.DH, { lat: 1, lng: 2, accuracy: 0 })).status, 200);
  const seen = db.prepare('SELECT online_last_seen s, last_loc_at l FROM devices WHERE id=?').get(a.deviceId);
  assert.ok(seen.s); assert.equal(seen.s, seen.l);
  srv.close();
});

test('offlineLockAfter: overdue is in the past, manual unlock skips, disabled is null', async () => {
  const { db, srv, post, get, mk, SH } = await setup();
  const a = await mk('A', '1');
  const st = async () => (await get('/api/device/state', a.DH)).json();
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  // overdue device: first instalment due ~40 days ago (start 3 months ago + 1 month = ~2 months back)
  db.prepare("UPDATE settings SET value='1' WHERE key='auto_lock_enabled'").run();
  db.prepare("UPDATE settings SET value='3' WHERE key='auto_lock_grace_days'").run();
  await post(`/api/admin/devices/${a.deviceId}/plan`, SH, { totalPrice: 3000, downPayment: 0, instalmentAmount: 1000, months: 3, startDate: day(-70) });
  const insts = db.prepare('SELECT * FROM instalments ORDER BY seq').all();
  const first = new Date(insts[0].due_date + 'T00:00:00Z').getTime() + 3 * 86400000;
  const second = new Date(insts[1].due_date + 'T00:00:00Z').getTime() + 3 * 86400000;
  assert.ok(first < Date.now());
  const s1 = await st();
  assert.equal(s1.offlineLockAfter, new Date(first).toISOString());
  assert.ok(new Date(s1.offlineLockAfter).getTime() < Date.now());
  // manual unlock after the first threshold: that instalment is skipped
  db.prepare('UPDATE devices SET manual_unlock_at=? WHERE id=?').run(new Date(first + 1000).toISOString(), a.deviceId);
  assert.equal((await st()).offlineLockAfter, new Date(second).toISOString());
  // unlock exactly at the threshold also skips it (<= since)
  db.prepare('UPDATE devices SET manual_unlock_at=? WHERE id=?').run(new Date(first).toISOString(), a.deviceId);
  assert.equal((await st()).offlineLockAfter, new Date(second).toISOString());
  // unlock after every threshold: null
  db.prepare('UPDATE devices SET manual_unlock_at=? WHERE id=?').run(new Date(Date.now() + 400 * 86400000).toISOString(), a.deviceId);
  assert.equal((await st()).offlineLockAfter, null);
  // auto-lock disabled: null
  db.prepare('UPDATE devices SET manual_unlock_at=NULL WHERE id=?').run(a.deviceId);
  db.prepare("UPDATE settings SET value='0' WHERE key='auto_lock_enabled'").run();
  assert.equal((await st()).offlineLockAfter, null);
  srv.close();
});
