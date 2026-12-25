import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ExtensionCommand,
  ExtensionCommandResult,
  ExtensionEffectiveSnapshot,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { ExtensionActivationScope } from "@octant/contracts/extensions";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { firstPartyPluginCatalog } from "../shell/firstPartyPluginCatalog";
import { ExtensionsSettingsView } from "./ExtensionsSettingsView";

const extensionId = "15000000-0000-4000-8000-000000000001";
const packageId = "15000000-0000-4000-8000-000000000002";
const digest = `sha256:${"a".repeat(64)}`;
const catalogEpoch = `sha256:${"b".repeat(64)}`;
const scope: ExtensionActivationScope = {
  hostId: "local" as never,
  mode: "code",
  projectId: null,
  threadId: null,
  providerFamily: "openai-compatible" as never,
};

type Activation = ExtensionSnapshot["packages"][number]["activation"];
type EffectiveState = ExtensionSnapshot["packages"][number]["components"][number]["effectiveState"];
type Preview = Extract<ExtensionCommandResult, { readonly kind: "package-inspected" }>["preview"];

function previewReview(overrides: Partial<Preview["review"]> = {}): Preview["review"] {
  return {
    description: "Build and refine projects with the Build Helper workflows.",
    provenance: {
      canonicalUrl: "https://example.com/build-helper",
      publisher: "Example Publisher",
      reviewed: false,
    },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos"],
      modes: ["code"],
      providerFamilies: [],
    },
    declaredCapabilities: ["mcp"],
    components: [
      {
        id: "server",
        kind: "mcp-server",
        displayName: "Server",
        declaredCapabilities: ["mcp"],
      },
    ],
    ...overrides,
  } as never;
}

function baseActivation(overrides: Partial<Activation> = {}): Activation {
  return {
    installed: true,
    trusted: false,
    pluginDesired: false,
    componentDesired: false,
    compatible: true,
    policyAllowed: true,
    quarantined: false,
    draining: false,
    broken: false,
    unavailable: false,
    interrupted: false,
    waiting: false,
    ...overrides,
  } as never;
}

interface InstalledSnapshotOptions {
  readonly activation?: Activation;
  readonly componentActivation?: Activation;
  readonly componentEffectiveState?: EffectiveState;
  readonly publisher?: Record<string, string>;
  readonly updated?: {
    readonly previousVersion: string;
    readonly previousDigest: string;
    readonly at: string;
    readonly rollbackAvailable: boolean;
  };
  readonly diagnostics?: ReadonlyArray<{ readonly code: string; readonly message: string }>;
}

function installedSnapshot(options: InstalledSnapshotOptions = {}): ExtensionSnapshot {
  const activation = options.activation ?? baseActivation();
  const componentActivation = options.componentActivation ?? activation;
  const effectiveState: EffectiveState =
    options.componentEffectiveState ??
    (activation.trusted && activation.pluginDesired && activation.componentDesired
      ? ({ kind: "effective" } as never)
      : ({ kind: "blocked", reason: "untrusted" } as never));
  return {
    sequence: 7 as never,
    snapshotAt: "2026-07-29T12:00:00.000Z" as never,
    packages: [
      {
        extensionId: extensionId as never,
        packageId: packageId as never,
        slug: "build-helper" as never,
        displayName: "Build Helper",
        stateVersion: 3 as never,
        version: "1.2.0" as never,
        digest: digest as never,
        source: {
          kind: "catalog",
          catalogId: "octant" as never,
          entryId: "build-helper" as never,
        },
        compatibility: {
          platforms: ["macos"],
          modes: ["code"],
          providerFamilies: [],
        },
        activation,
        ...(options.publisher === undefined ? {} : { publisher: options.publisher }),
        ...(options.updated === undefined ? {} : { updated: options.updated }),
        components: [
          {
            component: {
              id: "server" as never,
              kind: "mcp-server",
              displayName: "Server",
              declaredCapabilities: ["mcp"],
              entryPoint: "runtime/main.mjs",
            },
            activation: componentActivation,
            effectiveState,
          },
        ],
        diagnostics: options.diagnostics ?? [],
      },
    ],
    collisions: [],
  } as never;
}

function effectiveSnapshot(
  snapshot: ExtensionSnapshot,
  overrides: Partial<ExtensionEffectiveSnapshot> = {},
): ExtensionEffectiveSnapshot {
  return {
    sequence: snapshot.sequence,
    snapshotAt: snapshot.snapshotAt,
    scope,
    catalogEpoch: catalogEpoch as never,
    catalogStatus: "available",
    stale: false,
    packages: snapshot.packages.map((pkg) => ({
      ...pkg,
      components: pkg.components.map((componentState) => ({
        component: componentState.component,
        activation: componentState.activation,
        policy: {
          revision: 0,
          projectRevision: 0,
          threadRevision: 0,
          hostAllowed: true,
          modeAllowed: true,
          projectAllowed: true,
          threadAllowed: true,
          policyAllowed: true,
        },
        effectiveState: componentState.effectiveState,
        contextContribution: {
          kind: "zero" as const,
          reason:
            componentState.effectiveState.kind === "effective"
              ? ("not-selected" as const)
              : componentState.effectiveState.reason,
        },
      })),
    })),
    collisions: [],
    ...overrides,
  } as never;
}

function client(
  snapshots: {
    readonly snapshot?: ExtensionSnapshot;
    readonly effective?: ExtensionEffectiveSnapshot;
  } = {},
): ExtensionClient & {
  readonly calls: Array<ExtensionCommand>;
  readonly results: Array<ExtensionCommandResult>;
} {
  const calls: Array<ExtensionCommand> = [];
  const results: Array<ExtensionCommandResult> = [];
  const snapshot = snapshots.snapshot ?? installedSnapshot();
  const effective = snapshots.effective ?? effectiveSnapshot(snapshot);
  return {
    calls,
    results,
    snapshot: vi.fn(async () => snapshot),
    effectiveState: vi.fn(async () => effective),
    addUserMcpServer: vi.fn(async () => {
      const result: ExtensionCommandResult = {
        kind: "extension-command-failed",
        failure: { category: "unavailable", message: "Not configured in this test." },
      };
      return result;
    }),
    listDiscoveredTooling: vi.fn(async () => ({ servers: [], plugins: [], notes: [] })),
    runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
    mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" }) as const),
    projectPins: vi.fn(async () => ({ projects: [], pins: [] })),
    applyDiscoveredTooling: vi.fn(async () => {
      const result: ExtensionCommandResult = {
        kind: "extension-command-failed",
        failure: { category: "unavailable", message: "Not configured in this test." },
      };
      return result;
    }),
    importLocalPluginReceipt: vi.fn(async () => {
      const result: ExtensionCommandResult = {
        kind: "extension-command-failed",
        failure: {
          category: "unavailable",
          message: "Local plugin import is not configured in this test.",
        },
      };
      results.push(result);
      return result;
    }),
    execute: vi.fn(async (command: ExtensionCommand) => {
      calls.push(command);
      if (command.kind === "search-catalog") {
        const result: ExtensionCommandResult = {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "octant" as never,
                entryId: "build-helper" as never,
              },
            },
          ],
        };
        results.push(result);
        return result;
      }
      if (command.kind === "inspect-package") {
        const result: ExtensionCommandResult = {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant:build-helper" as never,
              },
            },
            review: previewReview(),
            diagnostics: [],
          },
        };
        results.push(result);
        return result;
      }
      if (command.kind === "uninstall-package") {
        const result: ExtensionCommandResult = {
          kind: "extension-state-updated",
          snapshot: { ...snapshot, packages: [] },
        };
        results.push(result);
        return result;
      }
      const result: ExtensionCommandResult = {
        kind: "extension-state-updated",
        snapshot,
      };
      results.push(result);
      return result;
    }),
  } as never;
}

/* The Installed / Marketplace view switch is a segmented choice at the first
   section's head; its two buttons are read through the group so a button
   elsewhere that mentions the marketplace cannot be mistaken for it. */
function viewButton(name: RegExp) {
  return within(screen.getByRole("group", { name: "View" })).getByRole("button", { name });
}

async function findViewButton(name: RegExp) {
  return within(await screen.findByRole("group", { name: "View" })).getByRole("button", { name });
}

