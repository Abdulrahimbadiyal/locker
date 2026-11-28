# AppLocker EMI Phase 1A: Backend API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Node + SQLite backend that drives device enrolment, EMI plans, remote lock/unlock commands, and auto-unlock on payment, with an admin API and a device API.

**Architecture:** Express app with three layers: routes (HTTP), services (`emi`, `commands`), and a single SQLite data module (`db.js`). All business rules (schedule, overdue, auto-unlock) live in services and are unit-tested with no HTTP or device. HTTP routes are covered by integration tests against an in-memory SQLite.

**Tech Stack:** Node 22+ (works on 26), Express 4, better-sqlite3, bcryptjs, jsonwebtoken, node:test (built-in runner), built-in `fetch` for integration tests.

**Spec:** `docs/superpowers/specs/2026-11-28-applocker-emi-phase1-design.md`

## Global Constraints

- No em-dash (U+2014) anywhere in source or docs (codilar style guard blocks it). Use commas, colons, or new sentences.
- SQLite via better-sqlite3, synchronous API. One `db.js` owns schema and the connection; pass a `:memory:` path in tests.
- Money stored as integer paise (INR minor units) to avoid float errors. All amounts in the API are integers.
- Role values exactly `super` and `retailer`. Command types exactly `LOCK`, `UNLOCK`, `PING`. Statuses exactly as named in the spec data model (Section 5).
- Device auth: `Authorization: Bearer <token>`; token stored only as a sha256 hash. Admin auth: JWT in an httpOnly cookie named `locker_admin`.
- Every state change (enrol, plan, lock, unlock, paid) writes an `events` row.
- Dependencies pinned to exact versions in `package.json` (no `^`).

---

### Task 1: Project scaffold and database module

**Files:**
- Create: `server/package.json`
- Create: `server/.env.example`
- Create: `server/src/db.js`
- Test: `server/test/db.test.js`

**Interfaces:**
- Produces: `openDb(path = process.env.DB_PATH || 'locker.sqlite') -> Database` (better-sqlite3 instance with schema applied, foreign keys on). The same module exports `SCHEMA` (string) for inspection.

- [ ] **Step 1: Write `server/package.json`**

```json
{
  "name": "locker-server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "test": "node --test"
  },
  "dependencies": {
    "express": "4.21.2",
    "better-sqlite3": "11.8.1",
    "bcryptjs": "2.4.3",
    "jsonwebtoken": "9.0.2",
    "cookie-parser": "1.4.7"
  }
}
```

- [ ] **Step 2: Write the failing test** `server/test/db.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

test('openDb creates all tables', () => {
  const db = openDb(':memory:');
  const names = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'"
  ).all().map(r => r.name);
  for (const t of ['retailers','admins','license_keys','devices','emi_plans','instalments','commands','consents','events']) {
    assert.ok(names.includes(t), `missing table ${t}`);
  }
});

test('foreign keys are enforced', () => {
  const db = openDb(':memory:');
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && npm install && node --test test/db.test.js`
Expected: FAIL (cannot find `../src/db.js`).

- [ ] **Step 4: Write `server/src/db.js`**

```js
import Database from 'better-sqlite3';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS retailers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY, retailer_id INTEGER REFERENCES retailers(id),
  email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super','retailer')), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS license_keys (
  id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL,
  retailer_id INTEGER REFERENCES retailers(id),
  status TEXT NOT NULL CHECK(status IN ('unused','assigned','activated')) DEFAULT 'unused',
  device_id INTEGER REFERENCES devices(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY, retailer_id INTEGER NOT NULL REFERENCES retailers(id),
  imei TEXT, model TEXT, phone_number TEXT,
  status TEXT NOT NULL CHECK(status IN ('unlocked','locked')) DEFAULT 'unlocked',
  online_last_seen TEXT, enrolled_at TEXT, device_token_hash TEXT,
  lock_message TEXT, contact_number TEXT
);
CREATE TABLE IF NOT EXISTS emi_plans (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  total_price INTEGER NOT NULL, down_payment INTEGER NOT NULL,
  instalment_amount INTEGER NOT NULL, months INTEGER NOT NULL, start_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS instalments (
  id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES emi_plans(id),
  seq INTEGER NOT NULL, due_date TEXT NOT NULL, amount INTEGER NOT NULL,
  paid_at TEXT, status TEXT NOT NULL CHECK(status IN ('due','paid','overdue')) DEFAULT 'due'
);
CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  type TEXT NOT NULL CHECK(type IN ('LOCK','UNLOCK','PING')), payload_json TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','sent','acked')) DEFAULT 'pending',
  created_at TEXT NOT NULL, acked_at TEXT, result_json TEXT
);
CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY, device_id INTEGER NOT NULL REFERENCES devices(id),
  customer_name TEXT, agreed INTEGER NOT NULL, signature_text TEXT,
  agreed_at TEXT NOT NULL, terms_version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, device_id INTEGER REFERENCES devices(id),
  actor TEXT, kind TEXT NOT NULL, detail_json TEXT, created_at TEXT NOT NULL
);
`;

