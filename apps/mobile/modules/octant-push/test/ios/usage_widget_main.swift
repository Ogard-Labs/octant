// Exercises UsageWidgetSnapshotStore on macOS: every write lands under
// Library/Caches/ with isExcludedFromBackup = true, an email-like account label
// is dropped on decode and never written, a snapshot of another version is
// refused, windows whose reset has passed are left out, and turning the widget
// off deletes the file.

import Foundation

@main
enum UsageWidgetSnapshotTestMain {
  static func main() throws {
    let tempRoot = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
      .appendingPathComponent("octant-usage-widget-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tempRoot) }

    let fileURL = UsageWidgetSnapshotStore.snapshotURL(inContainer: tempRoot)
    func excluded() -> Bool {
      (try? fileURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup)
        ?? false
    }

    // As the phone writes it, with labels a bypassed phone-side rule let through.
    let written = """
      {"version":1,"updatedAt":"2026-12-14T12:00:00.000Z","computers":[{"label":"Studio Mac",
      "accounts":[
      {"provider":"Codex","label":"Work","windows":[
        {"name":"5-hour","share":"42% used","fraction":0.42,"resetsAt":"2026-12-14T13:00:00.000Z"},
        {"name":"Weekly","share":"Limit reached","fraction":1,"resetsAt":"2026-12-14T11:00:00.000Z"}]},
      {"provider":"Claude Code","label":"Personal (me@example.com)","windows":[
        {"name":"5-hour","share":"10% used","fraction":0.1}]},
      {"provider":"Codex","label":"me＠example.com","windows":[]},
      {"provider":"Codex","label":"@handle","windows":[]}]}]}
      """
    let savedFirst = UsageWidgetSnapshotStore.save(Data(written.utf8), toContainer: tempRoot)
    let excludedAfterFirst = excluded()
    let onDisk = (try? String(contentsOf: fileURL, encoding: .utf8)) ?? ""
    let loaded = UsageWidgetSnapshotStore.load(fromContainer: tempRoot)
    let labels = loaded?.computers.first?.accounts.map { $0.label ?? "(none)" } ?? []

    let savedSecond = UsageWidgetSnapshotStore.save(Data(written.utf8), toContainer: tempRoot)
    let excludedAfterSecond = excluded()

    let otherVersion = UsageWidgetSnapshotStore.save(
      Data(#"{"version":2,"updatedAt":"2026-12-14T12:00:00.000Z","computers":[]}"#.utf8),
      toContainer: tempRoot
    )
    let garbage = UsageWidgetSnapshotStore.save(Data("not json".utf8), toContainer: tempRoot)

    let now = WidgetSnapshotStore.parseISO("2026-12-14T12:00:00.000Z")!
    let windows = loaded?.computers.first?.accounts.first?.windows ?? []
    let current = UsageWidgetSnapshotStore.currentWindows(windows, now: now).map { $0.name }

    let hiddenComputer = written.replacingOccurrences(of: "Studio Mac", with: "me@studio.example")
    precondition(UsageWidgetSnapshotStore.decode(Data(hiddenComputer.utf8))?.computers.first?.label == "Your computer")

    let lock = UsageWidgetSnapshotStore.lockScreenUsage(loaded!, now: now)
    precondition(lock?.provider == "Codex" && lock?.window.share == "42% used")
    let afterReset = UsageWidgetSnapshotStore.lockScreenUsage(
      loaded!, now: now.addingTimeInterval(3600))
    precondition(afterReset?.provider == "Claude Code" && afterReset?.window.share == "10% used")

    let removed = UsageWidgetSnapshotStore.remove(fromContainer: tempRoot)
    let existsAfterRemove = FileManager.default.fileExists(atPath: fileURL.path)
    let removedAgain = UsageWidgetSnapshotStore.remove(fromContainer: tempRoot)
    let loadedAfterRemove = UsageWidgetSnapshotStore.load(fromContainer: tempRoot) != nil

    let report: [String: Any] = [
      "relativePath": fileURL.path.replacingOccurrences(of: tempRoot.path, with: ""),
      "savedFirst": savedFirst,
      "excludedAfterFirst": excludedAfterFirst,
      "savedSecond": savedSecond,
      "excludedAfterSecond": excludedAfterSecond,
      "emailOnDisk": onDisk.contains("example.com"),
      "labels": labels,
      "otherVersionSaved": otherVersion,
      "garbageSaved": garbage,
      "currentWindows": current,
      "removed": removed,
      "existsAfterRemove": existsAfterRemove,
      "removedAgain": removedAgain,
      "loadedAfterRemove": loadedAfterRemove,
    ]
    let out = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: out, encoding: .utf8)!)
  }
}
