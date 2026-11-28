# Phase 2B Admin UI: App Policy Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an admin UI to view a device's reported apps, toggle a block per app, and toggle a device-wide camera disable, plus a dashboard badge showing the policy at a glance.

**Architecture:** Extend the existing React + Vite admin SPA. A new API client function group calls the 2A endpoints. A new `AppPolicy` screen (reached from an `Apps` action on each device row) lists apps with checkboxes and a camera switch, and saves the policy. The dashboard row shows a badge when apps are blocked or the camera is off. The SPA is built into `server/public/admin` as in Phase 1.

**Tech Stack:** React 18/19, Vite, plain fetch client (`admin/src/api.js`). Built with `npm run build` in `admin/`, output served by the backend at `/admin`.

**Spec:** `docs/superpowers/specs/2026-11-29-applocker-phase2-per-app-blocking-design.md`

**Depends on:** Phase 2A backend endpoints must exist (`GET /devices/:id/apps`, `GET`/`POST /devices/:id/app-policy`, `blockedCount`/`cameraDisabled` on `GET /devices`).

## Global Constraints

- No em-dash (U+2014) anywhere.
- Match the existing admin screens' style and the `api.js` patterns (error `.status`, 401 logout) from Phase 1.
- A build (`npm run build` in `admin/`) must regenerate `server/public/admin` and that output is committed, as Phase 1 did.
- Non-blockable apps (from the API `blockable:false`) render disabled and cannot be ticked.

## File Structure

