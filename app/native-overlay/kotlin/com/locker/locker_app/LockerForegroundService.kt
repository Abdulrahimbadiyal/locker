package com.locker.locker_app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// Phase 7: keep the lock/location reconcile alive when the Flutter app is backgrounded
// or killed. Does a native GET /state every tick (off the main thread), applies the
// non-Activity policies directly through LockController, and launches the Activity to
// pin the lock only on the unlocked -> locked transition. Never crashes: every path
// catches Throwable.
class LockerForegroundService : Service() {
  companion object {
    const val KEY_BASE = "session_base"
    const val KEY_TOKEN = "session_token"
    const val KEY_DESIRED_LOCKED = "desired_locked"
    private const val INTERVAL_MS = 25_000L
    private const val CHANNEL_ID = "locker_fgs"
    private const val NOTIF_ID = 4242
    private const val TIMEOUT_MS = 8000

    // Mirror the session into app-private prefs so the service can reconcile, then start it.
    fun storeSessionAndStart(context: Context, base: String, token: String) {
      try {
        context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).edit()
          .putString(KEY_BASE, base).putString(KEY_TOKEN, token).apply()
      } catch (t: Throwable) {}
      start(context)
    }

    fun start(context: Context) {
      try {
        val i = Intent(context, LockerForegroundService::class.java)
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
      } catch (t: Throwable) { /* start limits: best effort */ }
    }
  }

  private var worker: HandlerThread? = null
  private var handler: Handler? = null
  private lateinit var controller: LockController
  private var lastLocked: Boolean? = null
  private var started = false

  private val tick = object : Runnable {
    override fun run() {
      reconcile()
      handler?.postDelayed(this, INTERVAL_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    try { controller = LockController(this) } catch (t: Throwable) {}
    if (!startForegroundNotification()) {
      // Could not enter the foreground inside the OS watchdog window. Exit cleanly
      // rather than let START_STICKY restart us into a crash loop (the OS kills a
      // service that misses startForeground even when we swallow the exception).
      try { stopSelf() } catch (t: Throwable) {}
      return
    }
    if (!started) {
      started = true
      val w = HandlerThread("locker-fgs")
      w.start()
      worker = w
      val h = Handler(w.looper)
      handler = h
      h.post(tick)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

  override fun onDestroy() {
    try { handler?.removeCallbacks(tick) } catch (t: Throwable) {}
    try { worker?.quit() } catch (t: Throwable) {}
    super.onDestroy()
  }

  // Returns true only when startForeground succeeded inside the OS watchdog window.
  @Suppress("DEPRECATION")
  private fun startForegroundNotification(): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 26) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(CHANNEL_ID, "Device management", NotificationManager.IMPORTANCE_LOW)
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
      }
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
      val n = builder
        .setContentTitle("Device management active")
        .setContentText("This device is financed and managed remotely.")
        .setSmallIcon(android.R.drawable.ic_lock_lock)
        .setOngoing(true)
        .build()
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIF_ID, n)
      }
      true
    } catch (t: Throwable) { false }
  }

  private fun prefs() = getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE)

  private fun reconcile() {
    try {
      val p = prefs()
      val base = p.getString(KEY_BASE, null) ?: return
      val token = p.getString(KEY_TOKEN, null) ?: return
      val state = fetchState(base, token) ?: return

      // Policies that need no Activity, applied idempotently through LockController.
      val blocked = ArrayList<String>()
      val arr = state.optJSONArray("blockedPackages")
      if (arr != null) for (i in 0 until arr.length()) {
        val s = arr.optString(i, "")
        if (s.isNotEmpty()) blocked.add(s)
      }
      try { controller.applyAppPolicy(blocked, state.optBoolean("cameraDisabled", false)) } catch (t: Throwable) {}
      val r = state.optJSONObject("restrictions")
      if (r != null) {
        val map = HashMap<String, Boolean>()
        val keys = r.keys()
        while (keys.hasNext()) { val k = keys.next(); map[k] = r.optBoolean(k, false) }
        try { controller.applyRestrictions(map) } catch (t: Throwable) {}
      }

      val locked = state.optBoolean("locked", false)
      try { p.edit().putBoolean(KEY_DESIRED_LOCKED, locked).apply() } catch (t: Throwable) {}
      if (locked && lastLocked != true) assertLock()
      lastLocked = locked

      reportLocation(base, token)
    } catch (t: Throwable) { /* never crash the tick */ }
  }

  // Wake the Activity so it can start lock task (Device Owner may launch from the
  // background), and drop the keyguard right away as a fallback.
  private fun assertLock() {
    try {
      val launch = packageManager.getLaunchIntentForPackage(packageName)
      if (launch != null) {
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        launch.putExtra(SmsReceiver.EXTRA_CMD, "LOCK")
        startActivity(launch)
      }
    } catch (t: Throwable) { /* background activity start blocked */ }
    try { controller.lockNowFallback() } catch (t: Throwable) {}
  }

  private fun fetchState(base: String, token: String): JSONObject? {
    var c: HttpURLConnection? = null
    return try {
      val url = URL(base.trimEnd('/') + "/api/device/state")
      c = url.openConnection() as HttpURLConnection
      c.connectTimeout = TIMEOUT_MS
      c.readTimeout = TIMEOUT_MS
      c.setRequestProperty("Authorization", "Bearer $token")
      if (c.responseCode != 200) return null
      val body = c.inputStream.bufferedReader().use { it.readText() }
      JSONObject(body)
    } catch (t: Throwable) { null } finally {
      try { c?.disconnect() } catch (t: Throwable) {}
    }
  }

  private fun reportLocation(base: String, token: String) {
    var c: HttpURLConnection? = null
    try {
      val loc = controller.readLocation() ?: return
      val url = URL(base.trimEnd('/') + "/api/device/location")
      c = url.openConnection() as HttpURLConnection
      c.requestMethod = "POST"
      c.connectTimeout = TIMEOUT_MS
      c.readTimeout = TIMEOUT_MS
      c.doOutput = true
      c.setRequestProperty("Authorization", "Bearer $token")
      c.setRequestProperty("Content-Type", "application/json")
      val payload = JSONObject()
      payload.put("lat", loc["lat"])
      payload.put("lng", loc["lng"])
      payload.put("accuracy", loc["accuracy"] ?: 0.0)
      c.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
      c.responseCode
    } catch (t: Throwable) { /* best effort */ } finally {
      try { c?.disconnect() } catch (t: Throwable) {}
    }
  }
}
