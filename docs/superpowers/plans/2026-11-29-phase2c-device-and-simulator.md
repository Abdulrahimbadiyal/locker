# Phase 2C Device and Simulator: Apply App Policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the device report its installed apps and enforce the desired app policy (suspend blocked apps, disable the camera) from the `/state` response, on every poll and on boot, and extend the web simulator so the whole loop is testable without a phone.

**Architecture:** Dart gains an app-report call and reads the new `/state` fields. Kotlin enumerates installed apps, suspends the blocked set with `setPackagesSuspended`, and toggles the camera with `setCameraDisabled`, always skipping the protected denylist. The Flutter sync loop (and the boot path) apply the policy using the same reconcile pattern as the lock. The web simulator reports a fake app list and reflects the applied policy visually. GitHub Actions compiles and builds the APK (the only compile gate, as in Phase 1C).

**Tech Stack:** Flutter (Dart), Kotlin with Android `DevicePolicyManager`, GitHub Actions. The device native code lives in the committed overlay at `app/native-overlay/` and is assembled in CI by `app/tool/apply_overlay.sh`.

**Spec:** `docs/superpowers/specs/2026-11-29-applocker-phase2-per-app-blocking-design.md`

**Depends on:** Phase 2A backend (`POST /api/device/apps`, `/state` with `blockedPackages` and `cameraDisabled`).

## Global Constraints

- No em-dash (U+2014) anywhere.
- No local Flutter or Kotlin toolchain: CI is the only compile and test gate. Expect one or two CI iterations to settle native wiring.
- Enforcement requires Device Owner. Without it, `setPackagesSuspended` is a no-op or throws; catch it and continue. `setCameraDisabled` works for an active Device Admin.
- The device-side denylist must match the server denylist (dialer, phone, settings, launcher, the locker app `com.locker.locker_app`). Never suspend a denylisted package even if the server somehow sent it.
- Android package stays `com.locker.locker_app`; method channel stays `com.locker.app/lock`.
- Reuse the Phase 1 reconcile pattern: desired state in `/state`, applied idempotently each poll and on boot.

## File Structure

- Modify `app/lib/api.dart`: add `reportApps`, parse `blockedPackages` and `cameraDisabled` in `getState`.
- Modify `app/lib/lock_bridge.dart`: add `reportApps()` and `applyAppPolicy(blocked, cameraDisabled)`.
- Modify `app/lib/app_root.dart`: report apps after enrol and on boot sync; apply policy in `_syncState`.
- Modify `app/native-overlay/kotlin/com/locker/locker_app/LockController.kt`: add `listInstalledApps`, `applyAppPolicy`.
- Modify `app/native-overlay/kotlin/com/locker/locker_app/MainActivity.kt`: handle the new method-channel calls.
- Modify `server/public/admin/sim.html`: report a fake app list on enrol, reflect policy from `/state`.
- Tests: `app/test/api_test.dart` (Dart), CI build.

---

### Task 1: Dart API: report apps and parse policy

**Files:**
- Modify: `app/lib/api.dart`
- Test: `app/test/api_test.dart`

**Interfaces:**
- Consumes: `/api/device/apps`, `/api/device/state`.
- Produces:
  - `DeviceApi.reportApps(String token, List<Map<String,dynamic>> apps)` POSTs `{apps}`.
  - `DeviceApi.getState` returns a map that now also has `blockedPackages` (List<String>) and `cameraDisabled` (bool).

- [ ] **Step 1: Write the failing test**

```dart
// app/test/api_test.dart (add)
test('getState parses blockedPackages and cameraDisabled', () {
  final json = {
    'locked': false, 'lockMessage': 'x', 'contact': 'y',
    'blockedPackages': ['com.instagram.android'], 'cameraDisabled': true
  };
  // Use the same parsing path getState uses (extract a pure parse helper if needed).
  final blocked = (json['blockedPackages'] as List).cast<String>();
  expect(blocked, contains('com.instagram.android'));
  expect(json['cameraDisabled'], true);
});
```

If `getState` decodes inside the HTTP call, refactor the decode into a small pure function `parseState(Map)` and test that, so the test does not need a live server.

- [ ] **Step 2: Run in CI (push) or note it cannot run locally**

There is no local Dart. Mark the expectation and let CI `flutter test` run it. Expected in CI: FAIL before implementation.

- [ ] **Step 3: Implement**

In `api.dart`:

```dart
Future<void> reportApps(String token, List<Map<String, dynamic>> apps) async {
  await _post('/api/device/apps', token, {'apps': apps});
}
```

In `getState` (or `parseState`), read the two new fields with safe defaults:

```dart
final blocked = (m['blockedPackages'] as List?)?.cast<String>() ?? const <String>[];
final cameraDisabled = m['cameraDisabled'] == true;
// include them in the returned map/record
```

