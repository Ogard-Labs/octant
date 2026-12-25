import type { SettingsDeepLink, SettingsSectionId } from "@octant/contracts";

/**
 * Settings that moved to another page keep answering the links that name
 * their old one: an empty state, a doc, or a remote client built against the
 * earlier layout still lands on the control.
 */
const MOVED_SETTINGS: ReadonlyArray<{
  readonly from: SettingsSectionId;
  readonly setting: string;
  readonly to: SettingsSectionId;
  readonly toSetting?: string;
}> = [
  // Providers & Models was 4,400px long and its last half was not about
  // providers. The jobs Octant runs on a model went to Octant Harness, and
  // from there, with Navigator's model, to a page of their own: neither
  // configures the built-in harness (maintainer decision, 2026-12-23).
  ...(["providers", "harness"] as const).flatMap((from) =>
    [
      "automatic-model-thread-title",
      "automatic-model-thread-title-model",
      "automatic-model-judge",
      "automatic-model-memory",
      "automatic-model-decision-review",
    ].map((setting) => ({ from, setting, to: "navigator" as const })),
  ),
  { from: "harness", setting: "default-model", to: "navigator" },
  { from: "harness", setting: "vision-reviewer", to: "navigator" },
  // The selector that picks whose settings a page edits went with them. The
  // rest of Octant Harness is on Orchestration, where a link to the old page
  // lands by itself.
  {
    from: "harness",
    setting: "harness-computer",
    to: "orchestration",
    toSetting: "orchestration-computer",
  },
  // A coordinator's settings are on one page with the roles its workers use.
  ...[
    "code-coordinator-starting",
    "code-coordinator-show-workers",
    "code-coordinator-open-workers",
  ].map((setting) => ({ from: "code" as const, setting, to: "orchestration" as const })),
  // Notifications had grown General past 4,900px; they have their own page
  // again, with the phone and automation alerts that sat on General and Host.
  ...["desktop-notifications", "desktop-notifications-in-app", "host-phone-notifications"].map(
    (setting) => ({ from: "general" as const, setting, to: "notifications" as const }),
  ),
  ...(["general", "host"] as const).map((from) => ({
    from,
    setting: "host-automation-notifications",
    to: "notifications" as const,
  })),
  ...["your-instructions", "orchestration-instructions"].map((setting) => ({
    from: "general" as const,
    setting,
    to: "chat-work" as const,
  })),
  // Data & storage was 6,400px long: what the agent's Browser keeps has a page
  // of its own, and where each file lives sits with the other diagnostics.
  ...[
    "browser-accounts",
    "browser-profiles",
    "browser-upload-permissions",
    "browser-download-permissions",
    "browser-session-permissions",
    "persistent-browser-owner",
    "browser-flows",
    "browser-extensions",
  ].map((setting) => ({ from: "data" as const, setting, to: "browser" as const })),
  // Browser uploads, downloads and captures joined the Browser page once it
  // had one; Permissions keeps what an agent may do, not what the Browser keeps.
  ...[
    "browser-agent-downloads",
    "browser-transfer-file-limit",
    "browser-held-download-limit",
    "browser-upload-file-count-limit",
    "browser-captures-per-thread",
  ].map((setting) => ({ from: "permissions" as const, setting, to: "browser" as const })),
  ...(["host", "data"] as const).map((from) => ({
    from,
    setting: "data-map",
    to: "diagnostics" as const,
  })),
  ...["save-diagnostics", "export-diagnostics", "journal-growth"].map((setting) => ({
    from: "host" as const,
    setting,
    to: "diagnostics" as const,
  })),
  { from: "host", setting: "workflows", to: "experimental" },
  {
    from: "providers",
    setting: "provider-claude-code-mode",
    to: "experimental",
    toSetting: "claude-code-mode",
  },
  ...["thread-folders", "thread-folders-agent-proposals", "thread-folders-auto-file"].map(
    (setting) => ({ from: "sidebar" as const, setting, to: "experimental" as const }),
  ),
  ...(["public-entrance", "remote-access"] as const).flatMap((from) =>
    [
      "hub-public-entrance",
      "hub-public-funnel",
      "hub-public-standby",
      "hub-visitor-links",
      "hub-webhook-endpoints",
      "hub-device-relay",
    ].map((setting) => ({
      from,
      setting,
      to: "experimental" as const,
      toSetting: setting.startsWith("hub-public-") ? "hub-public-entrance" : setting,
    })),
  ),
  {
    from: "remote-access",
    setting: "remote-pairing-code",
    to: "remote-access",
    toSetting: "remote-pairing",
  },
  // Worktree controls and inventories moved from Code into their own page once
  // Code reached its setting cap.
  ...[
    "code-worktree-branch-prefix",
    "code-worktree-branch-naming",
    "code-worktree-cleanup-archive",
    "code-worktree-cleanup-merged",
    "code-worktree-cleanup-inactivity",
    "code-worktree-cleanup-days",
    "archived-worktrees",
    "cleaned-up-worktrees",
    "host-worktrees",
  ].map((setting) => ({ from: "code" as const, setting, to: "worktrees" as const })),
  ...["public-links", "public-link-service", "browser-site-approvals", "tool-approvals"].map(
    (setting) => ({ from: "data" as const, setting, to: "permissions" as const }),
  ),
  { from: "general", setting: "marketplace-fetches", to: "skills" },
  // Every compaction rule sits on one page, so each can differ per provider
  // account (maintainer decision, 2026-12-14).
  ...[
    "auto-compact-octant",
    "auto-compact-runtime",
    "auto-compact-idle",
    "claude-quiet-compaction",
    "auto-compact-limit",
    "background-compaction",
  ].map((setting) => ({ from: "general" as const, setting, to: "compaction" as const })),
  { from: "providers", setting: "claude-cache-compaction", to: "compaction" },
  // Model endpoints are providers, set up by the same Add provider flow, so
  // they moved from Octant Harness to Providers & Models (maintainer
  // decision, 2026-12-17).
  { from: "harness", setting: "model-endpoints", to: "providers" },
  // An endpoint's cloud-session switch is on its own page, and Azure
  // deployments are its model IDs, so each answers its section's link.
  {
    from: "harness",
    setting: "provider-cloud-sessions",
    to: "providers",
    toSetting: "model-endpoints",
  },
  {
    from: "providers",
    setting: "provider-deployment-ids",
    to: "providers",
    toSetting: "provider-manual-model-ids",
  },
  { from: "chat", setting: "chat-searxng-url", to: "integrations" },
  { from: "appearance", setting: "stream-replies", to: "chat-work" },
  { from: "appearance", setting: "project-view-switcher", to: "code" },
  ...[
    "sidebar-width",
    "sidebar-destinations",
    "sidebar-more",
    "mode-switcher",
    "thread-provider-icons",
    "sidebar-background",
  ].map((setting) => ({ from: "appearance" as const, setting, to: "sidebar" as const })),
  ...[
    "sidebar-projects-branch",
    "sidebar-projects-pull-request",
    "sidebar-projects-last-updated",
    "sidebar-projects-status",
  ].flatMap((setting) => [
    {
      from: "appearance" as const,
      setting,
      to: "sidebar" as const,
      toSetting: "sidebar-projects-rows",
    },
    {
      from: "sidebar" as const,
      setting,
      to: "sidebar" as const,
      toSetting: "sidebar-projects-rows",
    },
  ]),
  ...[
    "sidebar-activity-project",
    "sidebar-activity-branch",
    "sidebar-activity-pull-request",
    "sidebar-activity-last-updated",
    "sidebar-activity-status",
  ].flatMap((setting) => [
    {
      from: "appearance" as const,
      setting,
      to: "sidebar" as const,
      toSetting: "sidebar-activity-rows",
    },
    {
      from: "sidebar" as const,
      setting,
      to: "sidebar" as const,
      toSetting: "sidebar-activity-rows",
    },
  ]),
  { from: "host", setting: "thread-retention", to: "data" },
  // Permissions held fifty settings; the counts and waits that bound what an
  // agent does unattended became a page of their own.
  ...[
    "tool-steps-per-turn",
    "tool-steps-per-turn-full-access",
    "runtime-turns-per-turn",
    "thread-wakeups-waiting",
    "thread-wakeups-run-missed",
    "message-wakes-per-hour",
    "message-wake-rounds",
    "thread-messages-per-turn",
    "sibling-thread-reads-per-turn",
    "sibling-thread-waits-per-turn",
    "coordinators-per-project",
    "pull-request-watch-wakes",
    "pull-request-watch-days",
    "auto-fix-attempts",
    "browser-wait-limit",
    "child-run-wait-limit",
    "shield-denials-in-a-row",
    "shield-denials-per-thread",
    "follow-up-lateness-limit",
    "tooling-command-confirm",
    "agent-routines-start-active",
  ].map((setting) => ({ from: "permissions" as const, setting, to: "limits" as const })),
  // General opened on ten rows about the computer's load, ahead of who you
  // are; they sit with the host's other limits now.
  ...[
    "resource-limits",
    "resource-maxCommands",
    "resource-maxWorkers",
    "resource-maxAgents",
    "resource-cpuTargetPercent",
    "resource-memoryReservePercent",
    "resource-save",
    "resource-pause",
    "resource-keepAwake",
    "resource-refresh",
  ].map((setting) => ({ from: "general" as const, setting, to: "host" as const })),
  // Appearance held forty settings answering three questions: which colours
  // and material, what is drawn behind the window, and how text is set.
  ...[
    "app-background",
    "app-background-motion",
    "app-background-effect",
    "app-background-effect-cell",
    "app-background-scene",
    "app-background-effect-tones",
    "app-background-characters",
    "app-background-character-pattern",
    "app-background-character-density",
    "app-background-character-speed",
    "app-background-photo",
    "app-background-photo-opacity",
    "app-background-scope",
  ].map((setting) => ({ from: "appearance" as const, setting, to: "background" as const })),
  ...[
    "transcript-text-size",
    "transcript-width",
    "reply-detail",
    "appearance.typography.smoothing",
    "appearance.typography.ui.family",
    "appearance.typography.ui.size",
    "appearance.typography.editor.family",
    "appearance.typography.editor.size",
    "appearance.typography.editor.line-height",
    "appearance.typography.editor.ligatures",
    "appearance.typography.terminal.family",
    "appearance.typography.terminal.size",
    "appearance.typography.terminal.line-height",
    "appearance.typography.terminal.ligatures",
  ].map((setting) => ({ from: "appearance" as const, setting, to: "text" as const })),
];

