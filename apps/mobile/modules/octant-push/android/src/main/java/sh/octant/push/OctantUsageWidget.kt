package sh.octant.push

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.format.DateFormat
import android.util.AtomicFile
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.util.Date
import kotlin.math.roundToInt
import org.json.JSONObject

/** An opt-in, read-only projection. The only tap opens the app's gated Usage page. */
class OctantUsageWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    update(context)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context, manager: AppWidgetManager, id: Int, options: Bundle,
  ) {
    update(context)
  }

  override fun onDisabled(context: Context) {
    update(context, clear = true)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == REDRAW) update(context) else super.onReceive(context, intent)
  }

  companion object {
    private const val REDRAW = "sh.octant.push.REDRAW_USAGE_WIDGET"

    @Synchronized
    fun update(context: Context, snapshotJson: String? = null, clear: Boolean = false): Boolean {
      OctantOutsideWords.load(context)
      val cache = AtomicFile(File(context.cacheDir, "octant-usage-widget-snapshot.json"))
      val manager = context.getSystemService(AppWidgetManager::class.java)
      val ids = manager?.getAppWidgetIds(ComponentName(context, OctantUsageWidget::class.java))
      val redraw = Intent(context, OctantUsageWidget::class.java).setAction(REDRAW)
      if (manager == null || ids == null || ids.isEmpty()) {
        cache.delete()
        redrawWidgetAt(context, redraw, null)
        return snapshotJson == null
      }

      val json = if (clear) null else snapshotJson ?: readWidgetCache(cache)
      val snapshot = json?.let(UsageWidgetSnapshot::parse)
      val saved = snapshotJson == null ||
        (snapshot != null && saveWidgetCache(cache, JSONObject(snapshot.fields())))
      // Do not leave a previous set of names on disk or on a reused launcher
      // view if the switch turns off or a replacement cannot be written.
      if (!saved || snapshot == null) cache.delete()
      val current = snapshot.takeIf { saved }
      val rows = current?.current(System.currentTimeMillis()).orEmpty()
      val updated = current?.let { LiveStatusNotificationParser.parseStaleEpochMs(it.updatedAt) }
      for (id in ids) {
        val layout = widgetLayout(manager.getAppWidgetOptions(id)) { width, height ->
          views(context, rows, updated, width, height)
        }
        manager.updateAppWidget(id, layout)
      }
      redrawWidgetAt(context, redraw, rows.mapNotNull { it.window.resetMs }.minOrNull())
      return saved
    }

    private fun views(
      context: Context, rows: List<UsageWidgetSnapshot.Line>, updated: Long?, width: Float, height: Float,
    ): RemoteViews {
      val view = RemoteViews(context.packageName, R.layout.octant_usage_widget)
      view.setOnClickPendingIntent(R.id.octant_usage, openOctant(context, "octant://usage"))
      view.setTextViewText(R.id.octant_usage_heading, OutsideWords.text("Usage"))
      val time = if (updated != null && width >= 180) {
        OutsideWords.text("Updated {0}", DateFormat.getTimeFormat(context).format(Date(updated)))
      } else ""
      view.setTextViewText(R.id.octant_usage_time, time)
      view.removeAllViews(R.id.octant_usage_rows)
      view.setViewVisibility(R.id.octant_usage_empty, if (rows.isEmpty()) View.VISIBLE else View.GONE)
      if (rows.isEmpty()) {
        val prompt = if (updated == null) {
          OutsideWords.text("Turn on “Show usage in widgets” in Octant’s Usage page.")
        } else OutsideWords.text("No plan usage to show right now.")
        view.setTextViewText(R.id.octant_usage_empty, prompt)
        return view
      }

      val rowHeight = maxOf(52f, 44f * context.resources.configuration.fontScale)
      val limit = ((height - 40) / rowHeight).toInt().coerceIn(1, 7)
      val manyComputers = rows.map { it.computer }.distinct().size > 1
      for (line in rows.take(limit)) {
        val row = RemoteViews(context.packageName, R.layout.octant_usage_row)
        val title = if (manyComputers) listOf(line.account, line.computer).joinToString(" · ") else line.account
        row.setTextViewText(R.id.octant_usage_title, title)
        row.setTextViewText(R.id.octant_usage_window, line.window.name)
        row.setTextViewText(R.id.octant_usage_share, line.window.share)
        row.setProgressBar(R.id.octant_usage_meter, 100, (line.window.fraction * 100).roundToInt(), false)
        view.addView(R.id.octant_usage_rows, row)
      }
      return view
    }
  }
}
