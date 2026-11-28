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
      default:
        return 'pong';
    }
  }
}
