# Enrolment and APK testing

## Get the APK
Every push runs the `android` workflow. Open the run in GitHub Actions, download
the `app-debug-apk` artifact, and sideload `app-debug.apk` onto the phone
(allow install from unknown sources).

## Point the app at your backend
The APK is built with `API_BASE`. Set the repo variable `API_BASE` (Settings,
Actions, Variables) to a URL the phone can reach (a tunnel to your Mac, or a
deployed server). Rebuild by pushing.

## Full (un-dismissable) lock: Device Owner
On a factory-reset phone with no accounts, with the APK installed:
`adb shell dpm set-device-owner com.locker.locker_app/com.locker.locker_app.LockerAdminReceiver`
Without Device Owner the lock still shows but is dismissible (fine for a demo).

## Compliance
Activation records the customer's consent. Emergency calls are never blocked.

## Emergency calling
Under full Device-Owner lock-task, emergency dialing must be verified on a real
device (the lock-task allowlist includes the default dialer and the global
actions and keyguard features, best effort). The default dismissible overlay
lock always allows emergency calls.

## Cleartext HTTP
The debug APK allows cleartext HTTP so the phone can reach an http dev server. Production builds must use https and drop `usesCleartextTraffic`.
