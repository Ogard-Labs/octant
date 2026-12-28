import AppIntents
internal import OctantPush

struct OpenProject: AppIntent {
  static let title: LocalizedStringResource = "Open Project"
  static let description = IntentDescription("Choose a project in Octant after unlocking.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    ShortcutEntry.open("octant://projects")
    return .result()
  }
}

struct StartDraft: AppIntent {
  static let title: LocalizedStringResource = "Start Draft"
  static let description = IntentDescription("Open a new thread to write a draft. Nothing is sent.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    ShortcutEntry.open("octant://new-thread")
    return .result()
  }
}

struct ReviewDecisions: AppIntent {
  static let title: LocalizedStringResource = "Review Decisions"
  static let description = IntentDescription("Open Activity to review pending decisions.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    ShortcutEntry.open("octant://activity")
    return .result()
  }
}

struct OctantShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenProject(), phrases: ["Open a project in \(.applicationName)"],
      shortTitle: "Open Project", systemImageName: "folder"
    )
    AppShortcut(
      intent: StartDraft(), phrases: ["Start a draft in \(.applicationName)"],
      shortTitle: "Start Draft", systemImageName: "square.and.pencil"
    )
    AppShortcut(
      intent: ReviewDecisions(), phrases: ["Review decisions in \(.applicationName)"],
      shortTitle: "Review Decisions", systemImageName: "checklist"
    )
  }
}