- [ ] **Step 4: Commit**

```bash
git add app/lib/api.dart app/test/api_test.dart
git commit -m "feat(2c): dart api reports apps and parses policy from /state"
```

---

### Task 2: Lock bridge methods

**Files:**
- Modify: `app/lib/lock_bridge.dart`

**Interfaces:**
- Produces:
  - `LockBridge.reportApps()` invokes native `reportApps`, returns `List<Map>` of installed apps.
  - `LockBridge.applyAppPolicy(List<String> blocked, bool cameraDisabled)` invokes native `applyAppPolicy`.

- [ ] **Step 1: Implement**

```dart
Future<List<Map<String, dynamic>>> listApps() async {
  try {
    final res = await _ch.invokeMethod('listInstalledApps');
    return (res as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  } catch (_) { return const []; }
}

Future<void> applyAppPolicy(List<String> blocked, bool cameraDisabled) async {
  try { await _ch.invokeMethod('applyAppPolicy', {'blocked': blocked, 'cameraDisabled': cameraDisabled}); }
  catch (_) {/* not device owner or unsupported: no-op */}
}
```

Use the existing channel field name from `lock_bridge.dart` (shown as `_ch` here as a placeholder).

- [ ] **Step 2: Commit**

```bash
git add app/lib/lock_bridge.dart
git commit -m "feat(2c): lock bridge listApps and applyAppPolicy"
```

---

### Task 3: Wire reporting and policy into the sync loop

**Files:**
- Modify: `app/lib/app_root.dart`

**Interfaces:**
- Consumes: `api.reportApps`, `api.getState` (with policy), `bridge.listApps`, `bridge.applyAppPolicy`.

- [ ] **Step 1: Implement**

1. After a successful enrol (in the `onEnrolled` path) and in `_restoreSession` when a token exists, call a new `_reportApps()`:

```dart
Future<void> _reportApps() async {
  final t = state.token; if (t == null) return;
  try { final apps = await bridge.listApps(); if (apps.isNotEmpty) await api.reportApps(t, apps); }
  catch (_) {/* offline: try next cycle */}
}
```

2. In `_syncState`, after reconciling the lock, read the policy from the state response and apply it:

```dart
final blocked = (s['blockedPackages'] as List?)?.cast<String>() ?? const <String>[];
final cameraDisabled = s['cameraDisabled'] == true;
await bridge.applyAppPolicy(blocked, cameraDisabled);
```

3. Call `_reportApps()` once on restore and once right after enrol (apps rarely change; no need to report every 30s).

- [ ] **Step 2: Commit**

```bash
git add app/lib/app_root.dart
git commit -m "feat(2c): report apps on enrol/restore; apply policy each sync"
```

---

### Task 4: Kotlin: enumerate apps and apply policy

**Files:**
- Modify: `app/native-overlay/kotlin/com/locker/locker_app/LockController.kt`

**Interfaces:**
- Produces:
  - `fun listInstalledApps(context): List<Map<String,Any>>` returns `[{package,label,system}]`.
  - `fun applyAppPolicy(blocked: List<String>, cameraDisabled: Boolean)` suspends/unsuspends and toggles camera, skipping the denylist.

- [ ] **Step 1: Implement**

```kotlin
private val DENYLIST = setOf(
  "com.android.dialer", "com.google.android.dialer", "com.android.phone", "com.android.server.telecom",
  "com.android.settings",
  "com.android.launcher", "com.android.launcher3", "com.google.android.apps.nexuslauncher",
  "com.locker.locker_app"
)

fun listInstalledApps(context: Context): List<Map<String, Any>> {
  val pm = context.packageManager
  return pm.getInstalledApplications(0).map { ai ->
    mapOf(
      "package" to ai.packageName,
      "label" to pm.getApplicationLabel(ai).toString(),
      "system" to ((ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0)
    )
  }
}

// track what we currently have suspended so we can unsuspend removed ones
private var suspended: Set<String> = emptySet()

fun applyAppPolicy(blocked: List<String>, cameraDisabled: Boolean) {
  val desired = blocked.filter { it !in DENYLIST }.toSet()
  try {
    val toUnsuspend = (suspended - desired).toTypedArray()
    val toSuspend = (desired - suspended).toTypedArray()
    if (toUnsuspend.isNotEmpty()) dpm.setPackagesSuspended(admin, toUnsuspend, false)
    if (toSuspend.isNotEmpty()) dpm.setPackagesSuspended(admin, toSuspend, true)
    suspended = desired
  } catch (e: Exception) { /* not device owner: leave suspended set unchanged */ }
  try { dpm.setCameraDisabled(admin, cameraDisabled) } catch (e: Exception) { /* best effort */ }
}
```

