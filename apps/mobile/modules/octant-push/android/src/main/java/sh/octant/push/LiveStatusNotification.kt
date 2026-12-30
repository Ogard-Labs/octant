// Parses and formats direct v1 live-status payloads for Android ongoing
// notifications and Android 16+ Live Updates. Pure Kotlin with no Android or
// third-party JSON dependencies so a desktop JVM test exercises the exact same
// rules the messaging service and Expo module run.

package sh.octant.push

import java.net.URLEncoder
import java.time.Instant

data class TurnProgress(val completed: Int, val total: Int?) {
  val label: String
    get() = when {
      total != null -> OutsideWords.text("{0}/{1} tasks", completed, total)
      completed == 1 -> OutsideWords.text("1 step")
      else -> OutsideWords.text("{0} steps", completed)
    }
}

data class LiveStatusRow(
  val threadId: String,
  val mode: String,
  val status: String,
  val title: String?,
  val projectName: String?,
  val updatedAt: String,
  val turnStartedAt: Long? = null,
  val turnProgress: TurnProgress? = null,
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
  /** Open threads were left out because their names stay on the phone. */
  val namesHidden: Boolean = false,
)

data class WidgetThread(val host: ParsedLiveStatus, val row: LiveStatusRow) {
  val deepLink = "octant://hosts/${host.hostId}/threads/${row.mode}/${row.threadId}"

  fun text(nowMs: Long): Pair<String, String> {
    val label = LiveStatusNotificationParser.statusLabel(row.status, host.staleAt, nowMs)
    val resting = row.status == LiveStatusNotificationParser.RECENT
    val detail =
      listOfNotNull(label.takeIf { row.title != null && !resting }, row.projectName, host.computerName)
    return (row.title ?: label) to detail.joinToString(" · ")
  }
}

sealed interface WidgetChoice {
  val id: String
  val label: String
  val hosts: List<ParsedLiveStatus>
}

data class WidgetFilter(
  override val id: String,
  val name: String?,
  val host: ParsedLiveStatus,
  val number: Int,
) : WidgetChoice {
  override val label = if (name == null) "${host.computerName} · ${OutsideWords.text("View {0}", number)}" else "$name · ${host.computerName}"
  override val hosts = listOf(host)
}

data class WidgetCollection(
  override val id: String,
  val name: String?,
  override val hosts: List<ParsedLiveStatus>,
  val number: Int,
) : WidgetChoice {
  override val label = name ?: OutsideWords.text("Collection {0}", number)
}

data class WidgetView(
  val label: String?,
  val updatedAt: String,
  val rows: List<WidgetThread>,
  val deepLink: String,
  val hidesEveryName: Boolean = false,
)

data class WidgetSnapshot(
  val updatedAt: String,
  val staleAt: String,
  val arrangement: String,
  val hosts: List<ParsedLiveStatus>,
  val filters: List<WidgetFilter>,
  val collections: List<WidgetCollection>,
) {
  val rows = LiveStatusNotificationParser.widgetRows(hosts, arrangement)
  val choices: List<WidgetChoice> = filters + collections

  // Only an explicit choice of All threads may show rows from other filters.
  fun view(id: String?): WidgetView? {
    fun hidden(hosts: List<ParsedLiveStatus>) =
      hosts.all { it.rows.isEmpty() } && hosts.any { it.namesHidden }
    if (id == null) {
      val hides = hidden(hosts)
      return WidgetView(null, updatedAt, rows, if (hides) NAMES_LINK else "octant://threads", hides)
    }
    val choice = choices.singleOrNull { it.id == id } ?: return null
    val oldest = choice.hosts.minOfOrNull { it.occurredAt } ?: return null
    val encoded = URLEncoder.encode(choice.id, "UTF-8").replace("+", "%20")
    val hides = hidden(choice.hosts)
    return WidgetView(
      choice.label, oldest, LiveStatusNotificationParser.widgetRows(choice.hosts, arrangement),
      if (hides) NAMES_LINK else "octant://threads/view/$encoded", hides,
    )
  }

  fun nextRedrawMs(nowMs: Long): Long? =
    (hosts.asSequence() + choices.asSequence().flatMap { it.hosts })
      .mapNotNull { LiveStatusNotificationParser.nextStaleRedrawEpochMs(it, nowMs) }.minOrNull()

  private companion object {
    /** Where the person chooses whether thread names leave the app. */
    const val NAMES_LINK = "octant://notifications"
  }
}

