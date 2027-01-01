// Usage widget (Home Screen and Lock Screen): each provider account's
// plan windows on the paired computers, read from the usage snapshot the phone
// writes in App Group `Library/Caches/` (backup-excluded) while "Show usage in
// widgets" is on.
//
// Awareness only: no buttons and no mutating actions. Tapping opens Octant's
// Usage page behind the ordinary unlock and session gate. The share used is
// always in words; the bar never carries it alone.

import Foundation
import SwiftUI
import WidgetKit

private struct UsageEntry: TimelineEntry {
  let date: Date
  let snapshot: UsageWidgetSnapshotV1?
}

private struct UsageTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> UsageEntry {
    UsageEntry(date: Date(), snapshot: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (UsageEntry) -> Void) {
    completion(UsageEntry(date: Date(), snapshot: UsageWidgetSnapshotStore.load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<UsageEntry>) -> Void) {
    let now = Date()
    let snapshot = UsageWidgetSnapshotStore.load()
    var entries = [UsageEntry(date: now, snapshot: snapshot)]
    // A window drops out at its reset, so each upcoming reset gets an entry.
    let resets = (snapshot?.computers ?? [])
      .flatMap { $0.accounts }
      .flatMap { $0.windows }
      .compactMap { $0.resetsAt.flatMap(WidgetSnapshotStore.parseISO) }
      .filter { $0 > now }
    let upcoming = Set(resets).sorted()
    for reset in upcoming.prefix(12) {
      entries.append(UsageEntry(date: reset, snapshot: snapshot))
    }
    completion(Timeline(entries: entries, policy: upcoming.count > 12 ? .atEnd : .never))
  }
}

private struct UsageLine: Identifiable {
  let id: Int
  let title: String
  let computer: String
  let window: UsageWidgetWindowV1
}

private func usageLines(from snapshot: UsageWidgetSnapshotV1, now: Date) -> [UsageLine] {
  var lines: [UsageLine] = []
  for computer in snapshot.computers {
    for account in computer.accounts {
      let title = account.label.map { "\(account.provider) · \($0)" } ?? account.provider
      for window in UsageWidgetSnapshotStore.currentWindows(account.windows, now: now) {
        lines.append(
          UsageLine(id: lines.count, title: title, computer: computer.label, window: window)
        )
      }
    }
  }
  return lines
}

private func updatedText(_ snapshot: UsageWidgetSnapshotV1) -> String {
  guard let updated = WidgetSnapshotStore.parseISO(snapshot.updatedAt) else { return "" }
  let formatter = DateFormatter()
  formatter.locale = OutsideWords.locale
  formatter.doesRelativeDateFormatting = true
  formatter.dateStyle = .short
  formatter.timeStyle = .short
  return OutsideWords.text("Updated {0}", formatter.string(from: updated))
}

private extension View {
  @ViewBuilder
  func octantUsageContainerBackground() -> some View {
    if #available(iOS 17.0, *) {
      self.containerBackground(.fill.tertiary, for: .widget)
    } else {
      self.padding()
    }
  }
}

