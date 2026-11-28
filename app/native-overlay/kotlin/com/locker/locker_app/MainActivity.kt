package com.locker.locker_app

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
  private val CHANNEL = "com.locker.app/lock"
  private lateinit var controller: LockController
  private var locked = false

  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    controller = LockController(this)
    MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
      when (call.method) {
        "isDeviceOwner" -> result.success(controller.isDeviceOwner())
        "deviceInfo" -> result.success(mapOf("model" to controller.deviceModel(), "imei" to ""))
        "lock" -> { locked = true; controller.applyLockPolicies(this); result.success(null) }
        "unlock" -> { locked = false; controller.stopLock(this); result.success(null) }
        "dial" -> { controller.dial(call.argument<String>("number") ?: "112"); result.success(null) }
        "listInstalledApps" -> result.success(controller.listInstalledApps())
        "applyAppPolicy" -> {
          val blocked = call.argument<List<String>>("blocked") ?: emptyList()
          val cam = call.argument<Boolean>("cameraDisabled") ?: false
          controller.applyAppPolicy(blocked, cam)
          result.success(true)
        }
        else -> result.notImplemented()
      }
    }
  }

  override fun onResume() {
    super.onResume()
    if (locked) controller.applyLockPolicies(this) // re-assert on fallback devices
  }
}
