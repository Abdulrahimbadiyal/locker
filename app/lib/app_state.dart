import 'package:flutter/foundation.dart';
import 'api.dart';
import 'config.dart';

class AppState extends ChangeNotifier {
  String? token;
  bool locked = false;
  String lockMessage = 'EMI overdue';
  String contact = '';
  // Why the phone is locked: admin, auto (overdue), sms or offline.
  String lockSource = 'admin';
  Map<String, dynamic>? loan;
  List<String> blockedPackages = const [];
  bool cameraDisabled = false;
  List<String> restrictions = const [];
  // Which controls the admin enabled for this device (default all on until /state says).
  bool locationEnabled = true;

  void setControls(dynamic c) {
    if (c is Map && c['location'] is bool) locationEnabled = c['location'] as bool;
  }

  // A newer client build is available on the server (from /state clientUpdate).
  bool updateAvailable = false;
  String? updateUrl;
  String updateVersion = '';

  void setUpdate(dynamic u) {
    final was = updateAvailable;
    if (u is Map && u['versionCode'] is int && (u['versionCode'] as int) > appVersionCode) {
      updateAvailable = true;
      updateUrl = u['url']?.toString();
      updateVersion = (u['versionName'] ?? '').toString();
    } else {
      updateAvailable = false;
      updateUrl = null;
    }
    if (was != updateAvailable) notifyListeners();
  }

  // What the lock screen asks for: the overdue amount, else the whole balance. Null with no plan.
  int? get amountDue {
    final l = loan;
    if (l == null) return null;
    final over = l['overdueAmount'] as int? ?? 0;
    return over > 0 ? over : (l['outstanding'] as int? ?? 0);
  }

  // Set once the financier has released this phone; the app then only says so.
  bool released = false;

  void release() {
    token = null;
    locked = false;
    released = true;
    loan = null;
    blockedPackages = const [];
    cameraDisabled = false;
    restrictions = const [];
    notifyListeners();
  }

  void setLoan(Map<String, dynamic>? l) {
    loan = l;
    notifyListeners();
  }

  void setPolicy(
      {required List<String> blocked,
      required bool camera,
      required Map<String, bool> restr}) {
    blockedPackages = blocked;
    cameraDisabled = camera;
    restrictions = [
      for (final e in restr.entries)
        if (e.value) e.key
    ];
    notifyListeners();
  }

  // The state this phone has actually enforced, reported so the console can verify each control.
  // App blocks and restrictions only take effect as Device Owner, so a phone that is not
  // one reports none of them as enforced, whatever policy it received.
  Map<String, dynamic> applied({bool enforced = true}) => {
        'blockedPackages': enforced ? blockedPackages : const <String>[],
        'cameraDisabled': enforced && cameraDisabled,
        'restrictions': enforced ? restrictions : const <String>[],
        'lockSource': locked ? lockSource : null,
        'lockMessage': lockMessage,
      };

  void setSession(String t, {String? message, String? contactNumber}) {
    token = t;
    released = false;
    if (message != null) lockMessage = message;
    if (contactNumber != null) contact = contactNumber;
    notifyListeners();
  }

  void setLocked(bool v, {String? source}) {
    if (v && source != null) lockSource = source;
    if (v && !locked && source == null) lockSource = 'admin';
    locked = v;
    notifyListeners();
  }

  String applyCommand(Command c) {
    switch (c.type) {
      case 'LOCK':
        locked = true;
        lockSource = c.payload['reason'] == 'overdue' ? 'auto' : 'admin';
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
      case 'RELEASE':
        return 'released';
      case 'REMIND':
        return 'reminded';
      case 'ALARM':
        return 'alarm';
      default:
        return 'pong';
    }
  }
}
