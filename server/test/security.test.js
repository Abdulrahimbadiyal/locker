import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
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
  const login = async (email, password) => {
    const r = await fetch(base + '/api/admin/login', { method: 'POST', headers: J, body: JSON.stringify({ email, password }) });
    return { ...J, cookie: r.headers.get('set-cookie').split(';')[0] };
  };
  const H = await login('a@b.c', 'pw123456');
  const post = async (path, body, h = H) => fetch(base + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
  const r1 = await (await post('/api/admin/retailers', { name: 'One' })).json();
  const r2 = await (await post('/api/admin/retailers', { name: 'Two' })).json();
  const k1 = (await (await post('/api/admin/license-keys', { retailerId: r1.id })).json())[0].key;
  const dev1 = await (await post('/api/admin/devices', { licenseKey: k1, imei: '1', model: 'm', phoneNumber: '9' })).json();
  db.prepare("INSERT INTO admins(retailer_id,email,password_hash,role,created_at) VALUES(?,?,?,?,?)")
    .run(r2.id, 'r2@b.c', bcrypt.hashSync('pw2', 4), 'retailer', 't');
  const H2 = await login('r2@b.c', 'pw2');
  return { db, srv, base, H, H2, post, k1, dev1 };
}

test('retailer-scoped admin cannot act on another retailer device', async () => {
  const { srv, H2, post, dev1 } = await setup();
  assert.equal((await post(`/api/admin/devices/${dev1.id}/lock`, {}, H2)).status, 403);
  assert.equal((await post(`/api/admin/devices/${dev1.id}/plan`, { totalPrice: 1, downPayment: 0, instalmentAmount: 1, months: 1, startDate: '2026-01-01' }, H2)).status, 403);
  srv.close();
});

test('device commands with bad bearer token is 401', async () => {
  const { srv, base } = await setup();
  const res = await fetch(base + '/api/device/commands', { headers: { authorization: 'Bearer nope' } });
  assert.equal(res.status, 401);
  srv.close();
});

test('second enrol with an activated key is 400, token stored only hashed, list hides hash', async () => {
  const { db, srv, base, H, k1, dev1 } = await setup();
  const body = JSON.stringify({ licenseKey: k1, imei: '1', model: 'm', phoneNumber: '9', consent: { agreed: true, customerName: 'C' } });
  const first = await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: J, body })).json();
  const row = db.prepare('SELECT device_token_hash FROM devices WHERE id=?').get(dev1.id);
  assert.ok(row.device_token_hash);
  assert.notEqual(row.device_token_hash, first.deviceToken);
  const again = await fetch(base + '/api/device/enrol', { method: 'POST', headers: J, body });
  assert.equal(again.status, 400);
  const list = await (await fetch(base + '/api/admin/devices', { headers: H })).json();
  assert.equal(list.length, 1);
  assert.equal('device_token_hash' in list[0], false);
  srv.close();
});

test('cross-device ack is 404 and plan validation / duplicates / re-pay are rejected', async () => {
  const { db, srv, base, H, post, dev1 } = await setup();
  const bad = await post(`/api/admin/devices/${dev1.id}/plan`, { totalPrice: 100, downPayment: 200, instalmentAmount: 10, months: 1, startDate: '2026-01-01' });
  assert.equal(bad.status, 400);
  const plan = { totalPrice: 100, downPayment: 0, instalmentAmount: 100, months: 1, startDate: '2026-01-01' };
  assert.equal((await post(`/api/admin/devices/${dev1.id}/plan`, plan)).status, 201);
  assert.equal((await post(`/api/admin/devices/${dev1.id}/plan`, plan)).status, 409);
  const inst = db.prepare('SELECT id FROM instalments').get();
  assert.equal((await post(`/api/admin/instalments/${inst.id}/pay`)).status, 200);
  assert.equal((await post(`/api/admin/instalments/${inst.id}/pay`)).status, 409);
  // second device's token cannot ack first device's command
  const k = (await (await post('/api/admin/license-keys', { retailerId: 1, count: 1 })).json())[0].key;
  await post('/api/admin/devices', { licenseKey: k, imei: '2', model: 'm', phoneNumber: '8' });
  await fetch(base + '/api/device/enrol', { method: 'POST', headers: J, body: JSON.stringify({ licenseKey: k, imei: '2', model: 'm', phoneNumber: '8', consent: { agreed: true, customerName: 'C' } }) });
  const lock = await (await post(`/api/admin/devices/${dev1.id}/lock`)).json();
  const k3 = (await (await post('/api/admin/license-keys', { retailerId: 1 })).json())[0].key;
  await post('/api/admin/devices', { licenseKey: k3, imei: '3', model: 'm', phoneNumber: '7' });
  const tok = (await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: J, body: JSON.stringify({ licenseKey: k3, imei: '3', model: 'm', phoneNumber: '7', consent: { agreed: true, customerName: 'C' } }) })).json()).deviceToken;
  const res = await fetch(base + `/api/device/commands/${lock.commandId}/ack`, { method: 'POST', headers: { ...J, authorization: `Bearer ${tok}` }, body: JSON.stringify({ ok: true }) });
  assert.equal(res.status, 404);
  srv.close();
});