export function openDb(path = process.env.DB_PATH || 'locker.sqlite') {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/db.test.js`
Expected: PASS (both tests).

- [ ] **Step 6: Write `server/.env.example`**

```
PORT=4000
DB_PATH=locker.sqlite
JWT_SECRET=change-me-in-production
SUPER_ADMIN_EMAIL=admin@locker.test
SUPER_ADMIN_PASSWORD=admin1234
TERMS_VERSION=2026-11-28
```

- [ ] **Step 7: Commit**

```bash
git add server/package.json server/.env.example server/src/db.js server/test/db.test.js
git commit -m "feat(server): scaffold backend and SQLite schema"
```

---

### Task 2: EMI schedule generation

**Files:**
- Create: `server/src/services/emi.js`
- Test: `server/test/emi.schedule.test.js`

**Interfaces:**
- Produces: `buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate }) -> [{ seq, dueDate, amount }]`. `startDate` is `YYYY-MM-DD`. `dueDate` is `startDate` plus `seq` whole months (seq 1..months). The last instalment absorbs rounding so the sum of instalment amounts equals `totalPrice - downPayment`. All amounts integer paise.

- [ ] **Step 1: Write the failing test** `server/test/emi.schedule.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchedule } from '../src/services/emi.js';

test('schedule covers financed amount exactly and dates step monthly', () => {
  const rows = buildSchedule({
    totalPrice: 1200000, downPayment: 200000,
    instalmentAmount: 333334, months: 3, startDate: '2026-01-15'
  });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.dueDate), ['2026-02-15','2026-03-15','2026-04-15']);
  assert.equal(rows.reduce((s, r) => s + r.amount, 0), 1000000); // financed
  assert.equal(rows[0].amount, 333334);
  assert.equal(rows[2].amount, 1000000 - 333334 * 2); // last absorbs remainder
});

test('month overflow rolls year', () => {
  const rows = buildSchedule({
    totalPrice: 300000, downPayment: 0, instalmentAmount: 100000, months: 2, startDate: '2026-12-10'
  });
  assert.deepEqual(rows.map(r => r.dueDate), ['2027-01-10','2027-02-10']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/emi.schedule.test.js`
Expected: FAIL (buildSchedule not defined).

- [ ] **Step 3: Write minimal implementation in `server/src/services/emi.js`**

```js
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1 + n, d));
  return base.toISOString().slice(0, 10);
}

