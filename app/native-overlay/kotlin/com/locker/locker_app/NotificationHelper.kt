package com.locker.locker_app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator

// Local notifications and a short alarm. Neither needs Device Owner. Every call is
// best effort: a denied POST_NOTIFICATIONS or a missing vibrator must never crash.
class NotificationHelper(private val context: Context) {
  companion object {
    private const val CHANNEL_ID = "locker_reminders"
    private const val ALARM_MS = 3000L
    private var nextId = 1000
  }

  fun showNotification(title: String, body: String) {
    try {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val builder: Notification.Builder
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        nm.createNotificationChannel(
          NotificationChannel(CHANNEL_ID, "EMI reminders", NotificationManager.IMPORTANCE_HIGH)
        )
        builder = Notification.Builder(context, CHANNEL_ID)
      } else {
        @Suppress("DEPRECATION")
        builder = Notification.Builder(context)
      }
      val n = builder
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(Notification.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        .build()
      synchronized(NotificationHelper::class.java) { nextId += 1 }
      nm.notify(nextId, n)
    } catch (t: Throwable) { /* notifications denied or unavailable */ }
  }

  fun ringAlarm() {
    try {
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      val ringtone = RingtoneManager.getRingtone(context, uri)
      ringtone?.play()
      Handler(Looper.getMainLooper()).postDelayed({
        try { ringtone?.stop() } catch (t: Throwable) {}
      }, ALARM_MS)
    } catch (t: Throwable) { /* no sound available */ }
    try {
      @Suppress("DEPRECATION")
      val vib = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      if (vib != null) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vib.vibrate(VibrationEffect.createOneShot(ALARM_MS, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
          @Suppress("DEPRECATION")
          vib.vibrate(ALARM_MS)
        }
      }
    } catch (t: Throwable) { /* no vibrator */ }
  }
}
