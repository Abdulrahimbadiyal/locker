// Customer accounts: EMI generator, KYC, categories, IMEI binding, team access, release.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';
import { quote } from '../src/services/emi.js';
import { seal, open } from '../src/services/kyc.js';

const J = { 'content-type': 'application/json' };
const R = (n) => n * 100; // rupees -> paise
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

async function setup() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, headers, body) => {
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null), res };
  };
  const loginAs = async (email, password) => {
    const l = await call('POST', '/api/admin/login', J, { email, password });
    const H = { ...J, cookie: l.res.headers.get('set-cookie').split(';')[0] };
    return (method, path, body) => call(method, '/api/admin' + path, H, body);
  };
  const admin = await loginAs('a@b.c', 'pw123456');
  const rt = (await admin('POST', '/retailers', { name: 'Test Mobiles', phone: '1800123' })).body;
  return { db, srv, call, loginAs, admin, rt };
}
let n = 0;
const account = (rt, over = {}) => {
  n++;
  return { retailerId: rt.id,
    customer: { name: 'Ravi Kumar', phone: '9876543210', pan: 'abcde1234f', aadhaar: '2345 6789 0123', ...over.customer },
    device: { model: 'Redmi Note 13', imei: String(350000000000000 + n), ...over.device },
    plan: { price: R(40000), downPayment: R(10000), annualRatePct: 12, months: 10, processingFee: R(500), startDate: daysAgo(0), ...over.plan } };
};
const enrol = (ctx, code, imei = '') => ctx.call('POST', '/api/device/enrol', J,
  { licenseKey: code, imei, model: 'm', phoneNumber: '', consent: { agreed: true, customerName: 'Ravi Kumar' } });

test('EMI generator: reducing balance, flat, zero interest, and the fee', () => {
  const base = { price: R(40000), downPayment: R(10000), months: 10, startDate: '2026-12-04' };
  const red = quote({ ...base, annualRatePct: 12, processingFee: R(500) });
  assert.equal(red.principal, R(30000));
  assert.equal(red.emi, 316746); // Rs 3,167.46: P*r*(1+r)^n / ((1+r)^n - 1) at 1% a month
  assert.equal(red.rows.length, 10);
  assert.equal(red.rows[0].interest, R(300)); // 1% of 30,000
  assert.equal(red.rows.reduce((s, r) => s + r.principal, 0), R(30000)); // principal fully repaid, to the paisa
  assert.equal(red.rows.at(-1).balance, 0);
  assert.ok(red.rows.every((r, i, a) => i === 0 || r.interest < a[i - 1].interest)); // interest falls every month
  assert.equal(red.totalRepayable, red.rows.reduce((s, r) => s + r.amount, 0));
  assert.equal(red.upfront, R(10500)); // advance + fee paid at the counter
  assert.equal(red.rows[0].dueDate, '2027-01-04');

  const flat = quote({ ...base, annualRatePct: 12, interestType: 'flat' });
  assert.equal(flat.interestTotal, R(3000)); // 12% a year on 30,000 for 10 months
  assert.equal(flat.emi, R(3300));

  const zero = quote({ ...base, annualRatePct: 0, interestType: 'reducing', processingFee: R(500) });
  assert.equal(zero.interestType, 'none');
  assert.equal(zero.interestTotal, 0);
  assert.equal(zero.emi, R(3000));
  assert.equal(zero.totalCost, R(40500)); // price + fee, nothing else

  const financed = quote({ ...base, annualRatePct: 0, months: 7, processingFee: R(500), feeFinanced: true });
  assert.equal(financed.principal, R(30500));
  assert.equal(financed.upfront, R(10000));
  assert.equal(financed.rows.reduce((s, r) => s + r.amount, 0), R(30500)); // odd split still sums exactly

  for (const bad of [{ months: 0 }, { downPayment: R(50000) }, { annualRatePct: -1 }, { annualRatePct: 101 }, { price: 1.5 }, { startDate: '4-12-2026' }, { downPayment: R(40000) }]) {
    assert.throws(() => quote({ ...base, annualRatePct: 12, ...bad }));
  }
});