export function buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate }) {
  const financed = totalPrice - downPayment;
  const rows = [];
  let allocated = 0;
  for (let seq = 1; seq <= months; seq++) {
    const isLast = seq === months;
    const amount = isLast ? financed - allocated : instalmentAmount;
    allocated += amount;
    rows.push({ seq, dueDate: addMonths(startDate, seq), amount });
  }
  return rows;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/emi.schedule.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/emi.js server/test/emi.schedule.test.js
git commit -m "feat(server): EMI schedule generation"
```

---

### Task 3: Overdue detection and auto-unlock decision

**Files:**
- Modify: `server/src/services/emi.js`
- Test: `server/test/emi.rules.test.js`

**Interfaces:**
- Produces:
  - `isOverdue(instalment, now) -> boolean` (true when `now > due_date` and `paid_at` is null).
  - `anyOverdue(instalments, now) -> boolean`.
  - `shouldAutoUnlock({ deviceStatus, instalments, now }) -> boolean` (true when `deviceStatus === 'locked'` and `anyOverdue` is false).

- [ ] **Step 1: Write the failing test** `server/test/emi.rules.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { isOverdue, anyOverdue, shouldAutoUnlock } from '../src/services/emi.js';

const now = new Date('2026-03-01T00:00:00Z');

test('overdue when past due and unpaid', () => {
  assert.equal(isOverdue({ due_date: '2026-02-15', paid_at: null }, now), true);
  assert.equal(isOverdue({ due_date: '2026-02-15', paid_at: '2026-02-16' }, now), false);
  assert.equal(isOverdue({ due_date: '2026-04-15', paid_at: null }, now), false);
});

test('auto-unlock only when locked and nothing overdue', () => {
  const paid = [{ due_date: '2026-02-15', paid_at: '2026-02-16' }];
  const overdue = [{ due_date: '2026-02-15', paid_at: null }];
  assert.equal(shouldAutoUnlock({ deviceStatus: 'locked', instalments: paid, now }), true);
  assert.equal(shouldAutoUnlock({ deviceStatus: 'locked', instalments: overdue, now }), false);
  assert.equal(shouldAutoUnlock({ deviceStatus: 'unlocked', instalments: paid, now }), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/emi.rules.test.js`
Expected: FAIL (isOverdue not exported).

- [ ] **Step 3: Append to `server/src/services/emi.js`**

```js
export function isOverdue(inst, now = new Date()) {
  if (inst.paid_at) return false;
  return new Date(inst.due_date + 'T00:00:00Z') < now;
}

export function anyOverdue(instalments, now = new Date()) {
  return instalments.some(i => isOverdue(i, now));
}

export function shouldAutoUnlock({ deviceStatus, instalments, now = new Date() }) {
  return deviceStatus === 'locked' && !anyOverdue(instalments, now);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/emi.rules.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/emi.js server/test/emi.rules.test.js
git commit -m "feat(server): overdue and auto-unlock rules"
```

---

### Task 4: Commands service (queue lifecycle)

**Files:**
- Create: `server/src/services/commands.js`
- Test: `server/test/commands.test.js`

**Interfaces:**
- Produces (all take `db` first):
  - `enqueue(db, deviceId, type, payload = {}) -> commandId`
  - `takePending(db, deviceId) -> [{ id, type, payload }]` (marks returned rows `sent`).
  - `ack(db, commandId, { ok, detail }) -> void` (sets `acked`, `acked_at`, `result_json`).
  - `logEvent(db, { deviceId, actor, kind, detail })` (used across services).

- [ ] **Step 1: Write the failing test** `server/test/commands.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { enqueue, takePending, ack } from '../src/services/commands.js';

function seedDevice(db) {
  db.prepare("INSERT INTO retailers(id,name,created_at) VALUES(1,'R','t')").run();
  db.prepare("INSERT INTO devices(id,retailer_id,status) VALUES(1,1,'unlocked')").run();
}

test('enqueue then take marks sent and is not returned twice', () => {
  const db = openDb(':memory:'); seedDevice(db);
  const id = enqueue(db, 1, 'LOCK', { reason: 'overdue' });
  const first = takePending(db, 1);
  assert.equal(first.length, 1);
  assert.equal(first[0].type, 'LOCK');
  assert.deepEqual(first[0].payload, { reason: 'overdue' });
  assert.equal(takePending(db, 1).length, 0); // already sent
  ack(db, id, { ok: true, detail: 'locked' });
  const row = db.prepare('SELECT status FROM commands WHERE id=?').get(id);
  assert.equal(row.status, 'acked');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/commands.test.js`
Expected: FAIL (enqueue not defined).

- [ ] **Step 3: Write `server/src/services/commands.js`**

```js
export function logEvent(db, { deviceId = null, actor = 'system', kind, detail = {} }) {
  db.prepare('INSERT INTO events(device_id,actor,kind,detail_json,created_at) VALUES(?,?,?,?,?)')
    .run(deviceId, actor, kind, JSON.stringify(detail), new Date().toISOString());
}

export function enqueue(db, deviceId, type, payload = {}) {
  const info = db.prepare(
    'INSERT INTO commands(device_id,type,payload_json,status,created_at) VALUES(?,?,?,?,?)'
  ).run(deviceId, type, JSON.stringify(payload), 'pending', new Date().toISOString());
  logEvent(db, { deviceId, kind: 'command_enqueued', detail: { type } });
  return info.lastInsertRowid;
}

export function takePending(db, deviceId) {
  const rows = db.prepare("SELECT id,type,payload_json FROM commands WHERE device_id=? AND status='pending' ORDER BY id").all(deviceId);
  const mark = db.prepare("UPDATE commands SET status='sent' WHERE id=?");
  const out = [];
  const tx = db.transaction(() => {
    for (const r of rows) { mark.run(r.id); out.push({ id: r.id, type: r.type, payload: JSON.parse(r.payload_json || '{}') }); }
  });
  tx();
  return out;
}

export function ack(db, commandId, { ok, detail }) {
  db.prepare("UPDATE commands SET status='acked', acked_at=?, result_json=? WHERE id=?")
    .run(new Date().toISOString(), JSON.stringify({ ok, detail }), commandId);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/commands.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/commands.js server/test/commands.test.js
git commit -m "feat(server): command queue lifecycle"
```

---

### Task 5: Auth helpers (admin JWT + device tokens)

**Files:**
- Create: `server/src/auth.js`
- Test: `server/test/auth.test.js`

**Interfaces:**
- Produces:
  - `hashToken(raw) -> string` (sha256 hex).
  - `newDeviceToken() -> { raw, hash }` (random 32-byte hex raw, its hash).
  - `signAdmin(payload) -> jwt`, `verifyAdmin(jwt) -> payload | null` (uses `JWT_SECRET`).
  - `requireAdmin(req,res,next)` middleware: reads cookie `locker_admin`, sets `req.admin` or 401.
  - `requireDevice(db)` middleware factory: reads bearer token, matches `devices.device_token_hash`, sets `req.device` or 401.

- [ ] **Step 1: Write the failing test** `server/test/auth.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { hashToken, newDeviceToken, signAdmin, verifyAdmin } from '../src/auth.js';

test('hashToken is stable and newDeviceToken matches its hash', () => {
  const { raw, hash } = newDeviceToken();
  assert.equal(hashToken(raw), hash);
  assert.notEqual(raw, hash);
});

test('admin jwt round-trips and rejects tampering', () => {
  const jwt = signAdmin({ id: 1, role: 'super' });
  assert.equal(verifyAdmin(jwt).role, 'super');
  assert.equal(verifyAdmin(jwt + 'x'), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/auth.test.js`
Expected: FAIL (cannot find `../src/auth.js`).

- [ ] **Step 3: Write `server/src/auth.js`**

```js
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const secret = () => process.env.JWT_SECRET || 'change-me-in-production';

export const hashToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');
export function newDeviceToken() {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: hashToken(raw) };
}
export const signAdmin = (payload) => jwt.sign(payload, secret(), { expiresIn: '12h' });
export function verifyAdmin(token) {
  try { return jwt.verify(token, secret()); } catch { return null; }
}

export function requireAdmin(req, res, next) {
  const token = req.cookies?.locker_admin;
  const admin = token && verifyAdmin(token);
  if (!admin) return res.status(401).json({ error: 'unauthorized' });
  req.admin = admin;
  next();
}

export function requireDevice(db) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const raw = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!raw) return res.status(401).json({ error: 'no token' });
    const device = db.prepare('SELECT * FROM devices WHERE device_token_hash=?').get(hashToken(raw));
    if (!device) return res.status(401).json({ error: 'bad token' });
    req.device = device;
    next();
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/auth.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/auth.js server/test/auth.test.js
git commit -m "feat(server): admin JWT and device token auth"
```

---

### Task 6: App factory, login, seed super admin

**Files:**
- Create: `server/src/app.js` (export `createApp(db)`; no listen)
- Create: `server/src/index.js` (opens db, seeds super admin, listens)
- Create: `server/src/seed.js`
- Test: `server/test/auth.login.test.js`

**Interfaces:**
- Consumes: `openDb`, `signAdmin`, `requireAdmin`, `requireDevice`.
- Produces: `createApp(db) -> express app` with JSON body parsing, cookie parser, and `POST /api/admin/login` (`{email,password}` -> sets cookie, returns `{id,role,retailerId}`); `POST /api/admin/logout`; `GET /api/admin/me`. `seedSuperAdmin(db)` inserts the super admin from env if absent.

- [ ] **Step 1: Write the failing test** `server/test/auth.login.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function start() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const { port } = srv.address();
  return { db, srv, base: `http://127.0.0.1:${port}` };
}

test('login succeeds with seeded super admin and sets cookie', async () => {
  const { srv, base } = await start();
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' })
  });
  assert.equal(res.status, 200);
  assert.ok((res.headers.get('set-cookie') || '').includes('locker_admin='));
  assert.equal((await res.json()).role, 'super');
  srv.close();
});

test('login fails with wrong password', async () => {
  const { srv, base } = await start();
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'nope' })
  });
  assert.equal(res.status, 401);
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/auth.login.test.js`
Expected: FAIL (cannot find `../src/app.js`).

- [ ] **Step 3: Write `server/src/seed.js`**

```js
import bcrypt from 'bcryptjs';

export function seedSuperAdmin(db, opts = {}) {
  const email = opts.email || process.env.SUPER_ADMIN_EMAIL || 'admin@locker.test';
  const password = opts.password || process.env.SUPER_ADMIN_PASSWORD || 'admin1234';
  const exists = db.prepare('SELECT id FROM admins WHERE email=?').get(email);
  if (exists) return exists.id;
  const info = db.prepare('INSERT INTO admins(email,password_hash,role,created_at) VALUES(?,?,?,?)')
    .run(email, bcrypt.hashSync(password, 10), 'super', new Date().toISOString());
  return info.lastInsertRowid;
}
```

- [ ] **Step 4: Write `server/src/app.js`**

```js
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { signAdmin, requireAdmin } from './auth.js';

export function createApp(db) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.post('/api/admin/login', (req, res) => {
    const { email, password } = req.body || {};
    const admin = db.prepare('SELECT * FROM admins WHERE email=?').get(email);
    if (!admin || !bcrypt.compareSync(password || '', admin.password_hash)) {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    const token = signAdmin({ id: admin.id, role: admin.role, retailerId: admin.retailer_id });
    res.cookie('locker_admin', token, { httpOnly: true, sameSite: 'lax' });
    res.json({ id: admin.id, role: admin.role, retailerId: admin.retailer_id });
  });

  app.post('/api/admin/logout', (req, res) => { res.clearCookie('locker_admin'); res.json({ ok: true }); });
  app.get('/api/admin/me', requireAdmin, (req, res) => res.json(req.admin));

  app.locals.db = db;
  return app;
}
```

- [ ] **Step 5: Write `server/src/index.js`**

```js
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedSuperAdmin } from './seed.js';

const db = openDb();
seedSuperAdmin(db);
const port = Number(process.env.PORT || 4000);
createApp(db).listen(port, () => console.log(`locker server on :${port}`));
```

- [ ] **Step 6: Run tests to verify pass**

Run: `node --test test/auth.login.test.js`
Expected: PASS (both).

- [ ] **Step 7: Commit**

```bash
git add server/src/app.js server/src/index.js server/src/seed.js server/test/auth.login.test.js
git commit -m "feat(server): app factory, admin login, super-admin seed"
```

---

### Task 7: Retailers and license keys (admin routes)

**Files:**
- Create: `server/src/routes/admin.js` (mounted at `/api/admin` by `app.js`)
- Modify: `server/src/app.js:` (mount `adminRouter(db)` after the login routes)
- Test: `server/test/admin.retailers.test.js`

**Interfaces:**
- Consumes: `requireAdmin`, db.
- Produces routes (all require admin; super-only where noted):
  - `POST /api/admin/retailers` (super) `{name,phone}` -> retailer. `GET /api/admin/retailers` (super) -> list.
  - `POST /api/admin/license-keys` (super) `{retailerId, count=1}` -> created keys (status `assigned`). `GET /api/admin/license-keys` -> keys scoped to caller (super sees all; retailer sees own).
- A shared helper `scopeRetailer(req)` returns the retailer id a non-super caller is limited to, or null for super.

- [ ] **Step 1: Write the failing test** `server/test/admin.retailers.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function loginSuper() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' })
  });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { db, srv, base, cookie };
}

