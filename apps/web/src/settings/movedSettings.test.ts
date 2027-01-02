import { Schema } from "effect";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  SettingsDeepLink,
  decodeSettingsDeepLink,
  type SettingsSectionId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { currentSettingsLink } from "./movedSettings";
import { octantSettingsRegistry } from "./octantSettingsRegistry";
import { resolveDeepLink, settingId } from "./registry";

type PublishedSection = (typeof SettingsDeepLink.Encoded)["section"];
const publishedLink = Schema.encodeSync(SettingsDeepLink);

const capabilities = { nativeBoundsAvailable: true, sidebarVibrancySupported: true };

/**
 * The pages that were folded or split, with the settings each held the day
 * before (2026-11-25). A link written against that layout names one of these
 * pairs: an empty state, a doc, a paired device on an earlier build.
 */
const PAGES_BEFORE_THE_REGROUPING: Readonly<
  Partial<Record<PublishedSection, ReadonlyArray<string>>>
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

/**
 * Every page as it stood on 2026-12-23, the day the pages were set in seven
 * groups and thirty became twenty-nine, with every setting each one held.
 */
const PAGES_BEFORE_THE_SEVEN_GROUPS = {
  general: `
    enable-chat enable-work next-message-suggestions while-turn-runs
    next-message-suggestions-chat next-message-suggestions-work next-message-suggestions-code
    background-host open-at-login app-updates paired-host-updates-select
    quit-shortcut-second-press default-folder put-away-when-done completed-thread-archive
    app-update-automatic-checks app-update-ring app-update-nightly app-nightly-data
    app-nightly-octant-import app-nightly-test-data user-profile hide-account-identities
  `,
  notifications: `
    desktop-notifications desktop-notifications-in-app host-phone-notifications
    host-automation-notifications
  `,
  appearance: `
    sidebar-material glass-tint appearance.scheme.mode appearance.scheme.light-preset
    appearance.scheme.dark-preset appearance.scheme.contrast appearance.custom
    appearance.density appearance.depth appearance.scheme.style
    appearance.accessibility.increased-contrast appearance.theme-import-export reset-appearance
    appearance.scheme.accent appearance.scheme.backdrop appearance.accessibility.reduced-motion
    appearance.accessibility.reduced-transparency appearance.fonts
  `,
  background: `
    app-background app-background-motion app-background-effect app-background-effect-cell
    app-background-scene app-background-effect-tones app-background-characters
    app-background-character-pattern app-background-character-density
    app-background-character-speed app-background-photo app-background-photo-opacity
    app-background-scope
  `,
  text: `
    appearance.typography.smoothing appearance.typography.ui.family
    appearance.typography.editor.family appearance.typography.terminal.family
    appearance.typography.ui.size appearance.typography.editor.size
    appearance.typography.editor.line-height appearance.typography.editor.ligatures
    appearance.typography.terminal.size appearance.typography.terminal.line-height
    appearance.typography.terminal.ligatures transcript-text-size transcript-width reply-detail
    terminal-scrollback terminal-confirm-stop
  `,
  sidebar: `
    sidebar-width sidebar-destinations sidebar-more sidebar-list-headings sidebar-collapsed
    sidebar-usage thread-provider-icons sidebar-activity-rows sidebar-projects-rows
    sidebar-background
  `,
  keybindings: `
    keybindings keybindings.json send-key markdown-as-you-type
  `,
  "chat-work": `
    your-instructions orchestration-instructions stream-replies chat-default-model
    chat-fallback-model chat-personality chat-research-enabled chat-research-backend
    chat-restart-continuation work-default-model work-default-access work-auto-reviewer
    work-strict work-restart-continuation
  `,
  code: `
    code-default-model code-require-git code-default-diff-layout code-restart-continuation
    code-language-services code-android-snapshot-boot code-coordinator-starting
    code-coordinator-show-workers code-coordinator-open-workers project-view-switcher
    code-default-access code-auto-reviewer code-strict code-terminal-shell
    code-editor-executable code-editor-arguments xcode-build-data open-in-applications
  `,
  worktrees: `
    code-worktree-scope code-worktree-location code-worktree-start-from-origin
    code-worktree-clone-dependencies code-worktree-clone-env-files code-background-fetch
    code-auto-pull-default-branch code-worktree-branch-prefix code-worktree-branch-naming
    code-worktree-cleanup-archive code-worktree-cleanup-merged code-worktree-cleanup-inactivity
    code-worktree-cleanup-days code-worktree-cleanup-settled code-worktree-cleanup-settled-days
    code-worktree-cleanup-unchanged code-worktree-cleanup-ignored-files
    code-worktree-cleanup-run-now archived-worktrees cleaned-up-worktrees host-worktrees
  `,
  providers: `
    providers-computer model-endpoints stalled-turn-limit full-access-stalled-turn-limit
    provider-tool-call-pause-limit background-session-idle-limit claude-in-chrome
    provider-own-telemetry provider-self-update provider-credential-pass-through
    provider-credential-pass-through-add agent-eligible-models opencode-managed-update
    provider-display-name provider-binary-path provider-authentication provider-api-key
    provider-base-url provider-protocol provider-manual-model-ids provider-claude-account
    provider-claude-artifacts provider-web-tools provider-native-setup provider-own-memory
  `,
  harness: `
    harness-computer model-roles subagent-creation-posture subagent-concurrency-on-host
    subagent-concurrency-per-thread subagent-working-minutes subagent-no-limit-full-access
    subagent-provider-wait-minutes playbook-steps playbook-count playbook-result-bytes
    default-model automatic-model-thread-title automatic-model-thread-title-model
    automatic-model-judge automatic-model-memory automatic-model-decision-review
  `,
  compaction: `
    auto-compact-octant auto-compact-runtime auto-compact-idle claude-quiet-compaction
    claude-cache-compaction auto-compact-limit background-compaction account-compaction
  `,
  voice: `
    transcription dictation-language dictation-dictionary microphone microphone-test synthesis
    system-voice read-aloud-speed read-aloud-style
    custom-image-sources image-profile-full-access video-profile-full-access default-model
    model-allowlist quality size aspect-ratio resolution api-key
  `,
  skills: `
    marketplace-fetches skill-folder-claude skill-folder-codex provider-tooling-account
    provider-tooling-configured skill-folders-added
  `,
  "computer-use": `
    computer-use-enabled computer-use-setup computer-use-test computer-use-accessibility
    computer-use-screen-recording computer-use-version computer-use-automatic-updates
    computer-use-permission-actions computer-use-update-check computer-use-remembered-apps
    computer-use-remembered-desktop-files desktop-spend-cap desktop-confirm-billed
    desktop-leases-per-thread desktop-leases-on-host desktop-cua-spaces
    managed-tools-automatic-updates managed-tools-update-check
  `,
  integrations: `
    web-search-policy web-search-provider-search web-search-add github-connection github-logout
    gitlab-connection linear-connection linear-projects linear-disconnect
  `,
  permissions: `
    sandbox-restrictions sandbox-policy-summary sandbox-policy-folders sandbox-policy-add-folder
    sandbox-policy-blocked-actions sandbox-policy-network sandbox-policy-services
    sandbox-policy-local-services sandbox-policy-credentials sandbox-policy-denials
    sandbox-policy-save protected-files protected-files-add blocked-tools blocked-tools-add
    public-links public-link-service public-link-setup browser-site-approvals tool-call-records
    tool-approvals network-limits safe-networks shield-servers-list shield-servers-add
    shield-servers-ssh-discovery server-projects
  `,
  limits: `
    tool-steps-per-turn tool-steps-per-turn-full-access runtime-turns-per-turn
    thread-wakeups-waiting thread-wakeups-run-missed message-wakes-per-hour message-wake-rounds
    thread-messages-per-turn sibling-thread-reads-per-turn sibling-thread-waits-per-turn
    coordinators-per-project pull-request-watch-wakes pull-request-watch-days auto-fix-attempts
    browser-wait-limit browser-recording-frame-rate browser-recording-size-limit
    pick-component-property-reads pick-component-depth child-run-wait-limit
    sibling-thread-wait-limit shield-denials-in-a-row shield-denials-per-thread
    follow-up-lateness-limit workflow-steps-per-run workflow-agent-turns-per-run
    workflow-script-seconds tooling-command-confirm agent-routines-start-active
    agent-in-thread-routines-card
  `,
  memory: `
    person-memory person-memory-sync person-memory-sync-computer person-memory-sync-enroll
    past-thread-search person-memory-exclude person-memory-excluded-project
    person-memory-untraced person-memory-entry person-memory-forget
  `,
  "secret-stores": `
    secret-store-link secret-store-check secret-store-aws-cli secret-store-aws-cli-key-id
    secret-store-aws-cli-secret secret-store-google-cli secret-store-google-cli-email
    secret-store-google-cli-reference secret-store-google-cli-scopes credential-commands
    thread-secrets-active thread-secrets-remembered
  `,
  data: `
    data-folder data-folder-previous host-backup host-restore host-export thread-retention
    todo-list-host
  `,
  browser: `
    browser-extensions browser-profiles browser-accounts browser-session-permissions
    browser-download-permissions browser-upload-permissions browser-agent-downloads
    browser-transfer-file-limit browser-held-download-limit browser-upload-file-count-limit
    browser-captures-per-thread persistent-browser-owner browser-flows
  `,
  sync: `
    sync-store sync-enabled sync-test-connection sync-folder sync-bucket sync-computer-name
    sync-create-replica sync-join-replica sync-leave-without-store sync-members
  `,
  "remote-access": `
    tailscale-setup cloudflare-setup remote-setup-checks remote-listener remote-pairing
    access-activity remote-paired-device-lifetime remote-access-pause hub-role
    hub-tailscale-certificate hub-wake-service hub-paired-merge-unlock
    hub-owner-approval-answer-unlock hub-confirm-new-members hub-push-sender hub-offers
    hub-auto-apply browser-computer-address desktop-local-environment direct-setup-offers
    placement-enabled placement-project placement-forget paired-computers-code
    paired-computers-find agent-access agent-access-connect-an-app
  `,
  "octant-connect": `
    connect-address connect-name connect-accept connect-reach connect-profile connect-share
    connect-devices connect-provider connect-profile-copy connect-setup
  `,
  host: `
    resource-limits resource-maxCommands resource-maxWorkers resource-maxAgents
    resource-cpuTargetPercent resource-memoryReservePercent resource-save resource-pause
    resource-keepAwake resource-refresh reset-layout reset-window-bounds host-automatic-startup
    host-memory-limits host-lifecycle
  `,
  usage: `
    spend-ceiling-shown usage-limit-resume-by-default usage-limit-snooze-by-default
  `,
  diagnostics: `
    data-map troubleshoot-octant save-diagnostics export-diagnostics journal-growth
  `,
  experimental: `
    bots workflows thread-folders thread-folders-agent-proposals thread-folders-auto-file
    browser-page-tools cloud-machine-provisioning hub-public-entrance hub-visitor-links
    hub-webhook-endpoints hub-device-relay claude-code-mode codex-background-compaction
  `,
} satisfies Partial<Record<PublishedSection, string>>;

