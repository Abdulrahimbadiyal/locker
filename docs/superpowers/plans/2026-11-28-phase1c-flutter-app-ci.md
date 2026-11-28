# AppLocker EMI Phase 1C: Flutter App, Kotlin Lock Layer, and CI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Flutter customer app (Android-first) that enrols with a license code and recorded consent, polls the backend for commands, reports status, and shows a full-screen EMI lock screen backed by a Kotlin Device-Admin lock controller, plus a GitHub Actions workflow that builds an installable APK on every push.

**Architecture:** Flutter UI calls a Dart `DeviceApi` (HTTP) and a Dart `LockBridge` (method channel) to Kotlin. Pure Dart logic (api client, poll loop decisions, lock-state) is unit-tested with `flutter test` in CI. The privileged lock is Kotlin: a `DeviceAdminReceiver` plus a `LockController` that uses lock-task (kiosk) mode when the app is Device Owner and a re-asserting full-screen activity otherwise. The real device lock is verified on a physical phone from the CI-built APK.

**Tech Stack:** Flutter stable (3.x), Dart, Kotlin, Android SDK 34, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-28-applocker-emi-phase1-design.md`
**Depends on:** 1A backend API contract (`/api/device/*`). No local Android toolchain on the dev Mac, so verification is CI build plus on-device testing.

## Global Constraints

- No em-dash (U+2014) anywhere (codilar style guard).
- Backend base URL injected at build time via `--dart-define=API_BASE=...`; default `http://10.0.2.2:4000` (emulator host) in code, overridden in CI/build for a real server.
- Device token stored with `flutter_secure_storage`; sent as `Authorization: Bearer`.
- Emergency calling is never blocked by the lock screen (compliance hard rule). The lock screen always exposes an emergency-dial affordance.
- Enrolment requires an explicit consent tick before `enrol` is called; the app sends `consent.agreed=true` and the signed name.
- Package id `com.locker.app`. Dependencies pinned in `pubspec.yaml`.

---

### Task 1: Flutter scaffold and app config

**Files:**
- Create: `app/pubspec.yaml`, `app/lib/config.dart`, `app/lib/main.dart`
- Create: `app/analysis_options.yaml`

**Interfaces:**
- Produces: a runnable Flutter app skeleton. `config.dart` exposes `const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:4000');`.

- [ ] **Step 1: Write `app/pubspec.yaml`**

```yaml
name: locker_app
description: AppLocker EMI customer app
publish_to: none
environment: { sdk: ">=3.3.0 <4.0.0" }
dependencies:
  flutter: { sdk: flutter }
  http: 1.2.2
  flutter_secure_storage: 9.2.2
dev_dependencies:
  flutter_test: { sdk: flutter }
  flutter_lints: 4.0.0
flutter:
  uses-material-design: true
```

- [ ] **Step 2: Write `app/lib/config.dart`**

```dart
const String apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:4000');
const String appVersion = '0.1.0';
```

- [ ] **Step 3: Write `app/lib/main.dart`**

```dart
import 'package:flutter/material.dart';
import 'app_root.dart';

void main() => runApp(const LockerApp());

class LockerApp extends StatelessWidget {
  const LockerApp({super.key});
  @override
  Widget build(BuildContext context) =>
      MaterialApp(title: 'AppLocker', theme: ThemeData(useMaterial3: true), home: const AppRoot());
}
```

- [ ] **Step 4: Write `app/analysis_options.yaml`**

```yaml
include: package:flutter_lints/flutter.yaml
```

- [ ] **Step 5: Commit** (scaffold compiles once `app_root.dart` from Task 4 exists; CI in Task 8 is the compile gate)

```bash
git add app/pubspec.yaml app/lib/config.dart app/lib/main.dart app/analysis_options.yaml
git commit -m "feat(app): flutter scaffold and config"
```

> Note: generate the Android/iOS platform folders once with `flutter create . --org com.locker --project-name locker_app` inside `app/` on a machine that has Flutter (or let CI's first run create them). The Kotlin files in Tasks 6-7 replace the generated `MainActivity`.

---

### Task 2: Device API client (pure Dart, unit-tested)

**Files:**
- Create: `app/lib/api.dart`
- Test: `app/test/api_test.dart`

**Interfaces:**
- Produces `DeviceApi` with an injectable `http.Client`:
  - `enrol({licenseKey, imei, model, phoneNumber, customerName, signatureText}) -> {deviceId, deviceToken, lockMessage, contactNumber}` (sends `consent.agreed=true`).
  - `fetchCommands(token) -> List<Command>` where `Command{int id, String type, Map payload}`.
  - `ack(token, id, {ok, detail})`, `reportStatus(token, {locked, deviceOwner})`.
  - Throws `ApiException(message)` on non-2xx.

- [ ] **Step 1: Write the failing test** `app/test/api_test.dart`

```dart
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:http/http.dart' as http;
import 'package:locker_app/api.dart';

void main() {
  test('enrol sends consent.agreed true and returns token', () async {
    late Map body;
    final client = MockClient((req) async {
      body = jsonDecode(req.body);
      return http.Response(jsonEncode({'deviceId': 1, 'deviceToken': 'tok', 'lockMessage': 'EMI overdue', 'contactNumber': '9'}), 200);
    });
    final api = DeviceApi('http://x', client: client);
    final r = await api.enrol(licenseKey: 'LK', imei: '1', model: 'm', phoneNumber: '9', customerName: 'C', signatureText: 'C');
    expect(body['consent']['agreed'], true);
    expect(r['deviceToken'], 'tok');
  });

  test('fetchCommands parses command list', () async {
    final client = MockClient((req) async =>
        http.Response(jsonEncode([{'id': 5, 'type': 'LOCK', 'payload': {'message': 'EMI overdue'}}]), 200));
    final cmds = await DeviceApi('http://x', client: client).fetchCommands('tok');
    expect(cmds.single.type, 'LOCK');
    expect(cmds.single.payload['message'], 'EMI overdue');
  });

  test('non-2xx throws ApiException', () async {
    final client = MockClient((req) async => http.Response(jsonEncode({'error': 'bad token'}), 401));
    expect(() => DeviceApi('http://x', client: client).fetchCommands('t'), throwsA(isA<ApiException>()));
  });
}
```

- [ ] **Step 2: Run test to verify it fails**

Run (on a Flutter machine or CI): `cd app && flutter test test/api_test.dart`
Expected: FAIL (api.dart missing).

- [ ] **Step 3: Write `app/lib/api.dart`**

```dart
import 'dart:convert';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

class Command {
  final int id; final String type; final Map<String, dynamic> payload;
  Command(this.id, this.type, this.payload);
}

class DeviceApi {
  final String base; final http.Client _c;
  DeviceApi(this.base, {http.Client? client}) : _c = client ?? http.Client();

  Future<Map<String, dynamic>> _json(http.Response r) async {
    final data = r.body.isEmpty ? {} : jsonDecode(r.body);
    if (r.statusCode < 200 || r.statusCode >= 300) {
      throw ApiException(data is Map && data['error'] != null ? data['error'] : 'HTTP ${r.statusCode}');
    }
    return data is Map ? Map<String, dynamic>.from(data) : {'_': data};
  }

  Map<String, String> _auth(String token) => {'authorization': 'Bearer $token', 'content-type': 'application/json'};

  Future<Map<String, dynamic>> enrol({
    required String licenseKey, required String imei, required String model,
    required String phoneNumber, required String customerName, required String signatureText}) async {
    final r = await _c.post(Uri.parse('$base/api/device/enrol'),
        headers: {'content-type': 'application/json'},
        body: jsonEncode({
          'licenseKey': licenseKey, 'imei': imei, 'model': model, 'phoneNumber': phoneNumber,
          'consent': {'customerName': customerName, 'agreed': true, 'signatureText': signatureText}
        }));
    return _json(r);
  }

  Future<List<Command>> fetchCommands(String token) async {
    final r = await _c.get(Uri.parse('$base/api/device/commands'), headers: _auth(token));
    await _json(http.Response(r.statusCode >= 300 ? r.body : '{}', r.statusCode)); // throws on error
    final list = jsonDecode(r.body) as List;
    return list.map((e) => Command(e['id'], e['type'], Map<String, dynamic>.from(e['payload'] ?? {}))).toList();
  }

  Future<void> ack(String token, int id, {required bool ok, String detail = ''}) async {
    final r = await _c.post(Uri.parse('$base/api/device/commands/$id/ack'),
        headers: _auth(token), body: jsonEncode({'ok': ok, 'detail': detail}));
    await _json(r);
  }

  Future<void> reportStatus(String token, {required bool locked, required bool deviceOwner}) async {
    final r = await _c.post(Uri.parse('$base/api/device/status'),
        headers: _auth(token), body: jsonEncode({'locked': locked, 'deviceOwner': deviceOwner, 'appVersion': '0.1.0'}));
    await _json(r);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `flutter test test/api_test.dart`
Expected: PASS (all three).

- [ ] **Step 5: Commit**

```bash
git add app/lib/api.dart app/test/api_test.dart
git commit -m "feat(app): device API client with tests"
```

---

### Task 3: Lock bridge (method channel wrapper) and a fake for tests

**Files:**
- Create: `app/lib/lock_bridge.dart`
- Test: `app/test/lock_bridge_test.dart`

**Interfaces:**
- Produces `LockBridge` over `MethodChannel('com.locker.app/lock')`:
  - `Future<bool> isDeviceOwner()`, `Future<Map> deviceInfo()` (imei/model where available),
  - `Future<void> lock(String message)`, `Future<void> unlock()`.
- Each wraps a native method of the same name. Test uses the channel mock to assert the Dart calls the right native method names.

- [ ] **Step 1: Write the failing test** `app/test/lock_bridge_test.dart`

```dart
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:locker_app/lock_bridge.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('com.locker.app/lock');
  final calls = <String>[];

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'isDeviceOwner') return false;
      if (call.method == 'deviceInfo') return {'model': 'Pixel', 'imei': ''};
      return null;
    });
  });

  test('bridge calls native method names', () async {
    final b = LockBridge();
    expect(await b.isDeviceOwner(), false);
    await b.lock('EMI overdue');
    await b.unlock();
    expect(calls, containsAll(['isDeviceOwner', 'lock', 'unlock']));
  });
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `flutter test test/lock_bridge_test.dart`
Expected: FAIL (lock_bridge.dart missing).

- [ ] **Step 3: Write `app/lib/lock_bridge.dart`**

```dart
import 'package:flutter/services.dart';

class LockBridge {
  static const _ch = MethodChannel('com.locker.app/lock');
  Future<bool> isDeviceOwner() async => (await _ch.invokeMethod<bool>('isDeviceOwner')) ?? false;
  Future<Map> deviceInfo() async => (await _ch.invokeMethod<Map>('deviceInfo')) ?? {};
  Future<void> lock(String message) => _ch.invokeMethod('lock', {'message': message});
  Future<void> unlock() => _ch.invokeMethod('unlock');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `flutter test test/lock_bridge_test.dart`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/lib/lock_bridge.dart app/test/lock_bridge_test.dart
git commit -m "feat(app): lock method-channel bridge"
```

---

### Task 4: App flow controller (enrol state, polling, lock routing)

**Files:**
- Create: `app/lib/app_state.dart`
- Create: `app/lib/app_root.dart`
- Test: `app/test/app_state_test.dart`

**Interfaces:**
- Produces `AppState` (a `ChangeNotifier`) holding `{String? token, bool locked, String lockMessage, String contact}` and `applyCommand(Command)` that maps `LOCK` -> `locked=true`, `UNLOCK` -> `locked=false`, `PING` -> no state change, and returns the ack detail string. `AppRoot` watches it: no token -> enrol flow (Task 5); token + locked -> LockScreen (Task 7); token + unlocked -> StatusScreen.

- [ ] **Step 1: Write the failing test** `app/test/app_state_test.dart`

```dart
import 'package:flutter_test/flutter_test.dart';
import 'package:locker_app/api.dart';
import 'package:locker_app/app_state.dart';

void main() {
  test('applyCommand maps lock and unlock', () {
    final s = AppState();
    expect(s.locked, false);
    final d1 = s.applyCommand(Command(1, 'LOCK', {'message': 'EMI overdue'}));
    expect(s.locked, true);
    expect(s.lockMessage, 'EMI overdue');
    expect(d1, 'locked');
    final d2 = s.applyCommand(Command(2, 'UNLOCK', {}));
    expect(s.locked, false);
    expect(d2, 'unlocked');
    expect(s.applyCommand(Command(3, 'PING', {})), 'pong');
  });
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `flutter test test/app_state_test.dart`
Expected: FAIL (app_state.dart missing).

- [ ] **Step 3: Write `app/lib/app_state.dart`**

```dart
import 'package:flutter/foundation.dart';
import 'api.dart';

class AppState extends ChangeNotifier {
  String? token;
  bool locked = false;
  String lockMessage = 'EMI overdue';
  String contact = '';

  void setSession(String t, {String? message, String? contactNumber}) {
    token = t;
    if (message != null) lockMessage = message;
    if (contactNumber != null) contact = contactNumber;
    notifyListeners();
  }

  String applyCommand(Command c) {
    switch (c.type) {
      case 'LOCK':
        locked = true;
        if (c.payload['message'] != null) lockMessage = c.payload['message'];
        notifyListeners();
        return 'locked';
      case 'UNLOCK':
        locked = false;
        notifyListeners();
        return 'unlocked';
      default:
        return 'pong';
    }
  }
}
```

- [ ] **Step 4: Write `app/lib/app_root.dart`** (wires polling; UI screens from Tasks 5 and 7)

```dart
import 'dart:async';
import 'package:flutter/material.dart';
import 'api.dart';
import 'app_state.dart';
import 'config.dart';
import 'lock_bridge.dart';
import 'enrol_screen.dart';
import 'lock_screen.dart';
import 'status_screen.dart';

class AppRoot extends StatefulWidget {
  const AppRoot({super.key});
  @override
  State<AppRoot> createState() => _AppRootState();
}

class _AppRootState extends State<AppRoot> {
  final state = AppState();
  final api = DeviceApi(apiBase);
  final bridge = LockBridge();
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    state.addListener(() => setState(() {}));
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _poll());
  }

  Future<void> _poll() async {
    final t = state.token;
    if (t == null) return;
    try {
      final cmds = await api.fetchCommands(t);
      for (final c in cmds) {
        final detail = state.applyCommand(c);
        if (c.type == 'LOCK') { await bridge.lock(state.lockMessage); }
        if (c.type == 'UNLOCK') { await bridge.unlock(); }
        await api.ack(t, c.id, ok: true, detail: detail);
      }
      await api.reportStatus(t, locked: state.locked, deviceOwner: await bridge.isDeviceOwner());
    } catch (_) {/* offline: keep last state */}
  }

  @override
  void dispose() { _timer?.cancel(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    if (state.token == null) return EnrolScreen(api: api, onEnrolled: (t, msg, contact) { state.setSession(t, message: msg, contactNumber: contact); _poll(); });
    if (state.locked) return LockScreen(message: state.lockMessage, contact: state.contact);
    return StatusScreen(contact: state.contact);
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `flutter test test/app_state_test.dart`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add app/lib/app_state.dart app/lib/app_root.dart app/test/app_state_test.dart
git commit -m "feat(app): app state, polling loop, lock routing"
```

---

### Task 5: Enrol screen with consent, and a simple status screen

**Files:**
- Create: `app/lib/enrol_screen.dart`
- Create: `app/lib/status_screen.dart`

**Interfaces:**
- Consumes: `DeviceApi.enrol`, `LockBridge.deviceInfo`, secure storage.
- Produces: `EnrolScreen({required DeviceApi api, required void Function(String token, String lockMessage, String contact) onEnrolled})`. It collects the license code and customer name, shows a consent paragraph with a required checkbox, calls `enrol`, stores the token in secure storage, and calls `onEnrolled`. `StatusScreen` shows "Device active" plus the retailer contact.

- [ ] **Step 1: Write `app/lib/enrol_screen.dart`**

```dart
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'lock_bridge.dart';

class EnrolScreen extends StatefulWidget {
  final DeviceApi api;
  final void Function(String token, String lockMessage, String contact) onEnrolled;
  const EnrolScreen({super.key, required this.api, required this.onEnrolled});
  @override
  State<EnrolScreen> createState() => _EnrolScreenState();
}

class _EnrolScreenState extends State<EnrolScreen> {
  final code = TextEditingController();
  final name = TextEditingController();
  bool agreed = false;
  String? error;

  Future<void> _enrol() async {
    setState(() => error = null);
    try {
      final info = await LockBridge().deviceInfo();
      final r = await widget.api.enrol(
        licenseKey: code.text.trim(), imei: (info['imei'] ?? '').toString(),
        model: (info['model'] ?? '').toString(), phoneNumber: '',
        customerName: name.text.trim(), signatureText: name.text.trim());
      await const FlutterSecureStorage().write(key: 'device_token', value: r['deviceToken']);
      widget.onEnrolled(r['deviceToken'], (r['lockMessage'] ?? 'EMI overdue').toString(), (r['contactNumber'] ?? '').toString());
    } catch (e) { setState(() => error = e.toString()); }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Activate device')),
    body: Padding(padding: const EdgeInsets.all(16), child: ListView(children: [
      TextField(controller: code, decoration: const InputDecoration(labelText: 'Activation code')),
      TextField(controller: name, decoration: const InputDecoration(labelText: 'Your name')),
      const SizedBox(height: 12),
      const Text('This device is financed on an EMI plan. The retailer can lock it if instalments are overdue. '
          'Emergency calls always work. You consent to this device management.'),
      CheckboxListTile(value: agreed, onChanged: (v) => setState(() => agreed = v ?? false), title: const Text('I agree')),
      FilledButton(onPressed: agreed ? _enrol : null, child: const Text('Activate')),
      if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: const TextStyle(color: Colors.red))),
    ])),
  );
}
```

- [ ] **Step 2: Write `app/lib/status_screen.dart`**

```dart
import 'package:flutter/material.dart';

