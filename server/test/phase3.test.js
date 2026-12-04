import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { evaluateDevice, runAll } from '../src/services/automation.js';
import { notify } from '../src/services/notifications.js';
import { StubPaymentProvider } from '../src/services/payments.js';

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
  const mk = async (name) => {
    const rt = await (await post('/api/admin/retailers', SH, { name })).json();
    const keys = await (await post('/api/admin/license-keys', SH, { retailerId: rt.id })).json();
    const dev = await (await post('/api/admin/devices', SH, { licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9', lockMessage: 'pay up' })).json();
    const enr = await (await post('/api/device/enrol', J, { licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9', consent: { agreed: true, customerName: 'C' } })).json();
    const email = `r${rt.id}@x.y`;
    db.prepare('INSERT INTO admins(retailer_id,email,password_hash,role,created_at) VALUES(?,?,?,?,?)')
      .run(rt.id, email, (await import('bcryptjs')).default.hashSync('pw123456', 4), 'retailer', new Date().toISOString());
    return { retailerId: rt.id, deviceId: dev.id, DH: { ...J, authorization: `Bearer ${enr.deviceToken}` }, RH: await login(email, 'pw123456') };
  };
  return { db, srv, base, SH, post, mk };
}

// plan whose instalment seq1 is due on `due` (YYYY-MM-DD); start one month earlier
function planDueOn(db, deviceId, due) {
  const [y, m, d] = due.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 2, d)).toISOString().slice(0, 10);
  const p = db.prepare('INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date) VALUES(?,?,?,?,?,?)')
    .run(deviceId, 20000, 0, 10000, 2, start);
  const ins = db.prepare("INSERT INTO instalments(plan_id,seq,due_date,amount,status) VALUES(?,?,?,?,'due')");
  const i1 = ins.run(p.lastInsertRowid, 1, due, 10000).lastInsertRowid;
  ins.run(p.lastInsertRowid, 2, '2099-01-01', 10000);
  return i1;
}
const enable = (db, rid, grace) => db.prepare('UPDATE retailers SET auto_lock_enabled=1, auto_lock_grace_days=? WHERE id=?').run(grace, rid);
const status = (db, id) => db.prepare('SELECT status FROM devices WHERE id=?').get(id).status;

test('schema: notifications, settings, retailer columns, new command types', () => {
  const db = openDb(':memory:');
  const cols = db.prepare('PRAGMA table_info(retailers)').all().map(c => c.name);
  assert.ok(cols.includes('auto_lock_enabled') && cols.includes('auto_lock_grace_days'));
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.ok(names.includes('notifications') && names.includes('settings'));
  db.prepare("INSERT INTO retailers(id,name,created_at) VALUES(1,'r','x')").run();
  db.prepare("INSERT INTO devices(id,retailer_id) VALUES(1,1)").run();
  for (const t of ['REMIND', 'ALARM', 'SET_MESSAGE']) {
    db.prepare("INSERT INTO commands(device_id,type,created_at) VALUES(1,?,'x')").run(t);
  }
});

test('commands CHECK is migrated on a pre-Phase-3 database', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const os = await import('node:os'); const path = await import('node:path'); const fs = await import('node:fs');
  const f = path.join(os.tmpdir(), `lk-${Date.now()}.sqlite`);
  const old = new DatabaseSync(f);
  old.exec(`CREATE TABLE devices (id INTEGER PRIMARY KEY);
    CREATE TABLE commands (id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL, type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING')), payload_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, acked_at TEXT, result_json TEXT);
    INSERT INTO devices(id) VALUES(1); INSERT INTO commands(device_id,type,created_at) VALUES(1,'LOCK','x');`);
  old.close();
  const db = openDb(f);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM commands').get().n, 1);
  db.prepare("INSERT INTO commands(device_id,type,created_at) VALUES(1,'ALARM','x')").run();
  db.close(); fs.unlinkSync(f);
});

test('auto-lock: overdue by grace locks, enqueues LOCK, logs auto_locked', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2026-01-10');
    enable(db, a.retailerId, 3);
    // 2 days overdue: inside grace
    evaluateDevice(db, a.deviceId, new Date('2026-01-12T12:00:00Z'));
    assert.equal(status(db, a.deviceId), 'unlocked');
    // 3 days overdue: locks
    const r = evaluateDevice(db, a.deviceId, new Date('2026-01-13T00:00:00Z'));
    assert.equal(r.autoLocked, true);
    assert.equal(status(db, a.deviceId), 'locked');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM commands WHERE device_id=? AND type='LOCK'").get(a.deviceId).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE device_id=? AND kind='auto_locked'").get(a.deviceId).n, 1);
    // already locked: no second LOCK
    evaluateDevice(db, a.deviceId, new Date('2026-01-20T00:00:00Z'));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM commands WHERE device_id=? AND type='LOCK'").get(a.deviceId).n, 1);
  } finally { srv.close(); }
});

