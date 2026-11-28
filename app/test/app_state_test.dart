import 'package:flutter_test/flutter_test.dart';
import 'package:locker_app/api.dart';
import 'package:locker_app/app_state.dart';

void main() {
  test('applyCommand maps lock and unlock', () {
    final s = AppState();
    expect(s.locked, false);
    final d1 = s.applyCommand(Command(1, 'LOCK', {'message': 'EMI overdue'}));
    expect(s.locked, true);
    expect(s.lockMessage, 'EMI overdue');
    expect(d1, 'locked');
    final d2 = s.applyCommand(Command(2, 'UNLOCK', {}));
    expect(s.locked, false);
    expect(d2, 'unlocked');
    expect(s.applyCommand(Command(3, 'PING', {})), 'pong');
  });
}
