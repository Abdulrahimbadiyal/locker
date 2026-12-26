package com.locker.locker_app

import android.content.Intent
import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
  private val CHANNEL = "com.locker.app/lock"
  private lateinit var controller: LockController
  private var locked = false
  private lateinit var notifier: NotificationHelper
  private var channel: MethodChannel? = null
  private val tracker by lazy { LockerForegroundService.isTracker(this) }
  private val RUNTIME_PERMS = listOf(
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.READ_PHONE_STATE",
    "android.permission.RECEIVE_SMS"
  )

  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    controller = LockController(this)
    notifier = NotificationHelper(this)
    if (!tracker) requestRuntimePermissions() // Safety Tracker explains each one first
    val ch = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
    channel = ch
    ch.setMethodCallHandler { call, result ->
      when (call.method) {
        "isDeviceOwner" -> result.success(controller.isDeviceOwner())
        "deviceInfo" -> result.success(mapOf("model" to controller.deviceModel(), "imei" to controller.readImei()))
        "isAdminActive" -> result.success(controller.isAdminActive())
        "requestDeviceAdmin" -> { controller.protectUninstall(); controller.requestDeviceAdmin(this); result.success(null) }
        "release" -> { locked = false; controller.release(this); result.success(null) }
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
        "showNotification" -> {
          notifier.showNotification(call.argument<String>("title") ?: "", call.argument<String>("body") ?: "")
          result.success(null)
        }
        "ringAlarm" -> { notifier.ringAlarm(); result.success(null) }
        "applyRestrictions" -> {
          val raw = call.argument<Map<String, Any?>>("restrictions") ?: emptyMap()
          controller.applyRestrictions(raw.mapValues { it.value == true })
          result.success(true)
        }
        "readSim" -> result.success(controller.readSim())
        "readLocation" -> result.success(controller.readLocation())
        "installApk" -> {
          val url = call.argument<String>("url") ?: ""
          val token = call.argument<String>("token")
          result.success(controller.installApk(url, token))
        }
        "startSmsListener", "storeSmsSecret" -> {
          controller.storeSmsSecret(call.argument<String>("secret") ?: "")
          result.success(true)
        }
        "startBackgroundService" -> {
          LockerForegroundService.storeSessionAndStart(
            this, call.argument<String>("base") ?: "", call.argument<String>("token") ?: "",
            call.argument<String>("sharedWith"))
          result.success(true)
        }
        "stopBackgroundService" -> { LockerForegroundService.clearAndStop(this); result.success(true) }
        "offlineLockCheck" -> {
          val after = (call.argument<Number>("offlineLockAfter") ?: 0).toLong()
          result.success(controller.offlineLockCheck(after))
        }
        "takePendingSmsCommand" -> result.success(controller.takePendingSmsCommand())
        else -> result.notImplemented()
      }
    }
    handleSmsIntent(intent)
  }

  // Ask once per launch for the runtime permissions we use. Device Owner grants silently;
  // otherwise the user is prompted. Denied permissions just disable that feature.
  private fun requestRuntimePermissions() {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
      val wanted = RUNTIME_PERMS.toMutableList()
      if (Build.VERSION.SDK_INT >= 33) wanted.add("android.permission.POST_NOTIFICATIONS")
      controller.grantOwnPermissions(wanted)
      val missing = wanted.filter { checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
      if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 4401)
    } catch (t: Throwable) { /* best effort */ }
  }

  // An accepted SMS command launched us: enforce it natively right away, then tell Dart
  // (which also reads the pending command itself on its next poll).
  private fun handleSmsIntent(i: Intent?) {
    try {
      val launch = i ?: return
      val cmd = launch.getStringExtra(SmsReceiver.EXTRA_CMD) ?: return
      launch.removeExtra(SmsReceiver.EXTRA_CMD)
      if (cmd == "LOCK") { locked = true; controller.applyLockPolicies(this) }
      if (cmd == "UNLOCK") { locked = false; controller.stopLock(this) }
      try { channel?.invokeMethod("smsCommand", null) } catch (t: Throwable) {}
    } catch (t: Throwable) { /* best effort */ }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    handleSmsIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    if (locked) controller.applyLockPolicies(this) // re-assert on fallback devices
  }
}
