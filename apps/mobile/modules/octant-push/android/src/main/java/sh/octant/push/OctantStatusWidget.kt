package sh.octant.push

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.format.DateFormat
import android.util.AtomicFile
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.io.IOException
import java.util.Date
import org.json.JSONObject

class OctantStatusWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    update(context)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context, manager: AppWidgetManager, id: Int, options: Bundle,
  ) {
    update(context)
  }

  override fun onDisabled(context: Context) {
    update(context)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == REDRAW) update(context) else super.onReceive(context, intent)
  }

  companion object {
    private const val REDRAW = "sh.octant.push.REDRAW_WIDGET"

    // A queued bridge call can arrive after removal, even before forgetHost
    // persists the block. These cutoffs only need to outlive pending calls.
    private val removedThrough = mutableMapOf<String, Long>()
    private var latestWrite = Long.MIN_VALUE

    @Synchronized
    fun update(context: Context, snapshotJson: String? = null, removeHost: String? = null): Boolean {
      val now = System.currentTimeMillis()
      if (removeHost != null) removedThrough[removeHost] = now
      val cache = AtomicFile(File(context.cacheDir, "octant-widget-snapshot.json"))
      val manager = context.getSystemService(AppWidgetManager::class.java)
      val ids = manager?.getAppWidgetIds(ComponentName(context, OctantStatusWidget::class.java))
      if (manager == null || ids == null || ids.isEmpty()) {
        cache.delete()
        schedule(context, null)
        return snapshotJson == null
      }

      val json = snapshotJson ?: try {
        cache.readFully().toString(Charsets.UTF_8)
      } catch (_: IOException) {
        null
      }
      val forgotten = OctantForgottenHosts.read(context)
      val snapshot = json?.let {
        LiveStatusNotificationParser.parseWidgetSnapshot(it, forgotten + listOfNotNull(removeHost), removedThrough)
      }
      val timestamp = snapshot?.let { LiveStatusNotificationParser.parseStaleEpochMs(it.updatedAt) }
      if (snapshotJson != null && timestamp != null && timestamp < latestWrite) return false
      if (timestamp != null) {
        latestWrite = maxOf(latestWrite, timestamp)
        removedThrough.entries.removeAll { it.value < latestWrite }
      }

      // Never keep a previous snapshot with names when its replacement is
      // unreadable, or fall back to it after a failed removal.
      var saved = true
      if (snapshot == null || snapshot.hosts.isEmpty()) {
        cache.delete()
      } else if (snapshotJson != null || removeHost != null) {
        saved = save(cache, snapshot)
        if (!saved) cache.delete()
      }
      for (id in ids) {
        manager.updateAppWidget(id, layout(context, snapshot, now, manager.getAppWidgetOptions(id)))
      }
      schedule(context, snapshot?.nextRedrawMs(now))
      return saved && (snapshotJson == null || snapshot != null)
    }

    private fun schedule(context: Context, deadline: Long?) {
      val alarms = context.getSystemService(AlarmManager::class.java) ?: return
      val intent = Intent(context, OctantStatusWidget::class.java).setAction(REDRAW)
      val flags = if (deadline == null) PendingIntent.FLAG_NO_CREATE else PendingIntent.FLAG_UPDATE_CURRENT
      val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or flags)
        ?: return
      if (deadline == null) alarms.cancel(pending) else alarms.set(AlarmManager.RTC, deadline, pending)
    }

    private fun layout(context: Context, snapshot: WidgetSnapshot?, now: Long, options: Bundle): RemoteViews {
      val rowHeight = maxOf(48f, 38f * context.resources.configuration.fontScale)
      fun sized(width: Float, height: Float): RemoteViews {
        val limit = ((height - 40) / rowHeight).toInt().coerceIn(1, 5)
        return views(context, snapshot, now, limit, width >= 180)
      }
      // Newer launchers give actual sizes for each orientation. The two
      // minimum dimensions can otherwise describe different orientations.
      if (Build.VERSION.SDK_INT >= 31) {
        @Suppress("DEPRECATION") // The typed overload needs API 33.
        val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
        if (!sizes.isNullOrEmpty()) return RemoteViews(sizes.associateWith { sized(it.width, it.height) })
      }
      return sized(
        options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).toFloat(),
        options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).toFloat(),
      )
    }

    private fun views(
      context: Context, snapshot: WidgetSnapshot?, now: Long, limit: Int, showTime: Boolean,
    ): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.octant_status_widget)
      views.setImageViewResource(R.id.octant_widget_icon, context.applicationInfo.icon)
      views.setOnClickPendingIntent(R.id.octant_widget, open(context, "octant://inbox"))
      val updated = snapshot?.let { LiveStatusNotificationParser.parseStaleEpochMs(it.updatedAt) }
      val time = if (showTime && updated != null) DateFormat.getTimeFormat(context).format(Date(updated)) else ""
      views.setTextViewText(R.id.octant_widget_time, time)
      // A launcher may reapply actions to the previous view after a removal.
      views.removeAllViews(R.id.octant_widget_rows)
      if (snapshot == null || snapshot.rows.isEmpty()) {
        val prompt = if (snapshot == null) R.string.octant_widget_refresh else R.string.octant_widget_empty
        views.setViewVisibility(R.id.octant_widget_empty, View.VISIBLE)
        views.setTextViewText(R.id.octant_widget_empty, context.getString(prompt))
        return views
      }
      views.setViewVisibility(R.id.octant_widget_empty, View.GONE)
      for (thread in snapshot.rows.take(limit)) {
        val row = RemoteViews(context.packageName, R.layout.octant_status_row)
        val (title, detail) = thread.text(now)
        row.setTextViewText(R.id.octant_widget_title, title)
        row.setTextViewText(R.id.octant_widget_detail, detail)
        row.setOnClickPendingIntent(R.id.octant_widget_row, open(context, thread.deepLink))
        views.addView(R.id.octant_widget_rows, row)
      }
      return views
    }

    private fun open(context: Context, link: String): PendingIntent =
      PendingIntent.getActivity(
        context, 0,
        Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )

    // Rebuild V1 from checked fields only. Never persist the raw bridge
    // argument, which can contain forgotten computers or unknown fields.
    private fun save(cache: AtomicFile, snapshot: WidgetSnapshot): Boolean {
      val json = JSONObject(mapOf(
        "version" to 1, "updatedAt" to snapshot.updatedAt, "staleAt" to snapshot.staleAt,
        "arrangement" to snapshot.arrangement,
        "hosts" to snapshot.hosts.map { host ->
          mapOf(
            "hostId" to host.hostId, "computerName" to host.computerName,
            "updatedAt" to host.occurredAt, "staleAt" to host.staleAt,
            "counts" to with(host.counts) {
              mapOf("needsYou" to needsYou, "failed" to failed, "working" to working, "done" to done)
            },
            "rows" to host.rows.map { row ->
              mapOf(
                "hostId" to host.hostId, "computerName" to host.computerName,
                "threadId" to row.threadId, "mode" to row.mode, "status" to row.status,
                "title" to row.title, "projectName" to row.projectName, "updatedAt" to row.updatedAt,
              )
            },
          )
        },
      ))
      val output = try { cache.startWrite() } catch (_: IOException) { return false }
      return try {
        output.write(json.toString().toByteArray(Charsets.UTF_8))
        cache.finishWrite(output)
        true
      } catch (_: IOException) {
        cache.failWrite(output)
        false
      }
    }
  }
}
