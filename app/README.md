# locker_app

AppLocker EMI customer app (Flutter, Android). Package `com.locker.locker_app`.

## Build the release APK

The server URL is compiled in with `API_BASE` (default `https://locker.jodiban.com`).
For the Android emulator use `http://10.0.2.2:4000`.

Requirements: Flutter (stable) and JDK 17+ (on this Mac, Homebrew `openjdk@21`).

```bash
cd app
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
flutter clean
# EMI phones: app-locker-release.apk, published as locker-client.apk
flutter build apk --release --flavor locker
# Safety Tracker (location only): app-tracker-release.apk, published as safety-tracker.apk
flutter build apk --release --flavor tracker
```

The default server is `https://locker.jodiban.com`; add `--dart-define=API_BASE=https://…` for another one.
Publish by copying the APKs and `version.json` to `~/domains/locker.jodiban.com/app-downloads/` on Hostinger.

Output: `build/app/outputs/flutter-apk/app-locker-release.apk` (~53 MB, universal: installs on every Android phone).
Do not limit `--target-platform` for the published APK: an arm64-only build
fails to install or crashes on 32-bit phones. Size by target:

| `--target-platform`            | Size    | Runs on                          |
|--------------------------------|---------|----------------------------------|
| `android-arm64`                | ~20 MB  | 64-bit ARM phones                |
| `android-arm,android-arm64`    | ~35 MB  | + old 32-bit ARM phones          |
| (omitted, default here)        | ~53 MB  | + x86_64 emulators               |

Check the URL made it in:

```bash
unzip -p build/app/outputs/flutter-apk/app-locker-release.apk lib/arm64-v8a/libapp.so | strings | grep orbit-group
```

Build **release**, not debug: a debug APK is ~156 MB, runs slowly and keeps the
emulator default URL.

## Publish it

The server serves `server/public/downloads/` at
https://locker.orbit-group.online/downloads (APKs are git-ignored).

```bash
cp app/build/app/outputs/flutter-apk/app-locker-release.apk server/public/downloads/lockerapp.apk
SSH_TARGET=ubuntu@3.25.107.155 ./deploy-locker.sh
```

Run both from the repo root. Download link: https://locker.orbit-group.online/downloads/lockerapp.apk

The published APK is zipaligned and re-signed with the APK v2 + v3 schemes
(standard for Android 7.0+; `apksigner` — see the commands in the signing
section). The native Android admin app lives in `../admin-app` and publishes as
`lockerapp-admin.apk`.

## Permissions on first run

On first launch the app walks the customer through every control permission with
a plain reason, before enrolment: notifications, phone (IMEI), location (+
background), SMS (offline lock), display over other apps (lock overlay),
unrestricted battery, and device administrator. The grant state is reported to
the server and shown in both admin consoles. Device Owner (full kiosk, uninstall
block, IMEI read on Android 10+) still requires ADB/QR provisioning on a
factory-reset phone and cannot be requested at runtime.

## Signing — read before installing on phones

Release builds are signed with the building machine's debug key
(`~/.android/debug.keystore`, see `android/app/build.gradle.kts`). Android only
installs an update over an existing install if the signing key matches.

- Keep building on the same machine (or copy that keystore) so updates install
  over the previous version.
- If a phone has a build signed with a different key, Android shows
  "App not installed". Turn off Settings → Security → Device admin apps →
  Locker, uninstall it, then install the new APK.
