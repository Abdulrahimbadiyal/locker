import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';

class CustomerDetailScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  final int customerId;
  const CustomerDetailScreen({
    super.key,
    required this.api,
    required this.me,
    required this.customerId,
  });
  @override
  State<CustomerDetailScreen> createState() => _CustomerDetailScreenState();
}

class _CustomerDetailScreenState extends State<CustomerDetailScreen> {
  Map<String, dynamic>? _c;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  bool _can(String c) =>
      ((widget.me['capabilities'] as List?)
                  ?.map((e) => e.toString())
                  .toList() ??
              const [])
          .contains(c);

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
      _c = await widget.api.customer(widget.customerId);
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _togglePaid(Map<String, dynamic> inst) async {
    final paid = inst['paidAt'] != null;
    setState(() => _busy = true);
    try {
      if (paid) {
        await widget.api.unpayInstalment(inst['id'] as int);
      } else {
        await widget.api.payInstalment(inst['id'] as int);
      }
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _viewKyc() async {
    try {
      final k = await widget.api.customerKyc(widget.customerId);
      if (!mounted) return;
      showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('KYC'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('PAN: ${k['pan'] ?? '—'}'),
              const SizedBox(height: 6),
              Text('Aadhaar: ${k['aadhaar'] ?? '—'}'),
              const SizedBox(height: 10),
              const Text(
                'This view is recorded in the audit log.',
                style: TextStyle(fontSize: 12, color: Colors.grey),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_c?['name']?.toString() ?? 'Customer'),
        actions: [
          if (_can('view_kyc'))
            IconButton(
              tooltip: 'View KYC',
              onPressed: _viewKyc,
              icon: const Icon(Icons.badge),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : _body(_c!),
    );
  }

  Widget _body(Map<String, dynamic> c) {
    final totals = c['totals'] as Map<String, dynamic>? ?? {};
    final devices = (c['devices'] as List?) ?? [];
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _kv('Phone', c['phone']),
                  _kv('Store', c['retailerName']),
                  _kv('PAN', c['pan']),
                  _kv('Aadhaar', c['aadhaar']),
                  _kv('Status', c['status']),
                ],
              ),
            ),
          ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Loan totals',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 6),
                  _kv('Amount taken', rupees(totals['loanAmount'])),
                  _kv('Advance paid', rupees(totals['advancePaid'])),
                  _kv('Processing fees', rupees(totals['processingFees'])),
                  _kv('Interest', rupees(totals['interest'])),
                  _kv('Total repayable', rupees(totals['repayable'])),
                  _kv('Collected', rupees(totals['paidAmount'])),
                  _kv('Outstanding', rupees(totals['outstanding'])),
                  _kv('Overdue', rupees(totals['overdueAmount'])),
                  _kv(
                    'EMIs paid / balance',
                    '${totals['emisPaid'] ?? 0} / ${totals['emisBalance'] ?? 0}',
                  ),
                ],
              ),
            ),
          ),
          for (final d in devices) _deviceEmi(Map<String, dynamic>.from(d)),
        ],
      ),
    );
  }

  Widget _deviceEmi(Map<String, dynamic> d) {
    final insts = (d['instalments'] as List?) ?? [];
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${d['model'] ?? 'Phone'}  ·  ${d['status'] ?? ''}',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                ),
                if (d['enrolCode'] != null)
                  Text(
                    'code ${d['enrolCode']}',
                    style: const TextStyle(color: Colors.blue, fontSize: 12),
                  ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              'IMEI ${d['imei'] ?? ''}',
              style: const TextStyle(fontSize: 12, color: Colors.grey),
            ),
            const Divider(),
            if (insts.isEmpty)
              const Text('No EMI schedule')
            else
              ...insts.map((raw) {
                final i = Map<String, dynamic>.from(raw);
                final paid = i['paidAt'] != null;
                final overdue = i['overdue'] == true;
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  leading: Icon(
                    paid
                        ? Icons.check_circle
                        : (overdue ? Icons.warning : Icons.schedule),
                    color: paid
                        ? Colors.green
                        : (overdue ? Colors.red : Colors.grey),
                  ),
                  title: Text('EMI ${i['seq']}  ·  ${rupees(i['amount'])}'),
                  subtitle: Text(
                    'due ${i['dueDate']}${paid ? '  · paid' : ''}',
                  ),
                  trailing: TextButton(
                    onPressed: _busy ? null : () => _togglePaid(i),
                    child: Text(paid ? 'Undo' : 'Mark received'),
                  ),
                );
              }),
          ],
        ),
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
            width: 150,
            child: Text(k, style: const TextStyle(color: Colors.grey)),
          ),
          Expanded(child: Text(v.toString())),
        ],
      ),
    );
  }
}
