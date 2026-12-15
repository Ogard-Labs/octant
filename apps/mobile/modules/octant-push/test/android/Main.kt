// Runs DirectNotificationParser from the command line on a desktop JVM so a
// test can verify the exact Kotlin the Android messaging service runs. Takes
// key=value pairs (with forgotten=id1,id2 optional) and writes one JSON line.

package sh.octant.push

import java.io.PrintStream

private fun quote(value: String): String {
  val out = StringBuilder("\"")
  for (character in value) {
    when {
      character == '"' -> out.append("\\\"")
      character == '\\' -> out.append("\\\\")
      character.code < 0x20 -> out.append(String.format("\\u%04x", character.code))
      else -> out.append(character)
    }
  }
  return out.append('"').toString()
}

fun main(args: Array<String>) {
  checkNotificationActions()
  val data = mutableMapOf<String, String>()
  var forgotten = emptySet<String>()
  for (arg in args) {
    val eq = arg.indexOf('=')
    if (eq <= 0) continue
    val key = arg.substring(0, eq)
    val value = arg.substring(eq + 1)
    if (key == "__forgotten") {
      forgotten = value.split(',').filter { it.isNotEmpty() }.toSet()
    } else {
      data[key] = value
    }
  }
  val parsed = DirectNotificationParser.parse(data, forgotten)
  val out = PrintStream(System.out, true, "UTF-8")
  if (parsed == null) {
    out.println("{\"status\":\"placeholder\"}")
  } else {
    out.println(
      "{\"body\":${quote(parsed.body)},\"category\":${quote(parsed.category ?: "")},\"deepLink\":${quote(parsed.deepLink)},\"hostId\":${quote(parsed.hostId)},\"kind\":${quote(parsed.kind)},\"status\":\"parsed\",\"title\":${quote(parsed.title)}}"
    )
  }
}

private fun checkNotificationActions() {
  val host = mapOf("v" to "2", "hostId" to "studio", "title" to "Update", "category" to "review")
  val thread = host + mapOf("threadId" to "one", "mode" to "work")
  val placeholder = mapOf("title" to "Octant", "body" to "A paired computer has an update")
  val parser = DirectNotificationParser
  val link = "octant://hosts/studio/threads/work/one"
  val reply = "Reply" to "$link?focus=composer"
  val snooze = "Snooze" to "$link?focus=snooze"
  val expected = mapOf(
    "approval-needed" to listOf("Review" to "$link?focus=card"),
    "waiting" to listOf(reply),
    "completion" to listOf(reply, snooze),
    "failure" to listOf("Follow up" to "$link?focus=composer", snooze),
  )
  for ((kind, actions) in expected) {
    val alert = thread + ("kind" to kind)
    val parsed = checkNotNull(parser.parse(alert))
    check(parsed.deepLink == link && parsed.actions == actions) { "$kind actions" }
    check(checkNotNull(parser.parse(alert - "mode")).actions.isEmpty()) { "$kind without a mode" }
    check(checkNotNull(parser.parse(alert - "mode" - "threadId")).actions.isEmpty()) { "$kind without a thread" }
    check(checkNotNull(parser.parse(alert + placeholder)).actions.isEmpty()) { "$kind placeholder" }
    check(parser.parse(alert, setOf("studio")) == null)
  }
  check(parser.parse(thread + ("kind" to "unknown")) == null)
  val summary = host + ("kind" to "held-summary")
  val parsed = checkNotNull(parser.parse(summary))
  check(parsed.deepLink == "octant://inbox")
  check(parsed.actions == listOf("View activity" to "octant://activity"))
  check(checkNotNull(parser.parse(summary + placeholder)).actions.isEmpty())
  check(parser.parse(summary, setOf("studio")) == null)
  check(parser.parse(thread + ("kind" to "held-summary")) == null)
}
