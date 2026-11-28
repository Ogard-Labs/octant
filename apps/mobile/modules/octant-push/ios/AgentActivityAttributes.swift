// ActivityKit attributes for per-computer agent status Live Activities.
//
// Shared by the app's Expo module (which starts, updates, and ends activities
// and forwards push tokens to the host) and the WidgetKit extension (which
// renders the Lock Screen banner and Dynamic Island views).
//
// The ContentState JSON matches the exact APNs `content-state` shape built by
// `apps/server/src/push/directPushSenders.ts`:
// `{ "name": "AgentActivity", "props": { v, hostId, computerName, counts, rows, sequence, occurredAt, staleAt } }`.

import Foundation

#if canImport(ActivityKit)
  import ActivityKit

  public struct LiveStatusRowProps: Codable, Hashable {
    public let threadId: String
    public let mode: String
    public let status: String
    public let title: String?
    public let projectName: String?
    public let updatedAt: String

    public init(
      threadId: String,
      mode: String,
      status: String,
      title: String?,
      projectName: String?,
      updatedAt: String
    ) {
      self.threadId = threadId
      self.mode = mode
      self.status = status
      self.title = title
      self.projectName = projectName
      self.updatedAt = updatedAt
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
  }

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
