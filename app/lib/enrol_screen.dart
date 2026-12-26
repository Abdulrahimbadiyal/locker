import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'lock_bridge.dart';
import 'money.dart';
import 'theme.dart';

// Two-step setup. Step 1: the activation code. Step 2: the customer reads the loan and
// every control it grants, signs with their name and acknowledges. Nothing is activated
// (and no device token exists) until that acknowledgement is sent.
class EnrolScreen extends StatefulWidget {
  final String initialBase;
  final void Function(
      String base, String token, String lockMessage, String contact) onEnrolled;
  final DeviceApi Function(String base)? apiFor; // test seam
  const EnrolScreen(
      {super.key,
      required this.initialBase,
      required this.onEnrolled,
      this.apiFor});
  @override
  State<EnrolScreen> createState() => _EnrolScreenState();
}

class _EnrolScreenState extends State<EnrolScreen> {
  late final TextEditingController server =
      TextEditingController(text: widget.initialBase);
  final code = TextEditingController();
  final name = TextEditingController();
  bool agreed = false, busy = false, showServer = false;
  String? error;
  Map<String, dynamic>? preview;

  String get _base => server.text.trim().replaceAll(RegExp(r'/+$'), '');
  DeviceApi _api() => (widget.apiFor ?? DeviceApi.new)(_base);