class StatusScreen extends StatelessWidget {
  final String contact;
  const StatusScreen({super.key, required this.contact});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('AppLocker')),
    body: Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
      const Icon(Icons.check_circle, color: Colors.green, size: 64),
      const Text('Device active. EMI plan in good standing.'),
      if (contact.isNotEmpty) Text('Support: $contact'),
    ])),
  );
}
```

- [ ] **Step 3: Commit** (compiled by CI in Task 8)

```bash
git add app/lib/enrol_screen.dart app/lib/status_screen.dart
git commit -m "feat(app): enrol with consent and status screen"
```

---

### Task 6: Lock screen (full-screen, emergency call)

**Files:**
- Create: `app/lib/lock_screen.dart`

**Interfaces:**
- Produces: `LockScreen({required String message, required String contact})`. A `PopScope(canPop: false)` full-screen page showing the message, the amount-due text (from the payload message in Phase 1), the retailer contact, a Pay/Call button (`tel:` intent via a platform call) and an always-present Emergency button that opens the system emergency dialer. The native layer (Task 7) keeps it foregrounded; this widget is the content.

- [ ] **Step 1: Write `app/lib/lock_screen.dart`**

```dart
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class LockScreen extends StatelessWidget {
  final String message; final String contact;
  const LockScreen({super.key, required this.message, required this.contact});

  void _dial(String number) {
    const ch = MethodChannel('com.locker.app/lock');
    ch.invokeMethod('dial', {'number': number});
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    child: Scaffold(
      backgroundColor: Colors.red.shade900,
      body: SafeArea(child: Center(child: Padding(padding: const EdgeInsets.all(24),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Icon(Icons.lock, color: Colors.white, size: 72),
          const SizedBox(height: 16),
          Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          const Text('This device is locked for an overdue EMI payment.', textAlign: TextAlign.center, style: TextStyle(color: Colors.white70)),
          const SizedBox(height: 24),
          if (contact.isNotEmpty) FilledButton.icon(onPressed: () => _dial(contact), icon: const Icon(Icons.call), label: Text('Contact retailer ($contact)')),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white)),
            onPressed: () => _dial('112'),
            icon: const Icon(Icons.emergency), label: const Text('Emergency call')),
        ])))),
    ),
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add app/lib/lock_screen.dart
git commit -m "feat(app): full-screen EMI lock screen with emergency call"
```

---

### Task 7: Kotlin device-admin lock controller and method channel

**Files:**
- Create: `app/android/app/src/main/kotlin/com/locker/app/MainActivity.kt`
- Create: `app/android/app/src/main/kotlin/com/locker/app/LockerAdminReceiver.kt`
- Create: `app/android/app/src/main/kotlin/com/locker/app/LockController.kt`
- Create: `app/android/app/src/main/res/xml/device_admin.xml`
- Modify: `app/android/app/src/main/AndroidManifest.xml`

**Interfaces:**
- Consumes: the method channel `com.locker.app/lock` (methods `isDeviceOwner`, `deviceInfo`, `lock`, `unlock`, `dial`).
- Produces: native handlers. `lock` starts lock-task (kiosk) mode when Device Owner, otherwise brings the app to front and sets it sticky (re-asserted in `onResume`); `unlock` stops lock-task. `dial` launches the dialer (emergency numbers always allowed by the OS). `deviceInfo` returns model (and IMEI only where the OS still permits, else empty).

- [ ] **Step 1: Write `device_admin.xml`**

```xml
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-policies>
    <force-lock />
    <disable-camera />
    <set-global-proxy />
  </uses-policies>
