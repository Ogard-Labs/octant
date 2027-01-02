import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currentSettingsLink } from "./movedSettings";
import { settingsCommandPages } from "./octantSettingsNavigation";
import { octantSettingsRegistry } from "./octantSettingsRegistry";
import {
  listAvailableSections,
  resolveDeepLink,
  searchSettings,
  withoutAbsentContributions,
} from "./registry";

const capabilities = {
  storageAvailable: true,
  nativeBoundsAvailable: true,
  sidebarVibrancySupported: true,
};

describe("octantSettingsRegistry", () => {
  it("says what a row needs where its page may not draw it", () => {
    const need = (query: string, settingId: string) =>
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        query,
      ).find((result) => result.kind === "setting" && String(result.settingId) === settingId);

    expect(need("check item", "secret-store-check")).toMatchObject({
      needs: "linked-password-manager",
    });
    expect(need("data folder", "data-folder")).toMatchObject({ needs: "desktop-app" });
    expect(need("pause remote access", "remote-access-pause")).toMatchObject({
      needs: "desktop-app",
    });
  });

  it.each(["Google Drive", "Outlook mail", "OneDrive", "Cloud documents"])(
    "finds %s in Connectors only when document setup is available",
    (query) => {
      const match = expect.objectContaining({
        sectionId: "connectors",
        settingId: "cloud-documents",
      });
      const sections = listAvailableSections(octantSettingsRegistry, capabilities);
      expect(searchSettings(sections, capabilities, query)).not.toContainEqual(match);
      expect(
        searchSettings(sections, { ...capabilities, cloudDocumentsAvailable: true }, query),
      ).toContainEqual(match);
    },
  );

  it.each([
    ["Chat thread titles", "automatic-model-thread-title"],
    ["ChatGPT plan title model", "automatic-model-thread-title"],
    ["API endpoint title model", "automatic-model-thread-title"],
    ["Thread title model", "automatic-model-thread-title-model"],
  ])("finds the title control for %s", (query, settingId) => {
    const results = searchSettings(
      listAvailableSections(octantSettingsRegistry, capabilities),
      capabilities,
      query,
    );
    expect(results).toContainEqual(
      expect.objectContaining({ kind: "setting", sectionId: "navigator", settingId }),
    );
    if (settingId === "automatic-model-thread-title") {
      expect(results).not.toContainEqual(
        expect.objectContaining({ settingId: "automatic-model-thread-title-model" }),
      );
    }
  });

  // A setting renamed to plain words is still found by the name people learnt.
  it.each([
    ["Permission persistence", "How long approvals last"],
    ["Current session only", "How long approvals last"],
    ["Remember for this Project", "How long approvals last"],
    ["Octant Shield's Judge", "Octant Shield's reviewer"],
    ["Memory distilling", "Writing memories"],
    ["Default research backend", "Search used for research"],
    ["Add a web search backend", "Add a web search service"],
    ["Tool-call pause limit", "Time allowed for a running tool"],
    ["Compact Octant threads", "Compact threads on Octant Harness"],
    ["Compact runtime threads", "Compact threads on a provider's agent"],
    ["Claude threads after the cache expires", "Compact Claude threads after a break"],
    ["Property reads per picked element", "Properties to look through"],
    ["Objects deep per picked element", "Levels to look through"],
    ["Turns a runtime starts by itself", "Extra turns an agent may start by itself"],
    ["Wake-ups waiting per thread", "Wake-ups an agent may set in one thread"],
    ["Message wakes per hour", "Times messages may start a thread in an hour"],
    ["Rounds of replies that wake", "Replies back and forth before threads pause"],
    ["Thread messages per turn", "Questions to other threads per turn"],
    ["Sibling thread reads per turn", "Reads of other threads per turn"],
    ["Sibling thread waits per turn", "Waits for other threads per turn"],
    ["Wakes per pull-request watch", "Turns per pull-request watch"],
    ["Times a pull request may start its thread", "Turns per pull-request watch"],
    ["Latest a follow-up still runs", "How late a follow-up may run"],
    ["Time to run a shown provider command", "How long a provider command waits for you"],
    ["Cloud machine provisioning", "Create cloud machines"],
    ["Limit runtime network", "Network limits"],
  ])("finds a renamed setting by its old name, %s", (query, label) => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(sections, capabilities, query)).toContainEqual(
      expect.objectContaining({ kind: "setting", label }),
    );
  });

  it.each(["show Board", "hide Notebook", "hide To-dos"])(
    "finds the placement setting for %s",
    (query) => {
      const sections = listAvailableSections(octantSettingsRegistry, capabilities);
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({ settingId: "sidebar-destinations" }),
      );
    },
  );

  it.each(["scenery", "signal", "ribbon", "pines", "skyline", "helix", "own photo"])(
    "finds the background's tiles for %s",
    (query) => {
      const sections = listAvailableSections(octantSettingsRegistry, capabilities);
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({ settingId: "app-background" }),
      );
    },
  );

  // Decisions is a tool of the thread's side panel, so its list has no such row.
  it("does not offer the sidebar's list for a place it does not have", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(sections, capabilities, "decisions")).not.toContainEqual(
      expect.objectContaining({ settingId: "sidebar-destinations" }),
    );
  });

  it("finds the pane reset by its target without offering to reset the sidebar or dock", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    const reset = { sectionId: "host", settingId: "reset-layout", label: "Pane layout" };
    for (const query of ["reset pane layout", "reset workspace", "restore splits"]) {
      expect(searchSettings(sections, capabilities, query)[0]).toMatchObject(reset);
    }
    for (const query of ["reset sidebar", "reset dock", "active mode"]) {
      expect(searchSettings(sections, capabilities, query)).not.toContainEqual(
        expect.objectContaining({ settingId: "reset-layout" }),
      );
    }
  });

  it.each(["wake on lan", "ask to sign in"])(
    "finds Computers & devices by “%s”, which linked computers offer",
    (query) => {
      const sections = listAvailableSections(octantSettingsRegistry, capabilities);
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({ sectionId: "remote-access" }),
      );
    },
  );

  it("does not list retired switches in Settings search", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    const ids = sections.flatMap((section) =>
      section.settings.map((setting) => String(setting.id)),
    );
    expect(ids).not.toContain("hub-delegation-accepting");
    expect(ids).not.toContain("hub-accept-moved-threads");
    expect(ids).not.toContain("mode-switcher");
    expect(searchSettings(sections, capabilities, "mode switcher")).not.toContainEqual(
      expect.objectContaining({ sectionId: "sidebar" }),
    );
  });

  it.each([
    ["Public entrance", "hub-public-entrance"],
    ["Tailscale Funnel", "hub-public-entrance"],
    ["Visitor links", "hub-visitor-links"],
    ["Webhook endpoints", "hub-webhook-endpoints"],
    ["Device relay", "hub-device-relay"],
  ])("finds the public entrance control %s on Experimental, first", (query, setting) => {
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        query,
      )[0],
    ).toMatchObject({ kind: "setting", sectionId: "experimental", settingId: setting });
  });

  it.each(["transcribe", "transcription"])("finds the Transcribe with menu by %s", (query) => {
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        query,
      ),
    ).toContainEqual(
      expect.objectContaining({ kind: "setting", sectionId: "voice", settingId: "transcription" }),
    );
  });

  it.each(["changed identity", "read-only check"])(
    "finds the read-only remote setup journey for %s",
    (query) => {
      expect(
        searchSettings(
          listAvailableSections(octantSettingsRegistry, capabilities),
          capabilities,
          query,
        ),
      ).toContainEqual(
        expect.objectContaining({
          kind: "setting",
          sectionId: "remote-access",
          settingId: "remote-setup-checks",
          scope: "host",
        }),
      );
    },
  );
  it.each([
    ["gcloud", "secret-store-google-cli"],
    ["service account email", "secret-store-google-cli-email"],
    ["service account JSON item", "secret-store-google-cli-reference"],
    ["Google OAuth scopes", "secret-store-google-cli-scopes"],
  ] as const)(
    "finds the Google command-line control for %s and resolves its exact host row",
    (query, setting) => {
      expect(
        searchSettings(
          listAvailableSections(octantSettingsRegistry, capabilities),
          capabilities,
          query,
        ),
      ).toContainEqual(
        expect.objectContaining({
          kind: "setting",
          sectionId: "secret-stores",
          settingId: setting,
          scope: "host",
        }),
      );
      const resolved = resolveDeepLink(octantSettingsRegistry, capabilities, {
        section: "secret-stores",
        setting,
      });
      expect(resolved?.section.id).toBe("secret-stores");
      expect(resolved?.settingId).toBe(setting);
    },
  );

  it.each(["Google Cloud project", "Google Cloud location"])(
    "finds the provider sign-in method by its Agent Platform fields, %s",
    (query) => {
      expect(
        searchSettings(
          listAvailableSections(octantSettingsRegistry, capabilities),
          capabilities,
          query,
        ),
      ).toContainEqual(
        expect.objectContaining({
          kind: "setting",
          sectionId: "providers",
          settingId: "provider-authentication",
        }),
      );
    },
  );

  it("registers only sections with working content, in navigation order", () => {
    expect(octantSettingsRegistry.sections.map((s) => s.id)).toEqual([
      "general",
      "notifications",
      "appearance",
      "text",
      "sidebar",
      "keybindings",
      "providers",
      "harness",
      "navigator",
      "voice",
      "usage",
      "threads",
      "instructions",
      "orchestration",
      "compaction",
      "worktrees",
      "editor",
      "storage",
      "connectors",
      "mcp-servers",
      "skills",
      "integrations",
      "claude-codex",
      "browser",
      "computer-use",
      "permissions",
      "limits",
      "secret-stores",
      "memory",
      "remote-access",
      "host",
      "data",
      "diagnostics",
      "experimental",
    ]);
    expect(settingsCommandPages(() => true, true).map(({ id, label }) => ({ id, label }))).toEqual(
      octantSettingsRegistry.sections.map(({ id, label }) => ({ id, label })),
    );
  });

  it("offers the palette the pages Settings itself would list for the plugins that are on", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const off of [[], ["github"], ["linear"], ["github", "linear"]]) {
      const present = (section: string) => !off.includes(section);
      expect(
        settingsCommandPages(present, true).map((page) => page.id),
        `with ${off.join(" and ") || "nothing"} off`,
      ).toEqual(withoutAbsentContributions(sections, present).map((section) => section.id));
    }
    const names = (...off: ReadonlyArray<string>) =>
      settingsCommandPages((section) => !off.includes(section), true).find(
        (page) => page.id === "integrations",
      )?.alsoFoundAs;
    expect(names()).toEqual(["Web search", "GitHub", "Linear"]);
    expect(names("github")).toEqual(["Web search", "Linear"]);
    // Web search is the host's own, so the page outlives both plugins.
    expect(names("github", "linear")).toEqual(["Web search"]);
  });

  // Permissions had grown to fifty settings, Appearance to forty and General
  // to thirty-eight, while GitHub, Linear, Web search, Device tools and To-dos
  // held one to three each (counted 2026-11-25). A row drawn only as part of
  // another setting's form or fold is not a row a person passes on the page.
  it("keeps a page between four and thirty settings, but for the pages that are one tool", () => {
    const ONE_TOOL = new Set([
      "keybindings",
      "usage",
      "instructions",
      "storage",
      // Each is one list on its own tab of Skills & connectors.
      "connectors",
      "mcp-servers",
      "claude-codex",
    ]);
    const outside = octantSettingsRegistry.sections
      .filter((section) => !ONE_TOOL.has(section.id))
      .map((section) => ({
        label: section.label,
        standing: section.settings.filter((setting) => setting.partOf === undefined).length,
      }))
      .filter(({ standing }) => standing < 4 || standing > 30)
      .map(({ label, standing }) => `${label}: ${standing}`);
    expect(outside).toEqual([]);
  });

  it("counts a row as part of another only on three pages, and only of a row that stands there", () => {
    const withParts = octantSettingsRegistry.sections.filter((section) =>
      section.settings.some((setting) => setting.partOf !== undefined),
    );
    expect(withParts.map((section) => section.id)).toEqual([
      "appearance",
      "orchestration",
      "remote-access",
    ]);
    const wholes = new Set<string>();
    for (const section of withParts) {
      const standing = new Set(
        section.settings.filter((setting) => setting.partOf === undefined).map(({ id }) => id),
      );
      for (const setting of section.settings) {
        if (setting.partOf === undefined) continue;
        wholes.add(setting.partOf);
        expect(standing, `${setting.id} is part of ${setting.partOf}`).toContain(setting.partOf);
      }
    }
    expect([...wholes]).toEqual([
      "glass-tint",
      "review-flows-limits",
      "remote-setup-checks",
      "paired-computers-code",
      "connect-address",
      "public-links",
      "sync-store",
      "placement-enabled",
      "remote-listener",
    ]);
  });

  it("still finds and opens a row that is part of another", () => {
    const available = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(available, capabilities, "Use a Tailscale certificate")[0]).toMatchObject(
      {
        kind: "setting",
        sectionId: "remote-access",
        settingId: "hub-tailscale-certificate",
      },
    );
    for (const page of octantSettingsRegistry.sections) {
      for (const setting of page.settings) {
        if (setting.partOf === undefined) continue;
        const link = { section: page.id, setting: setting.id };
        expect(
          resolveDeepLink(octantSettingsRegistry, capabilities, link)?.settingId,
          setting.id,
        ).toBe(setting.id);
      }
    }
  });

  it("keeps the look and what is drawn behind it on Appearance, and how text is set on Text", () => {
    const ids = (id: string) =>
      octantSettingsRegistry.sections.find((s) => s.id === id)?.settings.map((s) => String(s.id));
    expect(ids("appearance")?.filter((id) => !id.startsWith("app-background"))).toEqual([
      "appearance.scheme.mode",
      "reset-appearance",
      "glass-tint",
      "sidebar-material",
      "appearance.scheme.accent",
      "appearance.density",
      "appearance.depth",
      "appearance.scheme.light-preset",
      "appearance.scheme.dark-preset",
      "appearance.custom",
      "appearance.scheme.contrast",
      "appearance.scheme.style",
      "appearance.theme-import-export",
      "appearance.accessibility.increased-contrast",
      "appearance.accessibility.reduced-motion",
      "appearance.accessibility.reduced-transparency",
    ]);
    expect(ids("appearance")?.filter((id) => id.startsWith("app-background"))).toHaveLength(8);
    expect(ids("text")?.filter((id) => !id.startsWith("appearance.typography."))).toEqual([
      "transcript-text-size",
      "transcript-width",
    ]);
    expect(ids("text")).toHaveLength(13);
  });

  it("registers Integrations as a host-scoped page of built-in toggles, web search, and contributed rows", () => {
    const integrations = octantSettingsRegistry.sections.find((s) => s.id === "integrations");
    expect(integrations?.label).toBe("Integrations");
    expect(integrations?.scope).toBe("host");
    expect(
      integrations?.settings.map((setting) => [setting.id, setting.contributedSection]),
    ).toEqual([
      ["feature-github", undefined],
      ["feature-gitlab", undefined],
      ["feature-git-branch-delivery", undefined],
      ["feature-pr-reviewer", undefined],
      ["feature-pr-guide", undefined],
      ["web-search-policy", undefined],
      ["web-search-provider-search", undefined],
      ["web-search-add", undefined],
      ["github-connection", "github"],
      ["github-logout", "github"],
      ["gitlab-connection", "gitlab"],
      ["linear-connection", "linear"],
      ["linear-projects", "linear"],
      ["linear-disconnect", "linear"],
    ]);
  });

  it("offers no contributed row of an integration that is switched off, while keeping built-in switches and web search", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    const rowsWithout = (...off: ReadonlyArray<string>) =>
      withoutAbsentContributions(sections, (section) => !off.includes(section))
        .find((section) => section.id === "integrations")
        ?.settings.map((setting) => setting.id);
    const alwaysPresent = [
      "feature-github",
      "feature-gitlab",
      "feature-git-branch-delivery",
      "feature-pr-reviewer",
      "feature-pr-guide",
      "web-search-policy",
      "web-search-provider-search",
      "web-search-add",
    ];
    expect(rowsWithout("github")).toEqual([
      ...alwaysPresent,
      "gitlab-connection",
      "linear-connection",
      "linear-projects",
      "linear-disconnect",
    ]);
    expect(rowsWithout("linear")).toEqual([
      ...alwaysPresent,
      "github-connection",
      "github-logout",
      "gitlab-connection",
    ]);
    expect(rowsWithout("gitlab")).not.toContain("gitlab-connection");
    expect(rowsWithout("github", "gitlab", "linear")).toEqual(alwaysPresent);
    const found = (query: string, ...off: ReadonlyArray<string>) =>
      searchSettings(
        withoutAbsentContributions(sections, (section) => !off.includes(section)),
        capabilities,
        query,
      ).map((result) => (result.kind === "setting" ? result.settingId : result.sectionId));
    expect(found("github")).toContain("github-connection");
    expect(found("github", "github")).not.toContain("github-connection");
    expect(found("log out github", "github")).not.toContain("github-logout");
    // The words a person searched the two old pages by still find their rows.
    expect(found("oauth")).toContain("linear-connection");
    expect(found("revoke authorization")).toContain("github-connection");
    // Every other page is the page it was.
    expect(
      withoutAbsentContributions(sections, () => false).filter(
        (section) => section.id !== "integrations",
      ),
    ).toEqual(sections.filter((section) => section.id !== "integrations"));
  });

  it("keeps the running host on Host, what was allowed on Permissions, and stored data on Data & storage", () => {
    const section = (id: string) => octantSettingsRegistry.sections.find((s) => s.id === id);
    const ids = (id: string) => section(id)?.settings.map((setting) => setting.id);
    expect(section("host")?.scope).toBe("host");
    expect(ids("host")).toEqual([
      "resource-limits",
      "resource-maxCommands",
      "resource-maxWorkers",
      "resource-cpuTargetPercent",
      "resource-memoryReservePercent",
      "resource-save",
      "resource-pause",
      "resource-keepAwake",
      "resource-refresh",
      "host-automatic-startup",
      "host-lifecycle",
      "host-memory-limits",
      "reset-layout",
      "reset-window-bounds",
    ]);
    expect(section("host")?.keywords).toMatch(/lifecycle/);
    expect(ids("diagnostics")).toEqual([
      "host-health",
      "troubleshoot-octant",
      "save-diagnostics",
      "export-diagnostics",
      "copy-support-details",
      "journal-growth",
      "data-map",
    ]);
    expect(ids("general")?.slice(-2)).toEqual(["user-profile", "hide-account-identities"]);
    expect(ids("notifications")).toEqual([
      "desktop-notifications",
      "desktop-notifications-in-app",
      "host-phone-notifications",
      "host-automation-notifications",
    ]);
    expect(section("permissions")?.label).toBe("Permissions");
    // What was allowed leads, and what no policy uses yet closes the page.
    expect(ids("permissions")).toEqual([
      "browser-site-approvals",
      "tool-approvals",
      "protected-files",
      "protected-files-add",
      "blocked-tools",
      "blocked-tools-add",
      "network-limits",
      "safe-networks",
      "server-profiles",
      "shield-servers-ssh-discovery",
      "sandbox-strict",
      "sandbox-restrictions",
      "sandbox-policy-summary",
      "sandbox-policy-folders",
      "sandbox-policy-add-folder",
      "sandbox-policy-blocked-actions",
      "sandbox-policy-network",
      "sandbox-policy-services",
      "sandbox-policy-local-services",
      "sandbox-policy-credentials",
      "sandbox-policy-denials",
      "sandbox-policy-save",
    ]);
    expect(section("limits")?.label).toBe("Limits");
    expect(section("limits")?.scope).toBe("host");
    expect(ids("limits")).toEqual([
      "limits-changed",
      "resource-maxAgents",
      "limits-spend-ceiling",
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
      "pull-request-watch-wakes",
      "pull-request-watch-days",
      "auto-fix-attempts",
      "browser-wait-limit",
      "shield-denials-in-a-row",
      "shield-denials-per-thread",
      "follow-up-lateness-limit",
      "workflow-runs-active",
      "workflow-steps-per-run",
      "workflow-agent-turns-per-run",
      "workflow-script-seconds",
      "tooling-command-confirm",
    ]);
    expect(section("secret-stores")?.label).toBe("Password manager");
    expect(section("secret-stores")?.scope).toBe("host");
    expect(ids("secret-stores")).toEqual([
      "secret-store-link",
      "secret-store-check",
      "thread-secrets-active",
      "thread-secrets-remembered",
      "secret-store-aws-cli",
      "secret-store-aws-cli-key-id",
      "secret-store-aws-cli-secret",
      "secret-store-google-cli",
      "secret-store-google-cli-email",
      "secret-store-google-cli-reference",
      "secret-store-google-cli-scopes",
      "credential-commands",
    ]);
    // The notes lead Memory, and erasing them ends it.
    expect(ids("memory")?.at(0)).toBe("person-memory-entry");
    expect(ids("memory")?.at(-1)).toBe("person-memory-forget");
    expect(section("data")?.label).toBe("Data & storage");
    expect(section("data")?.scope).toBe("host");
    expect(ids("data")).toEqual([
      "data-folder",
      "data-folder-previous",
      "host-backup",
      "host-restore",
      "host-export",
      "tool-call-records",
      "xcode-build-data",
      "todo-list-host",
      "thread-retention",
      "thread-retention-purge",
    ]);
    expect(ids("browser")).toEqual([
      "browser-extensions",
      "browser-profiles",
      "browser-accounts",
      "browser-session-permissions",
      "browser-download-permissions",
      "browser-upload-permissions",
      "browser-agent-downloads",
      "browser-transfer-file-limit",
      "browser-held-download-limit",
      "browser-upload-file-count-limit",
      "browser-captures-per-thread",
      "persistent-browser-owner",
      "browser-flows",
      "browser-recording-frame-rate",
      "browser-recording-size-limit",
      "pick-component-property-reads",
      "pick-component-depth",
    ]);
    expect(section("data")?.keywords).toMatch(/backup/);
    expect(section("data")?.keywords).toMatch(/retention/);
  });

  it("keeps only what agents always follow under Instructions", () => {
    const page = octantSettingsRegistry.sections.find((s) => s.id === "instructions");
    expect(page?.label).toBe("Instructions");
    expect(page?.settings.map((setting) => [setting.id, setting.scope])).toEqual([
      ["your-instructions", "host"],
      ["orchestration-instructions", "host"],
    ]);
  });

  it("holds how a thread starts, answers and ends on Threads, with both sets of earlier defaults last", () => {
    const page = octantSettingsRegistry.sections.find((s) => s.id === "threads");
    expect(page?.label).toBe("Threads");
    expect(page?.settings.map((setting) => [setting.id, setting.scope])).toEqual([
      ["threads-computer", "app"],
      ["checkout-default-access", "app"],
      ["checkout-auto-reviewer", "app"],
      ["checkout-strict", "app"],
      ["checkout-default-model", "host"],
      ["checkout-require-git", "mode"],
      ["checkout-restart-continuation", "mode"],
      ["next-message-suggestions", "app"],
      ["next-message-suggestions-checkout", "app"],
      ["while-turn-runs", "app"],
      ["stream-replies", "app"],
      ["reply-detail", "app"],
      ["put-away-when-done", "host"],
      ["completed-thread-archive", "host"],
      ["enable-text-threads", "app"],
      ["enable-folder-threads", "app"],
      ["next-message-suggestions-text", "app"],
      ["next-message-suggestions-folder", "app"],
      ["text-default-model", "app"],
      ["text-fallback-model", "app"],
      ["text-research-enabled", "app"],
      ["text-research-backend", "app"],
      ["text-restart-continuation", "mode"],
      ["folder-default-model", "host"],
      ["folder-default-access", "host"],
      ["folder-auto-reviewer", "mode"],
      ["folder-strict", "host"],
      ["folder-restart-continuation", "mode"],
    ]);
  });

  it("gathers coordinators, model roles, review flows and what bounds agents on Orchestration", () => {
    const page = octantSettingsRegistry.sections.find((s) => s.id === "orchestration");
    expect(page?.label).toBe("Orchestration");
    expect(page?.settings.map((setting) => setting.id)).toEqual([
      "orchestration-computer",
      "code-coordinator-starting",
      "code-coordinator-auto-review",
      "code-coordinator-show-workers",
      "code-coordinator-open-workers",
      "coordinators-per-project",
      "model-roles",
      "helpers-of-started-threads",
      "agent-models-per-thread",
      "review-flows",
      "review-flows-use-in",
      "review-flows-limits",
      "review-flows-limit-flows",
      "review-flows-limit-steps",
      "review-flows-limit-stages",
      "review-flows-limit-other-checks",
      "review-flows-limit-size",
      "review-flows-limit-fixes",
      "subagent-creation-posture",
      "subagent-concurrency-per-thread",
      "subagent-concurrency-on-host",
      "subagent-working-minutes",
      "subagent-no-limit-full-access",
      "subagent-provider-wait-minutes",
      "child-run-wait-limit",
      "sibling-thread-wait-limit",
      "playbook-steps",
      "playbook-count",
      "playbook-result-bytes",
      "stalled-turn-limit",
      "full-access-stalled-turn-limit",
      "provider-tool-call-pause-limit",
      "background-session-idle-limit",
      "agent-routines-start-active",
      "agent-in-thread-routines-card",
    ]);
    expect(page?.keywords).toMatch(/posture/);
  });

  it("keeps the editor, language servers, debug adapters, diff layout and terminal on Editor & terminal", () => {
    const page = octantSettingsRegistry.sections.find((s) => s.id === "editor");
    expect(page?.label).toBe("Editor & terminal");
    expect(page?.settings.map((setting) => setting.id)).toEqual([
      "code-language-services",
      "code-toolchains-language-servers",
      "code-toolchains-debug-adapters",
      "code-editor-executable",
      "code-editor-arguments",
      "open-in-applications",
      "code-default-diff-layout",
      "code-terminal-shell",
      "terminal-scrollback",
      "terminal-confirm-stop",
    ]);
  });

  it("starts Computers & devices with the list, then how others reach this computer, then sync, activity and agents", () => {
    const page = octantSettingsRegistry.sections.find((s) => s.id === "remote-access");
    expect(page?.label).toBe("Computers & devices");
    const ids = page?.settings.map((setting) => String(setting.id)) ?? [];
    expect(ids[0]).toBe("computers-list");
    const order = ["remote-listener", "connect-address", "public-links", "sync-store"];
    const places = [...order, "access-activity", "agent-access"].map((id) => ids.indexOf(id));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it.each([
    ["Chat model", "text-default-model", "Default model for text conversations"],
    ["Work access", "folder-default-access", "Access for folder threads"],
    ["Code git", "checkout-require-git", "Require a Git repository"],
  ])("finds the current preference by its earlier wording, %s", (query, settingId, label) => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(sections, capabilities, query)).toContainEqual(
      expect.objectContaining({ kind: "setting", settingId, label }),
    );
  });

  it("names two rows that share a page apart in search", () => {
    for (const section of octantSettingsRegistry.sections) {
      const labels = section.settings.map((setting) => setting.label);
      const repeated = labels.filter((label, index) => labels.indexOf(label) !== index);
      expect(repeated, section.label).toEqual([]);
    }
  });

  it("finds the Computer use switch by the disposable desktops it decides too", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(sections, capabilities, "disposable desktop")).toContainEqual(
      expect.objectContaining({ kind: "setting", settingId: "computer-use-enabled" }),
    );
  });

  it("keeps Device tools' rows on Computer use, the emulator's own among them, found by the tools' own words", () => {
    const computerUse = octantSettingsRegistry.sections.find((s) => s.id === "computer-use");
    expect(computerUse?.settings.slice(-3).map((setting) => setting.id)).toEqual([
      "managed-tools-automatic-updates",
      "managed-tools-update-check",
      "code-android-snapshot-boot",
    ]);
    const results = searchSettings(
      listAvailableSections(octantSettingsRegistry, capabilities),
      capabilities,
      "simulator",
    );
    expect(results).toContainEqual(
      expect.objectContaining({
        sectionId: "computer-use",
        settingId: "managed-tools-automatic-updates",
      }),
    );
  });

  it("gives connectors, MCP servers, skills, and Claude and Codex a host-scoped page each", () => {
    const connectors = octantSettingsRegistry.sections.find((s) => s.id === "connectors");
    expect(connectors?.label).toBe("Connectors");
    expect(connectors?.scope).toBe("host");
    expect(connectors?.settings.map((s) => s.id)).toEqual([
      "connectors-catalog",
      "cloud-documents",
      "marketplace-fetches",
    ]);
    const page = (id: string) => {
      const section = octantSettingsRegistry.sections.find((s) => s.id === id);
      return [section?.label, section?.scope, section?.settings.map((s) => String(s.id))];
    };
    expect(page("mcp-servers")).toEqual([
      "MCP servers",
      "host",
      ["mcp-servers", "discovered-mcp-servers"],
    ]);
    expect(page("claude-codex")).toEqual([
      "Claude and Codex",
      "host",
      ["provider-tooling-account", "provider-tooling-configured"],
    ]);
    expect(connectors?.settings.find((s) => s.id === "marketplace-fetches")).toEqual({
      id: "marketplace-fetches",
      label: "Package downloads",
      scope: "host",
      keywords:
        "package downloads providers connectors npm github registry check install privacy off",
    });
    const skills = octantSettingsRegistry.sections.find((s) => s.id === "skills");
    expect(skills?.label).toBe("Skills");
    expect(skills?.scope).toBe("host");
    expect(skills?.settings.map((s) => s.id)).toEqual([
      "skills-discovered",
      "skill-folder-claude",
      "skill-folder-codex",
      "skill-folders-added",
    ]);
  });

  it("keeps keyboard shortcuts in their own Settings destination", () => {
    const general = octantSettingsRegistry.sections.find((s) => s.id === "general");
    const keybindings = octantSettingsRegistry.sections.find((s) => s.id === "keybindings");

    expect(general?.settings.some((setting) => setting.id === "keybindings")).toBe(false);
    expect(keybindings).toMatchObject({
      label: "Keybindings",
      scope: "app",
    });
    expect(keybindings?.settings.map((setting) => setting.id)).toEqual([
      "keybindings",
      "keybindings.json",
      "send-key",
      "markdown-as-you-type",
    ]);
  });

  it("search finds Markdown as you type under Composer", () => {
    const keybindings = octantSettingsRegistry.sections.find((s) => s.id === "keybindings");
    expect(
      keybindings?.settings.find((setting) => setting.id === "markdown-as-you-type"),
    ).toMatchObject({ label: "Markdown as you type", scope: "app" });
  });

  it("search finds Send with beside the composer's shortcuts", () => {
    const keybindings = octantSettingsRegistry.sections.find((s) => s.id === "keybindings");
    expect(keybindings?.settings.find((setting) => setting.id === "send-key")).toMatchObject({
      label: "Send with",
      scope: "app",
    });
    expect(
      octantSettingsRegistry.sections
        .filter((section) => section.id !== "keybindings")
        .flatMap((section) => section.settings)
        .some((setting) => setting.id === "send-key"),
    ).toBe(false);
  });

  it("registers the Skills section for folder-native SKILL.md discovery", () => {
    const skills = octantSettingsRegistry.sections.find((s) => s.id === "skills");
    expect(skills?.label).toBe("Skills");
    expect(skills?.scope).toBe("host");
    expect(skills?.keywords).toMatch(/skill\.md/);
  });

  it("titles the provider section Providers & Models", () => {
    const providers = octantSettingsRegistry.sections.find((s) => s.id === "providers");
    expect(providers?.label).toBe("Providers & Models");
  });

  it("does not offer retired execution-profile settings", () => {
    const ids = octantSettingsRegistry.sections.map((section) => String(section.id));
    expect(ids).not.toContain("profiles");
    expect(ids).not.toContain("advanced");
  });

  it("gates reset-window-bounds on native bounds availability", () => {
    const host = octantSettingsRegistry.sections.find((s) => s.id === "host");
    const resetBounds = host?.settings.find((s) => s.id === "reset-window-bounds");
    expect(resetBounds?.nativeRequired).toBe("nativeBoundsAvailable");
  });

  it("does not gate the Glass control on vibrancy support", () => {
    const appearance = octantSettingsRegistry.sections.find((s) => s.id === "appearance");
    const material = appearance?.settings.find((s) => s.id === "sidebar-material");
    expect(material?.nativeRequired).toBeUndefined();
  });

  it("registers the spend ceiling switch and the two usage-limit defaults in Usage, and the provider and worktree setup destinations", () => {
    const usage = octantSettingsRegistry.sections.find((s) => s.id === "usage");
    expect(usage?.settings.map((setting) => setting.id)).toEqual([
      "spend-ceiling-shown",
      "usage-limit-resume-by-default",
      "usage-limit-snooze-by-default",
    ]);
    const providers = octantSettingsRegistry.sections.find((s) => s.id === "providers");
    expect(providers?.settings.map((setting) => setting.id)).toEqual([
      "providers-computer",
      "provider-permission-persistence",
      "claude-in-chrome",
      "provider-own-telemetry",
      "provider-self-update",
      "provider-usage-access",
      "provider-credential-pass-through",
      "provider-credential-pass-through-add",
      "opencode-managed-update",
      "provider-display-name",
      "provider-binary-path",
      "provider-authentication",
      "provider-api-key",
      "provider-base-url",
      "provider-protocol",
      "provider-manual-model-ids",
      "provider-claude-account",
      "provider-claude-artifacts",
      "provider-web-tools",
      "provider-native-setup",
      "provider-own-memory",
    ]);
    const worktrees = octantSettingsRegistry.sections.find((section) => section.id === "worktrees");
    expect(worktrees?.settings.map((setting) => setting.id)).toEqual([
      "code-worktree-scope",
      "code-worktree-location",
      "code-worktree-start-from-origin",
      "code-worktree-clone-dependencies",
      "code-worktree-clone-env-files",
      "code-background-fetch",
      "code-auto-pull-default-branch",
      "code-worktree-branch-prefix",
      "code-worktree-branch-naming",
      "code-worktree-cleanup-archive",
      "code-worktree-cleanup-merged",
      "code-worktree-cleanup-inactivity",
      "code-worktree-cleanup-days",
      "code-worktree-cleanup-settled",
      "code-worktree-cleanup-settled-days",
      "code-worktree-cleanup-unchanged",
      "code-worktree-cleanup-ignored-files",
      "code-worktree-cleanup-run-now",
      "archived-worktrees",
      "cleaned-up-worktrees",
      "host-worktrees",
    ]);
  });

  it("finds the Project .env option only in a window that offers it", () => {
    const search = (envFileCloningOffered: boolean) => {
      const caps = { ...capabilities, envFileCloningOffered };
      return searchSettings(
        listAvailableSections(octantSettingsRegistry, caps),
        caps,
        "clone .env files",
      );
    };
    const setting = expect.objectContaining({
      settingId: "code-worktree-clone-env-files",
      scope: "project",
    });
    expect(search(false)).not.toContainEqual(setting);
    expect(search(true)).toContainEqual(setting);
  });

  it("does not offer the worktree lists in search where the window has no such section", () => {
    const search = (caps: Parameters<typeof searchSettings>[1]) =>
      searchSettings(
        listAvailableSections(octantSettingsRegistry, caps),
        caps,
        "cleaned-up worktrees",
      )
        .map((result) => (result.kind === "setting" ? String(result.settingId) : ""))
        .filter((id) => id.endsWith("worktrees"));
    // A window with neither list client draws neither section.
    expect(search(capabilities)).toEqual([]);
    expect(search({ ...capabilities, worktreeListsAvailable: true })).toContain(
      "cleaned-up-worktrees",
    );
    expect(search({ ...capabilities, worktreeListsAvailable: true })).not.toContain(
      "host-worktrees",
    );
    const disk = searchSettings(
      listAvailableSections(octantSettingsRegistry, {
        ...capabilities,
        diskCleanupAvailable: true,
      }),
      { ...capabilities, diskCleanupAvailable: true },
      "worktrees on this computer",
    ).map((result) => (result.kind === "setting" ? String(result.settingId) : ""));
    expect(disk).toContain("host-worktrees");
  });

  it("finds Navigator's avatar by bot icon", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    expect(searchSettings(sections, capabilities, "bot icon")).toContainEqual(
      expect.objectContaining({ sectionId: "navigator", settingId: "navigator-avatar" }),
    );
  });

  it("keeps what every provider uses off Octant Harness's page", () => {
    const ids = octantSettingsRegistry.sections.map((section) => String(section.id));
    expect(ids).not.toContain("agents");
    const harness = octantSettingsRegistry.sections.find((s) => s.id === "harness");
    expect(harness?.label).toBe("Octant Harness");
    expect(harness?.settings.map((setting) => setting.id)).toEqual([
      "harness-computer",
      "octant-harness-enabled",
      "model-endpoints",
      "harness-models",
      "advisor",
      "harness-instructions",
      "harness-tools",
      "harness-model-silence",
      "harness-request-tries",
      "harness-command-seconds",
      "harness-command-output",
    ]);
    const navigator = octantSettingsRegistry.sections.find((s) => s.id === "navigator");
    expect(navigator?.label).toBe("Navigator & background tasks");
    expect(navigator?.settings.find((row) => row.id === "navigator-avatar")?.scope).toBe("host");
    expect(navigator?.settings.map((setting) => setting.id)).toEqual([
      "navigator-computer",
      "navigator-avatar",
      "default-model",
      "automatic-model-thread-title",
      "automatic-model-thread-title-model",
      "automatic-model-judge",
      "automatic-model-memory",
      "automatic-model-decision-review",
    ]);
    const threads = octantSettingsRegistry.sections.find((s) => s.id === "threads");
    expect(threads?.settings.map((setting) => String(setting.id))).not.toContain(
      "code-coordinator-starting",
    );
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        "playbook steps",
      ),
    ).toContainEqual(expect.objectContaining({ settingId: "playbook-steps" }));
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        "vision reviewer",
      ),
    ).not.toContainEqual(expect.objectContaining({ settingId: "vision-reviewer" }));
  });

  it("finds the helper working-time budget at its rendered Settings row", () => {
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        "helper working minutes",
      ),
    ).toContainEqual(
      expect.objectContaining({
        sectionId: "orchestration",
        settingId: "subagent-working-minutes",
      }),
    );
  });

  it("finds Model roles by the name Settings uses and by the slot names the CLI keeps", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const query of ["model roles", "main model", "smol"]) {
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({ sectionId: "orchestration", settingId: "model-roles" }),
      );
    }
  });

  it("finds Agents in threads you start by its name and by either of its choices", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const query of [
      "helpers of threads you start",
      "use the thread's model",
      "tagged model",
    ]) {
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({
          sectionId: "orchestration",
          settingId: "helpers-of-started-threads",
        }),
      );
    }
  });

  it("finds Choose agent models per thread by its name, by the row it adds and by what a thread chooses", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const query of [
      "choose agent models per thread",
      "agents row",
      "agents' model",
      "per thread",
    ]) {
      expect(searchSettings(sections, capabilities, query)).toContainEqual(
        expect.objectContaining({
          sectionId: "orchestration",
          settingId: "agent-models-per-thread",
        }),
      );
    }
  });

  it("finds Review flows by flow, review, check, stage and the name of an example flow", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const query of [
      "flow",
      "review",
      "check",
      "stage",
      "trivial",
      "security",
      "review flows",
    ]) {
      expect(searchSettings(sections, capabilities, query), query).toContainEqual(
        expect.objectContaining({ sectionId: "orchestration", settingId: "review-flows" }),
      );
    }
  });

  it("finds Use flows in and each limit of the flows by its own label", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const [query, settingId] of [
      ["use flows in", "review-flows-use-in"],
      ["every code thread", "review-flows-use-in"],
      ["review flow limits", "review-flows-limits"],
      ["steps in a flow", "review-flows-limit-steps"],
      ["stages in a step", "review-flows-limit-stages"],
      ["checks outside the flows", "review-flows-limit-other-checks"],
      ["size of the flows", "review-flows-limit-size"],
      ["fixes after a failed check", "review-flows-limit-fixes"],
    ] as const) {
      expect(searchSettings(sections, capabilities, query), query).toContainEqual(
        expect.objectContaining({ sectionId: "orchestration", settingId }),
      );
    }
  });

  it("finds the Advisor on Octant Harness's page, the one role only the harness has", () => {
    const results = searchSettings(
      listAvailableSections(octantSettingsRegistry, capabilities),
      capabilities,
      "advisor",
    );
    expect(results).toContainEqual(
      expect.objectContaining({ sectionId: "harness", settingId: "advisor" }),
    );
    expect(results).not.toContainEqual(expect.objectContaining({ settingId: "model-roles" }));
  });

  it("finds the Coordinators settings on Orchestration", () => {
    expect(
      searchSettings(
        listAvailableSections(octantSettingsRegistry, capabilities),
        capabilities,
        "starting workers",
      ),
    ).toContainEqual(
      expect.objectContaining({
        sectionId: "orchestration",
        settingId: "code-coordinator-starting",
      }),
    );
  });

  it("holds no more than thirty settings on a page that took settings in", () => {
    for (const id of ["orchestration", "navigator", "providers", "harness"]) {
      const page = octantSettingsRegistry.sections.find((section) => section.id === id);
      const standing = page?.settings.filter((setting) => setting.partOf === undefined);
      expect(standing?.length, id).toBeLessThanOrEqual(30);
    }
  });

  it("finds API model endpoints on Octant Harness's page and on no other page of models", () => {
    const sections = listAvailableSections(octantSettingsRegistry, capabilities);
    for (const [query, settingId] of [
      ["openai-compatible", "model-endpoints"],
      ["sign in with chatgpt", "model-endpoints"],
      ["azure ai foundry", "model-endpoints"],
      ["zero data retention", "model-endpoints"],
      ["key refused", "model-endpoints"],
      ["verify tools", "harness-models"],
      ["context window", "harness-models"],
      ["price per million", "harness-models"],
    ] as const) {
      const results = searchSettings(sections, capabilities, query);
      expect(results, query).toContainEqual(
        expect.objectContaining({ sectionId: "harness", settingId }),
      );
      expect(results.map((result) => result.sectionId)).not.toContain("orchestration");
      expect(results.map((result) => result.sectionId)).not.toContain("navigator");
    }
  });

  it("finds the OpenAI image profile on Voice, images & video first", () => {
    const results = searchSettings(
      listAvailableSections(octantSettingsRegistry, capabilities),
      capabilities,
      "openai image",
    );
    expect(results[0]?.sectionId).toBe("voice");
  });

  it("lands an old link to the model endpoints on Octant Harness's page", () => {
    for (const section of ["harness", "providers"] as const) {
      for (const setting of ["model-endpoints", "provider-cloud-sessions"]) {
        const resolved = resolveDeepLink(
          octantSettingsRegistry,
          capabilities,
          currentSettingsLink({ section, setting }),
        );
        expect(resolved?.section.id).toBe("harness");
        expect(resolved?.settingId).toBe("model-endpoints");
      }
    }
  });

  it("finds the everyday words people search Settings with", () => {
    const available = listAvailableSections(octantSettingsRegistry, capabilities);
    const first = (query: string) => {
      const result = searchSettings(available, capabilities, query)[0];
      return result === undefined
        ? undefined
        : result.kind === "setting"
          ? `${result.sectionId}/${result.settingId}`
          : result.sectionId;
    };
    expect(first("dark mode")).toBe("appearance/appearance.scheme.dark-preset");
    expect(first("password")).not.toBe("keybindings/keybindings");
    expect(first("password")).toBeDefined();
    expect(first("delete my data")).toBe("data/thread-retention-purge");
    // "telemetry" also reaches Safe networks through its "network" synonym.
    const telemetry = searchSettings(available, capabilities, "telemetry").map((result) =>
      result.kind === "setting" ? `${result.sectionId}/${result.settingId}` : result.sectionId,
    );
    expect(telemetry).toContain("diagnostics/data-map");
    // "connector" also reaches Browser extensions through the word "extension",
    // and Access's Servers through "server", so the Skills page is among the
    // first answers rather than always the first.
    expect(
      searchSettings(available, capabilities, "connector")
        .slice(0, 4)
        .map((result) => result.sectionId),
    ).toContain("connectors");
    for (const query of ["mcp", "MCP servers", "mcp server"]) {
      expect(searchSettings(available, capabilities, query)[0]?.sectionId, query).toBe(
        "mcp-servers",
      );
    }
    expect(first("sign out github")).toBe("integrations/github-logout");
    expect(first("hide account emails")).toBe("general/hide-account-identities");
    expect(first("to-do")).toBe("data/todo-list-host");
    // Where it stands in the sidebar, and which computer keeps it.
    expect(
      searchSettings(available, capabilities, "notebook").map((result) => result.sectionId),
    ).toEqual(["sidebar", "data"]);
    expect(first("notif")).toBeDefined();
    expect(first("display name")).toBe("providers/provider-display-name");
  });

  it("finds the settle rules by the words of their own labels and the switch's earlier one", () => {
    const available = listAvailableSections(octantSettingsRegistry, capabilities);
    const found = (query: string) =>
      searchSettings(available, capabilities, query).map((result) =>
        result.kind === "setting" ? result.settingId : result.sectionId,
      );
    for (const query of [
      "pull request merges",
      "closes without merging",
      "no activity",
      "keep threads with open pull request",
      "settle threads when they're done",
    ]) {
      expect(found(query), query).toContain("put-away-when-done");
    }
  });
});

