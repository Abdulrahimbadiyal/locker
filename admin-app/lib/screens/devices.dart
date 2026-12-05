import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';
import 'device_detail.dart';

class DevicesScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  const DevicesScreen({super.key, required this.api, required this.me});
  @override
  State<DevicesScreen> createState() => _DevicesScreenState();
}

class _DevicesScreenState extends State<DevicesScreen> {
  List<Map<String, dynamic>> _all = [];
  bool _loading = true;
  String? _error;
  String _filter = 'all';
  String _q = '';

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
      _all = await widget.api.devices();
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  List<Map<String, dynamic>> get _rows {
    final q = _q.toLowerCase();
    return _all.where((d) {
      final match =
          q.isEmpty ||
          (d['model'] ?? '').toString().toLowerCase().contains(q) ||
          (d['customerName'] ?? '').toString().toLowerCase().contains(q) ||
          (d['imei'] ?? '').toString().contains(q);
      final f = switch (_filter) {
        'locked' => d['locked'] == true,
        'unlocked' => d['locked'] != true && d['released'] != true,
        'online' => d['online'] == true,
        'offline' => d['online'] != true,
        'released' => d['released'] == true,
        _ => true,
      };
      return match && f;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return _ErrorView(message: _error!, onRetry: _load);
    }
    final rows = _rows;
    return RefreshIndicator(
      onRefresh: _load,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: TextField(
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search model, customer, IMEI',
                isDense: true,
                border: OutlineInputBorder(),
              ),
              onChanged: (v) => setState(() => _q = v),
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(
              children: [
                for (final f in const [
                  'all',
                  'locked',
                  'unlocked',
                  'online',
                  'offline',
                  'released',
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(f[0].toUpperCase() + f.substring(1)),
                      selected: _filter == f,
                      onSelected: (_) => setState(() => _filter = f),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: rows.isEmpty
                ? ListView(
                    children: const [
                      Padding(
                        padding: EdgeInsets.all(40),
                        child: Center(child: Text('No devices')),
                      ),
                    ],
                  )
                : ListView.separated(
                    itemCount: rows.length,
                    separatorBuilder: (_, _) => const Divider(height: 1),
                    itemBuilder: (context, i) => _tile(rows[i]),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _tile(Map<String, dynamic> d) {
    final locked = d['locked'] == true;
    final released = d['released'] == true;
    final online = d['online'] == true;
    final loan = d['loan'] as Map<String, dynamic>?;
    final overdue = loan != null ? (loan['overdueAmount'] as num?) ?? 0 : 0;
    return ListTile(
      leading: CircleAvatar(
        backgroundColor: released
            ? Colors.grey
            : locked
            ? Colors.red.shade100
            : Colors.green.shade100,
        child: Icon(
          released ? Icons.link_off : (locked ? Icons.lock : Icons.lock_open),
          color: released ? Colors.white : (locked ? Colors.red : Colors.green),
        ),
      ),
      title: Text('${d['customerName'] ?? '—'}  ·  ${d['model'] ?? 'Phone'}'),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'IMEI ${d['imei'] ?? '—'}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          Row(
            children: [
              _dot(online ? Colors.green : Colors.grey),
              Text(online ? ' online' : ' offline'),
              const SizedBox(width: 10),
              if (d['deviceOwner'] == true)
                const Text('• owner ', style: TextStyle(fontSize: 12)),
              if (overdue > 0)
                Text(
                  '• overdue ${rupees(overdue)}',
                  style: const TextStyle(fontSize: 12, color: Colors.red),
                ),
            ],
          ),
        ],
      ),
      isThreeLine: true,
      trailing: Text(
        released ? 'released' : (locked ? 'LOCKED' : 'unlocked'),
        style: TextStyle(
          fontWeight: FontWeight.w600,
          color: locked ? Colors.red : null,
        ),
      ),
      onTap: () async {
        await Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => DeviceDetailScreen(
              api: widget.api,
              me: widget.me,
              deviceId: d['id'] as int,
            ),
          ),
        );
        _load();
      },
    );
  }

  Widget _dot(Color c) => Container(
    width: 8,
    height: 8,
    decoration: BoxDecoration(color: c, shape: BoxShape.circle),
  );
}

class _ErrorView extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  const _ErrorView({required this.message, required this.onRetry});
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.error_outline, size: 40),
          const SizedBox(height: 8),
          Text(message, textAlign: TextAlign.center),
          const SizedBox(height: 12),
          FilledButton(onPressed: onRetry, child: const Text('Retry')),
        ],
      ),
    ),
  );
}
