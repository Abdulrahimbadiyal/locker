# Phase 7: Background lock trigger (foreground service) design

**Goal:** close the gap where an admin "Lock" only takes effect when the Flutter app is in the foreground. A persistent Android foreground service keeps the lock/location reconcile running when the app is backgrounded or killed, so a lock asserts within ~25 seconds and location keeps reporting in the background. No Firebase, no Play Services dependency; works on budget devices and builds in CI as-is.

## Why a foreground service (not FCM)

FCM gives sub-second latency but needs a Firebase project, google-services.json, server FCM credentials, and Google Play Services on the phone. A foreground service is pure code, has no external dependency, works where Play Services is absent, and closes the real gap (background execution). FCM can be layered on later for lower latency.

## Architecture: native-driven reconcile

The lock pin (startLockTask) needs an Activity, but everything else the lock needs (app suspension, restrictions, camera, keyguard) runs natively through the existing `LockController`. So the service does a native reconcile and only wakes the Activity when it must pin.

New `LockerForegroundService` (a `Service`, START_STICKY):
1. Posts an ongoing low-importance notification on its own channel ("Device management active"). Required for a foreground service.
2. Runs a tick loop on a background `HandlerThread` (never the main thread; HttpURLConnection on main throws). Interval 25s.
3. Each tick, with base + token read from app-private prefs:
   - `GET <base>/api/device/state` with `Authorization: Bearer <token>`.
   - On success: natively `applyAppPolicy(blockedPackages, cameraDisabled)` and `applyRestrictions(restrictions)` (idempotent, converge from OS state, denylist filtered in `LockController`). Persist `desired_locked`. If `locked` and this is the lock transition (service last saw unlocked), launch the Activity with a LOCK extra so it starts lock task, and call `lockNowFallback()` to drop the keyguard at once. Then report location: `POST <base>/api/device/location`.
   - On failure (offline): leave state as is (offline deadline self-lock stays the Dart/SMS job in this phase).
4. Everything wrapped in try/catch(Throwable); the service never crashes or crash-loops.

### Session mirroring

The service needs base + token where Kotlin can read them. Dart stores them in flutter_secure_storage; a new bridge call mirrors them into the existing `locker_prefs` SharedPreferences (same app-private store the SMS hash already uses). Trade-off: the device token sits in app-private prefs (MODE_PRIVATE), consistent with the existing sms-hash pattern; it is never logged and only sent as a Bearer header to our own base. Documented, acceptable for this build.

### Lifecycle

- Started from `MainActivity.configureFlutterEngine` on every launch, and from `BootReceiver` on boot, so it survives reboot. START_STICKY asks the OS to restart it if killed.
- On the lock transition the service launches `MainActivity`; as Device Owner, background activity launch is permitted. `MainActivity` reads `desired_locked` on launch and asserts lock task.
- The in-foreground Dart poll stays unchanged and coexists: both reconcile idempotently from `/state`, so there is no conflict. When the phone is pinned (locked) the Activity is foreground and its Dart poll handles the later unlock; the service matters for the lock direction while the app is backgrounded.

## Files

- Create `app/native-overlay/kotlin/com/locker/locker_app/LockerForegroundService.kt`.
- `MainActivity.kt`: start the service; add `startBackgroundService` channel handler (mirror session + start); read `desired_locked` on launch and assert.
- `BootReceiver.kt`: start the service on boot.
- `manifest-permissions.xml`: add FOREGROUND_SERVICE, FOREGROUND_SERVICE_DATA_SYNC (API 34+).
- `manifest-receiver.xml`: add `<service android:name=".LockerForegroundService" android:exported="false" android:foregroundServiceType="dataSync"/>`.
- `app/lib/lock_bridge.dart`: add `startBackgroundService(base, token)`.
- `app/lib/app_root.dart`: call it on restore and after enrol.

## Global constraints

- No em-dash (U+2014) anywhere.
- Never block the dialer or emergency calling; the `LockController` denylist is unchanged and still filters app policy.
- minSdk stays 23; guard new-API calls (`startForegroundService` 26+, `foregroundServiceType` 34+, notification channel 26+) by `Build.VERSION.SDK_INT`.
- Catch `Throwable` everywhere in the service; never crash on malformed data.
- Reconcile is idempotent from `/state`, same model as the existing lock reconcile.
- The device token is app-private only, never logged, only a Bearer header to our own base.
- Network only off the main thread.
- CI (the android workflow) is the only compile gate.

## Known limitation: Android 12+ background activity launch

On Android 12+ a background `startActivity` from the service tick may be blocked by the background-activity-launch (BAL) rules; being Device Owner does not reliably exempt it. When that happens the kiosk pin (which needs the Activity to call `startLockTask`) does not assert from the background. The service still calls `lockNowFallback()` (`dpm.lockNow()`), so the phone locks to the keyguard within the tick interval, and the kiosk pin asserts as soon as the app is next in the foreground (the launch intent carries `EXTRA_CMD=LOCK`, which `MainActivity.onNewIntent` forwards to `handleSmsIntent`). So background lock on 12+ degrades to an immediate keyguard lock, not a silent failure. True background pinning there needs FCM (to legitimately wake the app) or a device-level kiosk profile.

## Deferred

- FCM push for sub-second latency and reliable background pin on Android 12+.
- Background offline-deadline self-lock in the service (stays Dart/SMS in this phase).
- Stop the service and clear the stored session on unenrol.
- On-device verification (real Device Owner phone).
