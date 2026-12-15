// Compile with DirectNotification.swift to exercise the action lists used by
// iOS and the destinations the app opens when a notification is tapped.
import Foundation

@main
enum NotificationActionsTest {
  static func main() {
    let host = "computer"
    let thread = "octant://hosts/computer/threads/work/thread"
    let cases: [(kind: String, actions: [(title: String, id: String, link: String)])] = [
      ("approval-needed", [("Review", "review", thread + "?focus=card")]),
      ("waiting", [("Reply", "reply", thread + "?focus=composer")]),
      ("completion", [
        ("Reply", "reply", thread + "?focus=composer"),
        ("Snooze", "snooze", thread + "?focus=snooze"),
      ]),
      ("failure", [
        ("Follow up", "follow-up", thread + "?focus=composer"),
        ("Snooze", "snooze", thread + "?focus=snooze"),
      ]),
      ("held-summary", [("View activity", "activity", "octant://activity")]),
    ]

    func parse(_ metadata: [String: Any], forgotten: Set<String> = []) -> DirectNotification? {
      DirectNotificationParser.parse(
        octant: metadata, title: "Octant", body: "On computer", forgottenHosts: forgotten)
    }

    for (kind, expected) in cases {
      var metadata: [String: Any] = ["v": 2, "hostId": host, "kind": kind, "category": "reply"]
      if kind != "held-summary" {
        precondition(parse(metadata)?.category == nil, "Threadless \(kind)")
        metadata["threadId"] = "thread"
        precondition(parse(metadata)?.category == nil, "Modeless \(kind)")
        metadata["mode"] = "work"
      }
      precondition(parse(metadata, forgotten: [host]) == nil)
      let placeholder = DirectNotificationParser.parse(
        octant: metadata, title: "Octant", body: "A paired computer has an update")
      precondition(placeholder == nil, "Host placeholder for \(kind)")
      guard let alert = parse(metadata), let category = alert.category else {
        fatalError("Missing actions for \(kind)")
      }
      precondition(category.actions.map(\.title) == expected.map(\.title), kind)
      precondition(category.identifier != "review" && category.identifier != "reply")

      func tap(
        _ action: String?, link: String = alert.deepLink, categoryId: String = category.identifier,
        forgotten: Set<String> = []
      ) -> String? {
        DirectNotificationParser.responseLink(
          kind: kind, hostId: host, deepLink: link, categoryIdentifier: categoryId,
          actionIdentifier: action, forgottenHosts: forgotten)
      }

      precondition(tap(nil) == (kind == "held-summary" ? "octant://inbox" : thread))
      for id in ["review", "reply", "follow-up", "snooze", "activity", "unknown"] {
        let action = "octant.action." + id
        precondition(tap(action) == expected.first { $0.id == id }?.link, "\(kind) / \(id)")
        precondition(tap(action, forgotten: [host]) == nil)
        precondition(tap(action, categoryId: "reply") == nil)
        precondition(tap(action, link: "octant://hosts/computer/threads/thread") == nil)
        precondition(tap(action, link: "octant://hosts/other/threads/work/thread") == nil)
        precondition(tap(action, link: alert.deepLink + "?focus=card") == nil)
      }
    }
    for kind in ["test", "move-waiting", "device-joined", "unknown"] {
      precondition(parse(["v": 2, "hostId": host, "kind": kind])?.category == nil)
    }
    print("Notification actions passed")
  }
}
