// WidgetKit extension providing:
// 1. Agent Activity widget (Home Screen small, medium & large, Lock Screen rectangular)
//    reading checked snapshots from App Group `Library/Caches/` (backup-excluded).
// 2. Agent Activity Live Activity (Lock Screen banner + Dynamic Island compact,
//    minimal, and expanded views), one activity per computer.
//
// Awareness only: zero approve, deny, send, or mutating actions. Tapping opens
// the relevant thread (or Inbox) inside Octant behind the ordinary unlock gate.

import Foundation
import SwiftUI
import WidgetKit

#if canImport(ActivityKit)
  import ActivityKit
#endif

private struct AgentActivityEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshotV1?
}

private struct AgentActivityTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> AgentActivityEntry {
    AgentActivityEntry(date: Date(), snapshot: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (AgentActivityEntry) -> Void) {
    completion(AgentActivityEntry(date: Date(), snapshot: WidgetSnapshotStore.load()))
  }

  func getTimeline(
    in context: Context,
    completion: @escaping (Timeline<AgentActivityEntry>) -> Void
  ) {
    let now = Date()
    let snapshot = WidgetSnapshotStore.load()
    var entries: [AgentActivityEntry] = [AgentActivityEntry(date: now, snapshot: snapshot)]

    // An alert can refresh one computer without moving the others' deadlines.
    for date in snapshot?.staleDeadlines(after: now) ?? [] {
      entries.append(AgentActivityEntry(date: date, snapshot: snapshot))
    }
    completion(Timeline(entries: entries, policy: .never))
  }
}

private struct WidgetSummary {
  var needsYou = 0
  var failed = 0
  var working = 0
  var done = 0
  var outOfDate = 0

  init(_ entry: AgentActivityEntry) {
    for host in entry.snapshot?.hosts ?? [] {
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
    if needsYou > 0 { parts.append("\(needsYou) waiting") }
    if failed > 0 { parts.append("\(failed) failed") }
    if working > 0 { parts.append("\(working) working") }
    if outOfDate > 0 { parts.append("\(outOfDate) out of date") }
    if done > 0 { parts.append("\(done) done") }
    return parts.isEmpty ? "All caught up" : parts.prefix(limit).joined(separator: " · ")
  }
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
    let rows = entry.snapshot?.orderedRows ?? []
    let counts = WidgetSummary(entry)
    let singleLink = family == .systemSmall || family == .accessoryRectangular
    let topURL = singleLink ? rows.first?.row.deepLinkURL : nil

    Group {
      switch family {
      case .accessoryRectangular:
        lockScreenRectangularView(rows: rows, counts: counts)
      case .systemSmall:
        smallView(rows: rows, counts: counts)
      default:
        threadList(rows: rows, counts: counts)
      }
    }
    .widgetURL(topURL ?? URL(string: "octant://inbox"))
    .octantWidgetContainerBackground()
  }

  @ViewBuilder
  private func lockScreenRectangularView(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetSummary
  ) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("Octant")
        .font(.caption2.weight(.semibold))
      if let top = rows.first {
        let label = WidgetSnapshotStore.statusLabel(
          for: top.row.status,
          staleAt: top.staleAt,
          now: entry.date
        )
        Text(top.row.title ?? label)
          .font(.caption.weight(.medium))
          .lineLimit(1)
        Text("\(label) · \(top.row.computerName)")
          .font(.caption2)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      } else {
        Text(counts.text())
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
        Text("Octant")
          .font(.caption.weight(.semibold))
        Spacer()
        if counts.needsYou > 0 {
          Text("\(counts.needsYou) waiting")
            .font(.caption2.weight(.medium))
            .foregroundStyle(.orange)
        } else if counts.working > 0 {
          Text("\(counts.working) working")
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
      }
      if rows.isEmpty {
        Spacer()
        Text("No active threads")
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
          let label = WidgetSnapshotStore.statusLabel(
            for: item.row.status,
            staleAt: item.staleAt,
            now: entry.date
          )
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
          switch entry.snapshot?.arrangement {
          case "projects": Label("Projects", systemImage: "folder")
          case "activity": Label("Activity", systemImage: "clock")
          default: Label("Status", systemImage: "list.bullet")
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
        Text("No active threads on your paired computers.")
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
    let label = WidgetSnapshotStore.statusLabel(for: row.status, staleAt: staleAt, now: entry.date)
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
    default: return ("circle.fill", .secondary)
    }
  }
}

struct AgentActivityWidget: Widget {
  static let kind = "OctantAgentActivityWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: AgentActivityTimelineProvider()) { entry in
      AgentActivityWidgetView(entry: entry)
    }
    .configurationDisplayName("Agent Activity")
    .description("See which agents are working, waiting for you, or finished.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular])
  }
}