/** The settings whose row became part of another, by the row that does the job now. */
const ROWS_TAKEN_IN: Readonly<Record<string, string>> = {
  "agent-eligible-models": "model-roles",
  "appearance.fonts": "appearance.typography.ui.family",
  "appearance.scheme.backdrop": "app-background",
  "app-background-characters": "app-background",
  "app-background-character-pattern": "app-background",
  "app-background-character-density": "app-background",
  "app-background-character-speed": "app-background",
  "app-background-scene": "app-background",
  "app-background-photo": "app-background",
  "app-background-photo-opacity": "app-background-strength",
  "chat-personality": "your-instructions",
  "computer-use-permission-actions": "computer-use-setup",
  "thread-provider-icons": "sidebar-activity-rows",
  "hub-auto-apply": "direct-setup-offers",
  "hub-confirm-new-members": "computers-list",
  "hub-offers": "direct-setup-offers",
  "hub-owner-approval-answer-unlock": "computers-list",
  "hub-paired-merge-unlock": "computers-list",
  "hub-push-sender": "computers-list",
  "hub-role": "computers-list",
  "hub-wake-service": "computers-list",
};

/** A window that offers everything a page can hold, so nothing is lost to what it lacks. */
const everything = {
  ...capabilities,
  diskCleanupAvailable: true,
  envFileCloningOffered: true,
  worktreeListsAvailable: true,
};

