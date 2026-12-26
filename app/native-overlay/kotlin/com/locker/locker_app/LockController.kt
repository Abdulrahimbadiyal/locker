package com.locker.locker_app

import android.app.Activity
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInstaller
import android.net.Uri
import android.content.pm.PackageManager
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.UserManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager

class LockController(private val context: Context) {
  companion object {
    // Must match DENYLIST in server/src/services/apppolicy.js. Only the Locker app itself
    // is protected — suspending our own control app would break enforcement and recovery.
    // Everything else (calls, Settings, Google, other system apps) may be blocked.
    private val DENYLIST = setOf(
      "com.locker.locker_app"
    )
  }

  private val dpm get() = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
  private val admin get() = ComponentName(context, LockerAdminReceiver::class.java)

  fun isDeviceOwner(): Boolean = dpm.isDeviceOwnerApp(context.packageName)

  fun applyLockPolicies(activity: Activity) {
    if (isDeviceOwner()) {
      val pkgs = mutableListOf(context.packageName)
      try {
        val dial = context.packageManager.resolveActivity(Intent(Intent.ACTION_DIAL), 0)?.activityInfo?.packageName
        if (dial != null && !pkgs.contains(dial)) pkgs.add(dial)
      } catch (e: Exception) {}
      dpm.setLockTaskPackages(admin, pkgs.toTypedArray())
      if (Build.VERSION.SDK_INT >= 28) {
        try { dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS or DevicePolicyManager.LOCK_TASK_FEATURE_KEYGUARD) } catch (e: Exception) {}
      }
      if (Build.VERSION.SDK_INT >= 21) activity.startLockTask()
    }
  }

  fun stopLock(activity: Activity) {
    if (isDeviceOwner()) {
      try { activity.stopLockTask() } catch (e: Exception) {}
    }
  }

  fun dial(number: String) {
    val i = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(i)
  }

  fun deviceModel(): String = Build.MODEL ?: ""

  // The handset's IMEI, used to bind the activation code to this phone. Android 10+ only
  // lets a Device Owner read it; anything else gets "" and the server keeps the IMEI the
  // retailer recorded.
  @Suppress("MissingPermission", "DEPRECATION", "HardwareIds")
  fun readImei(): String {
    return try {
      if (!has(android.Manifest.permission.READ_PHONE_STATE)) return ""
      val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return ""
      (if (Build.VERSION.SDK_INT >= 26) tm.imei else tm.deviceId) ?: ""
    } catch (e: Throwable) { "" }
  }

  fun isAdminActive(): Boolean = try { dpm.isAdminActive(admin) } catch (e: Throwable) { false }

  // Device Owner: the customer cannot uninstall the app at all. Applied at activation and
  // re-applied on every reconcile.
  fun protectUninstall() {
    try { if (isDeviceOwner()) dpm.setUninstallBlocked(admin, context.packageName, true) } catch (e: Throwable) {}
  }

  // Not Device Owner: ask the customer to make the app a device admin. Android then
  // refuses to uninstall it until that is switched off again. Weaker than Device Owner.
  fun requestDeviceAdmin(activity: Activity) {
    try {
      if (isDeviceOwner() || isAdminActive()) return
      val i = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
        .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin)
        .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,
          "This phone is financed. Your financier manages it until the loan is repaid, as you acknowledged.")
      activity.startActivity(i)
    } catch (e: Throwable) {}
  }

  // The financier released this phone: lift every control, give up Device Owner and device
  // admin, forget the session. After this the app is an ordinary app and can be uninstalled.
  fun release(activity: Activity) {
    try { activity.stopLockTask() } catch (e: Throwable) {}
    val owner = try { isDeviceOwner() } catch (e: Throwable) { false }
    if (owner) {
      try { applyRestrictions(emptyMap()) } catch (e: Throwable) {}
      try { applyAppPolicy(emptyList(), false) } catch (e: Throwable) {}
      try { dpm.setLockTaskPackages(admin, arrayOf()) } catch (e: Throwable) {}
      try { dpm.setUninstallBlocked(admin, context.packageName, false) } catch (e: Throwable) {}
      try { @Suppress("DEPRECATION") dpm.clearDeviceOwnerApp(context.packageName) } catch (e: Throwable) {}
    }
    try { dpm.removeActiveAdmin(admin) } catch (e: Throwable) {}
    try { context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).edit().clear().apply() } catch (e: Throwable) {}
    try { context.stopService(Intent(context, LockerForegroundService::class.java)) } catch (e: Throwable) {}
  }

  fun listInstalledApps(): List<Map<String, Any>> {
    val pm = context.packageManager
    return pm.getInstalledApplications(0).map { ai ->
      val m = HashMap<String, Any>()
      m["package"] = ai.packageName
      m["label"] = pm.getApplicationLabel(ai).toString()
      m["system"] = ((ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0)
      val icon = iconBase64(ai)
      if (icon != null) m["icon"] = icon
      m
    }
  }

  // A small base64 PNG (data URI) of the app's launcher icon, so the console shows the
  // real icons. Scaled to 96px and skipped on any failure (keeps the report small/robust).
  private fun iconBase64(ai: ApplicationInfo): String? {
    return try {
      val d = context.packageManager.getApplicationIcon(ai)
      val size = 96
      val bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
      val canvas = android.graphics.Canvas(bmp)
      d.setBounds(0, 0, size, size)
      d.draw(canvas)
      val baos = java.io.ByteArrayOutputStream()
      bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, baos)
      bmp.recycle()
      val b64 = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP)
      "data:image/png;base64,$b64"
    } catch (e: Throwable) { null }
  }

  @Synchronized
  fun applyAppPolicy(blocked: List<String>, cameraDisabled: Boolean) {
    // The OS is the source of truth: recompute and converge on every call, so the
    // result does not depend on any in-memory state surviving process death or reboot.
    // setPackagesSuspended is API 24+ (minSdk is 23): below that, skip app blocking entirely.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      val desired = blocked.filter { it !in DENYLIST }.toSet()
      val installed = try {
        context.packageManager.getInstalledApplications(0).map { it.packageName }.toSet()
      } catch (e: Throwable) { emptySet<String>() }
      val nonDesired = installed - desired - DENYLIST
      try {
        if (nonDesired.isNotEmpty()) dpm.setPackagesSuspended(admin, nonDesired.toTypedArray(), false)
      } catch (e: Throwable) { /* not device owner or unsupported: best effort */ }
      try {
        if (desired.isNotEmpty()) dpm.setPackagesSuspended(admin, desired.toTypedArray(), true)
      } catch (e: Throwable) { /* not device owner or unsupported: best effort */ }
    }
    try { dpm.setCameraDisabled(admin, cameraDisabled) } catch (e: Throwable) { /* best effort */ }
  }

  // Phase 4: map the server's restriction keys to DevicePolicyManager user restrictions.
  // Reconciled idempotently on every call. Device Owner and API 23 required; a non-owner
  // or unsupported device is a silent no-op. The locker's own uninstall is always blocked.
  @Synchronized
  fun applyRestrictions(restrictions: Map<String, Boolean>) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val owner = try { isDeviceOwner() } catch (e: Throwable) { false }
    if (!owner) return
    val keyMap = mapOf(
      "wifiConfig" to UserManager.DISALLOW_CONFIG_WIFI,
      "usbTransfer" to UserManager.DISALLOW_USB_FILE_TRANSFER,
      "appInstall" to UserManager.DISALLOW_INSTALL_APPS,
      "uninstall" to UserManager.DISALLOW_UNINSTALL_APPS,
      "factoryReset" to UserManager.DISALLOW_FACTORY_RESET,
      "safeBoot" to UserManager.DISALLOW_SAFE_BOOT,
      "devOptions" to UserManager.DISALLOW_DEBUGGING_FEATURES
    )
    for ((key, restriction) in keyMap) {
      try {
        if (restrictions[key] == true) dpm.addUserRestriction(admin, restriction)
        else dpm.clearUserRestriction(admin, restriction)
      } catch (e: Throwable) { /* unsupported on this device: skip this key */ }
    }
    protectUninstall()
  }

  // Device Owner can grant its own runtime permissions silently. Best effort.
  fun grantOwnPermissions(permissions: List<String>) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    if (!(try { isDeviceOwner() } catch (e: Throwable) { false })) return
    for (p in permissions) {
      try {
        dpm.setPermissionGrantState(admin, context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
      } catch (e: Throwable) {}
    }
  }

  private fun has(permission: String): Boolean =
    try { context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED } catch (e: Throwable) { false }

  // Phase 4: a stable, non-reversible SIM identifier (hashed). "" when unknown,
  // "absent" when no SIM is inserted. Needs READ_PHONE_STATE.
  fun readSim(): String {
    try {
      if (!has(android.Manifest.permission.READ_PHONE_STATE)) return ""
      val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return ""
      if (tm.simState == TelephonyManager.SIM_STATE_ABSENT) return "absent"
      val parts = mutableListOf<String>()
      try {
        val sm = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
        @Suppress("MissingPermission")
        val subs = sm?.activeSubscriptionInfoList
        if (subs != null) {
          for (s in subs) { parts.add(s.subscriptionId.toString() + "/" + (s.iccId ?: "")) }
        }
      } catch (e: Throwable) {}
      if (parts.isEmpty()) {
        try {
          @Suppress("DEPRECATION", "MissingPermission")
          val serial = tm.simSerialNumber
          if (!serial.isNullOrEmpty()) parts.add(serial)
        } catch (e: Throwable) {}
      }
      if (parts.isEmpty()) {
        val op = try { tm.simOperator ?: "" } catch (e: Throwable) { "" }
        if (op.isEmpty()) return ""
        parts.add(op)
      }
      return SmsReceiver.sha256Hex(parts.sorted().joinToString("|")).substring(0, 32)
    } catch (e: Throwable) { return "" }
  }

  // Phase 5: the freshest last-known fix across GPS and network. No new dependency.
  fun readLocation(): Map<String, Double>? {
    try {
      if (!has(android.Manifest.permission.ACCESS_FINE_LOCATION)) return null
      val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
      var best: Location? = null
      for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
        try {
          @Suppress("MissingPermission")
          val loc = lm.getLastKnownLocation(provider)
          if (loc != null && (best == null || loc.time > best.time)) best = loc
        } catch (e: Throwable) {}
      }
      val b = best ?: return null
      return mapOf("lat" to b.latitude, "lng" to b.longitude, "accuracy" to b.accuracy.toDouble())
    } catch (e: Throwable) { return null }
  }

  // Phase 5: compare the clock to the server-supplied offline deadline. The highest
  // clock value ever seen is remembered so rolling the clock back does not defeat it.
  fun offlineLockCheck(offlineLockAfterMillis: Long): Boolean {
    return try {
      val prefs = context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE)
      val now = maxOf(System.currentTimeMillis(), prefs.getLong("max_seen_ms", 0L))
      prefs.edit().putLong("max_seen_ms", now).apply()
      offlineLockAfterMillis > 0 && now > offlineLockAfterMillis
    } catch (e: Throwable) { false }
  }

  // SMS lock when no Activity could be started: at least turn the screen off.
  fun lockNowFallback() {
    try { dpm.lockNow() } catch (e: Throwable) {}
  }

  fun storeSmsSecret(rawSecret: String) {
    if (rawSecret.isEmpty()) return
    try {
      context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).edit()
        .putString(SmsReceiver.KEY_HASH, SmsReceiver.sha256Hex(rawSecret)).apply()
    } catch (e: Throwable) {}
  }

  // Download an APK (optionally device-authed) and install it. As Device Owner the install
  // is silent; otherwise InstallResultReceiver forwards the system confirm dialog. Works on
  // any Android version (PackageInstaller is API 21+). Returns true once the install is
  // committed (the result arrives asynchronously).
  fun installApk(url: String, token: String?): Boolean {
    val apk = downloadToCache(url, token) ?: return false
    return try {
      val installer = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      val sessionId = installer.createSession(params)
      val session = installer.openSession(sessionId)
      session.openWrite("apk", 0, apk.length()).use { out ->
        apk.inputStream().use { it.copyTo(out) }
        session.fsync(out)
      }
      val intent = Intent(context, InstallResultReceiver::class.java).setAction("com.locker.locker_app.INSTALL_RESULT")
      val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_UPDATE_CURRENT
      val pi = PendingIntent.getBroadcast(context, sessionId, intent, flags)
      session.commit(pi.intentSender)
      session.close()
      true
    } catch (e: Throwable) {
      false
    } finally {
      try { apk.delete() } catch (_: Throwable) {}
    }
  }

  private fun downloadToCache(url: String, token: String?): File? {
    return try {
      val conn = URL(url).openConnection() as HttpURLConnection
      conn.connectTimeout = 30000
      conn.readTimeout = 120000
      conn.instanceFollowRedirects = true
      if (!token.isNullOrEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
      conn.connect()
      if (conn.responseCode !in 200..299) { conn.disconnect(); return null }
      val out = File(context.cacheDir, "push_" + System.currentTimeMillis() + ".apk")
      conn.inputStream.use { input -> out.outputStream().use { input.copyTo(it) } }
      conn.disconnect()
      if (out.length() < 100L) { out.delete(); null } else out
    } catch (e: Throwable) { null }
  }

  // Returns and clears the last accepted SMS command ("LOCK"/"UNLOCK") or null.
  fun takePendingSmsCommand(): String? {
    return try {
      val prefs = context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE)
      val c = prefs.getString(SmsReceiver.KEY_PENDING, null)
      if (c != null) prefs.edit().remove(SmsReceiver.KEY_PENDING).apply()
      c
    } catch (e: Throwable) { null }
  }
}
