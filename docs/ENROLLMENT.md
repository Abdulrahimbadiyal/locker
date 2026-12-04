# Enrolment and APK testing

## Run the backend
```
cd server
npm install
cp -n .env.example .env
```
Then set a real `JWT_SECRET` in `.env` (the server refuses to start on the
`change-me-in-production` default):
```
SECRET=$(openssl rand -hex 32) && sed -i '' "s|^JWT_SECRET=.*|JWT_SECRET=$SECRET|" .env
```
Start it with `npm start` (this loads `.env`; a bare `node src/index.js` does
not). It listens on `0.0.0.0:4000`, so a phone on the same WiFi reaches it at
the Mac's LAN URL, for example `http://192.168.0.103:4000`. Allow the firewall
prompt for `node` on first launch. The admin panel is at
`http://localhost:4000/admin` (seeded super admin `admin@locker.test` /
`admin1234`).

## Get the APK
Every push runs the `android` workflow. Open the run in GitHub Actions, download
the `app-debug-apk` artifact, and sideload `app-debug.apk` onto the phone
(allow install from unknown sources).

## Point the app at your backend
The Activate screen has a `Server URL` field, pre-filled with the build-time
`API_BASE` default. On the same WiFi as the Mac, type the Mac's LAN URL (for
example `http://192.168.0.103:4000`); the app remembers it. So one APK works
against any reachable backend with no rebuild. The build-time `API_BASE` repo
variable (Settings, Actions, Variables) only sets the default pre-fill.

## Full (un-dismissable) lock: Device Owner
On a factory-reset phone with no accounts, with the APK installed:
`adb shell dpm set-device-owner com.locker.locker_app/com.locker.locker_app.LockerAdminReceiver`
Without Device Owner the lock still shows but is dismissible (fine for a demo).

## Setting up a customer phone
1. Install the APK and open Locker.
2. Step 1: enter the activation code from the admin console (Enrol tab, or the
   code shown on the Locker Control page). The server URL is built in; "Advanced:
   change server" is only for test builds.
3. Step 2: the customer reads the loan (price, instalments, overdue) and the
   list of controls, types their name and ticks the acknowledgement.
4. Acknowledge & activate. The phone is now under the retailer's control.

## Compliance
No device token is issued without a named acknowledgement, so nothing can be
controlled before the customer agrees. The record (name, time, terms version,
controls, the loan as it stood) is kept with the device: `GET
/api/admin/devices/:id/consent`, and the customer can read it in the app under
"View my agreement". Emergency calls are never blocked.

## Checking every control
Open `/admin/control.html`. See [TEST_CASES.md](TEST_CASES.md).

## Emergency calling
Under full Device-Owner lock-task, emergency dialing must be verified on a real
device (the lock-task allowlist includes the default dialer and the global
actions and keyguard features, best effort). The default dismissible overlay
lock always allows emergency calls.

## Cleartext HTTP
The debug APK allows cleartext HTTP so the phone can reach an http dev server. Production builds must use https and drop `usesCleartextTraffic`.