#if canImport(ActivityKit)
  @available(iOS 16.2, *)
  struct AgentActivityLiveActivity: Widget {
    var body: some WidgetConfiguration {
      ActivityConfiguration(for: AgentActivityAttributes.self) { context in
        let props = context.state.props
        let now = Date()
        let topURL =
          props.rows.first.flatMap { row in
            URL(string: "octant://hosts/\(props.hostId)/threads/\(row.mode)/\(row.threadId)")
          } ?? URL(string: "octant://inbox")

        VStack(alignment: .leading, spacing: 6) {
          HStack {
            Text(props.computerName)
              .font(.caption.weight(.semibold))
            Spacer()
            Text(liveCountsLine(props.counts))
              .font(.caption2)
              .foregroundStyle(.secondary)
          }
          if props.rows.isEmpty {
            Text("No active threads")
              .font(.caption)
              .foregroundStyle(.secondary)
          } else {
            ForEach(Array(props.rows.prefix(5).enumerated()), id: \.offset) { _, row in
              let outOfDate =
                context.isStale
                || WidgetSnapshotStore.isRowOutOfDate(
                  status: row.status,
                  staleAt: props.staleAt,
                  now: now
                )
              let label =
                outOfDate
                ? "Out of date"
                : WidgetSnapshotStore.statusLabel(
                  for: row.status,
                  staleAt: props.staleAt,
                  now: now
                )
              let rowURL = URL(
                string: "octant://hosts/\(props.hostId)/threads/\(row.mode)/\(row.threadId)"
              )
              Group {
                if let rowURL {
                  Link(destination: rowURL) {
                    liveRowContent(row: row, label: label, outOfDate: outOfDate)
                  }
                } else {
                  liveRowContent(row: row, label: label, outOfDate: outOfDate)
                }
              }
            }
          }
        }
        .padding(14)
        .widgetURL(topURL)
      } dynamicIsland: { context in
        let props = context.state.props
        let now = Date()
        let topURL =
          props.rows.first.flatMap { row in
            URL(string: "octant://hosts/\(props.hostId)/threads/\(row.mode)/\(row.threadId)")
          } ?? URL(string: "octant://inbox")
        let attentionCount = props.counts.needsYou + props.counts.failed

        return DynamicIsland {
          DynamicIslandExpandedRegion(.leading) {
            Text(props.computerName)
              .font(.caption.weight(.semibold))
              .lineLimit(1)
          }
          DynamicIslandExpandedRegion(.trailing) {
            Text(liveCountsLine(props.counts))
              .font(.caption2)
              .foregroundStyle(.secondary)
          }
          DynamicIslandExpandedRegion(.bottom) {
            VStack(alignment: .leading, spacing: 4) {
              ForEach(Array(props.rows.prefix(5).enumerated()), id: \.offset) { _, row in
                let outOfDate =
                  context.isStale
                  || WidgetSnapshotStore.isRowOutOfDate(
                    status: row.status,
                    staleAt: props.staleAt,
                    now: now
                  )
                let label =
                  outOfDate
                  ? "Out of date"
                  : WidgetSnapshotStore.statusLabel(
                    for: row.status,
                    staleAt: props.staleAt,
                    now: now
                  )
                liveRowContent(row: row, label: label, outOfDate: outOfDate)
              }
            }
          }
        } compactLeading: {
          Image(systemName: attentionCount > 0 ? "hand.raised.fill" : "bolt.fill")
            .foregroundStyle(attentionCount > 0 ? .orange : .primary)
        } compactTrailing: {
          Text("\(attentionCount > 0 ? attentionCount : props.counts.working)")
            .font(.caption2.weight(.semibold))
        } minimal: {
          Image(systemName: attentionCount > 0 ? "hand.raised.fill" : "bolt.fill")
            .foregroundStyle(attentionCount > 0 ? .orange : .primary)
        }
        .widgetURL(topURL)
      }
    }

    @ViewBuilder
    private func liveRowContent(
      row: LiveStatusRowProps,
      label: String,
      outOfDate: Bool
    ) -> some View {
      HStack(spacing: 6) {
        Image(systemName: statusSymbol(for: row.status, outOfDate: outOfDate))
          .font(.caption2)
          .foregroundStyle(outOfDate ? .orange : .secondary)
        Text(row.title ?? label)
          .font(.caption.weight(.medium))
          .lineLimit(1)
        Spacer()
        if let projectName = row.projectName {
          Text(projectName)
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
        Text(label)
          .font(.caption2)
          .foregroundStyle(outOfDate ? .orange : .secondary)
      }
    }

    private func liveCountsLine(_ counts: WidgetCountsV1) -> String {
      var parts: [String] = []
      if counts.needsYou > 0 { parts.append("\(counts.needsYou) needs you") }
      if counts.failed > 0 { parts.append("\(counts.failed) failed") }
      if counts.working > 0 { parts.append("\(counts.working) working") }
      if counts.done > 0 { parts.append("\(counts.done) done") }
      return parts.isEmpty ? "Idle" : parts.joined(separator: " · ")
    }
  }
#endif

@main
struct OctantStatusWidgetBundle: WidgetBundle {
  var body: some Widget {
    AgentActivityWidget()
    UsageWidget()
    #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        AgentActivityLiveActivity()
      }
    #endif
  }
}
