// Parses and formats direct v1 live-status payloads for Android ongoing
// notifications and Android 16+ Live Updates. Pure Kotlin with no Android or
// third-party JSON dependencies so a desktop JVM test exercises the exact same
// rules the messaging service and Expo module run.

package sh.octant.push

import java.time.Instant

data class LiveStatusRow(
  val threadId: String,
  val mode: String,
  val status: String,
  val title: String?,
  val projectName: String?,
  val updatedAt: String,
)

data class LiveStatusCounts(
  val needsYou: Int,
  val failed: Int,
  val working: Int,
  val done: Int,
)

data class ParsedLiveStatus(
  val hostId: String,
  val computerName: String,
  val event: String,
  val counts: LiveStatusCounts,
  val rows: List<LiveStatusRow>,
  val occurredAt: String,
  val staleAt: String,
  val urgency: String,
  val deepLink: String,
)

data class WidgetThread(val host: ParsedLiveStatus, val row: LiveStatusRow) {
  val deepLink = "octant://hosts/${host.hostId}/threads/${row.mode}/${row.threadId}"

  fun text(nowMs: Long): Pair<String, String> {
    val label = LiveStatusNotificationParser.statusLabel(row.status, host.staleAt, nowMs)
    val detail = listOfNotNull(label.takeIf { row.title != null }, row.projectName, host.computerName)
    return (row.title ?: label) to detail.joinToString(" · ")
  }
}

data class WidgetFilter(
  val id: String,
  val name: String?,
  val host: ParsedLiveStatus,
  val number: Int,
) {
  val label = if (name == null) "${host.computerName} · View $number" else "$name · ${host.computerName}"
}

data class WidgetView(val label: String?, val updatedAt: String, val rows: List<WidgetThread>)

data class WidgetSnapshot(
  val updatedAt: String,
  val staleAt: String,
  val arrangement: String,
  val hosts: List<ParsedLiveStatus>,
  val filters: List<WidgetFilter>,
) {
  val rows = LiveStatusNotificationParser.widgetRows(hosts, arrangement)

  // Only an explicit choice of All threads may show rows from other filters.
  fun view(filterId: String?): WidgetView? {
    if (filterId == null) return WidgetView(null, updatedAt, rows)
    val filter = filters.singleOrNull { it.id == filterId } ?: return null
    val selected = LiveStatusNotificationParser.widgetRows(listOf(filter.host), arrangement)
    return WidgetView(filter.label, filter.host.occurredAt, selected)
  }

  fun nextRedrawMs(nowMs: Long): Long? =
    (hosts.asSequence() + filters.asSequence().map { it.host })
      .mapNotNull { LiveStatusNotificationParser.nextStaleRedrawEpochMs(it, nowMs) }.minOrNull()
}

object LiveStatusNotificationParser {
  private const val MAX_TITLE_BYTES = 80
  private const val MAX_PROJECT_BYTES = 60
  private const val MAX_ROWS = 5

  private val validEvents = setOf("start", "update", "end")
  private val validUrgencies = setOf("high", "normal")
  private val validModes = setOf("chat", "work", "code")
  private val statusPriority =
    mapOf(
      "approval-needed" to 0,
      "needs-input" to 1,
      "failed" to 2,
      "working" to 3,
      "done" to 4,
    )

  fun parseFcmData(
    data: Map<String, String>,
    forgottenHosts: Set<String> = emptySet(),
  ): ParsedLiveStatus? {
    if (data["v"] != "2" || data["type"] != "live-status") return null
    val expectedHostId = data["hostId"] ?: return null
    val payloadJson = data["payload"] ?: return null
    val parsed = parseJson(payloadJson, forgottenHosts) ?: return null
    if (parsed.hostId != expectedHostId) return null
    return parsed
  }

  fun parseJson(
    payloadJson: String,
    forgottenHosts: Set<String> = emptySet(),
  ): ParsedLiveStatus? {
    // This limit is for one push. A local snapshot can include many saved views.
    if (payloadJson.length > 65_536) return null
    val root = MinimalJson.parse(payloadJson) as? Map<*, *> ?: return null
    val version = (root["version"] as? Number)?.toInt() ?: (root["v"] as? Number)?.toInt()
    if (version != 1) return null
    return parseHost(root, forgottenHosts)
  }

