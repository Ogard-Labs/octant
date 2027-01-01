// Reads the `aps` body a computer sends to start a Live Activity by push and
// decodes its `content-state` with the types ActivityKit decodes it into, then
// reports what the card would say. Also exercises the one state the compact
// Dynamic Island shows, and the followed-computers list the app keeps for the
// cards a computer starts while Octant is closed.

import Foundation

/// The shape of `AgentActivityAttributes.ContentState`, which exists on iOS only.
private struct PushedContentState: Decodable {
  let name: String
  let props: LiveStatusProps
}

@main
enum LiveStatusTestMain {
  static func main() throws {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let aps = try JSONSerialization.jsonObject(with: input) as? [String: Any],
      let pushed = aps["content-state"]
    else { fatalError("expected an aps body with a content-state") }
    let state = try JSONDecoder().decode(
      PushedContentState.self, from: JSONSerialization.data(withJSONObject: pushed))
    let props = state.props
    guard let sentAt = WidgetSnapshotStore.parseISO(props.occurredAt),
      let staleAt = WidgetSnapshotStore.parseISO(props.staleAt)
    else { fatalError("expected ISO dates") }
    let fresh = props.presentation(now: sentAt, isStale: false)
    let expired = props.presentation(now: staleAt, isStale: false)

    func word(_ compact: LiveStatusCompact) -> String {
      compact.count.map { "\(compact.state.rawValue) \($0)" } ?? compact.state.rawValue
    }
    func compact(_ needsYou: Int, _ failed: Int, _ working: Int, _ done: Int, first: String? = nil)
      -> String
    {
      let rows = first.map {
        [
          LiveStatusRowProps(
            threadId: "t", mode: "code", status: $0, title: nil, projectName: nil,
            updatedAt: props.occurredAt)
        ]
      }
      let shown = LiveStatusProps(
        hostId: props.hostId, computerName: props.computerName,
        counts: .init(needsYou: needsYou, failed: failed, working: working, done: done),
        rows: rows ?? [], sequence: 1, occurredAt: props.occurredAt, staleAt: props.staleAt)
      return word(shown.presentation(now: sentAt, isStale: false).compact)
    }

    let suite = "octant.live-status-test.\(UUID().uuidString)"
    guard let defaults = UserDefaults(suiteName: suite) else { fatalError("no defaults suite") }
    defer { defaults.removePersistentDomain(forName: suite) }
    let beforeWrite = LiveStatusHosts.follows("anything", in: defaults)
    defaults.set(["home", "other"], forKey: "octant.live-status.followed-hosts")
    let followsLegacyHost = LiveStatusHosts.follows("home", in: defaults)
    defaults.set("home", forKey: LiveStatusHosts.key)
    let followsMalformedList = LiveStatusHosts.follows("home", in: defaults)
    LiveStatusHosts.write(["home", "", "home", "work"], to: defaults)
    let followed = LiveStatusHosts.read(from: defaults).sorted()
    let followsWork = LiveStatusHosts.follows("work", in: defaults)
    let followsOther = LiveStatusHosts.follows("other", in: defaults)
    LiveStatusHosts.write([], to: defaults)
    let followsNoneAfterEmpty = LiveStatusHosts.read(from: defaults) == []
      && !LiveStatusHosts.follows("home", in: defaults)
    LiveStatusHosts.write((0..<300).map { "host-\($0)" }, to: defaults)
    let bounded = LiveStatusHosts.read(from: defaults).count

    let report: [String: Any] = [
      "name": state.name,
      "hostId": props.hostId,
      "computerName": props.computerName,
      "summary": fresh.summary,
      "rows": fresh.rows.map { "\($0.status) \($0.threadId)" },
      "titles": fresh.rows.map { $0.title ?? "" },
      "progress": fresh.rows.map { $0.turnProgress?.label ?? "" },
      "timed": fresh.rows.map { $0.elapsedInterval(staleAt: props.staleAt, now: sentAt) != nil },
      "primary": fresh.primaryURL?.absoluteString ?? "",
      "compact": word(fresh.compact),
      "summaryWhenExpired": expired.summary,
      "compactWhenExpired": word(expired.compact),
      "compactStates": [
        "one working": compact(0, 0, 1, 0, first: "working"),
        "three working": compact(0, 0, 3, 0, first: "working"),
        "approval before work": compact(1, 0, 4, 0, first: "approval-needed"),
        "two questions": compact(2, 0, 0, 0, first: "needs-input"),
        "approval and a failure": compact(1, 1, 0, 0, first: "approval-needed"),
        "one failed": compact(0, 1, 2, 0, first: "failed"),
        "waiting with no row sent": compact(1, 0, 0, 0),
        "failed with no row sent": compact(0, 2, 0, 0),
        "two done": compact(0, 0, 0, 2, first: "done"),
        "nothing": compact(0, 0, 0, 0),
      ],
      "followsBeforeFirstWrite": beforeWrite,
      "followsLegacyHost": followsLegacyHost,
      "followsMalformedList": followsMalformedList,
      "followed": followed,
      "followsWork": followsWork,
      "followsOther": followsOther,
      "followsNoneAfterEmpty": followsNoneAfterEmpty,
      "bounded": bounded,
    ]
    let out = try JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: out, encoding: .utf8)!)
  }
}
