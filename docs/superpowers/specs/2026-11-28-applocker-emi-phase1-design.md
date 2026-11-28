# AppLocker EMI Platform, Phase 1 Design

**Date:** 2026-11-28
**Status:** Draft for review
**Scope:** Phase 1 only. The core EMI lock loop, end-to-end and testable.
**Repo:** `https://github.com/Abdulrahimbadiyal/locker` (fresh build in `/Users/codilar/Documents/locker`)

---

## 1. Purpose

A device-financing (EMI) lock platform. A retailer finances a phone to a
customer; if instalments go unpaid, the retailer can lock the device remotely
until payment. Phase 1 builds the smallest complete, working version of that
loop so it can be tested on a real Android phone and in a browser:

> Admin creates a retailer and a license key, enrols a device, sets an EMI
> plan. The device app enrols and polls. Admin locks the device and the phone
> shows an EMI lock screen (amount due, retailer phone, pay/contact). Admin
> marks an instalment paid and the device auto-unlocks. The dashboard shows each
> device as online/offline and locked/unlocked with a last-seen time.

Everything else in the full spec (roles beyond two, reminders/SMS, grace-period
scheduler, lock levels, restriction hardening, tamper protection, location,
iOS MDM, reports) is explicitly deferred to later phases (Section 12).

## 2. Goals / Non-goals

**Phase 1 goals**
- Backend (Node + Express + SQLite) exposing an admin API and a device API.
- Web admin panel (served by the backend) for enrolment, license keys, EMI plan
  setup, lock/unlock, mark-as-paid, and a device dashboard.
- Flutter customer app (Android-first) that enrols, polls for commands, reports
  status, and renders a full-screen EMI lock screen.
- Android native (Kotlin) Device Admin + lock-task layer behind a Flutter method
  channel, so the lock is a real OS-level lock, not just a Flutter screen.
- Auto-unlock when the due instalment is marked paid.
- Recorded enrolment consent. Emergency calling always available while locked.
- GitHub Actions workflow that builds an installable debug APK on push.

**Phase 1 non-goals (deferred, do not build yet)**
- Staff role, multi-tenant retailer isolation beyond ownership checks.
- SMS / push reminders, grace-period auto-lock scheduler.
- Soft/partial lock levels; USB/factory-reset/uninstall/safe-mode/dev-options
  hardening; tamper and SIM-change alerts; uninstall protection.
- Location tracking, play-alarm, remote message editing UI.
- iOS locking (needs MDM on a supervised device, see Section 10).
- Payment-gateway integration (Phase 1 is manual "mark as paid").

## 3. Platform reality (must stay honest)

- **Android locking is real** via `DeviceAdminReceiver` + `DevicePolicyManager` +
  lock-task (kiosk) mode. A full lock requires the app to be **Device Owner**,
  set at enrolment on a factory-reset device (QR / ADB provisioning). Phase 1
  supports a **Device Admin** fallback (overlay lock screen) for devices that are
  not provisioned as Device Owner, so the loop is testable on any phone. The
  strong, un-dismissable lock needs Device Owner and is documented as such.
- **iOS cannot lock from an app.** The equivalent needs an MDM configuration
  profile pushed to a supervised device. The Flutter app will build for iOS and
  show EMI details, but the lock command is reported `unsupported` on iOS. Real
  iOS locking is a separate MDM track (Phase 4), not an app feature.

## 4. Architecture

```
locker/
  server/            Node + Express + SQLite
    src/
      db.js          schema + migrations (better-sqlite3)
      auth.js        admin sessions (JWT) + device tokens
      routes/
        admin.js     retailer/license/device/plan/command/payment endpoints
        device.js    enrol, poll commands, ack, report status
      services/
        emi.js       plan math, balance, overdue, paid-then-unlock decision
        commands.js  queue + lifecycle (pending -> sent -> acked)
      index.js       app wiring, serves /admin static
    public/admin/    web admin SPA (built assets)
  admin/             admin panel source (plain React + Vite, builds into server/public/admin)
  app/               Flutter customer app
    lib/
      api/           device API client
      enrol/         enrol-code + consent screens
      lock/          lock screen (full-screen, emergency-call button)
      status/        status + EMI detail screen
      platform/      method-channel wrapper to Kotlin
    android/app/src/main/kotlin/com/locker/device/
      DeviceAdminReceiver.kt, LockController.kt, DeviceInfo.kt, LockerPlugin.kt
  .github/workflows/android.yml   build debug APK on push
  docs/              architecture, remote-command contract, compliance
```

