// Usage widget snapshot model and App Group cache store.
//
// Imported by the app's push module and the WidgetKit extension. Imports
// Foundation only: no network, no Keychain, no credentials.
//
// Storage contract (the same as the Agent Activity snapshot's): the file lives
// strictly under the shared status App Group's `Library/Caches/` directory
// (never UserDefaults), and `isExcludedFromBackup` is set to `true` on every
// write after the atomic rename so device backups never carry it. The phone
// writes it only while "Show usage in widgets" is on and deletes
// it when the person turns that off.

import Foundation

public struct UsageWidgetWindowV1: Codable, Equatable, Hashable {
  public let name: String
  /// The share used in words ("42% used", "Limit reached").
  public let share: String
  /// 0 to 1, for the bar.
  public let fraction: Double
  public let resetsAt: String?

  public init(name: String, share: String, fraction: Double, resetsAt: String?) {
    self.name = name
    self.share = share
    self.fraction = fraction
    self.resetsAt = resetsAt
  }
}

public struct UsageWidgetAccountV1: Codable, Equatable, Hashable {
  public let provider: String
  /// The label the person typed; never one that looks like an email address.
  public let label: String?
  public let windows: [UsageWidgetWindowV1]

  public init(provider: String, label: String?, windows: [UsageWidgetWindowV1]) {
    self.provider = provider
    self.label = label
    self.windows = windows
  }
}

public struct UsageWidgetComputerV1: Codable, Equatable, Hashable {
  public let label: String
  public let accounts: [UsageWidgetAccountV1]

  public init(label: String, accounts: [UsageWidgetAccountV1]) {
    self.label = label
    self.accounts = accounts
  }
}

public struct UsageWidgetSnapshotV1: Codable, Equatable, Hashable {
  public let version: Int
  public let updatedAt: String
  public let computers: [UsageWidgetComputerV1]

  public init(version: Int = 1, updatedAt: String, computers: [UsageWidgetComputerV1]) {
    self.version = version
    self.updatedAt = updatedAt
    self.computers = computers
  }
}

public enum UsageWidgetSnapshotStore {
  public static let fileName = "octant-usage-widget-snapshot.json"
  /// The WidgetKit kind of the usage widget, so the app reloads only its timelines.
  public static let widgetKind = "OctantUsageWidget"

  /// The phone's rule (`looksLikeEmailAddress` in `usageWidgetSnapshot.ts`):
  /// an `@` followed by a dotted domain anywhere in the label.
  private static let emailAddress = try? NSRegularExpression(
    pattern: "[@\u{FF20}][\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)+"
  )

  public static func looksLikeEmailAddress(_ label: String) -> Bool {
    // Without the pattern the label cannot be checked, so it is treated as one.
    guard let emailAddress else { return true }
    let range = NSRange(label.startIndex..<label.endIndex, in: label)
    return emailAddress.firstMatch(in: label, options: [], range: range) != nil
  }

  public static func snapshotURL(inContainer containerURL: URL) -> URL {
    containerURL
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Caches", isDirectory: true)
      .appendingPathComponent(fileName, isDirectory: false)
  }

  /// Decodes version 1 only, and drops any personal label that looks like an
  /// email address even if one was written, so the widget never draws one.
  public static func decode(_ data: Data) -> UsageWidgetSnapshotV1? {
    guard let decoded = try? JSONDecoder().decode(UsageWidgetSnapshotV1.self, from: data),
      decoded.version == 1
    else { return nil }
    return UsageWidgetSnapshotV1(
      version: 1,
      updatedAt: decoded.updatedAt,
      computers: decoded.computers.map { computer in
        UsageWidgetComputerV1(
          label: looksLikeEmailAddress(computer.label) ? OutsideWords.text("Your computer") : computer.label,
          accounts: computer.accounts.map { account in
            UsageWidgetAccountV1(
              provider: account.provider,
              label: account.label.flatMap { looksLikeEmailAddress($0) ? nil : $0 },
              windows: account.windows
            )
          }
        )
      }
    )
  }

  public static func load(
    fromContainer containerURL: URL? = WidgetSnapshotStore.appGroupContainerURL()
  ) -> UsageWidgetSnapshotV1? {
    guard let containerURL,
      let data = try? Data(contentsOf: snapshotURL(inContainer: containerURL))
    else { return nil }
    return decode(data)
  }

  /// Writes the snapshot under `Library/Caches/` and sets
  /// `isExcludedFromBackup = true` on every write after the atomic rename.
  /// Writes what `decode` would read back, so a label the guard drops never
  /// reaches the disk either.
  @discardableResult
  public static func save(
    _ data: Data,
    toContainer containerURL: URL? = WidgetSnapshotStore.appGroupContainerURL()
  ) -> Bool {
    guard let containerURL, let snapshot = decode(data) else { return false }
    let url = snapshotURL(inContainer: containerURL)
    let directory = url.deletingLastPathComponent()
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var directoryValues = URLResourceValues()
      directoryValues.isExcludedFromBackup = true
      var mutableDirectory = directory
      try? mutableDirectory.setResourceValues(directoryValues)

      try JSONEncoder().encode(snapshot).write(to: url, options: .atomic)

      var fileValues = URLResourceValues()
      fileValues.isExcludedFromBackup = true
      var mutableFile = url
      try mutableFile.setResourceValues(fileValues)
      return true
    } catch {
      return false
    }
  }

  /// Deletes the snapshot. A file that is already gone counts as deleted.
  @discardableResult
  public static func remove(
    fromContainer containerURL: URL? = WidgetSnapshotStore.appGroupContainerURL()
  ) -> Bool {
    guard let containerURL else { return false }
    let url = snapshotURL(inContainer: containerURL)
    guard FileManager.default.fileExists(atPath: url.path) else { return true }
    do {
      try FileManager.default.removeItem(at: url)
      return true
    } catch {
      return false
    }
  }

  /// Lock Screen families share just the fullest current window. Keep both
  /// account and computer names out of this projection, including VoiceOver.
  public static func lockScreenUsage(_ snapshot: UsageWidgetSnapshotV1, now: Date)
    -> (provider: String, window: UsageWidgetWindowV1)?
  {
    snapshot.computers.flatMap { $0.accounts }
      .flatMap { account in
        currentWindows(account.windows, now: now).map { (provider: account.provider, window: $0) }
      }
      .max { $0.window.fraction < $1.window.fraction }
  }

  /// The windows still worth drawing at `now`: one whose reset has passed
  /// carries a figure from before the reset.
  public static func currentWindows(_ windows: [UsageWidgetWindowV1], now: Date)
    -> [UsageWidgetWindowV1]
  {
    windows.filter { window in
      guard let resetsAt = window.resetsAt,
        let reset = WidgetSnapshotStore.parseISO(resetsAt)
      else { return true }
      return reset > now
    }
  }
}
