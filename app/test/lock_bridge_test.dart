import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:locker_app/lock_bridge.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('com.locker.app/lock');
  final calls = <String>[];

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'isDeviceOwner') return false;
      if (call.method == 'deviceInfo') return {'model': 'Pixel', 'imei': ''};
      return null;
    });
  });

  test('bridge calls native method names', () async {
    final b = LockBridge();
    expect(await b.isDeviceOwner(), false);
    await b.lock('EMI overdue');
    await b.unlock();
    expect(calls, containsAll(['isDeviceOwner', 'lock', 'unlock']));
  });
}