test('super creates retailer then license keys', async () => {
  const { srv, base, cookie } = await loginSuper();
  const r = await fetch(base + '/api/admin/retailers', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Shop A', phone: '0800' })
  });
  assert.equal(r.status, 201);
  const retailer = await r.json();
  const k = await fetch(base + '/api/admin/license-keys', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ retailerId: retailer.id, count: 2 })
  });
  assert.equal(k.status, 201);
  const keys = await k.json();
  assert.equal(keys.length, 2);
  assert.equal(keys[0].status, 'assigned');
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/admin.retailers.test.js`
Expected: FAIL (route 404 / router missing).

- [ ] **Step 3: Write `server/src/routes/admin.js`**

```js
import express from 'express';
import crypto from 'node:crypto';
import { requireAdmin } from '../auth.js';

const genKey = () => 'LK-' + crypto.randomBytes(5).toString('hex').toUpperCase();
export const scopeRetailer = (req) => (req.admin.role === 'super' ? null : req.admin.retailerId);

export function adminRouter(db) {
  const r = express.Router();
  r.use(requireAdmin);

  r.post('/retailers', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { name, phone } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name required' });
    const info = db.prepare('INSERT INTO retailers(name,phone,created_at) VALUES(?,?,?)')
      .run(name, phone || null, new Date().toISOString());
    res.status(201).json({ id: info.lastInsertRowid, name, phone });
  });

  r.get('/retailers', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    res.json(db.prepare('SELECT * FROM retailers ORDER BY id').all());
  });

  r.post('/license-keys', (req, res) => {
    if (req.admin.role !== 'super') return res.status(403).json({ error: 'super only' });
    const { retailerId, count = 1 } = req.body || {};
    if (!retailerId) return res.status(400).json({ error: 'retailerId required' });
    const ins = db.prepare('INSERT INTO license_keys(key,retailer_id,status,created_at) VALUES(?,?,?,?)');
    const out = [];
    for (let i = 0; i < count; i++) {
      const key = genKey();
      ins.run(key, retailerId, 'assigned', new Date().toISOString());
      out.push({ key, retailerId, status: 'assigned' });
    }
    res.status(201).json(out);
  });

  r.get('/license-keys', (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? db.prepare('SELECT * FROM license_keys WHERE retailer_id=? ORDER BY id').all(scope)
      : db.prepare('SELECT * FROM license_keys ORDER BY id').all();
    res.json(rows);
  });

  return r;
}
```

- [ ] **Step 4: Mount it in `server/src/app.js`**

Add after the `/api/admin/me` route, before `return app`:

```js
import { adminRouter } from './routes/admin.js';
// ...
app.use('/api/admin', adminRouter(db));
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/admin.retailers.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/admin.js server/src/app.js server/test/admin.retailers.test.js
git commit -m "feat(server): retailers and license keys"
```

---

### Task 8: Enrol device record and EMI plan (admin routes)

**Files:**
- Modify: `server/src/routes/admin.js` (add device + plan routes)
- Test: `server/test/admin.devices.test.js`

**Interfaces:**
- Consumes: `buildSchedule`, `logEvent`, `scopeRetailer`.
- Produces:
  - `POST /api/admin/devices` `{licenseKey, imei, model, phoneNumber, lockMessage?, contactNumber?}` -> creates a `devices` row (status `unlocked`) bound to the key's retailer, leaves the key `assigned` (the app activates it). Returns device with an `enrolCode` equal to `licenseKey`.
  - `GET /api/admin/devices` -> devices scoped to caller, each with `{nextDue, balance, locked}` derived fields.
  - `POST /api/admin/devices/:id/plan` `{totalPrice, downPayment, instalmentAmount, months, startDate}` -> creates plan + instalments via `buildSchedule`.

- [ ] **Step 1: Write the failing test** `server/test/admin.devices.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function ctx() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  return { srv, base, H, key: keys[0].key };
}

