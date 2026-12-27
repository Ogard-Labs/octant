// WidgetKit extension providing:
// 1. Agent Activity widget (Home Screen small, medium & large, Lock Screen
//    rectangular, circular & inline) reading checked snapshots from App Group
//    `Library/Caches/` (backup-excluded). Open threads at rest fill the rows
//    that no active thread needs.
// 2. Agent Activity Live Activity (Lock Screen banner + Dynamic Island compact,
//    minimal, and expanded views), one activity per computer. The compact
//    Island carries the Octant mark and one state; the banner and the expanded
//    Island carry the rows.
//
// Awareness only: zero approve, deny, send, or mutating actions. Tapping opens
// the thread, selected view or Inbox behind the ordinary unlock gate.

import AppIntents
import Foundation
import SwiftUI
import WidgetKit

#if canImport(ActivityKit)
  import ActivityKit
#endif

private struct AgentActivityEntry: TimelineEntry {
  let date: Date
  let view: WidgetActivityView

  static func current(_ id: String?) -> Self {
    Self(date: Date(), view: .resolve(id, in: WidgetSnapshotStore.load()))
  }

  static func timeline(_ id: String?) -> Timeline<Self> {
    let entry = current(id)
    // An alert can refresh one computer without moving the others' deadlines.
    let redraws = entry.view.snapshot?.redrawDates(after: entry.date) ?? []
    return Timeline(
      entries: [entry] + redraws.map { Self(date: $0, view: entry.view) },
      policy: .never
    )
  }

  static var placeholder: Self {
    Self(date: Date(), view: .resolve(WidgetActivityView.allID, in: nil))
  }
}

private struct AgentActivityTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> AgentActivityEntry {
    .placeholder
  }

  func getSnapshot(in context: Context, completion: @escaping (AgentActivityEntry) -> Void) {
    completion(.current(WidgetActivityView.allID))
  }

  func getTimeline(
    in context: Context,
    completion: @escaping (Timeline<AgentActivityEntry>) -> Void
  ) {
    completion(AgentActivityEntry.timeline(WidgetActivityView.allID))
  }
}

@available(iOS 17.0, *)
struct AgentActivityOption: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Thread view"
  static let defaultQuery = AgentActivityOptions()
  let id: String
  let title: String
  let subtitle: String?

  init(_ view: WidgetActivityView) {
    id = view.id
    title = view.title
    subtitle = view.subtitle
  }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: subtitle.map { "\($0)" })
  }
}

@available(iOS 17.0, *)
struct AgentActivityOptions: EntityQuery {
  func suggestedEntities() async throws -> [AgentActivityOption] {
    WidgetActivityView.options(in: WidgetSnapshotStore.load()).map(AgentActivityOption.init)
  }

  func entities(for identifiers: [String]) async throws -> [AgentActivityOption] {
    let snapshot = WidgetSnapshotStore.load()
    // Preserve a missing ID as unavailable. Dropping it could reset a widget
    // to the unfiltered default when the system restores its configuration.
    return identifiers.map { AgentActivityOption(.resolve($0, in: snapshot)) }
  }

  func defaultResult() async -> AgentActivityOption? {
    AgentActivityOption(.resolve(WidgetActivityView.allID, in: nil))
  }
}

@available(iOS 17.0, *)
struct AgentActivityConfiguration: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Agent Activity"
  @Parameter(title: "View") var view: AgentActivityOption?
}

@available(iOS 17.0, *)
private struct ConfiguredActivityProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> AgentActivityEntry { .placeholder }

  func snapshot(
    for configuration: AgentActivityConfiguration, in context: Context
  ) async -> AgentActivityEntry {
    .current(configuration.view?.id)
  }

  func timeline(
    for configuration: AgentActivityConfiguration, in context: Context
  ) async -> Timeline<AgentActivityEntry> {
    AgentActivityEntry.timeline(configuration.view?.id)
  }
}

private struct WidgetSummary {
  var needsYou = 0
  var failed = 0
  var working = 0
  var done = 0
  var outOfDate = 0
  /// Said when nothing is counted.
  let quiet: String?
  let quietSymbol: String

