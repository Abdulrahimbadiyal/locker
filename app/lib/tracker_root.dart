import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'config.dart';
import 'lock_bridge.dart';
import 'permissions.dart';
import 'theme.dart';

/// Safety Tracker: shares this phone's location with the store that set it up, and says so
/// at every step (consent screen, home screen and an always-visible notification). It has no
/// lock, app-blocking, SMS or device-admin features, and can be uninstalled like any app.
const List<PermStep> trackerPermSteps = [
  PermStep('location', 'Location', 'Find this phone if it is lost or stolen.'),
  PermStep('backgroundLocation', 'Location all the time',
      'Keep sharing when the app is closed. Choose "Allow all the time".',
      blocking: false),
  PermStep('notifications', 'Notifications',
      'Show that location sharing is on, and messages from your store.'),
  PermStep('phone', 'Phone', 'Notice when the SIM card is changed.',
      blocking: false),
  PermStep('batteryUnrestricted', 'Unrestricted battery',
      'Stop Android from pausing location sharing.',
      runtime: false, blocking: false),
];

/// What the store can do. Must match TRACKER_CONTROLS in server/src/services/loan.js.
const List<String> trackerSharing = [
  "See this phone's location, including when the app is closed",
  'See when the SIM card is changed',
  'Sound an alarm and send messages to this phone',
];

class TrackerRoot extends StatefulWidget {
  final DeviceApi? api; // test seam
  final Permissions? permissions; // test seam
  const TrackerRoot({super.key, this.api, this.permissions});
  @override
  State<TrackerRoot> createState() => _TrackerRootState();
}

