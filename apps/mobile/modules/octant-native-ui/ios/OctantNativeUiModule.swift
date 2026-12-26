// Native iOS Quick Look file previews, hardware keyboard shortcut discovery,
// the iPad pointer's hover effect on workbench controls and rows, and the
// room the system's status items take on iPhone Duo's inner screen.
// Quick Look only opens files strictly inside the app's own Caches directory
// whose name starts with `octant-preview-`, matching the cache confinement used
// for video playback copies. Hardware keyboard shortcuts are exposed through
// real `UIKeyCommand` instances so holding Command on iPad shows them in the
// system shortcut list, and hardware Return-to-send intercepts only plain
// Return while leaving Shift-Return to insert a newline.

import ExpoModulesCore
import QuickLook
import UIKit

public final class OctantNativeUiModule: Module {
  private let previewer = QuickLookPresenter()

  public func definition() -> ModuleDefinition {
    Name("OctantNativeUi")

    AsyncFunction("previewFile") {
      (fileUri: String, _: String?, title: String?, promise: Promise) in
      self.previewer.present(
        fileUri: fileUri,
        title: title,
        from: self.appContext?.utilities?.currentViewController(),
        promise: promise
      )
    }.runOnQueue(.main)

    View(OctantKeyboardView.self) {
      Events("onShortcut")

      Prop("shortcutsEnabled") { (view: OctantKeyboardView, enabled: Bool) in
        view.shortcutsEnabled = enabled
      }

      Prop("returnToSend") { (view: OctantKeyboardView, enabled: Bool) in
        view.returnToSend = enabled
      }
    }

    View(OctantPointerView.self) {
      Prop("pointerEffect") { (view: OctantPointerView, effect: String) in
        view.effect = effect
      }

      Prop("pointerRadius") { (view: OctantPointerView, radius: Double) in
        view.radius = CGFloat(radius)
      }
    }

    View(OctantStatusAreaView.self) {
      Events("onHeight")
    }
  }
}

/// Says how far down the system's status items reach over this view. iPhone
/// Duo stacks them in a strip down its side, taller under a Live Activity, and
/// UIKit lays a view out again when the areas it asked about change.
///
/// The calls go by name because the areas came with iOS 27.1 and the module
/// also builds with earlier SDKs. Where the system names no area over the
/// view, it says nothing.
public final class OctantStatusAreaView: ExpoView {
  let onHeight = EventDispatcher()
  private var told: CGFloat?

  public override func layoutSubviews() {
    super.layoutSubviews()
    guard let height = coveredHeight(), height != told else { return }
    told = height
    onHeight(["height": Double(height)])
  }

  private func coveredHeight() -> CGFloat? {
    let query = NSSelectorFromString("reservedRegionsOfKind:")
    guard #available(iOS 27.1, *), responds(to: query),
      let kinds = NSClassFromString("UIViewReservedRegionKind") as? NSObject.Type,
      let covered = kinds.perform(NSSelectorFromString("occlusionRegionKind"))?
        .takeUnretainedValue(),
      let areas = perform(query, with: covered)?.takeUnretainedValue() as? [NSObject]
    else { return nil }
    return areas.compactMap { area -> CGFloat? in
      guard area.value(forKey: "active") as? Bool == true,
        let frame = area.value(forKey: "frame") as? CGRect, frame.intersects(bounds)
      else { return nil }
      return frame.maxY
    }.max()
  }
}

/// A React Native view the iPad pointer reacts to as it does to a system
/// control: a round button takes the highlight effect, a list row a hover
/// tint. React Native draws plain views, which the pointer passes over unseen.
public final class OctantPointerView: ExpoView, UIPointerInteractionDelegate {
  var effect: String = "hover"
  var radius: CGFloat = 12

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIPointerInteraction(delegate: self))
  }

  public func pointerInteraction(
    _ interaction: UIPointerInteraction,
    styleFor region: UIPointerRegion
  ) -> UIPointerStyle? {
    let parameters = UIPreviewParameters()
    parameters.visiblePath = UIBezierPath(roundedRect: bounds, cornerRadius: radius)
    let preview = UITargetedPreview(view: self, parameters: parameters)
    if effect == "highlight" {
      return UIPointerStyle(effect: .highlight(preview))
    }
    return UIPointerStyle(
      effect: .hover(preview, preferredTintMode: .overlay, prefersShadow: false, prefersScaledContent: false)
    )
  }
}

private final class CachedPreviewItem: NSObject, QLPreviewItem {
  let previewItemURL: URL?
  let previewItemTitle: String?

  init(url: URL, title: String?) {
    self.previewItemURL = url
    self.previewItemTitle = title
  }
}

