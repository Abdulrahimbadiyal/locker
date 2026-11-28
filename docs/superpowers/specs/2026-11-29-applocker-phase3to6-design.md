# AppLocker Phases 3 to 6 Design (Android)

**Status:** Approved for planning (2026-11-29). Android only. iOS deferred (needs MDM).

**Goal:** Complete the remaining AppLocker scope from the original spec: automation and reminders (P3), device restrictions and tamper protection (P4), location tracking and offline fallback (P5), and roles and reporting (P6), building on the Phase 1 lock loop and Phase 2 per-app policy.

**Architecture:** Same stack and patterns as Phases 1 and 2. Node + Express + node:sqlite backend serving a React + Vite admin SPA; a Flutter + Kotlin Device-Owner Android app; GitHub Actions builds the APK; the web simulator stands in for device-side testing. All device-facing desired state travels in the existing GET /api/device/state response and is reconciled idempotently on each poll and on boot (the Phase 1 server-authoritative pattern). External services (SMS, payments) are built behind pluggable provider interfaces with working local stubs; real providers are config only.

**Tech Stack:** Node 22+, Express 4, node:sqlite, node:test. React 18/19 + Vite + vitest. Flutter (Dart) + Kotlin DevicePolicyManager. No new runtime dependencies in the backend (stub providers are in-process).

**Spec relation:** Extends `2026-11-28-applocker-emi-phase1-design.md` and `2026-11-29-applocker-phase2-per-app-blocking-design.md`. All Phase 1 and 2 contracts stay; Phase 3 to 6 additions to `/state` and `/status` are additive.

## Global Constraints

- No em-dash (U+2014) in any file: use commas, colons, or separate sentences.
- Emergency calling and the dialer are never blocked by any restriction. The locker app and core Settings stay reachable enough to receive policy and to call emergency services.
- Server is the single source of truth for desired state; the device reconciles and never pushes desired state up. New desired state (auto-lock status, restrictions, lock-by-date rule) is derived server-side and delivered through `/state`.
- Retailer isolation everywhere: a retailer admin only sees and acts on its own retailer's devices and staff. Super admin sees all.
- External providers (SMS, payment) are accessed only through an interface. The default implementation is a local stub (no network, no credentials). Real providers are selected by env config and are out of scope to wire here.
- Device Owner is required for enforcement (restrictions, suspension, camera, factory-reset protection). Without it, policy is stored and reported but not enforced; the device reports its capability so the admin can see it.
- Work on `feature/applocker-emi-phase1`. The codilar guard blocks pushing to main/master/develop/staging/production/release.
- Money stays integer paise. Times are ISO 8601 strings in UTC.

---

## Phase 3: Automation and Reminders

**Goal:** Lock overdue devices automatically after a grace period, remind the customer before and after a due date, add the reminder/alarm/change-message remote commands, and auto-unlock on a (stubbed) payment.

### Decisions (rulings)
- **No background cron.** The Node app has no scheduler. Auto-lock and reminder evaluation run lazily: on every device poll (`/commands` or `/state`) the server evaluates that device's schedule, and an admin endpoint `POST /api/admin/run-automation` evaluates all devices on demand (for a demo or an external cron to call). Cost if wrong: a device that never polls is never auto-locked until it polls or an admin runs automation; acceptable, since a device that never polls is offline and the lock reasserts when it returns.
- **Auto-lock rule** is per retailer with a global default: `auto_lock_enabled`, `auto_lock_grace_days` (days after a due date before auto-lock). When a device has any instalment overdue by at least `grace_days`, the server sets `devices.status = 'locked'` (desired) and logs `auto_locked`. Manual admin unlock still overrides. Auto-unlock on full payment (Phase 1) still applies.
- **Reminders** use a `NotificationProvider` interface (`send(deviceId, channel, template, data)`), default `StubNotificationProvider` that writes a row to a `notifications` table and logs. Channels: `push` (the device shows a local notification on next poll) and `sms` (stub records it). A reminder is generated at most once per instalment per stage: `upcoming` (3 days before due), `due` (on the due date), `overdue` (after due). Evaluation is lazy like auto-lock.
- **Remote commands** extend the command enum with `REMIND`, `ALARM`, `SET_MESSAGE`. `REMIND` makes the device show a notification; `ALARM` plays a sound/vibrate for a short time; `SET_MESSAGE` updates the lock message and contact (also settable directly on the device row). The device acks each (existing ack contract).
- **Payments** use a `PaymentProvider` interface (`createPaymentLink(instalmentId)` returns a URL, and an inbound webhook marks paid). Default `StubPaymentProvider`: `createPaymentLink` returns a local URL `/_stub/pay/:instalmentId`, and `POST /api/payments/webhook` with `{ instalmentId, status: 'paid', signature }` marks the instalment paid and runs the Phase 1 auto-unlock. The stub accepts a fixed test signature; a real provider verifies its own signature.

