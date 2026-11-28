# AppLocker EMI Phase 1B: Admin Web Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-page admin/retailer panel for login, retailers, license keys, device enrolment, EMI plan setup, and a device dashboard with lock/unlock and mark-paid, served by the Phase 1A backend.

**Architecture:** React + Vite SPA in `admin/`, built into `server/public/admin` so the backend serves it at `/admin`. One thin API client wraps the Phase 1A endpoints. State is local to each screen (no global store needed at this size). Vitest covers the API client and the EMI-form math; screens are verified in a browser against a running backend.

**Tech Stack:** React 18, Vite 6, Vitest, native `fetch` with `credentials: 'include'`.

**Spec:** `docs/superpowers/specs/2026-11-28-applocker-emi-phase1-design.md`
**Depends on:** `docs/superpowers/plans/2026-11-28-phase1a-backend-api.md` (the API contract).

## Global Constraints

- No em-dash (U+2014) anywhere (codilar style guard).
- Amounts are integer paise end to end. The EMI form takes rupees from the user and converts to paise (x100) before sending; display divides by 100.
- All API calls send cookies (`credentials: 'include'`); the dev server proxies `/api` to `http://127.0.0.1:4000`.
- Build output goes to `../server/public/admin` so 1A serves it. Client-side routes live under `/admin`.
- Dependencies pinned to exact versions.

---

### Task 1: Vite scaffold, dev proxy, build to server

**Files:**
- Create: `admin/package.json`, `admin/vite.config.js`, `admin/index.html`, `admin/src/main.jsx`, `admin/src/App.jsx`

**Interfaces:**
- Produces: a buildable SPA. `npm run build` writes to `server/public/admin`. `npm run dev` serves on 5173 and proxies `/api` to the backend.

- [ ] **Step 1: Write `admin/package.json`**

```json
{
  "name": "locker-admin",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  },
  "dependencies": { "react": "18.3.1", "react-dom": "18.3.1" },
  "devDependencies": { "vite": "6.0.7", "@vitejs/plugin-react": "4.3.4", "vitest": "2.1.8" }
}
```

- [ ] **Step 2: Write `admin/vite.config.js`**

```js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  build: { outDir: '../server/public/admin', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:4000' } }
});
```

- [ ] **Step 3: Write `admin/index.html`**

```html
<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Locker Admin</title></head>
<body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>
```

- [ ] **Step 4: Write `admin/src/main.jsx`**

```jsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
createRoot(document.getElementById('root')).render(<App />);
```

- [ ] **Step 5: Write a minimal `admin/src/App.jsx`**

```jsx
import React from 'react';
export default function App() { return <h1>Locker Admin</h1>; }
```

- [ ] **Step 6: Verify build and dev**

Run: `cd admin && npm install && npm run build`
Expected: output written to `server/public/admin`. Then `npm run dev` serves the page at `http://localhost:5173/admin/`.

- [ ] **Step 7: Commit**

```bash
git add admin/ server/public/admin
git commit -m "feat(admin): vite scaffold building into server/public/admin"
```

---

### Task 2: API client

**Files:**
- Create: `admin/src/api.js`
- Test: `admin/src/api.test.js`

**Interfaces:**
- Produces an `api` object: `login(email,password)`, `me()`, `logout()`, `listRetailers()`, `createRetailer(name,phone)`, `listKeys()`, `createKeys(retailerId,count)`, `listDevices()`, `enrolDevice(body)`, `createPlan(deviceId,body)`, `lock(id)`, `unlock(id)`, `pay(instalmentId)`. Each returns parsed JSON and throws `Error(message)` on non-2xx. A `rupeesToPaise(n)` and `paiseToRupees(n)` helper is exported.

- [ ] **Step 1: Write the failing test** `admin/src/api.test.js`

