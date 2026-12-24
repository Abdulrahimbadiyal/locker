import 'package:flutter/material.dart';

import '../api.dart';

/// Platform-admin (super) overview: every store with its customer/device/staff
/// counts, expandable to show that store's admins and team. Read-only; stores
/// and store admins are created from the Team screen.
class StoresScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  const StoresScreen({super.key, required this.api, required this.me});
  @override
  State<StoresScreen> createState() => _StoresScreenState();
}

class _StoresScreenState extends State<StoresScreen> {
  List<Map<String, dynamic>> _stores = [];
  List<Map<String, dynamic>> _devices = [];
  List<Map<String, dynamic>> _admins = [];
  bool _loading = true;
  String? _error;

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
      final results = await Future.wait([
        widget.api.retailers(),
        widget.api.devices(),
        widget.api.admins(),
      ]);
      _stores = results[0];
      _devices = results[1];
      _admins = results[2];
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) return Center(child: Text(_error!));
    if (_stores.isEmpty) {
      return const Center(
        child: Text('No stores yet. Add one from the Team tab.'),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(12),
        children: [for (final s in _stores) _storeCard(s)],
      ),
    );
  }

  Widget _storeCard(Map<String, dynamic> s) {
    final id = s['id'];
    final devs = _devices.where((d) => d['retailer_id'] == id).toList();
    final emi = devs.where((d) => d['service_type'] != 'tracker').length;
    final tracker = devs.where((d) => d['service_type'] == 'tracker').length;
    final locked = devs.where((d) => d['locked'] == true).length;
    final team = _admins.where((a) => a['retailerId'] == id).toList();
    return Card(
      child: ExpansionTile(
        leading: const Icon(Icons.storefront, color: Colors.indigo),
        title: Text(
          s['name']?.toString() ?? 'Store #$id',
          style: const TextStyle(fontWeight: FontWeight.bold),
        ),
        subtitle: Text(
          '${devs.length} devices · $emi EMI · $tracker tracker · $locked locked',
        ),
        childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              s['phone'] != null ? 'Phone: ${s['phone']}' : 'No store phone',
              style: const TextStyle(color: Colors.black54, fontSize: 12.5),
            ),
          ),
          const SizedBox(height: 8),
          const Align(
            alignment: Alignment.centerLeft,
            child: Text('Store logins',
                style: TextStyle(fontWeight: FontWeight.w600)),
          ),
          if (team.isEmpty)
            const Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: EdgeInsets.only(top: 4),
                child: Text('No store admin yet — add one from the Team tab.',
                    style: TextStyle(color: Colors.redAccent, fontSize: 12.5)),
              ),
            ),
          for (final a in team)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon(
                a['role'] == 'retailer' ? Icons.store : Icons.person,
                size: 20,
              ),
              title: Text('${a['name'] ?? a['email']}'),
              subtitle: Text('${a['email']} · ${a['role']}'),
            ),
        ],
      ),
    );
  }
}
