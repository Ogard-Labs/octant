import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ConnectorAccessRequest,
  DiscoveredAgentToolingListing,
  ExtensionCommand,
  ExtensionSnapshot,
  McpServerConnection,
} from "@octant/contracts/extension-rpc";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { connectorPackageName } from "@octant/domain";
import { HostPlatformContext } from "../platform";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { McpServersSettings, type McpServersSettingsProps } from "./McpServersSettings";

type Package = ExtensionSnapshot["packages"][number];
type Mutable = {
  trusted: boolean;
  plugin: boolean;
  component: boolean;
};

interface Fixture extends Mutable {
  readonly name: string;
  readonly number: number;
  readonly slug?: string;
  readonly connection?: Partial<McpServerConnection>;
  readonly failedStart?: "did-not-start" | "timed-out" | "ended";
}

const extensionIdOf = (number: number) =>
  `15000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const packageIdOf = (number: number) =>
  `16000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

function fixture(name: string, number: number, extra: Partial<Fixture> = {}): Fixture {
  return { name, number, trusted: true, plugin: true, component: true, ...extra };
}

function toPackage(server: Fixture): Package {
  const activation = {
    installed: true,
    trusted: server.trusted,
    pluginDesired: server.plugin,
    compatible: true,
    policyAllowed: true,
  };
  const on = server.trusted && server.plugin && server.component;
  return {
    extensionId: extensionIdOf(server.number),
    packageId: packageIdOf(server.number),
    slug: server.slug ?? server.name.toLowerCase(),
    displayName: server.name,
    stateVersion: 3,
    version: "1.2.0",
    addedInSettings: true,
    source: { kind: "user-added", sourceRef: "user-added:x" },
    compatibility: { platforms: ["macos"], modes: ["code"], providerFamilies: [] },
    activation,
    components: [
      {
        component: {
          id: "server",
          kind: "mcp-server",
          displayName: server.name,
          declaredCapabilities: ["mcp"],
        },
        activation: { ...activation, componentDesired: server.component },
        effectiveState: on ? { kind: "effective" } : { kind: "blocked", reason: "untrusted" },
      },
    ],
    ...(server.failedStart === undefined ? {} : { failedStart: server.failedStart }),
    diagnostics: [],
  } as never;
}

const NOTHING_FOUND: DiscoveredAgentToolingListing = { servers: [], plugins: [], notes: [] };

const FOUND: DiscoveredAgentToolingListing = {
  servers: [
    {
      id: "gemini-00000000000000000000000000000001" as never,
      origin: "gemini",
      scope: "user",
      name: "docs",
      transport: "stdio",
      summary: "npx -y docs-mcp",
      needsValues: [],
      unsupportedPlaceholders: [],
      secretNames: ["DOCS_TOKEN"],
      alsoFound: [],
    },
    {
      id: "gemini-00000000000000000000000000000003" as never,
      origin: "gemini",
      scope: "user",
      name: "remote",
      transport: "streamable-http",
      summary: "https://mcp.example/mcp",
      needsValues: ["MCP_TOKEN"],
      unsupportedPlaceholders: ["API_HOST"],
      secretNames: [],
      alsoFound: [{ origin: "grok", scope: "user" }],
    },
  ],
  plugins: [],
  notes: ["legacy (Gemini CLI): its sse transport is not one Octant connects to."],
};

