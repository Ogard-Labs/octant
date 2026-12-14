// The phone's side of push notifications on iOS, as the Expo module the push
// port calls: the system's permission, the Apple push token, and tracking
// which paired computers have been forgotten so the keyless notification
// service extension hides late alerts after removal.
//
// Push is reported unsupported on the Simulator, which has no Apple push token
// to give, and in builds made without the push capability.

import ExpoModulesCore
import UIKit
import UserNotifications
#if canImport(ActivityKit)
  import ActivityKit
#endif
#if canImport(WidgetKit)
  import WidgetKit
#endif

public class OctantPushModule: Module {
  private var tokenWatchTasks: [String: Task<Void, Never>] = [:]

  public func definition() -> ModuleDefinition {
    Name("OctantPush")

    Events("onLiveStatusPushToken")

    Function("isSupported") { () -> Bool in
      #if targetEnvironment(simulator)
        return false
      #else
        // The build's config plugin writes this key only when the app was made
        // with the push entitlement and the keyless notification extension.
        let built = Bundle.main.object(forInfoDictionaryKey: "OctantPushEnabled") as? Bool
        return built == true
      #endif
    }

    // Why `isSupported` is false, so the phone can say what to do about it.
    Function("unavailableReason") { () -> String in
      #if targetEnvironment(simulator)
        return "simulator"
      #else
        let built = Bundle.main.object(forInfoDictionaryKey: "OctantPushEnabled") as? Bool
        return built == true ? "unknown" : "built-without-push"
      #endif
    }

    // The thread on screen, so a completion about it is listed without a
    // banner. Empty strings clear it.
    AsyncFunction("setForegroundThread") { (hostId: String, threadId: String) -> Bool in
      ForegroundThread.set(hostId: hostId, threadId: threadId)
      return true
    }

    Function("isLiveStatusSupported") { () -> Bool in
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          return ActivityAuthorizationInfo().areActivitiesEnabled
        }
      #endif
      return false
    }

    // Answers `granted`, `denied`, or `undetermined`; a provisional or
    // ephemeral authorization delivers notifications, so it counts as granted.
    AsyncFunction("permissionStatus") { () async -> String in
      await Self.authorizationStatus()
    }

