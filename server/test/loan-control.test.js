// Loan acknowledgement and an end-to-end pass over every control, driven the way the
// Locker Control page drives it: an admin on one side, a device client ("client 2") on the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

const J = { 'content-type': 'application/json' };
const monthsAgo = (n, extraDays = 1) => {
  const d = new Date(); d.setUTCMonth(d.getUTCMonth() - n); d.setUTCDate(d.getUTCDate() - extraDays);
  return d.toISOString().slice(0, 10);
};

// A financed phone: 10 x Rs 2,000 with three instalments already overdue.
async function financedDevice() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, headers, body) => {
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null), res };
  };
  const login = await call('POST', '/api/admin/login', J, { email: 'a@b.c', password: 'pw123456' });
  const H = { ...J, cookie: login.res.headers.get('set-cookie').split(';')[0] };
  const rt = (await call('POST', '/api/admin/retailers', H, { name: 'Test Mobiles Pvt Ltd', phone: '1800123' })).body;
  const key = (await call('POST', '/api/admin/license-keys', H, { retailerId: rt.id })).body[0].key;
  const dev = (await call('POST', '/api/admin/devices', H, { licenseKey: key, imei: '1', model: 'Pixel 7 (test)', phoneNumber: '9', contactNumber: '1800123' })).body;
  await call('POST', `/api/admin/devices/${dev.id}/plan`, H,
    { totalPrice: 2500000, downPayment: 500000, instalmentAmount: 200000, months: 10, startDate: monthsAgo(3) });
  const admin = (method, path, body) => call(method, '/api/admin' + path, H, body);
  return { db, srv, base, H, key, deviceId: dev.id, retailerId: rt.id, call, admin };
}

async function acknowledged(ctx, name = 'Ravi Kumar') {
  const enr = (await ctx.call('POST', '/api/device/enrol', J,
    { licenseKey: ctx.key, imei: '1', model: 'Pixel 7 (test)', phoneNumber: '9', consent: { agreed: true, customerName: name, signatureText: name } })).body;
  const DH = { ...J, authorization: `Bearer ${enr.deviceToken}` };
  const device = (method, path, body) => ctx.call(method, '/api/device' + path, DH, body);
  const listed = async () => (await ctx.admin('GET', '/devices')).body.find(d => d.id === ctx.deviceId);
  return { enr, device, listed };
}

test('enrol-preview shows the customer the loan and the controls before they agree', async () => {
  const ctx = await financedDevice();
  const p = (await ctx.call('POST', '/api/device/enrol-preview', J, { licenseKey: ctx.key })).body;
  assert.equal(p.retailer, 'Test Mobiles Pvt Ltd');
  assert.equal(p.model, 'Pixel 7 (test)');
  assert.equal(p.loan.instalmentAmount, 200000);
  assert.equal(p.loan.months, 10);
  assert.equal(p.loan.outstanding, 2000000);
  assert.equal(p.loan.overdueCount, 3);
  assert.equal(p.loan.overdueAmount, 600000);
  assert.ok(p.controls.some(c => c.key === 'lock'));
  assert.ok(p.termsVersion);
  assert.equal((await ctx.call('POST', '/api/device/enrol-preview', J, { licenseKey: 'LK-NOPE' })).status, 400);
  await acknowledged(ctx);
  assert.equal((await ctx.call('POST', '/api/device/enrol-preview', J, { licenseKey: ctx.key })).status, 400);
  ctx.srv.close();
});