test('auto-lock respects disabled setting and global default is off', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2026-01-10');
    evaluateDevice(db, a.deviceId, new Date('2026-03-01T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'unlocked');
    db.prepare("UPDATE settings SET value='1' WHERE key='auto_lock_enabled'").run();
    db.prepare("UPDATE settings SET value='0' WHERE key='auto_lock_grace_days'").run();
    evaluateDevice(db, a.deviceId, new Date('2026-03-01T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'locked');
  } finally { srv.close(); }
});

test('manual unlock is not undone by the next evaluation', async () => {
  const { db, srv, mk, post } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2026-01-10');
    enable(db, a.retailerId, 0);
    evaluateDevice(db, a.deviceId, new Date('2026-01-11T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'locked');
    await post(`/api/admin/devices/${a.deviceId}/unlock`, a.RH);
    assert.equal(status(db, a.deviceId), 'unlocked');
    evaluateDevice(db, a.deviceId, new Date(Date.now() + 1000));
    assert.equal(status(db, a.deviceId), 'unlocked');
  } finally { srv.close(); }
});

test('reminders: once per instalment per stage, idempotent', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2026-01-10');
    const count = (stage) => db.prepare('SELECT COUNT(*) n FROM notifications WHERE instalment_id=? AND stage=?').get(inst, stage).n;
    evaluateDevice(db, a.deviceId, new Date('2026-01-01T00:00:00Z')); // 9 days out
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notifications').get().n, 0);
    evaluateDevice(db, a.deviceId, new Date('2026-01-07T08:00:00Z'));
    evaluateDevice(db, a.deviceId, new Date('2026-01-08T08:00:00Z'));
    assert.equal(count('upcoming'), 1);
    evaluateDevice(db, a.deviceId, new Date('2026-01-10T08:00:00Z'));
    evaluateDevice(db, a.deviceId, new Date('2026-01-10T20:00:00Z'));
    assert.equal(count('due'), 1);
    evaluateDevice(db, a.deviceId, new Date('2026-01-11T08:00:00Z'));
    evaluateDevice(db, a.deviceId, new Date('2026-01-15T08:00:00Z'));
    assert.equal(count('overdue'), 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notifications').get().n, 3);
  } finally { srv.close(); }
});

test('notify: stub provider records a row and is idempotent per (instalment, stage)', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2026-01-10');
    const n1 = notify(db, { deviceId: a.deviceId, instalmentId: inst, channel: 'sms', stage: 'due', template: 'reminder_due', data: { amount: 100, dueDate: 'x' } });
    assert.equal(n1.created, true);
    assert.equal(n1.status, 'sent');
    const n2 = notify(db, { deviceId: a.deviceId, instalmentId: inst, channel: 'sms', stage: 'due', template: 'reminder_due', data: {} });
    assert.equal(n2.created, false);
    assert.equal(n2.id, n1.id);
  } finally { srv.close(); }
});

test('runAll evaluates every device', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A'); const b = await mk('B');
    planDueOn(db, a.deviceId, '2026-01-10'); planDueOn(db, b.deviceId, '2026-01-10');
    enable(db, a.retailerId, 0); enable(db, b.retailerId, 0);
    const out = runAll(db, new Date('2026-01-11T00:00:00Z'));
    assert.equal(out.autoLocked, 2);
    assert.equal(out.reminders, 2);
  } finally { srv.close(); }
});

test('/state returns pendingNotifications and alarm; ack removes the notification', async () => {
  const { db, srv, base, mk, post } = await setup();
  try {
    const a = await mk('A');
    let st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.deepEqual(st.pendingNotifications, []);
    assert.equal(st.alarm, false);
    assert.equal(st.locked, false);
    assert.ok('blockedPackages' in st && 'cameraDisabled' in st && 'lockMessage' in st && 'contact' in st);
    await post(`/api/admin/devices/${a.deviceId}/remind`, a.RH, { title: 'Hi', body: 'Pay now' });
    await post(`/api/admin/devices/${a.deviceId}/alarm`, a.RH);
    st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.pendingNotifications.length, 1);
    assert.deepEqual(Object.keys(st.pendingNotifications[0]).sort(), ['body', 'id', 'kind', 'title']);
    assert.equal(st.pendingNotifications[0].title, 'Hi');
    assert.equal(st.alarm, true);
    const cmds = await (await fetch(base + '/api/device/commands', { headers: a.DH })).json();
    assert.deepEqual(cmds.map(c => c.type), ['ALARM']); // remind uses the push path only
    for (const c of cmds) {
      const r = await post(`/api/device/commands/${c.id}/ack`, a.DH, { ok: true });
      assert.equal(r.status, 200);
    }
    const ack = await post(`/api/device/notifications/${st.pendingNotifications[0].id}/ack`, a.DH);
    assert.equal(ack.status, 200);
    st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.deepEqual(st.pendingNotifications, []);
    assert.equal(st.alarm, false);
    assert.equal(db.prepare('SELECT status FROM notifications').get().status, 'delivered');
  } finally { srv.close(); }
});