    AsyncFunction("requestPermission") { () async -> String in
      _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [
        .alert, .sound, .badge,
      ])
      return await Self.authorizationStatus()
    }

    // The Apple push token as lowercase hex, or nil when the system gave none
    // in ten seconds or the permission is not granted.
    AsyncFunction("devicePushToken") { () async -> String? in
      guard await Self.authorizationStatus() == "granted" else { return nil }
      return await PushTokenReceiver.shared.next(timeout: 10)
    }

    // Starts or updates this computer's Live Activity from the app's own
    // session and emits ActivityKit push token updates so the host can also
    // push directly when credentials are configured.
    AsyncFunction("updateLiveStatus") { (hostId: String, payloadJson: String) async -> Bool in
      #if canImport(ActivityKit)
        guard #available(iOS 16.2, *),
          let data = payloadJson.data(using: .utf8),
          let props = try? JSONDecoder().decode(LiveStatusProps.self, from: data)
        else { return false }

        let state = AgentActivityAttributes.ContentState(name: "AgentActivity", props: props)
        let staleDate = WidgetSnapshotStore.parseISO(props.staleAt)
        let content = ActivityContent(state: state, staleDate: staleDate)

        if let existing = Activity<AgentActivityAttributes>.activities.first(where: {
          $0.attributes.hostId == hostId
        }) {
          await existing.update(content)
          self.watchActivityToken(hostId: hostId, activity: existing)
          return true
        }

        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
        let attributes = AgentActivityAttributes(hostId: hostId)
        do {
          let activity = try Activity<AgentActivityAttributes>.request(
            attributes: attributes,
            content: content,
            pushType: .token
          )
          self.watchActivityToken(hostId: hostId, activity: activity)
          return true
        } catch {
          return false
        }
      #else
        return false
      #endif
    }

    AsyncFunction("endLiveStatus") { (hostId: String) async -> Bool in
      await self.endLiveActivities(for: hostId)
      return true
    }

    // Writes the backup-excluded widget snapshot under App Group Library/Caches
    // and reloads WidgetKit timelines.
    AsyncFunction("writeWidgetSnapshot") { (snapshotJson: String) async -> Bool in
      guard let data = snapshotJson.data(using: .utf8),
        let snapshot = try? JSONDecoder().decode(WidgetSnapshotV1.self, from: data)
      else { return false }
      let saved = WidgetSnapshotStore.save(snapshot)
      if saved {
        #if canImport(WidgetKit)
          WidgetCenter.shared.reloadAllTimelines()
        #endif
      }
      return saved
    }

    AsyncFunction("removeWidgetHost") { (hostId: String) async -> Bool in
      let removed = WidgetSnapshotStore.removeHost(hostId)
      if removed {
        #if canImport(WidgetKit)
          WidgetCenter.shared.reloadAllTimelines()
        #endif
      }
      return removed
    }

    // The usage widget: present only when the status App Group exists (a build
    // made with the widget extension). Writes the backup-excluded snapshot
    // under App Group Library/Caches, or deletes it when the person turns the
    // widget off, then reloads that widget's timelines.
    Function("isUsageWidgetSupported") { () -> Bool in
      WidgetSnapshotStore.appGroupContainerURL() != nil
    }

    AsyncFunction("writeUsageWidgetSnapshot") { (snapshotJson: String) async -> Bool in
      let saved = UsageWidgetSnapshotStore.save(Data(snapshotJson.utf8))
      #if canImport(WidgetKit)
        if saved { WidgetCenter.shared.reloadTimelines(ofKind: UsageWidgetSnapshotStore.widgetKind) }
      #endif
      return saved
    }

    AsyncFunction("clearUsageWidgetSnapshot") { () async -> Bool in
      let removed = UsageWidgetSnapshotStore.remove()
      #if canImport(WidgetKit)
        WidgetCenter.shared.reloadTimelines(ofKind: UsageWidgetSnapshotStore.widgetKind)
      #endif
      return removed
    }

    // Clears a computer from the forgotten list when notifications are enabled
    // for it again.
    AsyncFunction("allowHost") { (hostId: String) -> Bool in
      ForgottenHostStore.allow(hostId: hostId)
      return true
    }

    // Removes delivered notifications, ends any Live Activity, drops widget
    // rows for one computer, and marks it forgotten in the shared App Group so
    // late alerts from that computer are replaced with a generic placeholder.
    AsyncFunction("forgetHost") { (hostId: String) async -> Bool in
      let center = UNUserNotificationCenter.current()
      let delivered = await center.deliveredNotifications()
      let identifiers = delivered.filter {
        $0.request.content.threadIdentifier == hostId
      }.map { $0.request.identifier }
      center.removeDeliveredNotifications(withIdentifiers: identifiers)
      await self.endLiveActivities(for: hostId)
      _ = WidgetSnapshotStore.removeHost(hostId)
      #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
      #endif
      return ForgottenHostStore.forget(hostId: hostId)
    }
  }

  #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private func watchActivityToken(hostId: String, activity: Activity<AgentActivityAttributes>) {
      if let currentToken = activity.pushToken {
        let hex = currentToken.map { String(format: "%02x", $0) }.joined()
        self.sendEvent("onLiveStatusPushToken", ["hostId": hostId, "token": hex])
      }
      guard tokenWatchTasks[hostId] == nil else { return }
      tokenWatchTasks[hostId] = Task { [weak self] in
        for await tokenData in activity.pushTokenUpdates {
          let hex = tokenData.map { String(format: "%02x", $0) }.joined()
          self?.sendEvent("onLiveStatusPushToken", ["hostId": hostId, "token": hex])
        }
        self?.tokenWatchTasks.removeValue(forKey: hostId)
      }
    }
  #endif

  private func endLiveActivities(for hostId: String) async {
    tokenWatchTasks.removeValue(forKey: hostId)?.cancel()
    #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        for activity in Activity<AgentActivityAttributes>.activities
        where activity.attributes.hostId == hostId {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
    #endif
  }

  private static func authorizationStatus() async -> String {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    switch settings.authorizationStatus {
    case .authorized, .provisional, .ephemeral: return "granted"
    case .denied: return "denied"
    default: return "undetermined"
    }
  }
}

/// Hands the Apple push token to whoever asked for it. Apple answers a
/// registration through the app delegate, so the answer comes back here rather
/// than to the caller.
final class PushTokenReceiver {
  static let shared = PushTokenReceiver()