  fun parseWidgetSnapshot(
    json: String,
    forgottenHosts: Set<String> = emptySet(),
    removedThrough: Map<String, Long> = emptyMap(),
  ): WidgetSnapshot? {
    val root = MinimalJson.parse(json) as? Map<*, *> ?: return null
    if (root["version"] != 1L) return null
    val updatedAt = root["updatedAt"] as? String ?: return null
    val staleAt = root["staleAt"] as? String ?: return null
    val updatedMs = parseStaleEpochMs(updatedAt) ?: return null
    if (parseStaleEpochMs(staleAt) == null) return null
    val arrangement = when (root["arrangement"]) {
      "projects" -> "projects"
      "activity" -> "activity"
      else -> "status"
    }
    val hosts = mutableListOf<ParsedLiveStatus>()
    for (item in root["hosts"] as? List<*> ?: return null) {
      val host = item as? Map<*, *> ?: return null
      val hostId = host["hostId"] as? String ?: return null
      if (hostId in forgottenHosts || updatedMs <= (removedThrough[hostId] ?: Long.MIN_VALUE)) continue
      hosts.add(parseHost(host, forgottenHosts, widget = true) ?: return null)
    }
    val computers = hosts.associate { it.hostId to it.computerName }
    val filters = mutableListOf<WidgetFilter>()
    val ids = mutableSetOf<String>()
    val numbers = mutableMapOf<String, Int>()
    for (item in root["filters"] as? List<*> ?: emptyList<Any>()) {
      val filter = item as? Map<*, *> ?: continue
      val id = (filter["id"] as? String)?.takeIf { it.isNotBlank() } ?: continue
      val rawHost = filter["host"] as? Map<*, *> ?: continue
      val host = parseHost(rawHost, forgottenHosts, widget = true) ?: continue
      // Use the surviving computers, including the cutoff for queued writes.
      if (computers[host.hostId] != host.computerName) continue
      if (!ids.add(id)) return null
      val name = (filter["name"] as? String)?.let(DirectNotificationParser::displayText)
        ?.takeIf { it.isNotEmpty() && it.toByteArray(Charsets.UTF_8).size <= MAX_TITLE_BYTES }
      val number = (numbers[host.hostId] ?: 0) + 1
      numbers[host.hostId] = number
      filters.add(WidgetFilter(id, name, host, number))
    }
    return WidgetSnapshot(updatedAt, staleAt, arrangement, hosts, filters)
  }

  internal fun widgetRows(hosts: List<ParsedLiveStatus>, arrangement: String): List<WidgetThread> {
    // The three attention states stay pinned even when the person groups by
    // Project or asks for recent activity across all their computers.
    return hosts.flatMap { host -> host.rows.map { WidgetThread(host, it) } }
      .sortedWith(
        compareBy<WidgetThread> {
          val priority = statusPriority.getValue(it.row.status)
          if (arrangement == "status") priority else minOf(priority, 3)
        }.thenBy {
          if (arrangement == "projects" && statusPriority.getValue(it.row.status) >= 3) {
            (it.row.projectName ?: it.host.computerName).lowercase()
          } else ""
        }.thenByDescending { it.row.updatedAt }
      )
  }

