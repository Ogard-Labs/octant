// Shared widget snapshot model and App Group cache store.
//
// Imported by the app's push module, the keyless notification service
// extension, and the WidgetKit extension. Imports Foundation only: no network,
// no Keychain, no credentials.
//
// Storage contract: snapshots live strictly under the shared status App Group's
// `Library/Caches/` directory (never UserDefaults), and `isExcludedFromBackup`
// is set to `true` on every write after atomic rename so device backups never
// carry widget data.

import Foundation

public struct WidgetCountsV1: Codable, Equatable, Hashable {
  public let needsYou: Int
  public let failed: Int
  public let working: Int
  public let done: Int

  public init(needsYou: Int, failed: Int, working: Int, done: Int) {
    self.needsYou = needsYou
    self.failed = failed
    self.working = working
    self.done = done
  }
}

public struct WidgetRowV1: Codable, Equatable, Hashable {
  public let hostId: String
  public let threadId: String
  public let mode: String
  public let status: String
  public let title: String?
  public let projectName: String?
  public let computerName: String
  public let updatedAt: String

  public init(
    hostId: String,
    threadId: String,
    mode: String,
    status: String,
    title: String?,
    projectName: String?,
    computerName: String,
    updatedAt: String
  ) {
    self.hostId = hostId
    self.threadId = threadId
    self.mode = mode
    self.status = status
    self.title = title
    self.projectName = projectName
    self.computerName = computerName
    self.updatedAt = updatedAt
  }

  public var deepLinkURL: URL? {
    URL(string: "octant://hosts/\(hostId)/threads/\(mode)/\(threadId)")
  }

  var visibleProject: String? { title == nil ? nil : projectName }

  /// An open thread at rest. It fills a place no active thread needs, counts
  /// as nothing and never goes out of date.
  var resting: Bool { status == "recent" }
}

public struct WidgetHostSnapshotV1: Codable, Equatable, Hashable {
  public let hostId: String
  public let computerName: String
  public let counts: WidgetCountsV1
  public let rows: [WidgetRowV1]
  /// Open threads were left out because their names stay on the phone.
  public let namesHidden: Bool?
  public let updatedAt: String
  public let staleAt: String

  public init(
    hostId: String,
    computerName: String,
    counts: WidgetCountsV1,
    rows: [WidgetRowV1],
    updatedAt: String,
    staleAt: String,
    namesHidden: Bool? = nil
  ) {
    self.namesHidden = namesHidden
    self.hostId = hostId
    self.computerName = computerName
    self.counts = counts
    self.rows = rows
    self.updatedAt = updatedAt
    self.staleAt = staleAt
  }
}

public struct WidgetFilterV1: Codable, Equatable, Hashable {
  public let id: String
  public let name: String?
  public let host: WidgetHostSnapshotV1
}

public struct WidgetCollectionV1: Codable, Equatable, Hashable {
  public let id: String
  public let name: String?
  public let hosts: [WidgetHostSnapshotV1]

  // Check the whole collection before caching it. Otherwise an unrelated
  // alert could bring a missing computer back and revive its old rows.
  fileprivate static func eligible(
    _ collections: [Self], among computers: [WidgetHostSnapshotV1]
  ) -> [Self] {
    let byID = Dictionary(grouping: collections, by: \.id)
    let paired = Dictionary(grouping: computers, by: \.hostId)
    return collections.filter { collection in
      guard collection.id.hasPrefix("collection:"),
        UUID(uuidString: String(collection.id.dropFirst("collection:".count))) != nil,
        byID[collection.id]?.count == 1, !collection.hosts.isEmpty,
        Set(collection.hosts.map(\.hostId)).count == collection.hosts.count
      else { return false }
      return collection.hosts.allSatisfy { host in
        paired[host.hostId]?.count == 1 &&
          paired[host.hostId]?.first?.computerName == host.computerName &&
          host.rows.allSatisfy { $0.hostId == host.hostId && $0.computerName == host.computerName }
      }
    }
  }
}

public struct WidgetSnapshotV1: Codable, Equatable, Hashable {
  public let version: Int
  public let hosts: [WidgetHostSnapshotV1]
  public let updatedAt: String
  public let staleAt: String
  public let arrangement: String?
  public let focusRestricted: Bool?
  public let filters: [WidgetFilterV1]?
  public let collections: [WidgetCollectionV1]?

