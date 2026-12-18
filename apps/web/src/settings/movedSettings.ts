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
  { from: "host", setting: "host-automation-notifications", to: "general" },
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
  // The public entrance's controls sat on Remote access, which was full; they
  // have their own page.
  ...["hub-public-entrance", "hub-public-funnel"].map((setting) => ({
    from: "remote-access" as const,
    setting,
    to: "public-entrance" as const,
  })),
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
  { from: "host", setting: "data-map", to: "data" },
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
 * or without a setting. Profile and Notifications each held one or two
 * controls and Access was the other half of what an agent may touch and
 * reach, so the sidebar listed three pages a person rarely needed alone.
 * Device tools, GitHub, Linear, To-dos and Web search held one to three
 * settings each, and Chat and Work each held a single section of defaults.
 */
const MERGED_PAGES: Readonly<Partial<Record<SettingsSectionId, SettingsSectionId>>> = {
  profile: "general",
  notifications: "general",
  access: "permissions",
  chat: "chat-work",
  work: "chat-work",
  "device-tools": "computer-use",
  github: "integrations",
  linear: "integrations",
  "web-search": "integrations",
  todos: "data",
};

/** The link as today's pages answer it, whichever layout it was written for. */
export function currentSettingsLink(link: SettingsDeepLink): SettingsDeepLink {
  const moved = MOVED_SETTINGS.find(
    (entry) => entry.from === link.section && entry.setting === link.setting,
  );
  const section = moved === undefined ? link.section : moved.to;
  const merged = MERGED_PAGES[section] ?? section;
  const setting = moved?.toSetting ?? link.setting;
  if (merged === link.section && setting === link.setting) return link;
  return { ...link, section: merged, ...(setting === undefined ? {} : { setting }) };
}