test('KYC is sealed at rest and only a masked form is listed', async () => {
  const s = seal('ABCDE1234F');
  assert.ok(!s.includes('ABCDE1234F'));
  assert.equal(open(s), 'ABCDE1234F');
  assert.notEqual(seal('ABCDE1234F'), s); // fresh IV each time
  assert.equal(open(s.slice(0, -4) + 'AAAA'), null); // tampered

  const ctx = await setup();
  const acc = (await ctx.admin('POST', '/accounts', account(ctx.rt))).body;
  const row = ctx.db.prepare('SELECT * FROM customers WHERE id=?').get(acc.customerId);
  assert.ok(!JSON.stringify(row).includes('ABCDE1234F') && !JSON.stringify(row).includes('234567890123'));
  const list = (await ctx.admin('GET', '/customers')).body;
  assert.equal(list.customers[0].pan, 'XXXXXX234F');
  assert.equal(list.customers[0].aadhaar, 'XXXX XXXX 0123');
  assert.ok(!JSON.stringify(list).includes('ABCDE1234F'));
  assert.deepEqual((await ctx.admin('GET', `/customers/${acc.customerId}/kyc`)).body, { pan: 'ABCDE1234F', aadhaar: '234567890123' });
  assert.ok(ctx.db.prepare("SELECT 1 FROM events WHERE kind='kyc_viewed'").get()); // every full read is logged
  ctx.srv.close();
});

test('account creation validates every field and never half-creates', async () => {
  const ctx = await setup();
  const bad = [
    [{ customer: { name: ' ' } }, /name/], [{ customer: { phone: '12345' } }, /phone/],
    [{ customer: { pan: 'ABCD1234F' } }, /PAN/], [{ customer: { aadhaar: '123456789012' } }, /Aadhaar/],
    [{ customer: { aadhaar: '23456789012' } }, /Aadhaar/], [{ device: { imei: '12345' } }, /IMEI/],
    [{ plan: { months: 0 } }, /months/], [{ plan: { downPayment: R(40000) } }, /finance/],
  ];
  for (const [over, re] of bad) {
    const r = await ctx.admin('POST', '/accounts', account(ctx.rt, over));
    assert.equal(r.status, 400, JSON.stringify(over));
    assert.match(r.body.error, re);
  }
  for (const t of ['customers', 'devices', 'emi_plans', 'license_keys']) assert.equal(ctx.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t);
  const a = account(ctx.rt);
  assert.equal((await ctx.admin('POST', '/accounts', a)).status, 201);
  const dup = await ctx.admin('POST', '/accounts', { ...account(ctx.rt), device: a.device });
  assert.equal(dup.status, 409); // same handset twice
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM customers').get().n, 1);
  ctx.srv.close();
});

test('customer list: EMIs paid and balance, amount taken, and the five categories', async () => {
  const ctx = await setup();
  const mk = async (over) => (await ctx.admin('POST', '/accounts', account(ctx.rt, over))).body;
  const pending = await mk({ customer: { name: 'Pending P' } });
  const active = await mk({ customer: { name: 'Active A' } });
  const dflt = await mk({ customer: { name: 'Default D' }, plan: { startDate: daysAgo(70), annualRatePct: 0 } });
  const susp = await mk({ customer: { name: 'Suspended S', phone: '9000000001' } });
  const closed = await mk({ customer: { name: 'Closed C' }, plan: { months: 2, annualRatePct: 0 } });
  for (const a of [active, dflt, susp, closed]) assert.ok((await enrol(ctx, a.enrolCode)).body.deviceToken);
  await ctx.admin('POST', `/devices/${susp.deviceId}/lock`);
  for (const i of (await ctx.admin('GET', `/devices/${closed.deviceId}/instalments`)).body) await ctx.admin('POST', `/instalments/${i.id}/pay`);
  const dInst = (await ctx.admin('GET', `/devices/${dflt.deviceId}/instalments`)).body;
  await ctx.admin('POST', `/instalments/${dInst[0].id}/pay`); // one of the two overdue received

  const all = (await ctx.admin('GET', '/customers')).body;
  assert.deepEqual(all.counts, { all: 5, suspended: 1, default: 1, active: 1, pending: 1, closed: 1 });
  const by = Object.fromEntries(all.customers.map(c => [c.name, c]));
  assert.equal(by['Pending P'].status, 'pending');
  assert.equal(by['Pending P'].devices[0].enrolCode, pending.enrolCode); // still waiting for the phone
  assert.equal(by['Active A'].devices[0].enrolCode, null);
  assert.equal(by['Closed C'].totals.emisBalance, 0);
  const d = by['Default D'];
  assert.equal(d.status, 'default');
  assert.equal(d.totals.loanAmount, R(30000)); // amount taken
  assert.equal(d.totals.emisPaid, 1);
  assert.equal(d.totals.emisBalance, 9);
  assert.equal(d.totals.emisOverdue, 1);
  assert.equal(d.totals.paidAmount, R(3000));
  assert.equal(d.totals.outstanding, R(27000));
  assert.equal(d.totals.advancePaid, R(10000));
  assert.equal(d.totals.processingFees, R(500));
  assert.equal(all.totals.loanAmount, R(150000));

  assert.deepEqual((await ctx.admin('GET', '/customers?status=default')).body.customers.map(c => c.name), ['Default D']);
  assert.deepEqual((await ctx.admin('GET', '/customers?status=suspended')).body.customers.map(c => c.name), ['Suspended S']);
  assert.equal((await ctx.admin('GET', '/customers?status=default')).body.counts.all, 5); // counts ignore the filter
  assert.deepEqual((await ctx.admin('GET', '/customers?q=9000000001')).body.customers.map(c => c.name), ['Suspended S']);
  assert.equal((await ctx.admin('GET', '/customers?status=bogus')).status, 400);

  const chart = (await ctx.admin('GET', `/customers/${dflt.customerId}`)).body.devices[0].instalments;
  assert.equal(chart.length, 10);
  assert.ok(chart[0].paidAt && !chart[0].overdue);
  assert.ok(!chart[1].paidAt && chart[1].overdue);
  assert.equal(chart[2].overdue, false);
  // a wrong tick can be undone
  assert.equal((await ctx.admin('POST', `/instalments/${dInst[0].id}/unpay`)).status, 200);
  assert.equal((await ctx.admin('GET', `/customers/${dflt.customerId}`)).body.totals.emisPaid, 0);
  assert.equal((await ctx.admin('POST', `/instalments/${dInst[0].id}/unpay`)).status, 409);
  ctx.srv.close();
});