test('no device token without a named acknowledgement; the record is kept for the lender', async () => {
  const ctx = await financedDevice();
  const before = (await ctx.admin('GET', '/devices')).body[0];
  assert.equal(before.acknowledged, false);
  assert.equal(before.enrolled, false);
  assert.equal((await ctx.admin('GET', `/devices/${ctx.deviceId}/consent`)).status, 404);

  const body = { licenseKey: ctx.key, imei: '1', model: 'm', phoneNumber: '9' };
  for (const consent of [undefined, { agreed: false, customerName: 'X' }, { agreed: true }, { agreed: true, customerName: '   ' }]) {
    const r = await ctx.call('POST', '/api/device/enrol', J, { ...body, consent });
    assert.equal(r.status, 400);
    assert.equal(r.body.deviceToken, undefined);
  }
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM consents').get().n, 0);

  const { enr, listed } = await acknowledged(ctx, '  Ravi Kumar ');
  assert.ok(enr.deviceToken);
  assert.equal(enr.acknowledgement.customerName, 'Ravi Kumar');
  const ack = (await ctx.admin('GET', `/devices/${ctx.deviceId}/consent`)).body;
  assert.equal(ack.customerName, 'Ravi Kumar');
  assert.equal(ack.signatureText, '  Ravi Kumar ');
  assert.deepEqual(ack.controls, ['lock', 'appBlock', 'restrictions', 'reminders', 'location', 'offline']);
  assert.equal(ack.loan.outstanding, 2000000); // the loan as it stood when they agreed
  assert.ok(Date.parse(ack.agreedAt));
  const d = await listed();
  assert.equal(d.acknowledged, true);
  assert.equal(d.customerName, 'Ravi Kumar');
  assert.equal(d.enrolled, true);
  assert.ok(ctx.db.prepare("SELECT 1 FROM events WHERE kind='loan_acknowledged' AND device_id=?").get(ctx.deviceId));
  ctx.srv.close();
});

test("another retailer's admin cannot read the acknowledgement or request a location", async () => {
  const ctx = await financedDevice();
  await acknowledged(ctx);
  const other = (await ctx.admin('POST', '/retailers', { name: 'Other' })).body;
  await ctx.admin('POST', '/admins', { email: 'o@x.y', password: 'pw1234567', role: 'retailer', retailerId: other.id });
  const login = await ctx.call('POST', '/api/admin/login', J, { email: 'o@x.y', password: 'pw1234567' });
  const OH = { ...J, cookie: login.res.headers.get('set-cookie').split(';')[0] };
  for (const [m, path] of [['GET', 'consent'], ['POST', 'locate'], ['GET', 'commands']]) {
    assert.equal((await ctx.call(m, `/api/admin/devices/${ctx.deviceId}/${path}`, OH)).status, 403);
  }
  assert.equal((await ctx.call('GET', '/api/device/agreement', J)).status, 401);
  ctx.srv.close();
});

test('device state carries the amount due and the customer can read their agreement', async () => {
  const ctx = await financedDevice();
  const { device } = await acknowledged(ctx);
  const s = (await device('GET', '/state')).body;
  assert.equal(s.loan.overdueAmount, 600000);
  assert.equal(s.loan.outstanding, 2000000);
  assert.equal(s.loan.nextAmount, 200000);
  const a = (await device('GET', '/agreement')).body;
  assert.equal(a.acknowledgement.customerName, 'Ravi Kumar');
  assert.equal(a.instalments.length, 10);
  assert.equal(a.instalments.filter(i => i.paid).length, 0);
  assert.equal(a.controls.length, 6);
  ctx.srv.close();
});