### Backend
- Schema: `notifications(id, device_id, instalment_id, channel, stage, template, created_at, sent_at, status)`. A `settings` table or `retailers` columns for `auto_lock_enabled`, `auto_lock_grace_days`, plus global defaults in a `settings` row. Add `pushes` delivery by reading unsent push notifications in `/state`.
- Services: `automation.js` (`evaluateDevice(db, deviceId, now)` does auto-lock + reminder generation; `runAll(db, now)`), `notifications.js` (provider interface + stub), `payments.js` (provider interface + stub).
- Device API: `/state` gains `pendingNotifications: [{id, title, body, kind}]` (unsent push items) and `alarm: bool`, `lockMessage`/`contact` already present. `POST /api/device/notifications/:id/ack` marks a push delivered. Command queue gains REMIND/ALARM/SET_MESSAGE.
- Admin API: `GET`/`PUT /api/admin/automation-settings` (retailer-scoped, super sets global default), `POST /api/admin/run-automation`, `POST /api/admin/devices/:id/remind` and `/alarm` and `/message`, `POST /api/admin/instalments/:id/payment-link` (returns the stub link). `GET /api/admin/devices/:id/notifications`.
- Payment webhook: `POST /api/payments/webhook` (no admin auth; provider signature instead).

### Device
- Dart: read `pendingNotifications` and `alarm` from `/state`; show a local notification per pending item (via a `flutter_local_notifications` channel or a Kotlin notification helper), ack each; on `alarm` play a short sound/vibrate. Handle REMIND/ALARM/SET_MESSAGE commands.
- Kotlin: a small notification helper and a ringtone/vibrate helper (no Device Owner needed).

### Admin UI
- An Automation settings screen (grace days, enable auto-lock). Per-device buttons: Remind, Alarm, Change message, Payment link (shows the stub URL). A notifications list per device.

### Testing
- Backend unit tests: overdue-by-grace triggers auto_lock; full payment auto-unlocks; reminders generated once per stage; webhook marks paid and auto-unlocks; retailer scope on settings. Simulator: show received notifications and an alarm indicator.

---

## Phase 4: Device Restrictions and Tamper Protection

**Goal:** Let the admin toggle device restrictions (Wi-Fi config, USB file transfer, app install/uninstall, factory reset, safe mode, developer options) and protect the locker (block its uninstall, detect SIM changes), enforced via Device Owner, delivered through `/state` and reconciled.

