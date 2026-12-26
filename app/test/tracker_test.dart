import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:locker_app/api.dart';
import 'package:locker_app/permissions.dart';
import 'package:locker_app/tracker_root.dart';

class _AllGranted extends Permissions {
  @override
  Future<bool> isGranted(String key) async => true;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final native = <String>[], posts = <String>[];
  final acks = <int, Map>{};
  var service = 'tracker';
  var commands = <Map>[];

  setUp(() {
    native.clear();
    posts.clear();
    acks.clear();
    service = 'tracker';
    commands = [];
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    m.setMockMethodCallHandler(const MethodChannel('com.locker.app/lock'), (c) async {
      native.add(c.method);
      return switch (c.method) {
        'deviceInfo' => {'imei': '', 'model': 'Pixel'},
        'readLocation' => {'lat': 12.9, 'lng': 77.6, 'accuracy': 5.0},
        'readSim' => 'sim',
        _ => null,
      };
    });
    m.setMockMethodCallHandler(
        const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
        (c) async => null);
  });

  DeviceApi api() => DeviceApi('http://t', client: MockClient((r) async {
        final p = r.url.path;
        if (r.method == 'POST') posts.add(p);
        Object body = {'ok': true};
        if (p.endsWith('enrol-preview')) {
          body = {'retailer': 'City Phones', 'serviceType': service, 'controls': []};
        } else if (p.endsWith('/enrol')) {
          body = {'deviceToken': 'tok', 'contactNumber': '99', 'smsSecret': 's'};
        } else if (p.endsWith('/state')) {
          body = {'locked': true, 'controls': {'location': true}, 'contact': '99',
            'clientUpdate': {'versionCode': 999, 'url': 'https://x/downloads/locker-client.apk'}};
        } else if (p.endsWith('/commands')) {
          body = commands;
          commands = [];
        } else if (p.endsWith('/ack')) {
          acks[int.parse(p.split('/')[4])] = jsonDecode(r.body) as Map;
        }
        return http.Response(jsonEncode(body), 200);
      }));

  Future<void> open(WidgetTester t) async {
    t.view.physicalSize = const Size(1200, 4000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: TrackerRoot(api: api(), permissions: _AllGranted())));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const Key('code')), 'LK-1');
    await t.pump();
    await t.tap(find.byKey(const Key('continue')));
    await t.pumpAndSettle();
  }

  Future<void> activate(WidgetTester t) async {
    await open(t);
    await t.enterText(find.byKey(const Key('name')), 'Asha');
    await t.tap(find.byKey(const Key('agree')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('activate')));
    await t.pumpAndSettle();
  }

  testWidgets('needs consent, then shares location and never controls the phone', (t) async {
    await open(t);
    expect(find.textContaining('City Phones'), findsWidgets);
    expect(t.widget<FilledButton>(find.byKey(const Key('activate'))).onPressed, isNull);
    commands = [
      {'id': 1, 'type': 'LOCK', 'payload': {}},
      {'id': 2, 'type': 'INSTALL_APP', 'payload': {'url': '/x'}},
      {'id': 3, 'type': 'PING', 'payload': {'locate': true}},
    ];
    await t.enterText(find.byKey(const Key('name')), 'Asha');
    await t.tap(find.byKey(const Key('agree')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('activate')));
    await t.pumpAndSettle();
    expect(find.text('Location sharing is on'), findsOneWidget);
    expect(posts, contains('/api/device/location'));
    expect(native, contains('startBackgroundService'));
    for (final m in ['lock', 'installApk', 'requestDeviceAdmin', 'listInstalledApps', 'startSmsListener', 'applyAppPolicy']) {
      expect(native, isNot(contains(m)));
    }
    expect([acks[1]!['ok'], acks[2]!['ok'], acks[3]!['ok']], [false, false, true]);
    // the EMI app's update must not be offered here
    expect(find.text('Update available'), findsNothing);
  });

  testWidgets('an EMI code is refused', (t) async {
    service = 'emi';
    await open(t);
    expect(find.textContaining('Install the Locker app'), findsOneWidget);
    expect(find.byKey(const Key('activate')), findsNothing);
  });

  testWidgets('release ends sharing', (t) async {
    await activate(t);
    commands = [{'id': 9, 'type': 'RELEASE', 'payload': {}}];
    await t.pump(const Duration(seconds: 16));
    await t.pumpAndSettle();
    expect(find.text('Sharing has ended'), findsOneWidget);
    expect(native, contains('stopBackgroundService'));
  });
}
