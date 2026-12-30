package sh.octant.push

import java.time.Instant

fun main(args: Array<String>) {
  checkLiveStatusHosts()
  checkLiveProgress()
  checkWidgetSnapshot()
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
  val summary = LiveStatusNotificationParser.formatSummaryTitle(parsed, nowMs)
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

private fun checkLiveStatusHosts() {
  val hosts = LiveStatusHosts
  val followed = setOf("Home")
  check(!hosts.mayPost("Home", emptySet(), emptySet()))
  check(hosts.mayPost("Home", followed, emptySet()))
  check(!hosts.mayPost("Other", followed, emptySet()))
  check(!hosts.mayPost("Home", followed, setOf("Home")))
  // A card from the old default, a retained choice, and an ordinary alert.
  val showing = listOf("live-status:Old", hosts.tag("Home"), "Other")
  check(hosts.toEnd(emptySet(), showing, followed) == setOf("Old"))
  // Even without a visible card there may be a redraw waiting for this host.
  check(hosts.toEnd(followed, emptyList(), emptySet()) == setOf("Home"))
}

private fun checkLiveProgress() {
  val parser = LiveStatusNotificationParser
  val start = "2026-11-28T11:42:00.000Z"
  val now = "2026-11-28T12:00:00.000Z"
  val stale = "2026-11-28T12:10:00.000Z"
  val deadline = Instant.parse(stale).toEpochMilli()
  val payload = """{"v":1,"hostId":"Home","computerName":"Home","counts":{"needsYou":1,"failed":0,"working":0,"done":0},"rows":[{"threadId":"one","mode":"work","status":"needs-input","turnStartedAt":"$start","updatedAt":"$now","turnProgress":{"completed":2,"total":4}}],"occurredAt":"$now","staleAt":"$stale"}"""
  val status = checkNotNull(parser.parseJson(payload))
  check(parser.formatLines(status, deadline - 1) == listOf("Waiting for input · 2/4 tasks"))
  check(parser.turnStartMs(status, deadline - 1) == Instant.parse(start).toEpochMilli())
  check(parser.turnStartMs(status, deadline) == null)
  check(parser.formatSummaryTitle(status, deadline) == "Home · Out of date")
  check(parser.formatLines(status, deadline) == listOf("Out of date"))
  val steps = checkNotNull(parser.parseJson(payload.replace("needs-input", "working").replace(",\"total\":4", "")))
  check(parser.formatLines(steps, deadline - 1) == listOf("Working · 2 steps"))
  val ended = checkNotNull(parser.parseJson(payload.replace("needs-input", "done")))
  check(parser.turnStartMs(ended, deadline - 1) == null)
  check(parser.formatLines(ended, deadline - 1) == listOf("Done"))
  val invalid = checkNotNull(parser.parseJson(payload.replace(start, stale).replace("\"total\":4", "\"total\":1")))
  check(parser.turnStartMs(invalid, deadline - 1) == null)
  check(parser.formatLines(invalid, deadline - 1) == listOf("Waiting for input"))

  val multi = checkNotNull(parser.parseJson("""
    {"version":1,"hostId":"Home","computerName":"Home","occurredAt":"$now","staleAt":"$stale",
     "counts":{"needsYou":2,"failed":0,"working":6,"done":1},"rows":[
       {"threadId":"build","mode":"code","status":"working","updatedAt":"$now"},
       {"threadId":"question","mode":"work","status":"needs-input","updatedAt":"$now"},
       {"threadId":"review","mode":"chat","status":"approval-needed","updatedAt":"$start"}]}
  """))
  check(parser.compactSummary(multi, deadline - 1) == "2 waiting · 6 working")
  check(parser.formatSummaryTitle(multi, deadline - 1, includeComputer = false) == "2 need you · 6 working · 1 done")
  check(parser.openLink(multi, deadline - 1) == "octant://hosts/Home/threads/chat/review?focus=card")
  check(parser.formatLines(multi, deadline - 1) == listOf("Waiting for approval", "Waiting for input", "Working"))
  check(parser.turnStartMs(multi, deadline - 1) == null)
  check(parser.compactSummary(multi, deadline) == "Out of date")
  check(parser.openLink(multi, deadline) == "octant://hosts/Home/threads/chat/review")
  check(parser.openLink(steps, deadline - 1) == "octant://hosts/Home/threads/work/one")
  check(parser.openLink(status, deadline - 1) == "octant://hosts/Home/threads/work/one?focus=card")
  check(parser.compactSummary(status, deadline - 1) == null)

  // The app posts a notification for running or waiting work. Rested work
  // only updates one that is showing.
  val failed = checkNotNull(parser.parseJson(payload.replace("\"needsYou\":1,\"failed\":0", "\"needsYou\":0,\"failed\":1")))
  check(parser.appMayPost(status, showing = false))
  check(parser.appMayPost(multi, showing = false))
  check(!parser.appMayPost(ended.copy(counts = ended.counts.copy(needsYou = 0, done = 1)), showing = false))
  check(!parser.appMayPost(failed, showing = false))
  check(parser.appMayPost(failed, showing = true))
}

private fun checkWidgetSnapshot() {
  val now = "2026-11-28T12:00:00.000Z"
  val stale = "2026-11-28T12:10:00.000Z"
  val deadline = Instant.parse(stale).toEpochMilli()
  fun row(host: String, id: String, status: String, minute: Int, labels: String = "") =
    """{"hostId":"$host","computerName":"$host","threadId":"$id","mode":"code","status":"$status","updatedAt":"2026-11-28T11:${minute}:00.000Z"$labels}"""
  fun host(name: String, failed: Int, vararg rows: String) =
    """{"hostId":"$name","computerName":"$name","counts":{"needsYou":1,"failed":$failed,"working":${1 - failed},"done":1},"rows":[${rows.joinToString()}],"updatedAt":"$now","staleAt":"$stale"}"""
  val laptop = host(
    "Laptop", 0,
    row("Laptop", "work", "working", 55, ",\"title\":\"Build\",\"projectName\":\"Zoo\""),
    row("Laptop", "approval", "approval-needed", 50),
    row("Laptop", "done", "done", 57, ",\"projectName\":\"Atlas\""),
  )
  val desktop = host(
    "Desktop", 1,
    row("Desktop", "failure", "failed", 58),
    row("Desktop", "question", "needs-input", 51),
    row("Desktop", "recent", "done", 59),
  )
  fun snapshot(arrangement: String? = null): String {
    val option = if (arrangement == null) "" else ",\"arrangement\":\"$arrangement\""
    return """{"version":1,"hosts":[$laptop,$desktop],"updatedAt":"$now","staleAt":"$stale"$option}"""
  }
  val parser = LiveStatusNotificationParser
  val parsed = checkNotNull(parser.parseWidgetSnapshot(snapshot()))
  val pinned = listOf("approval", "question", "failure")
  fun order(arrangement: String) =
    checkNotNull(parser.parseWidgetSnapshot(snapshot(arrangement))).rows.map { it.row.threadId }
  check(parsed.rows.map { it.row.threadId } == pinned + listOf("work", "recent", "done"))
  check(order("projects") == pinned + listOf("done", "recent", "work"))
  // A snapshot written with the retired Activity arrangement reads as the list.
  check(order("activity") == parsed.rows.map { it.row.threadId })
  check(parsed.rows[1].deepLink == "octant://hosts/Desktop/threads/code/question")
  check(parsed.rows.first().text(deadline - 1) == ("Approval needed" to "Laptop"))
  check(parsed.rows.first().text(deadline) == ("Out of date" to "Laptop"))
  check(parsed.rows[2].text(deadline) == ("Failed" to "Desktop"))
  check(parsed.rows[3].text(deadline) == ("Build" to "Out of date · Zoo · Laptop"))
  check(parsed.nextRedrawMs(deadline - 1) == deadline && parsed.nextRedrawMs(deadline) == null)
  val later = snapshot().replace(desktop, desktop.replace(stale, "2026-11-28T12:11:00.000Z"))
  check(parser.parseWidgetSnapshot(later)?.nextRedrawMs(deadline) == deadline + 60_000)
  val removed = checkNotNull(parser.parseWidgetSnapshot(snapshot(), setOf("Laptop")))
  check(removed.rows.map { it.row.threadId } == listOf("question", "failure", "recent"))
  val delayed = parser.parseWidgetSnapshot(snapshot(), removedThrough = mapOf("Laptop" to deadline))
  check(delayed == removed)
  check(parser.parseWidgetSnapshot(snapshot().replace("\"work\"", "\"/work\"")) == null)
  check(parser.parseWidgetSnapshot(snapshot().replaceFirst("\"hostId\":\"Laptop\"", "\"hostId\":\"Other\"")) == null)
  check(parser.parseWidgetSnapshot(snapshot().replace("\"version\":1", "\"version\":2")) == null)

  // Open threads at rest fill the places left, after every active one.
  val quiet = host(
    "Laptop", 0,
    row("Laptop", "older", "recent", 40, ",\"title\":\"Notes\",\"projectName\":\"Atlas\""),
    row("Laptop", "newer", "recent", 45, ",\"title\":\"Plan\",\"projectName\":\"Zoo\""),
    row("Laptop", "run", "working", 30),
  )
  val resting = checkNotNull(parser.parseWidgetSnapshot(snapshot().replace("$laptop,$desktop", quiet)))
  check(resting.rows.map { it.row.threadId } == listOf("run", "newer", "older"))
  check(resting.rows[1].text(deadline) == ("Plan" to "Zoo · Laptop"))
  val restingProjects = snapshot("projects").replace("$laptop,$desktop", quiet)
  check(parser.parseWidgetSnapshot(restingProjects)?.rows?.map { it.row.threadId } == listOf("run", "older", "newer"))
  val restingOnly = host("Laptop", 0, row("Laptop", "older", "recent", 40))
  check(parser.parseWidgetSnapshot(snapshot().replace("$laptop,$desktop", restingOnly))?.nextRedrawMs(0) == null)
  // A push describes active threads only.
  check(parser.parseJson(restingOnly.dropLast(1) + ""","version":1,"occurredAt":"$now"}""") == null)
  val nameless = host("Laptop", 0).dropLast(1) + ""","namesHidden":true}"""
  val hidden = checkNotNull(parser.parseWidgetSnapshot(snapshot().replace("$laptop,$desktop", nameless))?.view(null))
  check(hidden.hidesEveryName && hidden.deepLink == "octant://notifications")
  val partly = parser.parseWidgetSnapshot(snapshot().replace(laptop, nameless))?.view(null)
  check(partly?.hidesEveryName == false && partly.deepLink == "octant://threads")

  // A saved view can contain an unfinished row outside the all-threads limit.
  val outside = host("Laptop", 0, row("Laptop", "outside", "working", 40))
    .replace(stale, "2026-11-28T12:08:00.000Z")
  val secondId = "Laptop:22222222-2222-4222-8222-222222222222"
  val views = """{"id":"first","name":"Builds","host":$outside},{"id":"$secondId","host":${host("Laptop", 0)}}"""
  fun withViews(filters: String) = snapshot().dropLast(1) + ""","filters":[$filters]}"""
  val json = withViews(views)
  val filtered = checkNotNull(parser.parseWidgetSnapshot(json))
  check(filtered.nextRedrawMs(deadline - 180_000) == deadline - 120_000)
  val first = checkNotNull(filtered.view("first"))
  check(first.label == "Builds · Laptop")
  check(first.rows.single().deepLink == "octant://hosts/Laptop/threads/code/outside")
  check(first.rows.single().text(deadline - 120_000) == ("Out of date" to "Laptop"))
  val second = checkNotNull(filtered.view(secondId))
  check(second.label == "Laptop · View 2" && second.rows.isEmpty())
  check(second.deepLink == "octant://threads/view/Laptop%3A22222222-2222-4222-8222-222222222222")
  check(filtered.view(null)?.rows == parsed.rows)
  check(filtered.view(null)?.deepLink == "octant://threads")
  check(filtered.view("deleted") == null && parsed.view("first") == null)
  check(parser.parseWidgetSnapshot(json, setOf("Laptop")) == removed)
  check(parser.parseWidgetSnapshot(json, removedThrough = mapOf("Laptop" to deadline)) == removed)
  check(parser.parseWidgetSnapshot(json.replace("outside", "/bad"))?.filters?.single()?.id == secondId)
  check(parser.parseWidgetSnapshot(json.replace(secondId, "first")) == null)

  val collectionId = "collection:11111111-1111-4111-8111-111111111111"
  val namedId = "collection:22222222-2222-4222-8222-222222222222"
  val earlier = "2026-11-28T11:58:00.000Z"
  val member = outside.replace(now, earlier)
  val group = """{"id":"$collectionId","hosts":[$member,$desktop]}"""
  val named = """{"id":"$namedId","name":"Launch","hosts":[$desktop]}"""
  fun collections(payload: String, base: String = snapshot("projects")) =
    base.dropLast(1) + ""","collections":[$payload]}"""
  val combined = collections("$group,$named")
  val collectionSnapshot = checkNotNull(parser.parseWidgetSnapshot(combined))
  val view = checkNotNull(collectionSnapshot.view(collectionId))
  check(view.label == "Collection 1" && view.updatedAt == earlier)
  check(view.deepLink == "octant://threads/view/collection%3A11111111-1111-4111-8111-111111111111")
  check(view.rows.map { it.row.threadId } == listOf("question", "failure", "recent", "outside"))
  check(view.rows.last().deepLink == "octant://hosts/Laptop/threads/code/outside")
  check(collectionSnapshot.nextRedrawMs(deadline - 180_000) == deadline - 120_000)
  check(view.rows.last().text(deadline - 120_000) == ("Out of date" to "Laptop"))
  check(view.rows.first().text(deadline - 120_000) == ("Needs input" to "Desktop"))
  check(collectionSnapshot.view(namedId)?.label == "Launch")
  check(collectionSnapshot.view(null)?.rows?.map { it.row.threadId } == order("projects"))
  check(parsed.view(collectionId) == null)
  val withBoth = checkNotNull(parser.parseWidgetSnapshot(collections(group, json)))
  check(withBoth.view("first") == first && withBoth.view(collectionId)?.rows?.size == 4)
  val forgotten = checkNotNull(parser.parseWidgetSnapshot(combined, setOf("Laptop")))
  check(forgotten.view(collectionId) == null && forgotten.view(namedId)?.label == "Launch")
  check(parser.parseWidgetSnapshot(combined, removedThrough = mapOf("Laptop" to deadline)) == forgotten)
  for (invalid in listOf(group.replace("outside", "/bad"), group.replace(desktop, member),
    group.replace("Desktop", "Missing"), """{"id":"$collectionId","hosts":[]}""")) {
    val rejected = checkNotNull(parser.parseWidgetSnapshot(collections("$invalid,$named")))
    check(rejected.view(collectionId) == null && rejected.view(namedId)?.label == "Launch")
  }
  check(parser.parseWidgetSnapshot(collections("$group,$group"))?.view(collectionId) == null)
  val many = withViews((1..100).joinToString { """{"id":"$it","host":$laptop}""" })
  check(many.length > 65_536 && parser.parseWidgetSnapshot(many)?.filters?.size == 100)
  val push = laptop.dropLast(1) + ""","version":1,"occurredAt":"$now"}"""
  check(parser.parseJson(push) != null && parser.parseJson(push.padEnd(65_537)) == null)
}
