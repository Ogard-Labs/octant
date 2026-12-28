// Exercises WidgetSnapshotStore on macOS: verifies that every write lands
// under Library/Caches/ with isExcludedFromBackup = true, that unfinished rows
// go "Out of date" 10 minutes after last refresh, and that removing a computer
// drops its rows immediately while keeping backup exclusion set.

import Foundation

@main
enum WidgetSnapshotTestMain {
  @MainActor
  static func main() throws {
    // Cold launch keeps the latest tap until the app can consume it.
    ShortcutEntry.open("octant://new-thread")
    ShortcutEntry.open("octant://projects")
    var deliveries = 0
    ShortcutEntry.onChange = { deliveries += 1 }
    precondition(deliveries == 1 && ShortcutEntry.take() == "octant://projects")
    precondition(ShortcutEntry.take() == nil)
    ShortcutEntry.open("octant://activity")
    precondition(deliveries == 2 && ShortcutEntry.take() == "octant://activity")
    ShortcutEntry.onChange = nil

    let tempRoot = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
      .appendingPathComponent("octant-widget-snapshot-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    let baseDate = WidgetSnapshotStore.parseISO("2026-11-28T12:00:00.000Z")!
    let staleDate = baseDate.addingTimeInterval(WidgetSnapshotStore.staleIntervalSeconds)
    let active = #"{"threadId":"one","mode":"code","status":"working","turnStartedAt":"2026-11-28T11:33:00.000Z","updatedAt":"2026-11-28T11:58:00.000Z","turnProgress":{"completed":2,"total":5}}"#
    func liveRow(_ json: String) throws -> LiveStatusRowProps {
      try JSONDecoder().decode(LiveStatusRowProps.self, from: Data(json.utf8))
    }
    let working = try liveRow(active)
    let deadline = WidgetSnapshotStore.isoString(staleDate)
    let timer = working.elapsedInterval(staleAt: deadline, now: baseDate)
    precondition(timer?.lowerBound == baseDate.addingTimeInterval(-27 * 60))
    precondition(timer?.upperBound == staleDate)
    precondition(working.elapsedInterval(staleAt: deadline, now: staleDate) == nil)
    precondition(working.turnProgress?.label == "2/5 tasks")
    let older = try liveRow(#"{"threadId":"one","mode":"code","status":"working","updatedAt":"2026-11-28T11:58:00.000Z"}"#)
    precondition(older.elapsedInterval(staleAt: deadline, now: baseDate) == nil)
    let done = try liveRow(active.replacingOccurrences(of: "working", with: "done"))
    precondition(done.elapsedInterval(staleAt: deadline, now: baseDate) == nil)
    let invalid = try liveRow(active.replacingOccurrences(of: "11:33", with: "12:02").replacingOccurrences(of: "total\":5", with: "total\":1"))
    precondition(invalid.elapsedInterval(staleAt: deadline, now: baseDate) == nil)
    precondition(invalid.turnProgress?.label == nil)
    let question = try liveRow(active.replacingOccurrences(of: "working", with: "needs-input")
      .replacingOccurrences(of: "one", with: "question"))
    let approval = try liveRow(active.replacingOccurrences(of: "working", with: "approval-needed")
      .replacingOccurrences(of: "one", with: "review"))
    let activity = LiveStatusProps(
      hostId: "Home", computerName: "Home",
      counts: .init(needsYou: 2, failed: 0, working: 6, done: 1),
      rows: [working, question, approval], sequence: 1,
      occurredAt: WidgetSnapshotStore.isoString(baseDate), staleAt: deadline
    )
    let fresh = activity.presentation(now: baseDate, isStale: false)
    precondition(fresh.summary == "2 waiting · 6 working")
    precondition(fresh.rows.map(\.threadId) == ["review", "question", "one"])
    precondition(fresh.primaryURL?.absoluteString == "octant://hosts/Home/threads/code/review?focus=card")
    precondition(fresh.url(for: question)?.absoluteString == "octant://hosts/Home/threads/code/question?focus=card")
    precondition(fresh.url(for: working)?.absoluteString == "octant://hosts/Home/threads/code/one")
    for stale in [
      activity.presentation(now: staleDate, isStale: false),
      activity.presentation(now: baseDate, isStale: true),
    ] {
      precondition(stale.summary == "Out of date")
      precondition(stale.primaryURL?.absoluteString == "octant://hosts/Home/threads/code/review")
    }

    let snapshot = WidgetSnapshotV1(
      version: 1,
      hosts: [
        WidgetHostSnapshotV1(
          hostId: "11111111-1111-4111-8111-111111111111",
          computerName: "Studio Mac",
          counts: WidgetCountsV1(needsYou: 1, failed: 0, working: 1, done: 1),
          rows: [
            WidgetRowV1(
              hostId: "11111111-1111-4111-8111-111111111111",
              threadId: "t-working",
              mode: "code",
              status: "working",
              title: nil,
              projectName: nil,
              computerName: "Studio Mac",
              updatedAt: WidgetSnapshotStore.isoString(baseDate)
            ),
            WidgetRowV1(
              hostId: "11111111-1111-4111-8111-111111111111",
              threadId: "t-done",
              mode: "chat",
              status: "done",
              title: nil,
              projectName: nil,
              computerName: "Studio Mac",
              updatedAt: WidgetSnapshotStore.isoString(baseDate)
            ),
          ],
          updatedAt: WidgetSnapshotStore.isoString(baseDate),
          staleAt: WidgetSnapshotStore.isoString(staleDate)
        )
      ],
      updatedAt: WidgetSnapshotStore.isoString(baseDate),
      staleAt: WidgetSnapshotStore.isoString(staleDate)
    )

    let savedFirst = WidgetSnapshotStore.save(snapshot, toContainer: tempRoot)
    let fileURL = WidgetSnapshotStore.snapshotURL(inContainer: tempRoot)
    let excludedAfterSave =
      (try? fileURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) ?? false

    let applied = WidgetSnapshotStore.applyAlert(
      hostId: "11111111-1111-4111-8111-111111111111",
      kind: "approval-needed",
      threadId: "t-alert",
      mode: "work",
      title: "Approval needed",
      body: "On Studio Mac",
      occurredAt: baseDate,
      inContainer: tempRoot
    )
    let excludedAfterAlert =
      (try? fileURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) ?? false

    let labelBeforeStale = WidgetSnapshotStore.statusLabel(
      for: "working",
      staleAt: WidgetSnapshotStore.isoString(staleDate),
      now: baseDate.addingTimeInterval(599)
    )
    let labelAtStale = WidgetSnapshotStore.statusLabel(
      for: "working",
      staleAt: WidgetSnapshotStore.isoString(staleDate),
      now: baseDate.addingTimeInterval(600)
    )
    let doneLabelAtStale = WidgetSnapshotStore.statusLabel(
      for: "done",
      staleAt: WidgetSnapshotStore.isoString(staleDate),
      now: baseDate.addingTimeInterval(600)
    )

    let removed = WidgetSnapshotStore.removeHost(
      "11111111-1111-4111-8111-111111111111",
      inContainer: tempRoot,
      now: baseDate.addingTimeInterval(60)
    )
    let excludedAfterRemove =
      (try? fileURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) ?? false
    let remainingHosts = WidgetSnapshotStore.load(fromContainer: tempRoot)?.hosts.count ?? -1

    checkArrangements(in: tempRoot, firstHost: snapshot.hosts[0], now: baseDate)
    try checkRestingThreads(in: tempRoot, now: baseDate)
    try checkSavedViews(in: tempRoot, firstHost: snapshot.hosts[0], now: baseDate)

    let report: [String: Any] = [
      "relativePath": fileURL.path.replacingOccurrences(of: tempRoot.path, with: ""),
      "savedFirst": savedFirst,
      "excludedAfterSave": excludedAfterSave,
      "applied": applied,
      "excludedAfterAlert": excludedAfterAlert,
      "labelBeforeStale": labelBeforeStale,
      "labelAtStale": labelAtStale,
      "doneLabelAtStale": doneLabelAtStale,
      "removed": removed,
      "excludedAfterRemove": excludedAfterRemove,
      "remainingHosts": remainingHosts,
    ]

    let out = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: out, encoding: .utf8)!)
  }

