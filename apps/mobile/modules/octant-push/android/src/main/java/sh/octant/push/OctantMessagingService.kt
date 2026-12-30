// Receives the data-only message a paired computer sends through FCM, opens
// its text when the computer sealed it to this phone, validates its fields and
// display text, and posts the notification itself. Messages from a computer
// the person removed from this phone are dropped. Tapping opens the deep link
// in the app, behind its own unlock.

package sh.octant.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class OctantMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    val forgotten = OctantForgottenHosts.read(this)
    if (data["type"] == "live-status") {
      val parsed = LiveStatusNotificationParser.parseFcmData(data, forgotten) ?: return
      if (parsed.event == "end") {
        cancelLiveStatus(this, parsed.hostId)
      } else {
        postLiveStatus(this, parsed, rawPayloadJson = data["payload"])
      }
      return
    }
    val fields = SealedPushText.fields(data) { NotificationKeyVault(this).keys() }
    if (SealedPushText.isFromRemoved(fields, forgotten)) return
    post(this, fields?.let { DirectNotificationParser.parse(it, forgotten) })
  }

  // A new token is noticed the next time the app opens, which compares it with
  // the one it registered; nothing is sent from here.
  override fun onNewToken(token: String) {}

  companion object {
    private const val CHANNEL_ID = "octant-threads"
    private const val LIVE_STATUS_CHANNEL_ID = "octant-live-status"
    private const val LIVE_STATUS_NOTIFICATION_ID = 0x4F435401

    @Volatile private var foregroundHostId: String = ""
    @Volatile private var foregroundThreadId: String = ""

    fun setForegroundThread(hostId: String, threadId: String) {
      foregroundHostId = hostId
      foregroundThreadId = threadId
    }

    fun liveStatusTag(hostId: String): String = LiveStatusHosts.tag(hostId)

    private fun livePreferences(context: Context) =
      context.getSharedPreferences("octant_live_status", Context.MODE_PRIVATE)

    private fun followedHosts(context: Context): Set<String> =
      livePreferences(context).getStringSet("followed", emptySet()).orEmpty()

    // Serialize replacement and cancellation with every post, including delayed
    // FCM deliveries and redraws of a cached card while the app is closed.
    @Synchronized
    fun setLiveStatusHosts(context: Context, hostIds: List<String>): Boolean {
      val previous = followedHosts(context)
      val followed = hostIds.toSet()
      val saved = livePreferences(context).edit().putStringSet("followed", followed).commit()
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val tags = manager.activeNotifications.mapNotNull {
        if (it.id == LIVE_STATUS_NOTIFICATION_ID) it.tag else null
      }
      for (hostId in LiveStatusHosts.toEnd(previous, tags, followed)) {
        cancelLiveStatus(context, hostId)
      }
      return saved
    }

    /** Whether this computer's ongoing notification is on the phone now. */
    fun showsLiveStatus(context: Context, hostId: String): Boolean {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val tag = liveStatusTag(hostId)
      return manager.activeNotifications.any {
        it.tag == tag && it.id == LIVE_STATUS_NOTIFICATION_ID
      }
    }

    fun cancelLiveStatus(context: Context, hostId: String) {
      OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(context, hostId)
      NotificationManagerCompat.from(context).cancel(liveStatusTag(hostId), LIVE_STATUS_NOTIFICATION_ID)
    }

    /**
     * Posts or updates one ongoing notification per computer (a promoted Live
     * Update on Android 16+ when promotion is permitted, falling back smoothly
     * to an ordinary ongoing notification otherwise). Carries zero action
     * buttons — awareness only. Schedules a stale-deadline redraw at `staleAt`
     * when unfinished rows are present so disconnected computers transition to
     * "Out of date".
     */
    @Synchronized
    fun postLiveStatus(
      context: Context,
      parsed: ParsedLiveStatus,
      rawPayloadJson: String? = null,
      silentRedraw: Boolean = false,
    ): Boolean {
      if (!LiveStatusHosts.mayPost(parsed.hostId, followedHosts(context), OctantForgottenHosts.read(context))) {
        cancelLiveStatus(context, parsed.hostId)
        return false
      }
      OctantOutsideWords.load(context)
      val status = LiveStatusNotificationParser.named(parsed) { OctantComputerNames.name(context, it) }
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) {
        OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(context, status.hostId)
        return false
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(
            LIVE_STATUS_CHANNEL_ID,
            OutsideWords.text("Live agent status"),
            NotificationManager.IMPORTANCE_LOW,
          )
        )
      }
      val nowMs = System.currentTimeMillis()
      val compact = LiveStatusNotificationParser.compactSummary(status, nowMs)
      val title = LiveStatusNotificationParser.formatSummaryTitle(status, nowMs, includeComputer = compact == null)
      val lines = LiveStatusNotificationParser.formatLines(status, nowMs)
      val primaryText = lines.firstOrNull() ?: OutsideWords.text("No active threads")
      val current = LiveStatusNotificationParser.currentRow(status, nowMs)
      val stale = status.rows.any {
        LiveStatusNotificationParser.isRowOutOfDate(it.status, status.staleAt, nowMs)
      }
      val start = LiveStatusNotificationParser.turnStartMs(status, nowMs)

      val open =
        Intent(Intent.ACTION_VIEW, Uri.parse(LiveStatusNotificationParser.openLink(status, nowMs)))
          .setPackage(context.packageName)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      val pendingOpen =
        PendingIntent.getActivity(
          context,
          liveStatusTag(status.hostId).hashCode(),
          open,
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

      val silent = silentRedraw || status.urgency != "high"
      val builder =
        NotificationCompat.Builder(context, LIVE_STATUS_CHANNEL_ID)
          .setSmallIcon(statusGlyph(status.rows.firstOrNull()?.status, stale))
          .setContentTitle(compact ?: title)
          .setContentText(primaryText)
          .setStyle(
            NotificationCompat.BigTextStyle().setBigContentTitle(title).bigText(lines.joinToString("\n"))
          )
          .setShowWhen(start != null)
          .setAllowSystemGeneratedContextualActions(false)
          .setOngoing(true)
          .setOnlyAlertOnce(silent)
          .setSilent(silent)
          .setContentIntent(pendingOpen)
      if (compact != null) builder.setSubText(status.computerName)
      if (start != null) builder.setWhen(start).setUsesChronometer(true)
      current?.turnProgress?.let { progress ->
        progress.total?.let { total -> builder.setProgress(total, progress.completed, false) }
      }

      // Request Android 16+ (API 36) Live Update promotion when allowed; fall
      // back to an ordinary ongoing notification if unavailable or declined.
      if (Build.VERSION.SDK_INT >= 36 && current != null) {
        try {
          val systemManager =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          val canPromoteMethod = systemManager.javaClass.getMethod("canPostPromotedNotifications")
          val canPromote = canPromoteMethod.invoke(systemManager) as? Boolean == true
          if (canPromote) {
            val requestPromoted =
              builder.javaClass.getMethod("setRequestPromotedOngoing", Boolean::class.javaPrimitiveType)
            requestPromoted.invoke(builder, true)
            if (compact != null) {
              val counts = status.counts
              val chip =
                if (counts.needsYou > 0) OutsideWords.text("{0} wait", counts.needsYou)
                else OutsideWords.text("{0} live", counts.working)
              builder.javaClass.getMethod("setShortCriticalText", String::class.java).invoke(builder, chip)
            }
          }
        } catch (_: Throwable) {
          // Graceful fallback to an ordinary ongoing notification.
        }
      }

      try {
        manager.notify(liveStatusTag(status.hostId), LIVE_STATUS_NOTIFICATION_ID, builder.build())
        OctantLiveStatusRedrawReceiver.scheduleOrCancel(context, status, rawPayloadJson, nowMs)
        return true
      } catch (_: SecurityException) {
        // Notifications were switched off between the check and the post.
        OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(context, status.hostId)
        return false
      }
    }

    fun post(context: Context, parsed: DirectNotification?) {
      OctantOutsideWords.load(context)
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) return
      // A completion or failure about the thread on screen posts nothing; an
      // approval or waiting alert about it still does.
      if (parsed != null &&
        (parsed.kind == "completion" || parsed.kind == "failure") &&
        DirectNotificationParser.isAbout(parsed.deepLink, foregroundHostId, foregroundThreadId)
      ) return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(
            CHANNEL_ID,
            OutsideWords.text("Thread updates"),
            NotificationManager.IMPORTANCE_HIGH,
          )
        )
      }
      val builder =
        NotificationCompat.Builder(context, CHANNEL_ID)
          .setSmallIcon(context.applicationInfo.icon)
          .setContentTitle(OutsideWords.alertTitle(parsed?.title ?: DirectNotificationParser.PLACEHOLDER_TITLE))
          .setContentText(OutsideWords.alertBody(parsed?.body ?: DirectNotificationParser.PLACEHOLDER_BODY))
          .setAllowSystemGeneratedContextualActions(false)
          .setAutoCancel(true)
      // A thread keeps one notification: the next update replaces it.
      var tag: String? = null
      var id = 0
      if (parsed != null) {
        tag = parsed.hostId
        id =
          if (parsed.deepLink.endsWith("/new-devices")) {
            (parsed.deepLink + "\n" + parsed.title + "\n" + parsed.body).hashCode()
          } else {
            parsed.deepLink.hashCode()
          }
        // Every tap goes through the foreground app's unlock and confirmation flow.
        fun open(link: String, requestCode: Int): PendingIntent {
          val intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(link))
              .setPackage(context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
          return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
          )
        }
        builder.setContentIntent(open(parsed.deepLink, id))
        parsed.actions.forEachIndexed { index, (label, link) ->
          builder.addAction(0, label, open(link, id + index + 1))
        }
      }
      try {
        manager.notify(tag, id, builder.build())
      } catch (_: SecurityException) {
        // Notifications were switched off between the check and the post.
      }
    }
  }
}
