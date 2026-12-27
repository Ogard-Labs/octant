// Runs the opening of sealed alerts from the command line on a desktop JVM, so
// a test can check the exact Kotlin the Android messaging service runs against
// text sealed with the computer's own code. Reads one JSON object on stdin and
// writes one JSON line. It also checks the name a live status is posted under.

package sh.octant.push

import java.io.PrintStream

private fun quote(value: String): String {
  val out = StringBuilder("\"")
  for (character in value) {
    when {
      character == '"' || character == '\\' -> out.append('\\').append(character)
      character.code < 0x20 -> out.append(String.format("\\u%04x", character.code))
      else -> out.append(character)
    }
  }
  return out.append('"').toString()
}

private fun json(fields: Map<String, Any>): String =
  fields.entries.joinToString(",", "{", "}") { (name, value) ->
    "${quote(name)}:${if (value is String) quote(value) else value}"
  }

private fun bytes(value: Any?): ByteArray = checkNotNull(Base64Url.decode(value as String))

private fun checkComputerNames() {
  fun status(name: String) =
    ParsedLiveStatus(
      hostId = "one", computerName = name, event = "update",
      counts = LiveStatusCounts(needsYou = 0, failed = 0, working = 1, done = 0), rows = emptyList(),
      occurredAt = "2026-12-27T12:00:00.000Z", staleAt = "2026-12-27T12:10:00.000Z",
      urgency = "normal", deepLink = "octant://inbox",
    )
  val names = mapOf("one" to "Studio")
  val named = { name: String -> LiveStatusNotificationParser.named(status(name), names::get) }
  check(named("Your computer").computerName == "Studio")
  check(LiveStatusNotificationParser.formatSummaryTitle(named("Your computer"), 0) == "Studio · 1 working")
  check(named("Your computer 2").computerName == "Your computer 2")
  val unknown = { LiveStatusNotificationParser.named(status("Your computer")) { null }.computerName }
  check(unknown() == "Your computer")
  check(OutsideWords.use("""{"v":1,"words":{"Your computer":"Datamaskinen din"},"alerts":{}}"""))
  check(unknown() == "Datamaskinen din")
  check(named("Your computer").computerName == "Studio")
}

fun main() {
  checkComputerNames()
  val input = MinimalJson.parse(System.`in`.readBytes().toString(Charsets.UTF_8)) as Map<*, *>

  val vector = input["vector"] as Map<*, *>
  val opened =
    Hpke.open(
      bytes(vector["privateKey"]), bytes(vector["encapsulatedKey"]), bytes(vector["info"]),
      bytes(vector["associatedData"]), bytes(vector["ciphertext"]),
    )

  val results =
    (input["cases"] as List<*>).map { item ->
      val entry = item as Map<*, *>
      var keysRead = false
      val keys = {
        keysRead = true
        (entry["keys"] as List<*>).map {
          val key = it as Map<*, *>
          NotificationKey(key["hostId"] as String, key["deviceId"] as String, bytes(key["privateKey"]))
        }
      }
      // What the messaging service does with a message, up to the notification it posts.
      val data = (entry["data"] as Map<*, *>).entries.associate { (it.key as String) to (it.value as String) }
      val forgotten = (entry["forgottenHosts"] as List<*>).map { it as String }.toSet()
      val fields = SealedPushText.fields(data, keys)
      val parsed = fields?.let { DirectNotificationParser.parse(it, forgotten) }
      if (SealedPushText.isFromRemoved(fields, forgotten)) {
        json(mapOf("status" to "dropped", "keysRead" to keysRead))
      } else if (parsed == null) {
        json(mapOf("status" to "placeholder", "keysRead" to keysRead))
      } else {
        json(
          mapOf(
            "status" to "parsed", "keysRead" to keysRead, "hostId" to parsed.hostId,
            "kind" to parsed.kind, "title" to parsed.title, "body" to parsed.body,
            "deepLink" to parsed.deepLink,
          )
        )
      }
    }

  val publicKeys =
    (input["privateKeys"] as List<*>).map { quote(Base64Url.encode(X25519.publicKey(bytes(it)))) }
  PrintStream(System.out, true, "UTF-8")
    .println(
      "{\"vector\":${quote(opened?.let(Base64Url::encode) ?: "")},\"publicKeys\":$publicKeys,\"results\":$results}"
    )
}
