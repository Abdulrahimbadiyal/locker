import 'package:flutter/services.dart';

class LockBridge {
  static const _ch = MethodChannel('com.locker.app/lock');

  // Native calls 'smsCommand' after it enforces an accepted SMS lock/unlock.
  void setSmsCommandListener(void Function() onCommand) {
    _ch.setMethodCallHandler((call) async {
      if (call.method == 'smsCommand') onCommand();
      return null;
    });
  }

  // Returns and clears the last accepted SMS command ('LOCK' / 'UNLOCK') or null.
  Future<String?> takePendingSmsCommand() async {
    try {
      return await _ch.invokeMethod<String>('takePendingSmsCommand');
    } catch (_) {
      return null;
    }
  }

  Future<bool> isDeviceOwner() async =>
      (await _ch.invokeMethod<bool>('isDeviceOwner')) ?? false;
  Future<Map> deviceInfo() async =>
      (await _ch.invokeMethod<Map>('deviceInfo')) ?? {};
  Future<bool> isAdminActive() async {
    try {
      return (await _ch.invokeMethod<bool>('isAdminActive')) ?? false;
    } catch (_) {
      return false;
    }
  }

  // Blocks uninstall (Device Owner) or asks the customer to enable device admin (otherwise).
  Future<void> requestDeviceAdmin() async {
    try {
      await _ch.invokeMethod('requestDeviceAdmin');
    } catch (_) {/* best effort */}
  }

  // Lifts every control and gives up Device Owner, so the app can be uninstalled.
  Future<void> release() async {
    try {
      await _ch.invokeMethod('release');
    } catch (_) {/* best effort */}
  }

  // Safety Tracker: `sharedWith` is named in the always-visible notification.
  Future<void> startTracking(String base, String token, String sharedWith) async {
    try {
      await _ch.invokeMethod('startBackgroundService',
          {'base': base, 'token': token, 'sharedWith': sharedWith});
    } catch (_) {/* best effort */}
  }

  Future<void> stopTracking() async {
    try {
      await _ch.invokeMethod('stopBackgroundService');
    } catch (_) {/* best effort */}
  }

  Future<void> lock(String message) =>
      _ch.invokeMethod('lock', {'message': message});
  Future<void> unlock() => _ch.invokeMethod('unlock');

  Future<List<Map<String, dynamic>>> listApps() async {
    try {
      final res = await _ch.invokeMethod('listInstalledApps');
      return (res as List)
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> applyAppPolicy(List<String> blocked, bool cameraDisabled) async {
    try {
      await _ch.invokeMethod('applyAppPolicy',
          {'blocked': blocked, 'cameraDisabled': cameraDisabled});
    } catch (_) {/* not device owner or unsupported: no-op */}
  }

  // Download an APK (optionally device-authed with [token]) and install it. Silent as
  // Device Owner. Returns true once the install was committed.
  Future<bool> installApk(String url, {String? token}) async {
    try {
      return (await _ch.invokeMethod<bool>(
              'installApk', {'url': url, 'token': token})) ??
          false;
    } catch (_) {
      return false;
    }
  }

  Future<void> showNotification(String title, String body) async {
    try {
      await _ch
          .invokeMethod('showNotification', {'title': title, 'body': body});
    } catch (_) {/* best effort */}
  }

  Future<void> ringAlarm() async {
    try {
      await _ch.invokeMethod('ringAlarm');
    } catch (_) {/* best effort */}
  }

  Future<void> applyRestrictions(Map<String, bool> restrictions) async {
    try {
      await _ch
          .invokeMethod('applyRestrictions', {'restrictions': restrictions});
    } catch (_) {/* not device owner or unsupported: no-op */}
  }

  Future<String> reportSim() async {
    try {
      return (await _ch.invokeMethod<String>('readSim')) ?? '';
    } catch (_) {
      return '';
    }
  }

  // Returns {lat, lng, accuracy} or null when unavailable.
  Future<Map<String, double>?> readLocation() async {
    try {
      final r = await _ch.invokeMethod<Map>('readLocation');
      if (r == null) return null;
      final lat = (r['lat'] as num?)?.toDouble();
      final lng = (r['lng'] as num?)?.toDouble();
      if (lat == null || lng == null) return null;
      return {
        'lat': lat,
        'lng': lng,
        'accuracy': (r['accuracy'] as num?)?.toDouble() ?? 0.0
      };
    } catch (_) {
      return null;
    }
  }

  // Hands the raw SMS secret to native, which stores only sha256(secret) as hex so
  // the SMS receiver can verify inbound LOCKER:<cmd>:<ts>:<sig> commands offline.
  // (Dart has no crypto dependency, so hashing happens natively.)
  Future<void> startSmsListener(String rawSecret) async {
    try {
      await _ch.invokeMethod('startSmsListener', {'secret': rawSecret});
    } catch (_) {/* best effort */}
  }

  // Mirror the session (base + token) to native and start the foreground service, so
  // the lock/location reconcile keeps running when this app is backgrounded or killed.
  Future<void> startBackgroundService(String base, String token) async {
    try {
      await _ch.invokeMethod(
          'startBackgroundService', {'base': base, 'token': token});
    } catch (_) {/* best effort */}
  }

  // True when the device should self-lock because the offline deadline has passed.
  Future<bool> offlineLockCheck(int offlineLockAfterMillis) async {
    try {
      return (await _ch.invokeMethod<bool>('offlineLockCheck',
              {'offlineLockAfter': offlineLockAfterMillis})) ??
          false;
    } catch (_) {
      return false;
    }
  }
}
