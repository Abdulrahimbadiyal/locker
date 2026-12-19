import 'package:flutter/material.dart';
import 'permissions.dart';
import 'theme.dart';

const Map<String, IconData> _icons = {
  'notifications': Icons.notifications_active_outlined,
  'phone': Icons.phone_android_outlined,
  'location': Icons.location_on_outlined,
  'backgroundLocation': Icons.my_location_outlined,
  'sms': Icons.sms_outlined,
  'overlay': Icons.layers_outlined,
  'batteryUnrestricted': Icons.battery_charging_full_outlined,
  'deviceAdmin': Icons.admin_panel_settings_outlined,
};

/// The permission tiles + progress + "Allow all", with no Scaffold or Continue
/// button. Reused on the first-run screen and in the Permissions tab of an
/// already-activated phone, so the customer can grant anything they skipped.
class PermissionsPanel extends StatefulWidget {
  final Permissions? permissions; // injectable for tests
  final bool autoStart; // begin the system prompts automatically on first open
  final bool enrolled; // activated phone (tab) vs first run
  final VoidCallback? onChanged; // notified after each grant changes
  const PermissionsPanel(
      {super.key,
      this.permissions,
      this.autoStart = false,
      this.enrolled = false,
      this.onChanged});

  @override
  State<PermissionsPanel> createState() => _PermissionsPanelState();
}

class _PermissionsPanelState extends State<PermissionsPanel>
    with WidgetsBindingObserver {
  late final Permissions _perms = widget.permissions ?? Permissions();
  final Map<String, bool> _granted = {};
  bool _busy = false, _loaded = false, _autoRan = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh().then((_) {
      if (widget.autoStart && !_autoRan && !allDone && mounted) {
        _autoRan = true;
        grantAll();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed && !_busy) _refresh();
  }

  Future<void> _refresh() async {
    for (final s in permSteps) {
      _granted[s.key] = await _perms.isGranted(s.key);
    }
    if (mounted) setState(() => _loaded = true);
    widget.onChanged?.call();
  }

  Future<void> _request(String key) async {
    setState(() => _busy = true);
    final ok = await _perms.request(key);
    _granted[key] = ok || await _perms.isGranted(key);
    if (mounted) setState(() => _busy = false);
    widget.onChanged?.call();
  }

  Future<void> grantAll() async {
    setState(() => _busy = true);
    for (final s in permSteps) {
      if (_granted[s.key] == true) continue;
      await _perms.request(s.key);
      _granted[s.key] = await _perms.isGranted(s.key);
      if (mounted) setState(() {});
    }
    if (mounted) setState(() => _busy = false);
    widget.onChanged?.call();
  }

  int get grantedCount => permSteps.where((s) => _granted[s.key] == true).length;
  bool get allDone => grantedCount == permSteps.length;

  Widget _header() {
    final total = permSteps.length, n = grantedCount;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
            colors: [Brand.navy, Color(0xFF1B3358)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const IconBadge(Icons.shield_outlined, color: Colors.white, size: 44),
          const SizedBox(width: 12),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Eyebrow(widget.enrolled ? 'Permissions' : 'Permissions',
                    color: Colors.white70),
                const SizedBox(height: 4),
                Text('Allow Locker to protect this phone',
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 19,
                        fontWeight: FontWeight.w800)),
              ])),
        ]),
        const SizedBox(height: 12),
        const Text(
            'This phone is financed on EMI. You can allow these now or later — '
            'setup continues either way.',
            style:
                TextStyle(color: Colors.white70, fontSize: 13.5, height: 1.35)),
        const SizedBox(height: 14),
        ClipRRect(
            borderRadius: BorderRadius.circular(99),
            child: LinearProgressIndicator(
                key: const Key('perms_progress'),
                value: total == 0 ? 0 : n / total,
                minHeight: 8,
                backgroundColor: Colors.white24,
                color: Brand.green)),
        const SizedBox(height: 6),
        Text('$n of $total allowed',
            style: const TextStyle(
                color: Colors.white, fontWeight: FontWeight.w600)),
      ]),
    );
  }

  Widget _tile(PermStep s) {
    final ok = _granted[s.key] == true;
    return Card(
      key: Key('perm_${s.key}'),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 14, 10, 14),
        child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
          IconBadge(_icons[s.key] ?? Icons.lock_outline,
              color: ok ? Brand.green : Brand.blue),
          const SizedBox(width: 12),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Row(children: [
                  Flexible(
                      child: Text(s.title,
                          style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                              color: Brand.ink))),
                  if (!s.blocking)
                    const Padding(
                        padding: EdgeInsets.only(left: 6),
                        child: Text('optional',
                            style:
                                TextStyle(fontSize: 11, color: Brand.muted))),
                ]),
                const SizedBox(height: 3),
                Text(s.why,
                    style: const TextStyle(
                        fontSize: 13, color: Brand.muted, height: 1.3)),
              ])),
          const SizedBox(width: 8),
          ok
              ? const Pill('Allowed', color: Brand.green, icon: Icons.check)
              : TextButton(
                  key: Key('grant_${s.key}'),
                  onPressed: _busy ? null : () => _request(s.key),
                  child: const Text('Allow',
                      style: TextStyle(fontWeight: FontWeight.w700))),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded) return const Center(child: CircularProgressIndicator());
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      children: [
        _header(),
        for (final s in permSteps) _tile(s),
        const SizedBox(height: 8),
        if (!allDone)
          OutlinedButton.icon(
            key: const Key('grant_all'),
            onPressed: _busy ? null : grantAll,
            icon: _busy
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.done_all),
            label: Text(_busy
                ? 'Asking…'
                : 'Allow all (${permSteps.length - grantedCount} left)'),
          ),
      ],
    );
  }
}

/// First-run permissions step. Requests everything automatically, but the
/// customer can Continue to enrolment even if some are denied — those can be
/// granted later from the Permissions tab.
class PermissionsScreen extends StatelessWidget {
  final Permissions? permissions;
  final VoidCallback onDone;
  final bool autoStart;
  final bool enrolled;
  const PermissionsScreen(
      {super.key,
      required this.onDone,
      this.permissions,
      this.autoStart = true,
      this.enrolled = false});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(children: [
          Expanded(
              child: PermissionsPanel(
                  permissions: permissions,
                  autoStart: autoStart,
                  enrolled: enrolled)),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
            decoration: const BoxDecoration(
                color: Colors.white,
                border: Border(top: BorderSide(color: Brand.line))),
            child: FilledButton(
              key: const Key('perms_continue'),
              onPressed: onDone,
              child: const Text('Continue'),
            ),
          ),
        ]),
      ),
    );
  }
}