private struct UsageWidgetView: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.dynamicTypeSize) private var textSize
  let entry: UsageEntry

  private var lineLimit: Int {
    if textSize.isAccessibilitySize { return family == .systemLarge ? 3 : 1 }
    if textSize >= .xxLarge { return family == .systemLarge ? 5 : 1 }
    switch family {
    case .systemSmall: return 2
    case .systemLarge: return 7
    default: return 3
    }
  }

  var body: some View {
    Group {
      switch family {
      case .accessoryInline, .accessoryCircular, .accessoryRectangular:
        accessory.privacySensitive()
      default:
        home
      }
    }
    .widgetURL(URL(string: "octant://usage"))
    .octantUsageContainerBackground()
  }

  @ViewBuilder
  private var accessory: some View {
    if let snapshot = entry.snapshot,
      let line = UsageWidgetSnapshotStore.lockScreenUsage(snapshot, now: entry.date)
    {
      let window = line.window
      let label = "\(line.provider) · \(window.name) · \(window.share)"
      switch family {
      case .accessoryInline:
        Text("\(line.provider) · \(window.share)").accessibilityLabel(label)
      case .accessoryCircular:
        Gauge(value: min(1, max(0, window.fraction))) {
          Image(systemName: "chart.bar.fill")
        } currentValueLabel: {
          Text(window.fraction, format: .percent.precision(.fractionLength(0)))
            .monospacedDigit()
            .minimumScaleFactor(0.7)
        }
        .gaugeStyle(.accessoryCircular)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
      default:
        VStack(alignment: .leading, spacing: 3) {
          Text("\(line.provider) · \(window.name)").font(.caption2)
          Text(window.share).font(.headline.monospacedDigit())
          ProgressView(value: min(1, max(0, window.fraction))).accessibilityHidden(true)
        }
        .lineLimit(1)
        .accessibilityElement(children: .combine)
      }
    } else if family == .accessoryCircular {
      Image(systemName: "chart.bar.fill").accessibilityLabel(OutsideWords.text("Usage"))
    } else if family == .accessoryInline {
      Text(OutsideWords.text("Usage"))
    } else {
      VStack(alignment: .leading) {
        Text(OutsideWords.text("Usage")).font(.caption.weight(.semibold))
        Text(entry.snapshot == nil
          ? OutsideWords.text("Open Octant to refresh")
          : OutsideWords.text("No plan usage to show right now."))
          .font(.caption2).foregroundStyle(.secondary).lineLimit(2)
      }
    }
  }

  private var home: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(OutsideWords.text("Usage"))
          .font(.caption.weight(.semibold))
        Spacer()
        if let snapshot = entry.snapshot, family != .systemSmall {
          Text(updatedText(snapshot))
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      if let snapshot = entry.snapshot {
        let lines = usageLines(from: snapshot, now: entry.date)
        let manyComputers = Set(lines.map { $0.computer }).count > 1
        if lines.isEmpty {
          Spacer()
          Text(OutsideWords.text("No plan usage to show right now."))
            .font(.caption)
            .foregroundStyle(.secondary)
          Spacer()
        } else {
          ForEach(lines.prefix(lineLimit)) { line in
            lineView(line, showComputer: manyComputers)
          }
          Spacer(minLength: 0)
          if family == .systemSmall {
            Text(updatedText(snapshot))
              .font(.caption2)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
        }
      } else {
        Spacer()
        Text(
          OutsideWords.text(
            "Turn on “Show usage in widgets” in Octant’s Usage page."))
          .font(.caption)
          .foregroundStyle(.secondary)
        Spacer()
      }
    }
  }

  @ViewBuilder
  private func lineView(_ line: UsageLine, showComputer: Bool) -> some View {
    let reached = line.window.fraction >= 1
    VStack(alignment: .leading, spacing: 2) {
      Text(showComputer ? "\(line.title) · \(line.computer)" : line.title)
        .font(.caption2.weight(.medium))
        .lineLimit(1)
      HStack(spacing: 4) {
        Text(line.window.name)
          .font(.caption2)
          .foregroundStyle(.secondary)
          .lineLimit(1)
        Spacer(minLength: 2)
        Text(line.window.share)
          .font(.caption2.weight(reached ? .semibold : .regular))
          .lineLimit(1)
      }
      GeometryReader { proxy in
        ZStack(alignment: .leading) {
          Capsule().fill(Color.secondary.opacity(0.25))
          Capsule()
            .fill(reached ? StateInk.waiting : Color.primary.opacity(0.7))
            .frame(width: proxy.size.width * min(1, max(0, line.window.fraction)))
        }
      }
      .frame(height: 4)
      .accessibilityHidden(true)
    }
  }
}

struct UsageWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(
      kind: UsageWidgetSnapshotStore.widgetKind,
      provider: UsageTimelineProvider()
    ) { entry in
      UsageWidgetView(entry: entry)
    }
    .configurationDisplayName(OutsideWords.text("Usage"))
    .description(
      OutsideWords.text("See how much of each plan's limits your provider accounts have used."))
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge,
      .accessoryInline, .accessoryCircular, .accessoryRectangular,
    ])
  }
}