### Decisions (rulings)
- **Restrictions are a per-device policy** like the app policy: a set of restriction keys stored server-side and delivered in `/state` as `restrictions: { wifiConfig: bool, usbTransfer: bool, appInstall: bool, uninstall: bool, factoryReset: bool, safeBoot: bool, devOptions: bool }`. The device maps each to a `DevicePolicyManager.addUserRestriction` / `clearUserRestriction` call (for example `DISALLOW_CONFIG_WIFI`, `DISALLOW_USB_FILE_TRANSFER`, `DISALLOW_INSTALL_APPS`, `DISALLOW_UNINSTALL_APPS`, `DISALLOW_FACTORY_RESET`, `DISALLOW_SAFE_BOOT`, `DISALLOW_DEBUGGING_FEATURES`). Reconciled every poll and on boot. Each key defaults to false (no restriction).
- **Block locker uninstall** is implied whenever the device is enrolled: the device always calls `setUninstallBlocked(ownPackage, true)`. It is not an admin toggle; it protects the control channel. This stays within the emergency-calling and settings guarantees (uninstall block does not stop calling).
- **SIM change detection**: the device reports its SIM identifier (subscription id or a hashed SIM serial where permitted) in `/status`. The server stores the last seen SIM and, on a change, logs a `sim_changed` event and flags the device (`sim_changed_at`). The admin dashboard shows a SIM-change flag. No automatic lock on SIM change in this phase (a ruling: alert only, since a legitimate SIM swap should not brick a financed phone without review); the admin can lock manually.
- **Hide app** from the original spec is dropped: hiding a Device-Owner locker from the launcher harms the customer's ability to pay and see the EMI screen, and conflicts with the lock screen being visible. Record this as an intentional omission.

### Backend
- Schema: `device_restrictions(device_id, key, enabled)` or a JSON column on devices `restrictions_json`; plus `devices.last_sim`, `devices.sim_changed_at`. Ruling: a `restrictions_json` TEXT column on devices, parsed server-side (small fixed key set), simplest and avoids a wide table.
- Device API: `/state` gains `restrictions` (the map above). `POST /api/device/status` gains optional `sim` (identifier) and `deviceOwner` already present; server compares `sim` to `last_sim`.
- Admin API: `GET`/`POST /api/admin/devices/:id/restrictions` (retailer-scoped, validated against the known key set). `GET /api/admin/devices` adds `simChanged` (bool) and `restrictionCount`.

### Device
- Kotlin: `applyRestrictions(map)` mapping keys to addUserRestriction/clearUserRestriction, guarded by Device Owner and SDK level; always `setUninstallBlocked(self, true)`. Read SIM via `TelephonyManager`/`SubscriptionManager` where permission allows; report in `/status`.
- Dart: read `restrictions` from `/state`, call the bridge each sync.

### Admin UI
- A Restrictions panel per device (toggles for each key) with Save, and a SIM-change badge on the dashboard.

### Testing
- Backend unit tests: set/get restrictions validated against the key set; unknown key rejected; `/state` carries them; SIM change logs an event and flags the device; retailer scope. Simulator: show the active restrictions list and a SIM-change control to simulate a change.

---

## Phase 5: Location Tracking and Offline Fallback

**Goal:** Report device location to the admin, and lock the device even with no network: by a received SMS command and by an overdue date passing while the device has been offline too long.

### Decisions (rulings)
- **Location**: the device reports `{lat, lng, accuracy, at}` to `POST /api/device/location` periodically (every poll, best effort). The server stores the latest on the device and a short history (`device_locations`, capped to the last N per device). The admin dashboard shows the last location (lat/lng text and a map link); no live map embed in this phase (ruling: a link to an external map keeps the admin dependency-free). Needs `ACCESS_FINE_LOCATION`; if not granted, the device reports none and the admin shows "location unavailable".
- **Offline lock by date**: the device stores, on each successful sync, the current desired lock state and a locally computed `lockAfter` timestamp derived from the EMI schedule and grace (the server sends `offlineLockAfter` in `/state`). If the device cannot reach the server and the current time passes `offlineLockAfter`, the device locks itself locally (reasserts the lock screen) without network. When connectivity returns, the server state reconciles as usual. Ruling: the server computes `offlineLockAfter` (next overdue + grace) and sends it; the device only compares clock to that value, so the policy stays server-defined.
- **Offline lock by SMS**: a `BroadcastReceiver` for inbound SMS matches a signed command format (`LOCKER:<cmd>:<token>` where the token is a per-device secret shared at enrol) and applies LOCK or UNLOCK locally without network. Ruling: the SMS command carries an HMAC of the command with the device's enrol secret so a random SMS cannot lock the phone; the shared secret is returned at enrol and stored on the device. Needs `RECEIVE_SMS`.