/**
 * Rows a person only passes through (onboarding steps, progress while a sync
 * joins or restores, placeholders shown while nothing is installed) or that
 * repeat a listed row (OpenCode's Update button sits on the listed OpenCode
 * update row), or sit under a listed row as its choices (the settle rules and
 * the quiet-days window under Settle threads automatically, which Settings
 * search finds through that row's keywords). They carry a setting id so a deep link can land on them, but
 * they are not things a person looks up. Project instructions and the pull
 * request reviewer live on a Project's overview, a thread's own choice of
 * reviewer in its Environment, and what a paired browser may do about itself on
 * a page of its own, not in Settings, so Settings search does not list them.
 */
const UNLISTED_SETTING_ROWS = new Set([
  // Shown only while an old text waits for an answer: search lands on Your
  // instructions, right above it.
  "saved-text-instructions",
  // Update all computers, in a browser: search lands on the Updates row, whose
  // keywords hold it.
  "app-updates-all",
  // The sidebar background's parts: search lands on its Sidebar background row.
  "sidebar-background-preset",
  "sidebar-background-overlay-color",
  "sidebar-background-overlay-opacity",
  // Thread retention's own rows: search lands on the section, which holds them all.
  "thread-retention-scope",
  "thread-retention-mode",
  "thread-retention-window",
  // The remote listener's fields: search lands on the Remote listener row
  // under them, and its link on the first of them.
  "remote-listener-hostname",
  "remote-listener-port",
  "remote-listener-certificate",
  "remote-listener-certificate-pem",
  "remote-listener-key-pem",
  // The Google Cloud account's action row: search lands on the account's own row above it.
  "secret-store-google-cli-review",
  "agent-access-code",
  "agent-access-edit",
  "agent-access-sign-in-code",
  // Steps of one Octant Connect sign-in, and questions it asks only at times:
  // search lands on the address above them, or on Sync my profile.
  "connect-email",
  "connect-code",
  "connect-account",
  "connect-suggested-name",
  "connect-profile-choice",
  "connect-thread-settings-choice",
  "connect-thread-settings-retry",
  "remote-setup-connect",
  "first-run-task-mode",
  "first-run-task-project",
  "opencode-managed-available",
  "opencode-managed-update-action",
  "paired-computers-claim",
  "put-away-on-merge",
  "put-away-on-pr-closed",
  "keep-with-open-pr",
  "put-away-when-inactive",
  "project-instructions",
  "project-pr-review",
  "project-pr-review-model",
  "project-pr-review-effort",
  "project-pr-review-comment",
  "project-pr-review-guide",
  "thread-pr-review",
  "thread-pr-review-model",
  "remote-device-session",
  "remote-device-key",
  "remote-device-pairing",
  "sync-ask-again",
  "sync-join-read",
  "sync-leave-replica",
  "sync-restore",
  // The public entrance's choices, found through its switch's row.
  "hub-public-funnel",
  // The code field inside Pair a device, found through that row.
  "remote-pairing-code",
  // The pairing link's network, found through the Pairing link row under it.
  "remote-pairing-network",
  // What the read-only setup checks check and the journey's next step: search
  // lands on the checks row of the same group.
  "remote-setup-server",
  "remote-setup-folder",
  "remote-setup-runtime",
  "remote-setup-next",
  // Memory limits' custom sizes and their Save: search lands on Memory limits above them.
  "host-memory-limits-low",
  "host-memory-limits-very-low",
  "host-memory-limits-save",
  // Computers & devices' way into the shut-down dialog, which the command palette
  // also offers by name.
  "prepare-shutdown",
  // Sub-controls inside Phone notifications (indexed under host-phone-notifications).
  "host-push-route",
  "host-push-development",
  "host-push-apple",
  "host-push-google",
  // A bucket's addressing: search lands on the bucket's Save row, which closes its rows.
  "sync-bucket-addressing",
  // The rows GitHub's Manage opens: search lands on the GitHub connection row
  // above them, or on Log out.
  "github-device-code",
  "github-git-protocol",
  "github-granted-scopes",
  "github-revoke",
  // The Project pickers over Safe networks' and Your servers' lists: search
  // lands on the lists they choose between.
  "safe-networks-project",
  "shield-servers-project",
  // The built-in language servers and debug adapters Octant did not find, found
  // by name through their section's Custom row.
  "code-toolchains-language-servers-missing",
  "code-toolchains-debug-adapters-missing",
  // Permissions' way to the servers it governs, and Computers & devices' way
  // to the public entrance's switch: search lands on the list and the switch.
  "servers-set-up",
  "public-entrance-set-up",
  // Permissions' ways to what Computer use and Browser remember: search lands
  // on those pages' own lists.
  "allowed-computer-use",
  "allowed-browser",
  // The button over the paired devices, found through the list they are in.
  "paired-devices-revoke-all",
]);

