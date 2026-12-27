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
import android.util.TypedValue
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

  override fun onDeleted(context: Context, ids: IntArray) {
    val edit = selections(context).edit()
    for (id in ids) edit.remove(id.toString())
    edit.apply()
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

    // Cache eviction must never turn a filtered widget into All threads.
    // Keep just the opaque selection per instance, never a name or row.
    private fun selections(context: Context) =
      context.getSharedPreferences("octant_widget_filters", Context.MODE_PRIVATE)

    internal fun selected(context: Context, id: Int): String? =
      selections(context).getString(id.toString(), null)

    private fun installed(context: Context, id: Int): Boolean =
      context.getSystemService(AppWidgetManager::class.java)
        ?.getAppWidgetInfo(id)?.provider == ComponentName(context, OctantStatusWidget::class.java)

    @Synchronized
    internal fun select(context: Context, id: Int, filterId: String?) {
      if (!installed(context, id)) return
      selections(context).edit().putString(id.toString(), filterId).apply()
      update(context)
    }

    private fun cache(context: Context) = AtomicFile(File(context.cacheDir, "octant-widget-snapshot.json"))

    private fun read(cache: AtomicFile): String? = try {
      cache.readFully().toString(Charsets.UTF_8)
    } catch (_: IOException) {
      null
    }

    @Synchronized
    internal fun choices(context: Context, id: Int): List<WidgetChoice>? {
      if (!installed(context, id)) return null
      val json = read(cache(context)) ?: return emptyList()
      return LiveStatusNotificationParser.parseWidgetSnapshot(
        json, OctantForgottenHosts.read(context), removedThrough,
      )?.choices.orEmpty()
    }

    @Synchronized
    fun update(context: Context, snapshotJson: String? = null, removeHost: String? = null): Boolean {
      val now = System.currentTimeMillis()
      if (removeHost != null) removedThrough[removeHost] = now
      val cache = cache(context)
      val manager = context.getSystemService(AppWidgetManager::class.java)
      val ids = manager?.getAppWidgetIds(ComponentName(context, OctantStatusWidget::class.java))
      if (manager == null || ids == null || ids.isEmpty()) {
        cache.delete()
        schedule(context, null)
        return snapshotJson == null
      }

      val json = snapshotJson ?: read(cache)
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
        val filterId = selected(context, id)
        val view = snapshot?.view(filterId)
        val unavailable = filterId != null && view == null
        val layout = layout(context, id, view, unavailable, now, manager.getAppWidgetOptions(id))
        manager.updateAppWidget(id, layout)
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

    private fun layout(
      context: Context, id: Int, view: WidgetView?, unavailable: Boolean, now: Long, options: Bundle,
    ): RemoteViews {
      val picker = PendingIntent.getActivity(
        context, id, Intent(context, OctantWidgetFilterActivity::class.java)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
      val rowHeight = maxOf(48f, 38f * context.resources.configuration.fontScale)
      fun sized(width: Float, height: Float): RemoteViews {
        val limit = ((height - 40) / rowHeight).toInt().coerceIn(1, 6)
        return views(context, picker, view, unavailable, now, limit, width >= 180)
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
      context: Context, picker: PendingIntent, view: WidgetView?, unavailable: Boolean,
      now: Long, limit: Int, showTime: Boolean,
    ): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.octant_status_widget)
      views.setImageViewResource(R.id.octant_widget_icon, context.applicationInfo.icon)
      views.setViewVisibility(R.id.octant_widget_icon, if (showTime) View.VISIBLE else View.GONE)
      views.setTextViewTextSize(R.id.octant_widget_filter, TypedValue.COMPLEX_UNIT_SP, if (showTime) 14f else 12f)
      val background = if (unavailable) picker else open(context, view?.deepLink ?: "octant://threads")
      views.setOnClickPendingIntent(R.id.octant_widget, background)
      val label = view?.label ?: context.getString(
        if (unavailable) R.string.octant_widget_choose else R.string.octant_widget_all,
      )
      views.setOnClickPendingIntent(R.id.octant_widget_picker, picker)
      views.setTextViewText(R.id.octant_widget_filter, label)
      views.setContentDescription(R.id.octant_widget_picker, context.getString(R.string.octant_widget_change, label))
      val updated = view?.let { LiveStatusNotificationParser.parseStaleEpochMs(it.updatedAt) }
      val time = if (showTime && updated != null) DateFormat.getTimeFormat(context).format(Date(updated)) else ""
      views.setTextViewText(R.id.octant_widget_time, time)
      // A launcher may reapply actions to the previous view after a removal.
      views.removeAllViews(R.id.octant_widget_rows)
      if (view == null || view.rows.isEmpty()) {
        val prompt = when {
          unavailable -> R.string.octant_widget_unavailable
          view == null -> R.string.octant_widget_refresh
          view.hidesEveryName -> R.string.octant_widget_names_hidden
          view.label != null -> R.string.octant_widget_no_matches
          else -> R.string.octant_widget_empty
        }
        views.setViewVisibility(R.id.octant_widget_empty, View.VISIBLE)
        views.setTextViewText(R.id.octant_widget_empty, context.getString(prompt))
        return views
      }
      views.setViewVisibility(R.id.octant_widget_empty, View.GONE)
      for (thread in view.rows.take(limit)) {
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
      fun hostFields(host: ParsedLiveStatus) = mapOf(
        "hostId" to host.hostId, "computerName" to host.computerName,
        "updatedAt" to host.occurredAt, "staleAt" to host.staleAt,
        "counts" to with(host.counts) {
          mapOf("needsYou" to needsYou, "failed" to failed, "working" to working, "done" to done)
        },
        "namesHidden" to host.namesHidden,
        "rows" to host.rows.map { row ->
          mapOf(
            "hostId" to host.hostId, "computerName" to host.computerName,
            "threadId" to row.threadId, "mode" to row.mode, "status" to row.status,
            "title" to row.title, "projectName" to row.projectName, "updatedAt" to row.updatedAt,
          )
        },
      )
      val json = JSONObject(mapOf(
        "version" to 1, "updatedAt" to snapshot.updatedAt, "staleAt" to snapshot.staleAt,
        "arrangement" to snapshot.arrangement,
        "hosts" to snapshot.hosts.map(::hostFields),
        "filters" to snapshot.filters.map {
          mapOf("id" to it.id, "name" to it.name, "host" to hostFields(it.host))
        },
        "collections" to snapshot.collections.map {
          mapOf("id" to it.id, "name" to it.name, "hosts" to it.hosts.map(::hostFields))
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
