import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'app_state.dart';
import 'config.dart';
import 'lock_bridge.dart';
import 'enrol_screen.dart';
import 'lock_screen.dart';
import 'status_screen.dart';
import 'permissions.dart';
import 'permissions_screen.dart';

class AppRoot extends StatefulWidget {
  const AppRoot({super.key});
  @override
  State<AppRoot> createState() => _AppRootState();
}

class _AppRootState extends State<AppRoot> with WidgetsBindingObserver {
  final state = AppState();
  DeviceApi api = DeviceApi(apiBase);
  final bridge = LockBridge();
  late final Permissions perms = Permissions(bridge);
  Timer? _timer;
  bool _restoring = true;
  bool _permsDone = false; // first-run permissions step finished once
  bool _missingPerms = false; // a required permission is not granted right now
  String _base = apiBase;
  final Set<int> _shown = {};
  DateTime? _lastRing;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    state.addListener(() => setState(() {}));
    bridge.setSmsCommandListener(_applyPendingSms);
    _timer = Timer.periodic(const Duration(seconds: 10), (_) => _poll());
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    try {
      final savedBase =
          await const FlutterSecureStorage().read(key: 'server_url');
      if (savedBase != null && savedBase.isNotEmpty) {
        _base = savedBase;
        api = DeviceApi(savedBase);
      }
    } catch (_) {/* storage unavailable: keep default base */}
    try {
      final done = await const FlutterSecureStorage().read(key: 'perms_done');
      _permsDone = done == 'true';
    } catch (_) {/* storage unavailable: show the permissions step */}
    await _checkPerms();
    try {
      final t = await const FlutterSecureStorage().read(key: 'device_token');
      if (t != null && t.isNotEmpty) {
        state.setSession(t);
        final l = await const FlutterSecureStorage().read(key: 'locked');
        state.locked = l == 'true';
      }
    } catch (_) {/* storage unavailable: fall through to enrol */}
    if (!mounted) return;
    setState(() => _restoring = false);
    if (state.token != null) {
      if (state.locked) {
        try {
          await bridge.lock(state.lockMessage);
        } catch (_) {}
      }
      try {
        final sms = await const FlutterSecureStorage().read(key: 'sms_secret');
        if (sms != null && sms.isNotEmpty) await bridge.startSmsListener(sms);
      } catch (_) {/* best effort */}
      try {
        await bridge.startBackgroundService(_base, state.token!);
      } catch (_) {/* best effort */}
      await _applyPendingSms();
      final ok = await _syncState();
      if (!ok) await _offlineCheck();
      _reportApps();
      _poll();
    }
  }

  // An SMS LOCK/UNLOCK was accepted natively (possibly with no network): mirror it here.
  Future<void> _applyPendingSms() async {
    try {
      final cmd = await bridge.takePendingSmsCommand();
      if (cmd == 'LOCK') {
        state.setLocked(true, source: 'sms');
        try {
          await bridge.lock(state.lockMessage);
        } catch (_) {}
        await _persistLocked();
      } else if (cmd == 'UNLOCK') {
        state.setLocked(false);
        try {
          await bridge.unlock();
        } catch (_) {}
        await _persistLocked();
      }
    } catch (_) {/* best effort */}
  }

  // Apps rarely change, so report once after enrol and once on restore (not every poll).
  Future<void> _reportApps() async {
    final t = state.token;
    if (t == null) return;
    try {
      final apps = await bridge.listApps();
      if (apps.isNotEmpty) await api.reportApps(t, apps);
    } catch (_) {/* offline: try next launch */}
  }

  Future<void> _persistLocked() async {
    try {
      await const FlutterSecureStorage()
          .write(key: 'locked', value: state.locked ? 'true' : 'false');
    } catch (_) {/* best effort */}
  }

  // Reconcile the device with the server's desired lock state. Idempotent, so the
  // lock survives restarts and missed commands.
  // Returns true when the server was reached (offline returns false).
  Future<bool> _syncState() async {
    final t = state.token;
    if (t == null) return false;
    try {
      final s = await api.getState(t);
      final desired = s['locked'] == true;
      final msg = s['lockMessage'];
      final contact = s['contact'];
      state.setSession(t,
          message: msg is String && msg.isNotEmpty ? msg : null,
          contactNumber: contact is String ? contact : null);
      state.setLocked(desired);
      state.setLoan(s['loan'] as Map<String, dynamic>?);
      state.setUpdate(s['clientUpdate']);
      state.setControls(s['controls']);
      try {
        if (desired) {
          await bridge.lock(state.lockMessage);
        } else {
          await bridge.unlock();
        }
      } catch (_) {
        /* lock call failed (e.g. not device owner): still apply app policy */
      }
      await _persistLocked();
      final blocked =
          (s['blockedPackages'] as List?)?.cast<String>() ?? const <String>[];
      final restr = s['restrictions'] is Map
          ? Map<String, bool>.from(s['restrictions'])
          : <String, bool>{};
      await bridge.applyAppPolicy(blocked, s['cameraDisabled'] == true);
      await bridge.applyRestrictions(restr);
      state.setPolicy(
          blocked: blocked, camera: s['cameraDisabled'] == true, restr: restr);
      await _persistOfflineLockAfter(s['offlineLockAfter']);
      await _handleNotifications(t, s);
      if (s['alarm'] == true) await _ring();
      return true;
    } catch (_) {/* offline: keep last state */}
    return false;
  }

  Future<void> _persistOfflineLockAfter(dynamic v) async {
    try {
      await const FlutterSecureStorage()
          .write(key: 'offline_lock_after', value: v is String ? v : '');
    } catch (_) {/* best effort */}
  }

  // When the server is unreachable and the stored deadline has passed, lock locally.
  Future<void> _offlineCheck() async {
    if (state.locked) return;
    try {
      final v =
          await const FlutterSecureStorage().read(key: 'offline_lock_after');
      if (v == null || v.isEmpty) return;
      final when = DateTime.tryParse(v);
      if (when == null) return;
      if (await bridge.offlineLockCheck(when.millisecondsSinceEpoch)) {
        state.setLocked(true, source: 'offline');
        try {
          await bridge.lock(state.lockMessage);
        } catch (_) {}
        await _persistLocked();
      }
    } catch (_) {/* best effort */}
  }

  Future<void> _handleNotifications(String t, Map<String, dynamic> s) async {
    final list = s['pendingNotifications'];
    if (list is! List) return;
    for (final n in list) {
      if (n is! Map) continue;
      final id = n['id'];
      if (id is! int || _shown.contains(id)) continue;
      await bridge.showNotification(
          (n['title'] ?? '').toString(), (n['body'] ?? '').toString());
      _shown.add(id);
      try {
        await api.ackNotification(t, id);
      } catch (_) {/* retried next poll; _shown prevents a repeat */}
    }
  }

  // At most one alarm per minute, so a state alarm and an ALARM command do not double up.
  Future<void> _ring() async {
    final now = DateTime.now();
    if (_lastRing != null &&
        now.difference(_lastRing!) < const Duration(seconds: 60)) return;
    _lastRing = now;
    await bridge.ringAlarm();
  }

  Future<void> _reportLocation(String t) async {
    // Honour the admin's per-device setting: no location when tracking is turned off.
    if (!state.locationEnabled) return;
    try {
      final loc = await bridge.readLocation();
      if (loc != null)
        await api.reportLocation(t, loc['lat']!, loc['lng']!, loc['accuracy']!);
    } catch (_) {/* best effort */}
  }

  // Self-update: download the latest client APK from the server and install it. Silent as
  // Device Owner; the app updates in place and stays activated.
  Future<void> _doSelfUpdate() async {
    final url = state.updateUrl;
    if (url == null || url.isEmpty) return;
    await bridge.installApk(url);
  }

  // Manual "Check for updates" from Settings: re-sync with the server (which refreshes
  // the clientUpdate field) and report whether a newer build is offered.
  Future<bool> _checkUpdate() async {
    await _syncState();
    return state.updateAvailable;
  }

  Future<void> _release() async {
    await bridge.release();
    for (final k in const [
      'device_token',
      'locked',
      'sms_secret',
      'offline_lock_after'
    ]) {
      try {
        await const FlutterSecureStorage().delete(key: k);
      } catch (_) {/* best effort */}
    }
    state.release();
  }

  Future<void> _poll() async {
    final t = state.token;
    if (t == null) return;
    await _applyPendingSms();
    try {
      final cmds = await api.fetchCommands(t);
      for (final c in cmds) {
        if (c.type == 'RELEASE') {
          // Confirm first (the token dies with this ack), then let go of the phone.
          try {
            await api.ack(t, c.id, ok: true, detail: 'released');
          } catch (_) {/* release anyway */}
          await _release();
          return;
        }
        if (c.type == 'INSTALL_APP') {
          // Admin pushed an APK: download it (device-authed) and install silently.
          final url = (c.payload['url'] ?? '').toString();
          final full = url.startsWith('http') ? url : (_base + url);
          final okI = url.isEmpty ? false : await bridge.installApk(full, token: t);
          try {
            await api.ack(t, c.id,
                ok: okI, detail: okI ? 'install started' : 'install failed');
          } catch (_) {/* retried next poll */}
          continue;
        }
        final detail = state.applyCommand(c);
        if (c.type == 'LOCK') {
          await bridge.lock(state.lockMessage);
        }
        if (c.type == 'UNLOCK') {
          await bridge.unlock();
        }
        if (c.type == 'REMIND') {
          await bridge.showNotification(
              (c.payload['title'] ?? 'Payment reminder').toString(),
              (c.payload['body'] ?? '').toString());
        }
        if (c.type == 'ALARM') {
          await _ring();
        }
        if (c.type == 'PING' && c.payload['locate'] == true) {
          await _reportLocation(t);
        }
        await api.ack(t, c.id, ok: true, detail: detail);
        await _persistLocked();
      }
      final ok = await _syncState();
      if (!ok) await _offlineCheck();
    } catch (_) {
      // Could not reach the server for commands/state: this is a genuine
      // offline condition, so run the offline self-lock check.
      await _offlineCheck();
    }
    // Status + location are best effort and must NOT drive the offline
    // self-lock: a /status 5xx on an otherwise-online device must never
    // trigger _offlineCheck and lock the phone.
    try {
      final owner = await bridge.isDeviceOwner();
      await api.reportStatus(t,
          locked: state.locked,
          deviceOwner: owner,
          sim: await bridge.reportSim(),
          applied: state.applied(enforced: owner),
          adminActive: owner || await bridge.isAdminActive(),
          permissions: await perms.grantMap());
      await _reportLocation(t);
    } catch (_) {/* best effort */}
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  // Upgraded phones (from builds that never asked) and phones where the
  // customer later switched a permission off are sent back to the permissions
  // step, so the financer keeps every control the customer agreed to.
  Future<void> _checkPerms() async {
    bool ok;
    try {
      ok = await perms.blockingGranted();
    } catch (_) {
      ok = true; /* cannot tell: do not trap the user */
    }
    if (mounted) setState(() => _missingPerms = !ok);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed && !_restoring) _checkPerms();
  }

  @override
  Widget build(BuildContext context) {
    if (_restoring)
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (state.released) return const ReleasedScreen();
    // First run: ask for every control permission before enrolment.
    if (state.token == null && (!_permsDone || _missingPerms)) {
      return PermissionsScreen(
          permissions: perms,
          onDone: () async {
            try {
              await const FlutterSecureStorage()
                  .write(key: 'perms_done', value: 'true');
            } catch (_) {/* best effort */}
            setState(() {
              _permsDone = true;
              _missingPerms = false;
            });
          });
    }
    if (state.token == null) {
      return EnrolScreen(
          initialBase: _base,
          onEnrolled: (base, t, msg, contact) async {
            try {
              await const FlutterSecureStorage()
                  .write(key: 'server_url', value: base);
            } catch (_) {/* best effort */}
            setState(() {
              _base = base;
              api = DeviceApi(base);
            });
            state.setSession(t, message: msg, contactNumber: contact);
            try {
              await bridge.startBackgroundService(base, t);
            } catch (_) {/* best effort */}
            await bridge.requestDeviceAdmin();
            _reportApps();
            _poll();
          });
    }
    if (state.locked) {
      return LockScreen(
          message: state.lockMessage,
          contact: state.contact,
          amountDue: state.amountDue,
          source: state.lockSource);
    }
    // Activated: the phone stays usable even if a permission is missing. The customer
    // grants anything they skipped from the Permissions tab (we never trap them).
    return StatusScreen(
        contact: state.contact,
        loan: state.loan,
        blockedCount: state.blockedPackages.length,
        cameraDisabled: state.cameraDisabled,
        restrictionCount: state.restrictions.length,
        updateAvailable: state.updateAvailable,
        updateVersion: state.updateVersion,
        onUpdate: _doSelfUpdate,
        onCheckUpdate: _checkUpdate,
        appVersion: appVersion,
        permissions: perms,
        missingPerms: _missingPerms,
        onPermsChanged: () {
          _checkPerms();
          _poll(); // report fresh grants to the console
        },
        loadAgreement: () => api.agreement(state.token!));
  }
}
