import 'dart:convert';
import 'package:http/http.dart' as http;
import 'config.dart';

class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

class Command {
  final int id;
  final String type;
  final Map<String, dynamic> payload;
  Command(this.id, this.type, this.payload);
}

class DeviceApi {
  final String base;
  final http.Client _c;
  DeviceApi(this.base, {http.Client? client}) : _c = client ?? http.Client();

  bool _ok(http.Response r) => r.statusCode >= 200 && r.statusCode < 300;

  ApiException _error(http.Response r) {
    dynamic data;
    try {
      data = r.body.isEmpty ? null : jsonDecode(r.body);
    } catch (_) {
      data = null;
    }
    return ApiException(data is Map && data['error'] != null
        ? data['error'].toString()
        : 'HTTP ${r.statusCode}');
  }

  Future<Map<String, dynamic>> _json(http.Response r) async {
    if (!_ok(r)) throw _error(r);
    final data = r.body.isEmpty ? {} : jsonDecode(r.body);
    return data is Map ? Map<String, dynamic>.from(data) : {'_': data};
  }

  Map<String, String> _auth(String token) =>
      {'authorization': 'Bearer $token', 'content-type': 'application/json'};

  // The loan and the controls the customer is asked to acknowledge, looked up by activation code.
  Future<Map<String, dynamic>> enrolPreview(String licenseKey) async {
    final r = await _c.post(Uri.parse('$base/api/device/enrol-preview'),
        headers: {'content-type': 'application/json'},
        body: jsonEncode({'licenseKey': licenseKey}));
    final m = await _json(r);
    final rawC = m['controls'];
    return {
      ...m,
      'loan': parseLoan(m['loan']),
      'controls': rawC is List
          ? rawC
              .whereType<Map>()
              .map((e) => (e['label'] ?? '').toString())
              .where((s) => s.isNotEmpty)
              .toList()
          : <String>[],
    };
  }

  // Loan figures in paise; null when the device has no plan. Missing numbers become 0.
  static Map<String, dynamic>? parseLoan(dynamic raw) {
    if (raw is! Map) return null;
    int n(String k) => raw[k] is num ? (raw[k] as num).round() : 0;
    return {
      for (final k in const [
        'totalPrice',
        'downPayment',
        'instalmentAmount',
        'months',
        'paidCount',
        'outstanding',
        'overdueAmount',
        'overdueCount'
      ])
        k: n(k),
      'nextDue': raw['nextDue'] is String ? raw['nextDue'] : null,
    };
  }

  // The customer's own copy of the acknowledgement, with live loan figures.
  Future<Map<String, dynamic>> agreement(String token) async {
    final r = await _c.get(Uri.parse('$base/api/device/agreement'),
        headers: _auth(token));
    final m = await _json(r);
    return {...m, 'loan': parseLoan(m['loan'])};
  }

  Future<Map<String, dynamic>> enrol(
      {required String licenseKey,
      required String imei,
      required String model,
      required String phoneNumber,
      required String customerName,
      required String signatureText}) async {
    final r = await _c.post(Uri.parse('$base/api/device/enrol'),
        headers: {'content-type': 'application/json'},
        body: jsonEncode({
          'licenseKey': licenseKey,
          'imei': imei,
          'model': model,
          'phoneNumber': phoneNumber,
          'consent': {
            'customerName': customerName,
            'agreed': true,
            'signatureText': signatureText
          }
        }));
    return _json(r);
  }

  Future<List<Command>> fetchCommands(String token) async {
    final r = await _c.get(Uri.parse('$base/api/device/commands'),
        headers: _auth(token));
    if (!_ok(r)) throw _error(r);
    final list = jsonDecode(r.body) as List;
    return list
        .map((e) => Command(
            e['id'], e['type'], Map<String, dynamic>.from(e['payload'] ?? {})))
        .toList();
  }

  Future<void> ack(String token, int id,
      {required bool ok, String detail = ''}) async {
    final r = await _c.post(Uri.parse('$base/api/device/commands/$id/ack'),
        headers: _auth(token), body: jsonEncode({'ok': ok, 'detail': detail}));
    await _json(r);
  }

  // Pure decode of the /state payload: keeps all server fields and guarantees
  // typed, defaulted blockedPackages (List<String>) and cameraDisabled (bool).
  static Map<String, dynamic> parseState(Map<String, dynamic> m) {
    final raw = m['blockedPackages'];
    final blocked = raw is List ? raw.whereType<String>().toList() : <String>[];
    final rawN = m['pendingNotifications'];
    final notifs = rawN is List
        ? rawN
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList()
        : <Map<String, dynamic>>[];
    final rawR = m['restrictions'];
    final restr = <String, bool>{
      for (final k in restrictionKeys) k: rawR is Map && rawR[k] == true,
    };
    final rawO = m['offlineLockAfter'];
    return {
      ...m,
      'blockedPackages': blocked,
      'cameraDisabled': m['cameraDisabled'] == true,
      'pendingNotifications': notifs,
      'alarm': m['alarm'] == true,
      'restrictions': restr,
      'offlineLockAfter': rawO is String && rawO.isNotEmpty ? rawO : null,
      'loan': parseLoan(m['loan']),
    };
  }

  static const restrictionKeys = [
    'wifiConfig',
    'usbTransfer',
    'appInstall',
    'uninstall',
    'factoryReset',
    'safeBoot',
    'devOptions'
  ];

  Future<Map<String, dynamic>> getState(String token) async {
    final r = await _c.get(Uri.parse('$base/api/device/state'),
        headers: _auth(token));
    return parseState(await _json(r));
  }

  Future<void> reportApps(String token, List<Map<String, dynamic>> apps) async {
    final r = await _c.post(Uri.parse('$base/api/device/apps'),
        headers: _auth(token), body: jsonEncode({'apps': apps}));
    await _json(r);
  }

  Future<void> reportStatus(String token,
      {required bool locked,
      required bool deviceOwner,
      String? sim,
      Map<String, dynamic>? applied,
      bool? adminActive,
      Map<String, bool>? permissions}) async {
    final r = await _c.post(Uri.parse('$base/api/device/status'),
        headers: _auth(token),
        body: jsonEncode({
          'locked': locked,
          'deviceOwner': deviceOwner,
          'appVersion': appVersion,
          if (sim != null && sim.isNotEmpty) 'sim': sim,
          if (applied != null) 'applied': applied,
          if (adminActive != null) 'adminActive': adminActive,
          if (permissions != null) 'permissions': permissions,
        }));
    await _json(r);
  }

  Future<void> ackNotification(String token, int id) async {
    final r = await _c.post(Uri.parse('$base/api/device/notifications/$id/ack'),
        headers: _auth(token), body: jsonEncode({}));
    await _json(r);
  }

  Future<void> reportLocation(
      String token, double lat, double lng, double accuracy) async {
    final r = await _c.post(Uri.parse('$base/api/device/location'),
        headers: _auth(token),
        body: jsonEncode({'lat': lat, 'lng': lng, 'accuracy': accuracy}));
    await _json(r);
  }
}
