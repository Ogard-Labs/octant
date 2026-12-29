import AppIntents
import Foundation
#if canImport(OctantPush)
  internal import OctantPush
#endif

@available(iOS 18.0, *)
struct OctantDestination: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Destination"
  static let defaultQuery = OctantDestinations()
  static var decisions: Self {
    Self(id: "octant://activity", title: OutsideWords.text("Review Decisions"), symbol: "checklist")
  }
  static var projects: Self {
    Self(id: "octant://projects", title: OutsideWords.text("Open Project"), symbol: "folder")
  }
  static var draft: Self {
    Self(id: "octant://new-thread", title: OutsideWords.text("Start Draft"), symbol: "square.and.pencil")
  }
  let id: String
  let title: String
  let symbol: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", image: .init(systemName: symbol))
  }
}

@available(iOS 18.0, *)
struct OctantDestinations: EntityQuery {
  func defaultResult() async -> OctantDestination? { .decisions }

  func suggestedEntities() async throws -> [OctantDestination] {
    [.decisions, .projects, .draft] + ShortcutEntry.savedViews().map {
      OctantDestination(id: $0.link, title: $0.label, symbol: "line.3.horizontal.decrease.circle")
    }
  }

  func entities(for identifiers: [String]) async throws -> [OctantDestination] {
    let options = try await suggestedEntities()
    return identifiers.compactMap { id in
      // A saved control still looks up its original entity identifier.
      if id == "octant://new-chat" {
        let draft = OctantDestination.draft
        return OctantDestination(id: id, title: draft.title, symbol: draft.symbol)
      }
      if let option = options.first(where: { $0.id == id }) { return option }
      // Preserve a removed selection, including when the widget cache was
      // evicted. Activity checks the exact ID again after unlock.
      guard id.hasPrefix("octant://threads/view/") else { return nil }
      return OctantDestination(id: id, title: OutsideWords.text("View unavailable"), symbol: "questionmark.folder")
    }
  }
}

// Both the widget and the app must declare the same OpenIntent for iOS to
// launch the app from Control Center or the Lock Screen.
@available(iOS 18.0, *)
struct OpenOctantDestination: OpenIntent {
  static let title: LocalizedStringResource = "Open Octant Destination"
  static let isDiscoverable = false
  @Parameter(title: "Destination") var target: OctantDestination

  init() {}
  init(_ destination: OctantDestination) { target = destination }

  @MainActor
  func perform() async throws -> some IntentResult {
    ShortcutEntry.open(target.id)
    return .result()
  }
}