  private static func checkSavedViews(in root: URL, firstHost: WidgetHostSnapshotV1, now: Date) throws {
    let otherHost = WidgetHostSnapshotV1(
      hostId: "other", computerName: "Work Mac", counts: .init(needsYou: 0, failed: 0, working: 0, done: 0),
      rows: [], updatedAt: firstHost.updatedAt, staleAt: firstHost.staleAt
    )
    let filtered = WidgetHostSnapshotV1(
      hostId: firstHost.hostId, computerName: firstHost.computerName,
      counts: .init(needsYou: 0, failed: 0, working: 2, done: 0),
      rows: ["one", "two"].map { id in
        WidgetRowV1(
          hostId: firstHost.hostId, threadId: id, mode: "work", status: "working",
          title: nil, projectName: nil, computerName: firstHost.computerName, updatedAt: firstHost.updatedAt
        )
      },
      updatedAt: firstHost.updatedAt, staleAt: firstHost.staleAt
    )
    func json(_ host: WidgetHostSnapshotV1) throws -> String {
      String(decoding: try JSONEncoder().encode(host), as: UTF8.self)
    }
    let collectionID = "collection:11111111-1111-4111-8111-111111111111"
    let namedID = "collection:22222222-2222-4222-8222-222222222222"
    let earlier = now.addingTimeInterval(480)
    let otherMember = WidgetHostSnapshotV1(
      hostId: otherHost.hostId, computerName: otherHost.computerName,
      counts: .init(needsYou: 1, failed: 0, working: 0, done: 1),
      rows: [
        WidgetRowV1(
          hostId: otherHost.hostId, threadId: "urgent", mode: "code", status: "approval-needed",
          title: nil, projectName: nil, computerName: otherHost.computerName,
          updatedAt: WidgetSnapshotStore.isoString(now.addingTimeInterval(-180))
        ),
        WidgetRowV1(
          hostId: otherHost.hostId, threadId: "recent", mode: "work", status: "done",
          title: nil, projectName: nil, computerName: otherHost.computerName,
          updatedAt: WidgetSnapshotStore.isoString(now.addingTimeInterval(30))
        )
      ],
      updatedAt: WidgetSnapshotStore.isoString(now.addingTimeInterval(-120)),
      staleAt: WidgetSnapshotStore.isoString(earlier)
    )
    let collection = """
      {"id":"\(collectionID)","hosts":[\(try json(filtered)),\(try json(otherMember))]}
      """
    let payload = """
      {"version":1,"hosts":[\(try json(firstHost)),\(try json(otherHost))],"arrangement":"projects",
       "updatedAt":"\(firstHost.updatedAt)","staleAt":"\(firstHost.staleAt)","filters":[
         {"id":"all","host":\(try json(filtered))},
         {"id":"other:22222222-2222-4222-8222-222222222222","name":"Release","host":\(try json(otherHost))}
       ],"collections":[\(collection),{"id":"\(namedID)","name":"Launch","hosts":[\(try json(otherHost))]}]}
      """
    let snapshot = try JSONDecoder().decode(WidgetSnapshotV1.self, from: Data(payload.utf8))
    precondition(WidgetSnapshotStore.save(snapshot, toContainer: root))
    let applied = WidgetSnapshotStore.applyAlert(
      hostId: firstHost.hostId, kind: "waiting", threadId: "unrelated", mode: "chat",
      title: "Waiting for you", body: "On Studio Mac", occurredAt: now.addingTimeInterval(120),
      inContainer: root
    )
    let written = WidgetSnapshotStore.load(fromContainer: root)
    precondition(applied && written?.filters?.count == 2 && written?.filters == snapshot.filters,
      "Alerts must preserve the saved views supplied by the phone")
    let options = WidgetActivityView.options(in: written)
    precondition(options.map(\.title) == ["All threads", "Studio Mac · View 1", "Release", "Collection 1", "Launch"])
    precondition(options[2].subtitle == "Work Mac")
    let combined = WidgetActivityView.resolve(collectionID, in: written)
    precondition(combined.openURL()?.absoluteString ==
      "octant://threads/view/collection%3A11111111-1111-4111-8111-111111111111")
    precondition(combined.openURL(firstRow: filtered.rows.first) == combined.openURL())
    precondition(combined.snapshot?.hosts == [filtered, otherMember],
      "An alert must not change collection membership, counts or freshness")
    precondition(combined.snapshot?.updatedAt == otherMember.updatedAt)
    precondition(combined.snapshot?.staleDeadlines(after: now) == [earlier, now.addingTimeInterval(600)])
    let combinedRows = combined.snapshot?.orderedRows ?? []
    precondition(combinedRows.map(\.row.threadId) == ["urgent", "one", "two", "recent"])
    precondition(combinedRows.first?.row.deepLinkURL?.absoluteString == "octant://hosts/other/threads/code/urgent")
    precondition(combinedRows.map(\.staleAt) == [otherMember.staleAt, filtered.staleAt, filtered.staleAt, otherMember.staleAt])
    precondition(WidgetActivityView.resolve(collectionID, in: nil).unavailable)
    func resolveCollection(_ members: String, paired: String) throws -> WidgetActivityView {
      let json = """
        {"version":1,"hosts":[\(paired)],"updatedAt":"\(firstHost.updatedAt)",
         "staleAt":"\(firstHost.staleAt)","collections":[\(members)]}
        """
      return .resolve(collectionID, in: try JSONDecoder().decode(WidgetSnapshotV1.self, from: Data(json.utf8)))
    }
    let paired = try "\(json(firstHost)),\(json(otherHost))"
    let noFilters = try resolveCollection(collection, paired: paired)
    precondition(noFilters.snapshot?.hosts == [filtered, otherMember])
    let orphan = try resolveCollection(collection, paired: json(firstHost))
    let ambiguous = try resolveCollection("\(collection),\(collection)", paired: paired)
    let repeated = try resolveCollection(
      #"{"id":"\#(collectionID)","hosts":[\#(json(filtered)),\#(json(filtered))]}"#, paired: paired
    )
    precondition(orphan.unavailable && ambiguous.unavailable && repeated.unavailable)
    precondition(orphan.openURL() == nil)
    let all = WidgetActivityView.resolve(nil, in: written)
    precondition(all.id == WidgetActivityView.allID && !all.unavailable)
    precondition(all.snapshot?.orderedRows.first?.row.threadId == "unrelated")
    precondition(all.openURL()?.absoluteString == "octant://threads")
    precondition(all.openURL(firstRow: filtered.rows.first) == filtered.rows.first?.deepLinkURL)
    let saved = WidgetActivityView.resolve(options[1].id, in: written)
    precondition(saved.openURL(firstRow: filtered.rows.first) == saved.openURL())
    precondition(saved.snapshot?.hosts == [filtered] && saved.snapshot?.arrangement == "projects")
    precondition(saved.snapshot?.staleDeadlines(after: now) == [now.addingTimeInterval(600)])
    let links = saved.snapshot?.orderedRows.compactMap { $0.row.deepLinkURL?.absoluteString } ?? []
    let expectedLinks = ["one", "two"].map { "octant://hosts/\(firstHost.hostId)/threads/work/\($0)" }
    precondition(Set(links) == Set(expectedLinks))
    let empty = WidgetActivityView.resolve(options[2].id, in: written)
    precondition(empty.openURL(firstRow: filtered.rows.first) == empty.openURL())
    precondition(!empty.unavailable && empty.snapshot?.hosts == [otherHost])
    precondition(empty.openURL()?.absoluteString ==
      "octant://threads/view/other%3A22222222-2222-4222-8222-222222222222")
    precondition(WidgetActivityView.resolve(saved.id, in: nil).unavailable)
    let noViews = WidgetSnapshotV1(
      hosts: snapshot.hosts, updatedAt: snapshot.updatedAt, staleAt: snapshot.staleAt
    )
    precondition(WidgetActivityView.resolve(saved.id, in: noViews).unavailable,
      "Deleting a view while the computer remains paired must not show all threads")
    let orphaned = WidgetSnapshotV1(
      hosts: [otherHost], updatedAt: snapshot.updatedAt, staleAt: snapshot.staleAt,
      filters: snapshot.filters
    )
    precondition(WidgetActivityView.resolve(saved.id, in: orphaned).unavailable,
      "A cached view cannot stand in for a missing computer")

    precondition(WidgetSnapshotStore.removeHost(firstHost.hostId, inContainer: root, now: now))
    let remaining = WidgetSnapshotStore.load(fromContainer: root)
    precondition(remaining?.filters?.map(\.id) == ["other:22222222-2222-4222-8222-222222222222"])
    precondition(WidgetActivityView.resolve(collectionID, in: remaining).unavailable)
    precondition(WidgetActivityView.resolve(namedID, in: remaining).title == "Launch")
    let cache = try String(contentsOf: WidgetSnapshotStore.snapshotURL(inContainer: root), encoding: .utf8)
    precondition(!cache.contains(collectionID), "Removing a member must erase the entire collection")
    let removed = WidgetActivityView.resolve(saved.id, in: remaining)
    precondition(removed.unavailable && removed.snapshot == nil && removed.openURL() == nil)
    precondition(WidgetActivityView.resolve(empty.id, in: remaining).snapshot == empty.snapshot)

    precondition(WidgetSnapshotStore.save(snapshot, toContainer: root))
    DispatchQueue.concurrentPerform(iterations: snapshot.hosts.count) { index in
      precondition(WidgetSnapshotStore.removeHost(snapshot.hosts[index].hostId, inContainer: root))
    }
    let cleared = WidgetSnapshotStore.load(fromContainer: root)
    precondition(cleared?.hosts == [] && cleared?.filters == [],
      "Overlapping removals must not restore another computer's saved views")

    let focusedJSON = payload.replacingOccurrences(of: #""version":1"#, with: #""version":1,"focusRestricted":true"#)
    let focused = try JSONDecoder().decode(WidgetSnapshotV1.self, from: Data(focusedJSON.utf8))
    precondition(WidgetSnapshotStore.save(focused, toContainer: root))
    precondition(WidgetSnapshotStore.removeHost(otherHost.hostId, inContainer: root, now: now))
    let beforeAlert = WidgetSnapshotStore.load(fromContainer: root)
    WidgetSnapshotStore.applyAlert(
      hostId: firstHost.hostId, kind: "failure", threadId: "outside", mode: "chat",
      title: "Failed", body: "On Studio Mac", occurredAt: now, inContainer: root
    )
    precondition(WidgetSnapshotStore.load(fromContainer: root) == beforeAlert,
      "An alert without checked Focus membership must not add rows or renew deadlines")
  }

  private static func checkRestingThreads(in root: URL, now: Date) throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Europe/Oslo")!
    let locale = Locale(identifier: "en_GB")
    func label(_ updatedAt: String) -> String {
      WidgetSnapshotStore.restingLabel(updatedAt: updatedAt, now: now, calendar: calendar, locale: locale)
    }
    // Midday on Saturday 28 November, in the phone's own time zone.
    precondition(label("2026-11-28T07:05:00.000Z") == "08:05")
    precondition(label("2026-11-27T23:30:00.000Z") == "00:30")
    precondition(label("2026-11-27T22:30:00.000Z") == "Fri")
    precondition(label("2026-11-22T12:00:00.000Z") == "Sun")
    precondition(label("2026-11-21T12:00:00.000Z") == "21 Nov")

    let at = WidgetSnapshotStore.isoString(now)
    let staleAt = WidgetSnapshotStore.isoString(now.addingTimeInterval(600))
    func row(_ id: String, _ status: String, _ project: String, _ minutes: Double) -> WidgetRowV1 {
      WidgetRowV1(
        hostId: "home", threadId: id, mode: "code", status: status, title: id, projectName: project,
        computerName: "Home", updatedAt: WidgetSnapshotStore.isoString(now.addingTimeInterval(-60 * minutes))
      )
    }
    func snapshot(_ rows: [WidgetRowV1], hidden: Bool? = nil, arrangement: String? = nil) -> WidgetSnapshotV1 {
      WidgetSnapshotV1(
        hosts: [
          WidgetHostSnapshotV1(
            hostId: "home", computerName: "Home",
            counts: .init(needsYou: 0, failed: 0, working: 1, done: 0), rows: rows,
            updatedAt: at, staleAt: staleAt, namesHidden: hidden)
        ],
        updatedAt: at, staleAt: staleAt, arrangement: arrangement)
    }
    // Threads at rest come after active ones, whatever the arrangement.
    let rows = [row("older", "recent", "Alpha", 90), row("newer", "recent", "Zulu", 30), row("run", "working", "Zulu", 60)]
    precondition(snapshot(rows).orderedRows.map(\.row.threadId) == ["run", "newer", "older"])
    precondition(snapshot(rows, arrangement: "projects").orderedRows.map(\.row.threadId) == ["run", "older", "newer"])
    precondition(!WidgetSnapshotStore.isRowOutOfDate(status: "recent", staleAt: staleAt, now: .distantFuture))

    // The day a time is from changes at midnight, so the widget redraws then.
    let dates = snapshot(rows).redrawDates(after: now, calendar: calendar)
    precondition(dates.count == 8 && dates[0] == now.addingTimeInterval(600))
    precondition(dates[1] == WidgetSnapshotStore.parseISO("2026-11-28T23:00:00.000Z"))
    precondition(snapshot([rows[2]]).redrawDates(after: now, calendar: calendar) == dates)
    let unread = WidgetSnapshotV1(hosts: [], updatedAt: at, staleAt: staleAt)
    precondition(unread.redrawDates(after: now, calendar: calendar).isEmpty)

    // A quiet widget says all is done only while that is known.
    func quiet(_ snapshot: WidgetSnapshotV1, after seconds: TimeInterval) -> String? {
      snapshot.quietText(at: now.addingTimeInterval(seconds), calendar: calendar, locale: locale)
    }
    precondition(quiet(snapshot([]), after: 599) == "All caught up")
    precondition(quiet(snapshot([]), after: 600) == "Updated \(label(at))")
    precondition(quiet(snapshot([]), after: 86_400) == "Updated Sat")
    precondition(quiet(unread, after: 0) == nil)

    // An alert takes the thread's own row and counts no thread at rest.
    precondition(WidgetSnapshotStore.save(snapshot([rows[0], rows[1]]), toContainer: root))
    precondition(WidgetSnapshotStore.applyAlert(
      hostId: "home", kind: "completion", threadId: "newer", mode: "code",
      title: "Finished: newer", body: "On Home", occurredAt: now, inContainer: root))
    let alerted = WidgetSnapshotStore.load(fromContainer: root)?.hosts.first
    precondition(alerted?.rows.map { "\($0.threadId) \($0.status)" } == ["newer done", "older recent"])
    precondition(alerted?.counts == .init(needsYou: 0, failed: 0, working: 0, done: 1))

    // With nothing to list but hidden names, a tap leads to that choice.
    let hidden = WidgetActivityView.resolve(nil, in: snapshot([], hidden: true))
    precondition(hidden.openURL()?.absoluteString == "octant://notifications")
    let partly = WidgetActivityView.resolve(nil, in: snapshot([rows[2]], hidden: true))
    precondition(partly.openURL()?.absoluteString == "octant://threads")
    let encoded = try JSONEncoder().encode(snapshot([], hidden: true))
    let decoded = try JSONDecoder().decode(WidgetSnapshotV1.self, from: encoded)
    precondition(decoded.hidesEveryName)
    precondition(!snapshot([]).hidesEveryName)
  }