  private fun parseHost(
    root: Map<*, *>,
    forgottenHosts: Set<String>,
    widget: Boolean = false,
  ): ParsedLiveStatus? {
    val hostId = root["hostId"] as? String ?: return null
    if (!isLinkSegment(hostId) || forgottenHosts.contains(hostId)) return null

    val event = (root["event"] as? String) ?: "update"
    if (event !in validEvents || (widget && event != "update")) return null
    val urgency = (root["urgency"] as? String) ?: "normal"
    if (urgency !in validUrgencies) return null

    val rawComputerName = root["computerName"] as? String ?: return null
    val computerName = DirectNotificationParser.displayText(rawComputerName)
    if (computerName.isEmpty() || computerName.toByteArray(Charsets.UTF_8).size > MAX_TITLE_BYTES) {
      return null
    }

    val countsMap = root["counts"] as? Map<*, *> ?: return null
    val counts =
      LiveStatusCounts(
        needsYou = nonNegativeInt(countsMap["needsYou"]) ?: return null,
        failed = nonNegativeInt(countsMap["failed"]) ?: return null,
        working = nonNegativeInt(countsMap["working"]) ?: return null,
        done = nonNegativeInt(countsMap["done"]) ?: return null,
      )

    val rawRows = root["rows"] as? List<*> ?: return null
    if (rawRows.size > MAX_ROWS) return null
    val parsedRows = mutableListOf<LiveStatusRow>()
    for (item in rawRows) {
      val rowMap = item as? Map<*, *> ?: return null
      val threadId = rowMap["threadId"] as? String ?: return null
      val mode = rowMap["mode"] as? String ?: return null
      val status = rowMap["status"] as? String ?: return null
      val updatedAt = rowMap["updatedAt"] as? String ?: return null
      if (!isLinkSegment(threadId) || mode !in validModes || status !in statusPriority) return null
      if (widget && (rowMap["hostId"] != hostId || rowMap["computerName"] != rawComputerName ||
        parseStaleEpochMs(updatedAt) == null)) return null

      val rawTitle = rowMap["title"]
      val title =
        when (rawTitle) {
          null -> null
          is String -> {
            val cleaned = DirectNotificationParser.displayText(rawTitle)
            if (cleaned.isEmpty() || cleaned.toByteArray(Charsets.UTF_8).size > MAX_TITLE_BYTES) {
              return null
            }
            cleaned
          }
          else -> return null
        }

      val rawProject = rowMap["projectName"]
      val projectName =
        when (rawProject) {
          null -> null
          is String -> {
            val cleaned = DirectNotificationParser.displayText(rawProject)
            if (cleaned.isEmpty() || cleaned.toByteArray(Charsets.UTF_8).size > MAX_PROJECT_BYTES) {
              return null
            }
            cleaned
          }
          else -> return null
        }

      parsedRows.add(
        LiveStatusRow(
          threadId = threadId,
          mode = mode,
          status = status,
          title = title,
          projectName = projectName,
          updatedAt = updatedAt,
        )
      )
    }

    val orderedRows =
      parsedRows
        .sortedWith(
          compareBy<LiveStatusRow> { statusPriority[it.status] ?: 99 }
            .thenByDescending { it.updatedAt }
        )
        .take(MAX_ROWS)

    val occurredAt = root[if (widget) "updatedAt" else "occurredAt"] as? String ?: return null
    val staleAt = root["staleAt"] as? String ?: return null
    if (widget && (parseStaleEpochMs(occurredAt) == null || parseStaleEpochMs(staleAt) == null)) return null
    val topRow = orderedRows.firstOrNull()
    val deepLink =
      if (topRow != null) {
        "octant://hosts/$hostId/threads/${topRow.mode}/${topRow.threadId}"
      } else {
        "octant://inbox"
      }

    return ParsedLiveStatus(
      hostId = hostId,
      computerName = computerName,
      event = event,
      counts = counts,
      rows = orderedRows,
      occurredAt = occurredAt,
      staleAt = staleAt,
      urgency = urgency,
      deepLink = deepLink,
    )
  }

  fun isRowOutOfDate(status: String, staleAt: String, nowEpochMs: Long): Boolean {
    if (status == "done" || status == "failed") return false
    val staleMs = parseStaleEpochMs(staleAt) ?: return true
    return nowEpochMs >= staleMs
  }

  fun parseStaleEpochMs(staleAt: String): Long? =
    try {
      Instant.parse(staleAt).toEpochMilli()
    } catch (_: Exception) {
      null
    }

  fun hasUnfinishedRow(status: ParsedLiveStatus): Boolean =
    status.rows.any { row -> row.status != "done" && row.status != "failed" }

  /**
   * Computes the next epoch-millisecond deadline at which an Android ongoing
   * notification should redraw so unfinished rows switch to "Out of date".
   * Returns null when the notification is ended, has no unfinished rows, or
   * has already passed its stale deadline.
   */
  fun nextStaleRedrawEpochMs(status: ParsedLiveStatus, nowEpochMs: Long): Long? {
    if (status.event == "end" || !hasUnfinishedRow(status)) return null
    val staleMs = parseStaleEpochMs(status.staleAt) ?: return null
    if (staleMs <= nowEpochMs) return null
    return staleMs
  }

  fun statusLabel(status: String, staleAt: String, nowEpochMs: Long): String {
    if (isRowOutOfDate(status, staleAt, nowEpochMs)) return "Out of date"
    return when (status) {
      "approval-needed" -> "Approval needed"
      "needs-input" -> "Needs input"
      "failed" -> "Failed"
      "working" -> "Working"
      "done" -> "Done"
      else -> "Update"
    }
  }

  fun formatSummaryTitle(status: ParsedLiveStatus): String {
    val parts = mutableListOf<String>()
    if (status.counts.needsYou > 0) parts.add("${status.counts.needsYou} needs you")
    if (status.counts.failed > 0) parts.add("${status.counts.failed} failed")
    if (status.counts.working > 0) parts.add("${status.counts.working} working")
    if (status.counts.done > 0) parts.add("${status.counts.done} done")
    val summary = if (parts.isEmpty()) "All caught up" else parts.joinToString(" · ")
    return "${status.computerName} · $summary"
  }

  fun formatLines(status: ParsedLiveStatus, nowEpochMs: Long): List<String> =
    status.rows.map { row ->
      val label = statusLabel(row.status, status.staleAt, nowEpochMs)
      when {
        row.title != null && row.projectName != null -> "$label · ${row.title} (${row.projectName})"
        row.title != null -> "$label · ${row.title}"
        else -> label
      }
    }