**Layering (app):** UI, then platform channel, then Kotlin device controller. The
Flutter side never assumes the lock worked; it reflects the status the native
layer reports, and degrades to an overlay lock if Device Owner is unavailable.

**Layering (server):** routes, then services (emi, commands), then db. Business
rules (when a device should be locked/unlocked, what is overdue) live in `emi.js`
and are unit-tested without HTTP or a device.

## 5. Data model (SQLite)

```
retailers(id, name, phone, created_at)
admins(id, retailer_id NULL, email, password_hash, role['super'|'retailer'], created_at)
license_keys(id, key UNIQUE, retailer_id, status['unused'|'assigned'|'activated'], device_id NULL, created_at)
devices(id, retailer_id, imei, model, phone_number, status['unlocked'|'locked'],
        online_last_seen, enrolled_at, device_token_hash, lock_message, contact_number)
emi_plans(id, device_id, total_price, down_payment, instalment_amount, months, start_date)
instalments(id, plan_id, seq, due_date, amount, paid_at NULL, status['due'|'paid'|'overdue'])
commands(id, device_id, type['LOCK'|'UNLOCK'|'PING'], payload_json,
         status['pending'|'sent'|'acked'], created_at, acked_at NULL, result_json NULL)
consents(id, device_id, customer_name, agreed, signature_text, agreed_at, terms_version)
events(id, device_id NULL, actor, kind, detail_json, created_at)   -- audit log (also used later for reports)
```

Role model in Phase 1 is only `super` and `retailer` (staff deferred). A retailer
admin can only see and act on its own `retailer_id`; super sees all.

## 6. Device API (app and server contract)

All device calls carry `Authorization: Bearer <device_token>` except enrol.

- `POST /api/device/enrol`, body `{ licenseKey, imei, model, phoneNumber, consent{ customerName, agreed, signatureText } }`. Validates the key is `assigned` and unused, binds it to a new or existing device, stores consent (must be `agreed:true`), returns `{ deviceId, deviceToken }`. Refuses without consent.
- `GET /api/device/commands`, returns pending commands and marks them `sent`.
- `POST /api/device/commands/:id/ack`, body `{ ok, detail }`, moves to `acked`.
- `POST /api/device/status`, body `{ locked, deviceOwner, battery?, appVersion }`; updates `status` and `online_last_seen`. Polled on an interval (default 30s) and immediately after acking a command.

The app treats push-less polling as the baseline; a later phase can add FCM to
trigger an immediate poll. Overdue and lock decisions are the server's job; the
app only obeys commands and reports truthfully.

## 7. Admin API + panel (Phase 1 screens)

- **Login** (`/admin`), email + password, JWT session.
- **Retailers** (super only), create and list retailers.
- **License keys**, super generates keys and assigns to a retailer; retailer sees
  its own keys and their status.
- **Enrol device**, retailer picks an assigned key, enters IMEI / model / phone;
  creates the `devices` row in `unlocked` state (the app completes activation by
  calling `/enrol` with that key). Shows the enrol code/QR for the app.
- **EMI plan**, set total price, down payment, instalment amount, months, start
  date; server generates the `instalments` schedule and due dates.
- **Device dashboard**, a table of devices: online/offline (from
  `online_last_seen`), locked/unlocked, last seen, next due, balance. Row actions:
  **Lock**, **Unlock**, and per-instalment **Mark paid**.
- Lock/Unlock enqueue a `commands` row. **Mark paid** sets `instalments.paid_at`;
  `emi.js` recomputes balance and, if the device is locked and the overdue
  condition clears, auto-enqueues an `UNLOCK` command (Section 8).

## 8. Core rules (`emi.js`, unit-tested)

- **Schedule:** `financed = total_price - down_payment`; `months` instalments of
  `instalment_amount` (last absorbs rounding) with monthly `due_date`s from
  `start_date`.
