import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';
import 'customer_detail.dart';

const categories = [
  'all',
  'pending',
  'active',
  'default',
  'suspended',
  'closed',
];

const Map<String, Color> categoryColor = {
  'active': Colors.green,
  'default': Colors.red,
  'suspended': Colors.orange,
  'closed': Colors.grey,
  'pending': Colors.blue,
};

class CustomersScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  const CustomersScreen({super.key, required this.api, required this.me});
  @override
  State<CustomersScreen> createState() => _CustomersScreenState();
}

class _CustomersScreenState extends State<CustomersScreen> {
  List<Map<String, dynamic>> _rows = [];
  Map<String, dynamic> _counts = {};
  Map<String, dynamic> _totals = {};
  bool _loading = true;
  String? _error;
  String _cat = 'all';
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
      final page = await widget.api.customers(
        status: _cat == 'all' ? null : _cat,
        q: _q,
      );
      _rows = ((page['customers'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      _counts = Map<String, dynamic>.from(page['counts'] ?? {});
      _totals = Map<String, dynamic>.from(page['totals'] ?? {});
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: TextField(
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              hintText: 'Search name, phone, IMEI',
              isDense: true,
              border: OutlineInputBorder(),
            ),
            onChanged: (v) => _q = v,
            onSubmitted: (_) => _load(),
          ),
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            children: [
              for (final c in categories)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(
                      '${c[0].toUpperCase()}${c.substring(1)}'
                      '${_counts[c] != null ? ' ${_counts[c]}' : ''}',
                    ),
                    selected: _cat == c,
                    selectedColor: (categoryColor[c] ?? Colors.blue).withValues(
                      alpha: 0.25,
                    ),
                    onSelected: (_) {
                      setState(() => _cat = c);
                      _load();
                    },
                  ),
                ),
            ],
          ),
        ),
        if (_totals.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(10),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceAround,
                  children: [
                    _stat('Loaned', rupees(_totals['loanAmount'])),
                    _stat('Collected', rupees(_totals['paidAmount'])),
                    _stat('Outstanding', rupees(_totals['outstanding'])),
                    _stat(
                      'Overdue',
                      rupees(_totals['overdueAmount']),
                      color: Colors.red,
                    ),
                  ],
                ),
              ),
            ),
          ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
              ? Center(child: Text(_error!))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: _rows.isEmpty
                      ? ListView(
                          children: const [
                            Padding(
                              padding: EdgeInsets.all(40),
                              child: Center(child: Text('No customers')),
                            ),
                          ],
                        )
                      : ListView.separated(
                          itemCount: _rows.length,
                          separatorBuilder: (_, _) => const Divider(height: 1),
                          itemBuilder: (context, i) => _tile(_rows[i]),
                        ),
                ),
        ),
      ],
    );
  }

  Widget _stat(String label, String value, {Color? color}) => Column(
    children: [
      Text(
        value,
        style: TextStyle(fontWeight: FontWeight.bold, color: color),
      ),
      Text(label, style: const TextStyle(fontSize: 11, color: Colors.grey)),
    ],
  );

  Widget _tile(Map<String, dynamic> c) {
    final status = (c['status'] ?? 'pending').toString();
    final totals = c['totals'] as Map<String, dynamic>? ?? {};
    final color = categoryColor[status] ?? Colors.blue;
    return ListTile(
      title: Text(c['name']?.toString() ?? '—'),
      subtitle: Text(
        '${c['phone'] ?? ''} · ${(c['devices'] as List?)?.length ?? 0} device(s) · '
        'out ${rupees(totals['outstanding'])}',
      ),
      trailing: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.15),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(
          status,
          style: TextStyle(
            color: color,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      onTap: () async {
        await Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => CustomerDetailScreen(
              api: widget.api,
              me: widget.me,
              customerId: c['id'] as int,
            ),
          ),
        );
        _load();
      },
    );
  }
}
