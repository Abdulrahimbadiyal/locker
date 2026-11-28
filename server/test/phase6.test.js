import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import bcrypt from 'bcryptjs';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { can } from '../src/services/capabilities.js';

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
  const put = (path, H, body) => fetch(base + path, { method: 'PUT', headers: H, body: JSON.stringify(body || {}) });
  const get = (path, H) => fetch(base + path, { headers: H });
  const addAdmin = (email, role, retailerId) => db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(retailerId, email, bcrypt.hashSync('pw123456', 4), role, new Date().toISOString());
  const mk = async (name, imei) => {
    const rt = await (await post('/api/admin/retailers', SH, { name })).json();
    const keys = await (await post('/api/admin/license-keys', SH, { retailerId: rt.id, count: 2 })).json();
    const dev = await (await post('/api/admin/devices', SH, { licenseKey: keys[0].key, imei, model: 'm', phoneNumber: '9' })).json();
    addAdmin(`r${rt.id}@x.y`, 'retailer', rt.id);
    addAdmin(`s${rt.id}@x.y`, 'staff', rt.id);
    return { rt, keys, deviceId: dev.id, RH: await login(`r${rt.id}@x.y`, 'pw123456'), TH: await login(`s${rt.id}@x.y`, 'pw123456') };
  };
  const plan = (id, H, startDate) => post(`/api/admin/devices/${id}/plan`, H,
    { totalPrice: 30000, downPayment: 0, instalmentAmount: 10000, months: 3, startDate });
  return { db, srv, post, put, get, mk, SH, plan, login, addAdmin };
}

test('can() capability map', () => {
  assert.equal(can('super', 'anything'), true);
  assert.equal(can('retailer', 'create_plan'), true);
  assert.equal(can('staff', 'create_plan'), false);
  assert.equal(can('staff', 'operate'), true);
  assert.equal(can('nobody', 'view'), false);
});

test('staff blocked on forbidden routes (403), allowed on operate/view routes', async () => {
  const { db, srv, post, put, get, mk, plan } = await setup();
  const a = await mk('A', '1');
  await plan(a.deviceId, a.RH, '2030-01-01');
  const T = a.TH, id = a.deviceId;
  assert.equal((await post('/api/admin/license-keys', T, { retailerId: a.rt.id })).status, 403);
  assert.equal((await post('/api/admin/devices', T, { licenseKey: a.keys[1].key, imei: '9' })).status, 403);
  assert.equal((await plan(id, T, '2030-01-01')).status, 403);
  assert.equal((await put('/api/admin/automation-settings', T, { autoLockEnabled: true, graceDays: 1 })).status, 403);
  assert.equal((await post(`/api/admin/devices/${id}/app-policy`, T, { blockedPackages: [] })).status, 403);
  assert.equal((await post(`/api/admin/devices/${id}/restrictions`, T, {})).status, 403);
  assert.equal((await post(`/api/admin/devices/${id}/sms-command`, T, { cmd: 'LOCK' })).status, 403);
  assert.equal((await post('/api/admin/admins', T, { email: 'q@q.q', password: 'x', role: 'staff' })).status, 403);
  assert.equal((await get('/api/admin/admins', T)).status, 403);
  assert.equal((await post('/api/admin/run-automation', T)).status, 403);
  // allowed
  assert.equal((await get('/api/admin/devices', T)).status, 200);
  assert.equal((await get('/api/admin/reports/summary', T)).status, 200);
  assert.equal((await get('/api/admin/reports/events', T)).status, 200);
  assert.equal((await post(`/api/admin/devices/${id}/lock`, T)).status, 200);
  assert.equal((await post(`/api/admin/devices/${id}/unlock`, T)).status, 200);
  assert.equal((await post(`/api/admin/devices/${id}/remind`, T, {})).status, 200);
  assert.equal((await post(`/api/admin/devices/${id}/alarm`, T)).status, 200);
  assert.equal((await post(`/api/admin/devices/${id}/message`, T, { lockMessage: 'hi' })).status, 200);
  assert.equal((await get(`/api/admin/devices/${id}/notifications`, T)).status, 200);
  assert.equal((await get(`/api/admin/devices/${id}/locations`, T)).status, 200);
  const inst = db.prepare('SELECT id FROM instalments ORDER BY id').all();
  assert.equal((await post(`/api/admin/instalments/${inst[0].id}/payment-link`, T)).status, 200);
  assert.equal((await post(`/api/admin/instalments/${inst[0].id}/pay`, T)).status, 200);
  srv.close();
});

