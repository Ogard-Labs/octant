// ActivityKit attributes for per-computer agent status Live Activities.
//
// Shared by the app's Expo module (which starts, updates, and ends activities
// and forwards push tokens to the host) and the WidgetKit extension (which
// renders the Lock Screen banner and Dynamic Island views).
//
// The ContentState JSON matches the exact APNs `content-state` shape built by
// `apps/server/src/push/directPushSenders.ts`:
// `{ "name": "AgentActivity", "props": { v, hostId, computerName, counts, rows, sequence, occurredAt, staleAt } }`.
//
// A computer that starts the activity by push names this type and sends its
// stored properties as `attributes`, so the name `AgentActivityAttributes` and
// the single property `hostId` are part of the wire shape.

import Foundation

  public struct LiveTurnProgress: Codable, Hashable {
    public let completed: Int
    public let total: Int?

    var label: String? {
      if let total {
        guard (1...64).contains(total), (0...total).contains(completed) else { return nil }
        return OutsideWords.text("{0}/{1} tasks", completed, total)
      }
      guard completed > 0 else { return nil }
      return completed == 1
        ? OutsideWords.text("1 step") : OutsideWords.text("{0} steps", completed)
    }
  }

  public struct LiveStatusRowProps: Codable, Hashable {
    public let threadId: String
    public let mode: String
    public let status: String
    public let title: String?
    public let projectName: String?
    public let updatedAt: String
    public let turnStartedAt: String?
    public let turnProgress: LiveTurnProgress?

    public init(
      threadId: String,
      mode: String,
      status: String,
      title: String?,
      projectName: String?,
      updatedAt: String,
      turnStartedAt: String? = nil,
      turnProgress: LiveTurnProgress? = nil
    ) {
      self.threadId = threadId
      self.mode = mode
      self.status = status
      self.title = title
      self.projectName = projectName
      self.updatedAt = updatedAt
      self.turnStartedAt = turnStartedAt
      self.turnProgress = turnProgress
    }

    var unfinished: Bool {
      status == "working" || status == "needs-input" || status == "approval-needed"
    }

    func elapsedInterval(staleAt: String, now: Date) -> ClosedRange<Date>? {
      guard unfinished, let turnStartedAt, let start = WidgetSnapshotStore.parseISO(turnStartedAt),
        start <= now, let deadline = WidgetSnapshotStore.parseISO(staleAt), deadline > now
      else { return nil }
      return start...deadline
    }
  }

  public struct LiveStatusProps: Codable, Hashable {
    public let v: Int
    public let hostId: String
    public let computerName: String
    public let counts: WidgetCountsV1
    public let rows: [LiveStatusRowProps]
    public let sequence: Int
    public let occurredAt: String
    public let staleAt: String

    public init(
      v: Int = 1,
      hostId: String,
      computerName: String,
      counts: WidgetCountsV1,
      rows: [LiveStatusRowProps],
      sequence: Int,
      occurredAt: String,
      staleAt: String
    ) {
      self.v = v
      self.hostId = hostId
      self.computerName = computerName
      self.counts = counts
      self.rows = rows
      self.sequence = sequence
      self.occurredAt = occurredAt
      self.staleAt = staleAt
    }

    func presentation(now: Date, isStale: Bool) -> LiveStatusPresentation {
      let priorities = WidgetSnapshotStore.statusPriority
      let ordered = rows.sorted { (priorities[$0.status] ?? 99) < (priorities[$1.status] ?? 99) }
      let expired = isStale || (WidgetSnapshotStore.parseISO(staleAt) ?? .distantPast) <= now
      return LiveStatusPresentation(props: self, rows: ordered, stale: expired && rows.contains(where: \.unfinished))
    }
  }

  // Both the banner and the Island jump to the first visible wait. Counts
  // cover all threads on the computer, even when only five rows were sent.
  struct LiveStatusPresentation {
    let props: LiveStatusProps
    let rows: [LiveStatusRowProps]
    let stale: Bool

    var attention: Int { props.counts.needsYou + props.counts.failed }

    var primaryCount: Int {
      if attention > 0 { return attention }
      return props.counts.working > 0 ? props.counts.working : props.counts.done
    }

    var summary: String {
      if stale { return OutsideWords.text("Out of date") }
      let counts = props.counts
      var parts: [String] = []
      if counts.needsYou > 0 && counts.failed > 0 { parts.append(OutsideWords.text("{0} need you", attention)) }
      else if counts.needsYou > 0 { parts.append(OutsideWords.text("{0} waiting", counts.needsYou)) }
      else if counts.failed > 0 { parts.append(OutsideWords.text("{0} failed", counts.failed)) }
      if counts.working > 0 { parts.append(OutsideWords.text("{0} working", counts.working)) }
      if parts.isEmpty { return counts.done > 0 ? OutsideWords.text("{0} done", counts.done) : OutsideWords.text("Idle") }
      return parts.joined(separator: " · ")
    }

    func url(for row: LiveStatusRowProps) -> URL? {
      let waiting = row.status == "approval-needed" || row.status == "needs-input"
      let focus = !stale && waiting ? "?focus=card" : ""
      return URL(string: "octant://hosts/\(props.hostId)/threads/\(row.mode)/\(row.threadId)\(focus)")
    }

    var primaryURL: URL? {
      rows.first.flatMap(url(for:)) ?? URL(string: "octant://inbox")
    }

    /// The one state the compact Island shows beside the Octant mark: the most
    /// pressing wait, else running work, else finished results. Approval and
    /// input stay apart. The count is given only when more than one thread
    /// shares the state.
    var compact: LiveStatusCompact {
      if stale { return LiveStatusCompact(state: .stale, count: nil) }
      let counts = props.counts
      func shared(_ count: Int) -> Int? { count > 1 ? count : nil }
      if attention > 0 {
        let state: LiveStatusCompact.State
        switch rows.first?.status {
        case "approval-needed": state = .approval
        case "needs-input": state = .input
        case "failed": state = .failed
        // The counts cover threads whose rows were not sent.
        default: state = counts.needsYou > 0 ? .input : .failed
        }
        return LiveStatusCompact(state: state, count: shared(attention))
      }
      if counts.working > 0 { return LiveStatusCompact(state: .working, count: shared(counts.working)) }
      if counts.done > 0 { return LiveStatusCompact(state: .done, count: shared(counts.done)) }
      return LiveStatusCompact(state: .idle, count: nil)
    }
  }

  struct LiveStatusCompact: Equatable {
    enum State: String {
      case stale, approval, input, failed, working, done, idle
    }

    let state: State
    let count: Int?
  }

#if canImport(ActivityKit) && os(iOS)
  import ActivityKit

  @available(iOS 16.2, *)
  public struct AgentActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
      public let name: String
      public let props: LiveStatusProps

      public init(name: String = "AgentActivity", props: LiveStatusProps) {
        self.name = name
        self.props = props
      }
    }

    public let hostId: String

    public init(hostId: String) {
      self.hostId = hostId
    }
  }
#endif