  init(_ entry: AgentActivityEntry) {
    let snapshot = entry.view.snapshot
    quiet = snapshot?.quietText(at: entry.date)
    quietSymbol = snapshot?.isCurrent(at: entry.date) == true ? "checkmark.circle" : "clock"
    for host in entry.view.snapshot?.hosts ?? [] {
      if let deadline = WidgetSnapshotStore.parseISO(host.staleAt), entry.date < deadline {
        needsYou += host.counts.needsYou
        working += host.counts.working
      } else {
        outOfDate += host.counts.needsYou + host.counts.working
      }
      failed += host.counts.failed
      done += host.counts.done
    }
  }

  func text(limit: Int = .max) -> String {
    var parts: [String] = []
    if needsYou > 0 { parts.append(OutsideWords.text("{0} waiting", needsYou)) }
    if failed > 0 { parts.append(OutsideWords.text("{0} failed", failed)) }
    if working > 0 { parts.append(OutsideWords.text("{0} working", working)) }
    if outOfDate > 0 { parts.append(OutsideWords.text("{0} out of date", outOfDate)) }
    if done > 0 { parts.append(OutsideWords.text("{0} done", done)) }
    return parts.isEmpty ? quiet ?? "" : parts.prefix(limit).joined(separator: " · ")
  }
}

/// The one state a circular or inline widget has room for: the most pressing.
private struct WidgetHeadline {
  let status: String
  let count: Int

  init?(_ counts: WidgetSummary) {
    let states = [
      ("needs-input", counts.needsYou), ("failed", counts.failed),
      ("working", counts.working), ("stale", counts.outOfDate), ("done", counts.done),
    ]
    guard let first = states.first(where: { $0.1 > 0 }) else { return nil }
    (status, count) = first
  }

  var symbol: String { statusSymbol(for: status, outOfDate: status == "stale") }
}

private func statusSymbol(for status: String, outOfDate: Bool) -> String {
  if outOfDate { return "clock.badge.exclamationmark" }
  switch status {
  case "approval-needed": return "hand.raised.fill"
  case "needs-input": return "questionmark.circle.fill"
  case "failed": return "exclamationmark.triangle.fill"
  case "working": return "bolt.fill"
  case "done": return "checkmark.circle.fill"
  default: return "circle.fill"
  }
}

private extension View {
  @ViewBuilder
  func octantWidgetContainerBackground() -> some View {
    if #available(iOS 17.0, *) {
      self.containerBackground(.fill.tertiary, for: .widget)
    } else {
      self.padding()
    }
  }
}

