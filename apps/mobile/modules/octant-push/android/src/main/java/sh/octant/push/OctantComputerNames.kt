// The names this phone knows its paired computers by, kept in app-private
// SharedPreferences so the messaging service can name a live status whose
// computer left its own name out.

package sh.octant.push

import android.content.Context

object OctantComputerNames {
  private const val PREFS_NAME = "octant_push_computer_names"

  fun name(context: Context, hostId: String): String? =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(hostId, null)

  /** Replaces the whole list, so a computer that was removed is gone from it. */
  fun write(context: Context, names: Map<String, String>): Boolean {
    val edit = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear()
    for ((hostId, name) in names) edit.putString(hostId, name)
    return edit.commit()
  }
}
