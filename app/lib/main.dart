import 'package:flutter/material.dart';
import 'app_root.dart';
import 'config.dart';
import 'theme.dart';
import 'tracker_root.dart';

void main() => runApp(const LockerApp());

class LockerApp extends StatelessWidget {
  const LockerApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
      title: trackerMode ? 'Safety Tracker' : 'Locker',
      debugShowCheckedModeBanner: false,
      theme: lockerTheme(),
      home: trackerMode ? const TrackerRoot() : const AppRoot());
}