/** Live status has its own opt-in. Ordinary alerts and widgets use separate choices. */
internal object LiveStatusHosts {
  private const val TAG_PREFIX = "live-status:"

  fun tag(hostId: String) = TAG_PREFIX + hostId

  fun mayPost(hostId: String, followed: Set<String>, forgotten: Set<String>): Boolean =
    hostId in followed && hostId !in forgotten

  /** Earlier releases could leave a card showing without ever saving a choice. */
  fun toEnd(previous: Set<String>, showingTags: List<String>, followed: Set<String>): Set<String> {
    val showing = showingTags.filter { it.startsWith(TAG_PREFIX) }.map { it.removePrefix(TAG_PREFIX) }
    return (previous + showing) - followed
  }
}

object LiveStatusNotificationParser {
  private const val MAX_TITLE_BYTES = 80
  private const val MAX_PROJECT_BYTES = 60
  private const val MAX_ROWS = 5
  private const val MAX_WIDGET_ROWS = 6

  /** An open thread at rest: only a widget lists one, and it never goes out of date. */
  internal const val RECENT = "recent"

  /** What a computer that sends through a notification service writes in place of its name. */
  private const val UNNAMED_COMPUTER = "Your computer"
  private val collectionId = Regex("collection:[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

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
      RECENT to 5,
    )

  /**
   * Whether the app may post a status it built itself. Rested work alone
   * posts no notification, as on the computer: one the computer ended, or the
   * person removed, does not come back for it. An update of one that is
   * showing always goes through.
   */
  fun appMayPost(status: ParsedLiveStatus, showing: Boolean): Boolean =
    showing || status.counts.working > 0 || status.counts.needsYou > 0