- **Overdue:** an instalment is overdue when `now > due_date` and `paid_at` is
  null. Device is "in default" when any instalment is overdue.
- **Lock:** Phase 1 lock is manual (admin presses Lock). The auto-lock scheduler
  (lock automatically after N overdue days) is Phase 2.
- **Auto-unlock:** when an instalment is marked paid, if the device is `locked`
  and no instalment remains overdue, enqueue `UNLOCK`. So paying the overdue
  amount releases the phone without a manual unlock.
- Every state change writes an `events` row (who, what, when) for the audit log.

## 9. Lock screen + emergency calling (app)

- A full-screen Flutter route that cannot be dismissed by Back/Home when Device
  Owner lock-task is active; on the Device Admin fallback it is a persistent
  overlay re-asserted on resume.
- Shows: "EMI overdue", amount due, retailer name and phone, a **Pay** button
  (opens retailer contact / tel link in Phase 1) and a **Call** button.
- **Emergency calling is always available.** The lock screen exposes the system
  emergency dialer and never blocks it. This is a compliance hard rule.
- Lock message and contact number come from the `devices` row (editable via API;
  the admin UI for editing them is Phase 2, defaults set at enrol).

## 10. Auth & security (Phase 1 baseline)

- Admin: email + bcrypt password, JWT (short-lived) in an httpOnly cookie.
- Device: an opaque token issued at enrol, stored hashed server-side, sent as a
  bearer token. Rotatable later.
- Retailer scoping enforced server-side on every admin route.
- Secrets (JWT secret) from `server/.env` (gitignored); `.env.example` committed.
- This is prototype-grade auth sufficient for end-to-end testing, not a hardened
  production posture; hardening (rate limits, device-token rotation, TLS pinning)
  is tracked for a later phase.

## 11. CI / APK build

`.github/workflows/android.yml`: on push to any branch, set up JDK 17 + Flutter,
run `flutter build apk --debug`, upload the APK as a workflow artifact (and
optionally attach to a prerelease). You download it from the Actions run and
sideload it, with no local Android toolchain needed. Backend is configured via a
build-time `--dart-define=API_BASE=` so the APK points at your server.

## 12. Phase map (what comes after)

- **Phase 2:** staff role, grace period + auto-lock scheduler, reminders
  (notifications, then SMS), editable lock message/contact UI, play-alarm, logs
  and reports screens.
- **Phase 3:** lock levels (soft/partial/full), restriction hardening (USB,
  factory reset, uninstall, safe mode, dev options), tamper and SIM-change alerts,
  uninstall protection, location tracking, release/unenroll.
- **Phase 4:** iOS real-lock via MDM (supervised devices), or ship iOS as
  EMI-display + location only.

## 13. Testing strategy

- `emi.js` and `commands.js`: unit tests (schedule generation, overdue, auto-
  unlock decision), no device needed.
- Device and admin API: integration tests against an in-memory SQLite.
- Manual end-to-end: run the server locally, drive the admin panel in a browser,
  run the full loop against a real phone once CI produces the APK.
- iOS lock path asserts `unsupported` (documented behaviour, not a bug).

## 14. Compliance (built into Phase 1)

- Enrolment records explicit customer consent and shows what the app can do;
  `/enrol` refuses without `agreed:true`.
- Emergency calling always available while locked.
- Management software for financed devices installed transparently with the
  holder's agreement (RBI digital-lending expectations, app-store policy).

## 15. Open questions / assumptions

- **Assumption:** Phase 1 lock is manual (admin-triggered); automatic overdue
  locking is Phase 2. Confirm this is acceptable for the first testable version.
- **Assumption:** "Pay" in Phase 1 opens retailer contact (tel/UPI link), not a
  live gateway. Confirm.
- **Assumption:** test devices will mostly run as **Device Admin** (overlay lock)
  for convenience; full **Device Owner** (un-dismissable) requires a factory-reset
  provisioning step we document but do not force in Phase 1. Confirm.
- **Open:** hosting for the backend during testing, a localhost tunnel (the phone
  reaching your Mac) versus a small deployed server. This affects the `API_BASE`
  the APK is built with.
