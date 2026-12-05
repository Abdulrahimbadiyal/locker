import 'package:permission_handler/permission_handler.dart';
import 'lock_bridge.dart';

/// One permission the lock app needs, with the plain-language reason shown to
/// the customer before it is requested. `blocking` ones are required for the
/// app to do its job; the rest improve reliability.
class PermStep {
  final String key; // stable id, also the key reported to the server
  final String title; // short label
  final String why; // one-line rationale shown on the card
  final bool blocking; // true: enrolment should not proceed without it
  final bool
      runtime; // true: a permission_handler permission; false: native/settings step
  const PermStep(this.key, this.title, this.why,
      {this.blocking = true, this.runtime = true});
}

/// The onboarding catalogue, in the order the customer is walked through it.
/// Order matters: ask for the foreground grants first, then the settings-screen
/// ones (overlay, battery, device admin) that leave the app.
const List<PermStep> permSteps = [
  PermStep('notifications', 'Notifications',
      'Show payment reminders and lock messages from your financer.'),
  PermStep('phone', 'Phone',
      'Read the device identity (IMEI) so this phone can be matched to your loan.'),
  PermStep('location', 'Location',
      'Let your financer locate the phone if it is lost or payments stop.'),
  PermStep('backgroundLocation', 'Background location',
      'Keep location available when the app is closed.',
      blocking: false),
  PermStep('sms', 'SMS',
      'Receive lock/unlock commands by SMS when the phone has no internet.'),
  PermStep('overlay', 'Display over other apps',
      'Show the lock screen on top of everything when the phone is locked.',
      runtime: false),
  PermStep('batteryUnrestricted', 'Unrestricted battery',
      'Stop Android from killing the lock service in the background.',
      runtime: false, blocking: false),
  PermStep('deviceAdmin', 'Device administrator',
      'Allow locking and protect the app from being removed.',
      runtime: false),
];

Permission? _permFor(String key) {
  switch (key) {
    case 'notifications':
      return Permission.notification;
    case 'phone':
      return Permission.phone;
    case 'location':
      return Permission.locationWhenInUse;
    case 'backgroundLocation':
      return Permission.locationAlways;
    case 'sms':
      return Permission.sms;
    case 'overlay':
      return Permission.systemAlertWindow;
    case 'batteryUnrestricted':
      return Permission.ignoreBatteryOptimizations;
  }
  return null; // deviceAdmin / deviceOwner are handled natively
}

/// Wraps the platform permission calls so the UI (and tests) can stub them.
class Permissions {
  final LockBridge bridge;
  Permissions([LockBridge? b]) : bridge = b ?? LockBridge();

  Future<bool> isGranted(String key) async {
    try {
      if (key == 'deviceAdmin')
        return await bridge.isAdminActive() || await bridge.isDeviceOwner();
      if (key == 'deviceOwner') return await bridge.isDeviceOwner();
      final p = _permFor(key);
      if (p == null) return false;
      return (await p.status).isGranted;
    } catch (_) {
      return false;
    }
  }

  /// Request one step. For device admin this opens the native admin screen;
  /// for overlay/battery permission_handler opens the relevant settings page.
  Future<bool> request(String key) async {
    try {
      if (key == 'deviceAdmin') {
        await bridge.requestDeviceAdmin();
        return await bridge.isAdminActive() || await bridge.isDeviceOwner();
      }
      final p = _permFor(key);
      if (p == null) return false;
      final s = await p.request();
      return s.isGranted;
    } catch (_) {
      return false;
    }
  }

  /// The grant map sent to the server in the status report, so the admin
  /// console can see what the app is actually able to do on each phone.
  Future<Map<String, bool>> grantMap() async {
    final out = <String, bool>{};
    for (final k in const [
      'notifications',
      'location',
      'backgroundLocation',
      'phone',
      'sms',
      'overlay',
      'batteryUnrestricted'
    ]) {
      out[k] = await isGranted(k);
    }
    try {
      out['deviceAdmin'] = await bridge.isAdminActive();
    } catch (_) {
      out['deviceAdmin'] = false;
    }
    try {
      out['deviceOwner'] = await bridge.isDeviceOwner();
    } catch (_) {
      out['deviceOwner'] = false;
    }
    return out;
  }

  /// True when every blocking permission is granted.
  Future<bool> blockingGranted() async {
    for (final s in permSteps) {
      if (s.blocking && !await isGranted(s.key)) return false;
    }
    return true;
  }
}
