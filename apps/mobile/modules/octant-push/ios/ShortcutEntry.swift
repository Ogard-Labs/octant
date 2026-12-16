import Foundation

// An OpenIntent runs in the foreground app, possibly before the JS bundle
// has loaded. Keep only the last navigation request, in memory, until the
// listener above the vault is ready. No system URL dispatch or shared inbox.
@MainActor
public enum ShortcutEntry {
  nonisolated static let controlKind = "OctantOpenControl"
  private static var pending: String?
  static var onChange: (() -> Void)? {
    didSet { if pending != nil { onChange?() } }
  }

  public static func open(_ link: String) {
    pending = link
    onChange?()
  }

  static func take() -> String? {
    defer { pending = nil }
    return pending
  }

  // The exact same privacy-checked names and encoded IDs as the widget.
  nonisolated public static func savedViews() -> [(link: String, label: String)] {
    WidgetActivityView.options(in: WidgetSnapshotStore.load()).dropFirst().compactMap { view in
      guard let link = view.openURL() else { return nil }
      return (link.absoluteString, [view.title, view.subtitle].compactMap { $0 }.joined(separator: " · "))
    }
  }
}
