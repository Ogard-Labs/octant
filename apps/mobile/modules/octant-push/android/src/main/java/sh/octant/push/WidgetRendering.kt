package sh.octant.push

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.AtomicFile
import android.util.SizeF
import android.widget.RemoteViews
import java.io.IOException
import org.json.JSONObject

/** The same state appears on the home screen and in ongoing status notifications. */
internal fun statusGlyph(status: String?, stale: Boolean): Int =
  if (stale) R.drawable.octant_status_stale else when (status) {
    "working" -> R.drawable.octant_status_working
    "approval-needed" -> R.drawable.octant_status_approval
    "needs-input" -> R.drawable.octant_status_input
    "failed" -> R.drawable.octant_status_failed
    "done" -> R.drawable.octant_status_done
    else -> R.drawable.octant_status_recent
  }

/** A launcher can supply a different shape for each orientation. */
internal fun widgetLayout(options: Bundle, sized: (Float, Float) -> RemoteViews): RemoteViews {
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

internal fun redrawWidgetAt(context: Context, intent: Intent, deadline: Long?) {
  val alarms = context.getSystemService(AlarmManager::class.java) ?: return
  val flags = if (deadline == null) PendingIntent.FLAG_NO_CREATE else PendingIntent.FLAG_UPDATE_CURRENT
  val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or flags)
    ?: return
  if (deadline == null) alarms.cancel(pending) else alarms.set(AlarmManager.RTC, deadline, pending)
}

internal fun openOctant(context: Context, link: String): PendingIntent =
  PendingIntent.getActivity(
    context, 0,
    Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

internal fun readWidgetCache(cache: AtomicFile): String? = try {
  cache.readFully().toString(Charsets.UTF_8)
} catch (_: IOException) {
  null
}

internal fun saveWidgetCache(cache: AtomicFile, json: JSONObject): Boolean {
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