/** A host that keeps what its commands change, as the real one does. */
function host(
  initial: ReadonlyArray<Fixture>,
  options: {
    readonly mayChange?: boolean;
    readonly found?: DiscoveredAgentToolingListing;
    readonly overrides?: Partial<ExtensionClient>;
  } = {},
) {
  let servers = initial.map((server) => ({ ...server }));
  const calls: ExtensionCommand[] = [];
  const offered = new Set<string>();
  const snapshot = (): ExtensionSnapshot =>
    ({
      sequence: 1,
      snapshotAt: "2026-12-29T12:00:00.000Z",
      packages: servers.map(toPackage),
      collisions: [],
    }) as never;
  const client = {
    toolGrantsAvailable: options.mayChange ?? true,
    snapshot: vi.fn(async () => ({ ...snapshot(), newThreadOffers: [...offered] })),
    ...(options.mayChange === false
      ? {}
      : {
          connectorAccess: vi.fn(async (request: ConnectorAccessRequest) => {
            if (request.kind === "set-new-thread-offer") {
              if (request.offered) offered.add(request.extensionId);
              else offered.delete(request.extensionId);
            }
            return {
              kind: "access",
              revision: 0,
              needsConfirmation: false,
              offeredInNewThreads: offered.has(request.extensionId),
            } as never;
          }),
        }),
    mcpServerConnections: vi.fn(async () => ({
      servers: servers.map((server) => ({
        extensionId: extensionIdOf(server.number),
        packageId: packageIdOf(server.number),
        componentId: "server",
        packageName: server.name,
        serverName: server.name,
        transport: "stdio",
        ...server.connection,
        state:
          server.trusted && server.plugin && server.component
            ? (server.connection?.state ?? "ready")
            : "off",
      })),
    })),
    listDiscoveredTooling: vi.fn(async () => options.found ?? NOTHING_FOUND),
    projectPins: vi.fn(async () => ({ projects: [], pins: [] })),
    mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" }) as const),
    reconnectMcpServer: vi.fn(async () => ({ kind: "reconnecting" }) as const),
    applyDiscoveredTooling: vi.fn(async () => {
      servers = [...servers, fixture("docs", 90, { connection: { summary: "npx -y docs-mcp" } })];
      return {
        kind: "extension-state-updated",
        snapshot: snapshot(),
        addedPackage: { extensionId: extensionIdOf(90), componentId: "server" },
      } as never;
    }),
    execute: vi.fn(async (command: ExtensionCommand) => {
      calls.push(command);
      servers = servers.flatMap((server) => {
        if (!("extensionId" in command) || command.extensionId !== extensionIdOf(server.number)) {
          return [server];
        }
        switch (command.kind) {
          case "set-source-trust":
            return [{ ...server, trusted: command.trusted }];
          case "set-plugin-desired":
            return [{ ...server, plugin: command.desired }];
          case "set-component-desired":
            return [{ ...server, component: command.desired }];
          case "uninstall-package":
            return [];
          default:
            return [server];
        }
      });
      return { kind: "extension-state-updated", snapshot: snapshot() } as never;
    }),
    ...options.overrides,
  };
  return { client: client as unknown as ExtensionClient, calls, spies: client };
}

function page(client: ExtensionClient, props: Partial<McpServersSettingsProps> = {}) {
  return render(<McpServersSettings client={client} {...props} />);
}

const on = () => screen.findByRole("list", { name: "MCP servers that are on" });
const off = () => screen.findByRole("list", { name: "MCP servers that are off" });
const power = (name: string) => screen.findByRole("switch", { name: `Turn on ${name}` });

