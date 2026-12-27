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
  checkOutsideWords()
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

/** Last, because the words stay in use for as long as the process runs. */
private fun checkOutsideWords() {
  val words = OutsideWords
  check(words.text("{0} waiting", 2) == "2 waiting")
  check(words.alertBody("Website · On Studio Mac") == "Website · On Studio Mac")
  val norwegian = """
    {"v":1,"locale":"nb","words":{"{0} waiting":"{0} venter","{0}/{1} tasks":"{0}/{1} oppgaver","Reply":"Svar"},
     "alerts":{"Thread completed":"Tråden er ferdig","Test notification":"Testvarsling","On {0}":"På {0}",
     "{0} more":"{0} til","your paired computer":"den tilkoblede datamaskinen"}}
  """.trim()
  check(words.use(norwegian))
  check(words.text("{0} waiting", 2) == "2 venter")
  check(words.text("{0}/{1} tasks", 2, 4) == "2/4 oppgaver")
  check(words.text("Not listed") == "Not listed")
  check(words.alertTitle("Test notification") == "Testvarsling")
  check(words.alertTitle("Thread completed: On call: phase 2") == "Tråden er ferdig: On call: phase 2")
  check(words.alertTitle("Something else") == "Something else")
  check(words.alertBody("Website · On Studio Mac") == "Website · På Studio Mac")
  check(words.alertBody("3 more · On Studio Mac") == "3 til · På Studio Mac")
  check(words.alertBody("Read more · On Studio Mac") == "Read more · På Studio Mac")
  check(words.alertBody("On call · On Studio Mac") == "On call · På Studio Mac")
  check(words.alertBody("Test notification · On Read more") == "Test notification · På Read more")
  check(words.alertBody("On your paired computer") == "På den tilkoblede datamaskinen")
  val alert = mapOf(
    "v" to "2", "hostId" to "studio", "threadId" to "one", "mode" to "work", "kind" to "waiting", "title" to "One",
  )
  check(checkNotNull(DirectNotificationParser.parse(alert)).actions.first().first == "Svar")
  check(!words.use("""{"v":2}""") && !words.use("{"))
  check(words.text("Reply") == "Svar") { "Unreadable words replace nothing" }
}
