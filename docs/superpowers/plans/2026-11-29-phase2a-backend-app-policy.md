# Phase 2A Backend: App Policy API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add backend storage and APIs so a device can report its installed apps, and an admin can set a per-device policy that blocks specific apps and disables the camera, delivered to the device through the existing `/state` response.

**Architecture:** Two new tables (`device_apps`, `blocked_apps`) and one new `devices.camera_disabled` column, added idempotently in `db.js`. A device report endpoint replaces the device's app list. The admin endpoints read the picker list and set the policy, validated against the device's reported apps and a protected denylist, retailer-scoped. The device's desired policy rides in the existing `GET /api/device/state` response (additive).

**Tech Stack:** Node 22+, Express 4, node:sqlite, node:test. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-applocker-phase2-per-app-blocking-design.md`

## Global Constraints

- No em-dash (U+2014) anywhere: use commas, colons, or separate sentences.
- Server is the single source of truth. The device reconciles; it never pushes desired state.
- Retailer isolation: reuse `scopeRetailer(req)` from `src/routes/admin.js`. A retailer admin only touches its own devices; super admin touches all.
- The protected denylist (dialer, phone, settings, launcher, locker app) is never blockable, rejected by the admin API.
- All new endpoints mirror the existing Phase 1 style in `src/routes/admin.js` and `src/routes/device.js`.
- Tests run with `node --test --test-timeout=10000` from `server/`.

## File Structure

- Modify `server/db.js`: add the two tables to SCHEMA and an idempotent ALTER for `camera_disabled`.
- Create `server/src/services/apppolicy.js`: the protected denylist constant and helpers (`isBlockable`, `reportApps`, `setPolicy`, `getPolicy`, `getPickerList`).
- Modify `server/src/routes/device.js`: add `POST /apps`, extend `GET /state`.
- Modify `server/src/routes/admin.js`: add `GET /devices/:id/apps`, `GET` and `POST /devices/:id/app-policy`, extend `GET /devices`.
- Create `server/test/apppolicy.test.js`: service + device-report tests.
- Create `server/test/admin-apppolicy.test.js`: admin endpoint + scope tests.

Existing Phase 1 interfaces this plan consumes (do not change them):
- `openDb()` from `db.js` returns a node:sqlite database with `.prepare`, `.transaction`.
- `requireDevice(db)` sets `req.device` (the device row) from the Bearer token.
- `requireAdmin` sets `req.admin` ({ id, role, retailerId }).
- `scopeRetailer(req)` returns null for super, else the retailer id (or -1).
- `logEvent(db, { deviceId, actor, kind, detail })` from `src/services/commands.js`.

---

### Task 1: Schema for app policy

**Files:**
- Modify: `server/db.js`
- Test: `server/test/apppolicy.test.js`

**Interfaces:**
- Consumes: `openDb()`.
- Produces: tables `device_apps(device_id, package, label, is_system, reported_at)`, `blocked_apps(device_id, package, created_at)`, column `devices.camera_disabled INTEGER NOT NULL DEFAULT 0`.

- [ ] **Step 1: Write the failing test**

```js
// server/test/apppolicy.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';