describe("Settings › MCP servers", () => {
  it("lists every server once with its state, what it needs and a summary", async () => {
    const { client } = host([
      fixture("Docs", 1, { connection: { state: "connected" } }),
      fixture("Search", 2, {
        connection: { state: "failed", reason: "Could not connect: fetch failed" },
      }),
      fixture("Tickets", 3, {
        connection: {
          state: "needs-sign-in",
          reason: "The sign-in expired. Sign in again.",
          transport: "streamable-http",
        },
      }),
      fixture("Local", 4, { plugin: false }),
    ]);
    page(client);
    const rows = within(await on()).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("switch").getAttribute("aria-label"))).toEqual([
      "Turn on Tickets",
      "Turn on Search",
      "Turn on Docs",
    ]);
    expect(rows[0]).toHaveTextContent("Needs sign-in");
    expect(rows[0]).toHaveTextContent("Hosted · Added by you");
    expect(rows[0]).toHaveTextContent("The sign-in expired. Sign in again.");
    expect(rows[1]).toHaveTextContent("Not connecting");
    expect(rows[1]).toHaveTextContent("Could not connect: fetch failed");
    expect(rows[2]).toHaveTextContent("Connected");
    expect(await off()).toHaveTextContent("Runs on this computer · Added by you");
    expect(await power("Local")).not.toBeChecked();
    expect(screen.getByText("1 connected, 1 needs sign-in, 1 not connecting, 1 off")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("starts nothing and changes nothing while it is only read", async () => {
    const { client, calls, spies } = host([fixture("Docs", 1)], { found: FOUND });
    page(client, { ownProviders: ["claude"] });
    await on();
    await screen.findByRole("list", { name: /^Servers found on/ });
    expect(calls).toEqual([]);
    expect(spies.applyDiscoveredTooling).not.toHaveBeenCalled();
    expect(spies.reconnectMcpServer).not.toHaveBeenCalled();
    expect(spies.mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("turns a server off with the one lifecycle command, keeping its trust", async () => {
    const user = userEvent.setup();
    const { client, calls } = host([fixture("Docs", 1), fixture("Search", 2)]);
    page(client);
    expect(
      await screen.findByText(
        /Turning a server off stops it and takes its tools from every thread\. Its settings, sign-in and approvals stay\.$/,
      ),
    ).toBeVisible();
    await user.click(await power("Docs"));
    await waitFor(async () => expect(await power("Docs")).not.toBeChecked());
    expect(calls).toEqual([
      expect.objectContaining({
        kind: "set-plugin-desired",
        extensionId: extensionIdOf(1),
        desired: false,
      }),
    ]);
    expect(within(await off()).getByRole("switch", { name: "Turn on Docs" })).toHaveFocus();
    expect(await power("Search")).toBeChecked();
  });

  it("asks for trust, naming what runs, before an untrusted server is turned on", async () => {
    const user = userEvent.setup();
    const { client, calls } = host([
      fixture("Docs", 1, {
        trusted: false,
        plugin: false,
        component: false,
        connection: { summary: "npx -y docs-mcp" },
      }),
    ]);
    page(client);
    await user.click(await power("Docs"));
    const question = await screen.findByRole("dialog", { name: "Trust Docs?" });
    expect(question).toHaveTextContent("npx -y docs-mcp");
    expect(calls).toEqual([]);
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(calls).toEqual([]);
    await user.click(await power("Docs"));
    await user.click(await screen.findByRole("button", { name: "Trust and turn on" }));
    await waitFor(async () => expect(await power("Docs")).toBeChecked());
    expect(calls.map((command) => command.kind)).toEqual([
      "set-source-trust",
      "set-component-desired",
      "set-plugin-desired",
    ]);
  });

  it("says a refusal at the server's own row and leaves its switch as it was", async () => {
    const user = userEvent.setup();
    const { client } = host([fixture("Docs", 1), fixture("Search", 2)], {
      overrides: {
        execute: async () =>
          ({
            kind: "extension-command-failed",
            failure: { category: "conflict", message: "It changed in another window." },
          }) as never,
      },
    });
    page(client);
    await user.click(await power("Docs"));
    const [docs, search] = within(await on()).getAllByRole("listitem");
    await waitFor(() => expect(docs).toHaveTextContent("It changed in another window."));
    expect(search).not.toHaveTextContent("It changed in another window.");
    expect(await power("Docs")).toBeChecked();
  });

  it("reconnects from the row, and signs in from its details", async () => {
    const user = userEvent.setup();
    const { client, spies } = host(
      [
        fixture("Search", 2, {
          connection: {
            state: "failed",
            reason: "Could not connect: fetch failed",
            transport: "streamable-http",
          },
        }),
        fixture("Tickets", 3, {
          connection: { state: "needs-sign-in", transport: "streamable-http" },
        }),
      ],
      {
        overrides: {
          mcpServerSignIn: vi.fn(async (request: { readonly kind: string }) =>
            request.kind === "status"
              ? { kind: "signed-out" }
              : { kind: "signed-in", issuer: "auth.example" },
          ) as never,
        },
      },
    );
    page(client);
    await user.click(await screen.findByRole("button", { name: "Reconnect Search" }));
    expect(spies.reconnectMcpServer).toHaveBeenCalledWith({
      extensionId: extensionIdOf(2),
      componentId: "server",
    });
    const signIn = await screen.findByRole("button", { name: "Sign in to Tickets" });
    await waitFor(() => expect(signIn).toBeEnabled());
    await user.click(signIn);
    await waitFor(() =>
      expect(client.mcpServerSignIn).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "begin" }),
      ),
    );
  });

  it("tries a server that did not start again from its row, without removing it", async () => {
    const user = userEvent.setup();
    const { client, calls, spies } = host([
      fixture("Files", 5, {
        failedStart: "ended",
        connection: { state: "failed", reason: "It stopped by itself." },
      }),
    ]);
    page(client);
    const row = await on();
    expect(row).toHaveTextContent("It stopped by itself.");
    expect(await power("Files")).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Try again with Files" }));
    expect(spies.reconnectMcpServer).toHaveBeenCalledWith({
      extensionId: extensionIdOf(5),
      componentId: "server",
    });
    expect(calls).toEqual([]);
  });

  it("says how a thread gets a server and offers it in every new thread from its details", async () => {
    const user = userEvent.setup();
    const { client, spies } = host([fixture("Docs", 1), fixture("Local", 4, { plugin: false })]);
    page(client);
    expect(
      await screen.findByText(
        /when you name it with @, use it in the thread's Project or offer it in every new thread\./,
      ),
    ).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Docs" }));
    const mark = () => screen.getByRole("switch", { name: "Offer in every new thread" });
    expect(mark()).not.toBeChecked();
    await user.click(mark());
    await waitFor(() => expect(mark()).toBeChecked());
    expect(spies.connectorAccess).toHaveBeenCalledWith({
      kind: "set-new-thread-offer",
      extensionId: extensionIdOf(1),
      componentId: "server",
      offered: true,
    });
    // Another command's answer names no marks, and the switch still stands.
    await user.click(await power("Local"));
    await waitFor(async () => expect(await power("Local")).toBeChecked());
    expect(mark()).toBeChecked();
  });

  it("shows a device that may only read whether every new thread gets a server", async () => {
    const user = userEvent.setup();
    const { client } = host([fixture("Docs", 1)], { mayChange: false });
    page(client);
    await user.click(await screen.findByRole("button", { name: "Docs" }));
    expect(screen.getByRole("switch", { name: "Offer in every new thread" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(
      screen.getByText("Only the computer's own window or a device you paired can change this."),
    ).toBeVisible();
  });

  it("opens a server's details with its tools, its command, trust and removal", async () => {
    const user = userEvent.setup();
    const onOpenToolApprovals = vi.fn();
    const { client, calls } = host([
      fixture("Docs", 1, {
        connection: { state: "connected", summary: "npx -y docs-mcp", tools: ["find", "read"] },
      }),
    ]);
    page(client, { onOpenToolApprovals });
    const row = within(await on()).getAllByRole("listitem")[0] as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Docs" }));
    expect(row).toHaveTextContent("npx -y docs-mcp");
    expect(row).toHaveTextContent("find, read");
    await user.click(within(row).getByRole("button", { name: "Remembered tool approvals" }));
    expect(onOpenToolApprovals).toHaveBeenCalledOnce();
    expect(within(row).getByRole("button", { name: "Revoke trust in Docs" })).toBeEnabled();
    await user.click(within(row).getByRole("button", { name: "Remove Docs" }));
    const question = await screen.findByRole("dialog", { name: "Remove Docs?" });
    await user.click(within(question).getByRole("button", { name: "Remove server" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        kind: "uninstall-package",
        extensionId: extensionIdOf(1),
        packageId: packageIdOf(1),
      }),
    );
    expect(await screen.findByText("No MCP servers in Octant yet.")).toBeVisible();
    // Removing it also ended its Project choices, so they are read again.
    await waitFor(() => expect(client.projectPins).toHaveBeenCalledTimes(2));
  });

  it("offers 3-way Project overrides from server details on current hosts and falls back on older hosts without overrides", async () => {
    const user = userEvent.setup();
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const extId = extensionIdOf(1);

    // 1. Older host without `overrides`: Only with @ is disabled with explanation; Default / Always offer use legacy `set`.
    const legacyListing = { projects: [{ projectId, name: "Studio", type: "code" }], pins: [] };
    const legacyProjectPins = vi
      .fn()
      .mockResolvedValueOnce(legacyListing)
      .mockResolvedValue({ ...legacyListing, pins: [{ projectId, extensionId: extId }] });
    const first = page(
      host([fixture("Docs", 1)], { overrides: { projectPins: legacyProjectPins } }).client,
    );
    await user.click(await screen.findByRole("button", { name: "Docs" }));
    await user.click(await screen.findByText("Use in a Project"));
    const legacyGroup = await screen.findByRole("group", { name: "Use in Studio" });
    expect(within(legacyGroup).getByRole("button", { name: "Default" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(legacyGroup).getByRole("button", { name: "Only with @" })).toBeDisabled();
    expect(screen.getByText(/Only with @ requires a newer version of Octant/i)).toBeVisible();
    await user.click(within(legacyGroup).getByRole("button", { name: "Always offer" }));
    await waitFor(() =>
      expect(legacyProjectPins).toHaveBeenLastCalledWith({
        kind: "set",
        projectId,
        extensionId: extId,
        pinned: true,
      }),
    );
    first.unmount();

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
    page(host([fixture("Docs", 1)], { overrides: { projectPins: modernProjectPins } }).client);
    await user.click(await screen.findByRole("button", { name: "Docs" }));
    const offerSwitch = await screen.findByText("Offer in every new thread");
    const useInProject = screen.getByText("Use in a Project");
    expect(
      Boolean(offerSwitch.compareDocumentPosition(useInProject) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    await user.click(useInProject);
    const modernGroup = await screen.findByRole("group", { name: "Use in Studio" });
    const defaultBtn = within(modernGroup).getByRole("button", { name: "Default" });
    const alwaysBtn = within(modernGroup).getByRole("button", { name: "Always offer" });
    const onlyAtBtn = within(modernGroup).getByRole("button", { name: "Only with @" });
    expect(defaultBtn).toHaveAttribute("aria-pressed", "true");
    expect(onlyAtBtn).not.toBeDisabled();

    await user.click(alwaysBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "pin",
      }),
    );
    await user.click(onlyAtBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "suppress",
      }),
    );
    await user.click(defaultBtn);
    await waitFor(() =>
      expect(modernProjectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "inherit",
      }),
    );
  });

  it("passes 3-way Project overrides into Connector settings… opened from a connector row", async () => {
    const user = userEvent.setup();
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const extId = extensionIdOf(1);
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
        overrides: [{ projectId, extensionId: extId, mode: "suppress" }],
      });
    const { client } = host([fixture("Linear", 1, { slug: connectorPackageName("linear") })], {
      overrides: { projectPins },
    });
    page(client);
    await user.click(await screen.findByRole("button", { name: "Linear" }));
    await user.click(await screen.findByRole("button", { name: "Connector settings…" }));
    const dialog = await screen.findByRole("dialog", { name: "Linear" });
    await within(dialog).findByRole("switch", { name: "Offer in every new thread" });
    await user.click(within(dialog).getByText("Use in a Project"));
    const group = await within(dialog).findByRole("group", { name: "Use in Studio" });
    await user.click(within(group).getByRole("button", { name: "Only with @" }));
    await waitFor(() =>
      expect(projectPins).toHaveBeenLastCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: extId,
        mode: "suppress",
      }),
    );
  });

  it("says one thing while nothing is installed, with the way to add a server beside it", async () => {
    page(host([]).client);
    expect(await screen.findByText("No MCP servers in Octant yet.")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Add MCP server…" })).toHaveLength(1);
    expect(screen.queryByText(/^0/)).toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("copies a found server only after showing what it runs", async () => {
    const user = userEvent.setup();
    const { client, spies } = host([], { found: FOUND });
    page(client);
    const list = await screen.findByRole("list", { name: "Servers found on this computer" });
    const [docs, remote] = within(list).getAllByRole("listitem") as [HTMLElement, HTMLElement];
    expect(docs).toHaveTextContent("Runs on this computer · Gemini CLI");
    expect(remote).toHaveTextContent("Hosted · Gemini CLI, Grok Build");
    // Octant does not copy a placeholder, so the switch is held with the reason beside it.
    expect(within(remote).getByRole("switch")).toHaveAttribute("aria-disabled", "true");
    expect(remote).toHaveTextContent("Uses API_HOST in its command or address");
    expect(screen.getByRole("list", { name: "Left out" })).toHaveTextContent("legacy (Gemini CLI)");
    await user.click(within(docs).getByRole("switch"));
    const question = await screen.findByRole("dialog", { name: "Turn on docs?" });
    expect(question).toHaveTextContent("npx -y docs-mcp");
    expect(question).toHaveTextContent("DOCS_TOKEN goes to the credential store");
    expect(spies.applyDiscoveredTooling).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Turn on" }));
    await waitFor(async () => expect(await power("docs")).toBeChecked());
    expect(spies.applyDiscoveredTooling).toHaveBeenCalledWith({
      kind: "add-server",
      id: "gemini-00000000000000000000000000000001",
    });
    // The choice was off and nobody ticked it.
    expect(spies.connectorAccess).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "set-new-thread-offer" }),
    );
  });

  it("offers a found server in every new thread when the person ticks it while turning it on", async () => {
    const user = userEvent.setup();
    const { client, spies } = host([], { found: FOUND });
    page(client);
    const list = await screen.findByRole("list", { name: "Servers found on this computer" });
    await user.click(within(list).getAllByRole("switch")[0]!);
    const question = await screen.findByRole("dialog", { name: "Turn on docs?" });
    const choice = within(question).getByRole("checkbox", { name: "Offer in every new thread" });
    expect(choice).not.toBeChecked();
    await user.click(choice);
    await user.click(within(question).getByRole("button", { name: "Turn on" }));
    await waitFor(() =>
      expect(spies.connectorAccess).toHaveBeenCalledWith({
        kind: "set-new-thread-offer",
        extensionId: extensionIdOf(90),
        componentId: "server",
        offered: true,
      }),
    );
  });

  it("turns a program's own server off for Octant only", async () => {
    const user = userEvent.setup();
    const found = {
      ...NOTHING_FOUND,
      servers: [{ ...FOUND.servers[0], origin: "claude-code", secretNames: [] }],
    } as DiscoveredAgentToolingListing;
    const change = vi.fn(async (command: { readonly off?: boolean }) => ({
      kind: "blocked-tools-settings" as const,
      settings: {
        version: 2,
        tools: [],
        serversOff: command.off === true ? [{ provider: "claude", serverName: "docs" }] : [],
      },
    }));
    const blockedTools = {
      settings: async () => ({ version: 1, tools: [], serversOff: [] }),
      change,
    } as unknown as BlockedToolsClient;
    const onOpenClaudeAndCodex = vi.fn();
    page(host([], { found }).client, {
      blockedTools,
      ownProviders: ["claude"],
      onOpenClaudeAndCodex,
    });
    expect(await screen.findByRole("heading", { name: "Started by Claude Code" })).toBeVisible();
    expect(screen.queryByRole("list", { name: /^Servers found on/ })).toBeNull();
    await waitFor(async () => expect(await power("docs")).toBeEnabled());
    await user.click(await power("docs"));
    await waitFor(async () => expect(await power("docs")).not.toBeChecked());
    expect(change).toHaveBeenCalledWith({
      kind: "set-provider-server-off",
      provider: "claude",
      serverName: "docs",
      off: true,
      expectedVersion: 1,
    });
    await user.click(screen.getByRole("button", { name: "Open Claude and Codex" }));
    expect(onOpenClaudeAndCodex).toHaveBeenCalledOnce();
  });

  it("says at a program's own server why it could not be added, and stops offering it once it is", async () => {
    const user = userEvent.setup();
    const servers = [{ ...FOUND.servers[0], origin: "claude-code", secretNames: [] }];
    const { client, spies } = host([], {
      found: { ...NOTHING_FOUND, servers } as DiscoveredAgentToolingListing,
    });
    vi.mocked(spies.applyDiscoveredTooling).mockImplementationOnce(
      async () =>
        ({
          kind: "extension-command-failed",
          failure: { message: "A server with this name is already added." },
        }) as never,
    );
    page(client, { ownProviders: ["claude"] });
    const list = await screen.findByRole("list", { name: "Servers these programs start" });
    await user.click(within(list).getByRole("button", { name: /docs/ }));
    const add = async () => {
      await user.click(within(list).getByRole("button", { name: "Add docs to Octant" }));
      const question = await screen.findByRole("dialog", { name: "Turn on docs?" });
      await user.click(within(question).getByRole("button", { name: "Turn on" }));
    };
    expect(list).toHaveTextContent("Only Claude Code can use it now.");
    await add();
    expect(
      await within(list).findByText("A server with this name is already added."),
    ).toBeVisible();
    await add();
    await within(list).findByText(
      "Octant has this server too, so every agent can use it from there.",
    );
    expect(within(list).queryByRole("button", { name: "Add docs to Octant" })).toBeNull();
  });

  it("names a program's file it could not read, and marks the group only while there is one", async () => {
    const { container, unmount } = page(host([]).client);
    await screen.findByText("No MCP servers in Octant yet.");
    expect(container.querySelector("[data-setting-id='discovered-mcp-servers']")).toBeNull();
    unmount();
    const again = page(
      host([], {
        found: { ...NOTHING_FOUND, unread: [{ origin: "codex", file: "~/.codex/config.toml" }] },
      }).client,
    );
    expect(await screen.findByRole("list", { name: "Left out" })).toHaveTextContent(
      "Octant could not read Codex's file ~/.codex/config.toml, so the servers in it are not listed.",
    );
    expect(
      again.container.querySelector("[data-setting-id='discovered-mcp-servers']"),
    ).not.toBeNull();
  });

  it("shows a device that may only read the states, and why there are no switches", async () => {
    const { client, spies } = host(
      [fixture("Search", 2, { connection: { state: "failed", reason: "It stopped." } })],
      { mayChange: false, found: FOUND },
    );
    page(client);
    expect(await on()).toHaveTextContent("It stopped.");
    expect(
      screen.getByText(
        "You can see these servers here. To change them, use the Octant window on the computer that runs them.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /Reconnect|Add MCP server/ })).toBeNull();
    expect(spies.listDiscoveredTooling).not.toHaveBeenCalled();
    expect(spies.mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("narrows a long list by name", async () => {
    const user = userEvent.setup();
    page(
      host(Array.from({ length: 12 }, (_, index) => fixture(`Server ${index + 10}`, index + 1)))
        .client,
    );
    await user.type(await screen.findByLabelText("Filter MCP servers"), "server 17");
    expect(within(await on()).getAllByRole("listitem")).toHaveLength(1);
    await user.type(screen.getByLabelText("Filter MCP servers"), "x");
    expect(screen.getByText("No servers match this filter.")).toBeVisible();
  });

  it("says so when the host cannot be read, and tries again", async () => {
    const user = userEvent.setup();
    const { client } = host([fixture("Docs", 1)]);
    const read = client.snapshot;
    const snapshot = vi.fn().mockRejectedValueOnce(new Error("gone")).mockImplementation(read);
    page({ ...client, snapshot });
    expect(
      await screen.findByText("MCP servers could not be read from this computer."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await on()).toBeVisible();
  });

  it("names the computer the host reports, not the window's", async () => {
    render(
      <HostPlatformContext.Provider value="darwin">
        <McpServersSettings client={host([], { found: FOUND }).client} />
      </HostPlatformContext.Provider>,
    );
    expect(await screen.findByRole("heading", { name: "Found on this Mac" })).toBeVisible();
  });

  it("hides names, commands and reasons under display masking, and still acts on the right server", async () => {
    const user = userEvent.setup();
    const { client, spies } = host(
      [
        fixture("private.outpost", 1),
        fixture("east.outpost", 2, {
          connection: { state: "failed", reason: "Check north.outpost.", summary: "run outpost" },
        }),
      ],
      { found: FOUND },
    );
    const mounted = render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <McpServersSettings client={client} />
      </SettingsDisplayMaskContext>,
    );
    await screen.findByRole("list", { name: /^Servers found on/ });
    for (const toggle of screen.getAllByRole("button", { expanded: false })) {
      await user.click(toggle);
    }
    expect(mounted.container.innerHTML).not.toMatch(
      /outpost|docs|npx|mcp\.example|DOCS_TOKEN|API_HOST|MCP_TOKEN|legacy/i,
    );
    await user.click(screen.getByRole("button", { name: /^Try again with Server/ }));
    expect(spies.reconnectMcpServer).toHaveBeenCalledWith({
      extensionId: extensionIdOf(2),
      componentId: "server",
    });
  });
});