test('retailer keeps its abilities; staff still retailer-isolated', async () => {
  const { srv, post, put, get, mk, plan } = await setup();
  const a = await mk('A', '1'); const b = await mk('B', '2');
  assert.equal((await plan(a.deviceId, a.RH, '2030-01-01')).status, 201);
  assert.equal((await put('/api/admin/automation-settings', a.RH, { autoLockEnabled: true, graceDays: 2 })).status, 200);
  assert.equal((await post(`/api/admin/devices/${b.deviceId}/lock`, a.TH)).status, 403);
  assert.equal((await get(`/api/admin/devices/${b.deviceId}/notifications`, a.TH)).status, 403);
  srv.close();
});

test('super creates retailer and staff admins; validation; no hash leak', async () => {
  const { srv, post, get, mk, SH, login } = await setup();
  const a = await mk('A', '1');
  const r1 = await post('/api/admin/admins', SH, { email: 'n1@x.y', password: 'pw123456', role: 'retailer', retailerId: a.rt.id });
  assert.equal(r1.status, 201);
  const body = await r1.json();
  assert.equal(body.role, 'retailer'); assert.equal(body.password_hash, undefined);
  assert.equal((await post('/api/admin/admins', SH, { email: 'n2@x.y', password: 'pw123456', role: 'staff', retailerId: a.rt.id })).status, 201);
  assert.equal((await post('/api/admin/admins', SH, { email: 'n1@x.y', password: 'pw123456', role: 'staff', retailerId: a.rt.id })).status, 409);
  assert.equal((await post('/api/admin/admins', SH, { email: 'n3@x.y', password: 'pw123456', role: 'super', retailerId: a.rt.id })).status, 400);
  assert.equal((await post('/api/admin/admins', SH, { email: 'n3@x.y', password: 'pw123456', role: 'staff', retailerId: 999 })).status, 400);
  assert.equal((await post('/api/admin/admins', SH, { email: 'n3@x.y', role: 'staff', retailerId: a.rt.id })).status, 400);
  const list = await (await get('/api/admin/admins', SH)).json();
  assert.ok(list.length >= 5);
  assert.ok(list.every(x => x.password_hash === undefined));
  const H = await login('n2@x.y', 'pw123456'); // new staff can log in
  assert.equal((await get('/api/admin/devices', H)).status, 200);
  srv.close();
});

test('retailer creates staff only in its own retailer; list scoped', async () => {
  const { srv, post, get, mk } = await setup();
  const a = await mk('A', '1'); const b = await mk('B', '2');
  const r = await post('/api/admin/admins', a.RH, { email: 'ns@x.y', password: 'pw123456', role: 'retailer', retailerId: b.rt.id });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.equal(body.role, 'staff'); assert.equal(body.retailerId, a.rt.id);
  const list = await (await get('/api/admin/admins', a.RH)).json();
  assert.ok(list.length >= 3 && list.every(x => x.retailer_id === a.rt.id && x.password_hash === undefined));
  assert.ok(!list.some(x => x.email === `r${b.rt.id}@x.y`));
  srv.close();
});

test('admins: role/retailer forced for retailer, null-retailer 403, password min, email normalized', async () => {
  const { srv, post, mk, addAdmin, login } = await setup();
  const a = await mk('A', '1'); const b = await mk('B', '2');
  const r = await post('/api/admin/admins', a.RH, { email: 'f@x.y', password: 'pw123456', role: 'super', retailerId: b.rt.id });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.equal(body.role, 'staff'); assert.equal(body.retailerId, a.rt.id);
  addAdmin('orphan@x.y', 'retailer', null);
  const O = await login('orphan@x.y', 'pw123456');
  assert.equal((await post('/api/admin/admins', O, { email: 'o@x.y', password: 'pw123456' })).status, 403);
  assert.equal((await post('/api/admin/admins', a.RH, { email: 'short@x.y', password: '1234567' })).status, 400);
  const up = await post('/api/admin/admins', a.RH, { email: ' Mixed@X.Y ', password: 'pw123456' });
  assert.equal(up.status, 201);
  assert.equal((await up.json()).email, 'mixed@x.y');
  assert.equal((await post('/api/admin/admins', a.RH, { email: 'mixed@x.y', password: 'pw123456' })).status, 409);
  srv.close();
});

test('reports: impossible dates are 400, not 500', async () => {
  const { srv, get, mk } = await setup();
  const a = await mk('A', '1');
  assert.equal((await get('/api/admin/reports/events?to=2026-13-45', a.RH)).status, 400);
  assert.equal((await get('/api/admin/reports/events?from=2026-02-30', a.RH)).status, 400);
  assert.equal((await get('/api/admin/reports/summary?to=2026-13-45', a.RH)).status, 400);
  srv.close();
});