private final class QuickLookPresenter: NSObject, QLPreviewControllerDataSource,
  QLPreviewControllerDelegate
{
  private var activeItem: CachedPreviewItem?
  private var activePromise: Promise?
  private var presentationId: Int = 0

  func present(
    fileUri: String,
    title: String?,
    from presenter: UIViewController?,
    promise: Promise
  ) {
    guard activePromise == nil,
      let presenter,
      presenter.viewIfLoaded?.window != nil,
      presenter.presentedViewController == nil,
      !presenter.isBeingDismissed
    else {
      promise.resolve("unavailable")
      return
    }
    guard let verifiedUrl = verifyCachedPreviewFile(fileUri) else {
      promise.resolve("invalid")
      return
    }
    let item = CachedPreviewItem(url: verifiedUrl, title: title)
    guard QLPreviewController.canPreview(item) else {
      promise.resolve("unsupported")
      return
    }
    let controller = QLPreviewController()
    controller.dataSource = self
    controller.delegate = self
    presentationId += 1
    let currentPresentationId = presentationId
    activeItem = item
    activePromise = promise
    presenter.present(controller, animated: true) { [weak self, weak controller] in
      guard let self, let controller, controller.presentingViewController == nil else { return }
      // UIKit refused presentation without invoking `previewControllerDidDismiss`.
      if self.presentationId == currentPresentationId, let pending = self.activePromise {
        self.activeItem = nil
        self.activePromise = nil
        pending.resolve("unavailable")
      }
    }
    // UIKit can also decline synchronously before scheduling the completion block.
    if controller.presentingViewController == nil && presenter.presentedViewController !== controller {
      activeItem = nil
      activePromise = nil
      promise.resolve("unavailable")
    }
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    activeItem == nil ? 0 : 1
  }

  func previewController(
    _ controller: QLPreviewController,
    previewItemAt index: Int
  ) -> QLPreviewItem {
    guard let activeItem else {
      return CachedPreviewItem(url: URL(fileURLWithPath: "/dev/null"), title: nil)
    }
    return activeItem
  }

  func previewControllerDidDismiss(_ controller: QLPreviewController) {
    let promise = activePromise
    activeItem = nil
    activePromise = nil
    promise?.resolve("presented")
  }
}

private func verifyCachedPreviewFile(_ fileUri: String) -> URL? {
  let files = FileManager.default
  guard let file = URL(string: fileUri), file.isFileURL,
    let cache = files.urls(for: .cachesDirectory, in: .userDomainMask).first
  else { return nil }
  let resolved = file.resolvingSymlinksInPath().standardizedFileURL
  let resolvedCache = cache.resolvingSymlinksInPath().standardizedFileURL
  let name = resolved.lastPathComponent
  guard resolved.deletingLastPathComponent().path == resolvedCache.path,
    name.hasPrefix("octant-preview-")
  else { return nil }
  var isDirectory: ObjCBool = false
  guard files.fileExists(atPath: resolved.path, isDirectory: &isDirectory), !isDirectory.boolValue
  else { return nil }
  return resolved
}

public final class OctantKeyboardView: ExpoView {
  let onShortcut = EventDispatcher()
  var shortcutsEnabled: Bool = false
  var returnToSend: Bool = false

  public override var keyCommands: [UIKeyCommand]? {
    var commands: [UIKeyCommand] = []
    if shortcutsEnabled {
      commands.append(contentsOf: [
        makeCommand(input: "n", modifiers: .command, title: "New thread", id: "new-thread"),
        makeCommand(input: "f", modifiers: .command, title: "Search threads", id: "search"),
        makeCommand(input: "k", modifiers: .command, title: "Go to anything", id: "quick-open"),
        makeCommand(input: "1", modifiers: .command, title: "Home", id: "tab-home"),
        makeCommand(input: "2", modifiers: .command, title: "Threads", id: "tab-threads"),
        makeCommand(input: "3", modifiers: .command, title: "Pull requests", id: "tab-prs"),
        makeCommand(input: "4", modifiers: .command, title: "Inbox", id: "tab-inbox"),
        makeCommand(input: ".", modifiers: .command, title: "Stop turn", id: "stop-turn"),
        makeCommand(input: "i", modifiers: .command, title: "Toggle inspector", id: "toggle-inspector"),
        makeCommand(
          input: "j",
          modifiers: [.command, .shift],
          title: "Next thread that needs you",
          id: "next-waiting-thread"
        ),
        makeCommand(input: "\r", modifiers: .command, title: "Send message", id: "send"),
      ])
    }
    if returnToSend {
      // Intercepts plain Return from a hardware keyboard while leaving
      // Shift+Return (which carries `.shift`) to insert a newline in UITextView.
      let returnCommand = makeCommand(
        input: "\r",
        modifiers: [],
        title: "Send message",
        id: "return"
      )
      returnCommand.wantsPriorityOverSystemBehavior = true
      commands.append(returnCommand)
    }
    return commands.isEmpty ? nil : commands
  }

  private func makeCommand(
    input: String,
    modifiers: UIKeyModifierFlags,
    title: String,
    id: String
  ) -> UIKeyCommand {
    UIKeyCommand(
      title: title,
      action: #selector(handleKeyCommand(_:)),
      input: input,
      modifierFlags: modifiers,
      propertyList: id
    )
  }

  @objc private func handleKeyCommand(_ command: UIKeyCommand) {
    guard let id = command.propertyList as? String else { return }
    onShortcut(["id": id])
  }
}