private struct AgentActivityWidgetView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.dynamicTypeSize) private var textSize
  let entry: AgentActivityEntry

  var body: some View {
    let rows = entry.view.snapshot?.orderedRows ?? []
    let counts = WidgetSummary(entry)
    // Circular and inline show counts, so they open a thread only when one
    // stands behind them.
    let countsOnly = family == .accessoryCircular || family == .accessoryInline
    let singleLink = family == .systemSmall || family == .accessoryRectangular || countsOnly
    let target = rows.first.flatMap { countsOnly && $0.row.resting ? nil : $0.row }

    Group {
      if entry.view.unavailable {
        if countsOnly {
          Image(systemName: "questionmark.folder")
            .accessibilityLabel(OutsideWords.text("View unavailable"))
        } else {
          VStack(alignment: .leading, spacing: 3) {
            Text(OutsideWords.text("View unavailable"))
              .font(.caption.weight(.semibold))
            Text(OutsideWords.text("Edit this widget to choose another view."))
              .font(.caption2)
              .foregroundStyle(.secondary)
          }
        }
      } else {
        switch family {
        case .accessoryRectangular:
          lockScreenRectangularView(rows: rows, counts: counts)
        case .accessoryCircular:
          lockScreenCircularView(counts: counts)
        case .accessoryInline:
          let headline = WidgetHeadline(counts)
          Label(
            headline == nil ? spoken(counts, separator: " · ") : counts.text(limit: 2),
            systemImage: headline?.symbol ?? counts.quietSymbol
          )
        case .systemSmall:
          smallView(rows: rows, counts: counts)
        default:
          threadList(rows: rows, counts: counts)
        }
      }
    }
    .widgetURL(entry.view.openURL(firstRow: singleLink ? target : nil))
    .octantWidgetContainerBackground()
  }

  private func spoken(_ counts: WidgetSummary, separator: String = ", ") -> String {
    ["Octant", counts.text()].filter { !$0.isEmpty }.joined(separator: separator)
  }

  private var savedTitle: String? {
    entry.view.id == WidgetActivityView.allID ? nil : entry.view.title
  }

  /// A resting thread reads when it last moved, every other one its state.
  private func label(for item: (row: WidgetRowV1, staleAt: String)) -> String {
    item.row.resting
      ? WidgetSnapshotStore.restingLabel(updatedAt: item.row.updatedAt, now: entry.date)
      : WidgetSnapshotStore.statusLabel(
        for: item.row.status, staleAt: item.staleAt, now: entry.date)
  }

  /// What an empty widget says, and what a tap on it does about it.
  private var emptyText: String {
    if entry.view.snapshot?.hidesEveryName == true {
      return OutsideWords.text("Thread names are hidden here. Tap to change that.")
    }
    if entry.view.snapshot?.hosts.isEmpty != false && savedTitle == nil {
      return OutsideWords.text("Open Octant to load your threads.")
    }
    return savedTitle == nil ? OutsideWords.text("No open threads") : OutsideWords.text("No open threads in this view")
  }

  private func lockScreenCircularView(counts: WidgetSummary) -> some View {
    ZStack {
      AccessoryWidgetBackground()
      if let headline = WidgetHeadline(counts) {
        VStack(spacing: 0) {
          Image(systemName: headline.symbol).font(.caption)
          Text("\(headline.count)")
            .font(.headline)
            .monospacedDigit()
            .minimumScaleFactor(0.6)
        }
      } else {
        OctantMark().fill(Color.primary).padding(12)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(spoken(counts))
  }

  @ViewBuilder
  private func lockScreenRectangularView(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetSummary
  ) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(savedTitle ?? "Octant")
        .font(.caption2.weight(.semibold))
        .lineLimit(1)
        .truncationMode(.middle)
      if let top = rows.first {
        let label = self.label(for: top)
        Text(top.row.title ?? label)
          .font(.caption.weight(.medium))
          .lineLimit(1)
        Text("\(label) · \(top.row.computerName)")
          .font(.caption2)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      } else {
        Text(emptyText)
          .font(.caption2)
          .foregroundStyle(.secondary)
          .lineLimit(2)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder
  private func smallView(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetSummary
  ) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(savedTitle ?? "Octant")
          .font(.caption.weight(.semibold))
          .lineLimit(1)
          .minimumScaleFactor(0.85)
          .truncationMode(.middle)
        Spacer(minLength: 0)
        if savedTitle == nil && counts.needsYou > 0 {
          Text(OutsideWords.text("{0} waiting", counts.needsYou))
            .font(.caption2.weight(.medium))
            .foregroundStyle(.orange)
        } else if savedTitle == nil && counts.working > 0 {
          Text(OutsideWords.text("{0} working", counts.working))
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
      }
      if rows.isEmpty {
        Spacer()
        Text(emptyText)
          .font(.caption)
          .foregroundStyle(.secondary)
        Spacer()
      } else {
        ForEach(Array(rows.prefix(3).enumerated()), id: \.offset) { _, item in
          let outOfDate = WidgetSnapshotStore.isRowOutOfDate(
            status: item.row.status,
            staleAt: item.staleAt,
            now: entry.date
          )
          let label = self.label(for: item)
          VStack(alignment: .leading, spacing: 1) {
            Text(item.row.title ?? label)
              .font(.caption.weight(.medium))
              .lineLimit(1)
            Text(item.row.title == nil ? item.row.computerName : "\(label) · \(item.row.computerName)")
              .font(.caption2)
              .foregroundStyle(outOfDate ? .orange : .secondary)
              .lineLimit(1)
          }
        }
        Spacer(minLength: 0)
      }
    }
  }

  private var rowLimit: Int {
    if textSize >= .accessibility3 { return family == .systemLarge ? 2 : 1 }
    if textSize.isAccessibilitySize { return family == .systemLarge ? 3 : 1 }
    if textSize >= .xxLarge { return family == .systemLarge ? 5 : 2 }
    return family == .systemLarge ? 6 : 3
  }

  @ViewBuilder
  private func threadList(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetSummary
  ) -> some View {
    let large = family == .systemLarge
    VStack(alignment: .leading, spacing: 0) {
      if large || textSize < .accessibility3 {
        HStack {
          if let savedTitle {
            Label(savedTitle, systemImage: "line.3.horizontal.decrease.circle")
              .truncationMode(.middle)
          } else {
            switch entry.view.snapshot?.arrangement {
            case "projects": Label(OutsideWords.text("Projects"), systemImage: "folder")
            default: Label(OutsideWords.text("Threads"), systemImage: "list.bullet")
            }
          }
          Spacer(minLength: 4)
          ViewThatFits(in: .horizontal) {
            Text(counts.text())
            Text(counts.text(limit: 2))
            Text(counts.text(limit: 1))
            Text("")
          }
          .font(large ? .caption : .caption2)
          .foregroundStyle(.secondary)
          .accessibilityLabel(counts.text())
          .layoutPriority(-1)
        }
        .font(large ? .headline : .subheadline.weight(.semibold))
        .lineLimit(1)
        .padding(.bottom, large ? 8 : 4)
      }
      if rows.isEmpty {
        Spacer()
        Text(emptyText)
          .font(.caption)
          .foregroundStyle(.secondary)
        Spacer()
      } else {
        ForEach(Array(rows.prefix(rowLimit).enumerated()), id: \.offset) { index, item in
          if large && index > 0 { Divider() }
          if let url = item.row.deepLinkURL {
            Link(destination: url) {
              threadRow(item.row, staleAt: item.staleAt, large: large)
            }
            .buttonStyle(.plain)
          } else {
            threadRow(item.row, staleAt: item.staleAt, large: large)
          }
        }
        Spacer(minLength: 0)
      }
    }
  }

  private func threadRow(_ row: WidgetRowV1, staleAt: String, large: Bool) -> some View {
    let stale = WidgetSnapshotStore.isRowOutOfDate(
      status: row.status, staleAt: staleAt, now: entry.date
    )
    let label = self.label(for: (row: row, staleAt: staleAt))
    let hint = row.visibleProject.map { "\($0) · \(row.computerName)" } ?? row.computerName
    let glyph = threadGlyph(row.status, stale: stale)
    let stacked = textSize.isAccessibilitySize
    let status = Text(label)
      .font(large ? .caption.weight(.medium) : .caption2.weight(.medium))
      .foregroundStyle(.secondary)
      .minimumScaleFactor(0.7)
    return HStack(spacing: 8) {
      Image(systemName: glyph.symbol)
        .font(large ? .body : .subheadline)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .foregroundStyle(glyph.color)
        .frame(width: stacked ? nil : (large ? 20 : 16))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        Text(row.title ?? row.computerName)
          .font(large ? .subheadline.weight(.medium) : .caption.weight(.medium))
          .foregroundStyle(.primary)
        if stacked {
          status
        } else if row.title != nil {
          Text(hint)
            .font(large ? .caption : .caption2)
            .foregroundStyle(.secondary)
        }
      }
      Spacer(minLength: 0)
      if !stacked { status.layoutPriority(1) }
    }
    .lineLimit(1)
    .frame(maxWidth: .infinity, maxHeight: stacked ? .infinity : (large ? 56 : 44))
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityLabel([row.title, hint, label].compactMap { $0 }.joined(separator: ", "))
  }

  private func threadGlyph(_ status: String, stale: Bool) -> (symbol: String, color: Color) {
    if stale { return ("clock.badge.exclamationmark", .secondary) }
    switch status {
    case "approval-needed": return ("hand.raised.fill", .orange)
    case "needs-input": return ("questionmark.circle.fill", .orange)
    case "failed": return ("xmark.circle.fill", .red)
    case "working": return ("circle.dotted", .blue)
    case "done": return ("checkmark.circle.fill", .green)
    case "recent": return ("bubble.left", .secondary)
    default: return ("circle.fill", .secondary)
    }
  }
}