  public init(
    version: Int = 1,
    hosts: [WidgetHostSnapshotV1],
    updatedAt: String,
    staleAt: String,
    arrangement: String? = nil,
    focusRestricted: Bool? = nil,
    filters: [WidgetFilterV1]? = nil,
    collections: [WidgetCollectionV1]? = nil
  ) {
    self.version = version
    self.hosts = hosts
    self.updatedAt = updatedAt
    self.staleAt = staleAt
    self.arrangement = arrangement
    self.focusRestricted = focusRestricted
    self.filters = filters
    self.collections = collections.map { WidgetCollectionV1.eligible($0, among: hosts) }
  }

  public init(from decoder: Decoder) throws {
    let fields = try decoder.container(keyedBy: CodingKeys.self)
    self.init(
      version: try fields.decode(Int.self, forKey: .version),
      hosts: try fields.decode([WidgetHostSnapshotV1].self, forKey: .hosts),
      updatedAt: try fields.decode(String.self, forKey: .updatedAt),
      staleAt: try fields.decode(String.self, forKey: .staleAt),
      arrangement: try fields.decodeIfPresent(String.self, forKey: .arrangement),
      focusRestricted: try fields.decodeIfPresent(Bool.self, forKey: .focusRestricted),
      filters: try fields.decodeIfPresent([WidgetFilterV1].self, forKey: .filters),
      collections: try? fields.decode([WidgetCollectionV1].self, forKey: .collections)
    )
  }

  var orderedRows: [(row: WidgetRowV1, staleAt: String)] {
    hosts.flatMap { host in host.rows.map { (row: $0, staleAt: host.staleAt) } }
      .sorted { WidgetSnapshotStore.precedes($0.row, $1.row, arrangement: arrangement) }
  }

  func staleDeadlines(after now: Date) -> [Date] {
    let deadlines = hosts.compactMap { WidgetSnapshotStore.parseISO($0.staleAt) }
    return Set(deadlines.filter { $0 > now }).sorted()
  }

  /// The deadlines, and each midnight of the coming week, since a resting
  /// thread and an old reading show the day they are from.
  func redrawDates(after now: Date, calendar: Calendar = .current) -> [Date] {
    let deadlines = staleDeadlines(after: now)
    guard !hosts.isEmpty else { return [] }
    let today = calendar.startOfDay(for: now)
    let midnights = (1...7).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }
    return Set(deadlines + midnights).sorted()
  }

  /// Every computer was heard from recently enough to say how it stands now.
  func isCurrent(at now: Date) -> Bool {
    !hosts.isEmpty && hosts.allSatisfy { host in
      WidgetSnapshotStore.parseISO(host.staleAt).map { $0 > now } ?? false
    }
  }

  /// What a widget with nothing to report says: that all is done only while
  /// that is known, then how old the answer is, and nothing before the first.
  func quietText(
    at now: Date, calendar: Calendar = .current, locale: Locale = OutsideWords.locale
  ) -> String? {
    if isCurrent(at: now) { return OutsideWords.text("All caught up") }
    guard let oldest = hosts.map(\.updatedAt).min() else { return nil }
    let time = WidgetSnapshotStore.restingLabel(
      updatedAt: oldest, now: now, calendar: calendar, locale: locale)
    return time.isEmpty ? nil : OutsideWords.text("Updated {0}", time)
  }

  /// Nothing to list, only because the person keeps thread names off widgets.
  var hidesEveryName: Bool {
    hosts.allSatisfy(\.rows.isEmpty) && hosts.contains { $0.namesHidden == true }
  }
}

// WidgetKit persists only the choice ID. Resolve the label, rows and deadlines
// together from the latest checked snapshot, including after a privacy change.
struct WidgetActivityView {
  static let allID = "all"
  let id: String
  let title: String
  let subtitle: String?
  let snapshot: WidgetSnapshotV1?

  var unavailable: Bool { id != Self.allID && snapshot == nil }

