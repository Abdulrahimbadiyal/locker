import 'package:flutter/services.dart';

class LockBridge {
  static const _ch = MethodChannel('com.locker.app/lock');
  Future<bool> isDeviceOwner() async => (await _ch.invokeMethod<bool>('isDeviceOwner')) ?? false;
  Future<Map> deviceInfo() async => (await _ch.invokeMethod<Map>('deviceInfo')) ?? {};
  Future<void> lock(String message) => _ch.invokeMethod('lock', {'message': message});
  Future<void> unlock() => _ch.invokeMethod('unlock');

  Future<List<Map<String, dynamic>>> listApps() async {
    try {
      final res = await _ch.invokeMethod('listInstalledApps');
      return (res as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> applyAppPolicy(List<String> blocked, bool cameraDisabled) async {
    try {
      await _ch.invokeMethod('applyAppPolicy', {'blocked': blocked, 'cameraDisabled': cameraDisabled});
    } catch (_) {/* not device owner or unsupported: no-op */}
  }
}
