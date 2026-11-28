package com.locker.locker_app

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build

class LockController(private val context: Context) {
  companion object {
    // Must match DENYLIST in server/src/services/apppolicy.js
    private val DENYLIST = setOf(
      "com.android.dialer", "com.google.android.dialer", "com.android.phone", "com.android.server.telecom",
      "com.android.settings",
      "com.android.launcher", "com.android.launcher3", "com.google.android.apps.nexuslauncher",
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

  fun listInstalledApps(): List<Map<String, Any>> {
    val pm = context.packageManager
    return pm.getInstalledApplications(0).map { ai ->
      mapOf(
        "package" to ai.packageName,
        "label" to pm.getApplicationLabel(ai).toString(),
        "system" to ((ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0)
      )
    }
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
}