test('notification ack is scoped to the calling device', async () => {
  const { srv, base, mk, post } = await setup();
  try {
    const a = await mk('A'); const b = await mk('B');
    const r = await (await post(`/api/admin/devices/${a.deviceId}/remind`, a.RH)).json();
    const bad = await post(`/api/device/notifications/${r.notificationId}/ack`, b.DH);
    assert.equal(bad.status, 404);
    const st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.pendingNotifications.length, 1);
    assert.equal((await post(`/api/device/notifications/${r.notificationId}/ack`, J)).status, 401);
  } finally { srv.close(); }
});

test('polling /state drives auto-lock', async () => {
  const { db, srv, base, mk } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2020-01-10');
    enable(db, a.retailerId, 1);
    const st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.locked, true);
    assert.ok(st.pendingNotifications.some(n => n.kind === 'overdue'));
    const cmds = await (await fetch(base + '/api/device/commands', { headers: a.DH })).json();
    assert.ok(cmds.some(c => c.type === 'LOCK'));
  } finally { srv.close(); }
});

test('automation settings: retailer sets own, super sets global, validation, isolation', async () => {
  const { db, srv, base, SH, mk } = await setup();
  try {
    const a = await mk('A'); const b = await mk('B');
    const put = (H, body) => fetch(base + '/api/admin/automation-settings', { method: 'PUT', headers: H, body: JSON.stringify(body) });
    let g = await (await fetch(base + '/api/admin/automation-settings', { headers: a.RH })).json();
    assert.equal(g.autoLockEnabled, false);
    assert.equal(g.graceDays, 3);
    assert.equal((await put(a.RH, { autoLockEnabled: true, graceDays: 5 })).status, 200);
    g = await (await fetch(base + '/api/admin/automation-settings', { headers: a.RH })).json();
    assert.equal(g.autoLockEnabled, true);
    assert.equal(g.graceDays, 5);
    const gb = await (await fetch(base + '/api/admin/automation-settings', { headers: b.RH })).json();
    assert.equal(gb.autoLockEnabled, false);
    assert.equal((await put(SH, { autoLockEnabled: true, graceDays: 7 })).status, 200);
    const gs = await (await fetch(base + '/api/admin/automation-settings', { headers: SH })).json();
    assert.equal(gs.graceDays, 7);
    // retailer B inherits the new global, retailer A keeps its own
    const gb2 = await (await fetch(base + '/api/admin/automation-settings', { headers: b.RH })).json();
    assert.equal(gb2.graceDays, 7);
    assert.equal(gb2.autoLockEnabled, true);
    const ga2 = await (await fetch(base + '/api/admin/automation-settings', { headers: a.RH })).json();
    assert.equal(ga2.graceDays, 5);
    assert.equal((await put(a.RH, { autoLockEnabled: 'yes', graceDays: 5 })).status, 400);
    assert.equal((await put(a.RH, { autoLockEnabled: true, graceDays: -1 })).status, 400);
    assert.equal((await fetch(base + '/api/admin/automation-settings')).status, 401);
  } finally { srv.close(); }
});

test('run-automation is retailer scoped; super runs all', async () => {
  const { db, srv, mk, post, SH } = await setup();
  try {
    const a = await mk('A'); const b = await mk('B');
    planDueOn(db, a.deviceId, '2020-01-10'); planDueOn(db, b.deviceId, '2020-01-10');
    enable(db, a.retailerId, 0); enable(db, b.retailerId, 0);
    const r = await (await post('/api/admin/run-automation', a.RH)).json();
    assert.equal(r.autoLocked, 1);
    assert.equal(status(db, a.deviceId), 'locked');
    assert.equal(status(db, b.deviceId), 'unlocked');
    const s = await (await post('/api/admin/run-automation', SH)).json();
    assert.equal(s.autoLocked, 1);
    assert.equal(status(db, b.deviceId), 'locked');
    assert.equal((await post('/api/admin/run-automation', J)).status, 401);
  } finally { srv.close(); }
});

