# AppLocker Phase 2: Per-App Blocking Design

**Status:** Approved for planning (2026-11-29)

**Goal:** Let a retailer block or unblock individual apps (for example Facebook, Instagram, WhatsApp) and disable the camera on an enrolled device, independently of the full-device EMI lock, from the admin panel.

**Architecture:** A new per-device app policy sits beside the existing lock state as a second, independent control. The phone reports its installed apps to the server. The admin selects which packages to block and whether to disable the camera. The server stores this as the device's desired app policy. The device reads the desired policy on every poll and on boot and reconciles the actual device state to it, using the same server-authoritative, idempotent reconcile pattern that Phase 1 uses for the lock. Enforcement uses Android Device Owner APIs (`setPackagesSuspended`, `setCameraDisabled`).

**Tech Stack:** Node + Express + node:sqlite backend (unchanged stack from Phase 1), React + Vite admin SPA, Flutter + Kotlin Android app. GitHub Actions builds the APK.

**Spec relation:** Builds on `docs/superpowers/specs/2026-11-28-applocker-emi-phase1-design.md`. Phase 1 (enrol, license keys, EMI plan, full-device lock/unlock, auto-unlock, dashboard) is complete and unchanged. Phase 2 adds a parallel capability and touches the device `/state` contract only additively.

## Global Constraints

- No em-dash (U+2014) in any file: use commas, colons, or separate sentences.
- Emergency calling and the phone dialer are never blockable. The locker app and core Settings are never blockable. These are enforced on both server and device.
- Retailer isolation: a retailer admin may only see and change devices and policies for its own retailer. Super admin sees all.
- Server is the single source of truth for desired state. The device reconciles to it and never pushes desired state up.
- Work on a feature branch. The codilar git guard blocks pushing to main, master, develop, staging, production, release.
- Device Owner is required for enforcement. Without it, suspension is a no-op; the device still reports and the policy is stored, so it takes effect once Device Owner is granted.
- iOS per-app restriction is out of scope and belongs to the separate MDM track (an app cannot restrict other apps on iOS).

---

## Scope

### In scope
1. Device reports its installed apps to the server.
2. Admin views a device's reported apps and toggles a block per app.
3. Admin toggles a device-wide camera disable.
4. Device applies the desired app policy (suspend blocked apps, unsuspend removed ones, set camera-disabled) on each poll and on boot.
5. Backend storage, APIs, validation, retailer scoping, and audit logging for the above.
6. Web simulator extended to report a fake app list and reflect the applied policy, for phone-free testing.

### Out of scope (deferred)
- Block-set templates or groups applied across many devices at once. Policy is per device in Phase 2.
- Time-based or schedule-based blocking (for example block during school hours).
- Tying app blocking to EMI overdue escalation automatically. Phase 2 is manual retailer control only.
- Hiding apps (`setApplicationHidden`) or kiosk allowlist changes. Phase 2 uses suspension only.
- iOS.

## Decisions

These were settled during brainstorming and are binding for the plan.

1. **Control model: independent remote control.** App blocking is separate from the device lock. Blocking an app does not lock the device, and locking the device does not change the app policy. Both can be active at once.
2. **App list source: device-reported.** The admin picks only from the apps a device has actually reported. There is no fixed catalog of guessed package names.
3. **Camera: dedicated toggle.** Camera is controlled by `setCameraDisabled` (device-wide, all cameras), not by blocking camera packages by name. It is a separate switch from the app list.
4. **Delivery: reconcile from `/state`, no new command type.** The desired policy travels in the existing `GET /api/device/state` response. The device applies it every poll and on boot. This reuses the Phase 1 lock-sync loop and keeps the operation idempotent, so a missed message or a reboot cannot leave the device out of sync.
5. **Mechanism: suspend, not hide.** Blocked apps are suspended with `setPackagesSuspended`. A suspended app stays installed, shows a system "app not available" dialog when tapped, and is fully reversible. This is clearer to the customer and safer to undo than hiding.
6. **Scope: per device.** No cross-device templates in Phase 2.

## Data Model

New tables and one new column. Money and lock tables are unchanged.

```
device_apps
  device_id   INTEGER NOT NULL        -- FK devices.id
  package     TEXT NOT NULL           -- e.g. com.instagram.android
  label       TEXT                    -- human label the device reported, e.g. Instagram
  is_system   INTEGER NOT NULL DEFAULT 0  -- 1 if a system app
  reported_at TEXT NOT NULL
  PRIMARY KEY (device_id, package)

blocked_apps
  device_id   INTEGER NOT NULL        -- FK devices.id
  package     TEXT NOT NULL
  created_at  TEXT NOT NULL
  PRIMARY KEY (device_id, package)

devices
  (existing columns unchanged)
  camera_disabled INTEGER NOT NULL DEFAULT 0   -- new column, added via ALTER on open
```