```js
import { describe, it, expect, vi } from 'vitest';
import { api, rupeesToPaise, paiseToRupees } from './api.js';

describe('money helpers', () => {
  it('converts rupees and paise', () => {
    expect(rupeesToPaise(1200)).toBe(120000);
    expect(paiseToRupees(120000)).toBe(1200);
  });
});

describe('api.login', () => {
  it('throws on non-2xx with server message', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'invalid credentials' }) });
    await expect(api.login('a', 'b')).rejects.toThrow('invalid credentials');
  });
  it('returns json on success', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ role: 'super' }) });
    expect(await api.login('a', 'b')).toEqual({ role: 'super' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/api.test.js`
Expected: FAIL (cannot resolve `./api.js`).

- [ ] **Step 3: Write `admin/src/api.js`**

```js
export const rupeesToPaise = (n) => Math.round(Number(n) * 100);
export const paiseToRupees = (n) => Number(n) / 100;

async function req(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'include',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  login: (email, password) => req('POST', '/api/admin/login', { email, password }),
  me: () => req('GET', '/api/admin/me'),
  logout: () => req('POST', '/api/admin/logout'),
  listRetailers: () => req('GET', '/api/admin/retailers'),
  createRetailer: (name, phone) => req('POST', '/api/admin/retailers', { name, phone }),
  listKeys: () => req('GET', '/api/admin/license-keys'),
  createKeys: (retailerId, count) => req('POST', '/api/admin/license-keys', { retailerId, count }),
  listDevices: () => req('GET', '/api/admin/devices'),
  enrolDevice: (body) => req('POST', '/api/admin/devices', body),
  createPlan: (deviceId, body) => req('POST', `/api/admin/devices/${deviceId}/plan`, body),
  lock: (id) => req('POST', `/api/admin/devices/${id}/lock`),
  unlock: (id) => req('POST', `/api/admin/devices/${id}/unlock`),
  pay: (instalmentId) => req('POST', `/api/admin/instalments/${instalmentId}/pay`)
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add admin/src/api.js admin/src/api.test.js
git commit -m "feat(admin): API client with money helpers"
```

---

### Task 3: Login screen and session gate

**Files:**
- Create: `admin/src/screens/Login.jsx`
- Modify: `admin/src/App.jsx` (call `api.me()` on mount; show Login or Dashboard)

**Interfaces:**
- Consumes: `api.login`, `api.me`, `api.logout`.
- Produces: `App` renders `Login` until `me()` resolves to an admin, then renders `Dashboard` (Task 6). `Login` calls `onLogin(admin)` after a successful login.

- [ ] **Step 1: Write `admin/src/screens/Login.jsx`**

```jsx
import React, { useState } from 'react';
import { api } from '../api.js';

export default function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault(); setErr('');
    try { onLogin(await api.login(email, password)); }
    catch (e) { setErr(e.message); }
  }
  return (
    <form onSubmit={submit} style={{ maxWidth: 320, margin: '80px auto', display: 'grid', gap: 8 }}>
      <h2>Locker Admin</h2>
      <input placeholder="email" value={email} onChange={e => setEmail(e.target.value)} />
      <input placeholder="password" type="password" value={password} onChange={e => setPassword(e.target.value)} />
      <button type="submit">Sign in</button>
      {err && <p style={{ color: 'crimson' }}>{err}</p>}
    </form>
  );
}
```

- [ ] **Step 2: Rewrite `admin/src/App.jsx`**

```jsx
import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import Login from './screens/Login.jsx';
import Dashboard from './screens/Dashboard.jsx';

export default function App() {
  const [admin, setAdmin] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { api.me().then(setAdmin).catch(() => {}).finally(() => setReady(true)); }, []);
  if (!ready) return <p style={{ textAlign: 'center', marginTop: 80 }}>Loading...</p>;
  if (!admin) return <Login onLogin={setAdmin} />;
  return <Dashboard admin={admin} onLogout={() => { api.logout(); setAdmin(null); }} />;
}
```

- [ ] **Step 3: Verify in browser**

With the 1A server running (`node src/index.js`) and `npm run dev`, open `http://localhost:5173/admin/`, log in with the seeded super admin (`admin@locker.test` / `admin1234`). Expect the dashboard shell (Task 6) to appear. Wrong password shows the error.