test('schema has app policy tables and camera_disabled column', () => {
  const db = openDb(':memory:');
  const cols = db.prepare("PRAGMA table_info(devices)").all().map(c => c.name);
  assert.ok(cols.includes('camera_disabled'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
  assert.ok(tables.includes('device_apps'));
  assert.ok(tables.includes('blocked_apps'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test --test-timeout=10000 test/apppolicy.test.js`
Expected: FAIL (no device_apps table / no camera_disabled column). Confirm `openDb` accepts a path argument; if the existing `openDb()` takes no argument, add an optional `path` parameter defaulting to the current `DB_PATH` without changing existing callers.

- [ ] **Step 3: Add schema**

In `server/db.js`, add to the SCHEMA string (the same block that defines the Phase 1 tables):

```sql
CREATE TABLE IF NOT EXISTS device_apps (
  device_id INTEGER NOT NULL,
  package TEXT NOT NULL,
  label TEXT,
  is_system INTEGER NOT NULL DEFAULT 0,
  reported_at TEXT NOT NULL,
  PRIMARY KEY (device_id, package)
);
CREATE TABLE IF NOT EXISTS blocked_apps (
  device_id INTEGER NOT NULL,
  package TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (device_id, package)
);
```

Then, next to the Phase 1 `reported_locked` ALTER, add an idempotent column add:

```js
const devCols = db.prepare("PRAGMA table_info(devices)").all().map(c => c.name);
if (!devCols.includes('camera_disabled')) {
  db.exec("ALTER TABLE devices ADD COLUMN camera_disabled INTEGER NOT NULL DEFAULT 0");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test --test-timeout=10000 test/apppolicy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/db.js server/test/apppolicy.test.js
git commit -m "feat(2a): schema for device_apps, blocked_apps, camera_disabled"
```

---

### Task 2: App policy service and denylist

**Files:**
- Create: `server/src/services/apppolicy.js`
- Test: `server/test/apppolicy.test.js` (add tests)

**Interfaces:**
- Produces:
  - `DENYLIST` (a `Set` of protected package names).
  - `isBlockable(pkg)` returns boolean.
  - `reportApps(db, deviceId, apps)` replaces device_apps rows; returns the count.
  - `setPolicy(db, deviceId, blockedPackages, cameraDisabled)` replaces blocked_apps and sets the camera flag.
  - `getPolicy(db, deviceId)` returns `{ blockedPackages, cameraDisabled }`.
  - `getPickerList(db, deviceId)` returns the reported apps with `blocked` and `blockable` flags.

- [ ] **Step 1: Write the failing tests**

```js
// add to server/test/apppolicy.test.js
import { DENYLIST, isBlockable, reportApps, setPolicy, getPolicy, getPickerList } from '../src/services/apppolicy.js';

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
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && node --test --test-timeout=10000 test/apppolicy.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the service**

```js
// server/src/services/apppolicy.js
// Packages that must never be suspended: calling, settings, launcher, and the locker app.
export const DENYLIST = new Set([
  'com.android.dialer', 'com.google.android.dialer', 'com.android.phone', 'com.android.server.telecom',
  'com.android.settings',
  'com.android.launcher', 'com.android.launcher3', 'com.google.android.apps.nexuslauncher',
  'com.locker.locker_app',
]);

export const isBlockable = (pkg) => !!pkg && !DENYLIST.has(pkg);

export function reportApps(db, deviceId, apps) {
  const now = new Date().toISOString();
  const valid = (apps || []).filter(a => a && typeof a.package === 'string' && a.package.trim() !== '');
  db.transaction(() => {
    db.prepare('DELETE FROM device_apps WHERE device_id=?').run(deviceId);
    const ins = db.prepare('INSERT OR REPLACE INTO device_apps(device_id,package,label,is_system,reported_at) VALUES(?,?,?,?,?)');
    for (const a of valid) ins.run(deviceId, a.package.trim(), a.label || null, a.system ? 1 : 0, now);
  })();
  return valid.length;
}

export function setPolicy(db, deviceId, blockedPackages, cameraDisabled) {
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('DELETE FROM blocked_apps WHERE device_id=?').run(deviceId);
    const ins = db.prepare('INSERT OR REPLACE INTO blocked_apps(device_id,package,created_at) VALUES(?,?,?)');
    for (const p of blockedPackages) ins.run(deviceId, p, now);
    db.prepare('UPDATE devices SET camera_disabled=? WHERE id=?').run(cameraDisabled ? 1 : 0, deviceId);
  })();
}

export function getPolicy(db, deviceId) {
  const blockedPackages = db.prepare('SELECT package FROM blocked_apps WHERE device_id=? ORDER BY package').all(deviceId).map(r => r.package);
  const dev = db.prepare('SELECT camera_disabled FROM devices WHERE id=?').get(deviceId);
  return { blockedPackages, cameraDisabled: !!(dev && dev.camera_disabled) };
}

export function getPickerList(db, deviceId) {
  const blocked = new Set(db.prepare('SELECT package FROM blocked_apps WHERE device_id=?').all(deviceId).map(r => r.package));
  return db.prepare('SELECT package,label,is_system FROM device_apps WHERE device_id=? ORDER BY is_system, label').all(deviceId)
    .map(a => ({ package: a.package, label: a.label, system: !!a.is_system, blocked: blocked.has(a.package), blockable: isBlockable(a.package) }));
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test --test-timeout=10000 test/apppolicy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/services/apppolicy.js server/test/apppolicy.test.js
git commit -m "feat(2a): app policy service with protected denylist"
```

---

### Task 3: Device reports apps, and /state carries the policy

**Files:**
- Modify: `server/src/routes/device.js`
- Test: `server/test/apppolicy.test.js` (add HTTP tests) or a new `server/test/device-apps.test.js`

**Interfaces:**
- Consumes: `reportApps`, `getPolicy`; `requireDevice`; `createApp` from `src/app.js`.
- Produces: `POST /api/device/apps` body `{ apps: [...] }` returns `{ ok, count }`. `GET /api/device/state` additionally returns `blockedPackages` and `cameraDisabled`.

- [ ] **Step 1: Write the failing test**

Follow the existing device-route test pattern (enrol to get a token, then call with the Bearer header). Add:

```js
// server/test/device-apps.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { createApp } from '../src/app.js';
import { setPolicy, reportApps } from '../src/services/apppolicy.js';

// Build an enrolled device + token the same way the existing device tests do.
// Assume a helper enrolDevice(app) exists in the test or inline the enrol call.

test('device can report apps and read policy from /state', async () => {
  // 1. enrol -> token (reuse the project's existing enrol test helper/flow)
  // 2. POST /api/device/apps with two apps -> { ok:true, count:2 }
  // 3. admin/server sets a policy via setPolicy on the db
  // 4. GET /api/device/state returns blockedPackages + cameraDisabled
  // Assertions:
  //   report response count === 2
  //   state.blockedPackages includes the blocked package
  //   state.cameraDisabled === true
});
```

Fill the body using the same in-process `createApp(db)` + `fetch`/supertest approach the Phase 1 device tests already use, so this test is runnable (not pseudocode) before implementing.

- [ ] **Step 2: Run to verify fail**

Run: `cd server && node --test --test-timeout=10000 test/device-apps.test.js`
Expected: FAIL (route 404 / state missing fields).

- [ ] **Step 3: Implement**

In `server/src/routes/device.js`, import `{ reportApps, getPolicy }` and add, after `r.use(requireDevice(db))`:

```js
r.post('/apps', (req, res) => {
  const count = reportApps(db, req.device.id, req.body?.apps);
  logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'apps_reported', detail: { count } });
  res.json({ ok: true, count });
});
```

Extend the existing `GET /state` handler to merge the policy:

```js
r.get('/state', (req, res) => {
  const d = db.prepare('SELECT * FROM devices WHERE id=?').get(req.device.id);
  const pol = getPolicy(db, req.device.id);
  res.json({ locked: d.status === 'locked', lockMessage: d.lock_message, contact: d.contact_number,
    blockedPackages: pol.blockedPackages, cameraDisabled: pol.cameraDisabled });
});
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test --test-timeout=10000 test/device-apps.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/device.js server/test/device-apps.test.js
git commit -m "feat(2a): device reports apps; /state carries app policy"
```

---

### Task 4: Admin picker list and set/get policy

**Files:**
- Modify: `server/src/routes/admin.js`
- Test: `server/test/admin-apppolicy.test.js`

**Interfaces:**
- Consumes: `getPickerList`, `getPolicy`, `setPolicy`, `isBlockable`; `requireAdmin`, `scopeRetailer`, `ownDeviceOr` (the existing helper in admin.js), `logEvent`.
- Produces:
  - `GET /api/admin/devices/:id/apps` returns the picker list.
  - `GET /api/admin/devices/:id/app-policy` returns `{ blockedPackages, cameraDisabled }`.
  - `POST /api/admin/devices/:id/app-policy` body `{ blockedPackages, cameraDisabled }` validates and stores; returns `{ ok, blockedPackages, cameraDisabled }`.

- [ ] **Step 1: Write the failing tests**

```js
// server/test/admin-apppolicy.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { createApp } from '../src/app.js';
// Reuse the Phase 1 admin test flow: seedSuperAdmin, login to get the cookie,
// create retailer + license key + device via the admin API, then report apps for it.

test('admin sets and reads app policy; rejects invalid and denylisted packages', async () => {
  // Setup: super admin login; create retailer, key, device; device reports apps [IG, dialer].
  // GET /devices/:id/apps -> IG blockable true, dialer blockable false.
  // POST /devices/:id/app-policy { blockedPackages:['com.instagram.android'], cameraDisabled:true } -> ok.
  // GET /devices/:id/app-policy -> blockedPackages ['com.instagram.android'], cameraDisabled true.
  // POST with a package not reported -> 400.
  // POST with a denylisted package (com.android.dialer) -> 400.
});

test('retailer isolation on app policy', async () => {
  // Retailer A admin cannot GET or POST policy for retailer B's device -> 403.
});
```

Write the bodies concretely using the existing Phase 1 admin test helpers so they run.

- [ ] **Step 2: Run to verify fail**

Run: `cd server && node --test --test-timeout=10000 test/admin-apppolicy.test.js`
Expected: FAIL (routes 404).

- [ ] **Step 3: Implement**

In `server/src/routes/admin.js`, import `{ getPickerList, getPolicy, setPolicy, isBlockable }` and add (using the existing `ownDeviceOr(req,res,id)` helper):

```js
r.get('/devices/:id/apps', (req, res) => {
  const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
  res.json(getPickerList(db, dev.id));
});

r.get('/devices/:id/app-policy', (req, res) => {
  const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
  res.json(getPolicy(db, dev.id));
});

r.post('/devices/:id/app-policy', (req, res) => {
  const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
  const { blockedPackages, cameraDisabled } = req.body || {};
  if (!Array.isArray(blockedPackages)) return res.status(400).json({ error: 'blockedPackages must be an array' });
  const reported = new Set(db.prepare('SELECT package FROM device_apps WHERE device_id=?').all(dev.id).map(r => r.package));
  for (const p of blockedPackages) {
    if (typeof p !== 'string' || !reported.has(p) || !isBlockable(p)) {
      return res.status(400).json({ error: 'invalid package' });
    }
  }
  setPolicy(db, dev.id, blockedPackages, !!cameraDisabled);
  logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'app_policy_set', detail: { blocked: blockedPackages.length, cameraDisabled: !!cameraDisabled } });
  res.json({ ok: true, blockedPackages, cameraDisabled: !!cameraDisabled });
});
```

If `ownDeviceOr` is not exported/visible at this location in admin.js, keep using it exactly as the Phase 1 lock/instalment routes do (it is defined inside `adminRouter`).

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test --test-timeout=10000 test/admin-apppolicy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/admin.js server/test/admin-apppolicy.test.js
git commit -m "feat(2a): admin app picker and set/get app policy with validation"
```

---

### Task 5: Dashboard summary fields

**Files:**
- Modify: `server/src/routes/admin.js` (the `GET /devices` handler)
- Test: `server/test/admin-apppolicy.test.js` (add)

**Interfaces:**
- Produces: each device in `GET /api/admin/devices` gains `blockedCount` (integer) and `cameraDisabled` (bool).

- [ ] **Step 1: Write the failing test**

```js
test('devices list includes blockedCount and cameraDisabled', async () => {
  // After setting a policy with 1 blocked app and camera disabled,
  // GET /api/admin/devices -> the device row has blockedCount 1 and cameraDisabled true.
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && node --test --test-timeout=10000 test/admin-apppolicy.test.js`
Expected: FAIL (fields absent).

- [ ] **Step 3: Implement**

In the `GET /devices` map in `admin.js`, add to the returned object:

```js
const blockedCount = db.prepare('SELECT COUNT(*) n FROM blocked_apps WHERE device_id=?').get(d.id).n;
// ...
return { ...safe, locked: d.status === 'locked', online: !!online, nextDue, balance,
  blockedCount, cameraDisabled: !!d.camera_disabled };
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test --test-timeout=10000 test/admin-apppolicy.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/admin.js server/test/admin-apppolicy.test.js
git commit -m "feat(2a): devices list shows blockedCount and cameraDisabled"
```

---

### Task 6: Full backend test pass

**Files:**
- Test: all of `server/test/`

- [ ] **Step 1: Run the whole suite**

Run: `cd server && node --test --test-timeout=10000`
Expected: all Phase 1 tests (25) plus the new Phase 2A tests PASS, no hang.

- [ ] **Step 2: Commit any fixups**

If a Phase 1 test broke because `/state` or `/devices` shape changed, update the expectation to additive-only (the new fields are additions, old fields unchanged). Commit:

```bash
git add -A
git commit -m "test(2a): green full backend suite with app policy"
```
