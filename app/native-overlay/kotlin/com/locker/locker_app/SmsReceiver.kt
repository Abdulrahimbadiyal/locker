package com.locker.locker_app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

// Offline lock/unlock by SMS: "LOCKER:<cmd>:<ts>:<sig>" where
//   key = sha256(rawSmsSecret) as lowercase hex text,
//   sig = hex(HMAC-SHA256(key, "<cmd>:<ts>")), ts = epoch seconds.
// Rejects stale (older than 24h), far-future, or non-monotonic timestamps.
class SmsReceiver : BroadcastReceiver() {
  companion object {
    const val PREFS = "locker_prefs"
    const val KEY_HASH = "sms_hash"
    const val KEY_LAST_TS = "sms_last_ts"
    const val KEY_PENDING = "pending_sms"
    const val EXTRA_CMD = "sms_cmd"
    private const val MAX_AGE_SEC = 24L * 3600L
    private const val MAX_FUTURE_SEC = 3600L
    private val FORMAT = Regex("^LOCKER:(LOCK|UNLOCK):(\\d{1,12}):([0-9a-fA-F]{64})$")

    fun sha256Hex(s: String): String = hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)))

    private fun hex(b: ByteArray): String {
      val sb = StringBuilder(b.size * 2)
      for (x in b) sb.append(String.format("%02x", x.toInt() and 0xff))
      return sb.toString()
    }

    fun hmacHex(keyHex: String, msg: String): String {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(SecretKeySpec(keyHex.toByteArray(Charsets.UTF_8), "HmacSHA256"))
      return hex(mac.doFinal(msg.toByteArray(Charsets.UTF_8)))
    }

    // Returns the accepted command ("LOCK"/"UNLOCK") and its ts, or null.
    fun verify(body: String, keyHex: String, lastTs: Long, nowSec: Long): Pair<String, Long>? {
      val m = FORMAT.matchEntire(body.trim()) ?: return null
      val cmd = m.groupValues[1]
      val ts = m.groupValues[2].toLongOrNull() ?: return null
      if (ts < nowSec - MAX_AGE_SEC || ts > nowSec + MAX_FUTURE_SEC) return null
      if (ts <= lastTs) return null
      val expected = hmacHex(keyHex, "$cmd:$ts").toByteArray(Charsets.UTF_8)
      val given = m.groupValues[3].lowercase().toByteArray(Charsets.UTF_8)
      if (!MessageDigest.isEqual(expected, given)) return null
      return Pair(cmd, ts)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    try {
      if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val keyHex = prefs.getString(KEY_HASH, null) ?: return
      val msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
      val body = msgs.joinToString("") { it.messageBody ?: "" }
      val lastTs = prefs.getLong(KEY_LAST_TS, 0L)
      val accepted = verify(body, keyHex, lastTs, System.currentTimeMillis() / 1000L) ?: return
      val (cmd, ts) = accepted
      prefs.edit().putLong(KEY_LAST_TS, ts).putString(KEY_PENDING, cmd).apply()
      apply(context, cmd)
    } catch (t: Throwable) { /* never crash on a malformed SMS */ }
  }

  private fun apply(context: Context, cmd: String) {
    // Bring up the app so it can start lock task (needs an Activity). Dart picks up
    // the pending command on its next poll and mirrors it into the lock screen.
    var launched = false
    try {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch != null) {
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        launch.putExtra(EXTRA_CMD, cmd)
        context.startActivity(launch)
        launched = true
      }
    } catch (t: Throwable) { /* background activity start blocked */ }
    if (!launched && cmd == "LOCK") {
      try { LockController(context).lockNowFallback() } catch (t: Throwable) {}
    }
  }
}
