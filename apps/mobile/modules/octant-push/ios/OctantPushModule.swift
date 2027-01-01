// The phone's side of push notifications on iOS, as the Expo module the push
// port calls: the system's permission, the Apple push token, the keys computers
// seal alerts to, and tracking which paired computers have been forgotten so
// the notification service extension hides late alerts after removal. It also
// keeps the per-computer Live Activity: the one the app starts itself, the
// token a computer starts one with while the app is closed, and the end of any
// card for a computer the phone no longer follows.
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

    Events("onLiveStatusPushToken", "onLiveStatusStartToken", "onShortcut")

    OnStartObserving("onShortcut") { [weak self] in
      Task { @MainActor [weak self] in
        ShortcutEntry.onChange = { [weak self] in self?.sendEvent("onShortcut") }
      }
    }
    OnStopObserving("onShortcut") {
      Task { @MainActor in ShortcutEntry.onChange = nil }
    }
    AsyncFunction("takeShortcut") { () async -> String? in
      await ShortcutEntry.take()
    }

    Function("isSupported") { () -> Bool in
      #if targetEnvironment(simulator)
        return false
      #else
        // The build's config plugin writes this key only when the app was made
        // with the push entitlement and the notification extension.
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

    // Whether a computer can start this phone's Live Activity by push. The
    // card it starts is updated and ended over a broadcast channel, which is
    // iOS 18; a build without the push capability is never given the token.
    Function("isLiveStatusStartSupported") { () -> Bool in
      #if targetEnvironment(simulator)
        return false
      #else
        #if canImport(ActivityKit)
          if #available(iOS 18.0, *) {
            let built = Bundle.main.object(forInfoDictionaryKey: "OctantPushEnabled") as? Bool
            return built == true && ActivityAuthorizationInfo().areActivitiesEnabled
          }
        #endif
        return false
      #endif
    }

    OnStartObserving("onLiveStatusStartToken") { [weak self] in
      LiveStatusStartTokens.shared.observe { [weak self] token in
        self?.sendEvent("onLiveStatusStartToken", ["token": token])
      }
    }
    OnStopObserving("onLiveStatusStartToken") {
      LiveStatusStartTokens.shared.observe(nil)
    }

    // The token a computer starts this phone's Live Activity with, as
    // lowercase hex, or nil when the system gave none in five seconds.
    AsyncFunction("liveStatusStartToken") { () async -> String? in
      await LiveStatusStartTokens.shared.current(timeout: 5)
    }

    // The push token of each Live Activity this phone started itself, by
    // computer. A card a computer started has none: it follows a channel.
    AsyncFunction("liveStatusActivityTokens") { () async -> [String: String] in
      var tokens: [String: String] = [:]
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          for activity in Activity<AgentActivityAttributes>.activities {
            let state = activity.activityState
            guard state == .active || state == .stale,
              LiveStatusHosts.follows(activity.attributes.hostId), let token = activity.pushToken
            else {
              continue
            }
            tokens[activity.attributes.hostId] = token.map { String(format: "%02x", $0) }.joined()
          }
        }
      #endif
      return tokens
    }

    // Writes which computers this phone follows live status for and ends every
    // card for a computer that is not among them, whoever started it.
    AsyncFunction("setLiveStatusHosts") { (hostIds: [String]) async -> Bool in
      LiveStatusHosts.write(hostIds)
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          await LiveStatusWatcher.endUnfollowed()
        }
      #endif
      return true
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

    // The public half of the key one computer seals this phone's alerts to,
    // made on first use. Nil on iOS 16, which could not open what is sealed
    // to it, and in a build whose extension could not read the key.
    AsyncFunction("textKey") { (hostId: String, deviceId: String) -> String? in
      guard SealedPushText.canOpen else { return nil }
      return NotificationKeyVault()?.publicKey(hostId: hostId, deviceId: deviceId)
    }

    // The names this phone knows its paired computers by, for a Live Activity
    // whose computer left its own out.
    AsyncFunction("setComputerNames") { (names: [String: String]) -> Bool in
      ComputerNames.write(names)
    }

    // Starts or updates this computer's Live Activity from the app's own
    // session and emits ActivityKit push token updates so the host can also
    // push directly when credentials are configured. Answers whether a card
    // shows the state it was given.
    AsyncFunction("updateLiveStatus") { (hostId: String, payloadJson: String) async -> Bool in
      #if canImport(ActivityKit)
        guard #available(iOS 16.2, *),
          LiveStatusHosts.follows(hostId),
          let data = payloadJson.data(using: .utf8),
          let props = try? JSONDecoder().decode(LiveStatusProps.self, from: data),
          props.hostId == hostId
        else { return false }

        let state = AgentActivityAttributes.ContentState(name: "AgentActivity", props: props)
        let staleDate = WidgetSnapshotStore.parseISO(props.staleAt)
        let content = ActivityContent(state: state, staleDate: staleDate)

        let activity: Activity<AgentActivityAttributes>
        if let existing = Activity<AgentActivityAttributes>.activities.first(where: {
          $0.attributes.hostId == hostId
            && ($0.activityState == .active || $0.activityState == .stale)
        }) {
          await existing.update(content)
          activity = existing
        } else {
          // Rested work alone starts no card, as on the computer: one the
          // computer ended, or the person swiped away, does not come back for it.
          guard props.counts.working > 0 || props.counts.needsYou > 0 else { return false }
          guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
          let attributes = AgentActivityAttributes(hostId: hostId)
          do {
            activity = try Activity<AgentActivityAttributes>.request(
              attributes: attributes,
              content: content,
              pushType: .token
            )
          } catch {
            return false
          }
        }

        // The person may have turned this computer off while ActivityKit worked.
        guard LiveStatusHosts.follows(hostId) else {
          await activity.end(nil, dismissalPolicy: .immediate)
          return false
        }
        self.watchActivityToken(hostId: hostId, activity: activity)
        return true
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
      if saved { Self.reloadStatus() }
      return saved
    }

    AsyncFunction("removeWidgetHost") { (hostId: String) async -> Bool in
      let removed = WidgetSnapshotStore.removeHost(hostId)
      if removed { Self.reloadStatus() }
      return removed
    }

    // The app's words for what the system draws, written at each start. Only a
    // change of language redraws anything.
    AsyncFunction("setOutsideWords") { (json: String) async -> Bool in
      guard let changed = OutsideWords.save(Data(json.utf8)) else { return false }
      if changed {
        OctantPushAppDelegateSubscriber.offerNotificationActions()
        Self.reloadStatus()
        #if canImport(WidgetKit)
          WidgetCenter.shared.reloadTimelines(ofKind: UsageWidgetSnapshotStore.widgetKind)
        #endif
      }
      return true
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
    // rows for one computer, deletes the key it sealed alerts to, and marks it
    // forgotten in the shared App Group so late alerts from that computer are
    // replaced with a generic placeholder.
    AsyncFunction("forgetHost") { (hostId: String) async -> Bool in
      let center = UNUserNotificationCenter.current()
      let delivered = await center.deliveredNotifications()
      let identifiers = delivered.filter {
        $0.request.content.threadIdentifier == hostId
      }.map { $0.request.identifier }
      center.removeDeliveredNotifications(withIdentifiers: identifiers)
      await self.endLiveActivities(for: hostId)
      _ = WidgetSnapshotStore.removeHost(hostId)
      Self.reloadStatus()
      let keyForgotten = NotificationKeyVault()?.forget(hostId: hostId) ?? true
      return ForgottenHostStore.forget(hostId: hostId) && keyForgotten
    }
  }

  private static func reloadStatus() {
    #if canImport(WidgetKit)
      WidgetCenter.shared.reloadAllTimelines()
      if #available(iOS 18.0, *) {
        ControlCenter.shared.reloadControls(ofKind: ShortcutEntry.controlKind)
      }
    #endif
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
          guard LiveStatusHosts.follows(hostId) else { break }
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