  private fun nonNegativeInt(value: Any?): Int? {
    val number = (value as? Number)?.toInt() ?: return null
    return if (number >= 0) number else null
  }

  private fun isLinkSegment(value: String): Boolean {
    if (value.isEmpty() || value.toByteArray(Charsets.UTF_8).size > 64) return false
    return value.all { ch ->
      ch in '0'..'9' || ch in 'A'..'Z' || ch in 'a'..'z' ||
        ch == '-' || ch == '_' || ch == '.' || ch == '~'
    }
  }
}

/** Tiny strict recursive-descent JSON reader so pure JVM tests need zero external JARs. */
private class MinimalJson(private val input: String) {
  private var pos = 0

  companion object {
    fun parse(text: String): Any? {
      val parser = MinimalJson(text)
      return try {
        val value = parser.readValue()
        parser.skipWhitespace()
        if (parser.pos == text.length) value else null
      } catch (_: Exception) {
        null
      }
    }
  }

  private fun skipWhitespace() {
    while (pos < input.length && input[pos].isWhitespace()) pos++
  }

  private fun readValue(): Any? {
    skipWhitespace()
    if (pos >= input.length) throw IllegalArgumentException("eof")
    return when (input[pos]) {
      '{' -> readObject()
      '[' -> readArray()
      '"' -> readString()
      't' -> readLiteral("true", true)
      'f' -> readLiteral("false", false)
      'n' -> readLiteral("null", null)
      else -> readNumber()
    }
  }

  private fun readObject(): Map<String, Any?> {
    pos++ // '{'
    val map = LinkedHashMap<String, Any?>()
    skipWhitespace()
    if (pos < input.length && input[pos] == '}') {
      pos++
      return map
    }
    while (true) {
      skipWhitespace()
      if (pos >= input.length || input[pos] != '"') throw IllegalArgumentException("key")
      val key = readString()
      skipWhitespace()
      if (pos >= input.length || input[pos] != ':') throw IllegalArgumentException("colon")
      pos++
      map[key] = readValue()
      skipWhitespace()
      if (pos >= input.length) throw IllegalArgumentException("eof")
      when (input[pos]) {
        ',' -> pos++
        '}' -> {
          pos++
          return map
        }
        else -> throw IllegalArgumentException("sep")
      }
    }
  }

  private fun readArray(): List<Any?> {
    pos++ // '['
    val list = ArrayList<Any?>()
    skipWhitespace()
    if (pos < input.length && input[pos] == ']') {
      pos++
      return list
    }
    while (true) {
      list.add(readValue())
      skipWhitespace()
      if (pos >= input.length) throw IllegalArgumentException("eof")
      when (input[pos]) {
        ',' -> pos++
        ']' -> {
          pos++
          return list
        }
        else -> throw IllegalArgumentException("sep")
      }
    }
  }

  private fun readString(): String {
    pos++ // '"'
    val out = StringBuilder()
    while (pos < input.length) {
      val ch = input[pos++]
      when (ch) {
        '"' -> return out.toString()
        '\\' -> {
          if (pos >= input.length) throw IllegalArgumentException("esc")
          when (val esc = input[pos++]) {
            '"', '\\', '/' -> out.append(esc)
            'b' -> out.append('\b')
            'f' -> out.append('\u000C')
            'n' -> out.append('\n')
            'r' -> out.append('\r')
            't' -> out.append('\t')
            'u' -> {
              if (pos + 4 > input.length) throw IllegalArgumentException("unicode")
              val code = input.substring(pos, pos + 4).toInt(16)
              pos += 4
              out.append(code.toChar())
            }
            else -> throw IllegalArgumentException("esc")
          }
        }
        else -> out.append(ch)
      }
    }
    throw IllegalArgumentException("unterminated")
  }

  private fun readLiteral(token: String, value: Any?): Any? {
    if (!input.startsWith(token, pos)) throw IllegalArgumentException("literal")
    pos += token.length
    return value
  }

  private fun readNumber(): Number {
    val start = pos
    if (pos < input.length && input[pos] == '-') pos++
    while (pos < input.length && input[pos].isDigit()) pos++
    var isDouble = false
    if (pos < input.length && input[pos] == '.') {
      isDouble = true
      pos++
      while (pos < input.length && input[pos].isDigit()) pos++
    }
    if (pos < input.length && (input[pos] == 'e' || input[pos] == 'E')) {
      isDouble = true
      pos++
      if (pos < input.length && (input[pos] == '+' || input[pos] == '-')) pos++
      while (pos < input.length && input[pos].isDigit()) pos++
    }
    val raw = input.substring(start, pos)
    return if (isDouble) raw.toDouble() else raw.toLong()
  }
}
