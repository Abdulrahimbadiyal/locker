import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../money.dart';
import 'app_policy.dart';

class DeviceDetailScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  final int deviceId;
  const DeviceDetailScreen({
    super.key,
    required this.api,
    required this.me,
    required this.deviceId,
  });
  @override
  State<DeviceDetailScreen> createState() => _DeviceDetailScreenState();
}

class _DeviceDetailScreenState extends State<DeviceDetailScreen> {
  Map<String, dynamic>? _d;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  List<String> get _caps =>
      (widget.me['capabilities'] as List?)?.map((e) => e.toString()).toList() ??
      const [];
  bool _can(String c) => _caps.contains(c);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final all = await widget.api.devices();
      _d = all.firstWhere((x) => x['id'] == widget.deviceId, orElse: () => {});
      if (_d!.isEmpty) _error = 'device not found';
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _do(Future<void> Function() action, String ok) async {
    setState(() => _busy = true);
    try {
      await action();
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ok)));
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // Format a coordinate robustly: values can arrive as num or String from JSON.
  // Parse, then show a fixed 5 decimals so the display is clean and aligned.
  static String _coord(dynamic v) {
    if (v == null) return '—';
    final d = v is num ? v.toDouble() : double.tryParse(v.toString());
    return d == null ? v.toString() : d.toStringAsFixed(5);
  }

  // Open the device's last location in Google Maps (or the system map handler).
  Future<void> _openMaps(dynamic lat, dynamic lng) async {
    if (lat == null || lng == null) return;
    final uri = Uri.parse('https://www.google.com/maps/search/?api=1&query=$lat,$lng');
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Could not open Maps')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_d?['customerName']?.toString() ?? 'Device')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : _body(_d!),
    );
  }

  Widget _body(Map<String, dynamic> d) {
    final locked = d['locked'] == true;
    final released = d['released'] == true;
    final loan = d['loan'] as Map<String, dynamic>?;
    final perms = d['permissions'] as Map<String, dynamic>?;
    final applied = d['applied'] as Map<String, dynamic>?;
    final loc = d['lastLocation'] as Map<String, dynamic>?;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Honest status: without Device Owner, NOTHING is actually enforced on the
          // phone — lock, app-block and restrictions silently do nothing. Make that loud
          // so the admin isn't fooled by "applied" that never took effect.
          if (!released && d['deviceOwner'] != true)
            Card(
              color: const Color(0xFFFFEBEE),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.warning_amber_rounded,
                        color: Colors.red),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: const [
                          Text('Not provisioned as Device Owner',
                              style: TextStyle(
                                  fontWeight: FontWeight.bold,
                                  color: Colors.red)),
                          SizedBox(height: 4),
                          Text(
                            'Lock, app blocking and restrictions will NOT take '
                            'effect on this phone. Commands may show "applied" '
                            'but nothing happens. Device Owner must be set at '
                            'setup via QR provisioning on a reset phone, or ADB '
                            '(dpm set-device-owner). It cannot be granted later '
                            'on a normal install.',
                            style: TextStyle(fontSize: 12.5),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          // Status card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        released
                            ? Icons.link_off
                            : (locked ? Icons.lock : Icons.lock_open),
                        color: released
                            ? Colors.grey
                            : (locked ? Colors.red : Colors.green),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        released
                            ? 'Released'
                            : (locked ? 'Locked' : 'Unlocked'),
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 18,
                        ),
                      ),
                      const Spacer(),
                      _chip(
                        d['online'] == true ? 'online' : 'offline',
                        d['online'] == true ? Colors.green : Colors.grey,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  _kv(
                    'Service',
                    d['service_type'] == 'tracker'
                        ? 'Phone Tracker'
                        : 'EMI Controller',
                  ),
                  _kv('Model', d['model']),
                  _kv('IMEI', d['imei']),
                  _kv('Reported IMEI', d['reported_imei']),
                  _kv('App version', d['appVersion']),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      if (d['deviceOwner'] == true)
                        _chip('Device Owner', Colors.blue),
                      if (d['adminActive'] == true)
                        _chip('Device Admin', Colors.blue),
                      if (d['uninstallProtected'] == true)
                        _chip('Uninstall blocked', Colors.teal),
                      if (d['acknowledged'] == true)
                        _chip('Loan acknowledged', Colors.green),
                    ],
                  ),
                ],
              ),
            ),
          ),
          // Loan card
          if (loan != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Loan',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 6),
                    _kv('Outstanding', rupees(loan['outstanding'])),
                    _kv('Overdue', rupees(loan['overdueAmount'])),
                    _kv(
                      'EMIs paid',
                      '${loan['paidCount'] ?? 0} / ${loan['months'] ?? 0}',
                    ),
                    _kv('Next due', loan['nextDue']),
                  ],
                ),
              ),
            ),
          // Permissions reported by the phone
          if (perms != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Permissions on the phone',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final k in const [
                          'notifications',
                          'location',
                          'backgroundLocation',
                          'phone',
                          'sms',
                          'overlay',
                          'batteryUnrestricted',
                          'deviceAdmin',
                          'deviceOwner',
                        ])
                          _chip(
                            k,
                            perms[k] == true ? Colors.green : Colors.grey,
                            filled: perms[k] == true,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          // Enforced controls
          if (applied != null &&
              (applied['blockedPackages'] is List ||
                  applied['restrictions'] is List))
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Enforced now',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                    _kv(
                      'Blocked apps',
                      (applied['blockedPackages'] as List?)?.length
                              .toString() ??
                          '0',
                    ),
                    _kv(
                      'Camera disabled',
                      applied['cameraDisabled'] == true ? 'yes' : 'no',
                    ),
                    _kv(
                      'Restrictions',
                      (applied['restrictions'] as List?)?.length.toString() ??
                          '0',
                    ),
                  ],
                ),
              ),
            ),
          if (loc != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: const [
                        Icon(Icons.location_on, color: Colors.red),
                        SizedBox(width: 8),
                        Text('Last location',
                            style: TextStyle(fontWeight: FontWeight.bold)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    // Full width so the coordinates never wrap one character per line.
                    _kv('Latitude', _coord(loc['lat'])),
                    _kv('Longitude', _coord(loc['lng'])),
                    _kv('When', loc['at']?.toString() ?? ''),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        icon: const Icon(Icons.map, size: 18),
                        label: const Text('Open in Maps'),
                        onPressed: () => _openMaps(loc['lat'], loc['lng']),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: 8),
          // Controls
          if (!released) ...[
            Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _do(
                            () => locked
                                ? widget.api.unlock(widget.deviceId)
                                : widget.api.lock(widget.deviceId),
                            locked ? 'Unlock sent' : 'Lock sent',
                          ),
                    icon: Icon(locked ? Icons.lock_open : Icons.lock),
                    style: FilledButton.styleFrom(
                      backgroundColor: locked ? Colors.green : Colors.red,
                    ),
                    label: Text(locked ? 'Unlock' : 'Lock'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _action(Icons.notifications, 'Remind', _remind),
                _action(Icons.message, 'Lock message', _lockMessage),
                _action(
                  Icons.volume_up,
                  'Alarm',
                  () => _do(
                    () => widget.api.alarm(widget.deviceId),
                    'Alarm sent',
                  ),
                ),
                _action(
                  Icons.my_location,
                  'Locate',
                  () => _do(
                    () => widget.api.locate(widget.deviceId),
                    'Locate requested',
                  ),
                ),
                if (_can('set_app_policy'))
                  _action(Icons.apps, 'Apps / camera', _appPolicy),
                if (_can('set_restrictions'))
                  _action(Icons.block, 'Restrictions', _restrictions),
                if (_can('create_device'))
                  _action(Icons.tune, 'Controls', _controls),
              ],
            ),
            const SizedBox(height: 16),
            if (_can('release_device'))
              OutlinedButton.icon(
                onPressed: _busy ? null : _release,
                icon: const Icon(Icons.link_off, color: Colors.red),
                label: const Text(
                  'Release (remove lock app)',
                  style: TextStyle(color: Colors.red),
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _action(IconData i, String label, VoidCallback onTap) =>
      OutlinedButton.icon(
        onPressed: _busy ? null : onTap,
        icon: Icon(i, size: 18),
        label: Text(label),
      );

  Future<void> _remind() async {
    final text = await _prompt(
      'Send a notification',
      'Message',
      initial: 'Your EMI is due. Please pay to avoid a lock.',
    );
    if (text != null && text.trim().isNotEmpty) {
      _do(
        () => widget.api.remind(widget.deviceId, body: text),
        'Notification sent',
      );
    }
  }

  // Sets the message (and contact) shown on the phone's lock screen.
  Future<void> _lockMessage() async {
    final res = await showDialog<List<String>>(
      context: context,
      builder: (ctx) {
        final msg = TextEditingController(
          text: _d?['lock_message']?.toString() ?? '',
        );
        final contact = TextEditingController(
          text: _d?['contact_number']?.toString() ?? '',
        );
        return AlertDialog(
          title: const Text('Lock-screen message'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: msg,
                decoration: const InputDecoration(labelText: 'Message'),
                maxLines: 3,
              ),
              TextField(
                controller: contact,
                decoration: const InputDecoration(
                  labelText: 'Contact number (optional)',
                ),
                keyboardType: TextInputType.phone,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, [msg.text, contact.text]),
              child: const Text('Save'),
            ),
          ],
        );
      },
    );
    if (res != null && res[0].trim().isNotEmpty) {
      _do(
        () => widget.api.setLockMessage(
          widget.deviceId,
          lockMessage: res[0].trim(),
          contactNumber: res[1].trim().isEmpty ? null : res[1].trim(),
        ),
        'Lock message set',
      );
    }
  }

  Future<void> _appPolicy() async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) =>
            AppPolicyScreen(api: widget.api, deviceId: widget.deviceId),
      ),
    );
    _load();
  }

  // Which controls this device may use. Turning one off stops the client from enforcing
  // it (and the matching admin action is refused), without removing the device.
  Future<void> _controls() async {
    const defs = {
      'lock': 'Remote lock / unlock',
      'apps': 'Block apps',
      'camera': 'Disable camera',
      'location': 'Location tracking',
    };
    final cur = (_d?['controls'] is Map)
        ? Map<String, dynamic>.from(_d!['controls'] as Map)
        : <String, dynamic>{};
    final state = {for (final k in defs.keys) k: cur[k] != false};
    final saved = await showDialog<Map<String, bool>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Device controls'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final e in defs.entries)
                  SwitchListTile(
                    dense: true,
                    title: Text(e.value),
                    value: state[e.key]!,
                    onChanged: (v) => setD(() => state[e.key] = v),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, state),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (saved != null)
      _do(
        () => widget.api.setControls(widget.deviceId, saved),
        'Controls updated',
      );
  }

  Future<void> _restrictions() async {
    Map<String, dynamic> cur;
    try {
      cur = await widget.api.restrictions(widget.deviceId);
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
      return;
    }
    const keys = {
      'wifiConfig': 'Block Wi-Fi config',
      'usbTransfer': 'Block USB transfer',
      'appInstall': 'Block app install',
      'uninstall': 'Block uninstall',
      'factoryReset': 'Block factory reset',
      'safeBoot': 'Block safe boot',
      'devOptions': 'Block developer options',
    };
    if (!mounted) return;
    final state = {for (final k in keys.keys) k: cur[k] == true};
    final saved = await showDialog<Map<String, bool>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Restrictions'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final e in keys.entries)
                  SwitchListTile(
                    dense: true,
                    title: Text(e.value),
                    value: state[e.key]!,
                    onChanged: (v) => setD(() => state[e.key] = v),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, state),
              child: const Text('Apply'),
            ),
          ],
        ),
      ),
    );
    if (saved != null)
      _do(
        () => widget.api.setRestrictions(widget.deviceId, saved),
        'Restrictions applied',
      );
  }

  Future<void> _release() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Release this phone?'),
        content: const Text(
          'This lifts every control and lets the customer uninstall the lock app. '
          'Only do this when the loan is fully settled. This cannot be undone remotely.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Release'),
          ),
        ],
      ),
    );
    if (ok == true)
      _do(() => widget.api.release(widget.deviceId), 'Release queued');
  }

  Future<String?> _prompt(
    String title,
    String label, {
    String initial = '',
  }) async {
    final c = TextEditingController(text: initial);
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: c,
          maxLines: 3,
          decoration: InputDecoration(labelText: label),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, c.text),
            child: const Text('Send'),
          ),
        ],
      ),
    );
  }

  Widget _kv(String k, Object? v) {
    if (v == null || v.toString().isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 130,
            child: Text(k, style: const TextStyle(color: Colors.grey)),
          ),
          Expanded(child: Text(v.toString())),
        ],
      ),
    );
  }

  Widget _chip(String label, Color c, {bool filled = true}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: filled ? c.withValues(alpha: 0.15) : null,
      border: Border.all(color: c),
      borderRadius: BorderRadius.circular(20),
    ),
    child: Text(label, style: TextStyle(fontSize: 12, color: c)),
  );
}