/**
 * Rows whose id names one item (a provider, an endpoint, a synced computer),
 * written as a template in the view. Each kind is indexed once by the row
 * named here, which opens the page that lists the items.
 */
const COMPUTED_SETTING_ROWS: Readonly<Record<string, string>> = {
  "appearance.custom.*.*": "appearance.custom",
  "appearance.custom.*.contrast": "appearance.custom",
  "github-read-*": "github-connection",
  "github-profile-*": "github-connection",
  "resource-*": "resource-limits",
  "custom-image-source-*": "custom-image-sources",
  "sync-bucket-*": "sync-bucket",
  "connect-accept-*": "connect-accept",
  "connect-entry-*": "computers-list",
  "connect-left-*": "computers-list",
  "connect-link-*": "connect-provider",
  "connect-passkey-*": "connect-passkey",
  "account-compaction-*-*": "account-compaction",
  "protected-files-*": "protected-files",
  "provider-*-display-name": "provider-display-name",
  "provider-*-binary-path": "provider-binary-path",
  "provider-*-authentication": "provider-authentication",
  "provider-*-sign-in": "provider-authentication",
  "provider-*-oauth-offer": "provider-authentication",
  "provider-*-directory-tenant": "provider-authentication",
  "provider-*-directory-client": "provider-authentication",
  "provider-*-directory-device-code": "provider-authentication",
  "provider-*-directory-issuer": "provider-authentication",
  "provider-*-directory-scope": "provider-authentication",
  "provider-*-google-cloud-project": "provider-authentication",
  "provider-*-google-cloud-location": "provider-authentication",
  "provider-*-bedrock-*": "provider-authentication",
  "provider-*-bedrock-models": "provider-manual-model-ids",
  "provider-*-api-key": "provider-api-key",
  "provider-*-key-header": "provider-authentication",
  "provider-*-base-url": "provider-base-url",
  "provider-*-server": "provider-base-url",
  "provider-*-protocol": "provider-protocol",
  "provider-*-protocol-version": "provider-protocol",
  "provider-*-manual-model-ids": "provider-manual-model-ids",
  "provider-*-media-models": "model-allowlist",
  "provider-*-default-model": "default-model",
  "provider-*-deployment-ids": "provider-manual-model-ids",
  "endpoint-*-cloud-sessions": "model-endpoints",
  "provider-*-claude-artifacts": "provider-claude-artifacts",
  "provider-*-claude-code-mode": "claude-code-mode",
  "provider-*-codex-background-compaction": "codex-background-compaction",
  "provider-*-native-setup": "provider-native-setup",
  "provider-*-web-tools": "provider-web-tools",
  "provider-*-own-memory": "provider-own-memory",
  "provider-tooling-*": "provider-tooling-configured",
  "*-config-directory": "provider-claude-account",
  "*-accent": "provider-claude-account",
  "*-auth-login": "provider-claude-account",
  "*-auth-status": "provider-claude-account",
  "opencode-managed-consent-*": "opencode-managed-update",
  "endpoint-*-key": "model-endpoints",
  "endpoint-*-name": "model-endpoints",
  "endpoint-*-remove": "model-endpoints",
  "endpoint-*-use": "model-endpoints",
  "endpoint-*-data-*": "model-endpoints",
  "harness-slot-*": "model-roles",
  "open-in-*": "open-in-applications",
  "code-toolchains-language-servers-*": "code-toolchains-language-servers",
  "code-toolchains-debug-adapters-*": "code-toolchains-debug-adapters",
  "managed-tool-*": "managed-tools-automatic-updates",
  "paired-computer-*": "computers-list",
  "paired-device-*": "computers-list",
  "storage-location-*": "storage-add",
  "shield-server-*": "shield-servers-list",
  "found-computer-*": "paired-computers-find",
  "placement-*": "placement-enabled",
  "placement-link-*": "placement-project",
  "person-memory-sync-computer-*": "person-memory-sync-computer",
  "agent-grant-*": "agent-access",
  "sync-approver-*": "sync-members",
  "sync-connect-computer-*": "sync-connect",
  "sync-join-request-*": "sync-members",
  "sync-member-*": "sync-members",
  "linear-account-*": "linear-connection",
  "linear-project-*": "linear-projects",
  "computer-use-remembered-apps-*": "computer-use-remembered-apps",
  "browser-agent-downloads-*": "browser-agent-downloads",
  "host-updates-*-readonly": "paired-host-updates-select",
  "host-updates-*-loading": "paired-host-updates-select",
  "host-updates-*-error": "paired-host-updates-select",
  "host-updates-*-summary": "paired-host-updates-select",
  "host-updates-*-mode": "paired-host-updates-select",
  "host-updates-*-window": "paired-host-updates-select",
  "host-updates-*-channel": "paired-host-updates-select",
  "host-updates-*-pin": "paired-host-updates-select",
  "host-updates-*-rollback": "paired-host-updates-select",
};