test('admin remind/alarm/message update state and enqueue commands', async () => {
  const { db, srv, base, mk, post } = await setup();
  try {
    const a = await mk('A');
    const m = await post(`/api/admin/devices/${a.deviceId}/message`, a.RH, { lockMessage: 'Call us', contactNumber: '555' });
    assert.equal(m.status, 200);
    const d = db.prepare('SELECT lock_message, contact_number FROM devices WHERE id=?').get(a.deviceId);
    assert.equal(d.lock_message, 'Call us');
    assert.equal(d.contact_number, '555');
    const cmd = db.prepare("SELECT payload_json FROM commands WHERE device_id=? AND type='SET_MESSAGE'").get(a.deviceId);
    assert.equal(JSON.parse(cmd.payload_json).lockMessage, 'Call us');
    const st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.lockMessage, 'Call us');
    assert.equal(st.contact, '555');
    assert.equal((await post(`/api/admin/devices/${a.deviceId}/message`, a.RH, {})).status, 400);
    assert.equal((await post(`/api/admin/devices/${a.deviceId}/message`, a.RH, { lockMessage: '  ' })).status, 400);
    const list = await (await fetch(base + `/api/admin/devices/${a.deviceId}/notifications`, { headers: a.RH })).json();
    assert.deepEqual(list, []);
    await post(`/api/admin/devices/${a.deviceId}/remind`, a.RH);
    const list2 = await (await fetch(base + `/api/admin/devices/${a.deviceId}/notifications`, { headers: a.RH })).json();
    assert.equal(list2.length, 1);
    assert.equal(list2[0].channel, 'push');
  } finally { srv.close(); }
});

test('retailer isolation on remind/alarm/message/notifications/payment-link', async () => {
  const { db, srv, base, mk, post } = await setup();
  try {
    const a = await mk('A'); const b = await mk('B');
    const inst = planDueOn(db, a.deviceId, '2026-01-10');
    for (const p of ['remind', 'alarm', 'message']) {
      assert.equal((await post(`/api/admin/devices/${a.deviceId}/${p}`, b.RH, { lockMessage: 'x' })).status, 403);
    }
    assert.equal((await fetch(base + `/api/admin/devices/${a.deviceId}/notifications`, { headers: b.RH })).status, 403);
    assert.equal((await post(`/api/admin/instalments/${inst}/payment-link`, b.RH)).status, 403);
    assert.equal((await post('/api/admin/instalments/9999/payment-link', a.RH)).status, 404);
    assert.equal((await post('/api/admin/devices/9999/alarm', a.RH)).status, 404);
    const ok = await (await post(`/api/admin/instalments/${inst}/payment-link`, a.RH)).json();
    assert.equal(ok.url, `/_stub/pay/${inst}`);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM commands WHERE device_id=?').get(a.deviceId).n, 0);
  } finally { srv.close(); }
});

test('stub payment provider verifies the fixed test signature', () => {
  const p = new StubPaymentProvider();
  assert.equal(p.createPaymentLink(5), '/_stub/pay/5');
  assert.equal(p.verifyWebhook({ signature: 'test-sig' }), true);
  assert.equal(p.verifyWebhook({ signature: 'nope' }), false);
  assert.equal(p.verifyWebhook(undefined), false);
});

test('webhook marks paid and auto-unlocks; bad signature rejected; repeat is harmless', async () => {
  const { db, srv, base, mk, post } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2020-01-10');
    db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(a.deviceId);
    const bad = await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'wrong' });
    assert.equal(bad.status, 401);
    assert.equal(db.prepare('SELECT paid_at FROM instalments WHERE id=?').get(inst).paid_at, null);
    const ok = await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'test-sig' });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, autoUnlocked: true });
    assert.equal(status(db, a.deviceId), 'unlocked');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM commands WHERE device_id=? AND type='UNLOCK'").get(a.deviceId).n, 1);
    const again = await (await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'test-sig' })).json();
    assert.equal(again.ok, true);
    assert.equal(again.autoUnlocked, false);
    assert.equal((await post('/api/payments/webhook', J, { instalmentId: 9999, status: 'paid', signature: 'test-sig' })).status, 404);
    assert.equal((await post('/api/payments/webhook', J, { instalmentId: inst, status: 'failed', signature: 'test-sig' })).status, 400);
  } finally { srv.close(); }
});

test('admin pay route still auto-unlocks via the shared helper', async () => {
  const { db, srv, mk, post } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2020-01-10');
    db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(a.deviceId);
    const r = await (await post(`/api/admin/instalments/${inst}/pay`, a.RH)).json();
    assert.deepEqual(r, { paid: true, autoUnlocked: true });
  } finally { srv.close(); }
});

