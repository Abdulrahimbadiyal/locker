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

class AppRoot extends StatefulWidget {
  const AppRoot({super.key});
  @override
  State<AppRoot> createState() => _AppRootState();
}

class _AppRootState extends State<AppRoot> {
  final state = AppState();
  DeviceApi api = DeviceApi(apiBase);
  final bridge = LockBridge();
  Timer? _timer;
  bool _restoring = true;
  String _base = apiBase;

  @override
  void initState() {
    super.initState();
    state.addListener(() => setState(() {}));
    bridge.setSmsCommandListener(_applyPendingSms);
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _poll());
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    try {
      final savedBase = await const FlutterSecureStorage().read(key: 'server_url');
      if (savedBase != null && savedBase.isNotEmpty) { _base = savedBase; api = DeviceApi(savedBase); }
    } catch (_) {/* storage unavailable: keep default base */}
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
      if (state.locked) { try { await bridge.lock(state.lockMessage); } catch (_) {} }
      await _syncState();
      _reportApps();
      _poll();
    }
  }

  // An SMS LOCK/UNLOCK was accepted natively (possibly with no network): mirror it here.
  Future<void> _applyPendingSms() async {
    try {
      final cmd = await bridge.takePendingSmsCommand();
      if (cmd == 'LOCK') {
        state.setLocked(true);
        try { await bridge.lock(state.lockMessage); } catch (_) {}
        await _persistLocked();
      } else if (cmd == 'UNLOCK') {
        state.setLocked(false);
        try { await bridge.unlock(); } catch (_) {}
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
      await const FlutterSecureStorage().write(key: 'locked', value: state.locked ? 'true' : 'false');
    } catch (_) {/* best effort */}
  }

  // Reconcile the device with the server's desired lock state. Idempotent, so the
  // lock survives restarts and missed commands.
  Future<void> _syncState() async {
    final t = state.token;
    if (t == null) return;
    try {
      final s = await api.getState(t);
      final desired = s['locked'] == true;
      final msg = s['lockMessage'];
      final contact = s['contact'];
      state.setSession(t,
          message: msg is String && msg.isNotEmpty ? msg : null,
          contactNumber: contact is String ? contact : null);
      state.setLocked(desired);
      try {
        if (desired) { await bridge.lock(state.lockMessage); } else { await bridge.unlock(); }
      } catch (_) {/* lock call failed (e.g. not device owner): still apply app policy */}
      await _persistLocked();
      try {
        final blocked = (s['blockedPackages'] as List?)?.cast<String>() ?? const <String>[];
        await bridge.applyAppPolicy(blocked, s['cameraDisabled'] == true);
      } catch (_) {/* best effort */}
    } catch (_) {/* offline: keep last state */}
  }

  Future<void> _poll() async {
    final t = state.token;
    if (t == null) return;
    await _applyPendingSms();
    try {
      final cmds = await api.fetchCommands(t);
      for (final c in cmds) {
        final detail = state.applyCommand(c);
        if (c.type == 'LOCK') { await bridge.lock(state.lockMessage); }
        if (c.type == 'UNLOCK') { await bridge.unlock(); }
        await api.ack(t, c.id, ok: true, detail: detail);
        await _persistLocked();
      }
      await _syncState();
      await api.reportStatus(t, locked: state.locked, deviceOwner: await bridge.isDeviceOwner());
    } catch (_) {/* offline: keep last state */}
  }

  @override
  void dispose() { _timer?.cancel(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    if (_restoring) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (state.token == null) return EnrolScreen(initialBase: _base, onEnrolled: (base, t, msg, contact) async {
      try { await const FlutterSecureStorage().write(key: 'server_url', value: base); } catch (_) {/* best effort */}
      setState(() { _base = base; api = DeviceApi(base); });
      state.setSession(t, message: msg, contactNumber: contact);
      _reportApps();
      _poll();
    });
    if (state.locked) return LockScreen(message: state.lockMessage, contact: state.contact);
    return StatusScreen(contact: state.contact);
  }
}
