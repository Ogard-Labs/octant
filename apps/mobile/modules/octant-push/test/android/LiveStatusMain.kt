package sh.octant.push

import java.time.Instant

fun main(args: Array<String>) {
  val payload = args.getOrNull(0) ?: ""
  val hostId = args.getOrNull(1) ?: ""
  val nowIso = args.getOrNull(2) ?: "2026-11-28T12:00:00.000Z"
  val forgotten = args.drop(3).toSet()
  val parsed =
    LiveStatusNotificationParser.parseFcmData(
      mapOf("v" to "2", "type" to "live-status", "hostId" to hostId, "payload" to payload),
      forgotten,
    )
  if (parsed == null) {
    println("""{"status":"dropped"}""")
    return
  }
  val nowMs = Instant.parse(nowIso).toEpochMilli()
  val lines = LiveStatusNotificationParser.formatLines(parsed, nowMs)
  val summary = LiveStatusNotificationParser.formatSummaryTitle(parsed)
  val nextRedrawMs = LiveStatusNotificationParser.nextStaleRedrawEpochMs(parsed, nowMs)
  val escapedLines =
    lines.joinToString(",") { line ->
      "\"" + line.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
    }
  val redrawField = nextRedrawMs?.toString() ?: "null"
  println(
    """{"status":"parsed","event":"${parsed.event}","deepLink":"${parsed.deepLink}","summary":"${summary.replace("\"", "\\\"")}","nextRedrawMs":$redrawField,"lines":[$escapedLines]}"""
  )
}