  // Only unfiltered, single-target widgets open the leading thread. The
  // "saved:" namespace belongs to WidgetKit, not the phone's snapshot.
  func openURL(firstRow: WidgetRowV1? = nil) -> URL? {
    if snapshot?.hidesEveryName == true { return URL(string: "octant://notifications") }
    if id == Self.allID { return firstRow?.deepLinkURL ?? URL(string: "octant://threads") }
    guard !unavailable else { return nil }
    let choice = id.hasPrefix("saved:") ? String(id.dropFirst("saved:".count)) : id
    let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
    guard let encoded = choice.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
    return URL(string: "octant://threads/view/\(encoded)")
  }

  static func options(in snapshot: WidgetSnapshotV1?) -> [Self] {
    var views = [Self(id: allID, title: OutsideWords.text("All threads"), subtitle: nil, snapshot: snapshot)]
    guard let snapshot else { return views }
    let filters = snapshot.filters ?? []
    let byID = Dictionary(grouping: filters, by: \.id)
    let hosts = Set(snapshot.hosts.map(\.hostId))
    var numbers: [String: Int] = [:]
    for filter in filters {
      let host = filter.host
      guard !filter.id.isEmpty, byID[filter.id]?.count == 1, hosts.contains(host.hostId),
        host.rows.allSatisfy({ $0.hostId == host.hostId })
      else { continue }
      let number = numbers[host.hostId, default: 0] + 1
      numbers[host.hostId] = number
      views.append(Self(
        id: "saved:\(filter.id)",
        title: filter.name ?? "\(host.computerName) · \(OutsideWords.text("View {0}", number))",
        subtitle: filter.name == nil ? nil : host.computerName,
        snapshot: WidgetSnapshotV1(
          hosts: [host], updatedAt: host.updatedAt, staleAt: host.staleAt,
          arrangement: snapshot.arrangement
        )
      ))
    }
    for (index, collection) in (snapshot.collections ?? []).enumerated() {
      guard let updatedAt = collection.hosts.map(\.updatedAt).min(),
        let staleAt = collection.hosts.map(\.staleAt).min()
      else { continue }
      views.append(Self(
        id: collection.id,
        title: collection.name ?? OutsideWords.text("Collection {0}", index + 1),
        subtitle: nil,
        snapshot: WidgetSnapshotV1(
          hosts: collection.hosts, updatedAt: updatedAt, staleAt: staleAt,
          arrangement: snapshot.arrangement
        )
      ))
    }
    return views
  }

  static func resolve(_ selection: String?, in snapshot: WidgetSnapshotV1?) -> Self {
    // Only a widget with no selection defaults to all threads.
    let id = selection ?? allID
    return options(in: snapshot).first { $0.id == id }
      ?? Self(id: id, title: OutsideWords.text("View unavailable"), subtitle: nil, snapshot: nil)
  }
}

public enum WidgetSnapshotStore {
  public static let suiteInfoKey = "OctantStatusAppGroup"
  public static let fileName = "octant-widget-snapshot.json"
  public static let staleIntervalSeconds: TimeInterval = 10 * 60
  public static let maxRowsPerHost = 6

  static let statusPriority: [String: Int] = [
    "approval-needed": 0,
    "needs-input": 1,
    "failed": 2,
    "working": 3,
    "done": 4,
    "recent": 5,
  ]

  // A checked alert can change which five rows fit on a computer. Use the
  // same order before that cut as when combining all the computers.
  fileprivate static func precedes(
    _ left: WidgetRowV1, _ right: WidgetRowV1, arrangement: String?
  ) -> Bool {
    let lp = statusPriority[left.status] ?? 99
    let rp = statusPriority[right.status] ?? 99
    if min(lp, rp) < 3 || left.resting != right.resting || arrangement != "projects" {
      if lp != rp { return lp < rp }
    } else {
      let order = (left.visibleProject ?? left.computerName)
        .localizedCaseInsensitiveCompare(right.visibleProject ?? right.computerName)
      if order != .orderedSame { return order == .orderedAscending }
    }
    return left.updatedAt > right.updatedAt
  }