private extension WidgetConfiguration {
  func agentActivityPresentation() -> some WidgetConfiguration {
    configurationDisplayName(OutsideWords.text("Agent Activity"))
      .description(
        OutsideWords.text(
          "See which agents are working, waiting for you, or finished, and your latest threads."))
      .supportedFamilies([
        .systemSmall, .systemMedium, .systemLarge,
        .accessoryRectangular, .accessoryCircular, .accessoryInline,
      ])
  }
}

struct AgentActivityWidget: Widget {
  static let kind = "OctantAgentActivityWidget"

  var body: some WidgetConfiguration {
    if #available(iOS 17.0, *) {
      return AppIntentConfiguration(
        kind: Self.kind, intent: AgentActivityConfiguration.self, provider: ConfiguredActivityProvider()
      ) { entry in
        AgentActivityWidgetView(entry: entry)
      }
      .agentActivityPresentation()
    }
    return StaticConfiguration(kind: Self.kind, provider: AgentActivityTimelineProvider()) { entry in
      AgentActivityWidgetView(entry: entry)
    }
    .agentActivityPresentation()
  }
}

#if canImport(ActivityKit)
  @available(iOS 16.2, *)
  struct LiveStatusLine: View {
    @Environment(\.dynamicTypeSize) private var textSize
    let row: LiveStatusRowProps
    let staleAt: String
    let now: Date
    let isStale: Bool

    var body: some View {
      let stale = row.unfinished && (isStale || WidgetSnapshotStore.isRowOutOfDate(
        status: row.status, staleAt: staleAt, now: now))
      let progress = !stale && row.unfinished ? row.turnProgress?.label : nil
      let timer = stale ? nil : row.elapsedInterval(staleAt: staleAt, now: now)
      HStack(spacing: 5) {
        Image(systemName: statusSymbol(for: row.status, outOfDate: stale))
          .foregroundStyle(stale ? .orange : .secondary)
          .accessibilityHidden(true)
        ViewThatFits(in: .horizontal) {
          Text(label(stale: stale)).fixedSize()
          Text(shortLabel(stale: stale))
        }
          .fontWeight(.medium)
          .foregroundStyle(stale ? .orange : .primary)
          .layoutPriority(1)
        if let title = row.title, !textSize.isAccessibilitySize {
          Text(title)
            .foregroundStyle(.secondary)
            .frame(minWidth: 48, alignment: .leading)
        }
        Spacer(minLength: 0)
        if let progress, textSize < .accessibility3 {
          Text(progress)
            .monospacedDigit()
            .layoutPriority(1)
        }
        if let timer, textSize < .accessibility3, textSize < .xxLarge || progress == nil {
          Text(timerInterval: timer, countsDown: false)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
            .frame(width: 56)
            .accessibilityLabel(OutsideWords.text("Turn elapsed"))
        } else if progress == nil, !textSize.isAccessibilitySize, let project = row.projectName {
          Text(project)
            .foregroundStyle(.secondary)
        }
      }
      .font(.caption)
      .lineLimit(1)
      .minimumScaleFactor(0.8)
    }

    private func shortLabel(stale: Bool) -> String {
      if stale { return OutsideWords.text("Out of date") }
      switch row.status {
      case "approval-needed": return OutsideWords.text("Approval")
      case "needs-input": return OutsideWords.text("Input")
      default: return label(stale: stale)
      }
    }

    private func label(stale: Bool) -> String {
      if stale { return OutsideWords.text("Out of date") }
      switch row.status {
      case "approval-needed": return OutsideWords.text("Waiting for approval")
      case "needs-input": return OutsideWords.text("Waiting for input")
      default: return WidgetSnapshotStore.statusLabel(for: row.status, staleAt: staleAt, now: now)
      }
    }
  }

  @available(iOS 16.2, *)
  private struct LiveStatusRows: View {
    @Environment(\.dynamicTypeSize) private var textSize
    let activity: LiveStatusPresentation
    let now: Date

    var body: some View {
      let limit = textSize >= .accessibility3 ? 1 : textSize.isAccessibilitySize ? 2 : textSize >= .xxLarge ? 3 : 5
      VStack(alignment: .leading, spacing: 4) {
        if activity.rows.isEmpty {
          Text(OutsideWords.text("No active threads"))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        ForEach(Array(activity.rows.prefix(limit).enumerated()), id: \.offset) { _, row in
          let line = LiveStatusLine(
            row: row, staleAt: activity.props.staleAt, now: now, isStale: activity.stale
          )
          if let url = activity.url(for: row) {
            Link(destination: url) { line.contentShape(Rectangle()) }
              .buttonStyle(.plain)
          } else {
            line
          }
        }
      }
    }
  }

  /// The Octant mark, drawn from the same blade as the app's own mark (the
  /// `aperture` symbol in `apps/web/public/icons.svg`): one rounded blade
  /// turned eight times in a 100-unit box, under the mark's own slant.
  struct OctantMark: Shape {
    /// The blade's three edges, in the order the mark's path draws them.
    static let edges: [(CGPoint, CGPoint)] = [
      (CGPoint(x: -2.272, y: -20.936), CGPoint(x: 37.062, y: -21.118)),
      (CGPoint(x: 37.697, y: -22.831), CGPoint(x: 15.328, y: -42.222)),
      (CGPoint(x: 13.952, y: -42.123), CGPoint(x: -3.014, y: -22.551)),
    ]
    static let cornerRadius: CGFloat = 0.975
    static let slant = CGAffineTransform(
      a: 1.0461, b: -0.0134, c: -0.1278, d: 1.0067, tx: 50, ty: 50)

    func path(in rect: CGRect) -> Path {
      let edges = Self.edges
      // Each corner is where two edges would meet; the arc between them is
      // the rounding the mark's path spells out.
      let corners = (0..<3).map { Self.crossing(edges[$0], edges[($0 + 1) % 3]) }
      var blade = Path()
      blade.move(to: edges[0].0)
      for index in 0..<3 {
        blade.addArc(
          tangent1End: corners[index], tangent2End: corners[(index + 1) % 3],
          radius: Self.cornerRadius)
      }
      blade.closeSubpath()

      let scale = min(rect.width, rect.height) / 100
      let fit = CGAffineTransform(
        a: scale, b: 0, c: 0, d: scale,
        tx: rect.midX - 50 * scale, ty: rect.midY - 50 * scale)
      var mark = Path()
      for turn in 0..<8 {
        let placed = CGAffineTransform(rotationAngle: CGFloat(turn) * .pi / 4)
          .concatenating(Self.slant)
          .concatenating(fit)
        mark.addPath(blade, transform: placed)
      }
      return mark
    }

    private static func crossing(
      _ first: (CGPoint, CGPoint), _ second: (CGPoint, CGPoint)
    ) -> CGPoint {
      let (a, b) = first
      let (c, d) = second
      let denominator = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x)
      let left = a.x * b.y - a.y * b.x
      let right = c.x * d.y - c.y * d.x
      return CGPoint(
        x: (left * (c.x - d.x) - (a.x - b.x) * right) / denominator,
        y: (left * (c.y - d.y) - (a.y - b.y) * right) / denominator)
    }
  }

  /// The open ring Octant shows for work in progress, at the proportions of
  /// the app's spinner: a 288° arc of radius 9 and stroke 2 in a 24-unit box.
  /// A Live Activity does not animate on its own, so the ring stands still.
  struct OpenRing: Shape {
    func path(in rect: CGRect) -> Path {
      let side = min(rect.width, rect.height)
      var ring = Path()
      ring.addArc(
        center: CGPoint(x: rect.midX, y: rect.midY), radius: side * 9 / 24,
        startAngle: .zero, endAngle: .degrees(288), clockwise: false)
      return ring.strokedPath(StrokeStyle(lineWidth: side * 2 / 24, lineCap: .round))
    }
  }

  /// The one state the compact and minimal Island show, in the Island's own
  /// ink: its glyph, and the count when more than one thread shares it.
  @available(iOS 16.2, *)
  private struct CompactStatus: View {
    let compact: LiveStatusCompact

    var body: some View {
      HStack(spacing: 3) {
        if compact.state == .working {
          OpenRing().frame(width: 13, height: 13)
        } else {
          Image(systemName: symbol)
        }
        if let count = compact.count {
          Text("\(count)").monospacedDigit()
        }
      }
      .font(.caption.weight(.semibold))
      .foregroundStyle(Color.primary)
    }

    private var symbol: String {
      switch compact.state {
      case .stale: return "clock.badge.exclamationmark"
      case .approval: return "hand.raised.fill"
      case .input: return "questionmark.circle.fill"
      case .failed: return "exclamationmark.triangle.fill"
      case .done: return "checkmark.circle.fill"
      case .working, .idle: return "circle.fill"
      }
    }
  }

  @available(iOS 16.2, *)
  struct AgentActivityLiveActivity: Widget {
    var body: some WidgetConfiguration {
      ActivityConfiguration(for: AgentActivityAttributes.self) { context in
        let now = Date()
        let activity = context.state.props.presentation(now: now, isStale: context.isStale)
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text(ComputerNames.shown(activity.props.computerName, hostId: activity.props.hostId))
              .lineLimit(1)
              .font(.caption.weight(.semibold))
            Spacer(minLength: 4)
            Text(activity.summary)
              .font(.caption2.weight(.medium))
              .lineLimit(1)
              .minimumScaleFactor(0.8)
              .layoutPriority(1)
          }
          .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          LiveStatusRows(activity: activity, now: now)
        }
        .padding(12)
        .widgetURL(activity.primaryURL)
      } dynamicIsland: { context in
        let props = context.state.props
        let now = Date()
        let activity = props.presentation(now: now, isStale: context.isStale)
        let compact = activity.compact

        return DynamicIsland {
          DynamicIslandExpandedRegion(.leading) {
            Text(ComputerNames.shown(props.computerName, hostId: props.hostId))
              .font(.caption.weight(.semibold))
              .lineLimit(1)
          }
          DynamicIslandExpandedRegion(.trailing) {
            Text(activity.summary)
              .font(.caption2.weight(.medium))
              .multilineTextAlignment(.trailing)
              .lineLimit(2)
          }
          DynamicIslandExpandedRegion(.bottom) {
            LiveStatusRows(activity: activity, now: now)
          }
        } compactLeading: {
          OctantMark()
            .fill(Color.primary)
            .frame(width: 20, height: 20)
            .accessibilityLabel("Octant")
        } compactTrailing: {
          CompactStatus(compact: compact)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(activity.summary)
        } minimal: {
          CompactStatus(compact: LiveStatusCompact(state: compact.state, count: nil))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(activity.summary)
        }
        .widgetURL(activity.primaryURL)
      }
    }
  }
#endif

@available(iOS 18.0, *)
struct OctantControlConfiguration: ControlConfigurationIntent {
  static let title: LocalizedStringResource = "Open Octant"
  @Parameter(title: "Destination") var destination: OctantDestination?
}

@available(iOS 18.0, *)
struct OctantControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    AppIntentControlConfiguration(
      kind: ShortcutEntry.controlKind, intent: OctantControlConfiguration.self
    ) { configuration in
      let destination = configuration.destination ?? .decisions
      ControlWidgetButton(action: OpenOctantDestination(destination)) {
        Label(destination.title, systemImage: destination.symbol)
      }
    }
    .displayName("\(OutsideWords.text("Open Octant"))")
    .description(
      "\(OutsideWords.text("Choose a project, start a draft, review decisions, or open a saved view."))")
  }
}

@main
struct OctantStatusWidgetBundle: WidgetBundle {
  var body: some Widget {
    AgentActivityWidget()
    UsageWidget()
    if #available(iOS 18.0, *) {
      OctantControl()
    }
    #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        AgentActivityLiveActivity()
      }
    #endif
  }
}