test('an overdue EMI never locks the phone by itself: locking is the admin\'s call', async () => {
  const ctx = await setup();
  const acc = (await ctx.admin('POST', '/accounts', account(ctx.rt, { plan: { startDate: daysAgo(200) } }))).body;
  const tok = (await enrol(ctx, acc.enrolCode)).body.deviceToken;
  const DH = { ...J, authorization: `Bearer ${tok}` };
  for (let i = 0; i < 3; i++) await ctx.call('GET', '/api/device/commands', DH);
  const st = (await ctx.call('GET', '/api/device/state', DH)).body;
  assert.ok(st.loan.overdueCount >= 5);
  assert.equal(st.locked, false);
  assert.equal(st.offlineLockAfter, null);
  assert.equal((await ctx.admin('POST', '/run-automation')).body.autoLocked, 0);
  ctx.srv.close();
});

test('IMEI binding: the code only activates the handset it was issued for', async () => {
  const ctx = await setup();
  const a = account(ctx.rt);
  const acc = (await ctx.admin('POST', '/accounts', a)).body;
  const wrong = await enrol(ctx, acc.enrolCode, '359999999999999');
  assert.equal(wrong.status, 403);
  assert.match(wrong.body.error, /IMEI/);
  assert.ok(ctx.db.prepare("SELECT 1 FROM events WHERE kind='imei_mismatch'").get());
  assert.equal((await ctx.admin('GET', '/devices')).body[0].enrolled, false);
  const right = await enrol(ctx, acc.enrolCode, a.device.imei);
  assert.ok(right.body.deviceToken);
  // a phone that cannot read its IMEI (not Device Owner) still activates; the recorded IMEI stays
  const b = account(ctx.rt);
  const acc2 = (await ctx.admin('POST', '/accounts', b)).body;
  assert.ok((await enrol(ctx, acc2.enrolCode, '')).body.deviceToken);
  assert.equal(ctx.db.prepare('SELECT imei FROM devices WHERE id=?').get(acc2.deviceId).imei, b.device.imei);
  ctx.srv.close();
});

