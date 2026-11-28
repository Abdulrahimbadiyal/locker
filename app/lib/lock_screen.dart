import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class LockScreen extends StatelessWidget {
  final String message; final String contact;
  const LockScreen({super.key, required this.message, required this.contact});

  void _dial(String number) {
    const ch = MethodChannel('com.locker.app/lock');
    ch.invokeMethod('dial', {'number': number});
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    child: Scaffold(
      backgroundColor: Colors.red.shade900,
      body: SafeArea(child: Center(child: Padding(padding: const EdgeInsets.all(24),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Icon(Icons.lock, color: Colors.white, size: 72),
          const SizedBox(height: 16),
          Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          const Text('This device is locked for an overdue EMI payment.', textAlign: TextAlign.center, style: TextStyle(color: Colors.white70)),
          const SizedBox(height: 24),
          if (contact.isNotEmpty) FilledButton.icon(onPressed: () => _dial(contact), icon: const Icon(Icons.call), label: Text('Contact retailer ($contact)')),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white)),
            onPressed: () => _dial('112'),
            icon: const Icon(Icons.emergency), label: const Text('Emergency call')),
        ])))),
    ),
  );
}
