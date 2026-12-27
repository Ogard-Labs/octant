// Keeps the words the app wrote for `OutsideWords` in app-private
// SharedPreferences, so a message or a widget can use them when it starts the
// process by itself.

package sh.octant.push

import android.content.Context

object OctantOutsideWords {
  private const val PREFS_NAME = "octant_outside_words"
  private const val WORDS_KEY = "words"

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun load(context: Context) {
    prefs(context).getString(WORDS_KEY, null)?.let(OutsideWords::use)
  }

  /** Null when the words cannot be read; otherwise whether they are new. */
  fun save(context: Context, json: String): Boolean? {
    if (!OutsideWords.use(json)) return null
    if (prefs(context).getString(WORDS_KEY, null) == json) return false
    prefs(context).edit().putString(WORDS_KEY, json).apply()
    return true
  }
}
