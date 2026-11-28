import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { DENYLIST, isBlockable, reportApps, setPolicy, getPolicy, getPickerList } from '../src/services/apppolicy.js';

test('schema has app policy tables and camera_disabled column', () => {
  const db = openDb(':memory:');
  const cols = db.prepare('PRAGMA table_info(devices)').all().map(c => c.name);
  assert.ok(cols.includes('camera_disabled'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
  assert.ok(tables.includes('device_apps'));
  assert.ok(tables.includes('blocked_apps'));
});

function seedDevice(db) {
  const now = new Date().toISOString();
  db.prepare("INSERT INTO retailers(name,created_at) VALUES('R',?)").run(now);
  const r = db.prepare("INSERT INTO devices(retailer_id,imei,model,phone_number,status) VALUES(1,'i','m','p','unlocked')").run();
  return r.lastInsertRowid;
}

test('denylist blocks protected packages', () => {
  assert.equal(isBlockable('com.instagram.android'), true);
  assert.equal(isBlockable('com.android.dialer'), false);
  assert.ok(DENYLIST.has('com.android.settings'));
});

test('reportApps replaces the list', () => {
  const db = openDb(':memory:'); const id = seedDevice(db);
  reportApps(db, id, [{ package: 'a.b', label: 'B', system: false }, { package: 'c.d', label: 'D', system: true }]);
  reportApps(db, id, [{ package: 'a.b', label: 'B', system: false }]);
  const rows = db.prepare('SELECT * FROM device_apps WHERE device_id=?').all(id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].package, 'a.b');
});

test('setPolicy and getPolicy round trip', () => {
  const db = openDb(':memory:'); const id = seedDevice(db);
  reportApps(db, id, [{ package: 'com.instagram.android', label: 'IG', system: false }]);
  setPolicy(db, id, ['com.instagram.android'], true);
  const p = getPolicy(db, id);
  assert.deepEqual(p.blockedPackages, ['com.instagram.android']);
  assert.equal(p.cameraDisabled, true);
});

test('getPickerList marks blocked and blockable', () => {
  const db = openDb(':memory:'); const id = seedDevice(db);
  reportApps(db, id, [
    { package: 'com.instagram.android', label: 'IG', system: false },
    { package: 'com.android.dialer', label: 'Phone', system: true },
  ]);
  setPolicy(db, id, ['com.instagram.android'], false);
  const list = getPickerList(db, id);
  const ig = list.find(a => a.package === 'com.instagram.android');
  const ph = list.find(a => a.package === 'com.android.dialer');
  assert.equal(ig.blocked, true); assert.equal(ig.blockable, true);
  assert.equal(ph.blockable, false);
});
