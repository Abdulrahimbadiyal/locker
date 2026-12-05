import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:locker_admin/api.dart';
import 'package:locker_admin/money.dart';
import 'package:locker_admin/screens/login.dart';

void main() {
  group('money', () {
    test('Indian grouping of paise', () {
      expect(rupees(0), '₹0');
      expect(rupees(400000), '₹4,000');
      expect(rupees(4000000), '₹40,000');
      expect(rupees(100000000), '₹10,00,000');
      expect(rupees(-500000), '₹-5,000');
    });
  });

  group('AdminApi', () {
    test('login stores the bearer token and sends it on later calls', () async {
      String? sentAuth;
      final client = MockClient((req) async {
        if (req.url.path == '/api/admin/login') {
          return http.Response(
            jsonEncode({'id': 1, 'role': 'super', 'token': 'TKN'}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        sentAuth = req.headers['authorization'];
        return http.Response(
          jsonEncode([]),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final api = AdminApi('https://x', client: client);
      final me = await api.login('a@b.c', 'pw');
      expect(me['token'], 'TKN');
      expect(api.token, 'TKN');
      await api.devices();
      expect(sentAuth, 'Bearer TKN');
    });

    test('surfaces the server error message', () async {
      final client = MockClient(
        (req) async => http.Response(
          jsonEncode({'error': 'invalid credentials'}),
          401,
          headers: {'content-type': 'application/json'},
        ),
      );
      final api = AdminApi('https://x', client: client);
      expect(
        () => api.login('a', 'b'),
        throwsA(predicate((e) => e.toString() == 'invalid credentials')),
      );
    });

    test(
      'app-policy sends blockedPackages (the field the server expects)',
      () async {
        Map<String, dynamic>? body;
        final client = MockClient((req) async {
          body = jsonDecode(req.body);
          return http.Response(
            jsonEncode({'ok': true}),
            200,
            headers: {'content-type': 'application/json'},
          );
        });
        final api = AdminApi('https://x', token: 't', client: client);
        await api.setAppPolicy(5, ['com.foo'], true);
        expect(body!['blockedPackages'], ['com.foo']);
        expect(body!['cameraDisabled'], true);
      },
    );
  });

  testWidgets('login screen validates and calls onLoggedIn with a token', (
    tester,
  ) async {
    AdminApi? got;
    final client = MockClient((req) async {
      if (req.url.path == '/api/admin/login') {
        return http.Response(
          jsonEncode({'id': 1, 'role': 'super', 'token': 'TKN'}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      // profile
      return http.Response(
        jsonEncode({'id': 1, 'role': 'super', 'capabilities': []}),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    // LoginScreen builds its own AdminApi; to test through it we override via a wrapper.
    await tester.pumpWidget(
      MaterialApp(
        home: _LoginHarness(
          client: client,
          onLoggedIn: (api, me) async => got = api,
        ),
      ),
    );
    await tester.enterText(find.byKey(const Key('email')), 'a@b.c');
    await tester.enterText(find.byKey(const Key('password')), 'secret12');
    await tester.tap(find.byKey(const Key('login')));
    await tester.pumpAndSettle();
    expect(got, isNotNull);
    expect(got!.token, 'TKN');
  });
}

/// LoginScreen makes its own AdminApi, so this harness injects a mock client by
/// replacing the default http client through a subclassed screen is not possible;
/// instead we drive the same code path by exposing a seam here.
class _LoginHarness extends StatelessWidget {
  final http.Client client;
  final Future<void> Function(AdminApi, Map<String, dynamic>) onLoggedIn;
  const _LoginHarness({required this.client, required this.onLoggedIn});
  @override
  Widget build(BuildContext context) =>
      LoginScreen(onLoggedIn: onLoggedIn, httpClient: client);
}
