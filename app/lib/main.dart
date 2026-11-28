import 'package:flutter/material.dart';
import 'app_root.dart';

void main() => runApp(const LockerApp());

class LockerApp extends StatelessWidget {
  const LockerApp({super.key});
  @override
  Widget build(BuildContext context) =>
      MaterialApp(title: 'AppLocker', theme: ThemeData(useMaterial3: true), home: const AppRoot());
}
