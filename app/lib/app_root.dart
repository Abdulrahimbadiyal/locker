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
