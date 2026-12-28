package sh.octant.push

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.ListView
import android.widget.TextView

/** Only the immutable header intent opens this local, per-widget choice. */
class OctantWidgetFilterActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val choices = OctantStatusWidget.choices(this, id) ?: return finish()
    val options = listOf(null) + choices
    val selection = OctantStatusWidget.selected(this, id)
    val checked = options.indexOfFirst { it?.id == selection }
    val labels = options.map { it?.label ?: OutsideWords.text("All threads") }
    setFinishOnTouchOutside(true)
    setContentView(R.layout.octant_widget_picker)
    val heading = OutsideWords.text(if (choices.isEmpty()) "Open Octant to load saved views" else "Choose view")
    title = heading
    findViewById<TextView>(R.id.octant_picker_heading).text = heading
    findViewById<ListView>(R.id.octant_picker_choices).apply {
      adapter = ArrayAdapter(context, R.layout.octant_widget_choice, labels)
      if (checked >= 0) {
        setItemChecked(checked, true)
        setSelection(checked)
      }
      setOnItemClickListener { _, _, position, _ ->
        OctantStatusWidget.select(context, id, options[position]?.id)
        finish()
      }
    }
  }
}