  private let lock = NSLock()
  private var waiting: [CheckedContinuation<String?, Never>] = []

  func deliver(_ token: String?) {
    lock.lock()
    let continuations = waiting
    waiting = []
    lock.unlock()
    for continuation in continuations { continuation.resume(returning: token) }
  }

  func next(timeout: TimeInterval) async -> String? {
    await withCheckedContinuation { continuation in
      lock.lock()
      waiting.append(continuation)
      lock.unlock()
      DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [weak self] in
        self?.deliver(nil)
      }
    }
  }
}

/// The thread the person is reading, held natively because the delegate that
/// presents a notification cannot ask JavaScript.
enum ForegroundThread {
  private static let lock = NSLock()
  private static var onScreen: (hostId: String, threadId: String)?

  static func set(hostId: String, threadId: String) {
    lock.lock()
    onScreen = hostId.isEmpty || threadId.isEmpty ? nil : (hostId, threadId)
    lock.unlock()
  }

  static func isOpen(deepLink: String) -> Bool {
    lock.lock()
    let current = onScreen
    lock.unlock()
    guard let current else { return false }
    return DirectNotificationParser.isAbout(
      deepLink: deepLink, hostId: current.hostId, threadId: current.threadId)
  }
}

/// Receives Apple's registration answer, and shows a tapped notification's
/// thread by opening the app's own link, which the app's navigation already
/// parses. A notification that arrives while Octant is open is shown as a
/// banner.
public class OctantPushAppDelegateSubscriber: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Set before launch finishes, so a tap that launched the app is delivered.
    UNUserNotificationCenter.current().delegate = self
    // Review and Reply only open the thread after unlock; neither approves or
    // sends anything, so a notification stays awareness and never authority.
    UNUserNotificationCenter.current().setNotificationCategories([
      UNNotificationCategory(
        identifier: "review",
        actions: [
          UNNotificationAction(
            identifier: Self.reviewAction, title: "Review",
            options: [.foreground, .authenticationRequired])
        ],
        intentIdentifiers: [], options: []),
      UNNotificationCategory(
        identifier: "reply",
        actions: [
          UNNotificationAction(
            identifier: Self.replyAction, title: "Reply", options: [.foreground])
        ],
        intentIdentifiers: [], options: []),
    ])
    if let shortcutItem = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem {
      Self.openQuickAction(shortcutItem)
    }
    return true
  }

  private static let reviewAction = "octant.action.review"
  private static let replyAction = "octant.action.reply"

  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(Self.openQuickAction(shortcutItem))
  }

  @discardableResult
  private static func openQuickAction(_ shortcutItem: UIApplicationShortcutItem) -> Bool {
    let link: String?
    switch shortcutItem.type {
    case "octant.quick-action.new-chat": link = "octant://new-chat"
    case "octant.quick-action.inbox": link = "octant://inbox"
    default: link = nil
    }
    guard let link, let url = URL(string: link) else { return false }
    DispatchQueue.main.async { UIApplication.shared.open(url) }
    return true
  }

  public func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    PushTokenReceiver.shared.deliver(deviceToken.map { String(format: "%02x", $0) }.joined())
  }

  public func application(
    _ application: UIApplication,
    didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    PushTokenReceiver.shared.deliver(nil)
  }

  public func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    // A completion or failure about the thread on screen is listed without a
    // banner or sound; an approval or waiting alert about it still shows one.
    let info = notification.request.content.userInfo
    let quietKind = ["completion", "failure"].contains(info["kind"] as? String ?? "")
    if quietKind, let link = info["url"] as? String, ForegroundThread.isOpen(deepLink: link) {
      completionHandler([.list])
      return
    }
    completionHandler([.banner, .list])
  }

  public func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    // Review and Reply are the only actions; each opens the thread at its card
    // or with its composer focused, and any other action id does nothing.
    let focus: String
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier: focus = ""
    case Self.reviewAction: focus = "?focus=card"
    case Self.replyAction: focus = "?focus=composer"
    default: return
    }
    guard let link = response.notification.request.content.userInfo["url"] as? String,
      link.hasPrefix("octant://hosts/") || link == "octant://inbox", !link.contains("?"),
      let url = URL(string: link + focus)
    else { return }
    DispatchQueue.main.async { UIApplication.shared.open(url) }
  }
}
