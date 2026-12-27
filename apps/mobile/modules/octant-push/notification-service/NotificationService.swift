// The notification service extension. It makes no network calls. It opens the
// text of an alert its computer sealed to this phone, checks the v2 fields
// against this phone's rules, builds the deep link, sets `threadIdentifier`,
// and replaces alert text with a generic placeholder for malformed payloads,
// a text no key here opens, or computers the person removed from this phone.
// The computer writes its status words in English; the phone says them in the
// app's language.

import UserNotifications
#if canImport(WidgetKit)
  import WidgetKit
#endif

class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var fallback: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    let placeholder = Self.placeholderContent(from: request.content)
    self.fallback = placeholder

    guard let octant = request.content.userInfo["octant"] as? [String: Any],
      let fields = SealedPushText.fields(
        octant: octant, title: request.content.title, body: request.content.body,
        keys: { NotificationKeyVault()?.keys() ?? [] }),
      let parsed = DirectNotificationParser.parse(
        octant: fields.octant,
        title: fields.title,
        body: fields.body,
        forgottenHosts: ForgottenHostStore.readForgottenHosts()
      ),
      let content = request.content.mutableCopy() as? UNMutableNotificationContent
    else {
      contentHandler(placeholder)
      return
    }
    content.title = OutsideWords.alertTitle(parsed.title)
    content.body = OutsideWords.alertBody(parsed.body)
    // `kind` lets the app tell a completion about the open thread (listed
    // quietly) from an approval about it (still a banner).
    content.userInfo = ["url": parsed.deepLink, "kind": parsed.kind]
    content.categoryIdentifier = parsed.category?.identifier ?? ""
    content.threadIdentifier = parsed.hostId

    // Refresh the backup-excluded widget snapshot in App Group Library/Caches
    // using only the already-checked push alert fields.
    let updated = WidgetSnapshotStore.applyAlert(
      hostId: parsed.hostId,
      kind: parsed.kind,
      threadId: fields.octant["threadId"] as? String,
      mode: fields.octant["mode"] as? String,
      title: parsed.title,
      body: parsed.body
    )
    if updated {
      #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
      #endif
    }

    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {
    if let contentHandler, let fallback { contentHandler(fallback) }
  }

  private static func placeholderContent(
    from original: UNNotificationContent
  ) -> UNNotificationContent {
    let mutable =
      original.mutableCopy() as? UNMutableNotificationContent ?? UNMutableNotificationContent()
    mutable.title = DirectNotificationParser.placeholderTitle
    mutable.body = OutsideWords.alertBody(DirectNotificationParser.placeholderBody)
    mutable.threadIdentifier = ""
    // A placeholder for a computer this phone forgot offers no action.
    mutable.categoryIdentifier = ""
    mutable.userInfo = [:]
    return mutable
  }
}
