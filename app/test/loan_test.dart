import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:http/http.dart' as http;
import 'package:locker_app/api.dart';
import 'package:locker_app/app_state.dart';
import 'package:locker_app/money.dart';

void main() {
  test('rupees formats paise with Indian grouping', () {
    expect(rupees(200000), '₹2,000');
    expect(rupees(2000000), '₹20,000');
    expect(rupees(10000000), '₹1,00,000');
    expect(rupees(123456700), '₹12,34,567');
    expect(rupees(50000), '₹500');
    expect(rupees(0), '₹0');
    expect(rupees(null), '₹0');
  });

  test('parseState carries the loan; a missing or malformed loan is null', () {
    final s = DeviceApi.parseState({
      'locked': true,
      'loan': {
        'outstanding': 2000000,
        'overdueAmount': 600000,
        'overdueCount': 3,
        'instalmentAmount': 200000,
        'months': 10,
        'nextDue': '2026-10-03'
      }
    });
    expect(s['loan']['overdueAmount'], 600000);
    expect(s['loan']['nextDue'], '2026-10-03');
    expect(s['loan']['paidCount'], 0); // absent number defaults to 0
    expect(DeviceApi.parseState({'locked': false})['loan'], isNull);
    expect(
        DeviceApi.parseState({'locked': false, 'loan': 'x'})['loan'], isNull);
  });

  test('enrolPreview posts the code in the body and flattens control labels',
      () async {
    late http.Request seen;
    final client = MockClient((req) async {
      seen = req;
      return http.Response(
          jsonEncode({
            'retailer': 'Test Mobiles',
            'model': 'Pixel 7',
            'termsVersion': 'v1',
            'loan': {
              'outstanding': 2000000,
              'months': 10,
              'instalmentAmount': 200000
            },
            'controls': [
              {'key': 'lock', 'label': 'Lock the device'},
              {'key': 'x'},
              'junk'
            ]
          }),
          200);
    });
    final p = await DeviceApi('http://x', client: client).enrolPreview('LK-1');
    expect(seen.url.path, '/api/device/enrol-preview');
    expect(seen.url.query, isEmpty); // the code never goes in the URL
    expect(jsonDecode(seen.body)['licenseKey'], 'LK-1');
    expect(p['controls'], ['Lock the device']);
    expect(p['loan']['outstanding'], 2000000);
  });

  test('enrolPreview surfaces the server error', () async {
    final client = MockClient((req) async =>
        http.Response(jsonEncode({'error': 'unknown key'}), 400));
    expect(
        () => DeviceApi('http://x', client: client).enrolPreview('bad'),
        throwsA(isA<ApiException>()
            .having((e) => e.message, 'message', 'unknown key')));
  });

  test('reportStatus sends what the phone actually enforced', () async {
    late Map body;
    final client = MockClient((req) async {
      body = jsonDecode(req.body);
      return http.Response('{"ok":true}', 200);
    });
    final st = AppState()
      ..setPolicy(
          blocked: ['com.instagram.android'],
          camera: true,
          restr: {'factoryReset': true, 'safeBoot': false})
      ..setLocked(true, source: 'sms');
    await DeviceApi('http://x', client: client).reportStatus('t',
        locked: true, deviceOwner: true, applied: st.applied());
    expect(body['applied']['blockedPackages'], ['com.instagram.android']);
    expect(body['applied']['cameraDisabled'], true);
    expect(body['applied']['restrictions'], ['factoryReset']);
    expect(body['applied']['lockSource'], 'sms');
  });

  test(
      'a phone that is not Device Owner never claims app blocks or restrictions',
      () {
    final st = AppState()
      ..setPolicy(
          blocked: ['com.instagram.android'],
          camera: true,
          restr: {'factoryReset': true})
      ..setLocked(true);
    final a = st.applied(enforced: false);
    expect(a['blockedPackages'], isEmpty);
    expect(a['cameraDisabled'], false);
    expect(a['restrictions'], isEmpty);
    expect(a['lockSource'],
        'admin'); // the lock screen itself is still shown and reported
  });

  test('release wipes the session and every control from app state', () {
    final s = AppState()
      ..setSession('tok')
      ..setPolicy(blocked: ['a.b'], camera: true, restr: {'factoryReset': true})
      ..setLocked(true);
    expect(s.applyCommand(Command(9, 'RELEASE', {})), 'released');
    s.release();
    expect(s.token, isNull);
    expect(s.locked, false);
    expect(s.released, true);
    expect(s.blockedPackages, isEmpty);
    expect(s.restrictions, isEmpty);
    s.setSession('tok2'); // re-activated later with a new code
    expect(s.released, false);
  });

  test('amount due is the overdue amount, else the balance, else nothing', () {
    final s = AppState();
    expect(s.amountDue, isNull);
    s.setLoan({'outstanding': 2000000, 'overdueAmount': 600000});
    expect(s.amountDue, 600000);
    s.setLoan({'outstanding': 1400000, 'overdueAmount': 0});
    expect(s.amountDue, 1400000);
  });

  test('lock source follows how the lock arrived and clears on unlock', () {
    final s = AppState();
    s.applyCommand(Command(1, 'LOCK', {'reason': 'overdue'}));
    expect(s.lockSource, 'auto');
    expect(s.applied()['lockSource'], 'auto');
    s.applyCommand(Command(2, 'UNLOCK', {}));
    expect(s.applied()['lockSource'], isNull);
    s.applyCommand(Command(3, 'LOCK', {}));
    expect(s.lockSource, 'admin');
    s.setLocked(false);
    s.setLocked(true); // server reconcile with no command seen
    expect(s.lockSource, 'admin');
    s.setLocked(true, source: 'offline');
    expect(s.lockSource, 'offline');
  });
}