test('reports summary: numbers correct and scoped', async () => {
  const { db, srv, post, get, mk, SH, plan } = await setup();
  const a = await mk('A', '1'); const b = await mk('B', '2');
  await plan(a.deviceId, a.RH, '2020-01-01'); // all 3 instalments past due
  await plan(b.deviceId, b.RH, '2030-01-01');
  const insts = db.prepare('SELECT i.id FROM instalments i JOIN emi_plans p ON p.id=i.plan_id WHERE p.device_id=? ORDER BY seq').all(a.deviceId);
  await post(`/api/admin/instalments/${insts[0].id}/pay`, a.RH);
  await post(`/api/admin/devices/${a.deviceId}/lock`, a.RH);
  db.prepare('UPDATE devices SET online_last_seen=? WHERE id=?').run(new Date().toISOString(), a.deviceId);
  const s = await (await get('/api/admin/reports/summary', a.RH)).json();
  assert.equal(s.total, 1); assert.equal(s.locked, 1); assert.equal(s.unlocked, 0);
  assert.equal(s.online, 1); assert.equal(s.overdue, 1);
  assert.equal(s.outstandingBalance, 20000); assert.equal(s.collections, 10000);
  const sb = await (await get('/api/admin/reports/summary', b.RH)).json();
  assert.equal(sb.total, 1); assert.equal(sb.overdue, 0); assert.equal(sb.outstandingBalance, 30000);
  assert.equal(sb.collections, 0); assert.equal(sb.online, 0);
  const all = await (await get('/api/admin/reports/summary', SH)).json();
  assert.equal(all.total, 2); assert.equal(all.outstandingBalance, 50000);
  // date range excludes today
  const none = await (await get('/api/admin/reports/summary?from=2000-01-01&to=2000-12-31', a.RH)).json();
  assert.equal(none.collections, 0);
  const today = new Date().toISOString().slice(0, 10);
  const inr = await (await get(`/api/admin/reports/summary?from=${today}&to=${today}`, a.RH)).json();
  assert.equal(inr.collections, 10000);
  assert.equal((await get('/api/admin/reports/summary?from=bad', a.RH)).status, 400);
  srv.close();
});

test('reports events: scoped and filtered', async () => {
  const { srv, post, get, mk, SH } = await setup();
  const a = await mk('A', '1'); const b = await mk('B', '2');
  await post(`/api/admin/devices/${a.deviceId}/lock`, a.RH);
  await post(`/api/admin/devices/${a.deviceId}/alarm`, a.RH);
  await post(`/api/admin/devices/${b.deviceId}/lock`, b.RH);
  const ev = await (await get('/api/admin/reports/events', a.RH)).json();
  assert.ok(ev.length >= 3);
  assert.ok(ev.every(e => e.deviceId === a.deviceId));
  assert.ok(ev.some(e => e.kind === 'locked'));
  const locked = await (await get('/api/admin/reports/events?kind=locked', a.TH)).json();
  assert.ok(locked.length === 1 && locked[0].kind === 'locked');
  // another retailer's device filter leaks nothing
  const leak = await (await get(`/api/admin/reports/events?deviceId=${b.deviceId}`, a.RH)).json();
  assert.deepEqual(leak, []);
  const sup = await (await get(`/api/admin/reports/events?deviceId=${b.deviceId}&kind=locked`, SH)).json();
  assert.equal(sup.length, 1);
  const day = new Date().toISOString().slice(0, 10);
  assert.ok((await (await get(`/api/admin/reports/events?from=${day}&to=${day}`, a.RH)).json()).length >= 3);
  assert.deepEqual(await (await get('/api/admin/reports/events?to=2000-01-01', a.RH)).json(), []);
  assert.equal((await get('/api/admin/reports/events?deviceId=x', a.RH)).status, 400);
  assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/api/admin/reports/events`)).status, 401);
  srv.close();
});

test('existing admins table is migrated to allow staff, keeping rows', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const os = await import('node:os'); const fs = await import('node:fs'); const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-'));
  const file = path.join(dir, 't.sqlite');
  const raw = new DatabaseSync(file);
  raw.exec(`CREATE TABLE admins (id INTEGER PRIMARY KEY, retailer_id INTEGER, email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('super','retailer')), created_at TEXT NOT NULL);
    INSERT INTO admins(email,password_hash,role,created_at) VALUES('x@y.z','h','super','t');`);
  raw.close();
  const db = openDb(file);
  db.prepare("INSERT INTO admins(email,password_hash,role,created_at) VALUES('s@y.z','h','staff','t')").run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admins').get().n, 2);
  assert.equal(db.prepare("SELECT role FROM admins WHERE email='x@y.z'").get().role, 'super');
  db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
