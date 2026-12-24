import 'dart:convert';

import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final String message;
  final int? status;
  ApiException(this.message, [this.status]);
  @override
  String toString() => message;
}

/// Talks to the Locker server's /api/admin surface using a bearer token
/// obtained from POST /api/admin/login.
class AdminApi {
  String base;
  String? token;
  final http.Client _c;
  AdminApi(this.base, {this.token, http.Client? client})
    : _c = client ?? http.Client();

  Map<String, String> get _h => {
    'content-type': 'application/json',
    if (token != null) 'authorization': 'Bearer $token',
  };

  bool _ok(http.Response r) => r.statusCode >= 200 && r.statusCode < 300;

  Never _throw(http.Response r) {
    dynamic d;
    try {
      d = r.body.isEmpty ? null : jsonDecode(r.body);
    } catch (_) {}
    throw ApiException(
      d is Map && d['error'] != null
          ? d['error'].toString()
          : 'HTTP ${r.statusCode}',
      r.statusCode,
    );
  }

  Future<dynamic> _get(String path) async {
    final r = await _c.get(Uri.parse('$base$path'), headers: _h);
    if (!_ok(r)) _throw(r);
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  Future<dynamic> _post(String path, [Object? body]) async {
    final r = await _c.post(
      Uri.parse('$base$path'),
      headers: _h,
      body: jsonEncode(body ?? {}),
    );
    if (!_ok(r)) _throw(r);
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  Future<dynamic> _put(String path, [Object? body]) async {
    final r = await _c.put(
      Uri.parse('$base$path'),
      headers: _h,
      body: jsonEncode(body ?? {}),
    );
    if (!_ok(r)) _throw(r);
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  Future<dynamic> _delete(String path) async {
    final r = await _c.delete(Uri.parse('$base$path'), headers: _h);
    if (!_ok(r)) _throw(r);
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  // ---- auth ----
  Future<Map<String, dynamic>> login(String email, String password) async {
    final r = await _c.post(
      Uri.parse('$base/api/admin/login'),
      headers: {'content-type': 'application/json'},
      body: jsonEncode({'email': email, 'password': password}),
    );
    if (!_ok(r)) _throw(r);
    final m = Map<String, dynamic>.from(jsonDecode(r.body));
    token = m['token'] as String?;
    return m;
  }

  Future<Map<String, dynamic>> profile() async =>
      Map<String, dynamic>.from(await _get('/api/admin/profile'));

  // ---- devices ----
  Future<List<Map<String, dynamic>>> devices() async =>
      (await _get('/api/admin/devices') as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList();

  Future<void> lock(int id) => _post('/api/admin/devices/$id/lock');
  Future<void> unlock(int id) => _post('/api/admin/devices/$id/unlock');
  Future<void> locate(int id) => _post('/api/admin/devices/$id/locate');

  /// Which controls are enabled for a device (lock / apps / camera / location).
  Future<void> setControls(int id, Map<String, bool> controls) =>
      _post('/api/admin/devices/$id/controls', {'controls': controls});

  /// Latest published client/admin app versions, for the update banner.
  Future<Map<String, dynamic>> appVersions() async =>
      Map<String, dynamic>.from((await _get('/api/admin/app-versions')) ?? {});

  /// APKs an admin uploaded, available to push to a device.
  Future<List<Map<String, dynamic>>> pushedApks() async =>
      ((await _get('/api/admin/apks') as List?) ?? const [])
          .map((e) => Map<String, dynamic>.from(e))
          .toList();

  /// Push an uploaded APK to a device (silent device-owner install).
  Future<void> installApp(int id, String apkId) =>
      _post('/api/admin/devices/$id/install-app', {'apkId': apkId});
  Future<void> remind(int id, {String? title, required String body}) =>
      _post('/api/admin/devices/$id/remind', {'title': ?title, 'body': body});
  Future<void> alarm(int id) => _post('/api/admin/devices/$id/alarm');

  /// Sets the persistent lock-screen message / contact shown when the phone is locked.
  Future<void> setLockMessage(
    int id, {
    String? lockMessage,
    String? contactNumber,
  }) => _post('/api/admin/devices/$id/message', {
    'lockMessage': ?lockMessage,
    'contactNumber': ?contactNumber,
  });
  Future<void> release(int id) => _post('/api/admin/devices/$id/release');

  Future<List<Map<String, dynamic>>> deviceApps(int id) async =>
      (await _get('/api/admin/devices/$id/apps') as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
  Future<Map<String, dynamic>> appPolicy(int id) async =>
      Map<String, dynamic>.from(
        await _get('/api/admin/devices/$id/app-policy'),
      );
  Future<void> setAppPolicy(
    int id,
    List<String> blockedPackages,
    bool cameraDisabled,
  ) => _post('/api/admin/devices/$id/app-policy', {
    'blockedPackages': blockedPackages,
    'cameraDisabled': cameraDisabled,
  });
  Future<Map<String, dynamic>> restrictions(int id) async =>
      Map<String, dynamic>.from(
        await _get('/api/admin/devices/$id/restrictions'),
      );
  // The server takes the restriction map directly as the request body.
  Future<void> setRestrictions(int id, Map<String, bool> r) =>
      _post('/api/admin/devices/$id/restrictions', r);

  // ---- customers ----
  /// Returns {counts, totals, customers:[...]}.
  Future<Map<String, dynamic>> customers({String? status, String? q}) async {
    final qp = <String, String>{};
    if (status != null && status.isNotEmpty) qp['status'] = status;
    if (q != null && q.isNotEmpty) qp['q'] = q;
    final uri = Uri.parse('$base/api/admin/customers')
        .replace(queryParameters: qp.isEmpty ? null : qp);
    final r = await _c.get(uri, headers: _h);
    if (!_ok(r)) _throw(r);
    final d = jsonDecode(r.body);
    if (d is Map) return Map<String, dynamic>.from(d);
    return {
      'customers': (d as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList(),
      'counts': {},
      'totals': {},
    };
  }

  Future<Map<String, dynamic>> customer(int id) async =>
      Map<String, dynamic>.from(await _get('/api/admin/customers/$id'));
  Future<Map<String, dynamic>> customerKyc(int id) async =>
      Map<String, dynamic>.from(await _get('/api/admin/customers/$id/kyc'));

  Future<void> payInstalment(int id) => _post('/api/admin/instalments/$id/pay');
  Future<void> unpayInstalment(int id) =>
      _post('/api/admin/instalments/$id/unpay');

  // ---- EMI generator + accounts ----
  Future<Map<String, dynamic>> emiQuote(Map<String, dynamic> plan) async =>
      Map<String, dynamic>.from(await _post('/api/admin/emi/quote', plan));

  Future<Map<String, dynamic>> createAccount(Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(await _post('/api/admin/accounts', body));

  // ---- stores / team ----
  Future<List<Map<String, dynamic>>> retailers() async =>
      (await _get('/api/admin/retailers') as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
  Future<Map<String, dynamic>> createRetailer(String name, String? phone) async =>
      Map<String, dynamic>.from(
          await _post('/api/admin/retailers', {'name': name, 'phone': phone}));
  Future<List<Map<String, dynamic>>> admins() async =>
      (await _get('/api/admin/admins') as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
  Future<Map<String, dynamic>> createAdmin(Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(await _post('/api/admin/admins', body));
  Future<void> setAdminPermissions(int id, List<String> perms) =>
      _put('/api/admin/admins/$id/permissions', {'permissions': perms});
  Future<void> deleteAdmin(int id) => _delete('/api/admin/admins/$id');

  Future<Map<String, dynamic>> reportsSummary() async =>
      Map<String, dynamic>.from(await _get('/api/admin/reports/summary'));
}
