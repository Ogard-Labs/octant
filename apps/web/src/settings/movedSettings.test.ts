import type { SettingsSectionId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { currentSettingsLink } from "./movedSettings";
import { octantSettingsRegistry } from "./octantSettingsRegistry";
import { resolveDeepLink, settingId } from "./registry";

const capabilities = { nativeBoundsAvailable: true, sidebarVibrancySupported: true };

/**
 * The pages that were folded or split, with the settings each held the day
 * before (2026-11-25). A link written against that layout names one of these
 * pairs: an empty state, a doc, a paired device on an earlier build.
 */
const PAGES_BEFORE_THE_REGROUPING: Readonly<
  Partial<Record<SettingsSectionId, ReadonlyArray<string>>>
> = {
  chat: [
    "stream-replies",
    "chat-default-model",
    "chat-fallback-model",
    "chat-personality",
    "chat-research-enabled",
    "chat-research-backend",
    "chat-restart-continuation",
  ],
  work: ["work-default-model", "work-default-access", "work-strict", "work-restart-continuation"],
  providers: [
    "automatic-model-thread-title",
    "automatic-model-thread-title-model",
    "automatic-model-judge",
    "automatic-model-memory",
    "automatic-model-decision-review",
  ],
  "device-tools": ["managed-tools-automatic-updates", "managed-tools-update-check"],
  github: ["github-connection", "github-logout"],
  linear: ["linear-connection", "linear-projects", "linear-disconnect"],
  todos: ["todo-list-host"],
  "web-search": ["web-search-policy", "web-search-provider-search", "web-search-add"],
  general: [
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
    "enable-chat",
    "enable-work",
    "next-message-suggestions",
    "next-message-suggestions-chat",
    "next-message-suggestions-work",
    "next-message-suggestions-code",
    "background-host",
    "open-at-login",
    "app-updates",
    "quit-shortcut-second-press",
    "default-folder",
    "put-away-when-done",
    "completed-thread-archive",
    "auto-compact-octant",
    "auto-compact-runtime",
    "auto-compact-idle",
    "auto-compact-limit",
    "background-compaction",
    "app-update-automatic-checks",
    "app-update-ring",
    "app-update-nightly",
    "app-nightly-data",
    "app-nightly-test-data",
    "user-profile",
    "your-instructions",
    "orchestration-instructions",
    "host-phone-notifications",
    "host-automation-notifications",
  ],
  appearance: [
    "sidebar-material",
    "glass-tint",
    "transcript-text-size",
    "transcript-width",
    "reply-detail",
    "app-background",
    "appearance.scheme.light-preset",
    "appearance.scheme.dark-preset",
    "appearance.custom",
    "appearance.density",
    "appearance.typography.smoothing",
    "appearance.scheme.style",
    "appearance.typography.ui.family",
    "appearance.typography.editor.family",
    "appearance.typography.terminal.family",
    "appearance.accessibility.increased-contrast",
    "appearance.theme-import-export",
    "reset-appearance",
    "appearance.scheme.accent",
    "appearance.accessibility.reduced-motion",
    "appearance.accessibility.reduced-transparency",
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
    "appearance.typography.ui.size",
    "appearance.typography.editor.size",
    "appearance.typography.editor.line-height",
    "appearance.typography.editor.ligatures",
    "appearance.typography.terminal.size",
    "appearance.typography.terminal.line-height",
    "appearance.typography.terminal.ligatures",
  ],
  permissions: [
    "sandbox-restrictions",
    "sandbox-policy-summary",
    "sandbox-policy-folders",
    "sandbox-policy-add-folder",
    "sandbox-policy-blocked-actions",
    "sandbox-policy-network",
    "sandbox-policy-services",
    "sandbox-policy-local-services",
    "sandbox-policy-credentials",
    "protected-files",
    "protected-files-add",
    "blocked-tools",
    "blocked-tools-add",
    "public-links",
    "public-link-service",
    "public-link-setup",
    "browser-site-approvals",
    "browser-agent-downloads",
    "browser-captures-per-thread",
    "tool-call-records",
    "tool-steps-per-turn",
    "tool-steps-per-turn-full-access",
    "runtime-turns-per-turn",
    "browser-transfer-file-limit",
    "browser-held-download-limit",
    "browser-upload-file-count-limit",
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
    "tool-approvals",
    "network-limits",
    "safe-networks",
    "shield-servers-list",
    "shield-servers-add",
    "server-projects",
  ],
};

describe("a link written for an earlier Settings layout", () => {
  it("lands on the row of every setting a folded or split page held", () => {
    const lost: string[] = [];
    for (const [page, settings] of Object.entries(PAGES_BEFORE_THE_REGROUPING)) {
      for (const setting of settings) {
        const resolved = resolveDeepLink(
          octantSettingsRegistry,
          capabilities,
          currentSettingsLink({ section: page as SettingsSectionId, setting: settingId(setting) }),
        );
        if (resolved?.settingId !== setting) lost.push(`${page}/${setting}`);
      }
    }
    expect(lost).toEqual([]);
  });

  it.each([
    ["chat", "chat-work"],
    ["work", "chat-work"],
    ["device-tools", "computer-use"],
    ["github", "integrations"],
    ["linear", "integrations"],
    ["web-search", "integrations"],
    ["todos", "data"],
  ] as const)("opens the page that took %s in when it names no setting", (page, holder) => {
    expect(currentSettingsLink({ section: page })).toEqual({ section: holder });
    expect(
      resolveDeepLink(octantSettingsRegistry, capabilities, currentSettingsLink({ section: page }))
        ?.section.id,
    ).toBe(holder);
  });

  it("sends a limit's old Permissions link to Limits and leaves a permission's alone", () => {
    expect(
      currentSettingsLink({ section: "permissions", setting: settingId("tool-steps-per-turn") }),
    ).toEqual({ section: "limits", setting: "tool-steps-per-turn" });
    const stays = { section: "permissions", setting: settingId("protected-files") } as const;
    expect(currentSettingsLink(stays)).toBe(stays);
  });

  it.each([
    ["general", "resource-pause", "host"],
    ["appearance", "app-background-photo", "background"],
    ["appearance", "appearance.typography.ui.size", "text"],
    ["appearance", "reply-detail", "text"],
    ["general", "auto-compact-idle", "compaction"],
    ["general", "claude-quiet-compaction", "compaction"],
    ["general", "background-compaction", "compaction"],
    ["providers", "claude-cache-compaction", "compaction"],
  ] as const)("sends %s's %s to the page that holds it now", (page, setting, holder) => {
    expect(currentSettingsLink({ section: page, setting: settingId(setting) })).toEqual({
      section: holder,
      setting,
    });
  });

  it("leaves a link to a setting General and Appearance kept where it was", () => {
    for (const link of [
      { section: "general", setting: settingId("user-profile") },
      { section: "appearance", setting: settingId("glass-tint") },
    ] as const) {
      expect(currentSettingsLink(link)).toBe(link);
    }
  });

  it.each([
    ["public-entrance", "hub-public-entrance", "hub-public-entrance"],
    ["public-entrance", "hub-public-funnel", "hub-public-entrance"],
    ["public-entrance", "hub-public-standby", "hub-public-entrance"],
    ["public-entrance", "hub-visitor-links", "hub-visitor-links"],
    ["public-entrance", "hub-webhook-endpoints", "hub-webhook-endpoints"],
    ["public-entrance", "hub-device-relay", "hub-device-relay"],
    ["remote-access", "hub-public-funnel", "hub-public-entrance"],
    ["remote-access", "remote-pairing-code", "remote-pairing"],
  ] as const)("lands %s's %s on its current page", (page, setting, row) => {
    const link = currentSettingsLink({ section: page, setting: settingId(setting) });
    expect(link).toEqual({
      section: row === "remote-pairing" ? "remote-access" : "experimental",
      setting: row,
    });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId).toBe(row);
  });

  it.each([
    ["host", "workflows", "experimental"],
    ["sidebar", "thread-folders", "experimental"],
    ["general", "desktop-notifications", "notifications"],
    ["general", "desktop-notifications-in-app", "notifications"],
    ["general", "host-phone-notifications", "notifications"],
    ["general", "host-automation-notifications", "notifications"],
    ["host", "host-automation-notifications", "notifications"],
    ["general", "your-instructions", "chat-work"],
    ["general", "orchestration-instructions", "chat-work"],
    ["data", "browser-extensions", "browser"],
    ["data", "browser-profiles", "browser"],
    ["data", "browser-accounts", "browser"],
    ["data", "browser-session-permissions", "browser"],
    ["data", "browser-download-permissions", "browser"],
    ["data", "browser-upload-permissions", "browser"],
    ["data", "persistent-browser-owner", "browser"],
    ["data", "browser-flows", "browser"],
    ["data", "data-map", "diagnostics"],
    ["host", "data-map", "diagnostics"],
    ["host", "save-diagnostics", "diagnostics"],
    ["host", "export-diagnostics", "diagnostics"],
    ["host", "journal-growth", "diagnostics"],
    // Octant Harness held what every provider uses.
    ["harness", "model-roles", "orchestration"],
    ["harness", "subagent-creation-posture", "orchestration"],
    ["harness", "subagent-working-minutes", "orchestration"],
    ["harness", "playbook-steps", "orchestration"],
    ["harness", "default-model", "navigator"],
    ["harness", "automatic-model-thread-title", "navigator"],
    ["harness", "automatic-model-judge", "navigator"],
    ["providers", "automatic-model-judge", "navigator"],
    ["code", "code-coordinator-starting", "orchestration"],
    ["code", "code-coordinator-show-workers", "orchestration"],
    ["code", "code-coordinator-open-workers", "orchestration"],
  ] as const)("lands %s's %s on %s, the page that holds it now", (page, setting, holder) => {
    const link = currentSettingsLink({ section: page, setting: settingId(setting) });
    expect(link).toEqual({ section: holder, setting });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId).toBe(setting);
  });

  it("opens Orchestration for a link to the Octant Harness page, and its Computer row", () => {
    expect(currentSettingsLink({ section: "harness" })).toEqual({ section: "orchestration" });
    const computer = currentSettingsLink({
      section: "harness",
      setting: settingId("harness-computer"),
    });
    expect(computer).toEqual({ section: "orchestration", setting: "orchestration-computer" });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, computer)?.settingId).toBe(
      "orchestration-computer",
    );
  });

  it("opens Experimental for a link to the Public entrance page and Notifications for its own", () => {
    expect(currentSettingsLink({ section: "public-entrance" })).toEqual({
      section: "experimental",
    });
    const notifications = { section: "notifications" } as const;
    expect(currentSettingsLink(notifications)).toBe(notifications);
  });

  it.each([
    "code-worktree-branch-prefix",
    "code-worktree-branch-naming",
    "code-worktree-cleanup-archive",
    "code-worktree-cleanup-merged",
    "code-worktree-cleanup-inactivity",
    "code-worktree-cleanup-days",
  ])("lands Code's %s on the Worktrees page", (setting) => {
    const link = currentSettingsLink({ section: "code", setting: settingId(setting) });
    expect(link).toEqual({ section: "worktrees", setting });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId).toBe(setting);
  });

  it("keeps a sandbox scope the link carried", () => {
    expect(
      currentSettingsLink({
        section: "access",
        setting: settingId("safe-networks"),
        sandboxScope: { kind: "settings", mode: "work" },
      }),
    ).toEqual({
      section: "permissions",
      setting: "safe-networks",
      sandboxScope: { kind: "settings", mode: "work" },
    });
  });
});