test('enrol device then attach EMI plan generates instalments', async () => {
  const { srv, base, H, key } = await ctx();
  const d = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H,
    body: JSON.stringify({ licenseKey: key, imei: '3570', model: 'Pixel', phoneNumber: '900' }) })).json();
  assert.equal(d.status, 'unlocked');
  assert.equal(d.enrolCode, key);
  const p = await fetch(base + `/api/admin/devices/${d.id}/plan`, { method: 'POST', headers: H,
    body: JSON.stringify({ totalPrice: 1200000, downPayment: 200000, instalmentAmount: 500000, months: 2, startDate: '2026-01-10' }) });
  assert.equal(p.status, 201);
  assert.equal((await p.json()).instalments.length, 2);
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/admin.devices.test.js`
Expected: FAIL (device route missing).

- [ ] **Step 3: Add to `server/src/routes/admin.js`** (inside `adminRouter`, before `return r`)

```js
  r.post('/devices', (req, res) => {
    const { licenseKey, imei, model, phoneNumber, lockMessage, contactNumber } = req.body || {};
    const key = db.prepare("SELECT * FROM license_keys WHERE key=?").get(licenseKey);
    if (!key || key.status === 'activated') return res.status(400).json({ error: 'invalid or used key' });
    const scope = scopeRetailer(req);
    if (scope && key.retailer_id !== scope) return res.status(403).json({ error: 'key not yours' });
    const info = db.prepare(`INSERT INTO devices(retailer_id,imei,model,phone_number,status,lock_message,contact_number)
      VALUES(?,?,?,?,'unlocked',?,?)`).run(key.retailer_id, imei, model, phoneNumber, lockMessage || 'EMI overdue', contactNumber || null);
    logEvent(db, { deviceId: info.lastInsertRowid, actor: `admin:${req.admin.id}`, kind: 'device_enrolled', detail: { imei, model } });
    res.status(201).json({ id: info.lastInsertRowid, status: 'unlocked', enrolCode: licenseKey });
  });

  r.get('/devices', (req, res) => {
    const scope = scopeRetailer(req);
    const rows = scope
      ? db.prepare('SELECT * FROM devices WHERE retailer_id=? ORDER BY id').all(scope)
      : db.prepare('SELECT * FROM devices ORDER BY id').all();
    const now = new Date();
    res.json(rows.map(d => {
      const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(d.id);
      const insts = plan ? db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : [];
      const unpaid = insts.filter(i => !i.paid_at);
      const balance = unpaid.reduce((s, i) => s + i.amount, 0);
      const nextDue = unpaid[0]?.due_date || null;
      const online = d.online_last_seen && (now - new Date(d.online_last_seen)) < 120000;
      return { ...d, locked: d.status === 'locked', online: !!online, nextDue, balance };
    }));
  });

  r.post('/devices/:id/plan', (req, res) => {
    const id = Number(req.params.id);
    const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) return res.status(404).json({ error: 'no device' });
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) return res.status(403).json({ error: 'not yours' });
    const { totalPrice, downPayment, instalmentAmount, months, startDate } = req.body || {};
    const planInfo = db.prepare(`INSERT INTO emi_plans(device_id,total_price,down_payment,instalment_amount,months,start_date)
      VALUES(?,?,?,?,?,?)`).run(id, totalPrice, downPayment, instalmentAmount, months, startDate);
    const planId = planInfo.lastInsertRowid;
    const rows = buildSchedule({ totalPrice, downPayment, instalmentAmount, months, startDate });
    const ins = db.prepare('INSERT INTO instalments(plan_id,seq,due_date,amount,status) VALUES(?,?,?,?,?)');
    for (const row of rows) ins.run(planId, row.seq, row.dueDate, row.amount, 'due');
    logEvent(db, { deviceId: id, actor: `admin:${req.admin.id}`, kind: 'plan_created', detail: { planId } });
    res.status(201).json({ planId, instalments: rows });
  });
