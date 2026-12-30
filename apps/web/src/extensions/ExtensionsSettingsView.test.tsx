import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { connectorPackageName } from "@octant/domain";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ExtensionCommand,
  ExtensionCommandResult,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { ExtensionActivationScope } from "@octant/contracts/extensions";
import { ExtensionsSettingsView } from "./ExtensionsSettingsView";

const extensionId = "15000000-0000-4000-8000-000000000001";
const packageId = "15000000-0000-4000-8000-000000000002";
const digest = `sha256:${"a".repeat(64)}`;
const scope: ExtensionActivationScope = {
  hostId: "local" as never,
  mode: "code",
  projectId: null,
  threadId: null,
  providerFamily: "openai-compatible" as never,
};

type Activation = ExtensionSnapshot["packages"][number]["activation"];
type EffectiveState = ExtensionSnapshot["packages"][number]["components"][number]["effectiveState"];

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
  readonly retiredDriver?: boolean;
  readonly activation?: Activation;
  readonly componentActivation?: Activation;
  readonly componentEffectiveState?: EffectiveState;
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
          kind: "user-added",
          sourceRef: "user-added:build-helper" as never,
        },
        compatibility: {
          platforms: ["macos", "linux", "windows"],
          modes: ["code"],
          providerFamilies: [],
        },
        activation,
        components: [
          {
            component: {
              id: "server" as never,
              kind: options.retiredDriver ? "provider-driver" : "mcp-server",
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

function client(snapshots: { readonly snapshot?: ExtensionSnapshot } = {}): ExtensionClient & {
  readonly calls: Array<ExtensionCommand>;
  readonly results: Array<ExtensionCommandResult>;
} {
  const calls: Array<ExtensionCommand> = [];
  const results: Array<ExtensionCommandResult> = [];
  const snapshot = snapshots.snapshot ?? installedSnapshot();
  return {
    calls,
    results,
    snapshot: vi.fn(async () => snapshot),
    effectiveState: vi.fn(async () => ({}) as never),
    addUserMcpServer: vi.fn(async () => ({
      kind: "extension-command-failed",
      failure: { category: "unavailable", message: "Not configured in this test." },
    })),
    listDiscoveredTooling: vi.fn(async () => ({ servers: [], plugins: [], notes: [] })),
    runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
    mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" }) as const),
    mcpServerConnections: vi.fn(async () => ({ servers: [] })),
    projectPins: vi.fn(async () => ({ projects: [], pins: [] })),
    applyDiscoveredTooling: vi.fn(async () => ({
      kind: "extension-command-failed",
      failure: { category: "unavailable", message: "Not configured in this test." },
    })),
    execute: vi.fn(async (command: ExtensionCommand) => {
      calls.push(command);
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

describe("ExtensionsSettingsView — Connectors surface", () => {
  it("opens connector detail with GitHub access options before connecting", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn();
    render(
      <ExtensionsSettingsView
        client={{ ...client(), addUserMcpServer, toolGrantsAvailable: true }}
        scope={scope}
        surface="connectors"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /^Add key… GitHub$/ }));
    const detail = await screen.findByRole("dialog", { name: /^GitHub$/ });
    expect(within(detail).getByRole("button", { name: "GitHub repositories" })).toBeVisible();
    expect(within(detail).getByRole("button", { name: "GitHub OAuth App" })).toBeVisible();
    expect(addUserMcpServer).not.toHaveBeenCalled();
  });
  it("passes 3-way Project overrides into installed Connector detail on the Connectors surface", async () => {
    const user = userEvent.setup();
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const base = installedSnapshot({
      activation: baseActivation({ trusted: true, pluginDesired: true, componentDesired: true }),
    });
    const [pkg] = base.packages;
    if (pkg === undefined) throw new Error("Expected a package");
    const linearSnapshot: ExtensionSnapshot = {
      ...base,
      newThreadOffers: [extensionId as never],
      packages: [
        {
          ...pkg,
          slug: connectorPackageName("linear") as never,
          displayName: "Linear",
          addedInSettings: true as const,
        },
      ],
    };
    const listing = {
      projects: [{ projectId, name: "Studio", type: "code" }],
      pins: [],
      overrides: [],
    };
    const projectPins = vi
      .fn()
      .mockResolvedValueOnce(listing)
      .mockResolvedValueOnce({
        ...listing,
        overrides: [{ projectId, extensionId, mode: "suppress" }],
      });
    const connectorAccess = vi.fn(async () => ({
      kind: "access" as const,
      mode: "ask" as const,
      revision: 1,
      offeredInNewThreads: true,
      needsConfirmation: false,
    }));
    render(
      <ExtensionsSettingsView
        client={{
          ...client({ snapshot: linearSnapshot }),
          projectPins,
          connectorAccess,
          toolGrantsAvailable: true,
        }}
        scope={scope}
        surface="connectors"
      />,
    );
    const [linearButton] = await screen.findAllByRole("button", { name: "Linear" });
    await user.click(linearButton!);
    const dialog = await screen.findByRole("dialog", { name: "Linear" });
    await within(dialog).findByRole("switch", { name: "Offer in every new thread" });
    await user.click(within(dialog).getByText("Use in a Project"));
    const group = await within(dialog).findByRole("group", { name: "Use in Studio" });
    await user.click(within(group).getByRole("button", { name: "Only with @" }));
    await waitFor(() =>
      expect(projectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId,
        mode: "suppress",
      }),
    );
  });
});

describe("ExtensionsSettingsView — Skills surface", () => {
  it("renders discovered Project and personal skills with collisions and details without sub-tabs", async () => {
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
          source: { kind: "agents-skills-directory", sourceRef: "project:project-123:parent-1" },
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
          source: { kind: "agents-skills-directory", sourceRef: "user-global" },
          displayName: "Global review",
          provenance: { reviewed: false },
          contentBytes: 256,
          reviewed: false,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
      ],
      collisions: [{ name: "review", candidates: [projectSkillId, globalSkillId] }],
    } as unknown as ExtensionSnapshot;
    const c = client({ snapshot });

    render(<ExtensionsSettingsView client={c} scope={scope} surface="skills" />);

    await waitFor(() => expect(screen.getByText("Project review")).toBeInTheDocument());
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    expect(screen.getByText("Global review")).toBeInTheDocument();
    expect(screen.getByText("Project skill · Needs review")).toBeInTheDocument();
    expect(screen.getByText("Personal skill · Needs review")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Skill summary" })).toHaveTextContent(
      "2 need review",
    );
    fireEvent.click(screen.getByRole("button", { name: "Show details for Project review" }));
    expect(
      screen.getByText("Not in use until you review it. Project skills · parent 1"),
    ).toBeVisible();
    expect(screen.getByRole("status", { name: "Skill name collision: review" })).toHaveTextContent(
      "2 source-qualified candidates",
    );
    expect(c.calls).toContainEqual({ kind: "reconcile-skills" });
  });

  it("shows Project-over-global precedence notice and .claude/skills labels", async () => {
    const projectSkillId =
      "agents-skills-directory:project:project-123:claude:root:review:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as never;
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
          source: { kind: "agents-skills-directory", sourceRef: "project:project-123:claude:root" },
          displayName: "Project review",
          provenance: { reviewed: true },
          contentBytes: 128,
          reviewed: true,
          desiredEnabled: true,
          effectiveState: { kind: "effective" },
        },
        {
          skill: {
            qualifiedId: globalSkillId,
            name: "review",
            sourceKind: "agents-skills-directory",
            digest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            available: true,
          },
          source: { kind: "agents-skills-directory", sourceRef: "user-global" },
          displayName: "Global review",
          provenance: { reviewed: true },
          contentBytes: 128,
          reviewed: true,
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "superseded" },
        },
      ],
      collisions: [],
      projectSkillsInUse: [{ name: "review", used: projectSkillId, gaveWay: globalSkillId }],
    } as unknown as ExtensionSnapshot;

    render(<ExtensionsSettingsView client={client({ snapshot })} scope={scope} surface="skills" />);

    expect(
      await screen.findByRole("status", { name: "Project skill in use: review" }),
    ).toHaveTextContent(
      "Two skills named review were on. The Project's copy, Project review, is used, and Global review was turned off.",
    );
    expect(screen.getByText("Project skill · .claude/skills")).toBeVisible();
  });

  it("bounds a long discovered skill list and filters it locally", async () => {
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

    render(<ExtensionsSettingsView client={c} scope={scope} surface="skills" />);

    await screen.findByText("Skill 0");
    const list = screen.getByRole("list", { name: "Discovered skills" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Show all 14 skills" })).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Filter discovered skills" });
    await user.type(search, "Skill 13");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Skill 13")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear skill filter" })).toBeVisible();
  });

  it("names the source of a skill that came with Octant once when it is opened", async () => {
    const base = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const snapshot = {
      ...base,
      packages: [],
      skills: [
        {
          skill: {
            qualifiedId: `bundled:writing:${digest}` as never,
            name: "writing",
            sourceKind: "bundled" as const,
            digest: digest as never,
            available: true,
          },
          source: { kind: "bundled" as const, sourceRef: "writing" },
          displayName: "Writing helper",
          provenance: { reviewed: true },
          contentBytes: 128,
          reviewed: true,
          desiredEnabled: true,
          effectiveState: { kind: "effective" },
        },
      ],
    } as unknown as ExtensionSnapshot;
    render(<ExtensionsSettingsView client={client({ snapshot })} scope={scope} surface="skills" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show details for Writing helper" }));
    expect(screen.getByText("Agents can use it when it fits what you ask.")).toBeVisible();
    expect(screen.getAllByText(/Bundled/)).toHaveLength(1);
    expect(screen.getByText("Comes with Octant")).toBeInTheDocument();
    expect(screen.queryByText("Reviewed by you")).not.toBeInTheDocument();
    expect(screen.queryByText("Trusted by you")).not.toBeInTheDocument();
  });

  it("keeps enabling disabled while runtime cleanup is pending, but allows disabling desired-on skills", async () => {
    const base = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const makeSnapshot = (desiredEnabled: boolean, reason: string) =>
      ({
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
            desiredEnabled,
            effectiveState: { kind: "blocked", reason },
          },
        ],
      }) as unknown as ExtensionSnapshot;

    const c1 = client({ snapshot: makeSnapshot(false, "unavailable") });
    const { unmount } = render(
      <ExtensionsSettingsView client={c1} scope={scope} surface="skills" />,
    );
    const enable = await screen.findByRole("switch", { name: "Enable Review helper" });
    expect(enable).toHaveAttribute("data-disabled");
    unmount();

    const c2 = client({ snapshot: makeSnapshot(true, "draining") });
    render(<ExtensionsSettingsView client={c2} scope={scope} surface="skills" />);
    const disable = await screen.findByRole("switch", { name: "Enable Review helper" });
    expect(disable).not.toHaveAttribute("data-disabled");
    fireEvent.click(disable);
    await waitFor(() =>
      expect(
        c2.calls.some(
          (command) => command.kind === "set-skill-desired" && command.desired === false,
        ),
      ).toBe(true),
    );
  });
});

describe("Installed cards at phone width", () => {
  it("gives a card's actions their own row so the name keeps the width beside the icon", () => {
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/extensions-settings.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(styles).toMatch(
      /@container settings-content \(max-width: 640px\) \{ \.extensions-settings__cards \.extcard > \.extcard-right \{[^}]*grid-column: 2 \/ -1;[^}]*grid-row: 3;/,
    );
  });
});