### Backend
- Schema: `device_locations(id, device_id, lat, lng, accuracy, at)`; `devices.last_lat`, `last_lng`, `last_loc_at`; a per-device `sms_secret_hash` (the enrol response returns the raw secret once, like the device token). `/state` gains `offlineLockAfter` (ISO string or null).
- Device API: `POST /api/device/location`. Enrol response gains `smsSecret`.
- Admin API: `GET /api/admin/devices/:id/locations` (recent history). `GET /api/admin/devices` adds `lastLocation`.

### Device
- Dart/Kotlin: fused location read and report; store `offlineLockAfter` and a periodic local check that locks when passed and offline; an SMS receiver that verifies the HMAC and applies lock/unlock. All guarded by permissions and Device Owner.

### Admin UI
- Last-location text plus an external map link per device, and a recent-locations list.

### Testing
- Backend unit tests: location post stores and caps history; `/state` returns `offlineLockAfter`; enrol returns an sms secret; retailer scope. Device SMS HMAC verification is unit tested in Dart where possible; real SMS and location are device-only. Simulator: a "report location" control and display of `offlineLockAfter`.

---

## Phase 6: Roles and Reporting

**Goal:** Add a staff role under a retailer with limited permissions, and an admin reporting view over the event log and portfolio.

### Decisions (rulings)
- **Roles**: three roles exist already in spirit (super, retailer); add `staff`. A staff admin belongs to a retailer and may view devices, lock, unlock, send reminders, and mark payments, but may not create or assign license keys, create plans, change automation settings, or manage staff. Enforce with a permission check per route (a small capability map keyed by role). Super admin manages retailers and can create retailer and staff admins; a retailer admin can create staff for its own retailer.
- **Admin accounts**: add `POST /api/admin/admins` (super creates retailer or staff admins; retailer creates staff in its own retailer), `GET /api/admin/admins` (scoped), with bcrypt passwords like the seeded super admin.
- **Reporting**: a reports API aggregating the existing `events` and EMI data: counts of devices by status (locked, unlocked, overdue, online), total outstanding balance, collections over a date range (instalments paid), and a filterable event feed (by device, kind, date range). Retailer-scoped. No new heavy analytics; plain SQL aggregates.

### Backend
- Schema: `admins` already exists (super seed). Ensure it supports `role in (super, retailer, staff)` and `retailer_id`. Add a `capabilities.js` mapping role to allowed actions, and a `requireCapability(action)` middleware wrapper used by the sensitive routes.
- Admin API: admin management endpoints above; `GET /api/admin/reports/summary` and `GET /api/admin/reports/events` (filters), retailer-scoped.

### Admin UI
- A Staff management screen (list, create staff) visible to super and retailer admins. A Reports screen: summary tiles and a filterable event table. Hide actions a staff role cannot perform.

### Testing
- Backend unit tests: capability enforcement (staff cannot create keys/plans/settings/admins, can lock/unlock/pay/remind); retailer admin creates staff only in its retailer; reports summary and event filters return correct scoped data; super sees all. Admin vitest for the capability-driven UI gating where feasible.

---

## Cross-Phase Notes

- All `/state` additions (pendingNotifications, alarm, restrictions, offlineLockAfter) are additive; Phase 1 and 2 clients keep working.
- All device enforcement (restrictions, factory-reset protection, SMS lock, location, suspension) is CI-compiled but only truly verifiable on a Device-Owner phone. The simulator verifies the server and admin halves and the reconcile loop.
- Each phase is its own implementation plan and is built, reviewed, and (where device code changes) pushed to CI in turn.
- Provider stubs (notifications, payments) are the shipped default; wiring Twilio/Razorpay/Stripe is config and is out of scope here.
