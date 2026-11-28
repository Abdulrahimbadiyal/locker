package com.locker.locker_app

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

class LockController(private val context: Context) {
  private val dpm get() = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
  private val admin get() = ComponentName(context, LockerAdminReceiver::class.java)

  fun isDeviceOwner(): Boolean = dpm.isDeviceOwnerApp(context.packageName)

  fun applyLockPolicies(activity: Activity) {
    if (isDeviceOwner()) {
      dpm.setLockTaskPackages(admin, arrayOf(context.packageName))
      if (Build.VERSION.SDK_INT >= 21) activity.startLockTask()
    }
  }

  fun stopLock(activity: Activity) {
    if (isDeviceOwner()) {
      try { activity.stopLockTask() } catch (_: Exception) {}
    }
  }

  fun dial(number: String) {
    val i = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(i)
  }

  fun deviceModel(): String = Build.MODEL ?: ""
}