  private static func checkArrangements(in root: URL, firstHost: WidgetHostSnapshotV1, now: Date) {
    let updatedAt = WidgetSnapshotStore.isoString(now.addingTimeInterval(60))
    let later = now.addingTimeInterval(660)
    let secondHost = WidgetHostSnapshotV1(
      hostId: "other",
      computerName: "Work Mac",
      counts: WidgetCountsV1(needsYou: 0, failed: 0, working: 1, done: 1),
      rows: [
        WidgetRowV1(
          hostId: "other", threadId: "t-new", mode: "work", status: "done",
          title: "Release notes", projectName: "Atlas", computerName: "Work Mac",
          updatedAt: updatedAt
        ),
        WidgetRowV1(
          hostId: "other", threadId: "t-private", mode: "code", status: "working",
          title: nil, projectName: nil, computerName: "Work Mac",
          updatedAt: WidgetSnapshotStore.isoString(now.addingTimeInterval(30))
        )
      ],
      updatedAt: updatedAt,
      staleAt: WidgetSnapshotStore.isoString(later)
    )
    func snapshot(_ arrangement: String?) -> WidgetSnapshotV1 {
      WidgetSnapshotV1(
        hosts: [firstHost, secondHost], updatedAt: updatedAt, staleAt: secondHost.staleAt,
        arrangement: arrangement
      )
    }
    precondition(snapshot(nil).orderedRows.first?.row.threadId == "t-private")
    precondition(snapshot("activity").orderedRows.map { $0.row.threadId } ==
      snapshot(nil).orderedRows.map { $0.row.threadId },
      "A snapshot written with the retired Activity arrangement must read as the list")
    let projects = snapshot("projects")
    let earlier = now.addingTimeInterval(600)
    precondition(projects.staleDeadlines(after: now) == [earlier, later])
    precondition(projects.staleDeadlines(after: earlier) == [later])
    precondition(WidgetSnapshotStore.save(projects, toContainer: root))
    let applied = WidgetSnapshotStore.applyAlert(
      hostId: firstHost.hostId, kind: "waiting", threadId: "t-input", mode: "chat",
      title: "Waiting for you", body: "On Studio Mac", occurredAt: now, inContainer: root
    )
    let merged = WidgetSnapshotStore.load(fromContainer: root)
    precondition(applied && merged?.arrangement == "projects",
      "An alert must keep the selected widget arrangement")
    let rows = merged?.orderedRows ?? []
    precondition(rows.map { $0.row.threadId } ==
      ["t-input", "t-new", "t-working", "t-done", "t-private"])
    precondition(rows[0].row.deepLinkURL?.absoluteString ==
      "octant://hosts/\(firstHost.hostId)/threads/chat/t-input")
    precondition(rows[1].row.deepLinkURL?.absoluteString == "octant://hosts/other/threads/work/t-new")
    precondition(rows[0].row.title == nil && rows[0].row.projectName == nil)
    precondition(rows[0].staleAt == firstHost.staleAt && rows[4].staleAt == secondHost.staleAt)
    let removed = WidgetSnapshotStore.removeHost("other", inContainer: root, now: now)
    let remaining = WidgetSnapshotStore.load(fromContainer: root)
    precondition(removed && remaining?.arrangement == "projects" && remaining?.hosts.count == 1,
      "Removing a computer must keep the selected widget arrangement")
  }
}