  Future<void> _continue() async {
    setState(() {
      error = null;
      busy = true;
    });
    try {
      final p = await _api().enrolPreview(code.text.trim());
      if (p['serviceType'] == 'tracker') {
        setState(() => error =
            'This code is for the Safety Tracker app. Install Safety Tracker and enter it there.');
        return;
      }
      setState(() => preview = p);
    } catch (e) {
      setState(() => error = e is ApiException
          ? _friendly(e.message)
          : 'Cannot reach the server. Check the internet connection.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String _friendly(String m) => switch (m) {
        'unknown key' =>
          'That activation code is not recognised. Check it with your retailer.',
        'key already used' => 'That activation code has already been used.',
        _ => m,
      };

  Future<void> _activate() async {
    setState(() {
      error = null;
      busy = true;
    });
    try {
      final info = await LockBridge().deviceInfo();
      final r = await _api().enrol(
          licenseKey: code.text.trim(),
          imei: (info['imei'] ?? '').toString(),
          model: (info['model'] ?? '').toString(),
          phoneNumber: '',
          customerName: name.text.trim(),
          signatureText: name.text.trim());
      try {
        await const FlutterSecureStorage()
            .write(key: 'device_token', value: r['deviceToken']);
      } catch (_) {/* best effort */}
      final sms = r['smsSecret'];
      if (sms is String && sms.isNotEmpty) {
        try {
          await const FlutterSecureStorage()
              .write(key: 'sms_secret', value: sms);
        } catch (_) {/* best effort */}
        await LockBridge().startSmsListener(sms);
      }
      widget.onEnrolled(
          _base,
          r['deviceToken'],
          (r['lockMessage'] ?? 'EMI overdue').toString(),
          (r['contactNumber'] ?? '').toString());
    } catch (e) {
      if (mounted)
        setState(() {
          error = e is ApiException ? _friendly(e.message) : e.toString();
          busy = false;
        });
    }
  }

  Widget _err() => error == null
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                  color: Brand.red.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(12)),
              child: Row(children: [
                const Icon(Icons.error_outline, color: Brand.red, size: 20),
                const SizedBox(width: 8),
                Expanded(
                    child: Text(error!,
                        key: const Key('error'),
                        style: const TextStyle(color: Brand.red)))
              ])));

  Widget _row(String k, String v, {Color? color}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Text(k, style: const TextStyle(color: Brand.muted)),
        const SizedBox(width: 12),
        Flexible(
            child: Text(v,
                textAlign: TextAlign.end,
                style: TextStyle(fontWeight: FontWeight.w600, color: color))),
      ]));

  Widget _stepCode() => ListView(padding: const EdgeInsets.all(20), children: [
        const Align(
            alignment: Alignment.centerLeft,
            child: IconBadge(Icons.phonelink_lock_outlined, size: 56)),
        const SizedBox(height: 18),
        const Eyebrow('Step 2 of 3 · Activate'),
        const SizedBox(height: 6),
        const Text('Set up this phone',
            style: TextStyle(
                fontSize: 26, fontWeight: FontWeight.w800, color: Brand.ink)),
        const SizedBox(height: 8),
        const Text('Enter the activation code your retailer gave you.',
            style: TextStyle(color: Brand.muted, fontSize: 15)),
        const SizedBox(height: 20),
        TextField(
            key: const Key('code'),
            controller: code,
            autocorrect: false,
            textCapitalization: TextCapitalization.characters,
            onChanged: (_) => setState(() {}),
            style: const TextStyle(
                fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: 1.2),
            decoration: const InputDecoration(
                labelText: 'Activation code',
                hintText: 'LK-XXXXXXXXXX',
                prefixIcon: Icon(Icons.vpn_key_outlined))),
        if (showServer)
          Padding(
              padding: const EdgeInsets.only(top: 12),
              child: TextField(
                  key: const Key('server'),
                  controller: server,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  decoration: const InputDecoration(
                      labelText: 'Server URL',
                      prefixIcon: Icon(Icons.dns_outlined)))),
        const SizedBox(height: 20),
        FilledButton(
            key: const Key('continue'),
            onPressed: busy || code.text.trim().isEmpty ? null : _continue,
            child: Text(busy ? 'Checking…' : 'Continue')),
        if (!showServer)
          TextButton(
              onPressed: () => setState(() => showServer = true),
              child: const Text('Advanced: change server')),
        _err(),
      ]);

  Widget _stepAcknowledge() {
    final p = preview!;
    final loan = p['loan'] as Map<String, dynamic>?;
    final controls = (p['controls'] as List).cast<String>();
    final overdue = loan == null ? 0 : loan['overdueCount'] as int;
    return ListView(padding: const EdgeInsets.all(20), children: [
      const Eyebrow('Step 3 of 3 · Acknowledge'),
      const SizedBox(height: 6),
      const Text('Loan acknowledgement',
          style: TextStyle(
              fontSize: 26, fontWeight: FontWeight.w800, color: Brand.ink)),
      const SizedBox(height: 8),
      Text(
          'This ${(p['model'] ?? '').toString().isEmpty ? 'phone' : p['model']} is financed by ${p['retailer']}.',
          style: const TextStyle(color: Brand.muted, fontSize: 15)),
      const SizedBox(height: 16),
      Card(
          child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(children: [
                      IconBadge(Icons.receipt_long_outlined, size: 34),
                      SizedBox(width: 10),
                      Text('Your loan',
                          style: TextStyle(
                              fontWeight: FontWeight.w800, fontSize: 16))
                    ]),
                    const SizedBox(height: 10),
                    if (loan == null)
                      const Text('No EMI plan is attached to this device yet.')
                    else ...[
                      _row('Phone price', rupees(loan['totalPrice'])),
                      _row('Down payment', rupees(loan['downPayment'])),
                      _row('Instalments',
                          '${loan['months']} × ${rupees(loan['instalmentAmount'])}'),
                      _row('Outstanding', rupees(loan['outstanding'])),
                      if (overdue > 0)
                        _row('Overdue now',
                            '${rupees(loan['overdueAmount'])} ($overdue)',
                            color: Brand.red),
                      if (loan['nextDue'] != null)
                        _row('Next due', loan['nextDue']),
                    ],
                  ]))),
      Card(
          child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(children: [
                      IconBadge(Icons.gpp_maybe_outlined,
                          color: Brand.amber, size: 34),
                      SizedBox(width: 10),
                      Expanded(
                          child: Text(
                              'Until the loan is repaid, the financier can',
                              style: TextStyle(
                                  fontWeight: FontWeight.w800, fontSize: 16)))
                    ]),
                    const SizedBox(height: 10),
                    for (final c in controls)
                      Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Padding(
                                    padding: EdgeInsets.only(top: 2),
                                    child: Icon(Icons.check_circle_outline,
                                        size: 18, color: Brand.blue)),
                                const SizedBox(width: 8),
                                Expanded(child: Text(c))
                              ])),
                  ]))),
      const SizedBox(height: 8),
      TextField(
          key: const Key('name'),
          controller: name,
          textCapitalization: TextCapitalization.words,
          onChanged: (_) => setState(() {}),
          decoration: const InputDecoration(
              labelText: 'Your full name (signature)',
              prefixIcon: Icon(Icons.draw_outlined))),
      CheckboxListTile(
          key: const Key('agree'),
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: agreed,
          onChanged: (v) => setState(() => agreed = v ?? false),
          title: const Text(
              "I have read the above and acknowledge that this device is under my financier's control until the loan is repaid.",
              style: TextStyle(fontSize: 14))),
      FilledButton(
          key: const Key('activate'),
          onPressed:
              !busy && agreed && name.text.trim().isNotEmpty ? _activate : null,
          child: Text(busy ? 'Activating…' : 'Acknowledge & activate')),
      TextButton(
          onPressed: busy
              ? null
              : () => setState(() {
                    preview = null;
                    error = null;
                  }),
          child: const Text('Back')),
      _err(),
      Text('Terms ${p['termsVersion'] ?? ''}',
          textAlign: TextAlign.center,
          style: const TextStyle(color: Brand.muted, fontSize: 12)),
    ]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
            title: const Row(children: [
          Icon(Icons.lock_outline, color: Brand.blue),
          SizedBox(width: 8),
          Text('Locker')
        ])),
        body:
            SafeArea(child: preview == null ? _stepCode() : _stepAcknowledge()),
      );
}
