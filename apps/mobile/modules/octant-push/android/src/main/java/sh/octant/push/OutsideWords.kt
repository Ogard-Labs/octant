// The words Octant shows outside its own screens: the widget, notifications and
// their buttons. A message can arrive before the app has run, so the app writes
// its words down each time it starts, in the language it speaks. That can be
// one the person chose for Octant alone, which Android knows nothing of. A word
// that is not here is said in English. Pure Kotlin with no Android
// dependencies, so a desktop JVM test runs the same rules.

package sh.octant.push

object OutsideWords {
  @Volatile private var json: String? = null
  @Volatile private var words: Map<*, *> = emptyMap<String, String>()
  /** The closed wording a computer sends in an alert. */
  @Volatile private var alerts: Map<*, *> = emptyMap<String, String>()

  /** False when the words cannot be read; the ones held stay in use. */
  @Synchronized
  fun use(next: String): Boolean {
    if (next == json) return true
    val root = MinimalJson.parse(next) as? Map<*, *> ?: return false
    if (root["v"] != 1L) return false
    words = root["words"] as? Map<*, *> ?: return false
    alerts = root["alerts"] as? Map<*, *> ?: return false
    json = next
    return true
  }

  /** The phrase in the app's language, with `{0}` where a value goes in. */
  fun text(english: String, vararg values: Any): String =
    fill(words[english] as? String ?: english, values.map(Any::toString))

  /** "Approval needed: Ship release", of which only the first part is Octant's. */
  fun alertTitle(title: String): String {
    (alerts[title] as? String)?.let { return it }
    val mark = title.indexOf(": ")
    if (mark < 0) return title
    val kind = alerts[title.substring(0, mark)] as? String ?: return title
    return kind + title.substring(mark)
  }

  /** "Website · On Studio Mac". A Project's or a computer's name stays as it is. */
  fun alertBody(body: String): String {
    val parts = body.split(" · ")
    return parts.mapIndexed { index, part -> alertPart(part, index == parts.lastIndex) }.joinToString(" · ")
  }

  private fun alertPart(part: String, last: Boolean): String {
    // A Project's name can come first and read like Octant's own words, so
    // only a count is taken for ours there: "3 more".
    if (last) (alerts[part] as? String)?.let { return it }
    for ((english, translated) in alerts) {
      if (english !is String || translated !is String) continue
      val slot = english.indexOf("{0}")
      if (slot < 0) continue
      val before = english.substring(0, slot)
      val after = english.substring(slot + 3)
      if (before.isEmpty() == last) continue
      if (part.length <= before.length + after.length) continue
      if (!part.startsWith(before) || !part.endsWith(after)) continue
      val value = part.substring(before.length, part.length - after.length)
      if (!last && !value.all(Char::isDigit)) continue
      return fill(translated, listOf(alerts[value] as? String ?: value))
    }
    return part
  }

  private fun fill(words: String, values: List<String>): String =
    values.foldIndexed(words) { index, filled, value -> filled.replace("{$index}", value) }
}
