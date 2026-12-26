package com.locker.locker_app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.LocationListener
import android.location.LocationManager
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
    const val KEY_SHARED_WITH = "shared_with"
    private const val INTERVAL_MS = 12_000L
    private const val CHANNEL_ID = "locker_fgs"
    private const val NOTIF_ID = 4242
    private const val TIMEOUT_MS = 8000

    // Safety Tracker build: shares location only. No locking, app blocking or restrictions.
    fun isTracker(context: Context): Boolean = context.packageName == "com.locker.safety_tracker"

    fun clearAndStop(context: Context) {
      try {
        context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).edit()
          .remove(KEY_BASE).remove(KEY_TOKEN).remove(KEY_SHARED_WITH).apply()
        context.stopService(Intent(context, LockerForegroundService::class.java))
      } catch (t: Throwable) {}
    }

    // Mirror the session into app-private prefs so the service can reconcile, then start it.
    fun storeSessionAndStart(context: Context, base: String, token: String, sharedWith: String? = null) {
      try {
        context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).edit()
          .putString(KEY_BASE, base).putString(KEY_TOKEN, token).putString(KEY_SHARED_WITH, sharedWith).apply()
      } catch (t: Throwable) {}
      start(context)
    }

    fun start(context: Context) {
      try {
        // Android refuses a location service without the permission, and there is nothing to
        // share before activation (for example after a reboot).
        if (isTracker(context) && (
            context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED ||
            context.getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE).getString(KEY_TOKEN, null) == null)) return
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
  private val tracker by lazy { isTracker(this) }
  private val freshLocation = LocationListener { }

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
      if (tracker) requestFreshLocation(w)
      h.post(tick)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

  override fun onDestroy() {
    try { handler?.removeCallbacks(tick) } catch (t: Throwable) {}
    if (tracker) try { (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(freshLocation) } catch (t: Throwable) {}
    try { worker?.quit() } catch (t: Throwable) {}
    super.onDestroy()
  }

  // Keep the last known position current: about once a minute, from GPS and network.
  @Suppress("MissingPermission")
  private fun requestFreshLocation(w: HandlerThread) {
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
      try { lm.requestLocationUpdates(p, 60_000L, 0f, freshLocation, w.looper) } catch (t: Throwable) {}
    }
  }

  // Returns true only when startForeground succeeded inside the OS watchdog window.
  @Suppress("DEPRECATION")
  private fun startForegroundNotification(): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= 26) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(CHANNEL_ID, if (tracker) "Location sharing" else "Device management", NotificationManager.IMPORTANCE_LOW)
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
      }
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
      val n = builder
        .setContentTitle(if (tracker) "Safety Tracker is on" else "Device management active")
        .setContentText(
          if (tracker) "This phone's location is shared with " + (prefs().getString(KEY_SHARED_WITH, null) ?: "your store") + "."
          else "This device is financed and managed remotely.")
        .setSmallIcon(if (tracker) android.R.drawable.ic_menu_mylocation else android.R.drawable.ic_lock_lock)
        .setContentIntent(openApp())
        .setOngoing(true)
        .apply { if (tracker && Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
        .build()
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(NOTIF_ID, n,
          if (tracker) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIF_ID, n)
      }
      true
    } catch (t: Throwable) { false }
  }

  private fun openApp(): PendingIntent? = try {
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 7002, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
  } catch (t: Throwable) { null }

  private fun prefs() = getSharedPreferences(SmsReceiver.PREFS, Context.MODE_PRIVATE)

  private fun reconcile() {
    try {
      val p = prefs()
      val base = p.getString(KEY_BASE, null) ?: return
      val token = p.getString(KEY_TOKEN, null) ?: return
      val state = fetchState(base, token) ?: return

      if (tracker) {
        if (state.optJSONObject("controls")?.optBoolean("location", true) != false) reportLocation(base, token)
        return
      }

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
      // Re-assert on every tick while locked, not just on the transition: if the first
      // launch was blocked (background-start limits) a later tick still pins the phone.
      if (locked) assertLock(firstTime = lastLocked != true)
      lastLocked = locked

      reportLocation(base, token)
    } catch (t: Throwable) { /* never crash the tick */ }
  }

  // Bring the lock screen to the front and pin it. Plain background activity starts are
  // blocked on Android 10+, so we also post a high-priority full-screen-intent notification
  // (the mechanism alarms/calls use) which the OS is allowed to launch from the background.
  // Re-asserted every tick while locked, so a blocked first attempt is retried.
  private fun assertLock(firstTime: Boolean) {
    val launch = try {
      packageManager.getLaunchIntentForPackage(packageName)?.apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        putExtra(SmsReceiver.EXTRA_CMD, "LOCK")
      }
    } catch (t: Throwable) { null }
    try { if (launch != null) startActivity(launch) } catch (t: Throwable) { /* may be blocked */ }
    try { if (launch != null) postFullScreenLock(launch) } catch (t: Throwable) {}
    if (firstTime) try { controller.lockNowFallback() } catch (t: Throwable) {}
  }

  // Full-screen-intent notification: the reliable way to surface an Activity from the
  // background on modern Android. Silent, high priority, and immediately cancelled so it
  // leaves no visible entry once the Activity is up.
  private fun postFullScreenLock(launch: Intent) {
    try {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val chId = "locker_lock_fs"
      if (Build.VERSION.SDK_INT >= 26) {
        val ch = NotificationChannel(chId, "Device lock", NotificationManager.IMPORTANCE_HIGH)
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
      }
      val flags = if (Build.VERSION.SDK_INT >= 31)
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      else PendingIntent.FLAG_UPDATE_CURRENT
      val pi = PendingIntent.getActivity(this, 7001, launch, flags)
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, chId) else Notification.Builder(this)
      @Suppress("DEPRECATION")
      val n = builder
        .setContentTitle("Device locked")
        .setContentText("This phone is locked by your financier.")
        .setSmallIcon(android.R.drawable.ic_lock_lock)
        .setPriority(Notification.PRIORITY_MAX)
        .setCategory(Notification.CATEGORY_CALL)
        .setFullScreenIntent(pi, true)
        .setAutoCancel(true)
        .setOngoing(false)
        .build()
      nm.notify(7001, n)
      // Clear it shortly after; the Activity is up by then.
      Handler(mainLooper).postDelayed({ try { nm.cancel(7001) } catch (t: Throwable) {} }, 1500)
    } catch (t: Throwable) { /* best effort */ }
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
