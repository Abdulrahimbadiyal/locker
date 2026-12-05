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
      return http.Response(
          jsonEncode({
            'deviceId': 1,
            'deviceToken': 'tok',
            'lockMessage': 'EMI overdue',
            'contactNumber': '9'
          }),
          200);
    });
    final api = DeviceApi('http://x', client: client);
    final r = await api.enrol(
        licenseKey: 'LK',
        imei: '1',
        model: 'm',
        phoneNumber: '9',
        customerName: 'C',
        signatureText: 'C');
    expect(body['consent']['agreed'], true);
    expect(r['deviceToken'], 'tok');
  });

  test('fetchCommands parses command list', () async {
    final client = MockClient((req) async => http.Response(
        jsonEncode([
          {
            'id': 5,
            'type': 'LOCK',
            'payload': {'message': 'EMI overdue'}
          }
        ]),
        200));
    final cmds =
        await DeviceApi('http://x', client: client).fetchCommands('tok');
    expect(cmds.single.type, 'LOCK');
    expect(cmds.single.payload['message'], 'EMI overdue');
  });

  test('non-2xx throws ApiException', () async {
    final client = MockClient(
        (req) async => http.Response(jsonEncode({'error': 'bad token'}), 401));
    expect(() => DeviceApi('http://x', client: client).fetchCommands('t'),
        throwsA(isA<ApiException>()));
  });

  test('parseState reads blockedPackages and cameraDisabled', () {
    final s = DeviceApi.parseState({
      'locked': false,
      'lockMessage': 'x',
      'contact': 'y',
      'blockedPackages': ['com.instagram.android'],
      'cameraDisabled': true
    });
    expect(s['blockedPackages'], contains('com.instagram.android'));
    expect(s['cameraDisabled'], true);
    expect(s['locked'], false);
  });

  test('parseState defaults when policy fields are missing', () {
    final s = DeviceApi.parseState({'locked': true});
    expect(s['blockedPackages'], isEmpty);
    expect(s['cameraDisabled'], false);
  });

  test('reportApps posts the apps list', () async {
    late Map body;
    late String path;
    final client = MockClient((req) async {
      body = jsonDecode(req.body);
      path = req.url.path;
      return http.Response(jsonEncode({'ok': true}), 200);
    });
    await DeviceApi('http://x', client: client).reportApps('tok', [
      {'package': 'a.b', 'label': 'A', 'system': false}
    ]);
    expect(path, '/api/device/apps');
    expect((body['apps'] as List).single['package'], 'a.b');
  });

  test('parseState defaults and reads phase 3-5 fields', () {
    final d = DeviceApi.parseState({'locked': false});
    expect(d['pendingNotifications'], isEmpty);
    expect(d['alarm'], false);
    expect(d['offlineLockAfter'], isNull);
    expect((d['restrictions'] as Map).length, 7);
    expect((d['restrictions'] as Map)['wifiConfig'], false);

    final s = DeviceApi.parseState({
      'pendingNotifications': [
        {'id': 3, 'title': 'T', 'body': 'B', 'kind': 'due'}
      ],
      'alarm': true,
      'restrictions': {'wifiConfig': true, 'factoryReset': true},
      'offlineLockAfter': '2026-12-01T00:00:00.000Z',
    });
    expect((s['pendingNotifications'] as List).single['id'], 3);
    expect(s['alarm'], true);
    expect((s['restrictions'] as Map)['wifiConfig'], true);
    expect((s['restrictions'] as Map)['usbTransfer'], false);
    expect(s['offlineLockAfter'], '2026-12-01T00:00:00.000Z');
  });

  test('ackNotification, reportLocation and sim hit the right endpoints',
      () async {
    final seen = <String>[];
    Map? statusBody;
    final client = MockClient((req) async {
      seen.add('${req.method} ${req.url.path}');
      if (req.url.path.endsWith('/status')) statusBody = jsonDecode(req.body);
      return http.Response('{}', 200);
    });
    final api = DeviceApi('http://x', client: client);
    await api.ackNotification('t', 7);
    await api.reportLocation('t', 1.5, 2.5, 10);
    await api.reportStatus('t', locked: false, deviceOwner: true, sim: 'abc');
    expect(seen, [
      'POST /api/device/notifications/7/ack',
      'POST /api/device/location',
      'POST /api/device/status'
    ]);
    expect(statusBody!['sim'], 'abc');
  });
}