- Modify `admin/src/api.js`: add `deviceApps(id)`, `getAppPolicy(id)`, `setAppPolicy(id, blockedPackages, cameraDisabled)`.
- Create `admin/src/screens/AppPolicy.jsx` (or the project's existing screen file extension): the per-device app panel.
- Modify the dashboard screen (`admin/src/screens/Dashboard.jsx` or equivalent): add the `Apps` action and the badge.
- Modify the app router/state (`admin/src/App.jsx` or equivalent) to route to the AppPolicy screen for a device id.
- Rebuild into `server/public/admin`.

Existing interfaces this plan consumes (inspect the Phase 1 files to match exactly):
- `api.js` exports a `request`/`api` helper that attaches credentials and throws an error carrying `.status`.
- The dashboard already renders a device row with Lock, Unlock, Instalments actions.

---

### Task 1: API client functions

**Files:**
- Modify: `admin/src/api.js`
- Test: `admin/test/api.test.js` (or the existing admin test file)

**Interfaces:**
- Produces:
  - `deviceApps(id)` GET `/api/admin/devices/:id/apps`.
  - `getAppPolicy(id)` GET `/api/admin/devices/:id/app-policy`.
  - `setAppPolicy(id, blockedPackages, cameraDisabled)` POST `/api/admin/devices/:id/app-policy`.

- [ ] **Step 1: Write the failing test**

Mirror the existing api.js test style (the Phase 1 tests that check URL and method via a mocked fetch). Example:

```js
// admin/test/api.test.js (add)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setAppPolicy } from '../src/api.js';

test('setAppPolicy posts to the app-policy endpoint', async () => {
  let called = null;
  global.fetch = async (url, opts) => { called = { url, opts }; return { ok: true, status: 200, text: async () => '{"ok":true}' }; };
  await setAppPolicy(7, ['com.instagram.android'], true);
  assert.match(called.url, /\/api\/admin\/devices\/7\/app-policy$/);
  assert.equal(called.opts.method, 'POST');
  assert.deepEqual(JSON.parse(called.opts.body), { blockedPackages: ['com.instagram.android'], cameraDisabled: true });
});
```

Adapt to how the project runs admin tests (if Phase 1 used `node --test` with a jsdom-free fetch mock, follow that).

- [ ] **Step 2: Run to verify fail**

Run the admin test command the project uses (check `admin/package.json` scripts, likely `npm test`). Expected: FAIL (function undefined).

- [ ] **Step 3: Implement**

In `admin/src/api.js`, following the existing helper:

```js
export const deviceApps = (id) => api(`/api/admin/devices/${id}/apps`);
export const getAppPolicy = (id) => api(`/api/admin/devices/${id}/app-policy`);
export const setAppPolicy = (id, blockedPackages, cameraDisabled) =>
  api(`/api/admin/devices/${id}/app-policy`, { method: 'POST', body: JSON.stringify({ blockedPackages, cameraDisabled }) });
```

Use the exact name and signature of the existing request helper (named `api` here as a placeholder; match the real export).

- [ ] **Step 4: Run to verify pass**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add admin/src/api.js admin/test/api.test.js
git commit -m "feat(2b): admin api client for app policy"
```

---

### Task 2: AppPolicy screen

**Files:**
- Create: `admin/src/screens/AppPolicy.jsx`
- Modify: the app router/state file

**Interfaces:**
- Consumes: `deviceApps`, `getAppPolicy`, `setAppPolicy`.
- Produces: an `AppPolicy` component taking a `deviceId` and an `onBack` callback.

- [ ] **Step 1: Build the screen**

The component:
1. On mount, calls `deviceApps(deviceId)` and `getAppPolicy(deviceId)`.
2. Holds local state: a `Set` of blocked packages (seeded from the policy) and a `cameraDisabled` boolean.
3. Renders a list: each app shows its label and package, a checkbox bound to membership in the blocked set. If `blockable` is false, the checkbox is disabled and a short "protected" note shows.
4. Renders a separate "Disable camera" checkbox bound to `cameraDisabled`.
5. A Save button calls `setAppPolicy(deviceId, [...blocked], cameraDisabled)`, then `onBack()`.
6. Shows an error line on failure, and logs out on a 401 the same way other screens do.
7. If `deviceApps` returns an empty list, shows "No apps reported yet. The device reports its apps shortly after activation."

```jsx
// admin/src/screens/AppPolicy.jsx
import { useEffect, useState } from 'react';
import { deviceApps, getAppPolicy, setAppPolicy } from '../api.js';

export default function AppPolicy({ deviceId, onBack }) {
  const [apps, setApps] = useState(null);
  const [blocked, setBlocked] = useState(new Set());
  const [camera, setCamera] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const [list, pol] = await Promise.all([deviceApps(deviceId), getAppPolicy(deviceId)]);
        setApps(list);
        setBlocked(new Set(pol.blockedPackages));
        setCamera(pol.cameraDisabled);
      } catch (e) { setErr(e.message); }
    })();
  }, [deviceId]);

  const toggle = (pkg) => setBlocked(prev => { const n = new Set(prev); n.has(pkg) ? n.delete(pkg) : n.add(pkg); return n; });

  const save = async () => {
    try { await setAppPolicy(deviceId, [...blocked], camera); onBack(); }
    catch (e) { setErr(e.message); }
  };

  if (apps === null && !err) return <div>Loading apps...</div>;
  return (
    <div>
      <button onClick={onBack}>Back</button>
      <h2>App policy for device {deviceId}</h2>
      <label><input type="checkbox" checked={camera} onChange={e => setCamera(e.target.checked)} /> Disable camera</label>
      {apps && apps.length === 0 && <p>No apps reported yet. The device reports its apps shortly after activation.</p>}
      <ul>
        {apps && apps.map(a => (
          <li key={a.package}>
            <label>
              <input type="checkbox" disabled={!a.blockable} checked={blocked.has(a.package)} onChange={() => toggle(a.package)} />
              {a.label || a.package} <small>{a.package}{a.blockable ? '' : ' (protected)'}</small>
            </label>
          </li>
        ))}
      </ul>
      <button onClick={save}>Save</button>
      {err && <p style={{ color: 'red' }}>{err}</p>}
    </div>
  );
}
```

Match the project's actual component conventions (file extension, default vs named export, styling approach).

- [ ] **Step 2: Route to it**

In the app router/state, add a view that renders `<AppPolicy deviceId={id} onBack={backToDashboard} />` when an `Apps` action selects a device. Follow however the Instalments view is reached (Phase 1 already has a per-device drill-in for instalments; mirror it).

- [ ] **Step 3: Commit**

```bash
git add admin/src/screens/AppPolicy.jsx admin/src/App.jsx
git commit -m "feat(2b): per-device app policy screen"
```

---

### Task 3: Dashboard Apps action and badge

**Files:**
- Modify: the dashboard screen

**Interfaces:**
- Consumes: `blockedCount`, `cameraDisabled` from the devices list (2A).
- Produces: an `Apps` button per device row, and a badge.

- [ ] **Step 1: Add the action and badge**

In the device row Actions cell, add an `Apps` button that selects the device for the AppPolicy view. In a visible cell (for example next to Locked), show a badge when `blockedCount > 0` or `cameraDisabled`, for example: `Apps: 2 blocked`, `Cam off`. Keep it text, consistent with the existing plain styling.

```jsx
// in the row
<button onClick={() => openApps(d.id)}>Apps</button>
// badge
{(d.blockedCount > 0 || d.cameraDisabled) && (
  <span className="badge">{d.blockedCount > 0 ? `${d.blockedCount} blocked` : ''}{d.cameraDisabled ? ' Cam off' : ''}</span>
)}
```

- [ ] **Step 2: Commit**

```bash
git add admin/src/screens/Dashboard.jsx
git commit -m "feat(2b): dashboard Apps action and policy badge"
```

---

### Task 4: Build the SPA

**Files:**
- Modify: `server/public/admin/**` (build output)

- [ ] **Step 1: Build**

Run: `cd admin && npm install && npm run build`
Confirm it outputs into `server/public/admin` (check `admin/vite.config.*` `build.outDir`, as Phase 1 set it). If the output path differs, copy the build into `server/public/admin` the same way Phase 1 did.

- [ ] **Step 2: Manual verify in the browser**

With the backend running and a device that has reported apps (use the Phase 2C simulator or a seeded `device_apps` row), open `http://localhost:4000/admin`, click `Apps` on a device, tick an app and the camera, Save, reopen, and confirm the selections persist. Confirm a protected app (dialer) is disabled in the list.

- [ ] **Step 3: Commit**

```bash
git add server/public/admin
git commit -m "build(2b): rebuild admin SPA with app policy panel"
```
