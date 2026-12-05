import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'config.dart';
import 'screens/login.dart';
import 'screens/home.dart';
import 'theme.dart';

void main() => runApp(const LockerAdminApp());

class LockerAdminApp extends StatefulWidget {
  const LockerAdminApp({super.key});
  @override
  State<LockerAdminApp> createState() => _LockerAdminAppState();
}

class _LockerAdminAppState extends State<LockerAdminApp> {
  final _storage = const FlutterSecureStorage();
  AdminApi? _api;
  Map<String, dynamic>? _me;
  bool _restoring = true;

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    String base = apiBase;
    try {
      final b = await _storage.read(key: 'base');
      if (b != null && b.isNotEmpty) base = b;
      final t = await _storage.read(key: 'token');
      if (t != null && t.isNotEmpty) {
        final api = AdminApi(base, token: t);
        final me = await api.profile(); // 401 if expired
        _api = api;
        _me = me;
      }
    } catch (_) {
      /* not signed in / expired / offline: show login */
    }
    if (mounted) setState(() => _restoring = false);
  }

  Future<void> _onLoggedIn(AdminApi api, Map<String, dynamic> me) async {
    try {
      await _storage.write(key: 'base', value: api.base);
      await _storage.write(key: 'token', value: api.token ?? '');
    } catch (_) {
      /* best effort */
    }
    setState(() {
      _api = api;
      _me = me;
    });
  }

  Future<void> _logout() async {
    try {
      await _storage.delete(key: 'token');
    } catch (_) {}
    setState(() {
      _api = null;
      _me = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Locker Admin',
      debugShowCheckedModeBanner: false,
      theme: lockerTheme(),
      home: _restoring
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : (_api == null
                ? LoginScreen(onLoggedIn: _onLoggedIn)
                : HomeScreen(api: _api!, me: _me!, onLogout: _logout)),
    );
  }
}