/// The token a computer starts this phone's Live Activity with. The system
/// hands it over through a sequence the app watches from launch; whoever asks
/// before it has arrived waits a moment for it. Everything it keeps is read
/// and written under its lock, which is what lets it cross threads.
final class LiveStatusStartTokens: @unchecked Sendable {
  static let shared = LiveStatusStartTokens()

  private let lock = NSLock()
  private var latest: String?
  private var listener: ((String) -> Void)?
  private var waiting: [UUID: CheckedContinuation<String?, Never>] = [:]

  func observe(_ listener: ((String) -> Void)?) {
    lock.lock()
    self.listener = listener
    lock.unlock()
  }

  func deliver(_ token: String) {
    lock.lock()
    let changed = latest != token
    latest = token
    let continuations = waiting
    waiting = [:]
    let listener = self.listener
    lock.unlock()
    for continuation in continuations.values { continuation.resume(returning: token) }
    if changed { listener?(token) }
  }

  func current(timeout: TimeInterval) async -> String? {
    if let known = known() { return known }
    return await withCheckedContinuation { continuation in
      let id = UUID()
      lock.lock()
      if let latest {
        lock.unlock()
        continuation.resume(returning: latest)
        return
      }
      waiting[id] = continuation
      lock.unlock()
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [weak self] in
        self?.expire(id)
      }
    }
  }

  private func known() -> String? {
    lock.lock()
    defer { lock.unlock() }
    if latest == nil {
      #if canImport(ActivityKit)
        if #available(iOS 17.2, *), let token = Activity<AgentActivityAttributes>.pushToStartToken {
          latest = token.map { String(format: "%02x", $0) }.joined()
        }
      #endif
    }
    return latest
  }

  private func expire(_ id: UUID) {
    lock.lock()
    let continuation = waiting.removeValue(forKey: id)
    lock.unlock()
    continuation?.resume(returning: nil)
  }
}

