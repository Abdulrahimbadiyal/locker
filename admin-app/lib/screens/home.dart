import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../config.dart';
import 'devices.dart';
import 'customers.dart';
import 'stores.dart';
import 'team.dart';
import 'new_account.dart';
import 'reports.dart';
import '../theme.dart';

class HomeScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  final Future<void> Function() onLogout;
  const HomeScreen({
    super.key,
    required this.api,
    required this.me,
    required this.onLogout,
  });
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  Map<String, dynamic>? _update;

  @override
  void initState() {
    super.initState();
    _checkUpdate();
  }

  Future<void> _checkUpdate() async {
    try {
      final v = await widget.api.appVersions();
      final a = v['admin'];
      if (a is Map &&
          a['versionCode'] is int &&
          (a['versionCode'] as int) > appVersionCode) {
        if (mounted) setState(() => _update = Map<String, dynamic>.from(a));
      }
    } catch (_) {/* offline or not reachable — no banner */}
  }

  Future<void> _getUpdate() async {
    final url = _update?['url']?.toString();
    if (url == null || url.isEmpty) return;
    try {
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not open the download link')));
    }
  }

  List<String> get _caps =>
      (widget.me['capabilities'] as List?)?.map((e) => e.toString()).toList() ??
      const [];
  bool _can(String c) => _caps.contains(c);
  bool get _canTeam => _can('manage_admins');
  bool get _isSuper => widget.me['role'] == 'super';
  bool get _canCreate => _can('create_device') && _can('create_plan');

  late final List<_TabDef> _tabs = [
    _TabDef(
      'Devices',
      Icons.smartphone,
      (key) => DevicesScreen(key: key, api: widget.api, me: widget.me),
    ),
    _TabDef(
      'Customers',
      Icons.people,
      (key) => CustomersScreen(key: key, api: widget.api, me: widget.me),
    ),
    if (_isSuper)
      _TabDef(
        'Stores',
        Icons.storefront,
        (key) => StoresScreen(key: key, api: widget.api, me: widget.me),
      ),
    if (_canTeam)
      _TabDef(
        'Team',
        Icons.badge,
        (key) => TeamScreen(key: key, api: widget.api, me: widget.me),
      ),
  ];

  Future<void> _newAccount() async {
    final created = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => NewAccountScreen(api: widget.api, me: widget.me),
      ),
    );
    if (created == true && mounted) setState(() {}); // refresh tabs
  }

  @override
  Widget build(BuildContext context) {
    final name = (widget.me['name'] ?? widget.me['email'] ?? 'Admin')
        .toString();
    final role = (widget.me['role'] ?? '').toString();
    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const IconBadge(Icons.lock_outline, size: 34),
            const SizedBox(width: 10),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_tabs[_tab].label),
                Text(
                  '$name · ${role == 'super' ? 'Super admin' : role}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: Brand.muted,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ],
        ),
        actions: [
          PopupMenuButton<String>(
            icon: CircleAvatar(
              radius: 16,
              backgroundColor: Brand.blue.withValues(alpha: 0.12),
              child: Text(
                name.isEmpty ? '?' : name[0].toUpperCase(),
                style: const TextStyle(
                  color: Brand.blue,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            onSelected: (v) {
              if (v == 'logout') widget.onLogout();
              if (v == 'reports') {
                Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => ReportsScreen(api: widget.api),
                  ),
                );
              }
            },
            itemBuilder: (_) => [
              PopupMenuItem(enabled: false, child: Text('$name  ($role)')),
              const PopupMenuDivider(),
              if (_can('view_reports'))
                const PopupMenuItem(value: 'reports', child: Text('Reports')),
              const PopupMenuItem(value: 'logout', child: Text('Sign out')),
            ],
          ),
        ],
      ),
      body: Column(
        children: [
          if (_update != null)
            Material(
              color: Brand.blue.withValues(alpha: 0.12),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                child: Row(children: [
                  const Icon(Icons.system_update, color: Brand.blue, size: 20),
                  const SizedBox(width: 8),
                  Expanded(
                      child: Text(
                          'Admin app update available${(_update!['versionName'] ?? '').toString().isNotEmpty ? ' (v${_update!['versionName']})' : ''}',
                          style:
                              const TextStyle(fontWeight: FontWeight.w600))),
                  TextButton(
                      onPressed: _getUpdate, child: const Text('Download')),
                  IconButton(
                      visualDensity: VisualDensity.compact,
                      onPressed: () => setState(() => _update = null),
                      icon: const Icon(Icons.close, size: 18)),
                ]),
              ),
            ),
          Expanded(
            child: IndexedStack(
              index: _tab,
              children: [
                for (var i = 0; i < _tabs.length; i++)
                  _tabs[i].build(ValueKey('tab$i')),
              ],
            ),
          ),
        ],
      ),
      floatingActionButton: (_canCreate && _tab < 2)
          ? FloatingActionButton.extended(
              onPressed: _newAccount,
              icon: const Icon(Icons.add),
              label: const Text('New account'),
            )
          : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          for (final t in _tabs)
            NavigationDestination(icon: Icon(t.icon), label: t.label),
        ],
      ),
    );
  }
}

class _TabDef {
  final String label;
  final IconData icon;
  final Widget Function(Key key) build;
  _TabDef(this.label, this.icon, this.build);
}
