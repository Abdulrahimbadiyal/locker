import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';

class ReportsScreen extends StatefulWidget {
  final AdminApi api;
  const ReportsScreen({super.key, required this.api});
  @override
  State<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends State<ReportsScreen> {
  Map<String, dynamic>? _s;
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
      _s = await widget.api.reportsSummary();
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Reports')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : RefreshIndicator(
              onRefresh: _load,
              child: GridView.count(
                padding: const EdgeInsets.all(16),
                crossAxisCount: 2,
                childAspectRatio: 1.6,
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                children: [
                  _tile('Devices', '${_s!['total'] ?? 0}', Icons.smartphone),
                  _tile(
                    'Locked',
                    '${_s!['locked'] ?? 0}',
                    Icons.lock,
                    color: Colors.red,
                  ),
                  _tile(
                    'Online',
                    '${_s!['online'] ?? 0}',
                    Icons.wifi,
                    color: Colors.green,
                  ),
                  _tile(
                    'Overdue',
                    '${_s!['overdue'] ?? 0}',
                    Icons.warning,
                    color: Colors.orange,
                  ),
                  _tile(
                    'Outstanding',
                    rupees(_s!['outstandingBalance']),
                    Icons.account_balance_wallet,
                  ),
                  _tile(
                    'Collections',
                    rupees(_s!['collections']),
                    Icons.payments,
                    color: Colors.green,
                  ),
                ],
              ),
            ),
    );
  }

  Widget _tile(String label, String value, IconData icon, {Color? color}) =>
      Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, color: color),
              const Spacer(),
              Text(
                value,
                style: const TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.bold,
                ),
              ),
              Text(label, style: const TextStyle(color: Colors.grey)),
            ],
          ),
        ),
      );
}