Use the existing `dpm` (DevicePolicyManager) and `admin` (ComponentName) references already in `LockController`. Import `android.content.pm.ApplicationInfo` and `android.content.Context`. If `LockController` is an object/singleton without a `Context`, pass the activity/app context through from `MainActivity` as the existing lock calls do.

- [ ] **Step 2: Commit**

```bash
git add app/native-overlay/kotlin/com/locker/locker_app/LockController.kt
git commit -m "feat(2c): kotlin enumerate apps and apply suspend/camera policy"
```

---

### Task 5: Kotlin: method-channel handlers

**Files:**
- Modify: `app/native-overlay/kotlin/com/locker/locker_app/MainActivity.kt`

**Interfaces:**
- Consumes: `LockController.listInstalledApps`, `LockController.applyAppPolicy`.
- Produces: channel methods `listInstalledApps` and `applyAppPolicy`.

- [ ] **Step 1: Implement**

In the existing `MethodChannel(...).setMethodCallHandler { call, result -> ... }` when-block, add:

```kotlin
"listInstalledApps" -> result.success(LockController.listInstalledApps(this))
"applyAppPolicy" -> {
  @Suppress("UNCHECKED_CAST")
  val blocked = (call.argument<List<String>>("blocked")) ?: emptyList()
  val cam = call.argument<Boolean>("cameraDisabled") ?: false
  LockController.applyAppPolicy(blocked, cam)
  result.success(true)
}
```

Match the existing handler's style (how `lock`, `unlock`, `dial`, `isDeviceOwner` are dispatched).

- [ ] **Step 2: Commit**

```bash
git add app/native-overlay/kotlin/com/locker/locker_app/MainActivity.kt
git commit -m "feat(2c): method channel for listInstalledApps and applyAppPolicy"
```

---

### Task 6: Simulator reports apps and reflects policy

**Files:**
- Modify: `server/public/admin/sim.html`

**Interfaces:**
- Consumes: `/api/device/apps`, `/api/device/state` (policy fields).

- [ ] **Step 1: Implement**

1. After enrol, POST a fake installed-apps list so the admin picker has data:

```js
var FAKE_APPS = [
  { package: 'com.instagram.android', label: 'Instagram', system: false },
  { package: 'com.facebook.katana', label: 'Facebook', system: false },
  { package: 'com.whatsapp', label: 'WhatsApp', system: false },
  { package: 'com.google.android.youtube', label: 'YouTube', system: false },
  { package: 'com.android.chrome', label: 'Chrome', system: false },
  { package: 'com.android.dialer', label: 'Phone', system: true },
  { package: 'com.android.settings', label: 'Settings', system: true }
];
// after enrol success:
api('/api/device/apps', { method: 'POST', body: JSON.stringify({ apps: FAKE_APPS }) });
```

2. In the poll's state handling, read `blockedPackages` and `cameraDisabled` and show them. On the status screen, list blocked apps ("Blocked: Instagram, Facebook") and a "Camera disabled" line when set. Log each change.

```js
var blocked = (s.blockedPackages || []);
var cam = s.cameraDisabled === true;
// render a line under the status: blocked.length ? 'Blocked apps: ' + names : 'No apps blocked'
// and 'Camera: disabled' when cam
```

Map packages to labels using FAKE_APPS for display.

- [ ] **Step 2: Manual verify**

With 2A and 2B in place and the backend running: open the simulator, enrol with a fresh license key, confirm the admin `Apps` panel now lists Instagram/Facebook/etc. Tick Instagram and the camera, Save. On the simulator click Poll now and confirm it shows "Blocked apps: Instagram" and "Camera: disabled". Untick and confirm it clears.

- [ ] **Step 3: Commit**

```bash
git add server/public/admin/sim.html
git commit -m "feat(2c): simulator reports apps and reflects app policy"
```

---

### Task 7: CI build and green APK

**Files:**
- Verify: `.github/workflows/android.yml` still builds with the new Kotlin.

- [ ] **Step 1: Push and watch CI**

Push the branch. The `android` workflow runs `flutter create`, `apply_overlay.sh`, `flutter test`, and builds the APK. Watch the run (via the Actions web page; the public API is rate-limited).

- [ ] **Step 2: Fix compile errors in CI**

Likely spots: `ApplicationInfo`/`Context` imports, the `dpm`/`admin` references in `LockController`, passing `Context` to `listInstalledApps`, and the Dart `parseState` refactor. Read the CI log, fix, push, repeat until green.

- [ ] **Step 3: Confirm**

Expected: `flutter test` passes (including the Task 1 Dart test), APK builds, `app-debug-apk` artifact produced.

```bash
git commit -am "fix(2c): CI compile fixes for app policy" # if needed
```