```

- [ ] **Step 4: Add imports at the top of `server/src/routes/admin.js`**

```js
import { buildSchedule } from '../services/emi.js';
import { logEvent } from '../services/commands.js';
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/admin.devices.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/admin.js server/test/admin.devices.test.js
git commit -m "feat(server): device enrolment records and EMI plans"
```

---

### Task 9: Lock, unlock, and mark-paid with auto-unlock (admin routes)

**Files:**
- Modify: `server/src/routes/admin.js`
- Test: `server/test/admin.lockpay.test.js`

**Interfaces:**
- Consumes: `enqueue`, `shouldAutoUnlock`, `logEvent`.
- Produces:
  - `POST /api/admin/devices/:id/lock` -> sets device `locked`, enqueues `LOCK`, returns `{commandId}`.
  - `POST /api/admin/devices/:id/unlock` -> sets `unlocked`, enqueues `UNLOCK`.
  - `POST /api/admin/instalments/:id/pay` -> sets `paid_at`+status `paid`; if the device is `locked` and `shouldAutoUnlock` is now true, sets device `unlocked` and enqueues `UNLOCK`; returns `{paid:true, autoUnlocked:boolean}`.

- [ ] **Step 1: Write the failing test** `server/test/admin.lockpay.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function withDeviceAndOverduePlan() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9' }) })).json();
  // one instalment already overdue (start in the past)
  await fetch(base + `/api/admin/devices/${dev.id}/plan`, { method: 'POST', headers: H, body: JSON.stringify({ totalPrice: 100000, downPayment: 0, instalmentAmount: 100000, months: 1, startDate: '2020-01-01' }) });
  return { db, srv, base, H, deviceId: dev.id };
}

test('lock then pay the overdue instalment auto-unlocks', async () => {
  const { db, srv, base, H, deviceId } = await withDeviceAndOverduePlan();
  const lock = await (await fetch(base + `/api/admin/devices/${deviceId}/lock`, { method: 'POST', headers: H })).json();
  assert.ok(lock.commandId);
  assert.equal(db.prepare('SELECT status FROM devices WHERE id=?').get(deviceId).status, 'locked');
  const inst = db.prepare('SELECT i.id FROM instalments i JOIN emi_plans p ON p.id=i.plan_id WHERE p.device_id=?').get(deviceId);
  const pay = await (await fetch(base + `/api/admin/instalments/${inst.id}/pay`, { method: 'POST', headers: H })).json();
  assert.equal(pay.autoUnlocked, true);
  assert.equal(db.prepare('SELECT status FROM devices WHERE id=?').get(deviceId).status, 'unlocked');
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/admin.lockpay.test.js`
Expected: FAIL (routes missing).

- [ ] **Step 3: Add to `server/src/routes/admin.js`** (inside `adminRouter`, before `return r`)

```js
  const ownDeviceOr = (req, res, id) => {
    const dev = db.prepare('SELECT * FROM devices WHERE id=?').get(id);
    if (!dev) { res.status(404).json({ error: 'no device' }); return null; }
    const scope = scopeRetailer(req);
    if (scope && dev.retailer_id !== scope) { res.status(403).json({ error: 'not yours' }); return null; }
    return dev;
  };

  r.post('/devices/:id/lock', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    db.prepare("UPDATE devices SET status='locked' WHERE id=?").run(dev.id);
    const commandId = enqueue(db, dev.id, 'LOCK', { message: dev.lock_message });
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'locked' });
    res.json({ commandId });
  });

  r.post('/devices/:id/unlock', (req, res) => {
    const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
    db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
    const commandId = enqueue(db, dev.id, 'UNLOCK', {});
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'unlocked' });
    res.json({ commandId });
  });

  r.post('/instalments/:id/pay', (req, res) => {
    const inst = db.prepare('SELECT * FROM instalments WHERE id=?').get(Number(req.params.id));
    if (!inst) return res.status(404).json({ error: 'no instalment' });
    const plan = db.prepare('SELECT * FROM emi_plans WHERE id=?').get(inst.plan_id);
    const dev = ownDeviceOr(req, res, plan.device_id); if (!dev) return;
    db.prepare("UPDATE instalments SET paid_at=?, status='paid' WHERE id=?").run(new Date().toISOString(), inst.id);
    logEvent(db, { deviceId: dev.id, actor: `admin:${req.admin.id}`, kind: 'instalment_paid', detail: { instalmentId: inst.id } });
    const all = db.prepare('SELECT * FROM instalments WHERE plan_id=?').all(plan.id);
    let autoUnlocked = false;
    if (shouldAutoUnlock({ deviceStatus: dev.status, instalments: all, now: new Date() })) {
      db.prepare("UPDATE devices SET status='unlocked' WHERE id=?").run(dev.id);
      enqueue(db, dev.id, 'UNLOCK', { reason: 'paid' });
      logEvent(db, { deviceId: dev.id, actor: 'system', kind: 'auto_unlocked' });
      autoUnlocked = true;
    }
    res.json({ paid: true, autoUnlocked });
  });
