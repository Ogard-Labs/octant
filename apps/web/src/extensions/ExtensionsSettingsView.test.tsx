import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ExtensionCommand,
  ExtensionCommandResult,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { ExtensionActivationScope } from "@octant/contracts/extensions";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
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

function viewButton(name: RegExp) {
  return within(screen.getByRole("group", { name: "View" })).getByRole("button", { name });
}

describe("ExtensionsSettingsView — MCP & Connectors surface", () => {
  it("keeps server controls mounted while a lifecycle change refreshes the snapshot", async () => {
    const c = client();
    const pending = Promise.withResolvers<ExtensionSnapshot>();
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce(installedSnapshot())
      .mockReturnValueOnce(pending.promise);
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={{ ...c, snapshot }}
        scope={scope}
        surface="connectors"
      />,
    );
    const title = await screen.findByText("Build Helper");
    fireEvent.click(screen.getByRole("button", { name: /trust source/i }));
    await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Build Helper")).toBe(title);
    expect(screen.queryByText("Loading MCP & Connectors…")).not.toBeInTheDocument();
    await act(async () => pending.resolve(installedSnapshot()));
    expect(screen.getByText("Build Helper")).toBe(title);
  });

  it("loads connected MCP servers and shows desired-vs-effective, provenance, and compatibility without Marketplace", async () => {
    const snapshot = installedSnapshot({
      activation: baseActivation({ trusted: true, pluginDesired: true, componentDesired: true }),
      componentEffectiveState: { kind: "effective" } as never,
    });
    const c = client({ snapshot });
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={c}
        scope={scope}
        surface="connectors"
      />,
    );

    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.getByText("1.2.0")).toBeInTheDocument();
    expect(screen.getByText("macos")).toBeInTheDocument();
    expect(screen.getByText(/Works in general threads/)).toBeInTheDocument();
    expect(screen.queryByText(/^(chat|work|code)$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: /effective/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /marketplace/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /import local/i })).not.toBeInTheDocument();
  });

  it("hides uninstalled lifecycle tombstones and bundled built-in rows from connected MCP servers", async () => {
    const snapshot = installedSnapshot({ activation: baseActivation({ installed: false }) });
    const c = client({ snapshot });
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={c}
        scope={scope}
        surface="connectors"
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("No MCP servers are connected yet.")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Build Helper")).not.toBeInTheDocument();
  });

  it("shows an honest blocked state and surfaces runtime cleanup states", async () => {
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
      render(
        <ExtensionsSettingsView
          initialView="servers"
          client={c}
          scope={scope}
          surface="connectors"
        />,
      );
      await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
      expect(screen.getByText(new RegExp(state, "i"))).toBeInTheDocument();
    }
  });

  it("trusts, enables the server, enables the component, and removes through the client", async () => {
    const c = client();
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={c}
        scope={scope}
        surface="connectors"
      />,
    );
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());

    const expectCommandThenSettled = async (match: (command: ExtensionCommand) => boolean) => {
      await waitFor(() => {
        expect(c.calls.some(match)).toBe(true);
        expect(screen.getByRole("button", { name: /^Remove$/ })).toBeEnabled();
      });
    };

    fireEvent.click(screen.getByRole("button", { name: /trust source/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-source-trust" && command.trusted,
    );

    fireEvent.click(screen.getByRole("button", { name: /enable server/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-plugin-desired" && command.desired,
    );

    fireEvent.click(screen.getByRole("button", { name: /enable component/i }));
    await expectCommandThenSettled(
      (command) => command.kind === "set-component-desired" && command.desired,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Remove$/ }));
    const removeDialog = await screen.findByRole("dialog", { name: /remove/i });
    fireEvent.click(within(removeDialog).getByRole("button", { name: "Remove server" }));
    await waitFor(() =>
      expect(c.calls.some((command) => command.kind === "uninstall-package")).toBe(true),
    );
  });

  it("disables enabling while quarantined, but still allows disabling or revoking trust when desired-on", async () => {
    const blockedOff = baseActivation({ trusted: true, quarantined: true });
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={client({
          snapshot: installedSnapshot({
            activation: blockedOff,
            componentActivation: blockedOff,
            componentEffectiveState: { kind: "blocked", reason: "quarantined" } as never,
          }),
        })}
        scope={scope}
        surface="connectors"
      />,
    );
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /enable server/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /enable component/i })).toBeDisabled();

    document.body.innerHTML = "";
    const blockedOn = baseActivation({
      trusted: true,
      pluginDesired: true,
      componentDesired: true,
      draining: true,
    });
    const c = client({
      snapshot: installedSnapshot({
        activation: blockedOn,
        componentActivation: blockedOn,
        componentEffectiveState: { kind: "blocked", reason: "draining" } as never,
      }),
    });
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={c}
        scope={scope}
        surface="connectors"
      />,
    );
    await waitFor(() => expect(screen.getByText("Build Helper")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /disable server/i }));
    await waitFor(() =>
      expect(
        c.calls.some(
          (command) => command.kind === "set-plugin-desired" && command.desired === false,
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: /revoke trust/i }));
    await waitFor(() =>
      expect(
        c.calls.some((command) => command.kind === "set-source-trust" && command.trusted === false),
      ).toBe(true),
    );
  });

  it("switches cleanly between Connectors, MCP servers, and Claude and Codex", async () => {
    const user = userEvent.setup();
    render(
      <ExtensionsSettingsView
        accountTools={<p>Account tools panel</p>}
        client={client({ snapshot: installedSnapshot() })}
        scope={scope}
        surface="connectors"
      />,
    );
    await screen.findByRole("button", { name: "Build Helper" });
    expect(viewButton(/^Connectors$/)).toHaveAttribute("aria-pressed", "true");
    await user.click(viewButton(/^MCP servers$/));
    expect(viewButton(/^MCP servers$/)).toHaveAttribute("aria-pressed", "true");
    await user.click(viewButton(/^Claude and Codex$/));
    expect(await screen.findByText("Account tools panel")).toBeTruthy();
  });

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

  it("offers 3-way Project overrides on current hosts and gracefully falls back on older hosts without overrides", async () => {
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const extId = installedSnapshot().packages[0]?.extensionId;
    const c = client({
      snapshot: installedSnapshot({
        activation: baseActivation({ trusted: true, pluginDesired: true }),
      }),
    });

    // 1. Older host without `overrides`: Only with @ is disabled with explanation; Default / Always offer use legacy `set`.
    const legacyListing = { projects: [{ projectId, name: "Studio", type: "code" }], pins: [] };
    const legacyProjectPins = vi
      .fn()
      .mockResolvedValueOnce(legacyListing)
      .mockResolvedValueOnce({
        ...legacyListing,
        pins: [{ projectId, extensionId: extId }],
      });
    const firstRender = render(
      <ExtensionsSettingsView
        initialView="servers"
        client={{ ...c, projectPins: legacyProjectPins, toolGrantsAvailable: true }}
        scope={scope}
        surface="connectors"
      />,
    );
    await screen.findByText("Build Helper");
    fireEvent.click(await screen.findByText("Use in a Project"));
    const legacyGroup = await screen.findByRole("group", { name: "Use in Studio" });
    expect(within(legacyGroup).getByRole("button", { name: "Default" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(legacyGroup).getByRole("button", { name: "Only with @" })).toBeDisabled();
    expect(screen.getByText(/Only with @ requires a newer version of Octant/i)).toBeVisible();
    fireEvent.click(within(legacyGroup).getByRole("button", { name: "Always offer" }));
    await waitFor(() =>
      expect(legacyProjectPins).toHaveBeenLastCalledWith({
        kind: "set",
        projectId,
        extensionId: extId,
        pinned: true,
      }),
    );
    firstRender.unmount();

    // 2. Current host with `overrides`: Default -> Always offer -> Only with @ -> Default via `set-offer`.
    const modernListing = {
      projects: [{ projectId, name: "Studio", type: "code" }],
      pins: [],
      overrides: [],
    };
    const modernProjectPins = vi
      .fn()
      .mockResolvedValueOnce(modernListing)
      .mockResolvedValueOnce({
        ...modernListing,
        pins: [{ projectId, extensionId: extId }],
        overrides: [{ projectId, extensionId: extId, mode: "pin" }],
      })
      .mockResolvedValueOnce({
        ...modernListing,
        pins: [],
        overrides: [{ projectId, extensionId: extId, mode: "suppress" }],
      })
      .mockResolvedValueOnce(modernListing);
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={{ ...c, projectPins: modernProjectPins, toolGrantsAvailable: true }}
        scope={scope}
        surface="connectors"
      />,
    );
    await screen.findByText("Build Helper");
    fireEvent.click(await screen.findByText("Use in a Project"));
    const modernGroup = await screen.findByRole("group", { name: "Use in Studio" });
    const defaultBtn = within(modernGroup).getByRole("button", { name: "Default" });
    const alwaysBtn = within(modernGroup).getByRole("button", { name: "Always offer" });
    const onlyAtBtn = within(modernGroup).getByRole("button", { name: "Only with @" });
    expect(defaultBtn).toHaveAttribute("aria-pressed", "true");
    expect(onlyAtBtn).not.toBeDisabled();

    fireEvent.click(alwaysBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "pin",
      }),
    );
    fireEvent.click(onlyAtBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "suppress",
      }),
    );
    fireEvent.click(defaultBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "inherit",
      }),
    );
  });

  it("keeps the same server number in connections, the card, and remove confirmation under display masking", async () => {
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
          addedInSettings: true as const,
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
        <ExtensionsSettingsView
          initialView="servers"
          client={host}
          scope={scope}
          surface="connectors"
        />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(false));
    await screen.findByText("Opal · Opal lab");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await screen.findByRole("dialog", { name: "Remove Opal office?" });
    mounted.rerender(pane(true));
    const dialog = await screen.findByRole("dialog", { name: "Remove Server 2?" });
    expect(document.body.innerHTML).not.toContain("Opal");
    expect(dialog).toHaveTextContent("This removes Server 2");
    await user.click(within(dialog).getByRole("button", { name: "Remove server" }));
    await waitFor(() =>
      expect(c.calls).toContainEqual({ kind: "uninstall-package", extensionId, packageId }),
    );
  });

  it("offers Sign in on hosted MCP server cards for a local host and omits it for paired devices", async () => {
    const added = installedSnapshot({
      activation: baseActivation({ trusted: true, pluginDesired: true, componentDesired: true }),
    });
    const mcpServerSignIn = vi.fn(async () => ({ kind: "signed-out" }) as const);
    const { unmount } = render(
      <ExtensionsSettingsView
        initialView="servers"
        client={{ ...client({ snapshot: added }), mcpServerSignIn, toolGrantsAvailable: true }}
        scope={scope}
        surface="connectors"
      />,
    );
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeVisible();
    unmount();

    mcpServerSignIn.mockClear();
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={{ ...client({ snapshot: added }), mcpServerSignIn, toolGrantsAvailable: false }}
        scope={scope}
        surface="connectors"
      />,
    );
    await screen.findByText("Build Helper");
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
    expect(mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("links to remembered tool approvals when callback is supplied", async () => {
    const onOpenToolApprovals = vi.fn();
    render(
      <ExtensionsSettingsView
        initialView="servers"
        client={client()}
        onOpenToolApprovals={onOpenToolApprovals}
        scope={scope}
        surface="connectors"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Remembered tool approvals" }));
    expect(onOpenToolApprovals).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    "keeps cleanup available for a retired driver with desired state %s",
    async (desired) => {
      const snapshot = installedSnapshot({
        retiredDriver: true,
        activation: baseActivation({
          trusted: desired,
          pluginDesired: desired,
          componentDesired: desired,
          unavailable: true,
        }),
        componentEffectiveState: { kind: "blocked", reason: desired ? "unavailable" : "untrusted" },
      });
      render(
        <ExtensionsSettingsView
          initialView="servers"
          client={client({ snapshot })}
          scope={scope}
          surface="connectors"
        />,
      );
      expect(
        await screen.findByRole("status", { name: "No longer supported" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
      for (const name of ["Trust source", "Enable server", "Enable component"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
      if (desired) {
        for (const name of ["Revoke trust", "Disable server", "Disable component"]) {
          expect(screen.getByRole("button", { name })).toBeEnabled();
        }
      }
    },
  );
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
    expect(screen.getByText("Project skills · parent 1")).toBeVisible();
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
