package com.locker.locker_app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // Keep the background reconcile alive across reboot (session is in app-private prefs).
    try { LockerForegroundService.start(context) } catch (t: Throwable) {}
    if (LockerForegroundService.isTracker(context)) return
    try {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (launch != null) context.startActivity(launch)
    } catch (t: Throwable) { /* background activity start may be blocked */ }
  }
}