describe("a link written for an earlier Settings layout", () => {
  it("lands on the row of every setting the thirty pages held", () => {
    const lost: string[] = [];
    for (const [page, held] of Object.entries(PAGES_BEFORE_THE_SEVEN_GROUPS)) {
      for (const setting of held.trim().split(/\s+/)) {
        const resolved = resolveDeepLink(
          octantSettingsRegistry,
          everything,
          currentSettingsLink(decodeSettingsDeepLink({ section: page, setting })),
        );
        if (
          resolved === undefined ||
          publishedLink({ section: resolved.section.id, setting: resolved.settingId }).setting !==
            (ROWS_TAKEN_IN[setting] ?? setting)
        ) {
          lost.push(`${page}/${setting}`);
        }
      }
    }
    expect(lost).toEqual([]);
  });

  it("opens a page of its own, or the page that took it in, for every one of the thirty", () => {
    const opened = Object.keys(PAGES_BEFORE_THE_SEVEN_GROUPS).map((page) => {
      const link = currentSettingsLink(decodeSettingsDeepLink({ section: page }));
      expect(resolveDeepLink(octantSettingsRegistry, everything, link)?.section.id, page).toBe(
        link.section,
      );
      return link.section === page ? undefined : [page, link.section];
    });
    expect(opened.filter((moved) => moved !== undefined)).toEqual([
      ["background", "appearance"],
      ["chat-work", "instructions"],
      ["code", "threads"],
      ["sync", "remote-access"],
      ["octant-connect", "remote-access"],
    ]);
  });

  it("lands on the row of every setting a folded or split page held", () => {
    const lost: string[] = [];
    for (const [page, settings] of Object.entries(PAGES_BEFORE_THE_REGROUPING)) {
      for (const setting of settings) {
        const resolved = resolveDeepLink(
          octantSettingsRegistry,
          capabilities,
          currentSettingsLink(decodeSettingsDeepLink({ section: page, setting })),
        );
        if (
          resolved === undefined ||
          publishedLink({ section: resolved.section.id, setting: resolved.settingId }).setting !==
            (ROWS_TAKEN_IN[setting] ?? setting)
        )
          lost.push(`${page}/${setting}`);
      }
    }
    expect(lost).toEqual([]);
  });

  it.each([
    ["access", "permissions", undefined],
    ["profile", "general", undefined],
    ["coordinators", "orchestration", undefined],
    ["background", "appearance", "app-background"],
    ["chat", "threads", "text-default-model"],
    ["work", "threads", "folder-default-model"],
    ["octant-connect", "remote-access", "connect-address"],
    ["sync", "remote-access", "sync-store"],
    ["public-entrance", "experimental", "hub-public-entrance"],
    ["device-tools", "computer-use", "managed-tools-automatic-updates"],
    ["github", "integrations", "github-connection"],
    ["linear", "integrations", "linear-connection"],
    ["web-search", "integrations", "web-search-policy"],
    ["todos", "data", "todo-list-host"],
  ] as const)("opens what took %s in when it names no setting", (page, holder, part) => {
    const link = currentSettingsLink(decodeSettingsDeepLink({ section: page }));
    expect(link).toEqual({ section: holder, ...(part === undefined ? {} : { setting: part }) });
    const landed = resolveDeepLink(octantSettingsRegistry, everything, link);
    expect(landed?.section.id).toBe(holder);
    expect(landed?.settingId).toBe(part);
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
    ["background", "app-background-scope", "appearance"],
    ["appearance", "appearance.typography.ui.size", "text"],
    ["appearance", "reply-detail", "threads"],
    ["text", "reply-detail", "threads"],
    ["text", "terminal-scrollback", "editor"],
    ["code", "code-language-services", "editor"],
    ["code", "project-view-switcher", "sidebar"],
    ["code", "xcode-build-data", "data"],
    ["providers", "advisor", "harness"],
    ["providers", "model-endpoints", "harness"],
    ["harness", "vision-reviewer", "navigator"],
    ["limits", "coordinators-per-project", "orchestration"],
    ["limits", "child-run-wait-limit", "orchestration"],
    ["providers", "stalled-turn-limit", "orchestration"],
    ["limits", "browser-recording-size-limit", "browser"],
    ["permissions", "tool-call-records", "data"],
    ["permissions", "public-links", "remote-access"],
    ["permissions", "shield-servers-list", "remote-access"],
    ["octant-connect", "connect-address", "remote-access"],
    ["sync", "sync-store", "remote-access"],
    ["chat-work", "chat-default-model", "threads"],
    ["chat", "stream-replies", "threads"],
    ["general", "put-away-when-done", "threads"],
    ["general", "auto-compact-idle", "compaction"],
    ["general", "claude-quiet-compaction", "compaction"],
    ["general", "background-compaction", "compaction"],
    ["providers", "claude-cache-compaction", "compaction"],
  ] as const)("sends %s's %s to the page that holds it now", (page, setting, holder) => {
    expect(currentSettingsLink(decodeSettingsDeepLink({ section: page, setting }))).toEqual({
      section: holder,
      setting: setting === "chat-default-model" ? "text-default-model" : setting,
    });
  });

  it("opens Integrations for a saved search service link", () => {
    const link = decodeSettingsDeepLink({ section: "chat", setting: "chat-searxng-url" });
    expect(currentSettingsLink(link)).toEqual({
      section: "integrations",
      setting: "text-searxng-url",
    });
    expect(publishedLink(link).setting).toBe("chat-searxng-url");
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
    const link = currentSettingsLink(decodeSettingsDeepLink({ section: page, setting }));
    expect(link).toEqual({
      section: row === "remote-pairing" ? "remote-access" : "experimental",
      setting: row,
    });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId).toBe(row);
  });

  it.each([
    ["host", "workflows", "experimental"],
    ["experimental", "thread-folders", "sidebar"],
    ["experimental", "thread-folders-auto-file", "sidebar"],
    ["general", "desktop-notifications", "notifications"],
    ["general", "desktop-notifications-in-app", "notifications"],
    ["general", "host-phone-notifications", "notifications"],
    ["general", "host-automation-notifications", "notifications"],
    ["host", "host-automation-notifications", "notifications"],
    ["general", "your-instructions", "instructions"],
    ["general", "orchestration-instructions", "instructions"],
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
    // The earlier page named Octant Harness held what every provider uses.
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
    // How agents and coordinators run had a page of its own beside the roles.
    ["coordinators", "code-coordinator-starting", "orchestration"],
    ["coordinators", "coordinators-per-project", "orchestration"],
    ["coordinators", "subagent-creation-posture", "orchestration"],
    ["coordinators", "sibling-thread-wait-limit", "orchestration"],
    ["coordinators", "playbook-count", "orchestration"],
    ["coordinators", "stalled-turn-limit", "orchestration"],
    ["coordinators", "agent-in-thread-routines-card", "orchestration"],
  ] as const)("lands %s's %s on %s, the page that holds it now", (page, setting, holder) => {
    const link = currentSettingsLink(decodeSettingsDeepLink({ section: page, setting }));
    expect(link).toEqual({ section: holder, setting });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId).toBe(setting);
  });

  it("opens Orchestration for a link to the coordinators page, and its Computer row", () => {
    expect(currentSettingsLink(decodeSettingsDeepLink({ section: "coordinators" }))).toEqual({
      section: "orchestration",
    });
    const computer = currentSettingsLink(
      decodeSettingsDeepLink({ section: "coordinators", setting: "coordinators-computer" }),
    );
    expect(computer).toEqual({ section: "orchestration", setting: "orchestration-computer" });
    expect(resolveDeepLink(octantSettingsRegistry, capabilities, computer)?.settingId).toBe(
      "orchestration-computer",
    );
  });

  it("leaves a link to Octant Harness, a page of its own again, alone", () => {
    for (const link of [
      { section: "harness" },
      { section: "harness", setting: settingId("harness-computer") },
      { section: "harness", setting: settingId("model-endpoints") },
    ] as const) {
      expect(currentSettingsLink(link)).toBe(link);
    }
  });

  // The page stands in the list only while the harness is on or has an
  // endpoint. A saved link must not open a page the list does not have.
  it("lands a link to Octant Harness's page on its switch while there is no page", () => {
    const shown = { workflows: true, harness: false };
    const itsSwitch = { section: "experimental", setting: "octant-harness" };
    for (const link of [
      { section: "harness" },
      { section: "harness", setting: "harness-tools" },
      { section: "providers", setting: "model-endpoints" },
      { section: "providers", setting: "advisor" },
    ] as const) {
      const landed = currentSettingsLink(decodeSettingsDeepLink(link), shown);
      expect(landed).toEqual(itsSwitch);
      expect(resolveDeepLink(octantSettingsRegistry, capabilities, landed)?.settingId).toBe(
        "octant-harness",
      );
    }
    // What the earlier page of that name held is on other pages, harness or not.
    expect(
      currentSettingsLink(
        decodeSettingsDeepLink({ section: "harness", setting: "model-roles" }),
        shown,
      ),
    ).toEqual({ section: "orchestration", setting: "model-roles" });
  });

  it("leaves a link to Notifications, a page of its own again, alone", () => {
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
    const link = currentSettingsLink(decodeSettingsDeepLink({ section: "code", setting }));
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

describe("a link the app itself writes", () => {
  const source = resolve(__dirname, "..");
  const links = readdirSync(source, { encoding: "utf8", recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !/test|visualCheck/.test(path))
    .flatMap((path) =>
      [
        ...readFileSync(join(source, path), "utf8").matchAll(
          /section: "([a-z-]+)",\s*setting: (?:settingId\(\s*)?"([^"]+)"/g,
        ),
      ].map(([, page = "", setting = ""]) => {
        const written = { section: page as SettingsSectionId, setting: settingId(setting) };
        // Settings follows its own links as they are written. Everything else
        // hands them over, and an earlier page's name is still answered there.
        const own = /^(shell\/(SettingsView|ComputersSettingsPage)|settings\/)/.test(path);
        return { path, link: own ? written : currentSettingsLink(written) };
      }),
    );

  it("names a setting that is on the page it opens", () => {
    expect(links.length).toBeGreaterThan(30);
    const lost = links.filter(
      ({ link }) =>
        resolveDeepLink(octantSettingsRegistry, everything, link)?.settingId !== link.setting,
    );
    expect(lost).toEqual([]);
  });

  // The page was split and its old name led nowhere, in the window's words and
  // in the host's. Only the list that still finds the page by that name has it.
  it("sends nobody to Skills & Extensions, which is two pages now", () => {
    const naming = [source, resolve(source, "../../server/src")].flatMap((root) =>
      readdirSync(root, { encoding: "utf8", recursive: true })
        .filter((path) => /\.tsx?$/.test(path) && !/test/.test(path))
        .filter((path) => readFileSync(join(root, path), "utf8").includes("Skills & Extensions")),
    );
    expect(naming).toEqual([join("settings", "octantSettingsNavigation.ts")]);
  });
});
