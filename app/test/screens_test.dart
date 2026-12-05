import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:http/http.dart' as http;
import 'package:locker_app/api.dart';
import 'package:locker_app/enrol_screen.dart';
import 'package:locker_app/lock_screen.dart';
import 'package:locker_app/status_screen.dart';

const _preview = {
  'retailer': 'Test Mobiles Pvt Ltd',
  'model': 'Pixel 7',
  'termsVersion': '2026-11-28',
  'loan': {
    'totalPrice': 2500000,
    'downPayment': 500000,
    'instalmentAmount': 200000,
    'months': 10,
    'outstanding': 2000000,
    'overdueAmount': 600000,
    'overdueCount': 3,
    'nextDue': '2026-10-03'
  },
  'controls': [
    {'key': 'lock', 'label': 'Lock the device when instalments are overdue'}
  ],
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final native = <String>[];
  setUp(() {
    native.clear();
    for (final name in [
      'com.locker.app/lock',
      'plugins.it_nomads.com/flutter_secure_storage'
    ]) {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(MethodChannel(name), (call) async {
        native.add(call.method);
        if (call.method == 'deviceInfo')
          return {'model': 'Pixel 7', 'imei': ''};
        return null;
      });
    }
  });

  Future<List<http.Request>> pumpEnrol(WidgetTester t,
      {int previewStatus = 200, void Function(String)? onDone}) async {
    final reqs = <http.Request>[];
    final client = MockClient((req) async {
      reqs.add(req);
      if (req.url.path.endsWith('enrol-preview')) {
        return http.Response(
            jsonEncode(
                previewStatus == 200 ? _preview : {'error': 'unknown key'}),
            previewStatus);
      }
      return http.Response(
          jsonEncode({
            'deviceId': 1,
            'deviceToken': 'tok',
            'lockMessage': 'EMI overdue',
            'contactNumber': '1800',
            'smsSecret': 's'
          }),
          200);
    });
    t.view.physicalSize = const Size(
        1080, 4000); // tall enough that nothing is scrolled off-screen
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(MaterialApp(
        home: EnrolScreen(
            initialBase: 'http://x/',
            apiFor: (base) => DeviceApi(base, client: client),
            onEnrolled: (b, tok, m, c) => onDone?.call('$b|$tok|$c'))));
    return reqs;
  }

  bool enabled(WidgetTester t, String key) =>
      t.widget<FilledButton>(find.byKey(Key(key))).onPressed != null;

  testWidgets(
      'setup: code, then loan acknowledgement; activation needs name AND tick',
      (t) async {
    String? done;
    final reqs = await pumpEnrol(t, onDone: (s) => done = s);
    expect(enabled(t, 'continue'), false); // no code yet
    expect(find.byKey(const Key('server')),
        findsNothing); // server field is tucked away
    await t.enterText(find.byKey(const Key('code')), ' LK-ABC ');
    await t.pump();
    await t.tap(find.byKey(const Key('continue')));
    await t.pumpAndSettle();

    expect(find.text('Loan acknowledgement'), findsOneWidget);
    expect(find.textContaining('Test Mobiles Pvt Ltd'), findsOneWidget);
    expect(find.text('10 × ₹2,000'), findsOneWidget);
    expect(find.text('₹20,000'), findsOneWidget);
    expect(find.text('₹6,000 (3)'), findsOneWidget);
    expect(find.textContaining('Lock the device when instalments are overdue'),
        findsOneWidget);
    expect(reqs.where((r) => r.url.path.endsWith('/enrol')),
        isEmpty); // nothing activated by looking

    expect(enabled(t, 'activate'), false);
    await t.tap(find.byKey(const Key('agree')));
    await t.pump();
    expect(enabled(t, 'activate'), false); // ticked but unsigned
    await t.enterText(find.byKey(const Key('name')), '   ');
    await t.pump();
    expect(enabled(t, 'activate'), false); // blank name is not a signature
    await t.enterText(find.byKey(const Key('name')), 'Ravi Kumar');
    await t.pump();
    expect(enabled(t, 'activate'), true);
    await t.tap(find.byKey(const Key('agree')));
    await t.pump();
    expect(enabled(t, 'activate'), false); // signed but un-ticked
    await t.tap(find.byKey(const Key('agree')));
    await t.pump();
    await t.tap(find.byKey(const Key('activate')));
    await t.pumpAndSettle();

    final enrol =
        jsonDecode(reqs.singleWhere((r) => r.url.path.endsWith('/enrol')).body);
    expect(enrol['licenseKey'], 'LK-ABC');
    expect(enrol['consent'], {
      'customerName': 'Ravi Kumar',
      'agreed': true,
      'signatureText': 'Ravi Kumar'
    });
    expect(done,
        'http://x|tok|1800'); // trailing slash trimmed from the server URL
    expect(native, contains('startSmsListener'));
  });

  testWidgets('setup: a wrong code explains itself and stays on step 1',
      (t) async {
    await pumpEnrol(t, previewStatus: 400);
    await t.enterText(find.byKey(const Key('code')), 'LK-NOPE');
    await t.pump();
    await t.tap(find.byKey(const Key('continue')));
    await t.pumpAndSettle();
    expect(find.textContaining('not recognised'), findsOneWidget);
    expect(find.text('Loan acknowledgement'), findsNothing);
  });

  testWidgets('lock screen shows message, amount due, source, and dials',
      (t) async {
    await t.pumpWidget(const MaterialApp(
        home: LockScreen(
            message: 'Pay at the store',
            contact: '1800',
            amountDue: 600000,
            source: 'sms')));
    expect(find.text('Device Locked'), findsOneWidget);
    expect(find.text('Pay at the store'), findsOneWidget);
    expect(find.byKey(const Key('amountDue')), findsOneWidget);
    expect(find.text('₹6,000'), findsOneWidget);
    expect(find.text('LOCKED VIA SMS'), findsOneWidget);
    await t.tap(find.text('Emergency call'));
    await t.tap(find.textContaining('Call support'));
    expect(native.where((m) => m == 'dial').length, 2);
  });

  testWidgets(
      'lock screen with no plan shows no amount; back cannot dismiss it',
      (t) async {
    await t.pumpWidget(const MaterialApp(
        home: LockScreen(message: 'EMI overdue', contact: '')));
    expect(find.byKey(const Key('amountDue')), findsNothing);
    expect(find.textContaining('Call support'), findsNothing);
    expect(find.text('Emergency call'), findsOneWidget); // always there
    expect(t.widget<PopScope>(find.byType(PopScope)).canPop, false);
  });

  testWidgets('home screen shows the loan and which controls are active',
      (t) async {
    await t.pumpWidget(MaterialApp(
        home: StatusScreen(
            contact: '1800',
            blockedCount: 2,
            cameraDisabled: true,
            restrictionCount: 1,
            loan: const {
          'outstanding': 1400000,
          'instalmentAmount': 200000,
          'months': 10,
          'paidCount': 3,
          'overdueCount': 0,
          'overdueAmount': 0,
          'nextDue': '2027-01-03'
        })));
    expect(find.text('₹14,000'), findsOneWidget);
    expect(find.text('3 of 10'), findsOneWidget);
    expect(find.text('2 apps suspended'), findsOneWidget);
    expect(find.text('Camera disabled'), findsOneWidget);
    expect(find.text('1 restriction on'), findsOneWidget);
    expect(find.textContaining('good standing'), findsOneWidget);
    expect(find.text('Overdue now'), findsNothing);
  });
}
