# Locker Admin (Android)

Native Flutter admin app for the Locker EMI platform. It talks to the same
server API as the web console (`/api/admin/*`) using a bearer token obtained at
login, so everything you can do in the browser console you can do here.

## What it does

- **Sign in** with an admin email + password (token stored in secure storage).
- **Devices** — list with search and filters (locked / unlocked / online /
  offline / released); per-device controls: lock, unlock, send notification,
  set lock-screen message, alarm, locate, app/camera policy, restrictions, and
  **release** (remove the lock app — permissioned). Shows what the phone has
  reported: Device Owner, device admin, uninstall protection, the runtime
  permissions it granted, and what it is enforcing now.
- **Customers** — categorised list (pending / active / default / suspended /
  closed) with counts and portfolio totals; per-customer EMI chart with
  **Mark received / Undo**, loan totals, and KYC view (PAN / Aadhaar,
  permissioned and audit-logged).
- **New account + EMI generator** — customer (name, phone, PAN, Aadhaar,
  address) + device (IMEI, model) + plan (price, advance, months, interest type
  — no interest / reducing / flat, rate, processing fee, financed or upfront)
  with a live EMI quote and schedule, created in one step; returns the
  activation code to enter in the client app.
- **Team** — list members, add a member (super admin: role, store, granular
  permissions), edit permissions, remove.
- **Reports** — device and collection summary.

Capabilities returned by `/api/admin/profile` gate what each role sees, matching
the server's permission model.

## Build

```bash
cd admin-app
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
flutter clean
flutter build apk --release
```

Output: `build/app/outputs/flutter-apk/app-release.apk`. The default server is
`https://locker.orbit-group.online` (compiled in); change it on the login screen
("Change server URL"), or override at build time:

```bash
flutter build apk --release --dart-define=API_BASE=https://your-server
```

For the Android emulator against a local server, use `http://10.0.2.2:4000`.

## Publish

The server serves `server/public/downloads/`. Name the admin APK with "admin" so
the downloads page lists it under Admin (APKs are git-ignored):

```bash
cp build/app/outputs/flutter-apk/app-release.apk ../server/public/downloads/locker-admin.apk
SSH_TARGET=ubuntu@3.25.107.155 ../deploy-locker.sh
```

Download link: https://locker.orbit-group.online/downloads/locker-admin.apk