test('manual unlock, then a later instalment crossing overdue+grace auto-locks again', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2026-01-10');
    db.prepare("UPDATE instalments SET due_date='2026-02-10' WHERE seq=2").run();
    enable(db, a.retailerId, 0);
    evaluateDevice(db, a.deviceId, new Date('2026-01-11T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'locked');
    db.prepare("UPDATE devices SET status='unlocked', manual_unlock_at='2026-01-12T00:00:00Z' WHERE id=?").run(a.deviceId);
    evaluateDevice(db, a.deviceId, new Date('2026-01-13T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'unlocked');
    evaluateDevice(db, a.deviceId, new Date('2026-02-11T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'locked');
  } finally { srv.close(); }
});

test('an automation error does not break GET /state or /commands', async () => {
  const { db, srv, base, mk } = await setup();
  const orig = console.error; console.error = () => {};
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2020-01-10');
    db.exec('DROP TABLE settings'); // makes evaluateDevice throw
    assert.throws(() => evaluateDevice(db, a.deviceId, new Date()));
    const st = await fetch(base + '/api/device/state', { headers: a.DH });
    assert.equal(st.status, 200);
    assert.equal((await st.json()).locked, false);
    assert.equal((await fetch(base + '/api/device/commands', { headers: a.DH })).status, 200);
  } finally { console.error = orig; srv.close(); }
});

test('webhook on an already-unlocked device returns ok without unlock', async () => {
  const { db, srv, mk, post } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2020-01-10');
    const r = await (await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'test-sig' })).json();
    assert.deepEqual(r, { ok: true, autoUnlocked: false });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM commands WHERE type='UNLOCK'").get().n, 0);
  } finally { srv.close(); }
});

test('webhook is 404 when stub payments are not enabled (production default)', async () => {
  const { db, srv, mk, post } = await setup();
  const prev = { n: process.env.NODE_ENV, e: process.env.ENABLE_STUB_PAYMENTS };
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2020-01-10');
    process.env.NODE_ENV = 'production'; delete process.env.ENABLE_STUB_PAYMENTS;
    const r = await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'test-sig' });
    assert.equal(r.status, 404);
    assert.equal(db.prepare('SELECT paid_at FROM instalments WHERE id=?').get(inst).paid_at, null);
    // enabled explicitly in production, but the default signature is not accepted without STUB_PAYMENT_SIGNATURE
    process.env.ENABLE_STUB_PAYMENTS = '1';
    assert.equal((await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'test-sig' })).status, 401);
    process.env.STUB_PAYMENT_SIGNATURE = 'custom-sig';
    assert.equal((await post('/api/payments/webhook', J, { instalmentId: inst, status: 'paid', signature: 'custom-sig' })).status, 200);
  } finally {
    delete process.env.STUB_PAYMENT_SIGNATURE;
    for (const [k, v] of [['NODE_ENV', prev.n], ['ENABLE_STUB_PAYMENTS', prev.e]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    srv.close();
  }
});

test('automation skips unenrolled devices', async () => {
  const { db, srv, mk } = await setup();
  try {
    const a = await mk('A');
    planDueOn(db, a.deviceId, '2020-01-10');
    enable(db, a.retailerId, 0);
    db.prepare('UPDATE devices SET device_token_hash=NULL, enrolled_at=NULL WHERE id=?').run(a.deviceId);
    evaluateDevice(db, a.deviceId, new Date('2020-02-01T00:00:00Z'));
    assert.equal(status(db, a.deviceId), 'unlocked');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notifications').get().n, 0);
  } finally { srv.close(); }
});

test('/state hides reminders for paid instalments and alarms older than 10 minutes', async () => {
  const { db, srv, base, mk, post } = await setup();
  try {
    const a = await mk('A');
    const inst = planDueOn(db, a.deviceId, '2020-01-10');
    evaluateDevice(db, a.deviceId, new Date('2020-01-11T00:00:00Z'));
    let st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.ok(st.pendingNotifications.length >= 1);
    db.prepare("UPDATE instalments SET paid_at='x', status='paid' WHERE id=?").run(inst);
    st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.pendingNotifications.length, 0);
    await post(`/api/admin/devices/${a.deviceId}/alarm`, a.RH);
    db.prepare("UPDATE commands SET created_at='2020-01-01T00:00:00.000Z' WHERE type='ALARM'").run();
    st = await (await fetch(base + '/api/device/state', { headers: a.DH })).json();
    assert.equal(st.alarm, false);
  } finally { srv.close(); }
});