#if canImport(ActivityKit)
  /// Follows what the system tells the app about Live Activities it did not
  /// start itself: the token a computer starts one with, and each card a push
  /// started. It runs from launch, so it also runs when the system wakes the
  /// app in the background for a card that just arrived.
  @available(iOS 16.2, *)
  enum LiveStatusWatcher {
    private static let lock = NSLock()
    private static var started = false

    static func start() {
      lock.lock()
      let first = !started
      started = true
      lock.unlock()
      guard first else { return }

      Task {
        await endUnfollowed()
        for await activity in Activity<AgentActivityAttributes>.activityUpdates {
          if !LiveStatusHosts.follows(activity.attributes.hostId) {
            await activity.end(nil, dismissalPolicy: .immediate)
          }
        }
      }
      if #available(iOS 17.2, *) {
        Task {
          for await token in Activity<AgentActivityAttributes>.pushToStartTokenUpdates {
            LiveStatusStartTokens.shared.deliver(token.map { String(format: "%02x", $0) }.joined())
          }
        }
      }
    }

    /// Ends every card for a computer this phone does not follow.
    static func endUnfollowed() async {
      for activity in Activity<AgentActivityAttributes>.activities
      where !LiveStatusHosts.follows(activity.attributes.hostId) {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }
#endif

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
    Self.offerNotificationActions()
    #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        LiveStatusWatcher.start()
      }
    #endif
    if let shortcutItem = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem {
      Self.openQuickAction(shortcutItem)
    }
    return true
  }

  /// The buttons on a notification, named in the app's language.
  static func offerNotificationActions() {
    let categories = DirectNotificationCategory.allCases.map { category in
      UNNotificationCategory(
        identifier: category.identifier,
        actions: category.actions.map { action in
          UNNotificationAction(
            identifier: action.identifier, title: action.title,
            options: [.foreground, .authenticationRequired])
        },
        intentIdentifiers: [], options: [])
    }
    UNUserNotificationCenter.current().setNotificationCategories(Set(categories))
  }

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
    case "octant.quick-action.new-thread", "octant.quick-action.new-chat": link = "octant://new-thread"
    case "octant.quick-action.inbox": link = "octant://inbox"
    default: link = nil
    }
    guard let link else { return false }
    Task { @MainActor in ShortcutEntry.open(link) }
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
    let content = response.notification.request.content
    let action = response.actionIdentifier
    guard let kind = content.userInfo["kind"] as? String,
      let deepLink = content.userInfo["url"] as? String,
      let link = DirectNotificationParser.responseLink(
        kind: kind, hostId: content.threadIdentifier, deepLink: deepLink,
        categoryIdentifier: content.categoryIdentifier,
        actionIdentifier: action == UNNotificationDefaultActionIdentifier ? nil : action,
        forgottenHosts: ForgottenHostStore.readForgottenHosts()
      ),
      let url = URL(string: link)
    else { return }
    DispatchQueue.main.async { UIApplication.shared.open(url) }
  }
}