- [ ] **Step 4: Commit**

```bash
git add admin/src/screens/Login.jsx admin/src/App.jsx
git commit -m "feat(admin): login and session gate"
```

---

### Task 4: Retailers and license keys screen

**Files:**
- Create: `admin/src/screens/Retailers.jsx`

**Interfaces:**
- Consumes: `api.listRetailers`, `api.createRetailer`, `api.listKeys`, `api.createKeys`.
- Produces: a `Retailers` component (super-admin view) that lists retailers, creates one, and generates N license keys for a selected retailer, showing each key string (the enrol code the app uses).

- [ ] **Step 1: Write `admin/src/screens/Retailers.jsx`**

```jsx
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Retailers() {
  const [retailers, setRetailers] = useState([]);
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [sel, setSel] = useState(''); const [count, setCount] = useState(1);
  const reload = async () => { setRetailers(await api.listRetailers()); setKeys(await api.listKeys()); };
  useEffect(() => { reload(); }, []);
  return (
    <section>
      <h3>Retailers</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <input placeholder="name" value={name} onChange={e => setName(e.target.value)} />
        <input placeholder="phone" value={phone} onChange={e => setPhone(e.target.value)} />
        <button onClick={async () => { await api.createRetailer(name, phone); setName(''); setPhone(''); reload(); }}>Add retailer</button>
      </div>
      <ul>{retailers.map(r => <li key={r.id}>#{r.id} {r.name} {r.phone}</li>)}</ul>
      <h3>License keys</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <select value={sel} onChange={e => setSel(e.target.value)}>
          <option value="">pick retailer</option>
          {retailers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <input type="number" min="1" value={count} onChange={e => setCount(Number(e.target.value))} />
        <button disabled={!sel} onClick={async () => { await api.createKeys(Number(sel), count); reload(); }}>Generate keys</button>
      </div>
      <ul>{keys.map(k => <li key={k.key}><code>{k.key}</code> - {k.status} (retailer {k.retailer_id})</li>)}</ul>
    </section>
  );
}
```

- [ ] **Step 2: Verify in browser**

Create a retailer, generate 2 keys, confirm the key strings and `assigned` status appear.

- [ ] **Step 3: Commit**

```bash
git add admin/src/screens/Retailers.jsx
git commit -m "feat(admin): retailers and license keys screen"
```

---

### Task 5: Enrol device and EMI plan form

**Files:**
- Create: `admin/src/screens/EnrolDevice.jsx`
- Test: `admin/src/screens/planForm.test.js`

**Interfaces:**
- Consumes: `api.enrolDevice`, `api.createPlan`, `rupeesToPaise`.
- Produces: `EnrolDevice` to enter license key, IMEI, model, phone, lock message, contact; after enrol, shows the enrol code (and a QR placeholder) and an EMI plan form. A pure `planPayload(form)` function converts rupee inputs to the paise API body; it is unit-tested.

- [ ] **Step 1: Write the failing test** `admin/src/screens/planForm.test.js`

```js
import { describe, it, expect } from 'vitest';
import { planPayload } from './EnrolDevice.jsx';

describe('planPayload', () => {
  it('converts rupees to paise integers', () => {
    expect(planPayload({ totalPrice: 12000, downPayment: 2000, instalmentAmount: 5000, months: 2, startDate: '2026-01-10' }))
      .toEqual({ totalPrice: 1200000, downPayment: 200000, instalmentAmount: 500000, months: 2, startDate: '2026-01-10' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/screens/planForm.test.js`
Expected: FAIL (cannot resolve EnrolDevice).

- [ ] **Step 3: Write `admin/src/screens/EnrolDevice.jsx`**