/**
 * Pages that were folded into another keep answering their own links, with
 * or without a setting. Profile held one control and Access was the other
 * half of what an agent may touch and reach, so the sidebar listed pages a
 * person rarely needed alone. Public entrance was four nearly empty groups
 * that waited on one switch.
 * Device tools, GitHub, Linear, To-dos and Web search held one to three
 * settings each, and Chat and Work each held a single section of defaults.
 * Octant Harness was left with one setting once the settings every provider
 * uses moved to Orchestration.
 */
const MERGED_PAGES: Readonly<Partial<Record<SettingsSectionId, SettingsSectionId>>> = {
  profile: "general",
  access: "permissions",
  chat: "chat-work",
  work: "chat-work",
  "device-tools": "computer-use",
  github: "integrations",
  linear: "integrations",
  "web-search": "integrations",
  todos: "data",
  "public-entrance": "experimental",
  // Everything on Octant Harness works on every provider, so it left the page
  // named for the built-in harness. The Advisor, the one setting that is the
  // harness's own, sits with the model endpoints on Providers & Models.
  harness: "orchestration",
};

/** The link as today's pages answer it, whichever layout it was written for. */
export function currentSettingsLink(
  link: SettingsDeepLink,
  workflowsEnabled = true,
): SettingsDeepLink {
  if (!workflowsEnabled && link.section === "limits" && link.setting?.startsWith("workflow-")) {
    return { section: "experimental", setting: "workflows" };
  }
  const moved = MOVED_SETTINGS.find(
    (entry) => entry.from === link.section && entry.setting === link.setting,
  );
  const section = moved === undefined ? link.section : moved.to;
  const merged = MERGED_PAGES[section] ?? section;
  const setting = moved?.toSetting ?? link.setting;
  if (merged === link.section && setting === link.setting) return link;
  return { ...link, section: merged, ...(setting === undefined ? {} : { setting }) };
}
