// WidgetKit extension providing:
// 1. Agent Activity widget (Home Screen small & medium, Lock Screen rectangular)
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

    // Schedule an explicit transition entry at the earliest stale deadline so
    // unfinished rows automatically switch to "Out of date" at 10 minutes.
    if let snapshot {
      let deadlines = ([snapshot.staleAt] + snapshot.hosts.map { $0.staleAt })
        .compactMap { WidgetSnapshotStore.parseISO($0) }
        .filter { $0 > now }
      if let earliestStale = deadlines.min() {
        entries.append(AgentActivityEntry(date: earliestStale, snapshot: snapshot))
      }
    }
    completion(Timeline(entries: entries, policy: .never))
  }
}

private func flattenedRows(from snapshot: WidgetSnapshotV1?) -> [(row: WidgetRowV1, staleAt: String)] {
  guard let snapshot else { return [] }
  let priority: [String: Int] = [
    "approval-needed": 0,
    "needs-input": 1,
    "failed": 2,
    "working": 3,
    "done": 4,
  ]
  return snapshot.hosts
    .flatMap { host in host.rows.map { (row: $0, staleAt: host.staleAt) } }
    .sorted { left, right in
      let lp = priority[left.row.status] ?? 99
      let rp = priority[right.row.status] ?? 99
      if lp != rp { return lp < rp }
      return left.row.updatedAt > right.row.updatedAt
    }
}

private func aggregateCounts(from snapshot: WidgetSnapshotV1?) -> WidgetCountsV1 {
  guard let snapshot else { return WidgetCountsV1(needsYou: 0, failed: 0, working: 0, done: 0) }
  var needsYou = 0
  var failed = 0
  var working = 0
  var done = 0
  for host in snapshot.hosts {
    needsYou += host.counts.needsYou
    failed += host.counts.failed
    working += host.counts.working
    done += host.counts.done
  }
  return WidgetCountsV1(needsYou: needsYou, failed: failed, working: working, done: done)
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
  let entry: AgentActivityEntry

  var body: some View {
    let rows = flattenedRows(from: entry.snapshot)
    let counts = aggregateCounts(from: entry.snapshot)
    let topURL = rows.first?.row.deepLinkURL ?? URL(string: "octant://inbox")

    Group {
      switch family {
      case .accessoryRectangular:
        lockScreenRectangularView(rows: rows, counts: counts)
      case .systemSmall:
        smallView(rows: rows, counts: counts)
      default:
        mediumView(rows: rows, counts: counts)
      }
    }
    .widgetURL(topURL)
    .octantWidgetContainerBackground()
  }

  @ViewBuilder
  private func lockScreenRectangularView(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetCountsV1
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
        Text(countsSummary(counts))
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
    counts: WidgetCountsV1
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

  @ViewBuilder
  private func mediumView(
    rows: [(row: WidgetRowV1, staleAt: String)],
    counts: WidgetCountsV1
  ) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Agent Activity")
          .font(.caption.weight(.semibold))
        Spacer()
        Text(countsSummary(counts))
          .font(.caption2)
          .foregroundStyle(.secondary)
      }
      if rows.isEmpty {
        Spacer()
        Text("No active threads on your paired computers.")
          .font(.caption)
          .foregroundStyle(.secondary)
        Spacer()
      } else {
        ForEach(Array(rows.prefix(4).enumerated()), id: \.offset) { _, item in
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
          HStack(spacing: 6) {
            Image(systemName: statusSymbol(for: item.row.status, outOfDate: outOfDate))
              .font(.caption2)
              .foregroundStyle(outOfDate ? .orange : .secondary)
            Text(item.row.title ?? label)
              .font(.caption.weight(.medium))
              .lineLimit(1)
            Spacer()
            Text(item.row.projectName ?? item.row.computerName)
              .font(.caption2)
              .foregroundStyle(.secondary)
              .lineLimit(1)
            Text(label)
              .font(.caption2)
              .foregroundStyle(outOfDate ? .orange : .secondary)
          }
        }
        Spacer(minLength: 0)
      }
    }
  }

  private func countsSummary(_ counts: WidgetCountsV1) -> String {
    var parts: [String] = []
    if counts.needsYou > 0 { parts.append("\(counts.needsYou) needs you") }
    if counts.failed > 0 { parts.append("\(counts.failed) failed") }
    if counts.working > 0 { parts.append("\(counts.working) working") }
    if counts.done > 0 { parts.append("\(counts.done) done") }
    return parts.isEmpty ? "All caught up" : parts.joined(separator: " · ")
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
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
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
