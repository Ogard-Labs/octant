// The words the app wrote down for what the share receiver says, in the
// language the app speaks. The receiver runs without the app, so they are kept
// in app-private SharedPreferences; a word that is not there is said in English.

package sh.octant.share

import android.content.Context
import org.json.JSONException
import org.json.JSONObject

object OctantShareWords {
  private const val PREFS_NAME = "octant_share_words"
  private const val WORDS_KEY = "words"

  fun text(context: Context, english: String): String =
    read(prefs(context).getString(WORDS_KEY, null))?.optString(english, english) ?: english

  fun save(context: Context, json: String): Boolean {
    if (read(json) == null) return false
    prefs(context).edit().putString(WORDS_KEY, json).apply()
    return true
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun read(json: String?): JSONObject? = try {
    json?.let(::JSONObject)?.takeIf { it.optInt("v") == 1 }?.optJSONObject("words")
  } catch (_: JSONException) {
    null
  }
}
