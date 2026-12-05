import 'package:flutter/material.dart';
import 'app_root.dart';
import 'theme.dart';

void main() => runApp(const LockerApp());

class LockerApp extends StatelessWidget {
  const LockerApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
      title: 'Locker',
      debugShowCheckedModeBanner: false,
      theme: lockerTheme(),
      home: const AppRoot());
}