```

- [ ] **Step 4: Extend the imports in `server/src/routes/admin.js`**

```js
import { buildSchedule, shouldAutoUnlock } from '../services/emi.js';
import { logEvent, enqueue } from '../services/commands.js';
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/admin.lockpay.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/admin.js server/test/admin.lockpay.test.js
git commit -m "feat(server): lock, unlock, mark-paid with auto-unlock"
```

---

### Task 10: Device API (enrol, poll, ack, status)

**Files:**
- Create: `server/src/routes/device.js`
- Modify: `server/src/app.js` (mount `deviceRouter(db)` at `/api/device`)
- Test: `server/test/device.flow.test.js`

**Interfaces:**
- Consumes: `takePending`, `ack`, `requireDevice`, `newDeviceToken`, `logEvent`.
- Produces:
  - `POST /api/device/enrol` `{licenseKey, imei, model, phoneNumber, consent:{customerName,agreed,signatureText}}` -> binds the key's device (or the device enrolled by admin for that key's retailer), stores consent, sets `device_token_hash`, marks key `activated`, returns `{deviceId, deviceToken, lockMessage, contactNumber}`. Refuses with 400 when `consent.agreed` is not true.
  - `GET /api/device/commands` (device auth) -> `[{id,type,payload}]`, marks sent.
  - `POST /api/device/commands/:id/ack` (device auth) `{ok,detail}`.
  - `POST /api/device/status` (device auth) `{locked,deviceOwner,appVersion}` -> updates `status` + `online_last_seen`.

- [ ] **Step 1: Write the failing test** `server/test/device.flow.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET = 'test-secret';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedSuperAdmin } from '../src/seed.js';

async function enrolledDevice() {
  const db = openDb(':memory:');
  seedSuperAdmin(db, { email: 'a@b.c', password: 'pw123456' });
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'pw123456' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { 'content-type': 'application/json', cookie };
  const rt = await (await fetch(base + '/api/admin/retailers', { method: 'POST', headers: H, body: JSON.stringify({ name: 'S' }) })).json();
  const keys = await (await fetch(base + '/api/admin/license-keys', { method: 'POST', headers: H, body: JSON.stringify({ retailerId: rt.id }) })).json();
  const dev = await (await fetch(base + '/api/admin/devices', { method: 'POST', headers: H, body: JSON.stringify({ licenseKey: keys[0].key, imei: '1', model: 'm', phoneNumber: '9' }) })).json();
  return { db, srv, base, H, key: keys[0].key, deviceId: dev.id };
}

test('enrol refuses without consent', async () => {
  const { srv, base, key } = await enrolledDevice();
  const res = await fetch(base + '/api/device/enrol', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ licenseKey: key, imei: '1', model: 'm', phoneNumber: '9', consent: { agreed: false } }) });
  assert.equal(res.status, 400);
  srv.close();
});

test('device enrols, receives a queued LOCK, acks, reports status', async () => {
  const { srv, base, H, key, deviceId } = await enrolledDevice();
  const enr = await (await fetch(base + '/api/device/enrol', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ licenseKey: key, imei: '1', model: 'm', phoneNumber: '9', consent: { customerName: 'C', agreed: true, signatureText: 'C' } }) })).json();
  assert.ok(enr.deviceToken);
  const DH = { authorization: `Bearer ${enr.deviceToken}` };
  await fetch(base + `/api/admin/devices/${deviceId}/lock`, { method: 'POST', headers: H });
  const cmds = await (await fetch(base + '/api/device/commands', { headers: DH })).json();
  assert.equal(cmds.length, 1);
  assert.equal(cmds[0].type, 'LOCK');
  const a = await fetch(base + `/api/device/commands/${cmds[0].id}/ack`, { method: 'POST', headers: { ...DH, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, detail: 'locked' }) });
  assert.equal(a.status, 200);
  const s = await fetch(base + '/api/device/status', { method: 'POST', headers: { ...DH, 'content-type': 'application/json' }, body: JSON.stringify({ locked: true, deviceOwner: false, appVersion: '0.1.0' }) });
  assert.equal(s.status, 200);
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/device.flow.test.js`
Expected: FAIL (device routes missing).

- [ ] **Step 3: Write `server/src/routes/device.js`**

```js
import express from 'express';
import { requireDevice, newDeviceToken } from '../auth.js';
import { takePending, ack, logEvent } from '../services/commands.js';

