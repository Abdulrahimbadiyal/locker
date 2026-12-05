import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'money.dart';

class LockScreen extends StatelessWidget {
  final String message;
  final String contact;
  final int? amountDue; // paise; null when there is no plan
  final String source; // admin | auto | sms | offline
  const LockScreen(
      {super.key,
      required this.message,
      required this.contact,
      this.amountDue,
      this.source = 'admin'});

  void _dial(String number) {
    const ch = MethodChannel('com.locker.app/lock');
    ch.invokeMethod('dial', {'number': number});
  }

  String get _sourceLabel => switch (source) {
        'sms' => 'LOCKED VIA SMS',
        'auto' => 'AUTO-LOCKED: EMI OVERDUE',
        'offline' => 'OFFLINE SELF-LOCK',
        _ => 'LOCKED BY RETAILER',
      };

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: false,
        child: Scaffold(
          backgroundColor: const Color(0xFF3A1012),
          body: SafeArea(
              child: Center(
                  child: SingleChildScrollView(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(_sourceLabel,
                                style: const TextStyle(
                                    color: Colors.white60,
                                    fontSize: 12,
                                    letterSpacing: 1.2)),
                            const SizedBox(height: 16),
                            const Icon(Icons.lock,
                                color: Colors.white, size: 72),
                            const SizedBox(height: 12),
                            const Text('Device Locked',
                                style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 24,
                                    fontWeight: FontWeight.bold)),
                            const SizedBox(height: 8),
                            Text(message,
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                    color: Colors.white, fontSize: 16)),
                            if (amountDue != null && amountDue! > 0)
                              Container(
                                  margin: const EdgeInsets.only(top: 16),
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 22, vertical: 10),
                                  decoration: BoxDecoration(
                                      color: Colors.white12,
                                      borderRadius: BorderRadius.circular(12),
                                      border:
                                          Border.all(color: Colors.white24)),
                                  child: Column(children: [
                                    const Text('Amount due',
                                        style: TextStyle(
                                            color: Colors.white70,
                                            fontSize: 13)),
                                    Text(rupees(amountDue),
                                        key: const Key('amountDue'),
                                        style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 22,
                                            fontWeight: FontWeight.bold)),
                                  ])),
                            const SizedBox(height: 24),
                            if (contact.isNotEmpty)
                              FilledButton.icon(
                                  style: FilledButton.styleFrom(
                                      backgroundColor: const Color(0xFF1A8F53)),
                                  onPressed: () => _dial(contact),
                                  icon: const Icon(Icons.call),
                                  label: Text('Call support ($contact)')),
                            const SizedBox(height: 12),
                            OutlinedButton.icon(
                                style: OutlinedButton.styleFrom(
                                    foregroundColor: Colors.white,
                                    side:
                                        const BorderSide(color: Colors.white)),
                                onPressed: () => _dial('112'),
                                icon: const Icon(Icons.emergency),
                                label: const Text('Emergency call')),
                            const SizedBox(height: 16),
                            const Text(
                                'Only emergency calling is allowed while locked.',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                    color: Colors.white54, fontSize: 12)),
                          ])))),
        ),
      );
}
