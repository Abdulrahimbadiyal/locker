import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'lock_bridge.dart';

class EnrolScreen extends StatefulWidget {
  final String initialBase;
  final void Function(String base, String token, String lockMessage, String contact) onEnrolled;
  const EnrolScreen({super.key, required this.initialBase, required this.onEnrolled});
  @override
  State<EnrolScreen> createState() => _EnrolScreenState();
}

class _EnrolScreenState extends State<EnrolScreen> {
  late final TextEditingController server = TextEditingController(text: widget.initialBase);
  final code = TextEditingController();
  final name = TextEditingController();
  bool agreed = false;
  String? error;

  Future<void> _enrol() async {
    setState(() => error = null);
    final base = server.text.trim();
    try {
      final info = await LockBridge().deviceInfo();
      final api = DeviceApi(base);
      final r = await api.enrol(
        licenseKey: code.text.trim(), imei: (info['imei'] ?? '').toString(),
        model: (info['model'] ?? '').toString(), phoneNumber: '',
        customerName: name.text.trim(), signatureText: name.text.trim());
      await const FlutterSecureStorage().write(key: 'device_token', value: r['deviceToken']);
      final sms = r['smsSecret'];
      if (sms is String && sms.isNotEmpty) {
        try { await const FlutterSecureStorage().write(key: 'sms_secret', value: sms); } catch (_) {/* best effort */}
        await LockBridge().startSmsListener(sms);
      }
      widget.onEnrolled(base, r['deviceToken'], (r['lockMessage'] ?? 'EMI overdue').toString(), (r['contactNumber'] ?? '').toString());
    } catch (e) { setState(() => error = e.toString()); }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Activate device')),
    body: Padding(padding: const EdgeInsets.all(16), child: ListView(children: [
      TextField(controller: server, keyboardType: TextInputType.url, autocorrect: false,
        decoration: const InputDecoration(labelText: 'Server URL', hintText: 'http://192.168.0.103:4000')),
      TextField(controller: code, decoration: const InputDecoration(labelText: 'Activation code')),
      TextField(controller: name, decoration: const InputDecoration(labelText: 'Your name')),
      const SizedBox(height: 12),
      const Text('This device is financed on an EMI plan. The retailer can lock it if instalments are overdue. '
          'Emergency calls always work. You consent to this device management.'),
      CheckboxListTile(value: agreed, onChanged: (v) => setState(() => agreed = v ?? false), title: const Text('I agree')),
      FilledButton(onPressed: agreed ? _enrol : null, child: const Text('Activate')),
      if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: const TextStyle(color: Colors.red))),
    ])),
  );
}