```jsx
import React, { useState } from 'react';
import { api, rupeesToPaise } from '../api.js';

export function planPayload(f) {
  return {
    totalPrice: rupeesToPaise(f.totalPrice), downPayment: rupeesToPaise(f.downPayment),
    instalmentAmount: rupeesToPaise(f.instalmentAmount), months: Number(f.months), startDate: f.startDate
  };
}

export default function EnrolDevice({ onDone }) {
  const [form, setForm] = useState({ licenseKey: '', imei: '', model: '', phoneNumber: '', lockMessage: 'EMI overdue', contactNumber: '' });
  const [device, setDevice] = useState(null);
  const [plan, setPlan] = useState({ totalPrice: '', downPayment: '', instalmentAmount: '', months: 3, startDate: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setP = (k) => (e) => setPlan({ ...plan, [k]: e.target.value });
  return (
    <section>
      <h3>Enrol device</h3>
      {!device && <div style={{ display: 'grid', gap: 6, maxWidth: 360 }}>
        {['licenseKey','imei','model','phoneNumber','lockMessage','contactNumber'].map(k =>
          <input key={k} placeholder={k} value={form[k]} onChange={set(k)} />)}
        <button onClick={async () => setDevice(await api.enrolDevice(form))}>Create device</button>
      </div>}
      {device && <div>
        <p>Device #{device.id} created. Enrol code: <code>{device.enrolCode}</code></p>
        <h4>EMI plan (rupees)</h4>
        <div style={{ display: 'grid', gap: 6, maxWidth: 360 }}>
          <input placeholder="total price" value={plan.totalPrice} onChange={setP('totalPrice')} />
          <input placeholder="down payment" value={plan.downPayment} onChange={setP('downPayment')} />
          <input placeholder="instalment amount" value={plan.instalmentAmount} onChange={setP('instalmentAmount')} />
          <input placeholder="months" type="number" value={plan.months} onChange={setP('months')} />
          <input placeholder="start date YYYY-MM-DD" value={plan.startDate} onChange={setP('startDate')} />
          <button onClick={async () => { await api.createPlan(device.id, planPayload(plan)); onDone?.(); }}>Save plan</button>
        </div>
      </div>}
    </section>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/screens/planForm.test.js`
Expected: PASS.

- [ ] **Step 5: Verify in browser**

Enrol a device with a key from Task 4, then save a plan. Confirm no error and the device appears on the dashboard (Task 6) with a balance and next due date.

- [ ] **Step 6: Commit**

```bash
git add admin/src/screens/EnrolDevice.jsx admin/src/screens/planForm.test.js
git commit -m "feat(admin): device enrol and EMI plan form"
```

---

### Task 6: Device dashboard with lock/unlock and mark-paid

**Files:**
- Create: `admin/src/screens/Dashboard.jsx`

**Interfaces:**
- Consumes: `api.listDevices`, `api.lock`, `api.unlock`, `api.pay`, `paiseToRupees`. Renders `Retailers` and `EnrolDevice` as tabs plus the device table.
- Produces: the top-level authenticated screen. Table columns: id, model, phone, online, locked, next due, balance (rupees), and actions Lock / Unlock. The dashboard polls `listDevices()` every 10s so status changes from the phone appear.

- [ ] **Step 1: Write `admin/src/screens/Dashboard.jsx`**