export function deviceRouter(db) {
  const r = express.Router();

  r.post('/enrol', (req, res) => {
    const { licenseKey, imei, model, phoneNumber, consent } = req.body || {};
    if (!consent || consent.agreed !== true) return res.status(400).json({ error: 'consent required' });
    const key = db.prepare('SELECT * FROM license_keys WHERE key=?').get(licenseKey);
    if (!key) return res.status(400).json({ error: 'unknown key' });
    let device = db.prepare('SELECT * FROM devices WHERE retailer_id=? AND device_token_hash IS NULL ORDER BY id').get(key.retailer_id);
    if (!device) {
      const info = db.prepare("INSERT INTO devices(retailer_id,imei,model,phone_number,status) VALUES(?,?,?,?,'unlocked')")
        .run(key.retailer_id, imei, model, phoneNumber);
      device = db.prepare('SELECT * FROM devices WHERE id=?').get(info.lastInsertRowid);
    }
    const { raw, hash } = newDeviceToken();
    db.prepare('UPDATE devices SET imei=?,model=?,phone_number=?,device_token_hash=?,enrolled_at=? WHERE id=?')
      .run(imei || device.imei, model || device.model, phoneNumber || device.phone_number, hash, new Date().toISOString(), device.id);
    db.prepare('UPDATE license_keys SET status=?, device_id=? WHERE id=?').run('activated', device.id, key.id);
    db.prepare('INSERT INTO consents(device_id,customer_name,agreed,signature_text,agreed_at,terms_version) VALUES(?,?,?,?,?,?)')
      .run(device.id, consent.customerName || null, 1, consent.signatureText || null, new Date().toISOString(), process.env.TERMS_VERSION || '2026-11-28');
    logEvent(db, { deviceId: device.id, actor: 'device', kind: 'activated' });
    const fresh = db.prepare('SELECT * FROM devices WHERE id=?').get(device.id);
    res.json({ deviceId: device.id, deviceToken: raw, lockMessage: fresh.lock_message, contactNumber: fresh.contact_number });
  });

  r.use(requireDevice(db));

  r.get('/commands', (req, res) => res.json(takePending(db, req.device.id)));

  r.post('/commands/:id/ack', (req, res) => {
    ack(db, Number(req.params.id), { ok: !!req.body?.ok, detail: req.body?.detail || '' });
    res.json({ ok: true });
  });

  r.post('/status', (req, res) => {
    const { locked, deviceOwner, appVersion } = req.body || {};
    db.prepare('UPDATE devices SET status=?, online_last_seen=? WHERE id=?')
      .run(locked ? 'locked' : 'unlocked', new Date().toISOString(), req.device.id);
    logEvent(db, { deviceId: req.device.id, actor: 'device', kind: 'status', detail: { deviceOwner, appVersion } });
    res.json({ ok: true });
  });

  return r;
}
```

- [ ] **Step 4: Mount it in `server/src/app.js`**

```js
import { deviceRouter } from './routes/device.js';
// after admin router:
app.use('/api/device', deviceRouter(db));
```

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/device.flow.test.js`
Expected: PASS (both).

- [ ] **Step 6: Run the whole suite**

Run: `node --test`
Expected: all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/device.js server/src/app.js server/test/device.flow.test.js
git commit -m "feat(server): device enrol, poll, ack, status API"
```

---

### Task 11: Serve the admin SPA and a health route

**Files:**
- Modify: `server/src/app.js` (static mount + `/api/health`)
- Test: `server/test/health.test.js`

**Interfaces:**
- Produces: `GET /api/health -> {ok:true}`; static files from `server/public/admin` served at `/admin` (the SPA from plan 1B lands here). Unknown `/admin/*` paths fall back to `index.html` for client routing.

- [ ] **Step 1: Write the failing test** `server/test/health.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

test('health returns ok', async () => {
  const srv = createApp(openDb(':memory:')).listen(0);
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/health`);
  assert.deepEqual(await res.json(), { ok: true });
  srv.close();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/health.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Add to `server/src/app.js`** (after routers, before `return app`)

```js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// ...
app.get('/api/health', (req, res) => res.json({ ok: true }));
const __dir = path.dirname(fileURLToPath(import.meta.url));
const spa = path.join(__dir, '..', 'public', 'admin');
app.use('/admin', express.static(spa));
app.get('/admin/*', (req, res) => res.sendFile(path.join(spa, 'index.html')));
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/health.test.js`
Expected: PASS.

- [ ] **Step 5: Create a placeholder so the static mount exists**

```bash
mkdir -p server/public/admin && printf '<!doctype html><title>Locker Admin</title><p>Admin SPA build goes here (plan 1B).' > server/public/admin/index.html
```

- [ ] **Step 6: Commit**

```bash
git add server/src/app.js server/test/health.test.js server/public/admin/index.html
git commit -m "feat(server): health route and admin static hosting"
```

---

## Self-Review

- **Spec coverage:** enrolment (T8/T10), license keys (T7), EMI plan setup (T8), remote lock/unlock (T9), payment tracking + auto-unlock (T9), dashboard data (T8 GET /devices), roles super/retailer scoping (T7-T9), consent at enrol (T10), device status/last-seen (T10), audit events (all). Lock screen content fields (lock_message/contact) are stored (T8) and returned to the device (T10); rendering is plan 1C. Reminders, scheduler, lock levels, tamper, location, iOS, reports are Phase 2+ per spec, no task here, by design.
- **Placeholder scan:** none; every step has real code and a concrete run command.
- **Type consistency:** command types and statuses match the schema CHECK constraints; `scopeRetailer`, `logEvent`, `enqueue`, `takePending`, `ack`, `buildSchedule`, `shouldAutoUnlock` names are consistent across tasks; admin cookie name `locker_admin` consistent in auth and app.

## Verification (end of plan)

Run the full suite and start the server manually:

```bash
cd server && npm install && node --test
cp .env.example .env && node src/index.js   # then open http://127.0.0.1:4000/api/health
```
