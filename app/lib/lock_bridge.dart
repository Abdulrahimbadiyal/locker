import 'package:flutter/services.dart';

class LockBridge {
  static const _ch = MethodChannel('com.locker.app/lock');
  Future<bool> isDeviceOwner() async => (await _ch.invokeMethod<bool>('isDeviceOwner')) ?? false;
  Future<Map> deviceInfo() async => (await _ch.invokeMethod<Map>('deviceInfo')) ?? {};
  Future<void> lock(String message) => _ch.invokeMethod('lock', {'message': message});
  Future<void> unlock() => _ch.invokeMethod('unlock');
}
