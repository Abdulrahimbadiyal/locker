import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:http/http.dart' as http;
import 'package:locker_app/api.dart';

void main() {
  test('enrol sends consent.agreed true and returns token', () async {
    late Map body;
    final client = MockClient((req) async {
      body = jsonDecode(req.body);
      return http.Response(jsonEncode({'deviceId': 1, 'deviceToken': 'tok', 'lockMessage': 'EMI overdue', 'contactNumber': '9'}), 200);
    });
    final api = DeviceApi('http://x', client: client);
    final r = await api.enrol(licenseKey: 'LK', imei: '1', model: 'm', phoneNumber: '9', customerName: 'C', signatureText: 'C');
    expect(body['consent']['agreed'], true);
    expect(r['deviceToken'], 'tok');
  });

  test('fetchCommands parses command list', () async {
    final client = MockClient((req) async =>
        http.Response(jsonEncode([{'id': 5, 'type': 'LOCK', 'payload': {'message': 'EMI overdue'}}]), 200));
    final cmds = await DeviceApi('http://x', client: client).fetchCommands('tok');
    expect(cmds.single.type, 'LOCK');
    expect(cmds.single.payload['message'], 'EMI overdue');
  });

  test('non-2xx throws ApiException', () async {
    final client = MockClient((req) async => http.Response(jsonEncode({'error': 'bad token'}), 401));
    expect(() => DeviceApi('http://x', client: client).fetchCommands('t'), throwsA(isA<ApiException>()));
  });
}
