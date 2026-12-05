import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:locker_app/permissions.dart';
import 'package:locker_app/permissions_screen.dart';

/// In-memory stand-in for the platform permission calls.
class FakePermissions extends Permissions {
  final Map<String, bool> state;
  FakePermissions(this.state);
  @override
  Future<bool> isGranted(String key) async => state[key] == true;
  @override
  Future<bool> request(String key) async {
    state[key] = true;
    return true;
  }
}

void main() {
  testWidgets('Continue is blocked until every required permission is granted',
      (tester) async {
    final perms = FakePermissions({});
    var done = false;
    await tester.pumpWidget(MaterialApp(
      home: PermissionsScreen(
          permissions: perms, onDone: () => done = true, autoStart: false),
    ));
    await tester.pumpAndSettle();

    // The catalogue renders (first card on screen; the rest build on scroll).
    expect(find.byKey(Key('perm_${permSteps.first.key}')), findsOneWidget);

    // Continue disabled while required permissions are missing.
    final cont =
        tester.widget<FilledButton>(find.byKey(const Key('perms_continue')));
    expect(cont.onPressed, isNull);
    expect(done, isFalse);

    // Allow all, then Continue fires onDone.
    await tester.tap(find.byKey(const Key('grant_all')));
    await tester.pumpAndSettle();
    final cont2 =
        tester.widget<FilledButton>(find.byKey(const Key('perms_continue')));
    expect(cont2.onPressed, isNotNull);
    await tester.tap(find.byKey(const Key('perms_continue')));
    await tester.pump();
    expect(done, isTrue);
  });

  testWidgets('granting only the required steps is enough to continue',
      (tester) async {
    // Every blocking step granted, the optional ones left off.
    final granted = {
      for (final s in permSteps)
        if (s.blocking) s.key: true
    };
    final perms = FakePermissions(granted);
    await tester.pumpWidget(MaterialApp(
      home: PermissionsScreen(
          permissions: perms, onDone: () {}, autoStart: false),
    ));
    await tester.pumpAndSettle();
    final cont =
        tester.widget<FilledButton>(find.byKey(const Key('perms_continue')));
    expect(cont.onPressed, isNotNull);
  });

  testWidgets('autoStart asks for every permission as soon as the screen opens',
      (tester) async {
    final perms = FakePermissions({});
    await tester.pumpWidget(MaterialApp(
        home: PermissionsScreen(permissions: perms, onDone: () {})));
    await tester.pumpAndSettle();
    // No tap needed: every step was requested and granted by the fake.
    for (final s in permSteps) {
      expect(perms.state[s.key], isTrue, reason: '${s.key} was not requested');
    }
    expect(find.text('${permSteps.length} of ${permSteps.length} allowed'),
        findsOneWidget);
    expect(find.byKey(const Key('grant_all')), findsNothing);
    final cont =
        tester.widget<FilledButton>(find.byKey(const Key('perms_continue')));
    expect(cont.onPressed, isNotNull);
  });

  testWidgets('an activated phone sees the "missing permissions" wording',
      (tester) async {
    final perms = FakePermissions({});
    await tester.pumpWidget(MaterialApp(
        home: PermissionsScreen(
            permissions: perms,
            onDone: () {},
            autoStart: false,
            enrolled: true)));
    await tester.pumpAndSettle();
    expect(find.text('Allow the missing permissions'), findsOneWidget);
    expect(find.text('ACTION NEEDED'), findsOneWidget);
  });

  test('grantMap reports every documented key', () async {
    final perms = FakePermissions({'notifications': true, 'sms': true});
    final map = await perms.grantMap();
    // Note: deviceAdmin/deviceOwner come from the bridge; the fake leaves them false.
    for (final k in const [
      'notifications',
      'location',
      'backgroundLocation',
      'phone',
      'sms',
      'overlay',
      'batteryUnrestricted'
    ]) {
      expect(map.containsKey(k), isTrue, reason: 'missing $k');
    }
    expect(map['notifications'], isTrue);
    expect(map['location'], isFalse);
  });
}