describe("ExtensionsSettingsView", () => {
  it("keeps installed controls mounted while a lifecycle change refreshes the snapshot", async () => {
    const c = client();
    const pending = Promise.withResolvers<ExtensionSnapshot>();
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce(installedSnapshot())
      .mockReturnValueOnce(pending.promise);
    render(
      <ExtensionsSettingsView initialView="installed" client={{ ...c, snapshot }} scope={scope} />,
    );
    const title = await screen.findByText("Build Helper");
    fireEvent.click(screen.getByRole("button", { name: /trust source/i }));
    await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Build Helper")).toBe(title);
    expect(screen.queryByText("Loading extensions…")).not.toBeInTheDocument();
    await act(async () => pending.resolve(installedSnapshot()));
    expect(screen.getByText("Build Helper")).toBe(title);
  });

  it("uses open collection sections for installed packages and standalone skills", async () => {
    const c = client({ snapshot: installedSnapshot({ activation: baseActivation() }) });
    const { container } = render(
      <ExtensionsSettingsView initialView="installed" client={c} scope={scope} />,
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Extension packages" })).toBeVisible(),
    );
    expect(
      screen.getByRole("heading", { name: "Extension packages" }).closest("section"),
    ).toHaveClass("extensions-settings__section");
    expect(
      screen.getByRole("heading", { name: "Standalone skills" }).closest("section"),
    ).toHaveClass("extensions-settings__section");
    expect(container.querySelector(".extensions-settings__section.setgroup")).toBeNull();
  });

  it("loads installed packages and shows desired-vs-effective, provenance, and compatibility", async () => {
    const snapshot = installedSnapshot({
      activation: baseActivation({ trusted: true, pluginDesired: true, componentDesired: true }),
      componentEffectiveState: { kind: "effective" } as never,
    });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.getByText("1.2.0")).toBeInTheDocument();
    expect(screen.getByText("macos")).toBeInTheDocument();
    expect(screen.getByText("code")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: /effective/i })).toBeInTheDocument();
  });

  it("still lists installed packages when the scope's effective state cannot be read", async () => {
    const c = client();
    c.effectiveState = vi.fn(async () => {
      throw new Error("Package source is unavailable.");
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.queryByText("Extensions are unavailable.")).not.toBeInTheDocument();
  });

  it("hides uninstalled lifecycle tombstones from the Installed tab", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() =>
      expect(screen.getByText("No extension packages are installed.")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Build Helper")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /uninstall/i })).not.toBeInTheDocument();
  });

  it("renders source-qualified Project and user-global standalone skills with collisions", async () => {
    const projectSkillId =
      "agents-skills-directory:project-skill:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as never;
    const globalSkillId =
      "agents-skills-directory:global-skill:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as never;
    const snapshot = {
      ...installedSnapshot({ activation: baseActivation({ installed: false }) }),
      skills: [
        {
          skill: {
            qualifiedId: projectSkillId,
            name: "review",
            sourceKind: "agents-skills-directory",
            digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "project:project-123:parent-1",
          },
          displayName: "Project review",
          provenance: { reviewed: false },
          contentBytes: 128,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
        {
          skill: {
            qualifiedId: globalSkillId,
            name: "review",
            sourceKind: "agents-skills-directory",
            digest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "user-global",
          },
          displayName: "Global review",
          provenance: { reviewed: false },
          contentBytes: 256,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
      ],
      collisions: [
        {
          name: "review",
          candidates: [projectSkillId, globalSkillId],
        },
      ],
    } as unknown as ExtensionSnapshot;
    const c = client({ snapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() => expect(screen.getByText("Project review")).toBeInTheDocument());
    expect(screen.getByText("Global review")).toBeInTheDocument();
    // The row's second line says where it came from and the one step it is
    // waiting on, instead of a separate status column.
    expect(screen.getByText("Project skill · Needs review")).toBeInTheDocument();
    expect(screen.getByText("User skill · Needs review")).toBeInTheDocument();
    expect(screen.queryByText("Project skills · parent 1")).toBeNull();
    expect(screen.queryByText("User-global · ~/.agents/skills")).toBeNull();
    expect(screen.queryByText(String(projectSkillId))).toBeNull();
    expect(screen.queryByText(String(globalSkillId))).toBeNull();
    expect(screen.getByRole("status", { name: "Standalone skill summary" })).toHaveTextContent(
      "2 need review",
    );
    expect(screen.queryByText("Blocked — Untrusted")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details for Project review" }));
    expect(screen.getByText("Project skills · parent 1")).toBeVisible();
    expect(screen.getByText(String(projectSkillId))).toBeVisible();
    expect(screen.getByText("Blocked — Untrusted")).toBeVisible();
    expect(screen.queryByText(String(globalSkillId))).toBeNull();
    expect(screen.getByRole("status", { name: "Skill name collision: review" })).toHaveTextContent(
      "2 source-qualified candidates",
    );
    expect(c.calls).toContainEqual({ kind: "reconcile-skills" });
  });

  it("says when the Project's copy of a skill is in use and names the one turned off for it", async () => {
    const projectSkillId =
      "agents-skills-directory:project-skill:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as never;
    const globalSkillId =
      "agents-skills-directory:global-skill:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as never;
    const skill = (qualifiedId: string, displayName: string, sourceRef: string, on: boolean) => ({
      skill: {
        qualifiedId,
        name: "review",
        sourceKind: "agents-skills-directory",
        digest: qualifiedId.slice(qualifiedId.indexOf("sha256:")),
        available: true,
      },
      source: { kind: "agents-skills-directory", sourceRef },
      displayName,
      provenance: { reviewed: true },
      contentBytes: 128,
      reviewed: true,
      desiredEnabled: on,
      effectiveState: on ? { kind: "effective" } : { kind: "blocked", reason: "superseded" },
    });
    const snapshot = {
      ...installedSnapshot({ activation: baseActivation({ installed: false }) }),
      skills: [
        skill(projectSkillId, "Project review", "project:project-123:root", true),
        skill(globalSkillId, "Global review", "user-global", false),
      ],
      collisions: [],
      projectSkillsInUse: [{ name: "review", used: projectSkillId, gaveWay: globalSkillId }],
    } as unknown as ExtensionSnapshot;

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={client({ snapshot })}
        scope={scope}
      />,
    );

    expect(
      await screen.findByRole("status", { name: "Project skill in use: review" }),
    ).toHaveTextContent(
      "Two skills named review were on. The Project's copy, Project review, is used, and Global review was turned off. Turn Global review on to use it instead.",
    );
  });

  it("shows the .claude/skills source on the row and in expanded details alongside .agents/skills", async () => {
    const agentsRootId =
      "agents-skills-directory:project:project-123:root:review:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as never;
    const claudeRootId =
      "agents-skills-directory:project:project-123:claude:root:review:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as never;
    const claudeWorkingId =
      "agents-skills-directory:project:project-123:thread:thread-1:claude:working:triage:sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc" as never;
    const claudeParentId =
      "agents-skills-directory:project:project-123:claude:parent-1:audit:sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd" as never;
    const snapshot = {
      ...installedSnapshot({ activation: baseActivation({ installed: false }) }),
      skills: [
        {
          skill: {
            qualifiedId: agentsRootId,
            name: "review",
            sourceKind: "agents-skills-directory",
            digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "project:project-123:root",
          },
          displayName: "Agents root review",
          provenance: { reviewed: false },
          contentBytes: 128,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
        {
          skill: {
            qualifiedId: claudeRootId,
            name: "review",
            sourceKind: "agents-skills-directory",
            digest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "project:project-123:claude:root",
          },
          displayName: "Claude root review",
          provenance: { reviewed: false },
          contentBytes: 256,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
        {
          skill: {
            qualifiedId: claudeWorkingId,
            name: "triage",
            sourceKind: "agents-skills-directory",
            digest: "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "project:project-123:thread:thread-1:claude:working",
          },
          displayName: "Claude working triage",
          provenance: { reviewed: true },
          contentBytes: 192,
          reviewed: true,
          desiredEnabled: true,
          effectiveState: { kind: "effective" },
        },
        {
          skill: {
            qualifiedId: claudeParentId,
            name: "audit",
            sourceKind: "agents-skills-directory",
            digest: "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
            available: true,
          },
          source: {
            kind: "agents-skills-directory",
            sourceRef: "project:project-123:claude:parent-1",
          },
          displayName: "Claude parent audit",
          provenance: { reviewed: true },
          contentBytes: 160,
          reviewed: true,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "disabled-by-user" },
        },
      ],
      collisions: [
        {
          name: "review",
          candidates: [agentsRootId, claudeRootId],
        },
      ],
    } as unknown as ExtensionSnapshot;
    const c = client({ snapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() => expect(screen.getByText("Claude root review")).toBeInTheDocument());
    expect(screen.getByText("Project skill · Needs review")).toBeInTheDocument();
    expect(screen.getByText("Project skill · .claude/skills · Needs review")).toBeInTheDocument();
    expect(screen.getAllByText("Project skill · .claude/skills")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Show details for Agents root review" }));
    expect(screen.getByText("Project skills · .agents/skills")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Show details for Claude root review" }));
    expect(screen.getByText("Project skills · .claude/skills")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Show details for Claude working triage" }));
    expect(screen.getByText("Project skills · .claude/skills · working directory")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Show details for Claude parent audit" }));
    expect(screen.getByText("Project skills · .claude/skills · parent 1")).toBeVisible();
  });

  it("bounds a long installed skill list and filters it locally", async () => {
    const user = userEvent.setup();
    const base = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const skills = Array.from({ length: 14 }, (_, index) => ({
      skill: {
        qualifiedId:
          `agents-skills-directory:skill-${String(index)}:sha256:${String(index).padStart(64, "0")}` as never,
        name: `skill-${String(index)}`,
        sourceKind: "agents-skills-directory" as const,
        digest: `sha256:${String(index).padStart(64, "0")}` as never,
        available: true,
      },
      source: { kind: "agents-skills-directory" as const, sourceRef: "user-global" },
      displayName: `Skill ${String(index)}`,
      provenance: { reviewed: false },
      contentBytes: 128,
      reviewed: false,
      desiredEnabled: false,
      effectiveState: { kind: "blocked" as const, reason: "untrusted" as const },
    }));
    const c = client({ snapshot: { ...base, skills } as unknown as ExtensionSnapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await screen.findByText("Skill 0");
    const list = screen.getByRole("list", { name: "Standalone skills" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Show all 14 skills" })).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Filter installed skills" });
    await user.type(search, "Skill 13");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Skill 13")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear installed skill filter" })).toBeVisible();
  });

  function standaloneSkillSnapshot(options: {
    readonly desiredEnabled: boolean;
    readonly effectiveState: unknown;
  }): ExtensionSnapshot {
    const base = installedSnapshot({ activation: baseActivation({ installed: false }) });
    return {
      ...base,
      packages: [],
      skills: [
        {
          skill: {
            qualifiedId: `agents-skills-directory:review:${digest}` as never,
            name: "review",
            sourceKind: "agents-skills-directory" as const,
            digest: digest as never,
            available: true,
          },
          source: { kind: "agents-skills-directory" as const, sourceRef: "user-global" },
          displayName: "Review helper",
          provenance: { reviewed: true },
          contentBytes: 128,
          reviewed: true,
          desiredEnabled: options.desiredEnabled,
          effectiveState: options.effectiveState,
        },
      ],
    } as unknown as ExtensionSnapshot;
  }

  it("keeps enabling a standalone skill disabled while runtime cleanup is unresolved", async () => {
    const c = client({
      snapshot: standaloneSkillSnapshot({
        desiredEnabled: false,
        effectiveState: { kind: "blocked", reason: "unavailable" },
      }),
    });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    const enable = await screen.findByRole("switch", { name: "Enable Review helper" });
    expect(enable).toHaveAttribute("aria-checked", "false");
    expect(enable).toHaveAttribute("data-disabled");
    fireEvent.click(enable);
    expect(c.calls.some((command) => command.kind === "set-skill-desired")).toBe(false);
  });

  it("still allows disabling a standalone skill that is desired-on while runtime-blocked", async () => {
    const c = client({
      snapshot: standaloneSkillSnapshot({
        desiredEnabled: true,
        effectiveState: { kind: "blocked", reason: "draining" },
      }),
    });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    const disable = await screen.findByRole("switch", { name: "Enable Review helper" });
    expect(disable).toHaveAttribute("aria-checked", "true");
    expect(disable).not.toHaveAttribute("data-disabled");
    fireEvent.click(disable);
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) => command.kind === "set-skill-desired" && command.desired === false,
        ),
      ).toBe(true),
    );
  });

  it("says why a skill switched on is not running when the host prohibits it", async () => {
    const c = client({
      snapshot: standaloneSkillSnapshot({
        desiredEnabled: true,
        effectiveState: { kind: "blocked", reason: "host-prohibited" },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    const toggle = await screen.findByRole("switch", { name: "Enable Review helper" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Blocked on this computer/)).toBeVisible();
  });

  it("shows an honest blocked state and reason when a component is not effective", async () => {
    const snapshot = installedSnapshot();
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);

    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.getByRole("status", { name: /blocked/i })).toBeInTheDocument();
    expect(screen.getByText(/untrusted/i)).toBeInTheDocument();
  });

  it("surfaces quarantine, draining, broken, unavailable, interrupted, and waiting runtime states", async () => {
    const states = [
      "quarantined",
      "draining",
      "broken",
      "unavailable",
      "interrupted",
      "waiting",
    ] as const;
    for (const state of states) {
      const activation = baseActivation({
        trusted: true,
        pluginDesired: true,
        componentDesired: true,
        [state]: true,
      });
      const snapshot = installedSnapshot({
        activation,
        componentActivation: activation,
        componentEffectiveState: { kind: "blocked", reason: state } as never,
      });
      document.body.innerHTML = "";
      const c = client({ snapshot });
      render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
      await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
      expect(screen.getByText(new RegExp(state, "i"))).toBeInTheDocument();
    }
  });

  it("shows the pinned and the new publisher key together, and sends either publisher action with the key shown", async () => {
    const pinned = `ed25519:${"a".repeat(64)}`;
    const selected = `ed25519:${"b".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ quarantined: true }),
        publisher: { pinned, selected, held: "publisher-changed" },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    const keys = screen.getByLabelText("Publisher keys");
    expect(within(keys).getByText("Pinned publisher").nextSibling?.textContent).toBe(pinned);
    expect(within(keys).getByText("New publisher").nextSibling?.textContent).toBe(selected);
    expect(screen.getByText(/Another publisher signed this version/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Trust new publisher" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "trust-new-publisher" && String(command.publisherKey) === selected,
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Forget publisher" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Forget publisher" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "forget-publisher" && String(command.publisherKey) === pinned,
        ),
      ).toBe(true),
    );
  });

  it("shows what an update that kept trust changed and when, and rolls it back in one click", async () => {
    const previousDigest = `sha256:${"c".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ trusted: true, pluginDesired: true }),
        updated: {
          previousVersion: "1.1.0",
          previousDigest,
          at: "2026-11-13T09:30:00.000Z",
          rollbackAvailable: true,
        },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    const notice = screen.getByRole("status", { name: "Updated" });
    expect(notice).toHaveTextContent("Updated from v1.1.0 to v1.2.0");
    expect(notice).toHaveTextContent("2026-11-13");
    const digests = screen.getByLabelText("Update digests");
    expect(within(digests).getByText("Was").nextSibling?.textContent).toBe(previousDigest);
    expect(within(digests).getByText("Now").nextSibling?.textContent).toBe(digest);

    fireEvent.click(screen.getByRole("button", { name: "Roll back to v1.1.0" }));
    await waitFor(() =>
      expect(c.calls).toContainEqual({
        kind: "rollback-package",
        extensionId,
        packageId,
        version: "1.1.0",
        digest: previousDigest,
        restoreTrust: true,
      }),
    );
  });

  it("shows the key a first signed version carries and says trusting the source pins it", async () => {
    const selected = `ed25519:${"b".repeat(64)}`;
    const c = client({ snapshot: installedSnapshot({ publisher: { selected } }) });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(screen.getByText(/Trusting this source pins the key below/)).toBeInTheDocument();
    const keys = screen.getByLabelText("Publisher keys");
    expect(within(keys).getByText("Signed by").nextSibling?.textContent).toBe(selected);
    expect(screen.getByRole("button", { name: "Trust source" })).toBeEnabled();
  });

  it("says an unsigned held version is unsigned and does not offer to trust a new publisher", async () => {
    const pinned = `ed25519:${"a".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ quarantined: true }),
        publisher: { pinned, held: "publisher-changed" },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(screen.getByText(/This version is unsigned/)).toBeInTheDocument();
    expect(screen.queryByText(/Another publisher signed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Trust new publisher" })).not.toBeInTheDocument();
  });

  it("disables Trust source while the package is held for a new publisher", async () => {
    const pinned = `ed25519:${"a".repeat(64)}`;
    const selected = `ed25519:${"b".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ quarantined: true }),
        publisher: { pinned, selected, held: "publisher-changed" },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: "Trust source" })).toBeDisabled();
  });

  it("keeps Revoke trust usable on a held package that is still trusted", async () => {
    const pinned = `ed25519:${"a".repeat(64)}`;
    const selected = `ed25519:${"b".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ trusted: true }),
        publisher: { pinned, selected, held: "publisher-changed" },
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: "Revoke trust" })).toBeEnabled();
  });

  it("shows the publisher hold sentence once even when the host also reports it as a diagnostic", async () => {
    const pinned = `ed25519:${"a".repeat(64)}`;
    const selected = `ed25519:${"b".repeat(64)}`;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ quarantined: true }),
        publisher: { pinned, selected, held: "publisher-changed" },
        diagnostics: [
          {
            code: "outside-driver-publisher-changed",
            message:
              "Another publisher signed this package, or nobody did. It stays held until you trust the new publisher or forget the old one.",
          },
          { code: "other", message: "Something else." },
        ],
      }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(screen.getAllByText(/Another publisher signed/)).toHaveLength(1);
    expect(screen.getByText("Something else.")).toBeInTheDocument();
  });

  it("trusts, enables the plugin, enables the component, and uninstalls through the client", async () => {
    const c = client();
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    // Wait for the refreshed snapshot and the command to settle before the next action.
    const expectCommandThenSettled = async (match: (command: ExtensionCommand) => boolean) => {
      await waitFor(() => {
        expect(c.calls.some(match)).toBe(true);
        expect(screen.getByRole("button", { name: /uninstall/i })).toBeEnabled();
      });
    };

    fireEvent.click(screen.getByRole("button", { name: /trust source/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-source-trust" && command.trusted,
    );

    fireEvent.click(screen.getByRole("button", { name: /enable plugin/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-plugin-desired" && command.desired,
    );

    fireEvent.click(screen.getByRole("button", { name: /enable component/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-component-desired" && command.desired,
    );

    fireEvent.click(screen.getByRole("button", { name: /uninstall/i }));
    const uninstallDialog = await screen.findByRole("dialog", { name: /uninstall/i });
    fireEvent.click(within(uninstallDialog).getByRole("button", { name: "Uninstall extension" }));
    await waitFor(() =>
      expect(c.calls.some((command) => command.kind === "uninstall-package")).toBe(true),
    );
  });

  it("shows a plugin built into Octant with only its on/off switch, and switches it off through the client", async () => {
    const github = firstPartyPluginCatalog().find((plugin) => plugin.slug === "github");
    if (github === undefined) throw new Error("GitHub is not in the first-party catalog.");
    const on = baseActivation({ trusted: true, pluginDesired: true, componentDesired: true });
    const snapshot = {
      ...installedSnapshot(),
      packages: [
        {
          extensionId: github.extensionId,
          packageId: github.packageId,
          slug: github.slug,
          displayName: github.displayName,
          stateVersion: 2 as never,
          version: github.version,
          digest: github.digest,
          source: github.source,
          compatibility: github.compatibility,
          activation: on,
          components: github.components.map((component) => ({
            component,
            activation: on,
            effectiveState: { kind: "effective" as const },
          })),
          diagnostics: [],
        },
      ],
    } as ExtensionSnapshot;
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    const card = (await screen.findByText("GitHub")).closest("li");
    if (card === null) throw new Error("The GitHub card is missing.");
    expect(within(card).getByText("Built into Octant")).toBeInTheDocument();
    const toggle = within(card).getByRole("switch", { name: "Enable GitHub" });
    expect(toggle).toBeChecked();
    for (const name of [/uninstall/i, /trust/i, /enable plugin/i, /component/i]) {
      expect(within(card).queryByRole("button", { name })).not.toBeInTheDocument();
    }

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(c.calls).toContainEqual({
        kind: "set-plugin-desired",
        commandVersion: 1,
        extensionId: github.extensionId,
        expectedStateVersion: 2,
        desired: false,
      }),
    );
  });

  it("disables enabling the plugin/component while quarantine or drain is pending and desired is off", async () => {
    const activation = baseActivation({ trusted: true, quarantined: true });
    const snapshot = installedSnapshot({
      activation,
      componentActivation: activation,
      componentEffectiveState: { kind: "blocked", reason: "quarantined" } as never,
    });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /enable plugin/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /enable component/i })).toBeDisabled();
  });

  it("allows disabling the plugin when it is desired-on but runtime-blocked (quarantined)", async () => {
    const activation = baseActivation({
      trusted: true,
      pluginDesired: true,
      quarantined: true,
    });
    const snapshot = installedSnapshot({
      activation,
      componentActivation: baseActivation({
        trusted: true,
        pluginDesired: true,
        componentDesired: true,
        quarantined: true,
      }),
      componentEffectiveState: { kind: "blocked", reason: "quarantined" } as never,
    });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    const disablePluginButton = screen.getByRole("button", { name: /disable plugin/i });
    expect(disablePluginButton).not.toBeDisabled();
    fireEvent.click(disablePluginButton);
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) => command.kind === "set-plugin-desired" && command.desired === false,
        ),
      ).toBe(true),
    );
  });

  it("allows disabling a component when it is desired-on but runtime-blocked (draining)", async () => {
    const activation = baseActivation({
      trusted: true,
      pluginDesired: true,
      draining: true,
    });
    const snapshot = installedSnapshot({
      activation,
      componentActivation: baseActivation({
        trusted: true,
        pluginDesired: true,
        componentDesired: true,
        draining: true,
      }),
      componentEffectiveState: { kind: "blocked", reason: "draining" } as never,
    });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    const disableComponentButton = screen.getByRole("button", { name: /disable component/i });
    expect(disableComponentButton).not.toBeDisabled();
    fireEvent.click(disableComponentButton);
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "set-component-desired" &&
            command.desired === false &&
            command.componentId === "server",
        ),
      ).toBe(true),
    );
  });

  it("allows revoking trust when the plugin is desired-on but runtime-blocked (broken)", async () => {
    const activation = baseActivation({
      trusted: true,
      pluginDesired: true,
      broken: true,
    });
    const snapshot = installedSnapshot({
      activation,
      componentActivation: baseActivation({
        trusted: true,
        pluginDesired: true,
        componentDesired: true,
        broken: true,
      }),
      componentEffectiveState: { kind: "blocked", reason: "broken" } as never,
    });
    const c = client({ snapshot });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    const revokeButton = screen.getByRole("button", { name: /revoke trust/i });
    expect(revokeButton).not.toBeDisabled();
    fireEvent.click(revokeButton);
    await waitFor(() =>
      expect(
        c.calls.some((command) => command.kind === "set-source-trust" && command.trusted === false),
      ).toBe(true),
    );
  });

  it("marks the current view in the Installed / Marketplace switch", async () => {
    render(<ExtensionsSettingsView initialView="installed" client={client()} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    expect(viewButton(/installed/i)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(viewButton(/marketplace/i));
    expect(viewButton(/marketplace/i)).toHaveAttribute("aria-pressed", "true");
    expect(viewButton(/installed/i)).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps each marketplace search hint short enough to read whole at phone width", async () => {
    render(<ExtensionsSettingsView initialView="installed" client={client()} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    // Observed at 390px: a field beside Run search has room for about 27
    // characters, and "Search the extension catalog" (28) was cut off. The
    // section title already says which catalog the field searches.
    const hints = [
      await screen.findByRole("searchbox", { name: /search marketplace/i }),
      screen.getByRole("searchbox", { name: /search skills\.sh and npm/i }),
    ].map((field) => field.getAttribute("placeholder") ?? "");
    expect(hints).toEqual(["Search the catalog", "Search skills.sh and npm"]);
    for (const hint of hints) expect(hint.length).toBeLessThanOrEqual(24);
  });

  it("searches the marketplace, inspects a package, then requires explicit confirmation before install", async () => {
    const c = client();
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    // Step 1: inspect — no install yet.
    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    await waitFor(() =>
      expect(c.calls.some((command) => command.kind === "inspect-package")).toBe(true),
    );
    // Install must NOT fire automatically after inspection.
    expect(c.calls.some((command) => command.kind === "install-package")).toBe(false);

    // Step 2: user reviews the preview, then confirms install.
    const confirmButton = await screen.findByRole("button", { name: /confirm install/i });
    fireEvent.click(confirmButton);
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "install-package" &&
            command.version === "1.2.0" &&
            command.trust === undefined,
        ),
      ).toBe(true),
    );
  });

  it("installs untrusted on Confirm install and installs and trusts on Install and trust", async () => {
    const c = client();
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));
    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));

    fireEvent.click(await screen.findByRole("button", { name: /install and trust/i }));
    await waitFor(() =>
      expect(
        c.calls.some((command) => command.kind === "install-package" && command.trust === true),
      ).toBe(true),
    );
    expect(c.calls.filter((command) => command.kind === "set-source-trust")).toHaveLength(0);
  });

  it("installs, trusts and turns on with one confirmation, sent as one install command", async () => {
    const c = client();
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));
    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));

    fireEvent.click(await screen.findByRole("button", { name: "Install, trust and turn on" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "install-package" && command.trust === true && command.enable === true,
        ),
      ).toBe(true),
    );
    expect(
      c.calls.filter(
        (command) => command.kind === "set-source-trust" || command.kind === "set-plugin-desired",
      ),
    ).toHaveLength(0);
  });

  it("clears stale catalog cards before a later marketplace search fails", async () => {
    let searches = 0;
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        searches += 1;
        if (searches === 1) {
          return {
            kind: "catalog-search-results",
            entries: [
              {
                extensionId: extensionId as never,
                packageId: packageId as never,
                slug: "build-helper" as never,
                displayName: "Build Helper",
                version: "1.2.0" as never,
                digest: digest as never,
                source: {
                  kind: "catalog",
                  catalogId: "octant" as never,
                  entryId: "build-helper" as never,
                },
              },
            ],
          } as ExtensionCommandResult;
        }
        return {
          kind: "extension-command-failed",
          failure: { category: "unavailable", message: "Catalog search unavailable." },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    const search = screen.getByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    expect(
      await screen.findByRole("button", { name: /inspect build helper/i }),
    ).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    expect(await screen.findByText("Catalog search unavailable.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /inspect build helper/i })).toBeNull();
  });

  it("clears catalog cards when a refreshed effective snapshot becomes offline", async () => {
    const available = client();
    const view = render(
      <ExtensionsSettingsView initialView="installed" client={available} scope={scope} />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    const search = screen.getByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    expect(
      await screen.findByRole("button", { name: /inspect build helper/i }),
    ).toBeInTheDocument();

    const snapshot = installedSnapshot();
    const offline = client({
      snapshot,
      effective: effectiveSnapshot(snapshot, { catalogStatus: "offline" }),
    });
    view.rerender(
      <ExtensionsSettingsView initialView="installed" client={offline} scope={scope} />,
    );

    fireEvent.click(await findViewButton(/marketplace/i));
    expect(await screen.findByRole("status", { name: /catalog unavailable/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /inspect build helper/i })).toBeNull();
  });

  it("labels npm Agent Plugins catalog entries with the npm source", async () => {
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "demo-plugin" as never,
              displayName: "Demo Plugin",
              version: "1.2.3" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "npm-agent-plugins" as never,
                entryId: "npkg" as never,
              },
            },
          ],
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    const search = screen.getByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "demo" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));

    const inspect = await screen.findByRole("button", { name: /inspect demo plugin/i });
    const card = inspect.closest("li");
    expect(card).not.toBeNull();
    expect(card).toHaveTextContent("npm · Agent Plugins");
    expect(card).toHaveTextContent("v1.2.3");
  });

  it("names npm Agent Plugin packages in the empty catalog search state", async () => {
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return { kind: "catalog-search-results", entries: [] } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    const search = screen.getByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "nothing" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));

    expect(
      await screen.findByText(/npm packages published with the agent-plugin keywords/i),
    ).toBeInTheDocument();
  });

  it("does not issue install-package when inspection fails and surfaces honest diagnostics", async () => {
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "octant" as never,
                entryId: "build-helper" as never,
              },
            },
          ],
        } as ExtensionCommandResult;
      }
      if (command.kind === "inspect-package") {
        return {
          kind: "extension-command-failed",
          failure: {
            category: "incompatible" as never,
            message: "Package manifest declares unsupported platform.",
          },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    await waitFor(() =>
      expect(c.calls.some((command) => command.kind === "inspect-package")).toBe(true),
    );
    // No install should be issued when inspection fails.
    expect(c.calls.some((command) => command.kind === "install-package")).toBe(false);
    // The failure category and message must be surfaced honestly.
    await waitFor(() => expect(screen.getByText(/^incompatible$/i)).toBeInTheDocument());
    expect(screen.getByText(/package manifest declares unsupported platform/i)).toBeInTheDocument();
    // No confirm-install button should appear after a failed inspection.
    expect(screen.queryByRole("button", { name: /confirm install/i })).toBeNull();
  });

  it("shows preview capabilities, provenance, and diagnostics after inspection before confirming install", async () => {
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "octant" as never,
                entryId: "build-helper" as never,
              },
            },
          ],
        } as ExtensionCommandResult;
      }
      if (command.kind === "inspect-package") {
        return {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant:build-helper" as never,
              },
            },
            review: previewReview(),
            diagnostics: [
              { code: "capability-notice" as never, message: "Requests MCP server access." },
            ],
          },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    // Preview diagnostics must be visible before the confirm button.
    await waitFor(() =>
      expect(screen.getByText(/requests mcp server access/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();
  });

  it("shows the curated Build iOS Apps source, license, compatibility, and capabilities before install", async () => {
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-ios-apps" as never,
              displayName: "Build iOS Apps",
              version: "0.1.2" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "octant-curated" as never,
                entryId: "build-ios-apps" as never,
              },
            },
          ],
        } as ExtensionCommandResult;
      }
      if (command.kind === "inspect-package") {
        return {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-ios-apps" as never,
              displayName: "Build iOS Apps",
              version: "0.1.2" as never,
              digest: digest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant-curated:build-ios-apps" as never,
              },
            },
            review: previewReview({
              description:
                "Build, refine, and debug iOS apps with App Intents, SwiftUI, and Xcode workflows.",
              provenance: {
                canonicalUrl: "https://github.com/openai/plugins",
                publisher: "OpenAI",
                sourceCommit: "cd0fccd4ed62dded584c16246685b232d7bfe7f6",
                reviewed: true,
                reviewedAt: "2026-07-30T00:00:00.000Z",
              },
              compatibility: {
                platforms: ["macos"],
                modes: ["chat", "work", "code"],
                providerFamilies: [],
              },
              declaredCapabilities: ["instructions"],
              components: [
                {
                  id: "skill-swiftui-ui-patterns",
                  kind: "skill-instructions",
                  displayName: "swiftui-ui-patterns",
                  declaredCapabilities: ["instructions"],
                },
              ],
            } as never),
            diagnostics: [],
          },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "ios" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build iOS Apps")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /inspect build ios apps/i }));
    await waitFor(() =>
      expect(screen.getByText(/app intents, swiftui, and xcode workflows/i)).toBeInTheDocument(),
    );
    // Reviewable upstream source and provenance before installation.
    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.getByText("https://github.com/openai/plugins")).toBeInTheDocument();
    expect(screen.getByText(/cd0fccd4/)).toBeInTheDocument();
    expect(screen.getByText(/reviewed/i)).toBeInTheDocument();
    // License, version, digest, and compatibility before installation.
    expect(screen.getByText("MIT")).toBeInTheDocument();
    expect(screen.getByText("0.1.2")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(digest.slice(0, 20)))).toBeInTheDocument();
    expect(screen.getByText("macos")).toBeInTheDocument();
    expect(screen.getByText(/all providers/i)).toBeInTheDocument();
    // Declared capabilities and every contributed component before installation.
    // The MCP component with a floating @latest executable is permanently
    // unavailable; only skill-instructions contribute.
    expect(screen.getByText("instructions")).toBeInTheDocument();
    expect(screen.getByText("swiftui-ui-patterns")).toBeInTheDocument();
    expect(screen.queryByText("xcodebuildmcp")).not.toBeInTheDocument();
    expect(screen.queryByText(/mcp-server/)).not.toBeInTheDocument();
    // Installation still requires explicit confirmation; it is never implicit.
    expect(c.calls.some((command) => command.kind === "install-package")).toBe(false);
    expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();
  });

  it("reports an offline catalog and disables marketplace search", async () => {
    const snapshot = installedSnapshot();
    const c = client({
      snapshot,
      effective: effectiveSnapshot(snapshot, { catalogStatus: "offline" }),
    });
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));
    expect(await screen.findByRole("status", { name: /catalog unavailable/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /run search/i })).toBeDisabled();
  });

  it("shows an actionable failure category when a lifecycle command fails", async () => {
    const snapshot = installedSnapshot();
    const c = client({ snapshot });
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      if (command.kind === "uninstall-package") {
        return {
          kind: "extension-command-failed",
          failure: { category: "waiting", message: "Cleanup is waiting." },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot } as ExtensionCommandResult;
    }) as never;
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /uninstall/i }));
    const uninstallFailureDialog = await screen.findByRole("dialog", { name: /uninstall/i });
    fireEvent.click(
      within(uninstallFailureDialog).getByRole("button", { name: "Uninstall extension" }),
    );
    await waitFor(() => expect(screen.getByText(/^waiting$/i)).toBeInTheDocument());
    expect(screen.getByText(/cleanup is waiting/i)).toBeInTheDocument();
  });

  it("reports an unavailable transport without leaking error detail", async () => {
    const c = client();
    c.snapshot = vi.fn(async () => {
      throw new (class extends Error {
        readonly category = "unavailable";
        constructor() {
          super("private transport detail");
          this.name = "ExtensionClientFailure";
        }
      })();
    }) as never;
    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    const line = await screen.findByText("Extensions could not be read.");
    expect(line).toHaveAttribute("role", "status");
    expect(screen.queryByText(/private transport detail/i)).toBeNull();
    // The line carries the way back: the same read, once more.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(c.snapshot).toHaveBeenCalledTimes(2));
  });

  it("clears the preview and blocks stale confirm when a new search returns a different version/digest for the same extension/package IDs", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const versionA = "1.2.0";
    const versionB = "2.0.0";
    let searchCallCount = 0;
    const c = client();
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        searchCallCount++;
        const isSecondSearch = searchCallCount === 2;
        const result: ExtensionCommandResult = {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: (isSecondSearch ? versionB : versionA) as never,
              digest: (isSecondSearch ? digestB : digestA) as never,
              source: {
                kind: "catalog",
                catalogId: "octant" as never,
                entryId: "build-helper" as never,
              },
            },
          ],
        };
        c.results.push(result);
        return result;
      }
      if (command.kind === "inspect-package") {
        // Return the preview matching the source/digest that was inspected.
        const inspectedDigest = command.expectedDigest;
        const inspectedVersion = inspectedDigest === digestA ? versionA : versionB;
        const result: ExtensionCommandResult = {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: inspectedVersion as never,
              digest: inspectedDigest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant:build-helper" as never,
              },
            },
            review: previewReview(),
            diagnostics: [],
          },
        };
        c.results.push(result);
        return result;
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    // First search: returns version A / digest A.
    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText(versionA)).toBeInTheDocument());

    // Inspect version A.
    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    await waitFor(() => expect(c.calls.some((cmd) => cmd.kind === "inspect-package")).toBe(true));
    // Preview with "Confirm install" should be visible.
    expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();

    // Second search: returns version B / digest B for the SAME extension/package IDs.
    fireEvent.change(search, { target: { value: "build helper" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText(versionB)).toBeInTheDocument());

    // The old preview (for version A) must be gone — no "Confirm install" button.
    expect(screen.queryByRole("button", { name: /confirm install/i })).toBeNull();

    // No install-package should have been issued with the stale version A.
    expect(c.calls.some((cmd) => cmd.kind === "install-package" && cmd.version === versionA)).toBe(
      false,
    );
    // No install-package should have been issued at all (no auto-install).
    expect(c.calls.some((cmd) => cmd.kind === "install-package")).toBe(false);

    // User must re-inspect version B before confirming.
    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /confirm install/i }));
    await waitFor(() =>
      expect(
        c.calls.some((cmd) => cmd.kind === "install-package" && cmd.version === versionB),
      ).toBe(true),
    );
  });

  it("prevents double-submit of the confirm install button", async () => {
    const c = client();
    let installCallCount = 0;
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-catalog") {
        return {
          kind: "catalog-search-results",
          entries: [
            {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "catalog",
                catalogId: "octant" as never,
                entryId: "build-helper" as never,
              },
            },
          ],
        } as ExtensionCommandResult;
      }
      if (command.kind === "inspect-package") {
        return {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant:build-helper" as never,
              },
            },
            review: previewReview(),
            diagnostics: [],
          },
        } as ExtensionCommandResult;
      }
      if (command.kind === "install-package") {
        installCallCount++;
        // Simulate a slow install that hasn't resolved yet.
        return new Promise<ExtensionCommandResult>(() => undefined);
      }
      return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(viewButton(/marketplace/i));

    const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
    fireEvent.change(search, { target: { value: "build" } });
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /inspect build helper/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument(),
    );

    const confirmButton = screen.getByRole("button", { name: /confirm install/i });
    // Click confirm once — this starts the install.
    fireEvent.click(confirmButton);
    // The button should now be disabled to prevent double-submit.
    await waitFor(() => expect(confirmButton).toBeDisabled());
    // Click again — this must not produce a second install-package call.
    fireEvent.click(confirmButton);

    // Wait a tick to let any potential second call propagate.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(installCallCount).toBe(1);
  });

  it.each([
    [
      "allows the canonical catalog → plugin-package inspection",
      { kind: "plugin-package", sourceRef: "catalog:octant:build-helper" },
      true,
    ],
    [
      "rejects a local-folder that spoofs the canonical catalog reference",
      { kind: "local-folder", sourceRef: "catalog:octant:build-helper" },
      false,
    ],
    [
      "rejects a noncanonical plugin-package reference",
      { kind: "plugin-package", sourceRef: "octant:build-helper" },
      false,
    ],
  ] as const)(
    "enforces source-kind-safe catalog/search→inspection identity: %s",
    async (_label, previewSource, expectConfirm) => {
      const c = client();
      c.execute = vi.fn(async (command: ExtensionCommand) => {
        c.calls.push(command);
        if (command.kind === "search-catalog") {
          return {
            kind: "catalog-search-results",
            entries: [
              {
                extensionId: extensionId as never,
                packageId: packageId as never,
                slug: "build-helper" as never,
                displayName: "Build Helper",
                version: "1.2.0" as never,
                digest: digest as never,
                source: {
                  kind: "catalog",
                  catalogId: "octant" as never,
                  entryId: "build-helper" as never,
                },
              },
            ],
          } as ExtensionCommandResult;
        }
        if (command.kind === "inspect-package") {
          return {
            kind: "package-inspected",
            preview: {
              entry: {
                extensionId: extensionId as never,
                packageId: packageId as never,
                slug: "build-helper" as never,
                displayName: "Build Helper",
                version: "1.2.0" as never,
                digest: digest as never,
                source: previewSource as never,
              },
              review: previewReview(),
              diagnostics: [],
            },
          } as ExtensionCommandResult;
        }
        return { kind: "extension-state-updated", snapshot: installedSnapshot() } as never;
      }) as never;

      render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
      await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
      fireEvent.click(viewButton(/marketplace/i));

      const search = await screen.findByRole("searchbox", { name: /search marketplace/i });
      fireEvent.change(search, { target: { value: "build" } });
      fireEvent.click(screen.getByRole("button", { name: /run search/i }));
      await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

      const inspectButton = screen.getByRole("button", { name: /inspect build helper/i });
      fireEvent.click(inspectButton);
      await waitFor(() => expect(inspectButton).not.toBeDisabled());
      if (expectConfirm) {
        expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole("button", { name: /confirm install/i })).toBeNull();
      }
      // No automatic install should be issued in any case.
      expect(c.calls.some((cmd) => cmd.kind === "install-package")).toBe(false);
    },
  );

  it("searches, previews, and installs a standalone skill without trusting or enabling it", async () => {
    const qualifiedId = `catalog:frontend-design:${digest}` as NonNullable<
      ExtensionSnapshot["skills"]
    >[number]["skill"]["qualifiedId"];
    const source = {
      kind: "catalog" as const,
      catalogId: "skills-sh" as never,
      entryId: "frontend-design" as never,
    };
    const entry = {
      skill: {
        qualifiedId,
        name: "frontend-design",
        sourceKind: "catalog" as const,
        digest: digest as never,
        available: true,
      },
      source,
      version: "1.0.0" as never,
      displayName: "Frontend Design",
      description: "Design distinctive production interfaces.",
      provenance: {
        canonicalUrl: "https://skills.sh/example/frontend-design",
        publisher: "Example Publisher",
        reviewed: false,
      },
    };
    let installed = false;
    const emptySnapshot = {
      ...installedSnapshot({ activation: baseActivation({ installed: false }) }),
      packages: [],
      skills: [],
    } as unknown as ExtensionSnapshot;
    const installedSkillSnapshot = {
      ...emptySnapshot,
      skills: [
        {
          ...entry,
          contentBytes: 256,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
      ],
    } as unknown as ExtensionSnapshot;
    const c = client({ snapshot: emptySnapshot });
    c.snapshot = vi.fn(async () => (installed ? installedSkillSnapshot : emptySnapshot)) as never;
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-skills") {
        return { kind: "skill-search-results", entries: [entry] } as ExtensionCommandResult;
      }
      if (command.kind === "preview-skill") {
        return {
          kind: "skill-package-preview",
          preview: {
            entry,
            extensionId: extensionId as never,
            packageId: packageId as never,
            license: { kind: "spdx", identifier: "MIT" },
            instructions: "Follow the full frontend review checklist before changing code.",
            diagnostics: [],
          },
        } as ExtensionCommandResult;
      }
      if (command.kind === "install-skill") {
        installed = true;
        return {
          kind: "extension-state-updated",
          snapshot: installedSkillSnapshot,
        } as ExtensionCommandResult;
      }
      if (command.kind === "reconcile-skills") {
        return {
          kind: "extension-state-updated",
          snapshot: installed ? installedSkillSnapshot : emptySnapshot,
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: emptySnapshot } as ExtensionCommandResult;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.change(screen.getByRole("searchbox", { name: /search skills\.sh and npm/i }), {
      target: { value: "frontend" },
    });
    fireEvent.click(screen.getByRole("button", { name: /search skills/i }));

    expect(await screen.findByText("Frontend Design")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /preview frontend design/i }));
    expect(
      await screen.findByRole("button", { name: /confirm skill install/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Skill package preview")).toHaveTextContent("LicenseMIT");
    expect(screen.getByLabelText("Skill package preview")).toHaveTextContent(
      "Follow the full frontend review checklist before changing code.",
    );
    expect(
      screen.getByText(/Choose whether to trust and turn it on as you install it\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Install, trust and turn on skill" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /confirm skill install/i }));

    await waitFor(() =>
      expect(c.calls).toContainEqual({
        kind: "install-skill",
        extensionId,
        packageId,
        version: "1.0.0",
        digest,
      }),
    );
    fireEvent.click(viewButton(/installed/i));
    expect(await screen.findByText("1 need review")).toBeInTheDocument();
    expect(screen.queryByText("Blocked — Untrusted")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show details for Frontend Design" }));
    expect(screen.getByText("Blocked — Untrusted")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
  });

  it("updates a standalone skill when the preview matches an installed package identity", async () => {
    const snapshot = installedSnapshot();
    const entry = {
      skill: {
        qualifiedId: `catalog:frontend-design:${digest}` as never,
        name: "frontend-design",
        sourceKind: "catalog" as const,
        digest: digest as never,
        available: true,
      },
      source: {
        kind: "catalog" as const,
        catalogId: "npm-skills" as never,
        entryId: "frontend-design-v2" as never,
      },
      version: "2.0.0" as never,
      displayName: "Frontend Design",
      provenance: { reviewed: false },
    };
    const c = client({ snapshot });
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-skills") {
        return { kind: "skill-search-results", entries: [entry] } as ExtensionCommandResult;
      }
      if (command.kind === "preview-skill") {
        return {
          kind: "skill-package-preview",
          preview: {
            entry,
            extensionId: extensionId as never,
            packageId: packageId as never,
            license: { kind: "spdx", identifier: "MIT" },
            diagnostics: [],
          },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot } as ExtensionCommandResult;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.change(screen.getByRole("searchbox", { name: /search skills\.sh and npm/i }), {
      target: { value: "frontend" },
    });
    fireEvent.click(screen.getByRole("button", { name: /search skills/i }));
    fireEvent.click(await screen.findByRole("button", { name: /preview frontend design/i }));
    fireEvent.click(await screen.findByRole("button", { name: /confirm skill update/i }));

    await waitFor(() =>
      expect(c.calls).toContainEqual({
        kind: "update-skill",
        extensionId,
        packageId,
        version: "2.0.0",
        digest,
      }),
    );
    expect(c.calls.some((command) => command.kind === "install-skill")).toBe(false);
  });

  it("does not offer an update for the exact installed skill version and digest", async () => {
    const snapshot = installedSnapshot();
    const entry = {
      skill: {
        qualifiedId: `catalog:frontend-design:${digest}` as never,
        name: "frontend-design",
        sourceKind: "catalog" as const,
        digest: digest as never,
        available: true,
      },
      source: {
        kind: "catalog" as const,
        catalogId: "npm-skills" as never,
        entryId: "frontend-design-current" as never,
      },
      version: "1.2.0" as never,
      displayName: "Frontend Design",
      provenance: { reviewed: false },
    };
    const c = client({ snapshot });
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-skills") {
        return { kind: "skill-search-results", entries: [entry] } as ExtensionCommandResult;
      }
      if (command.kind === "preview-skill") {
        return {
          kind: "skill-package-preview",
          preview: {
            entry,
            extensionId: extensionId as never,
            packageId: packageId as never,
            license: { kind: "spdx", identifier: "MIT" },
            diagnostics: [],
          },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot } as ExtensionCommandResult;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.change(screen.getByRole("searchbox", { name: /search skills\.sh and npm/i }), {
      target: { value: "frontend" },
    });
    fireEvent.click(screen.getByRole("button", { name: /search skills/i }));
    fireEvent.click(await screen.findByRole("button", { name: /preview frontend design/i }));

    expect(await screen.findByRole("button", { name: /skill already installed/i })).toBeDisabled();
    expect(
      c.calls.some(
        (command) => command.kind === "install-skill" || command.kind === "update-skill",
      ),
    ).toBe(false);
  });

  it("clears stale skill results before a later search fails", async () => {
    const emptySnapshot = {
      ...installedSnapshot({ activation: baseActivation({ installed: false }) }),
      packages: [],
      skills: [],
    } as unknown as ExtensionSnapshot;
    let searches = 0;
    const c = client({ snapshot: emptySnapshot });
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      c.calls.push(command);
      if (command.kind === "search-skills") {
        searches += 1;
        if (searches === 1) {
          return {
            kind: "skill-search-results",
            entries: [
              {
                skill: {
                  qualifiedId: `catalog:react:${digest}` as never,
                  name: "react",
                  sourceKind: "catalog",
                  digest: digest as never,
                  available: true,
                },
                source: {
                  kind: "catalog",
                  catalogId: "skills-sh" as never,
                  entryId: "react" as never,
                },
                version: "1.0.0" as never,
                displayName: "React Skill",
                provenance: { reviewed: false },
              },
            ],
          } as ExtensionCommandResult;
        }
        return {
          kind: "extension-command-failed",
          failure: { category: "unavailable", message: "Search unavailable." },
        } as ExtensionCommandResult;
      }
      return { kind: "extension-state-updated", snapshot: emptySnapshot } as ExtensionCommandResult;
    }) as never;

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    fireEvent.click(await findViewButton(/marketplace/i));
    const search = screen.getByRole("searchbox", { name: /search skills\.sh and npm/i });
    fireEvent.change(search, { target: { value: "react" } });
    fireEvent.click(screen.getByRole("button", { name: /search skills/i }));
    expect(await screen.findByText("React Skill")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: /search skills/i }));
    expect(await screen.findByText("Search unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("React Skill")).toBeNull();
  });

  it("does not contact skill registries when marketplace fetches are off", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        marketplaceFetchesEnabled={false}
        scope={scope}
        sources={
          <div data-setting-id="marketplace-fetches">
            <button type="button">Marketplace fetches</button>
          </div>
        }
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    expect(
      screen.getByText(/Marketplace fetches are off, so nothing here can/),
    ).toBeInTheDocument();
    // Sources stand on Installed alone.
    expect(screen.queryByRole("button", { name: "Marketplace fetches" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /search skills/i })).toBeDisabled();
    expect(c.calls.map((command) => command.kind)).not.toContain("search-skills");
    expect(c.calls.map((command) => command.kind)).not.toContain("inspect-package");
    expect(c.calls.map((command) => command.kind)).not.toContain("preview-skill");
    // The line's button lands on the switch that holds the Marketplace back.
    fireEvent.click(screen.getByRole("button", { name: "Open Sources" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Marketplace fetches" })).toHaveFocus(),
    );
  });
});

describe("local Agent Plugin import", () => {
  it("does not expose a renderer-entered local filesystem path", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await waitFor(() =>
      expect(screen.getByText("No extension packages are installed.")).toBeInTheDocument(),
    );
    fireEvent.click(viewButton(/marketplace/i));
    expect(
      screen.queryByRole("textbox", { name: /local agent plugin folder path/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /import local agent plugin/i }),
    ).not.toBeInTheDocument();
  });

  it("consumes the native folder picker's opaque receipt", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "hello-plugin" as never,
          displayName: "hello-plugin",
          version: "1.0.0" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as never,
          },
        },
        review: previewReview({
          description: "Browsed Agent Plugin",
          declaredCapabilities: ["instructions"],
          components: [
            {
              id: "review",
              kind: "skill-instructions",
              displayName: "Review",
              declaredCapabilities: ["instructions"],
              instructions: "Inspect the complete diff before making changes.",
            },
          ],
        } as never),
        diagnostics: [
          {
            code: "skill-invalid" as never,
            message: "Skipped an invalid sibling skill before installation.",
          },
        ],
      },
    })) as never;
    const receiptId = "R".repeat(43);
    const pickLocalPluginFolder = vi.fn(async () => ({
      receiptId,
      displayName: "browsed-plugin",
    }));

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={pickLocalPluginFolder}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));
    await waitFor(() => expect(pickLocalPluginFolder).toHaveBeenCalled());
    await waitFor(() => expect(c.importLocalPluginReceipt).toHaveBeenCalledWith(receiptId));
    expect(
      await screen.findByText(/skipped an invalid sibling skill before installation/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Inspect the complete diff before making changes.")).toBeVisible();
    expect(screen.getByText(/bundled skill instructions/i)).toBeVisible();
  });

  async function reviewOutsideDriver(stoppedAt?: "trust" | "enable") {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "loopback-chat" as never,
          displayName: "Loopback chat",
          version: "0.1.0" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-dddddddddddddddddddddddddddddddd" as never,
          },
        },
        review: previewReview({
          declaredCapabilities: [],
          components: [
            {
              id: "driver",
              kind: "provider-driver",
              displayName: "Loopback chat",
              declaredCapabilities: [],
            },
          ],
        } as never),
        diagnostics: [],
      },
    })) as never;
    const execute = c.execute;
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      const result = await execute(command);
      return command.kind === "install-package" &&
        stoppedAt !== undefined &&
        result.kind === "extension-state-updated"
        ? { ...result, stoppedAt }
        : result;
    });
    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={vi.fn(async () => ({
          receiptId: "R".repeat(43),
          displayName: "loopback-chat",
        }))}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));
    await screen.findByRole("button", { name: "Install and trust" });
    return c;
  }

  it("installs, trusts and switches on an outside driver from one review that shows its digest", async () => {
    const c = await reviewOutsideDriver();
    const review = screen.getByLabelText("Package inspection preview");
    // The one confirmation shows what is trusted: publisher, digest, and the driver.
    expect(review).toHaveTextContent(digest);
    expect(review).toHaveTextContent("Example Publisher");
    expect(review).toHaveTextContent("provider-driver");
    expect(review).toHaveTextContent(
      /installs this driver, trusts it at this digest and switches it on/i,
    );
    fireEvent.click(screen.getByRole("button", { name: "Install and trust" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "install-package" &&
            command.trust === true &&
            command.enable === true &&
            command.digest === digest,
        ),
      ).toBe(true),
    );
    // The host runs the steps; the window sends no separate trust or enable.
    expect(
      c.calls.filter(
        (command) =>
          command.kind === "set-source-trust" ||
          command.kind === "set-plugin-desired" ||
          command.kind === "set-component-desired",
      ),
    ).toHaveLength(0);
  });

  it("keeps Confirm install as its own step for an outside driver", async () => {
    const c = await reviewOutsideDriver();
    fireEvent.click(screen.getByRole("button", { name: "Confirm install" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "install-package" &&
            command.trust === undefined &&
            command.enable === undefined,
        ),
      ).toBe(true),
    );
  });

  it("says which step stopped the outside driver flow and what still stands", async () => {
    await reviewOutsideDriver("trust");
    fireEvent.click(screen.getByRole("button", { name: "Install and trust" }));
    expect(
      await screen.findByText(/installed, but Octant refused to trust its source/i),
    ).toBeVisible();
  });

  it("does not switch on an ordinary plugin from Install and trust", async () => {
    const c = client({
      snapshot: installedSnapshot({ activation: baseActivation({ installed: false }) }),
    });
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "hello-plugin" as never,
          displayName: "hello-plugin",
          version: "1.0.0" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as never,
          },
        },
        review: previewReview(),
        diagnostics: [],
      },
    })) as never;
    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={vi.fn(async () => ({
          receiptId: "R".repeat(43),
          displayName: "hello-plugin",
        }))}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Install and trust" }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) =>
            command.kind === "install-package" &&
            command.trust === true &&
            command.enable === undefined,
        ),
      ).toBe(true),
    );
  });

  async function reviewLanguageServer(launchClass: "static" | "repo-tooling") {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    const binaryDigest = `sha256:${"c".repeat(64)}`;
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "lua-language" as never,
          displayName: "Lua",
          version: "1.0.0" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-cccccccccccccccccccccccccccccccc" as never,
          },
        },
        review: previewReview({
          declaredCapabilities: ["filesystem"],
          components: [
            {
              id: "language-server",
              kind: "language-server",
              displayName: "Lua language server",
              declaredCapabilities: ["filesystem"],
              languageServer: {
                languages: ["lua"],
                launchClass,
                binary: "bin/lua-language-server",
                binaryDigest,
              },
            },
          ],
        } as never),
        diagnostics: [],
      },
    })) as never;

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={async () => ({ receiptId: "R".repeat(43), displayName: "lua" })}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));

    const review = await screen.findByLabelText("Language server review");
    expect(within(review).getByText("bin/lua-language-server")).toBeVisible();
    expect(within(review).getByText(binaryDigest)).toBeVisible();
    expect(within(review).getByText("lua")).toBeVisible();
    expect(within(review).getByText(launchClass)).toBeVisible();
    expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();
  }

  it("names a language server's binary, digest, languages, and class, and what it cannot do, before install", async () => {
    await reviewLanguageServer("static");
    expect(
      screen.getByText(/it cannot write, run other programs, or reach the network\./i),
    ).toBeVisible();
  });

  it("names a debug adapter's binary, digest, runtimes, launch request, and port, and what trusting it grants, before install", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    const binaryDigest = `sha256:${"d".repeat(64)}`;
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "debugpy" as never,
          displayName: "Python (debugpy)",
          version: "1.8.22" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-dddddddddddddddddddddddddddddddd" as never,
          },
        },
        review: previewReview({
          declaredCapabilities: ["filesystem", "shell", "network"],
          components: [
            {
              id: "adapter",
              kind: "debug-adapter",
              displayName: "Python (debugpy)",
              declaredCapabilities: ["filesystem", "shell", "network"],
              debugAdapter: {
                runtimes: ["python"],
                launchArguments: { type: "python", program: "{{program}}" },
                importTypes: ["python"],
                debugPorts: 0,
                binary: "bin/adapter",
                binaryDigest,
              },
            },
          ],
        } as never),
        diagnostics: [],
      },
    })) as never;

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={async () => ({ receiptId: "R".repeat(43), displayName: "debugpy" })}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));

    const review = await screen.findByLabelText("Debug adapter review");
    expect(within(review).getByText("bin/adapter")).toBeVisible();
    expect(within(review).getByText(binaryDigest)).toBeVisible();
    expect(within(review).getByText("python")).toBeVisible();
    expect(within(review).getByText("None")).toBeVisible();
    expect(screen.getByText(/"program": "\{\{program\}\}"/)).toBeVisible();
    expect(
      screen.getByText(
        /it runs programs from the checkout and can write the checkout\. it reaches only the hosts the thread's network rules allow, and runs only a configuration you confirm and start yourself\. it never runs with plan access, for a paired device, or for an agent\./i,
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /confirm install/i })).toBeInTheDocument();
  });

  it("shows declared attach bodies and the unconfined Full-access note in a debug adapter review", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    const binaryDigest = `sha256:${"f".repeat(64)}`;
    c.importLocalPluginReceipt = vi.fn(async () => ({
      kind: "package-inspected",
      preview: {
        entry: {
          extensionId: extensionId as never,
          packageId: packageId as never,
          slug: "node-dbg" as never,
          displayName: "Node debugger",
          version: "1.9.0" as never,
          digest: digest as never,
          source: {
            kind: "local-folder",
            sourceRef: "local-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as never,
          },
        },
        review: previewReview({
          declaredCapabilities: ["filesystem", "shell", "network"],
          components: [
            {
              id: "adapter",
              kind: "debug-adapter",
              displayName: "Node debugger",
              declaredCapabilities: ["filesystem", "shell", "network"],
              debugAdapter: {
                runtimes: ["node"],
                launchArguments: { type: "node", program: "{{program}}" },
                attach: {
                  processArguments: { type: "node", processId: "{{processId}}" },
                  portArguments: { type: "node", host: "{{host}}", port: "{{port}}" },
                },
                importTypes: ["node"],
                debugPorts: 0,
                binary: "bin/adapter",
                binaryDigest,
              },
            },
          ],
        } as never),
        diagnostics: [],
      },
    })) as never;

    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={c}
        pickLocalPluginFolder={async () => ({ receiptId: "R".repeat(43), displayName: "node-dbg" })}
        scope={scope}
      />,
    );
    fireEvent.click(await findViewButton(/marketplace/i));
    fireEvent.click(await screen.findByRole("button", { name: /import local agent plugin/i }));

    const review = await screen.findByLabelText("Debug adapter review");
    expect(
      within(review).getByText(
        "By process ID or loopback port (Full access only, outside the sandbox)",
      ),
    ).toBeVisible();
    expect(screen.getByText(/"processId": "\{\{processId\}\}"/)).toBeVisible();
    expect(screen.getByText(/"port": "\{\{port\}\}"/)).toBeVisible();
    expect(
      screen.getByText(
        /the adapter runs outside the sandbox at full access only and never attaches to octant's own processes/i,
      ),
    ).toBeVisible();
  });

  it("says before install that a server running the repository's tooling asks for an approval and what that approval grants", async () => {
    await reviewLanguageServer("repo-tooling");
    expect(
      screen.getByText(
        /it runs the repository's own tools\. it starts only after you allow it for a checkout or a project, and then it can write that checkout, run programs, and reach the hosts your project's network rules allow\. it never runs with plan access or for a paired device\./i,
      ),
    ).toBeVisible();
  });
});

describe("Use in a Project", () => {
  it("offers one switch per Project and records a pin through the host", async () => {
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ trusted: true, pluginDesired: true }),
      }),
    });
    const listing = { projects: [{ projectId, name: "Studio", type: "code" }], pins: [] };
    const projectPins = vi
      .fn()
      .mockResolvedValueOnce(listing)
      .mockResolvedValueOnce({
        ...listing,
        pins: [{ projectId, extensionId: installedSnapshot().packages[0]?.extensionId }],
      });
    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={{ ...c, projectPins, toolGrantsAvailable: true }}
        scope={scope}
      />,
    );
    await screen.findByText("Build Helper");
    fireEvent.click(await screen.findByText("Use in a Project"));
    const pin = await screen.findByRole("switch", { name: "Use in Studio" });
    expect(pin).not.toBeChecked();
    fireEvent.click(pin);
    await waitFor(() =>
      expect(projectPins).toHaveBeenLastCalledWith({
        kind: "set",
        projectId,
        extensionId: installedSnapshot().packages[0]?.extensionId,
        pinned: true,
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Use in Studio" })).toBeChecked(),
    );
  });

  it("lays the Project switches out across the card instead of in its icon column", async () => {
    // Observed at 1440px: the disclosure sat in the card grid's 16px icon
    // column, so "Use in a Project" and its sentence wrapped one word a line.
    const { container } = render(
      <ExtensionsSettingsView
        initialView="installed"
        client={{
          ...client({
            snapshot: installedSnapshot({
              activation: baseActivation({ trusted: true, pluginDesired: true }),
            }),
          }),
          projectPins: vi.fn(async () => ({
            projects: [
              { projectId: "72000000-0000-4000-8000-00000000000a", name: "Studio", type: "work" },
            ],
            pins: [],
          })) as never,
          toolGrantsAvailable: true,
        }}
        scope={scope}
      />,
    );
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/extensions-settings.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    await screen.findByText("Use in a Project");
    expect(container.querySelector("li.extcard > details")).toHaveClass(
      "extensions-settings__pins-disclosure",
    );
    expect(styles).toMatch(
      /\.extcard > \.extensions-settings__pins-disclosure \{[^}]*grid-column: 2 \/ -1;/,
    );
  });
});

describe("Installed cards at phone width", () => {
  it("gives a card's actions their own row so the name keeps the width beside the icon", () => {
    // Observed at 390px: the three lifecycle buttons beside the name left its
    // column 0px wide, so the name vanished and its source wrapped a word a line.
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/extensions-settings.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(styles).toMatch(
      /@container settings-content \(max-width: 640px\) \{ \.extensions-settings__cards \.extcard > \.extcard-right \{[^}]*grid-column: 2 \/ -1;[^}]*grid-row: 3;/,
    );
  });
});

describe("Install review at phone width", () => {
  const styles = () =>
    readFileSync(resolve(process.cwd(), "src/styles/extensions-settings.css"), "utf8").replace(
      /\s+/g,
      " ",
    );

  it("keeps each review label in its own column so a long digest wraps beside it", () => {
    // Observed at 390px: the digest's value column took the whole row, the
    // label column was 0px wide, and "Binary digest" was drawn over the digest.
    expect(styles()).toMatch(
      /\.extensions-settings__compatibility > div \{[^}]*grid-template-columns: auto minmax\(0, 1fr\);/,
    );
  });

  it("bounds only a package's own text, never what trusting a language server grants", () => {
    // Observed at 390px: the whole language-server review scrolled inside a
    // 42vh box, so its grant sentence was cut off above Confirm install.
    const css = styles();
    const review = /\.extensions-settings__instruction-review \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(review).not.toMatch(/max-height|overflow/);
    expect(css).toMatch(
      /\.extensions-settings__instruction-review pre \{[^}]*max-height: min\(42vh, 420px\);[^}]*overflow: auto;/,
    );
  });

  it("puts a reviewed component's kind under its name on a phone", () => {
    // Observed at 390px: the kind line kept its column beside the name and the
    // two were drawn over each other.
    expect(styles()).toMatch(
      /@container settings-content \(max-width: 640px\) \{ \.extensions-settings__preview \.extensions-settings__component \{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
  });
});

describe("Connector setup", () => {
  it("opens the shared detail from Connectors and lists GitHub access options before connecting", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn();
    render(
      <ExtensionsSettingsView
        initialView="connectors"
        client={{ ...client(), addUserMcpServer, toolGrantsAvailable: true }}
        scope={scope}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Connect GitHub$/ }));
    const detail = await screen.findByRole("dialog", { name: /^GitHub$/ });
    expect(within(detail).getByRole("button", { name: "GitHub repositories" })).toBeVisible();
    expect(within(detail).getByRole("button", { name: "GitHub OAuth App" })).toBeVisible();
    expect(addUserMcpServer).not.toHaveBeenCalled();
  });
});

describe("Sign in to a server you added", () => {
  it.each([true, false])(
    "keeps the same server number in connections, the package and an open uninstall confirmation (added in Settings %s)",
    async (added) => {
      const user = userEvent.setup();
      const base = installedSnapshot();
      const [pkg] = base.packages;
      if (pkg === undefined) throw new Error("Expected a package");
      const name = "Opal office";
      const snapshot: ExtensionSnapshot = {
        ...base,
        packages: [
          {
            ...pkg,
            ...(added ? { addedInSettings: true as const } : { displayName: name }),
            components: pkg.components.map((entry) => ({
              ...entry,
              component: { ...entry.component, displayName: name },
            })),
          },
        ],
      };
      const c = client({ snapshot });
      const server = {
        extensionId,
        packageId,
        componentId: "server",
        packageName: "Opal",
        serverName: name,
        transport: "streamable-http",
        state: "ready",
      };
      const host = {
        ...c,
        mcpServerConnections: vi.fn(
          async () =>
            ({
              servers: [{ ...server, componentId: "other", serverName: "Opal lab" }, server],
            }) as never,
        ),
      };
      const pane = (enabled: boolean) => (
        <SettingsDisplayMaskContext value={{ enabled }}>
          <ExtensionsSettingsView initialView="installed" client={host} scope={scope} />
        </SettingsDisplayMaskContext>
      );
      const mounted = render(pane(false));
      await screen.findByText("Opal · Opal lab");
      await user.click(screen.getByRole("button", { name: "Uninstall" }));
      await screen.findByRole("dialog", { name: "Uninstall Opal office?" });
      mounted.rerender(pane(true));
      const dialog = await screen.findByRole("dialog", { name: "Uninstall Server 2?" });
      expect(document.body.innerHTML).not.toContain("Opal");
      expect(screen.getAllByText("Server 2")).toHaveLength(3);
      expect(dialog).toHaveTextContent("This removes Server 2");
      mounted.rerender(pane(false));
      expect(dialog).toHaveAccessibleName("Uninstall Opal office?");
      mounted.rerender(pane(true));
      await user.click(within(dialog).getByRole("button", { name: "Uninstall extension" }));
      await waitFor(() =>
        expect(c.calls).toContainEqual({ kind: "uninstall-package", extensionId, packageId }),
      );
    },
  );

  it("offers Sign in on the card of a hosted server the host reports as a plain plugin package", async () => {
    // The host rewrites a generated package's installed source to
    // "plugin-package", so the card cannot wait for "user-added": the host's
    // own sign-in status says which components can sign in.
    const added = installedSnapshot({
      activation: baseActivation({ trusted: true, pluginDesired: true, componentDesired: true }),
    });
    const [pkg] = added.packages;
    if (pkg === undefined) throw new Error("Expected the installed package.");
    const snapshot = {
      ...added,
      packages: [{ ...pkg, source: { kind: "plugin-package", sourceRef: "local-docs" } }],
    } as never;
    const mcpServerSignIn = vi.fn(async () => ({ kind: "signed-out" }) as const);
    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={{ ...client({ snapshot }), mcpServerSignIn, toolGrantsAvailable: true }}
        scope={scope}
      />,
    );
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeVisible();
    expect(mcpServerSignIn).toHaveBeenCalledWith({
      kind: "status",
      extensionId,
      componentId: "server",
    });
  });

  it("names a server added in Settings by the name the person gave it, and says where it came from", async () => {
    // The host names the package it writes after a slug and reports its
    // source as a plain plugin package, so these cards read
    // "connector-linear" and "Plugin package". Its mark on the package, not
    // the slug, says the host wrote it.
    const base = installedSnapshot();
    const [pkg] = base.packages;
    if (pkg === undefined) throw new Error("Expected the installed package.");
    const written = (slug: string, serverName: string, id: string) => ({
      ...pkg,
      extensionId: id,
      slug,
      displayName: slug,
      version: "1.0.0",
      source: { kind: "plugin-package", sourceRef: `user-added:${slug}` },
      addedInSettings: true,
      components: pkg.components.map((component) => ({
        ...component,
        component: { ...component.component, displayName: serverName },
      })),
    });
    const snapshot = {
      ...base,
      packages: [
        written("docs-search", "Docs search", "71000000-0000-4000-8000-000000000001"),
        written("connector-linear", "Linear", "71000000-0000-4000-8000-000000000002"),
        {
          ...pkg,
          extensionId: "71000000-0000-4000-8000-000000000003",
          slug: "connector-notion",
          displayName: "connector-notion",
          source: { kind: "plugin-package", sourceRef: "local-notion" },
        },
      ],
    } as never;
    const { container } = render(
      <ExtensionsSettingsView
        initialView="installed"
        client={client({ snapshot })}
        scope={scope}
      />,
    );
    await screen.findByText("Docs search", { selector: ".extcard-name" });
    const cards = [...container.querySelectorAll("li.extcard")].map((card) => [
      card.querySelector(".extcard-name")?.textContent,
      card.querySelector(".extcard-src")?.textContent,
    ]);
    expect(cards).toEqual([
      ["Docs search", "Added by you · v1.0.0"],
      ["Linear", "Connector · v1.0.0"],
      ["connector-notion", "Plugin package · v1.2.0"],
    ]);
  });

  it("asks nothing of a paired device, which cannot sign in", async () => {
    const mcpServerSignIn = vi.fn(async () => ({ kind: "signed-out" }) as const);
    render(
      <ExtensionsSettingsView
        initialView="installed"
        client={{ ...client(), mcpServerSignIn, toolGrantsAvailable: false }}
        scope={scope}
      />,
    );
    await screen.findByText("Build Helper");
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
    expect(mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("opens on the Library, trusts an installed package from its card, and contacts no registry", async () => {
    const user = userEvent.setup();
    const c = client({ snapshot: installedSnapshot() });
    render(<ExtensionsSettingsView client={c} scope={scope} />);
    await user.click(await screen.findByRole("button", { name: "Build Helper" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Trust this source" }));
    await waitFor(() =>
      expect(c.calls).toContainEqual(
        expect.objectContaining({ kind: "set-source-trust", trusted: true }),
      ),
    );
    expect(c.calls.some((call) => call.kind === "search-catalog")).toBe(false);
  });

  it("offers Claude and Codex as a view of its own, from the Library, when the panel is given", async () => {
    const user = userEvent.setup();
    render(
      <ExtensionsSettingsView
        accountTools={<p>Account tools panel</p>}
        client={client({ snapshot: installedSnapshot() })}
        scope={scope}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Add it to an account" }));
    expect(await screen.findByText("Account tools panel")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Library" }));
    expect(await screen.findByRole("button", { name: "Build Helper" })).toBeTruthy();
  });

  it("shows no Claude and Codex view when no panel is given", async () => {
    render(
      <ExtensionsSettingsView client={client({ snapshot: installedSnapshot() })} scope={scope} />,
    );
    await screen.findByRole("button", { name: "Build Helper" });
    expect(screen.queryByRole("button", { name: "Claude and Codex" })).toBeNull();
  });

  it("discloses a plugin home widget's name and declared read in the trust review dialog before trusting", async () => {
    const user = userEvent.setup();
    const base = installedSnapshot();
    const pkg = base.packages[0];
    if (pkg === undefined) throw new Error("Expected installed package fixture");
    const snapshot: ExtensionSnapshot = {
      ...base,
      packages: [
        {
          ...pkg,
          displayName: "Ops Dashboard",
          components: [
            {
              component: {
                id: "triage-queue" as never,
                kind: "home-widget",
                displayName: "Triage queue",
                declaredCapabilities: [],
                homeWidget: {
                  glyph: "request",
                  sizes: ["wide", "large"],
                  defaultSize: "wide",
                  read: "waiting-requests",
                  view: { piece: "list" },
                },
              },
              activation: pkg.activation,
              effectiveState: { kind: "blocked", reason: "untrusted" },
            },
            {
              component: {
                id: "unpushed" as never,
                kind: "home-widget",
                displayName: "Unpushed branches",
                declaredCapabilities: [],
                homeWidget: {
                  glyph: "branch",
                  sizes: ["wide", "large"],
                  defaultSize: "wide",
                  read: "branches-to-push",
                  view: { piece: "list" },
                },
              },
              activation: pkg.activation,
              effectiveState: { kind: "blocked", reason: "untrusted" },
            },
          ],
        },
      ],
    };
    const c = client({ snapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await screen.findByText("Ops Dashboard");

    // Clicking Trust source opens the trust review dialog rather than trusting immediately.
    await user.click(screen.getByRole("button", { name: "Trust source" }));
    expect(c.calls.some((command) => command.kind === "set-source-trust")).toBe(false);

    const dialog = await screen.findByRole("dialog", { name: "Trust Ops Dashboard?" });
    expect(within(dialog).getByText("Triage queue")).toBeVisible();
    expect(within(dialog).getByText(/Needs you/)).toBeVisible();
    expect(
      within(dialog).getByText(/Shows Octant's Approve, Deny, and Answer controls on its tile\./),
    ).toBeVisible();
    expect(within(dialog).getByText("Unpushed branches")).toBeVisible();
    expect(within(dialog).getByText(/Branches with work to push/)).toBeVisible();

    // Confirming inside the trust dialog dispatches set-source-trust.
    await user.click(within(dialog).getByRole("button", { name: "Trust source" }));
    await waitFor(() =>
      expect(c.calls).toContainEqual(
        expect.objectContaining({ kind: "set-source-trust", trusted: true }),
      ),
    );
  });

  it("scopes the no-code assurance to Home widgets when trusting a mixed plugin package", async () => {
    const user = userEvent.setup();
    const base = installedSnapshot();
    const pkg = base.packages[0];
    if (pkg === undefined) throw new Error("Expected installed package fixture");
    const firstComponent = pkg.components[0];
    if (firstComponent === undefined) throw new Error("Expected component fixture");
    const snapshot: ExtensionSnapshot = {
      ...base,
      packages: [
        {
          ...pkg,
          displayName: "Mixed Toolkit",
          activation: { ...pkg.activation, trusted: false },
          components: [
            firstComponent,
            {
              component: {
                id: "triage" as never,
                kind: "home-widget",
                displayName: "Triage queue",
                declaredCapabilities: [],
                homeWidget: {
                  glyph: "request",
                  sizes: ["wide"],
                  defaultSize: "wide",
                  read: "waiting-requests",
                  view: { piece: "list" },
                },
              },
              activation: pkg.activation,
              effectiveState: { kind: "blocked", reason: "untrusted" },
            },
          ],
        },
      ],
    };
    const c = client({ snapshot });

    render(<ExtensionsSettingsView initialView="installed" client={c} scope={scope} />);
    await screen.findByText("Mixed Toolkit");
    await user.click(screen.getByRole("button", { name: "Trust source" }));

    const dialog = await screen.findByRole("dialog", { name: "Trust Mixed Toolkit?" });
    expect(
      within(dialog).getByText(/Trusting this source also trusts the plugin's other components\./),
    ).toBeVisible();
  });

  it("shows a plugin home widget's read in the Library trust dialog before trusting", async () => {
    const user = userEvent.setup();
    const base = installedSnapshot();
    const pkg = base.packages[0];
    if (pkg === undefined) throw new Error("Expected installed package fixture");
    const snapshot: ExtensionSnapshot = {
      ...base,
      packages: [
        {
          ...pkg,
          displayName: "Team Pulse",
          components: [
            {
              component: {
                id: "active-work" as never,
                kind: "home-widget",
                displayName: "Team active threads",
                declaredCapabilities: [],
                homeWidget: {
                  glyph: "running",
                  sizes: ["small", "wide", "large"],
                  defaultSize: "small",
                  read: "working-threads",
                  view: { piece: "list" },
                },
              },
              activation: pkg.activation,
              effectiveState: { kind: "blocked", reason: "untrusted" },
            },
          ],
        },
      ],
    };
    const c = client({ snapshot });

    render(<ExtensionsSettingsView client={c} scope={scope} />);
    await user.click(await screen.findByRole("button", { name: "Team Pulse" }));

    const dialog = await screen.findByRole("dialog", { name: "Team Pulse" });
    const homeWidgetsList = within(dialog).getByRole("list", { name: "Home widgets" });
    expect(within(homeWidgetsList).getByText("Team active threads")).toBeVisible();
    expect(within(homeWidgetsList).getByText(/\bWorking\b/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Trust this source" })).toBeVisible();
  });

  it("shows a plugin home widget's declared read in the Marketplace inspection preview before Install and trust", async () => {
    const user = userEvent.setup();
    const c = client();
    const baseExecute = c.execute;
    c.execute = vi.fn(async (command: ExtensionCommand) => {
      if (command.kind === "inspect-package") {
        const result: ExtensionCommandResult = {
          kind: "package-inspected",
          preview: {
            entry: {
              extensionId: extensionId as never,
              packageId: packageId as never,
              slug: "build-helper" as never,
              displayName: "Build Helper",
              version: "1.2.0" as never,
              digest: digest as never,
              source: {
                kind: "plugin-package",
                sourceRef: "catalog:octant:build-helper" as never,
              },
            },
            review: previewReview({
              declaredCapabilities: [],
              components: [
                {
                  id: "pr-watch",
                  kind: "home-widget",
                  displayName: "Review queue",
                  declaredCapabilities: [],
                  homeWidget: {
                    glyph: "pull-request",
                    sizes: ["wide", "large"],
                    defaultSize: "wide",
                    read: "pull-requests",
                    view: { piece: "list" },
                  },
                },
              ],
            } as never),
            diagnostics: [],
          },
        };
        c.calls.push(command);
        return result;
      }
      return baseExecute(command);
    });

    render(<ExtensionsSettingsView initialView="marketplace" client={c} scope={scope} />);
    await user.type(await screen.findByRole("searchbox", { name: /search marketplace/i }), "build");
    await user.click(screen.getByRole("button", { name: /run search/i }));
    await user.click(await screen.findByRole("button", { name: /inspect build helper/i }));

    const preview = await screen.findByLabelText("Package inspection preview");
    expect(within(preview).getByText("Review queue")).toBeVisible();
    expect(within(preview).getByText("Your pull requests")).toBeVisible();
    expect(
      within(preview).getByText("Open pull requests from you or waiting on your review"),
    ).toBeVisible();
    expect(within(preview).getByRole("button", { name: "Install and trust" })).toBeVisible();
  });
});