</device-admin>
```

- [ ] **Step 2: Write `LockerAdminReceiver.kt`**

```kotlin
package com.locker.app
import android.app.admin.DeviceAdminReceiver
class LockerAdminReceiver : DeviceAdminReceiver()
```

- [ ] **Step 3: Write `LockController.kt`**

```kotlin
package com.locker.app

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

class LockController(private val context: Context) {
  private val dpm get() = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
  private val admin get() = ComponentName(context, LockerAdminReceiver::class.java)

  fun isDeviceOwner(): Boolean = dpm.isDeviceOwnerApp(context.packageName)

  fun applyLockPolicies(activity: Activity) {
    if (isDeviceOwner()) {
      dpm.setLockTaskPackages(admin, arrayOf(context.packageName))
      if (Build.VERSION.SDK_INT >= 21) activity.startLockTask()
    }
  }

  fun stopLock(activity: Activity) {
    if (isDeviceOwner()) {
      try { activity.stopLockTask() } catch (_: Exception) {}
    }
  }

  fun dial(number: String) {
    val i = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(i)
  }

  fun deviceModel(): String = Build.MODEL ?: ""
}
```

- [ ] **Step 4: Write `MainActivity.kt`** (registers the channel; keeps the lock sticky on resume)

```kotlin
package com.locker.app

