// Exercises WidgetSnapshotStore on macOS: verifies that every write lands
// under Library/Caches/ with isExcludedFromBackup = true, that unfinished rows
// go "Out of date" 10 minutes after last refresh, and that removing a computer
// drops its rows immediately while keeping backup exclusion set.

import Foundation

@main
enum WidgetSnapshotTestMain {
  static func main() throws {
    let tempRoot = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
      .appendingPathComponent("octant-widget-snapshot-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    let baseDate = WidgetSnapshotStore.parseISO("2026-11-28T12:00:00.000Z")!
    let staleDate = baseDate.addingTimeInterval(WidgetSnapshotStore.staleIntervalSeconds)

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
      ["t-new", "t-private", "t-working", "t-done"])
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