test('every control reaches the device and is reported back (client 2 walk-through)', async () => {
  const ctx = await financedDevice();
  const { enr, device, listed } = await acknowledged(ctx);
  const dev = `/devices/${ctx.deviceId}`;
  const take = async () => (await device('GET', '/commands')).body;
  const ackAll = async (cmds) => { for (const c of cmds) await device('POST', `/commands/${c.id}/ack`, { ok: true, detail: 'client2' }); };
  const cmdState = async (id) => (await ctx.admin('GET', dev + '/commands')).body.find(c => c.id === id);
  await device('POST', '/apps', { apps: [
    { package: 'com.instagram.android', label: 'Instagram', system: false },
    { package: 'com.whatsapp', label: 'WhatsApp', system: false },
    { package: 'com.android.settings', label: 'Settings', system: true }] });

  // TC-LOCK: lock is server-authoritative, delivered as a command, and reported back
  const lock = (await ctx.admin('POST', dev + '/lock')).body;
  let cmds = await take();
  assert.deepEqual(cmds.map(c => c.type), ['LOCK']);
  assert.equal((await cmdState(lock.commandId)).status, 'sent');
  await ackAll(cmds);
  assert.equal((await cmdState(lock.commandId)).status, 'acked');
  assert.equal((await device('GET', '/state')).body.locked, true); // re-asserted on every poll (survives reboot)
  await device('POST', '/status', { locked: true, deviceOwner: true, appVersion: '0.2.0',
    applied: { blockedPackages: [], cameraDisabled: false, restrictions: [], lockSource: 'admin', lockMessage: 'EMI overdue' } });
  let d = await listed();
  assert.equal(d.locked, true);
  assert.equal(d.reported_locked, 1);
  assert.equal(d.deviceOwner, true);
  assert.equal(d.appVersion, '0.2.0');
  assert.equal(d.applied.lockSource, 'admin');
  assert.equal(d.online, true);

  // TC-MSG: lock-screen message
  const msg = (await ctx.admin('POST', dev + '/message', { lockMessage: 'Please clear your overdue EMI to unlock.' })).body;
  cmds = await take();
  assert.equal(cmds[0].type, 'SET_MESSAGE');
  assert.equal(cmds[0].payload.lockMessage, 'Please clear your overdue EMI to unlock.');
  await ackAll(cmds);
  assert.equal((await cmdState(msg.commandId)).status, 'acked');
  assert.equal((await device('GET', '/state')).body.lockMessage, 'Please clear your overdue EMI to unlock.');

  // TC-REMIND: reminder is delivered once and marked delivered
  const rem = (await ctx.admin('POST', dev + '/remind', { title: 'Payment reminder', body: 'Rs 6,000 overdue.' })).body;
  let st = (await device('GET', '/state')).body;
  const manual = st.pendingNotifications.find(n => n.id === rem.notificationId);
  assert.equal(manual.title, 'Payment reminder');
  for (const n of st.pendingNotifications) await device('POST', `/notifications/${n.id}/ack`, {});
  assert.equal((await device('GET', '/state')).body.pendingNotifications.length, 0);
  assert.equal((await ctx.admin('GET', dev + '/notifications')).body.find(n => n.id === rem.notificationId).status, 'delivered');

  // TC-ALARM: rings until the device acks
  await ctx.admin('POST', dev + '/alarm');
  assert.equal((await device('GET', '/state')).body.alarm, true);
  cmds = await take();
  assert.equal(cmds[0].type, 'ALARM');
  await ackAll(cmds);
  assert.equal((await device('GET', '/state')).body.alarm, false);

  // TC-APPS: per-app suspension and camera; protected apps can never be blocked
  assert.equal((await ctx.admin('POST', dev + '/app-policy', { blockedPackages: ['com.android.settings'], cameraDisabled: false })).status, 400);
  assert.equal((await ctx.admin('POST', dev + '/app-policy', { blockedPackages: ['com.instagram.android'], cameraDisabled: true })).status, 200);
  st = (await device('GET', '/state')).body;
  assert.deepEqual(st.blockedPackages, ['com.instagram.android']);
  assert.equal(st.cameraDisabled, true);

  // TC-RESTRICT: DISALLOW_* restrictions
  await ctx.admin('POST', dev + '/restrictions', { factoryReset: true, safeBoot: true });
  st = (await device('GET', '/state')).body;
  assert.equal(st.restrictions.factoryReset, true);
  assert.equal(st.restrictions.safeBoot, true);
  assert.equal(st.restrictions.wifiConfig, false);
  await device('POST', '/status', { locked: true, deviceOwner: true, appVersion: '0.2.0',
    applied: { blockedPackages: st.blockedPackages, cameraDisabled: st.cameraDisabled, restrictions: ['factoryReset', 'safeBoot'] } });
  d = await listed();
  assert.deepEqual(d.applied.blockedPackages, ['com.instagram.android']);
  assert.equal(d.applied.cameraDisabled, true);
  assert.deepEqual(d.applied.restrictions, ['factoryReset', 'safeBoot']);

  // TC-LOCATE: a location request makes the device report a fix
  const loc = (await ctx.admin('POST', dev + '/locate')).body;
  cmds = await take();
  assert.equal(cmds[0].type, 'PING');
  assert.equal(cmds[0].payload.locate, true);
  await device('POST', '/location', { lat: 19.076, lng: 72.8777, accuracy: 12 });
  await ackAll(cmds);
  assert.equal((await cmdState(loc.commandId)).status, 'acked');
  const fixes = (await ctx.admin('GET', dev + '/locations')).body;
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].lat, 19.076);
  assert.ok((await listed()).lastLocation);

  // TC-SMS: the offline SMS verifies with the secret only this device holds
  const sms = (await ctx.admin('POST', dev + '/sms-command', { cmd: 'LOCK' })).body.text;
  const [tag, cmd, ts, sig] = sms.split(':');
  assert.equal(tag, 'LOCKER');
  assert.equal(cmd, 'LOCK');
  const k = crypto.createHash('sha256').update(enr.smsSecret).digest('hex');
  assert.equal(sig, crypto.createHmac('sha256', k).update(`${cmd}:${ts}`).digest('hex'));
  assert.notEqual(sig, crypto.createHmac('sha256', 'wrong').update(`${cmd}:${ts}`).digest('hex'));

  // TC-PAY: paying the overdue instalments one by one unlocks only when none is left overdue
  const insts = (await ctx.admin('GET', dev + '/instalments')).body;
  assert.equal((await ctx.admin('POST', `/instalments/${insts[0].id}/pay`)).body.autoUnlocked, false);
  assert.equal((await ctx.admin('POST', `/instalments/${insts[1].id}/pay`)).body.autoUnlocked, false);
  assert.equal((await device('GET', '/state')).body.locked, true);
  assert.equal((await device('GET', '/state')).body.loan.overdueAmount, 200000);
  assert.equal((await ctx.admin('POST', `/instalments/${insts[2].id}/pay`)).body.autoUnlocked, true);
  cmds = await take();
  assert.deepEqual(cmds.map(c => c.type), ['UNLOCK']);
  await ackAll(cmds);
  st = (await device('GET', '/state')).body;
  assert.equal(st.locked, false);
  assert.equal(st.loan.overdueAmount, 0);
  assert.equal(st.loan.outstanding, 1400000);
  await device('POST', '/status', { locked: false, deviceOwner: true, appVersion: '0.2.0' });
  d = await listed();
  assert.equal(d.locked, false);
  assert.equal(d.reported_locked, 0);
  assert.equal(d.loan.paidCount, 3);

  // TC-UNLOCK: manual unlock after a manual lock
  await ctx.admin('POST', dev + '/lock'); await ackAll(await take());
  await ctx.admin('POST', dev + '/unlock');
  assert.deepEqual((await take()).map(c => c.type), ['UNLOCK']);
  assert.equal((await device('GET', '/state')).body.locked, false);
  ctx.srv.close();
});

test('a malformed applied report is ignored, never stored raw', async () => {
  const ctx = await financedDevice();
  const { device, listed } = await acknowledged(ctx);
  await device('POST', '/status', { locked: false, deviceOwner: false, applied: ['x'] });
  assert.equal((await listed()).applied, null);
  await device('POST', '/status', { locked: false, deviceOwner: false, applied: { blockedPackages: [1, 'a.b', {}], restrictions: 'nope', lockSource: 7 } });
  const a = (await listed()).applied;
  assert.deepEqual(a.blockedPackages, ['a.b']);
  assert.deepEqual(a.restrictions, []);
  assert.equal(a.lockSource, null);
  ctx.srv.close();
});
