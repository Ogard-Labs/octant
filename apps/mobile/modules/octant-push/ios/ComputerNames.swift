// The names this phone knows its paired computers by, where the widget
// extension reads them.
//
// A notification service can read a Live Activity's state, so a computer that
// sends through one leaves its name out while Show thread names is off and
// says "Your computer" instead. The phone draws the name it knows, or says
// that in the app's language.
//
// Kept like the widget snapshot: under the status App Group's
// `Library/Caches/`, never in UserDefaults, and out of device backups.

import Foundation

enum ComputerNames {
  /// What a computer writes in place of its name (`UNNAMED_COMPUTER_LABEL`).
  static let unnamed = "Your computer"
  static let fileName = "octant-computer-names.json"

  private static func fileURL(inContainer containerURL: URL) -> URL {
    containerURL
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Caches", isDirectory: true)
      .appendingPathComponent(fileName, isDirectory: false)
  }

  /// Replaces the whole list, so a computer that was removed is gone from it.
  static func write(
    _ names: [String: String],
    toContainer containerURL: URL? = WidgetSnapshotStore.appGroupContainerURL()
  ) -> Bool {
    guard let containerURL else { return false }
    var file = fileURL(inContainer: containerURL)
    do {
      try FileManager.default.createDirectory(
        at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try JSONEncoder().encode(names).write(to: file, options: .atomic)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try file.setResourceValues(values)
      return true
    } catch {
      return false
    }
  }

  /// The name to draw for a computer that called itself `sent`.
  static func shown(
    _ sent: String, hostId: String,
    fromContainer containerURL: URL? = WidgetSnapshotStore.appGroupContainerURL()
  ) -> String {
    guard sent == unnamed else { return sent }
    let data = containerURL.flatMap { try? Data(contentsOf: fileURL(inContainer: $0)) }
    let names = data.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
    return names?[hostId] ?? OutsideWords.text(unnamed)
  }
}
