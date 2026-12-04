import 'package:flutter/material.dart';
import 'money.dart';

// Home screen of an activated, unlocked phone: the loan at a glance, what the financier
// currently has switched on, and the customer's copy of their acknowledgement.
class StatusScreen extends StatelessWidget {
  final String contact;
  final Map<String, dynamic>? loan;
  final int blockedCount, restrictionCount;
  final bool cameraDisabled;
  final Future<Map<String, dynamic>> Function()? loadAgreement;
  const StatusScreen({super.key, required this.contact, this.loan, this.blockedCount = 0,
    this.restrictionCount = 0, this.cameraDisabled = false, this.loadAgreement});

  Widget _row(String k, String v, {Color? color}) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
      Text(k, style: const TextStyle(color: Colors.black54)),
      const SizedBox(width: 12),
      Flexible(child: Text(v, textAlign: TextAlign.end, style: TextStyle(fontWeight: FontWeight.w600, color: color))),
    ]));

  void _showAgreement(BuildContext context) {
    showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => FutureBuilder<Map<String, dynamic>>(
      future: loadAgreement!(),
      builder: (c, snap) {
        if (snap.hasError) return const Padding(padding: EdgeInsets.all(24), child: Text('Could not load your agreement. Try again when online.'));
        if (!snap.hasData) return const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()));
        final a = snap.data!['acknowledgement'] as Map?;
        final controls = (snap.data!['controls'] as List? ?? const []).whereType<Map>().map((e) => (e['label'] ?? '').toString());
        return SafeArea(child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(20), children: [
          const Text('My agreement', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          if (a != null) ...[
            _row('Signed by', (a['customerName'] ?? '').toString()),
            _row('On', (a['agreedAt'] ?? '').toString().replaceFirst('T', ' ').split('.').first),
            _row('Terms', (a['termsVersion'] ?? '').toString()),
          ],
          const SizedBox(height: 10),
          const Text('What your financier can do', style: TextStyle(fontWeight: FontWeight.bold)),
          for (final c in controls) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Text('•  $c')),
        ]));
      }));
  }

  @override
  Widget build(BuildContext context) {
    final l = loan;
    final overdue = l == null ? 0 : (l['overdueCount'] as int? ?? 0);
    final active = [
      if (blockedCount > 0) '$blockedCount app${blockedCount == 1 ? '' : 's'} suspended',
      if (cameraDisabled) 'Camera disabled',
      if (restrictionCount > 0) '$restrictionCount restriction${restrictionCount == 1 ? '' : 's'} on',
    ];
    return Scaffold(
      appBar: AppBar(title: const Text('Locker')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        Row(children: [
          Icon(overdue > 0 ? Icons.warning_amber_rounded : Icons.check_circle, color: overdue > 0 ? Colors.orange : Colors.green, size: 40),
          const SizedBox(width: 12),
          Expanded(child: Text(overdue > 0 ? 'Payment overdue. Pay to avoid a device lock.' : 'Device active. EMI plan in good standing.',
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
        ]),
        const SizedBox(height: 16),
        if (l != null) Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('My loan', style: TextStyle(fontWeight: FontWeight.bold)),
          _row('Outstanding', rupees(l['outstanding'])),
          _row('Instalments', '${l['months']} × ${rupees(l['instalmentAmount'])}'),
          _row('Paid', '${l['paidCount']} of ${l['months']}'),
          if (overdue > 0) _row('Overdue now', '${rupees(l['overdueAmount'])} ($overdue)', color: Colors.red),
          if (l['nextDue'] != null) _row('Next due', l['nextDue']),
        ]))),
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Controls active now', style: TextStyle(fontWeight: FontWeight.bold)),
          const SizedBox(height: 4),
          if (active.isEmpty) const Text('None') else for (final a in active) Text('•  $a'),
        ]))),
        if (loadAgreement != null) OutlinedButton(onPressed: () => _showAgreement(context), child: const Text('View my agreement')),
        if (contact.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text('Support: $contact', textAlign: TextAlign.center)),
      ]),
    );
  }
}

// Shown after the financier releases the phone: nothing is managed any more.
class ReleasedScreen extends StatelessWidget {
  const ReleasedScreen({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(
    body: SafeArea(child: Center(child: Padding(padding: EdgeInsets.all(28), child: Column(mainAxisSize: MainAxisSize.min, children: [
      Icon(Icons.lock_open, color: Colors.green, size: 64),
      SizedBox(height: 16),
      Text('This phone has been released', textAlign: TextAlign.center, style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
      SizedBox(height: 10),
      Text('Your financier no longer manages this device. You can now uninstall Locker like any other app.', textAlign: TextAlign.center),
    ])))),
  );
}