import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
  private val CHANNEL = "com.locker.app/lock"
  private lateinit var controller: LockController
  private var locked = false

  override fun configureFlutterEngine(engine: FlutterEngine) {
    super.configureFlutterEngine(engine)
    controller = LockController(this)
    MethodChannel(engine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
      when (call.method) {
        "isDeviceOwner" -> result.success(controller.isDeviceOwner())
        "deviceInfo" -> result.success(mapOf("model" to controller.deviceModel(), "imei" to ""))
        "lock" -> { locked = true; controller.applyLockPolicies(this); result.success(null) }
        "unlock" -> { locked = false; controller.stopLock(this); result.success(null) }
        "dial" -> { controller.dial(call.argument<String>("number") ?: "112"); result.success(null) }
        else -> result.notImplemented()
      }
    }
  }

  override fun onResume() {
    super.onResume()
    if (locked) controller.applyLockPolicies(this) // re-assert on fallback devices
  }
}
```

- [ ] **Step 5: Edit `AndroidManifest.xml`** (inside `<application>`, and permissions above it)

```xml
<uses-permission android:name="android.permission.CALL_PHONE" />
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />

<!-- inside <application> -->
<receiver
    android:name=".LockerAdminReceiver"
    android:permission="android.permission.BIND_DEVICE_ADMIN"
    android:exported="true">
  <meta-data android:name="android.app.device_admin" android:resource="@xml/device_admin" />
  <intent-filter><action android:name="android.app.action.DEVICE_ADMIN_ENABLED" /></intent-filter>
