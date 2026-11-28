import 'package:flutter/material.dart';

class StatusScreen extends StatelessWidget {
  final String contact;
  const StatusScreen({super.key, required this.contact});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('AppLocker')),
    body: Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
      const Icon(Icons.check_circle, color: Colors.green, size: 64),
      const Text('Device active. EMI plan in good standing.'),
      if (contact.isNotEmpty) Text('Support: $contact'),
    ])),
  );
}