- `device_apps` is replace-on-report: when a device reports, its rows are deleted and reinserted so the list always reflects the latest report.
- `blocked_apps` is the desired blocked set for a device. A package may be in `blocked_apps` even if it later disappears from `device_apps`; the device simply will not find it to suspend, which is a harmless no-op. The admin picker only offers packages currently in `device_apps`.
- `camera_disabled` is the desired camera state.

Schema is added in `server/db.js` the same way Phase 1 added `reported_locked`: `CREATE TABLE IF NOT EXISTS` for the two tables and an idempotent `ALTER TABLE devices ADD COLUMN camera_disabled` guarded by a check that the column is absent.

## API Contracts

### Device endpoints (device token auth: `Authorization: Bearer <token>`)

**POST /api/device/apps** (report installed apps)
Request body:
```json
{ "apps": [ { "package": "com.instagram.android", "label": "Instagram", "system": false } ] }
```
Behavior: replace all `device_apps` rows for the device with the reported list. Ignore entries with an empty package. Return `{ "ok": true, "count": <n> }`. Logs an event `apps_reported` with the count (not the full list, to keep logs small).

**GET /api/device/state** (extended, additive)
Existing Phase 1 response:
```json
{ "locked": false, "lockMessage": "EMI overdue", "contact": "+91..." }
```
Phase 2 adds two fields:
```json
{ "locked": false, "lockMessage": "EMI overdue", "contact": "+91...",
  "blockedPackages": ["com.instagram.android", "com.facebook.katana"],
  "cameraDisabled": true }
```
`blockedPackages` is the device's `blocked_apps` list. `cameraDisabled` is the device's `camera_disabled` flag. Phase 1 clients that ignore the new fields keep working.

### Admin endpoints (admin cookie auth, retailer-scoped)

**GET /api/admin/devices/:id/apps** (picker list)
Returns the device's reported apps, each marked whether it is blockable:
```json
[ { "package": "com.instagram.android", "label": "Instagram", "system": false, "blocked": true, "blockable": true },
  { "package": "com.android.dialer", "label": "Phone", "system": true, "blocked": false, "blockable": false } ]
```
`blocked` reflects the current `blocked_apps`. `blockable` is false for any package on the protected denylist (see Safety) or that the server marks non-blockable. Retailer-scoped: 403 if the device is not the caller's.

**POST /api/admin/devices/:id/app-policy** (set desired policy)
Request body:
```json
{ "blockedPackages": ["com.instagram.android"], "cameraDisabled": true }
```
Behavior and validation:
- Device must exist and be in the caller's retailer scope, else 404 or 403.
- Every package in `blockedPackages` must be present in the device's `device_apps` and must not be on the protected denylist. Reject the whole request with 400 and `{ error: "invalid package" }` if any fails.
- Replace `blocked_apps` for the device with the given set. Set `camera_disabled` to the boolean.
- Log an event `app_policy_set` with the blocked count and `cameraDisabled`.
- Return `{ "ok": true, "blockedPackages": [...], "cameraDisabled": bool }`.

**GET /api/admin/devices/:id/app-policy** (current policy, for the panel)
Returns `{ "blockedPackages": [...], "cameraDisabled": bool }`.

The dashboard `GET /api/admin/devices` response gains two summary fields per device: `blockedCount` (number of blocked apps) and `cameraDisabled` (bool), so the list can show a badge without a second call.

## Device (Kotlin) Behavior

New method-channel calls on the existing `com.locker.app/lock` channel, handled in `LockController`:

- `reportApps`: enumerate installed apps with `PackageManager.getInstalledApplications`, build `[{package, label, system}]`, and POST to `/api/device/apps`. Called from Dart after enrol and on boot, and once per app launch. A system app is one whose `ApplicationInfo.FLAG_SYSTEM` is set.
- `applyAppPolicy(blocked: List<String>, cameraDisabled: Boolean)`:
  - Compute the current suspended set the app is tracking. Unsuspend packages that are tracked but no longer desired: `setPackagesSuspended(admin, toUnsuspend, false)`. Suspend desired packages: `setPackagesSuspended(admin, toSuspend, true)`.
  - Never pass a denylisted package to suspend. Filter the desired list through the device-side denylist first (defense in depth, even though the server already rejected them).
  - Call `setCameraDisabled(admin, cameraDisabled)`.
  - `setPackagesSuspended` returns the packages it could not suspend (system-protected). Log these; they are expected for some system apps.
  - Requires Device Owner. If the app is not Device Owner, `setPackagesSuspended` throws or is a no-op depending on OS; catch and record a capability flag so the admin status can show "policy pending Device Owner". `setCameraDisabled` works for an active Device Admin too.