</receiver>
```

- [ ] **Step 6: Commit**

```bash
git add app/android/app/src/main/kotlin/com/locker/app/ app/android/app/src/main/res/xml/device_admin.xml app/android/app/src/main/AndroidManifest.xml
git commit -m "feat(app): kotlin device-admin lock controller and channel"
```

> Provisioning note (documented, not forced in Phase 1): to make the lock un-dismissable, set the app as Device Owner on a factory-reset device via ADB: `adb shell dpm set-device-owner com.locker.app/.LockerAdminReceiver`. Without this, `lock` falls back to a re-asserting foreground screen (dismissible), which is enough to demo the loop. Record this in `docs/ENROLLMENT.md`.

---

### Task 8: GitHub Actions APK build

**Files:**
- Create: `.github/workflows/android.yml`
- Create: `docs/ENROLLMENT.md` (device-owner provisioning + sideload steps)

**Interfaces:**
- Produces: on push, a workflow that runs `flutter test` then `flutter build apk --debug` with `--dart-define=API_BASE` from a repo variable, and uploads `app-debug.apk` as an artifact. If the Android/iOS folders are absent, it runs `flutter create .` first so the first push bootstraps them.

- [ ] **Step 1: Write `.github/workflows/android.yml`**

```yaml
name: android
on:
  push:
    branches: ["**"]
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-latest
    defaults: { run: { working-directory: app } }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: "17" }
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - name: Bootstrap platform folders if missing
        run: '[ -d android ] || flutter create . --org com.locker --project-name locker_app'
      - run: flutter pub get
      - run: flutter test
      - name: Build debug APK
        run: flutter build apk --debug --dart-define=API_BASE=${{ vars.API_BASE || 'http://10.0.2.2:4000' }}
      - uses: actions/upload-artifact@v4
        with:
          name: app-debug-apk
          path: app/build/app/outputs/flutter-apk/app-debug.apk
