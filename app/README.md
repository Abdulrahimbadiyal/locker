# locker_app

AppLocker EMI customer app (Flutter, Android). Package `com.locker.locker_app`.

## Build the release APK

The server URL is compiled in with `API_BASE`. Without it the app defaults to
`http://10.0.2.2:4000` (the Android emulator's view of your Mac), which real
phones cannot reach.

Requirements: Flutter (stable) and JDK 17+ (on this Mac, Homebrew `openjdk@21`).

```bash
cd app
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
flutter clean
flutter build apk --release --target-platform android-arm64 \
  --dart-define=API_BASE=https://applock.orbit-group.online
```

Output: `build/app/outputs/flutter-apk/app-release.apk` (~20 MB, arm64 only).
arm64 covers practically every Android phone since ~2017. Size by target:

| `--target-platform`            | Size    | Runs on                          |
|--------------------------------|---------|----------------------------------|
| `android-arm64` (default here) | ~20 MB  | 64-bit ARM phones                |
| `android-arm,android-arm64`    | ~35 MB  | + old 32-bit ARM phones          |
| (omitted)                      | ~53 MB  | + x86_64 emulators               |

Check the URL made it in:

```bash
unzip -p build/app/outputs/flutter-apk/app-release.apk lib/arm64-v8a/libapp.so | strings | grep orbit-group
```

Build **release**, not debug: a debug APK is ~156 MB, runs slowly and keeps the
emulator default URL.

## Publish it

The server serves `server/public/downloads/` at
https://applock.orbit-group.online/downloads (APKs are git-ignored).

```bash
cp app/build/app/outputs/flutter-apk/app-release.apk server/public/downloads/lock-app.apk
SSH_TARGET=ubuntu@3.25.107.155 ./deploy-locker.sh
```

Run both from the repo root. Download link: https://applock.orbit-group.online/downloads/lock-app.apk

## Signing — read before installing on phones

Release builds are signed with the building machine's debug key
(`~/.android/debug.keystore`, see `android/app/build.gradle.kts`). Android only
installs an update over an existing install if the signing key matches.

- Keep building on the same machine (or copy that keystore) so updates install
  over the previous version.
- If a phone has a build signed with a different key, Android shows
  "App not installed". Turn off Settings → Security → Device admin apps →
  Locker, uninstall it, then install the new APK.