  public static func appGroupContainerURL() -> URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: suiteInfoKey) as? String,
      !group.isEmpty
    else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
  }

  public static func snapshotURL(inContainer containerURL: URL) -> URL {
    containerURL
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Caches", isDirectory: true)
      .appendingPathComponent(fileName, isDirectory: false)
  }

  public static func load(fromContainer containerURL: URL? = appGroupContainerURL()) -> WidgetSnapshotV1? {
    guard let containerURL else { return nil }
    return read(at: snapshotURL(inContainer: containerURL))
  }

  private static func read(at url: URL) -> WidgetSnapshotV1? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    guard let decoded = try? JSONDecoder().decode(WidgetSnapshotV1.self, from: data),
      decoded.version == 1
    else { return nil }
    return decoded
  }

  /// Writes the snapshot under `Library/Caches/` and sets
  /// `isExcludedFromBackup = true` on every write after the atomic rename.
  @discardableResult
  public static func save(
    _ snapshot: WidgetSnapshotV1,
    toContainer containerURL: URL? = appGroupContainerURL()
  ) -> Bool {
    update(in: containerURL) { _ in snapshot }
  }

  // The app and notification service can both write the cache. Atomic rename
  // alone lets an overlapping alert or removal restore a revoked computer.
  private static func update(
    in containerURL: URL?, _ next: (URL) -> WidgetSnapshotV1?
  ) -> Bool {
    guard let containerURL else { return false }
    let url = snapshotURL(inContainer: containerURL)
    let directory = url.deletingLastPathComponent()
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var dirValues = URLResourceValues()
      dirValues.isExcludedFromBackup = true
      var mutableDirectory = directory
      try? mutableDirectory.setResourceValues(dirValues)
    } catch {
      return false
    }

    var error: NSError?
    var saved = false
    NSFileCoordinator().coordinate(writingItemAt: url, options: [], error: &error) { file in
      guard let snapshot = next(file) else {
        saved = true
        return
      }
      do {
        let data = try JSONEncoder().encode(snapshot)
        try data.write(to: file, options: .atomic)
        var fileValues = URLResourceValues()
        fileValues.isExcludedFromBackup = true
        var mutableFile = file
        try mutableFile.setResourceValues(fileValues)
        saved = true
      } catch {
        saved = false
      }
    }
    return error == nil && saved
  }

  @discardableResult
  public static func removeHost(
    _ hostId: String,
    inContainer containerURL: URL? = appGroupContainerURL(),
    now: Date = Date()
  ) -> Bool {
    update(in: containerURL) { file in
      guard let current = read(at: file) else { return nil }
      return WidgetSnapshotV1(
        hosts: current.hosts.filter { $0.hostId != hostId },
        updatedAt: isoString(now),
        staleAt: isoString(now.addingTimeInterval(staleIntervalSeconds)),
        arrangement: current.arrangement,
        focusRestricted: current.focusRestricted,
        filters: current.filters?.filter { $0.host.hostId != hostId },
        collections: current.collections
      )
    }
  }

  /// Updates the cached widget snapshot on arrival of a checked direct v2 push
  /// alert for a non-forgotten host, preserving `isExcludedFromBackup = true`.
  @discardableResult
  public static func applyAlert(
    hostId: String,
    kind: String,
    threadId: String?,
    mode: String?,
    title: String,
    body: String,
    occurredAt: Date = Date(),
    inContainer containerURL: URL? = appGroupContainerURL()
  ) -> Bool {
    guard let containerURL, let threadId, let mode else { return false }
    let status: String
    switch kind {
    case "approval-needed": status = "approval-needed"
    case "waiting": status = "needs-input"
    case "failure": status = "failed"
    case "completion": status = "done"
    default: return false
    }

    let isoNow = isoString(occurredAt)
    let isoStale = isoString(occurredAt.addingTimeInterval(staleIntervalSeconds))
    return update(in: containerURL) { file in
      let current = read(at: file)
      // An alert lacks the checked Project and active-shelf facts needed
      // to add a row to a restricted Focus or refresh its deadline.
      guard current?.focusRestricted != true else { return nil }
      let existingHost = current?.hosts.first(where: { $0.hostId == hostId })
      let computerName = existingHost?.computerName ?? extractComputerName(from: body)

      // Extract optional thread title only if the checked alert carried one
      // after `": "`; when "Show thread names" is off, no title is present.
      let extractedTitle = extractCheckedTitle(from: title)

      let newRow = WidgetRowV1(
        hostId: hostId,
        threadId: threadId,
        mode: mode,
        status: status,
        title: extractedTitle,
        projectName: nil,
        computerName: computerName,
        updatedAt: isoNow
      )

      var hostRows = (existingHost?.rows ?? []).filter { $0.threadId != threadId }
      hostRows.append(newRow)
      hostRows.sort { precedes($0, $1, arrangement: current?.arrangement) }
      if hostRows.count > maxRowsPerHost {
        hostRows = Array(hostRows.prefix(maxRowsPerHost))
      }

      let counts = computeCounts(rows: hostRows)
      let updatedHost = WidgetHostSnapshotV1(
        hostId: hostId,
        computerName: computerName,
        counts: counts,
        rows: hostRows,
        updatedAt: isoNow,
        staleAt: isoStale,
        namesHidden: existingHost?.namesHidden
      )

      var hosts = (current?.hosts ?? []).filter { $0.hostId != hostId }
      hosts.append(updatedHost)
      return WidgetSnapshotV1(
        version: 1,
        hosts: hosts,
        updatedAt: isoNow,
        staleAt: isoStale,
        arrangement: current?.arrangement,
        focusRestricted: current?.focusRestricted,
        // Alerts carry no checked Project membership or complete view counts.
        // Only a refresh from the phone can replace these rows and deadlines.
        filters: current?.filters,
        collections: current?.collections
      )
    }
  }

  /// Unfinished rows (`working`, `needs-input`, `approval-needed`) read
  /// "Out of date" once `now` reaches or passes `staleAt`.
  public static func isRowOutOfDate(status: String, staleAt: String, now: Date) -> Bool {
    if status == "done" || status == "failed" || status == "recent" { return false }
    guard let deadline = parseISO(staleAt) else { return true }
    return now >= deadline
  }

  public static func statusLabel(for status: String, staleAt: String, now: Date) -> String {
    if isRowOutOfDate(status: status, staleAt: staleAt, now: now) {
      return OutsideWords.text("Out of date")
    }
    switch status {
    case "approval-needed": return OutsideWords.text("Approval needed")
    case "needs-input": return OutsideWords.text("Needs input")
    case "failed": return OutsideWords.text("Failed")
    case "working": return OutsideWords.text("Working")
    case "done": return OutsideWords.text("Done")
    default: return OutsideWords.text("Update")
    }
  }

  /// When a resting thread last moved: the time today, the weekday within the
  /// week, otherwise the date.
  static func restingLabel(
    updatedAt: String, now: Date, calendar: Calendar = .current,
    locale: Locale = OutsideWords.locale
  ) -> String {
    guard let moved = parseISO(updatedAt) else { return "" }
    let days = calendar.dateComponents(
      [.day], from: calendar.startOfDay(for: moved), to: calendar.startOfDay(for: now)
    ).day ?? 0
    let formatter = DateFormatter()
    formatter.calendar = calendar
    formatter.timeZone = calendar.timeZone
    formatter.locale = locale
    switch days {
    case ...0: formatter.setLocalizedDateFormatFromTemplate("jmm")
    case 1..<7: formatter.setLocalizedDateFormatFromTemplate("EEE")
    default: formatter.setLocalizedDateFormatFromTemplate("dMMM")
    }
    return formatter.string(from: moved)
  }

  public static func parseISO(_ text: String) -> Date? {
    let withFrac = ISO8601DateFormatter()
    withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let parsed = withFrac.date(from: text) { return parsed }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    return plain.date(from: text)
  }

  public static func isoString(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: date)
  }

  private static func computeCounts(rows: [WidgetRowV1]) -> WidgetCountsV1 {
    var needsYou = 0
    var failed = 0
    var working = 0
    var done = 0
    for row in rows {
      switch row.status {
      case "approval-needed", "needs-input": needsYou += 1
      case "failed": failed += 1
      case "working": working += 1
      case "recent": break
      default: done += 1
      }
    }
    return WidgetCountsV1(needsYou: needsYou, failed: failed, working: working, done: done)
  }

  private static func extractComputerName(from body: String) -> String {
    if let range = body.range(of: "On ") {
      let candidate = String(body[range.upperBound...]).trimmingCharacters(in: .whitespaces)
      if !candidate.isEmpty { return candidate }
    }
    return OutsideWords.text("Your computer")
  }

  private static func extractCheckedTitle(from alertTitle: String) -> String? {
    guard let range = alertTitle.range(of: ": ") else { return nil }
    let candidate = String(alertTitle[range.upperBound...]).trimmingCharacters(in: .whitespaces)
    return candidate.isEmpty ? nil : candidate
  }
}