  /**
   * A status under the name this phone knows its computer by, when the computer
   * left its own out, or under "Your computer" in the app's language.
   */
  fun named(status: ParsedLiveStatus, knownName: (String) -> String?): ParsedLiveStatus {
    if (status.computerName != UNNAMED_COMPUTER) return status
    return status.copy(computerName = knownName(status.hostId) ?: OutsideWords.text(UNNAMED_COMPUTER))
  }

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
      else -> "status"
    }
    val hosts = mutableListOf<ParsedLiveStatus>()
    for (item in root["hosts"] as? List<*> ?: return null) {
      val host = item as? Map<*, *> ?: return null
      val hostId = host["hostId"] as? String ?: return null
      if (hostId in forgottenHosts || updatedMs <= (removedThrough[hostId] ?: Long.MIN_VALUE)) continue
      hosts.add(parseHost(host, forgottenHosts, widget = true) ?: return null)
    }
    // Use the surviving computers, including the cutoff for queued writes.
    val computers = hosts.groupBy { it.hostId }
    fun member(value: Any?): ParsedLiveStatus? {
      val raw = value as? Map<*, *> ?: return null
      val host = parseHost(raw, forgottenHosts, widget = true) ?: return null
      return host.takeIf { computers[it.hostId]?.singleOrNull()?.computerName == it.computerName }
    }
    fun checkedName(value: Any?) = (value as? String)?.let(DirectNotificationParser::displayText)
      ?.takeIf { it.isNotEmpty() && it.toByteArray(Charsets.UTF_8).size <= MAX_TITLE_BYTES }

    val filters = mutableListOf<WidgetFilter>()
    val ids = mutableSetOf<String>()
    val numbers = mutableMapOf<String, Int>()
    for (item in root["filters"] as? List<*> ?: emptyList<Any>()) {
      val filter = item as? Map<*, *> ?: continue
      val id = (filter["id"] as? String)?.takeIf { it.isNotBlank() } ?: continue
      if (id.startsWith("collection:")) continue
      val host = member(filter["host"]) ?: continue
      if (!ids.add(id)) return null
      val number = (numbers[host.hostId] ?: 0) + 1
      numbers[host.hostId] = number
      filters.add(WidgetFilter(id, checkedName(filter["name"]), host, number))
    }

    val collections = mutableListOf<WidgetCollection>()
    val groups = (root["collections"] as? List<*>)?.filterIsInstance<Map<*, *>>().orEmpty()
    val occurrences = groups.groupingBy { it["id"] as? String }.eachCount()
    for (group in groups) {
      val id = group["id"] as? String ?: continue
      if (!collectionId.matches(id) || occurrences[id] != 1) continue
      val rawHosts = group["hosts"] as? List<*> ?: continue
      val members = rawHosts.mapNotNull(::member)
      // A missing member invalidates the whole choice, including its cached name.
      if (members.isEmpty() || members.distinctBy { it.hostId }.size != rawHosts.size) continue
      collections.add(WidgetCollection(id, checkedName(group["name"]), members, collections.size + 1))
    }
    return WidgetSnapshot(updatedAt, staleAt, arrangement, hosts, filters, collections)
  }

  internal fun widgetRows(hosts: List<ParsedLiveStatus>, arrangement: String): List<WidgetThread> {
    // The three attention states stay pinned even when the person groups by Project.
    return hosts.flatMap { host -> host.rows.map { WidgetThread(host, it) } }
      .sortedWith(
        compareBy<WidgetThread> {
          val priority = statusPriority.getValue(it.row.status)
          if (arrangement == "status" || it.row.status == RECENT) priority else minOf(priority, 3)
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
    val maxRows = if (widget) MAX_WIDGET_ROWS else MAX_ROWS
    if (rawRows.size > maxRows) return null
    val parsedRows = mutableListOf<LiveStatusRow>()
    for (item in rawRows) {
      val rowMap = item as? Map<*, *> ?: return null
      val threadId = rowMap["threadId"] as? String ?: return null
      val mode = rowMap["mode"] as? String ?: return null
      val status = rowMap["status"] as? String ?: return null
      val updatedAt = rowMap["updatedAt"] as? String ?: return null
      if (!isLinkSegment(threadId) || mode !in validModes || status !in statusPriority) return null
      if (!widget && status == RECENT) return null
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
          turnStartedAt = (rowMap["turnStartedAt"] as? String)?.let(::parseStaleEpochMs),
          turnProgress = progress(rowMap["turnProgress"]),
        )
      )
    }

    val orderedRows =
      parsedRows
        .sortedWith(
          compareBy<LiveStatusRow> { statusPriority[it.status] ?: 99 }
            .thenByDescending { it.updatedAt }
        )
        .take(maxRows)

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
      namesHidden = widget && root["namesHidden"] == true,
    )
  }

  fun isRowOutOfDate(status: String, staleAt: String, nowEpochMs: Long): Boolean {
    if (status == "done" || status == "failed" || status == RECENT) return false
    val staleMs = parseStaleEpochMs(staleAt) ?: return true
    return nowEpochMs >= staleMs
  }

  private fun progress(raw: Any?): TurnProgress? {
    val counts = raw as? Map<*, *> ?: return null
    val completed = counts["completed"] as? Long ?: return null
    val total = counts["total"] as? Long
    if (counts.containsKey("total")) {
      if (total == null || total !in 1L..64L || completed !in 0L..total) return null
    } else if (completed !in 1L..Int.MAX_VALUE.toLong()) return null
    return TurnProgress(completed.toInt(), total?.toInt())
  }

  fun currentRow(status: ParsedLiveStatus, nowMs: Long): LiveStatusRow? =
    status.rows.firstOrNull()?.takeIf {
      status.event != "end" && it.status != "done" && it.status != "failed" &&
        !isRowOutOfDate(it.status, status.staleAt, nowMs)
    }

  fun openLink(status: ParsedLiveStatus, nowMs: Long): String =
    when (currentRow(status, nowMs)?.status) {
      "approval-needed", "needs-input" -> "${status.deepLink}?focus=card"
      else -> status.deepLink
    }

  // The collapsed title has room for two counts. Use the full computer
  // totals, not the number of rows that fit in the push.
  fun compactSummary(status: ParsedLiveStatus, nowMs: Long): String? {
    if (status.rows.any { isRowOutOfDate(it.status, status.staleAt, nowMs) }) return OutsideWords.text("Out of date")
    val counts = status.counts
    val attention = counts.needsYou.toLong() + counts.failed
    if (attention + counts.working < 2) return null
    val parts = mutableListOf<String>()
    when {
      counts.needsYou > 0 && counts.failed > 0 -> parts.add(OutsideWords.text("{0} need you", attention))
      counts.needsYou > 0 -> parts.add(OutsideWords.text("{0} waiting", counts.needsYou))
      counts.failed > 0 -> parts.add(OutsideWords.text("{0} failed", counts.failed))
    }
    if (counts.working > 0) parts.add(OutsideWords.text("{0} working", counts.working))
    return parts.joinToString(" · ")
  }

  // The chronometer, progress bar and tap target must describe the same thread.
  fun turnStartMs(status: ParsedLiveStatus, nowMs: Long): Long? =
    currentRow(status, nowMs)?.turnStartedAt?.takeIf { it in 1L..nowMs }

  fun parseStaleEpochMs(staleAt: String): Long? =
    try {
      Instant.parse(staleAt).toEpochMilli()
    } catch (_: Exception) {
      null
    }

  fun hasUnfinishedRow(status: ParsedLiveStatus): Boolean =
    status.rows.any { row -> row.status != "done" && row.status != "failed" && row.status != RECENT }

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
    if (isRowOutOfDate(status, staleAt, nowEpochMs)) return OutsideWords.text("Out of date")
    return when (status) {
      "approval-needed" -> OutsideWords.text("Approval needed")
      "needs-input" -> OutsideWords.text("Needs input")
      "failed" -> OutsideWords.text("Failed")
      "working" -> OutsideWords.text("Working")
      "done" -> OutsideWords.text("Done")
      else -> OutsideWords.text("Update")
    }
  }

  fun formatSummaryTitle(
    status: ParsedLiveStatus, nowEpochMs: Long, includeComputer: Boolean = true,
  ): String {
    val prefix = if (includeComputer) "${status.computerName} · " else ""
    if (status.rows.any { isRowOutOfDate(it.status, status.staleAt, nowEpochMs) }) {
      return prefix + OutsideWords.text("Out of date")
    }
    val parts = mutableListOf<String>()
    val waiting = status.counts.needsYou
    if (waiting > 0) {
      parts.add(if (waiting == 1) OutsideWords.text("1 needs you") else OutsideWords.text("{0} need you", waiting))
    }
    if (status.counts.failed > 0) parts.add(OutsideWords.text("{0} failed", status.counts.failed))
    if (status.counts.working > 0) parts.add(OutsideWords.text("{0} working", status.counts.working))
    if (status.counts.done > 0) parts.add(OutsideWords.text("{0} done", status.counts.done))
    val summary = if (parts.isEmpty()) OutsideWords.text("All caught up") else parts.joinToString(" · ")
    return prefix + summary
  }

  fun formatLines(status: ParsedLiveStatus, nowEpochMs: Long): List<String> =
    status.rows.map { row ->
      val stale = isRowOutOfDate(row.status, status.staleAt, nowEpochMs)
      val label = when {
        stale -> OutsideWords.text("Out of date")
        row.status == "approval-needed" -> OutsideWords.text("Waiting for approval")
        row.status == "needs-input" -> OutsideWords.text("Waiting for input")
        else -> statusLabel(row.status, status.staleAt, nowEpochMs)
      }
      val progress = row.turnProgress?.takeUnless {
        stale || row.status == "done" || row.status == "failed" || status.event == "end"
      }
      val detail = if (progress == null) label else "$label · ${progress.label}"
      when {
        row.title != null && row.projectName != null -> "$detail · ${row.title} (${row.projectName})"
        row.title != null -> "$detail · ${row.title}"
        else -> detail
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
internal class MinimalJson(private val input: String) {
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
