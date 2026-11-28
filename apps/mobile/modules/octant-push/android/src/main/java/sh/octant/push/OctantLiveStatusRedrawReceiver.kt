// Redraws a computer's Android ongoing live-status notification once its
// `staleAt` deadline passes without a fresh update, turning unfinished rows
// ("Working", "Approval needed", "Needs input") into "Out of date".
//
// Stores only the already-checked live-status JSON under `context.cacheDir`
// (never SharedPreferences or backed-up app data) and schedules an inexact
// `AlarmManager.RTC` trigger that requires no exact-alarm or extra permission.
// Any newer update, explicit `end`, or `forgetHost` cancels the pending alarm
// and removes the cached payload.

package sh.octant.push

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File
import java.security.MessageDigest

class OctantLiveStatusRedrawReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION_REDRAW_STALE) return
    val hostId = intent.getStringExtra(EXTRA_HOST_ID) ?: return
    val forgotten = OctantForgottenHosts.read(context)
    if (forgotten.contains(hostId)) {
      OctantMessagingService.cancelLiveStatus(context, hostId)
      return
    }
    val payloadJson = readCachedPayload(context, hostId)
    if (payloadJson == null) {
      cancelAlarmAndCache(context, hostId)
      return
    }
    val parsed = LiveStatusNotificationParser.parseJson(payloadJson, forgotten)
    if (parsed == null || parsed.hostId != hostId || parsed.event == "end") {
      OctantMessagingService.cancelLiveStatus(context, hostId)
      return
    }
    // Redraw silently using the retained payload; nowMs >= staleAt renders
    // unfinished rows as "Out of date", and the nextStaleRedrawEpochMs check
    // clears the cache once the deadline has passed.
    OctantMessagingService.postLiveStatus(
      context = context,
      status = parsed,
      rawPayloadJson = payloadJson,
      silentRedraw = true,
    )
  }

  companion object {
    const val ACTION_REDRAW_STALE = "sh.octant.push.ACTION_REDRAW_STALE_LIVE_STATUS"
    const val EXTRA_HOST_ID = "hostId"
    private const val CACHE_DIR_NAME = "octant-live-status"

    fun scheduleOrCancel(
      context: Context,
      status: ParsedLiveStatus,
      rawPayloadJson: String?,
      nowMs: Long,
    ) {
      val triggerAtMs = LiveStatusNotificationParser.nextStaleRedrawEpochMs(status, nowMs)
      if (triggerAtMs == null || rawPayloadJson == null) {
        cancelAlarmAndCache(context, status.hostId)
        return
      }
      writeCachedPayload(context, status.hostId, rawPayloadJson)
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val pending = redrawPendingIntent(context, status.hostId, PendingIntent.FLAG_UPDATE_CURRENT)
        ?: return
      alarmManager.cancel(pending)
      // Inexact RTC alarm needs no SCHEDULE_EXACT_ALARM permission and wakes
      // the receiver to mark unfinished rows "Out of date" at or shortly after
      // the 10-minute stale deadline.
      alarmManager.set(AlarmManager.RTC, triggerAtMs, pending)
    }

    fun cancelAlarmAndCache(context: Context, hostId: String) {
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      val existing = redrawPendingIntent(context, hostId, PendingIntent.FLAG_NO_CREATE)
      if (alarmManager != null && existing != null) {
        alarmManager.cancel(existing)
        existing.cancel()
      }
      cacheFileFor(context, hostId).delete()
    }

    private fun redrawPendingIntent(
      context: Context,
      hostId: String,
      flags: Int,
    ): PendingIntent? {
      val intent =
        Intent(context, OctantLiveStatusRedrawReceiver::class.java)
          .setAction(ACTION_REDRAW_STALE)
          .putExtra(EXTRA_HOST_ID, hostId)
      return PendingIntent.getBroadcast(
        context,
        ("live-status-stale:$hostId").hashCode(),
        intent,
        PendingIntent.FLAG_IMMUTABLE or flags,
      )
    }

    private fun cacheFileFor(context: Context, hostId: String): File {
      val dir = File(context.cacheDir, CACHE_DIR_NAME)
      if (!dir.exists()) dir.mkdirs()
      val digest = MessageDigest.getInstance("SHA-256").digest(hostId.toByteArray(Charsets.UTF_8))
      val hex = digest.joinToString("") { "%02x".format(it) }
      return File(dir, "$hex.json")
    }

    private fun writeCachedPayload(context: Context, hostId: String, payloadJson: String) {
      try {
        val target = cacheFileFor(context, hostId)
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(payloadJson, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
          target.writeText(payloadJson, Charsets.UTF_8)
          tmp.delete()
        }
      } catch (_: Throwable) {
        // Best-effort cache; failure never prevents posting the notification.
      }
    }

    private fun readCachedPayload(context: Context, hostId: String): String? =
      try {
        val file = cacheFileFor(context, hostId)
        if (file.isFile) file.readText(Charsets.UTF_8) else null
      } catch (_: Throwable) {
        null
      }
  }
}
