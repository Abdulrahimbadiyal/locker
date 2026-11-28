import 'package:flutter/foundation.dart';
import 'api.dart';

class AppState extends ChangeNotifier {
  String? token;
  bool locked = false;
  String lockMessage = 'EMI overdue';
  String contact = '';

  void setSession(String t, {String? message, String? contactNumber}) {
    token = t;
    if (message != null) lockMessage = message;
    if (contactNumber != null) contact = contactNumber;
    notifyListeners();
  }

  void setLocked(bool v) {
    locked = v;
    notifyListeners();
  }

  String applyCommand(Command c) {
    switch (c.type) {
      case 'LOCK':
        locked = true;
        if (c.payload['message'] != null) lockMessage = c.payload['message'];
        notifyListeners();
        return 'locked';
      case 'UNLOCK':
        locked = false;
        notifyListeners();
        return 'unlocked';
      case 'SET_MESSAGE':
        final m = c.payload['lockMessage'];
        final n = c.payload['contactNumber'];
        if (m is String && m.isNotEmpty) lockMessage = m;
        if (n is String) contact = n;
        notifyListeners();
        return 'message set';
      case 'REMIND':
        return 'reminded';
      case 'ALARM':
        return 'alarm';
      default:
        return 'pong';
    }
  }
}
