// Receives the data-only v2 message a paired computer sends directly through
// FCM, validates its fields and display text, and posts the notification
// itself. Messages from a computer the person removed from this phone are
// dropped. Tapping opens the deep link in the app, behind its own unlock.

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
    val hostId = data["hostId"]
    if (hostId != null && forgotten.contains(hostId)) return
    val parsed = DirectNotificationParser.parse(data, forgotten)
    post(this, parsed)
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

    fun liveStatusTag(hostId: String): String = "live-status:$hostId"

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
    fun postLiveStatus(
      context: Context,
      status: ParsedLiveStatus,
      rawPayloadJson: String? = null,
      silentRedraw: Boolean = false,
    ) {
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) {
        OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(context, status.hostId)
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(
            LIVE_STATUS_CHANNEL_ID,
            "Live agent status",
            NotificationManager.IMPORTANCE_LOW,
          )
        )
      }
      val nowMs = System.currentTimeMillis()
      val title = LiveStatusNotificationParser.formatSummaryTitle(status)
      val lines = LiveStatusNotificationParser.formatLines(status, nowMs)
      val primaryText = lines.firstOrNull() ?: "No active threads"
      val inboxStyle = NotificationCompat.InboxStyle().setBigContentTitle(title)
      for (line in lines) inboxStyle.addLine(line)

      val open =
        Intent(Intent.ACTION_VIEW, Uri.parse(status.deepLink))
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
          .setSmallIcon(context.applicationInfo.icon)
          .setContentTitle(title)
          .setContentText(primaryText)
          .setStyle(inboxStyle)
          .setOngoing(true)
          .setOnlyAlertOnce(silent)
          .setSilent(silent)
          .setContentIntent(pendingOpen)

      // Request Android 16+ (API 36) Live Update promotion when allowed; fall
      // back to an ordinary ongoing notification if unavailable or declined.
      if (Build.VERSION.SDK_INT >= 36) {
        try {
          val systemManager =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          val canPromoteMethod = systemManager.javaClass.getMethod("canPostPromotedNotifications")
          val canPromote = canPromoteMethod.invoke(systemManager) as? Boolean == true
          if (canPromote) {
            val requestPromoted =
              builder.javaClass.getMethod("setRequestPromotedOngoing", Boolean::class.javaPrimitiveType)
            requestPromoted.invoke(builder, true)
          }
        } catch (_: Throwable) {
          // Graceful fallback to an ordinary ongoing notification.
        }
      }

      try {
        manager.notify(liveStatusTag(status.hostId), LIVE_STATUS_NOTIFICATION_ID, builder.build())
        OctantLiveStatusRedrawReceiver.scheduleOrCancel(context, status, rawPayloadJson, nowMs)
      } catch (_: SecurityException) {
        // Notifications were switched off between the check and the post.
        OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(context, status.hostId)
      }
    }

    fun post(context: Context, parsed: DirectNotification?) {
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
          NotificationChannel(CHANNEL_ID, "Thread updates", NotificationManager.IMPORTANCE_HIGH)
        )
      }
      val builder =
        NotificationCompat.Builder(context, CHANNEL_ID)
          .setSmallIcon(context.applicationInfo.icon)
          .setContentTitle(parsed?.title ?: DirectNotificationParser.PLACEHOLDER_TITLE)
          .setContentText(parsed?.body ?: DirectNotificationParser.PLACEHOLDER_BODY)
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
        val open =
          Intent(Intent.ACTION_VIEW, Uri.parse(parsed.deepLink))
            .setPackage(context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        builder.setContentIntent(
          PendingIntent.getActivity(
            context,
            id,
            open,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
          )
        )
        // Review and Reply only open the thread (the app's own unlock still
        // stands in front of it); neither approves or sends anything.
        val action =
          when (parsed.category) {
            "review" -> "Review" to "card"
            "reply" -> "Reply" to "composer"
            else -> null
          }
        if (action != null && !parsed.deepLink.contains('?')) {
          val focused =
            Intent(Intent.ACTION_VIEW, Uri.parse(parsed.deepLink + "?focus=" + action.second))
              .setPackage(context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
          builder.addAction(
            0,
            action.first,
            PendingIntent.getActivity(
              context,
              id + 1,
              focused,
              PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ),
          )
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