Dart side:
- `DeviceApi` gains `reportApps(token, apps)` and reads `blockedPackages` + `cameraDisabled` from `/state`.
- In `app_root.dart` `_syncState`, after reconciling the lock, call the bridge to apply the app policy from the state response. This runs every poll and on restore, same as the lock reconcile. The `BootReceiver` path also triggers a sync so the policy re-asserts after reboot.
- App enumeration and reporting happen from the bridge; Dart calls `bridge.reportApps()` after enrol and on each boot-triggered sync.

## Admin UI (React)

- The device row gains an **Apps** action beside Lock, Unlock, Instalments. It also shows a small badge when `blockedCount > 0` or `cameraDisabled`.
- Clicking **Apps** opens a per-device panel (a new screen or modal) that:
  - Calls `GET /devices/:id/apps` and lists each app with its label and a block toggle. Non-blockable apps (denylist) are shown disabled with a short note.
  - Shows a separate "Disable camera" switch bound to `cameraDisabled`.
  - On save, calls `POST /devices/:id/app-policy` with the selected packages and the camera flag, then closes and refreshes the dashboard.
  - Surfaces API errors the same way Phase 1 does (error text, 401 logout).
- If a device has reported no apps yet (new enrolment that has not reported), the panel shows "No apps reported yet. The device reports its apps shortly after activation."

## Reconciliation and Lifecycle

- Admin sets policy. Within one poll interval (30s on the real app, 5s on the simulator) the device reads `/state`, applies the policy, and reports status. There is no separate command or ack; the desired state in `/state` is authoritative and the apply is idempotent.
- On boot, the `BootReceiver` triggers a state sync, so blocked apps and the camera setting are re-asserted after a restart without any server action.
- Removing a block (unticking an app) removes it from `blocked_apps`; the next sync unsuspends it.

## Compliance and Safety

- **Protected denylist (never blockable), enforced on server and device:** the phone and dialer packages (so emergency and normal calling always work), the core Settings package, the device launcher, and the locker app's own package. The exact package identifiers live in one shared constant on each side. Blocking these is rejected by the admin API and skipped by the device.
- Android itself protects some system apps from suspension; `setPackagesSuspended` reports them back and the device logs them.
- App blocking as a financing control falls under the same enrolment consent and disclosure already recorded in Phase 1. No new consent screen is needed, but the disclosure copy in `docs/ENROLLMENT.md` is updated to mention that specific apps and the camera may be restricted while financed.
- Emergency calling remains available regardless of app policy, because the dialer is never suspended and the camera toggle does not affect calling.

## Capability Limits

- Enforcement needs Device Owner, the same requirement as the full lock. Without Device Owner the policy is stored and reported but not enforced; the admin device status indicates this.
- `setCameraDisabled` disables all cameras device-wide, including camera access from other apps. It does not block a specific camera app only.
- iOS is not supported and is deferred to the MDM track.

## Testing Strategy

- **Backend unit tests (node:test):**
  - Reporting apps replaces the prior list for the device.
  - `POST /app-policy` rejects a package not in the device's reported apps (400).
  - `POST /app-policy` rejects a denylisted package (400).
  - `POST /app-policy` stores the blocked set and camera flag; `GET /app-policy` and `GET /state` return them.
  - Retailer isolation: a retailer admin cannot read or set policy for another retailer's device (403).
  - `GET /devices` includes `blockedCount` and `cameraDisabled`.
- **Kotlin:** compiled in CI. Actual suspension and camera disable verified manually on a Device Owner phone (cannot be unit tested without a device).
- **Web simulator:** extended to report a fake installed-apps list on enrol and to reflect the applied policy (show which apps are "blocked" and whether the camera is off). This exercises the full report, set-policy, and reconcile loop in the browser without a phone. It cannot perform a real OS suspension.

## Sub-Phasing

Phase 2 is built and reviewed in three plans, the same way Phase 1 was:

- **2A Backend:** schema (two tables, camera column), `POST /device/apps`, `/state` extension, admin `GET /devices/:id/apps`, `GET`/`POST /devices/:id/app-policy`, `/devices` summary fields, denylist, validation, retailer scope, tests.
- **2B Admin UI:** the Apps action, the per-device app panel, the camera switch, dashboard badge.
- **2C Device + simulator:** Kotlin app enumeration and reporting, `applyAppPolicy` via Device Owner APIs, boot re-assert, Dart wiring into the sync loop, and the web simulator extension. CI builds the APK.