/** The typography rows `ThemeAppearanceEditor` builds from a surface and a field. */
const TYPOGRAPHY_ROWS = [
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
];

describe("Settings search coverage", () => {
  const sourceRoot = join(import.meta.dirname, "..");
  // The component gallery draws sample Settings rows to show the row's shape;
  // they are not rows of any Settings page, so search has nothing to index.
  const sources = readdirSync(sourceRoot, { recursive: true })
    .map(String)
    .filter(
      (name) => name.endsWith(".tsx") && !name.includes(".test.") && !/^gallery[\\/]/.test(name),
    )
    .map((name) => readFileSync(join(sourceRoot, name), "utf8"));
  const registered = new Set(
    octantSettingsRegistry.sections.flatMap((section) =>
      section.settings.map((setting) => String(setting.id)),
    ),
  );

  it("indexes every Settings row a person can see, so search never misses one", () => {
    const rendered = new Set<string>();
    for (const source of sources) {
      for (const match of source.matchAll(
        /settingId=(?:"([a-z0-9.-]+)"|\{settingId\("([a-z0-9.-]+)"\)\})/g,
      )) {
        const id = match[1] ?? match[2];
        if (id !== undefined) rendered.add(id);
      }
    }
    const missing = [...rendered].filter(
      (id) => !registered.has(id) && !UNLISTED_SETTING_ROWS.has(id),
    );
    expect(missing).toEqual([]);
  });

  it("indexes every kind of per-item Settings row by a row of its own", () => {
    const patterns = new Set<string>();
    for (const source of sources) {
      // A computed id is a template inside the attribute, which may wrap onto
      // the next line behind a condition.
      for (const match of source.matchAll(/settingId=\{[^`]{0,120}?`([^`]+)`/g)) {
        if (match[1] !== undefined) patterns.add(match[1].replace(/\$\{[^}]+\}/g, "*"));
      }
    }
    expect(patterns.size).toBeGreaterThan(0);
    const unclassified = [...patterns].filter((pattern) => !(pattern in COMPUTED_SETTING_ROWS));
    expect(unclassified).toEqual([]);
    const unindexed = Object.values(COMPUTED_SETTING_ROWS).filter((id) => !registered.has(id));
    expect(unindexed).toEqual([]);
    expect(TYPOGRAPHY_ROWS.filter((id) => !registered.has(id))).toEqual([]);
  });
});
