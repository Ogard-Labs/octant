package sh.octant.push

import java.time.Instant

fun main() {
  val json = """{"version":1,"updatedAt":"2026-12-14T12:00:00.000Z","computers":[{"label":"Studio",
    "accounts":[{"provider":"Codex","label":"Work","windows":[
      {"name":"Daily","share":"42% used","fraction":0.42,"resetsAt":"2026-12-14T13:00:00.000Z"},
      {"name":"Weekly","share":"Limit reached","fraction":1,"resetsAt":"2026-12-14T11:00:00.000Z"}]},
    {"provider":"Claude Code","label":"Personal (me@example.com)","extra":"Never cache","windows":[
      {"name":"Monthly","share":"10% used","fraction":0.1}]},
    {"provider":"Codex","label":"me＠example.com","windows":[]}]}]}"""
  val snapshot = checkNotNull(UsageWidgetSnapshot.parse(json))
  val hiddenComputer = checkNotNull(UsageWidgetSnapshot.parse(json.replace("Studio", "me@studio.example")))
  check(hiddenComputer.computers.single().label == "Your computer")
  val cache = snapshot.fields().toString()
  check(!cache.contains("example.com") && !cache.contains("Never cache"))
  val now = Instant.parse("2026-12-14T12:00:00.000Z").toEpochMilli()
  val rows = snapshot.current(now)
  check(rows.map { it.account } == listOf("Codex · Work", "Claude Code"))
  check(rows.map { it.window.fraction } == listOf(0.42, 0.1))
  check(snapshot.current(now + 3_600_000).single().window.name == "Monthly")
  check(UsageWidgetSnapshot.parse(json.replace("\"version\":1", "\"version\":2")) == null)
  check(UsageWidgetSnapshot.parse(json.replace("0.42", "1.2")) == null)
  check(UsageWidgetSnapshot.parse(json.replace("13:00", "35:00")) == null)
  check(UsageWidgetSnapshot.parse("invalid") == null)
}