class _TrackerRootState extends State<TrackerRoot> with WidgetsBindingObserver {
  static const _store = FlutterSecureStorage();
  final bridge = LockBridge();
  late final DeviceApi api = widget.api ?? DeviceApi(apiBase);
  late final Permissions perms = widget.permissions ?? Permissions(bridge);
  final code = TextEditingController(), name = TextEditingController();
  final Map<String, bool> granted = {};
  final Set<int> _shown = {};
  Timer? _timer;
  Map<String, dynamic>? preview;
  String? token, error;
  String sharedWith = '', contact = '', updateUrl = '';
  bool loading = true, busy = false, agreed = false, ended = false;
  bool sharing = true; // the store can switch location off for this phone
  bool _polling = false;
  DateTime? lastShared, _lastRing;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _timer = Timer.periodic(const Duration(seconds: 15), (_) => _poll());
    _restore();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    code.dispose();
    name.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed && !loading) _refreshPerms();
  }

  Future<void> _restore() async {
    try {
      token = await _store.read(key: 'device_token');
      sharedWith = await _store.read(key: 'shared_with') ?? '';
    } catch (_) {/* storage unavailable: show activation */}
    await _refreshPerms();
    if (!mounted) return;
    setState(() => loading = false);
    _poll();
  }

  Future<void> _refreshPerms() async {
    final before = granted['location'] == true;
    for (final s in trackerPermSteps) {
      granted[s.key] = await perms.isGranted(s.key);
    }
    // The background service cannot start until location is allowed.
    if (token != null && (!before || loading)) await _startService();
    if (mounted) setState(() {});
  }

  Future<void> _startService() =>
      bridge.startTracking(apiBase, token!, sharedWith);

  Future<void> _allow(PermStep s) async {
    await perms.request(s.key);
    await _refreshPerms();
  }

  Future<void> _run(Future<void> Function() f) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await f();
    } on ApiException catch (e) {
      error = switch (e.message) {
        'unknown key' =>
          'That activation code is not recognised. Check it with your store.',
        'key already used' => 'That activation code has already been used.',
        _ => e.message,
      };
    } catch (_) {
      error = 'Cannot reach the server. Check the internet connection.';
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> _checkCode() => _run(() async {
        final p = await api.enrolPreview(code.text.trim());
        if (p['serviceType'] != 'tracker') {
          throw ApiException(
              'This code is for an EMI phone. Install the Locker app and enter it there.');
        }
        preview = p;
      });

  Future<void> _activate() => _run(() async {
        final info = await bridge.deviceInfo();
        final who = name.text.trim();
        final r = await api.enrol(
            licenseKey: code.text.trim(),
            imei: (info['imei'] ?? '').toString(),
            model: (info['model'] ?? '').toString(),
            phoneNumber: '',
            customerName: who,
            signatureText: who);
        token = r['deviceToken'].toString();
        contact = (r['contactNumber'] ?? '').toString();
        sharedWith = (preview?['retailer'] ?? '').toString();
        try {
          await _store.write(key: 'device_token', value: token);
          await _store.write(key: 'shared_with', value: sharedWith);
        } catch (_) {/* best effort */}
        ended = false;
        await _startService();
        _poll();
      });

  Future<void> _end() async {
    await bridge.stopTracking();
    try {
      await _store.delete(key: 'device_token');
      await _store.delete(key: 'shared_with');
    } catch (_) {/* best effort */}
    if (!mounted) return;
    setState(() {
      token = null;
      preview = null;
      agreed = false;
      ended = true;
    });
  }

  // At most one alarm a minute, so the state flag and the command do not double up.
  Future<void> _ring() async {
    final now = DateTime.now();
    if (_lastRing != null && now.difference(_lastRing!).inSeconds < 60) return;
    _lastRing = now;
    await bridge.ringAlarm();
  }

  Future<void> _shareLocation(String t) async {
    if (!sharing) return;
    final loc = await bridge.readLocation();
    if (loc == null) return;
    await api.reportLocation(t, loc['lat']!, loc['lng']!, loc['accuracy']!);
    if (mounted) setState(() => lastShared = DateTime.now());
  }

  Future<void> _poll() async {
    final t = token;
    if (t == null || _polling) return;
    _polling = true;
    try {
      final s = await api.getState(t);
      if (s['contact'] is String) contact = s['contact'] as String;
      final c = s['controls'];
      sharing = !(c is Map && c['location'] == false);
      final u = s['clientUpdate'];
      final url = u is Map ? (u['url'] ?? '').toString() : '';
      updateUrl = u is Map &&
              u['versionCode'] is int &&
              (u['versionCode'] as int) > appVersionCode &&
              url.contains('tracker')
          ? url
          : '';
      for (final n in (s['pendingNotifications'] as List).whereType<Map>()) {
        final id = n['id'];
        if (id is! int || !_shown.add(id)) continue;
        await bridge.showNotification(
            (n['title'] ?? '').toString(), (n['body'] ?? '').toString());
        await api.ackNotification(t, id);
      }
      if (s['alarm'] == true) await _ring();
      for (final cmd in await api.fetchCommands(t)) {
        if (cmd.type == 'RELEASE') {
          await api.ack(t, cmd.id, ok: true, detail: 'released');
          await _end();
          return;
        }
        final known = const ['PING', 'ALARM', 'REMIND', 'SET_MESSAGE', 'UNLOCK']
            .contains(cmd.type);
        if (cmd.type == 'ALARM') await _ring();
        if (cmd.type == 'REMIND') {
          await bridge.showNotification(
              (cmd.payload['title'] ?? 'Message from your store').toString(),
              (cmd.payload['body'] ?? '').toString());
        }
        await api.ack(t, cmd.id,
            ok: known, detail: known ? 'done' : 'not supported by Safety Tracker');
      }
      await api.reportStatus(t,
          locked: false,
          deviceOwner: false,
          sim: await bridge.reportSim(),
          adminActive: false,
          permissions: await perms.grantMap());
      await _shareLocation(t);
    } catch (_) {
      /* offline: the next poll tries again */
    } finally {
      _polling = false;
      if (mounted) setState(() {});
    }
  }

  // ---- UI ----
  Widget _card(String title, IconData icon, List<Widget> children) => Card(
      child: Padding(
          padding: const EdgeInsets.all(16),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(icon, color: Brand.green),
              const SizedBox(width: 10),
              Expanded(
                  child: Text(title,
                      style: const TextStyle(
                          fontSize: 16, fontWeight: FontWeight.w800))),
            ]),
            const SizedBox(height: 10),
            ...children,
          ])));

  Widget _sharingList() => _card(
      'What is shared with ${sharedWith.isNotEmpty ? sharedWith : (preview?['retailer'] ?? 'your store')}',
      Icons.visibility_outlined,
      [
        for (final s in trackerSharing)
          Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Text('•  $s')),
        const SizedBox(height: 6),
        const Text(
            'It cannot lock this phone, read your messages or see your apps. A notification shows while sharing is on. To stop sharing, uninstall Safety Tracker.',
            style: TextStyle(color: Brand.muted)),
      ]);

  Widget _permissions() =>
      _card('Permissions', Icons.verified_user_outlined, [
        for (final s in trackerPermSteps)
          ListTile(
              key: Key('perm_${s.key}'),
              contentPadding: EdgeInsets.zero,
              title: Text(s.blocking ? s.title : '${s.title} (optional)'),
              subtitle: Text(s.why),
              trailing: granted[s.key] == true
                  ? const Icon(Icons.check_circle, color: Brand.green)
                  : TextButton(
                      onPressed: () => _allow(s), child: const Text('Allow'))),
      ]);

  List<Widget> _activation() => [
        if (ended)
          _card('Sharing has ended', Icons.location_off_outlined, const [
            Text(
                'Your store released this phone. You can uninstall Safety Tracker.')
          ]),
        if (preview == null) ...[
          const Text('Set up Safety Tracker',
              style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          const Text(
              "This app shares this phone's location with your store, so it can be found if it is lost or stolen."),
          const SizedBox(height: 16),
          TextField(
              key: const Key('code'),
              controller: code,
              autocorrect: false,
              textCapitalization: TextCapitalization.characters,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                  labelText: 'Activation code', hintText: 'LK-XXXXXXXXXX')),
          const SizedBox(height: 16),
          FilledButton(
              key: const Key('continue'),
              onPressed: busy || code.text.trim().isEmpty ? null : _checkCode,
              child: Text(busy ? 'Checking…' : 'Continue')),
        ] else ...[
          _sharingList(),
          _permissions(),
          TextField(
              key: const Key('name'),
              controller: name,
              textCapitalization: TextCapitalization.words,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(labelText: 'Your full name')),
          CheckboxListTile(
              key: const Key('agree'),
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: agreed,
              onChanged: (v) => setState(() => agreed = v ?? false),
              title: Text(
                  "I use this phone, and I agree to share its location with ${preview!['retailer']}.")),
          if (granted['location'] != true)
            const Text('Allow Location above to turn on sharing.',
                style: TextStyle(color: Brand.muted)),
          FilledButton(
              key: const Key('activate'),
              onPressed: !busy &&
                      agreed &&
                      name.text.trim().isNotEmpty &&
                      granted['location'] == true
                  ? _activate
                  : null,
              child: Text(busy ? 'Turning on…' : 'Agree and turn on')),
          TextButton(
              onPressed: busy ? null : () => setState(() => preview = null),
              child: const Text('Back')),
        ],
        if (error != null)
          Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(error!,
                  key: const Key('error'),
                  style: const TextStyle(color: Brand.red))),
      ];

  List<Widget> _home() {
    final on = sharing && granted['location'] == true;
    final at = lastShared;
    return [
      _card(on ? 'Location sharing is on' : 'Location sharing is off',
          on ? Icons.my_location : Icons.location_off_outlined, [
        Text(!sharing
            ? 'Your store has turned off location for this phone.'
            : !on
                ? 'Allow Location below so this phone can be found.'
                : at == null
                    ? 'Waiting for the first position.'
                    : 'Last shared at ${TimeOfDay.fromDateTime(at).format(context)}.'),
      ]),
      if (updateUrl.isNotEmpty)
        _card('Update available', Icons.system_update, [
          FilledButton(
              onPressed: () => bridge.installApk(updateUrl),
              child: const Text('Update now'))
        ]),
      _sharingList(),
      _permissions(),
      if (contact.isNotEmpty)
        Center(
            child: Text('Support: $contact',
                style: const TextStyle(color: Brand.muted))),
      const SizedBox(height: 8),
      const Center(
          child: Text('Version $appVersion',
              style: TextStyle(color: Brand.muted, fontSize: 12))),
    ];
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Row(children: [
        Icon(Icons.location_on, color: Brand.green),
        SizedBox(width: 8),
        Text('Safety Tracker')
      ])),
      body: SafeArea(
          child: loading
              ? const Center(child: CircularProgressIndicator())
              : ListView(
                  padding: const EdgeInsets.all(20),
                  children: token == null ? _activation() : _home())));
}