```jsx
import React, { useEffect, useState } from 'react';
import { api, paiseToRupees } from '../api.js';
import Retailers from './Retailers.jsx';
import EnrolDevice from './EnrolDevice.jsx';

export default function Dashboard({ admin, onLogout }) {
  const [tab, setTab] = useState('devices');
  const [devices, setDevices] = useState([]);
  const reload = async () => { try { setDevices(await api.listDevices()); } catch {} };
  useEffect(() => { reload(); const t = setInterval(reload, 10000); return () => clearInterval(t); }, []);
  return (
    <div style={{ fontFamily: 'system-ui', maxWidth: 900, margin: '20px auto', padding: 12 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between' }}>
        <strong>Locker Admin ({admin.role})</strong>
        <nav style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setTab('devices')}>Devices</button>
          {admin.role === 'super' && <button onClick={() => setTab('retailers')}>Retailers</button>}
          <button onClick={() => setTab('enrol')}>Enrol</button>
          <button onClick={onLogout}>Logout</button>
        </nav>
      </header>
      {tab === 'retailers' && <Retailers />}
      {tab === 'enrol' && <EnrolDevice onDone={() => { setTab('devices'); reload(); }} />}
      {tab === 'devices' && (
        <table border="1" cellPadding="6" style={{ width: '100%', marginTop: 12, borderCollapse: 'collapse' }}>
          <thead><tr><th>ID</th><th>Model</th><th>Phone</th><th>Online</th><th>Locked</th><th>Next due</th><th>Balance</th><th>Actions</th></tr></thead>
          <tbody>
            {devices.map(d => (
              <tr key={d.id}>
                <td>{d.id}</td><td>{d.model}</td><td>{d.phone_number}</td>
                <td>{d.online ? 'online' : 'offline'}</td>
                <td>{d.locked ? 'LOCKED' : 'unlocked'}</td>
                <td>{d.nextDue || '-'}</td>
                <td>{d.balance ? paiseToRupees(d.balance) : 0}</td>
                <td>
                  <button onClick={async () => { await api.lock(d.id); reload(); }}>Lock</button>
                  <button onClick={async () => { await api.unlock(d.id); reload(); }}>Unlock</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Add a mark-paid affordance**

For Phase 1, expose per-device Mark-paid by paying the earliest unpaid instalment. Add an endpoint-less helper: a `Pay oldest` button that calls `api.pay` on the device's next instalment id. Since `GET /devices` returns derived fields but not instalment ids, extend the dashboard to fetch a device detail when expanded. Simplest Phase-1 approach: add a `GET /api/admin/devices/:id/instalments` route to 1A if not present, then render per-instalment Mark-paid.

> Implementation note: if 1A does not yet expose instalment ids, add this small route to `server/src/routes/admin.js` and a test mirroring Task 8's style:
>
> ```js
> r.get('/devices/:id/instalments', (req, res) => {
>   const dev = ownDeviceOr(req, res, Number(req.params.id)); if (!dev) return;
>   const plan = db.prepare('SELECT id FROM emi_plans WHERE device_id=?').get(dev.id);
>   res.json(plan ? db.prepare('SELECT * FROM instalments WHERE plan_id=? ORDER BY seq').all(plan.id) : []);
> });
> ```
>
> Then add `getInstalments(id)` to `admin/src/api.js` and render each with a Mark-paid button calling `api.pay(instalment.id)` and `reload()`.

- [ ] **Step 3: Verify the full loop in browser**

With a device that has an overdue plan: press Lock (row shows LOCKED), then Mark-paid on the overdue instalment and confirm the row flips back to unlocked (auto-unlock). This is the core EMI loop proven end to end on the server side.

- [ ] **Step 4: Build into the server and commit**

```bash
cd admin && npm run build
git add admin/src/screens/Dashboard.jsx admin/src/api.js server/public/admin
git commit -m "feat(admin): device dashboard with lock, unlock, mark-paid"
```

---

## Self-Review

- **Spec coverage:** login (T3), retailers + keys (T4), enrol device + EMI plan (T5), dashboard with online/locked/next-due/balance (T6), lock/unlock (T6), mark-paid driving auto-unlock (T6). Role gating hides Retailers for non-super (T6). Reminders, lock-message editing UI, reports are Phase 2 per spec.
- **Placeholder scan:** QR is an explicit Phase-1 placeholder (enrol code shown as text/code); noted, not a hidden TODO. The instalment-list route in T6 is specified with real code, not left vague.
- **Type consistency:** API method names match 1A routes and the `api` object in Task 2; money conversion centralised in `rupeesToPaise`/`paiseToRupees`; device fields (`locked`, `online`, `nextDue`, `balance`, `phone_number`) match 1A's `GET /devices` shape in plan 1A Task 8.

## Verification (end of plan)

```bash
cd admin && npm install && npx vitest run      # unit tests pass
npm run build                                   # writes server/public/admin
# with the 1A server running, open http://127.0.0.1:4000/admin and run the loop
```