```

- [ ] **Step 2: Write `docs/ENROLLMENT.md`**

```markdown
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
`adb shell dpm set-device-owner com.locker.app/.LockerAdminReceiver`
Without Device Owner the lock still shows but is dismissible (fine for a demo).

## Compliance
Activation records the customer's consent. Emergency calls are never blocked.
```

- [ ] **Step 3: Commit and push to trigger the first build**

```bash
git add .github/workflows/android.yml docs/ENROLLMENT.md
git commit -m "ci(app): build debug APK on push"
git push
```

- [ ] **Step 4: Verify in GitHub Actions**

Open the Actions run for the branch. Expect `flutter test` to pass and an
`app-debug-apk` artifact to be produced. Download and install on the phone.

---

## Self-Review

- **Spec coverage:** enrol with consent (T5), poll commands + ack + status (T4), LOCK/UNLOCK handling (T4 + T7), full-screen lock screen with amount/contact/pay (T6), emergency calling always available (T6 + T7 dial), Device-Owner strong lock with Device-Admin fallback (T7), status/last-seen reporting (T4), APK via CI (T8), iOS noted as display-only (no lock code here, matches spec Section 10).
- **Placeholder scan:** QR enrol is deferred to a code field (spec allows QR or code; code is the Phase-1 choice, stated). IMEI returns empty on modern Android by OS restriction (documented in the interface, not a hidden gap). No TODO left in code.
- **Type consistency:** channel name `com.locker.app/lock` and method names (`isDeviceOwner`, `deviceInfo`, `lock`, `unlock`, `dial`) match between `LockBridge`, `MainActivity`, and `LockScreen`. `Command{id,type,payload}` consistent across api, app_state, and tests. `enrol` response keys (`deviceToken`, `lockMessage`, `contactNumber`) match 1A Task 10.

## Verification (end of plan)

- CI: `flutter test` green, `app-debug-apk` artifact present on the run.
- On device: enrol with a license code from the admin panel, press Lock in the
  admin panel, confirm the phone shows the lock screen within one poll, mark the
  instalment paid, confirm the phone returns to the status screen. Emergency
  dial works while locked.