test('team: access is granted per member by the super admin and applies at once', async () => {
  const ctx = await setup();
  const acc = (await ctx.admin('POST', '/accounts', account(ctx.rt))).body;
  await enrol(ctx, acc.enrolCode);
  const m = (await ctx.admin('POST', '/admins', { email: 'staff@x.y', name: 'Field Agent', password: 'pw1234567', role: 'staff', retailerId: ctx.rt.id })).body;
  const staff = await ctx.loginAs('staff@x.y', 'pw1234567');
  assert.deepEqual((await staff('GET', '/profile')).body.permissions, []);
  assert.equal((await staff('POST', `/devices/${acc.deviceId}/release`)).status, 403);
  assert.equal((await staff('GET', `/customers/${acc.customerId}/kyc`)).status, 403);
  assert.equal((await staff('POST', '/accounts', account(ctx.rt))).status, 403);
  assert.equal((await staff('PUT', `/admins/${m.id}/permissions`, { permissions: ['release_device'] })).status, 403); // cannot grant itself
  assert.equal((await ctx.admin('PUT', `/admins/${m.id}/permissions`, { permissions: ['be_super'] })).status, 400);

  assert.equal((await ctx.admin('PUT', `/admins/${m.id}/permissions`, { permissions: ['release_device', 'view_kyc'] })).status, 200);
  assert.ok((await staff('GET', '/profile')).body.capabilities.includes('release_device')); // same login, no re-auth
  assert.equal((await staff('GET', `/customers/${acc.customerId}/kyc`)).status, 200);
  assert.equal((await ctx.admin('GET', '/admins')).body.find(a => a.id === m.id).name, 'Field Agent');

  await ctx.admin('PUT', `/admins/${m.id}/permissions`, { permissions: [] });
  assert.equal((await staff('POST', `/devices/${acc.deviceId}/release`)).status, 403); // revoked at once

  // a member with no store is the super admin's own team and sees every store
  const own = (await ctx.admin('POST', '/admins', { email: 'ops@x.y', password: 'pw1234567', role: 'staff' })).body;
  assert.ok(own.permissions.includes('all_retailers'));
  const ops = await ctx.loginAs('ops@x.y', 'pw1234567');
  assert.equal((await ops('GET', '/customers')).body.counts.all, 1);

  assert.equal((await staff('DELETE', `/admins/${own.id}`)).status, 403);
  assert.equal((await ctx.admin('DELETE', '/admins/1')).status, 400); // not yourself
  assert.equal((await ctx.admin('DELETE', `/admins/${m.id}`)).status, 200);
  assert.equal((await staff('GET', '/customers')).status, 401); // removed member is out immediately
  ctx.srv.close();
});

test('release: only then can the client app come off the phone', async () => {
  const ctx = await setup();
  const acc = (await ctx.admin('POST', '/accounts', account(ctx.rt))).body;
  const tok = (await enrol(ctx, acc.enrolCode)).body.deviceToken;
  const DH = { ...J, authorization: `Bearer ${tok}` };
  const dev = `/devices/${acc.deviceId}`;
  await ctx.call('POST', '/api/device/apps', DH, { apps: [{ package: 'com.whatsapp', label: 'WhatsApp', system: false }] });
  await ctx.call('POST', '/api/device/status', DH, { locked: false, deviceOwner: true, adminActive: true });
  let d = (await ctx.admin('GET', '/devices')).body[0];
  assert.equal(d.uninstallProtected, true);
  await ctx.admin('POST', dev + '/lock');
  await ctx.admin('POST', dev + '/app-policy', { blockedPackages: ['com.whatsapp'], cameraDisabled: true });
  await ctx.admin('POST', dev + '/restrictions', { factoryReset: true, uninstall: true });

  const rel = await ctx.admin('POST', dev + '/release');
  assert.equal(rel.status, 200);
  const cmds = (await ctx.call('GET', '/api/device/commands', DH)).body;
  assert.deepEqual(cmds.map(c => c.type), ['RELEASE']); // the pending LOCK is dropped, not delivered after release
  const st = (await ctx.call('GET', '/api/device/state', DH)).body;
  assert.equal(st.locked, false);
  assert.deepEqual(st.blockedPackages, []);
  assert.equal(st.cameraDisabled, false);
  assert.ok(Object.values(st.restrictions).every(v => v === false));
  assert.equal((await ctx.admin('POST', dev + '/release')).status, 409);

  await ctx.call('POST', `/api/device/commands/${cmds[0].id}/ack`, DH, { ok: true, detail: 'released' });
  assert.equal((await ctx.call('GET', '/api/device/state', DH)).status, 401); // token is dead once the phone confirms
  d = (await ctx.admin('GET', '/devices')).body[0];
  assert.equal(d.released, true);
  assert.equal(d.enrolled, false);
  assert.equal(d.uninstallProtected, false);
  assert.equal((await ctx.admin('GET', '/customers')).body.customers[0].status, 'closed');
  ctx.srv.close();
});

test('a store admin needs an issued code; a super admin mints one', async () => {
  const ctx = await setup();
  await ctx.admin('POST', '/admins', { email: 'r@x.y', password: 'pw1234567', role: 'retailer', retailerId: ctx.rt.id });
  const ret = await ctx.loginAs('r@x.y', 'pw1234567');
  const none = await ret('POST', '/accounts', account(ctx.rt));
  assert.equal(none.status, 409);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM customers').get().n, 0);
  const issued = (await ctx.admin('POST', '/license-keys', { retailerId: ctx.rt.id })).body[0].key;
  const ok = await ret('POST', '/accounts', { ...account(ctx.rt), retailerId: 999 }); // retailerId from the body is ignored for a store admin
  assert.equal(ok.status, 201);
  assert.equal(ok.body.enrolCode, issued);
  assert.equal(ctx.db.prepare('SELECT retailer_id FROM customers').get().retailer_id, ctx.rt.id);
  ctx.srv.close();
});
