import 'package:flutter/material.dart';

import '../api.dart';
import '../money.dart';

/// Create a customer + device + EMI plan in one step, with a live EMI quote.
class NewAccountScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  const NewAccountScreen({super.key, required this.api, required this.me});
  @override
  State<NewAccountScreen> createState() => _NewAccountScreenState();
}

class _NewAccountScreenState extends State<NewAccountScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _pan = TextEditingController();
  final _aadhaar = TextEditingController();
  final _address = TextEditingController();
  final _imei = TextEditingController();
  final _model = TextEditingController();
  final _price = TextEditingController();
  final _down = TextEditingController();
  final _months = TextEditingController(text: '12');
  final _rate = TextEditingController(text: '0');
  final _fee = TextEditingController(text: '0');
  final _lockMessage = TextEditingController();

  String _interestType = 'none'; // none | reducing | flat
  bool _feeFinanced = false;
  bool get _isSuper => widget.me['role'] == 'super';

  // What this device will be allowed to do. The admin picks here at add time; editable
  // later from the device screen. All on by default.
  final Map<String, bool> _controls = {
    'lock': true,
    'apps': true,
    'camera': true,
    'location': true,
  };
  static const List<(String, String, IconData)> _controlDefs = [
    ('lock', 'Remote lock / unlock', Icons.lock_outline),
    ('apps', 'Block apps', Icons.block),
    ('camera', 'Disable camera', Icons.no_photography_outlined),
    ('location', 'Location tracking', Icons.location_on_outlined),
  ];

  // Service type: 'emi' = full EMI Phone Controller; 'tracker' = Phone Tracker
  // (location / anti-theft only — no lock, app-block or camera control).
  // Both still carry an EMI plan. Picking a type presets the controls below.
  String _serviceType = 'emi';
  void _applyServiceType(String t) {
    setState(() {
      _serviceType = t;
      final tracker = t == 'tracker';
      _controls['lock'] = !tracker;
      _controls['apps'] = !tracker;
      _controls['camera'] = !tracker;
      _controls['location'] = true;
    });
  }

  List<Map<String, dynamic>> _stores = [];
  int? _retailerId;
  Map<String, dynamic>? _quote;
  String? _quoteError;
  bool _busy = false;
  String? _createError;

  int _paise(TextEditingController c) =>
      ((double.tryParse(c.text.trim()) ?? 0) * 100).round();

  @override
  void initState() {
    super.initState();
    if (_isSuper) _loadStores();
    for (final c in [_price, _down, _months, _rate, _fee]) {
      c.addListener(_recompute);
    }
  }

  Future<void> _loadStores() async {
    try {
      _stores = await widget.api.retailers();
      if (_stores.isNotEmpty) _retailerId = _stores.first['id'] as int;
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) setState(() => _createError = 'Could not load stores: $e');
    }
  }

  Map<String, dynamic> _planBody() => {
    'price': _paise(_price),
    'downPayment': _paise(_down),
    'months': int.tryParse(_months.text.trim()) ?? 0,
    'annualRatePct': _interestType == 'none'
        ? 0
        : (double.tryParse(_rate.text.trim()) ?? 0),
    'interestType': _interestType == 'none' ? 'reducing' : _interestType,
    'processingFee': _paise(_fee),
    'feeFinanced': _feeFinanced,
    'startDate': DateTime.now().toIso8601String().substring(0, 10),
  };

  Future<void> _recompute() async {
    final months = int.tryParse(_months.text.trim()) ?? 0;
    if (_paise(_price) <= 0 || months < 1) {
      setState(() {
        _quote = null;
        _quoteError = null;
      });
      return;
    }
    try {
      final q = await widget.api.emiQuote(_planBody());
      if (mounted)
        setState(() {
          _quote = q;
          _quoteError = null;
        });
    } catch (e) {
      if (mounted)
        setState(() {
          _quote = null;
          _quoteError = e.toString();
        });
    }
  }

  Future<void> _create() async {
    setState(() {
      _busy = true;
      _createError = null;
    });
    try {
      final body = {
        'customer': {
          'name': _name.text.trim(),
          'phone': _phone.text.trim(),
          'pan': _pan.text.trim(),
          'aadhaar': _aadhaar.text.trim(),
          'address': _address.text.trim(),
        },
        'device': {
          'imei': _imei.text.trim(),
          'model': _model.text.trim(),
          'serviceType': _serviceType,
          'controls': _controls,
        },
        'plan': _planBody(),
        if (_isSuper) 'retailerId': _retailerId,
        if (_lockMessage.text.trim().isNotEmpty)
          'lockMessage': _lockMessage.text.trim(),
      };
      final res = await widget.api.createAccount(body);
      if (!mounted) return;
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Account created'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Enter this activation code in the Locker app on the phone:',
              ),
              const SizedBox(height: 8),
              SelectableText(
                '${res['enrolCode']}',
                style: const TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 2,
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Done'),
            ),
          ],
        ),
      );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _createError = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  bool get _valid {
    final base = _name.text.trim().isNotEmpty &&
        _phone.text.trim().isNotEmpty &&
        _imei.text.trim().length == 15 &&
        (!_isSuper || _retailerId != null);
    if (_serviceType == 'tracker') return base; // minimal: name + phone + IMEI
    return base &&
        _pan.text.trim().isNotEmpty &&
        _aadhaar.text.trim().isNotEmpty &&
        _paise(_price) > 0 &&
        (int.tryParse(_months.text.trim()) ?? 0) >= 1 &&
        _quote != null;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New account')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _section('Service type'),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(
                value: 'emi',
                label: Text('EMI Controller'),
                icon: Icon(Icons.phonelink_lock),
              ),
              ButtonSegment(
                value: 'tracker',
                label: Text('Phone Tracker'),
                icon: Icon(Icons.my_location),
              ),
            ],
            selected: {_serviceType},
            onSelectionChanged: (s) => _applyServiceType(s.first),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 4),
            child: Text(
              _serviceType == 'tracker'
                  ? 'Anti-theft / location only — no lock, app-block or camera control.'
                  : 'Full EMI management — lock, app-block, camera and location.',
              style: const TextStyle(fontSize: 12.5, color: Colors.black54),
            ),
          ),
          const SizedBox(height: 12),
          if (_isSuper) ...[
            _section('Store'),
            DropdownButtonFormField<int>(
              initialValue: _retailerId,
              decoration: const InputDecoration(
                labelText: 'Store',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final s in _stores)
                  DropdownMenuItem(
                    value: s['id'] as int,
                    child: Text(s['name']?.toString() ?? '#${s['id']}'),
                  ),
              ],
              onChanged: (v) => setState(() => _retailerId = v),
            ),
            const SizedBox(height: 12),
          ],
          _section('Customer'),
          _field(_name, 'Full name'),
          _field(_phone, 'Phone', keyboard: TextInputType.phone),
          if (_serviceType != 'tracker')
            _field(_pan, 'PAN (ABCDE1234F)', caps: true),
          _field(
            _aadhaar,
            _serviceType == 'tracker'
                ? 'Aadhaar (optional)'
                : 'Aadhaar (12 digits)',
            keyboard: TextInputType.number,
          ),
          if (_serviceType != 'tracker')
            _field(_address, 'Address (optional)'),
          const SizedBox(height: 12),
          _section('Device'),
          _field(_imei, 'IMEI (15 digits)', keyboard: TextInputType.number),
          _field(_model, 'Model (optional)'),
          const SizedBox(height: 12),
          if (_serviceType == 'tracker')
            const Padding(
              padding: EdgeInsets.only(bottom: 8),
              child: Text(
                'Phone Tracker: anti-theft / location only. No EMI plan, no app '
                'lock or camera control. Enrol the phone with the activation '
                'code (or scan) as usual.',
                style: TextStyle(fontSize: 12.5, color: Colors.black54),
              ),
            ),
          if (_serviceType != 'tracker') ...[
            _section('EMI plan'),
            _field(_price, 'Phone price (₹)', keyboard: TextInputType.number),
          _field(
            _down,
            'Advance / down payment (₹)',
            keyboard: TextInputType.number,
          ),
          _field(
            _months,
            'Number of EMIs (months)',
            keyboard: TextInputType.number,
          ),
          DropdownButtonFormField<String>(
            initialValue: _interestType,
            decoration: const InputDecoration(
              labelText: 'Interest',
              border: OutlineInputBorder(),
            ),
            items: const [
              DropdownMenuItem(value: 'none', child: Text('No interest (0%)')),
              DropdownMenuItem(
                value: 'reducing',
                child: Text('Reducing balance'),
              ),
              DropdownMenuItem(value: 'flat', child: Text('Flat')),
            ],
            onChanged: (v) {
              setState(() => _interestType = v ?? 'none');
              _recompute();
            },
          ),
          const SizedBox(height: 12),
          if (_interestType != 'none')
            _field(
              _rate,
              'Annual interest rate (%)',
              keyboard: TextInputType.number,
            ),
          _field(_fee, 'Processing fee (₹)', keyboard: TextInputType.number),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Finance the processing fee (add to EMIs)'),
            value: _feeFinanced,
            onChanged: (v) {
              setState(() => _feeFinanced = v);
              _recompute();
            },
          ),
          _field(_lockMessage, 'Lock-screen message (optional)'),
          const SizedBox(height: 16),
          _controlsCard(),
          const SizedBox(height: 12),
          _quoteCard(),
          ],
          if (_createError != null) ...[
            const SizedBox(height: 10),
            Text(
              _createError!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ],
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy || !_valid ? null : _create,
            child: _busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text('Create account'),
          ),
          const SizedBox(height: 32),
        ],
      ),
    );
  }

  Widget _quoteCard() {
    if (_quoteError != null) {
      return Card(
        color: Colors.red.withValues(alpha: 0.08),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Text(_quoteError!, style: const TextStyle(color: Colors.red)),
        ),
      );
    }
    final q = _quote;
    if (q == null)
      return const Card(
        child: Padding(
          padding: EdgeInsets.all(14),
          child: Text('Enter price and months to see the EMI schedule.'),
        ),
      );
    final rows = (q['rows'] as List?) ?? [];
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'EMI quote',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 6),
            _kv('Monthly EMI', rupees(q['emi'])),
            _kv('Financed principal', rupees(q['principal'])),
            _kv('Total interest', rupees(q['interestTotal'])),
            _kv('Total repayable', rupees(q['totalRepayable'])),
            _kv('Pay upfront', rupees(q['upfront'])),
            _kv('Total cost', rupees(q['totalCost'])),
            const Divider(),
            Text(
              'Schedule (${rows.length})',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            for (final r in rows.take(60))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 1),
                child: Row(
                  children: [
                    SizedBox(width: 32, child: Text('${(r as Map)['seq']}')),
                    Expanded(child: Text('${r['dueDate']}')),
                    Text(rupees(r['amount'])),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _section(String t) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Text(
      t,
      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
    ),
  );

  // Which controls this device is allowed to use. The client only enforces the ones
  // switched on here; they can be changed later from the device screen.
  Widget _controlsCard() => Card(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(4, 8, 4, 0),
            child: Text(
              'Controls for this device',
              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
            ),
          ),
          const Padding(
            padding: EdgeInsets.fromLTRB(4, 2, 4, 6),
            child: Text(
              'Only the controls you switch on can be used on this phone.',
              style: TextStyle(color: Colors.grey, fontSize: 12),
            ),
          ),
          for (final d in _controlDefs)
            SwitchListTile(
              dense: true,
              contentPadding: const EdgeInsets.symmetric(horizontal: 4),
              secondary: Icon(d.$3),
              title: Text(d.$2),
              value: _controls[d.$1] ?? true,
              onChanged: (v) => setState(() => _controls[d.$1] = v),
            ),
        ],
      ),
    ),
  );

  Widget _field(
    TextEditingController c,
    String label, {
    TextInputType? keyboard,
    bool caps = false,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextField(
      controller: c,
      keyboardType: keyboard,
      textCapitalization: caps
          ? TextCapitalization.characters
          : TextCapitalization.none,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
        isDense: true,
      ),
      onChanged: (_) => setState(() {}),
    ),
  );

  Widget _kv(String k, Object? v) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 1),
    child: Row(
      children: [
        SizedBox(
          width: 160,
          child: Text(k, style: const TextStyle(color: Colors.grey)),
        ),
        Text(v.toString(), style: const TextStyle(fontWeight: FontWeight.w600)),
      ],
    ),
  );
}
