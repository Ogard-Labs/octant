import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProviderInstanceId } from "@octant/contracts";
import type { ConnectorAccessRequest, ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { LibraryView, monogramFor } from "./LibraryView";
import { buildLibrary, type LibraryItem } from "./libraryModel";

const active = {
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
};
const snapshot = {
  sequence: 1,
  snapshotAt: "2026-11-02T00:00:00.000Z",
  collisions: [],
  packages: [
    {
      extensionId: "ext-1",
      packageId: "pkg-1",
      slug: "build-helper",
      displayName: "Build Helper",
      stateVersion: 3,
      version: "1.2.0",
      digest: "sha256:x",
      source: { kind: "catalog", catalogId: "octant", entryId: "b" },
      compatibility: { platforms: ["macos"], modes: ["code"], providerFamilies: [] },
      activation: active,
      components: [
        {
          component: {
            id: "c",
            kind: "mcp-server",
            displayName: "Server",
            declaredCapabilities: ["mcp", "shell"],
          },
          activation: active,
          effectiveState: { kind: "blocked", reason: "untrusted" },
        },
      ],
      diagnostics: [],
    },
  ],
} as never as ExtensionSnapshot;

const addUserMcpServer = vi.fn();
const connectClient = { addUserMcpServer, mcpServerSignIn: vi.fn() } as never;
beforeEach(() => {
  addUserMcpServer.mockReset();
  addUserMcpServer.mockResolvedValue({ kind: "extension-state-updated" });
});

function libraryProps(overrides: Partial<React.ComponentProps<typeof LibraryView>>) {
  return {
    items: buildLibrary({ snapshot }),
    disabled: false,
    onOpen: vi.fn(),
    onTrust: vi.fn(),
    onPluginDesired: vi.fn(),
    ...overrides,
  };
}

function renderLibrary(overrides: Partial<React.ComponentProps<typeof LibraryView>> = {}) {
  const props = libraryProps(overrides);
  render(<LibraryView {...props} />);
  return props;
}

function renderWithMask(
  overrides: Partial<React.ComponentProps<typeof LibraryView>>,
  enabled: boolean,
) {
  const props = libraryProps(overrides);
  const view = (masked: boolean) => (
    <SettingsDisplayMaskContext value={{ enabled: masked }}>
      <LibraryView {...props} />
    </SettingsDisplayMaskContext>
  );
  const { rerender } = render(view(enabled));
  return { ...props, setMask: (masked: boolean) => rerender(view(masked)) };
}

describe("the library view", () => {
  it("searches the displayed server number separately from the private query", async () => {
    const user = userEvent.setup();
    const { setMask } = renderWithMask(
      { items: buildLibrary({ snapshot, connectors: [] }) },
      false,
    );
    const search = screen.getByLabelText("Search connectors and MCP servers");
    await user.type(search, "Build Helper");
    setMask(true);
    expect(search).toHaveValue("");
    expect(document.body.innerHTML).not.toContain("Build Helper");
    await user.type(search, "Server 1");
    expect(screen.getByRole("button", { name: "Server 1" })).toBeVisible();
    setMask(false);
    expect(search).toHaveValue("Build Helper");
    expect(screen.getByRole("button", { name: "Build Helper" })).toBeVisible();
  });

  it("narrows the list from one Filter menu, which counts its choices and resets them", async () => {
    const user = userEvent.setup();
    renderLibrary({ items: buildLibrary({ snapshot }) });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("button", { name: "Build Helper" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Connectors? / }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Build Helper" })).toBeNull());

    await user.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    expect(await screen.findByRole("button", { name: "Build Helper" })).toBeVisible();
  });

  it("says what a connector is on its row, not that it comes from the list", () => {
    renderLibrary();
    const row = screen.getByRole("button", { name: "Notion" }).closest("article");
    const detail = row?.querySelector(".library__row-source");
    expect(detail?.textContent).not.toBe("");
    expect(detail).not.toHaveTextContent("Connector catalog");
  });

  it("keeps private MCP names and discovery commands out of rows, action labels and dialogs", async () => {
    const user = userEvent.setup();
    const items = buildLibrary({
      snapshot,
      connectors: [],
      discovered: {
        servers: [
          {
            id: "probe",
            origin: "codex",
            scope: "user",
            name: "Cedar",
            transport: "stdio",
            summary: "start-tool --profile Juniper",
            needsValues: [],
            unsupportedPlaceholders: [],
            secretNames: [],
            alsoFound: [],
          },
        ],
        plugins: [],
        notes: [],
      },
    });
    const { onOpen, setMask } = renderWithMask({ items }, true);
    expect(screen.getByRole("button", { name: "Server 1" })).toBeVisible();
    await user.click(screen.getByRole("heading", { name: "Found on this computer" }));
    await user.click(screen.getByRole("button", { name: "Review Server 2" }));
    expect(screen.getByRole("dialog", { name: "Server 2" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/Build Helper|Cedar|Juniper/);
    setMask(false);
    expect(screen.getByRole("dialog", { name: "Cedar" })).toHaveTextContent(
      "start-tool --profile Juniper",
    );
    setMask(true);
    await user.click(screen.getByRole("button", { name: "Open MCP servers" }));
    expect(onOpen).toHaveBeenCalledWith("installed", expect.objectContaining({ name: "Cedar" }));
  });

  it("masks a retained key and connection errors without changing the submitted secret", async () => {
    const user = userEvent.setup();
    const item = buildLibrary({ snapshot: undefined }).find(
      (entry) => entry.connectorAuth?.kind === "key",
    );
    if (item?.connectorAuth?.kind !== "key") throw new Error("Expected a key connector");
    const { setMask } = renderWithMask(
      { items: [item], initialDetailId: item.id, connectClient, localHost: true },
      false,
    );
    const input = screen.getByLabelText("Key");
    await user.type(input, "opaque-draft");
    setMask(true);
    expect(input).toHaveAttribute("readonly");
    expect(input).toHaveValue("••••");
    addUserMcpServer.mockRejectedValueOnce(new Error("Host Birch refused"));
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("••••");
    expect(document.body.innerHTML).not.toMatch(/opaque-draft|Birch/);
    expect(addUserMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        name: item.name,
        server: expect.objectContaining({
          url: item.address,
          headers: [expect.objectContaining({ value: expect.stringMatching(/opaque-draft$/) })],
        }),
      }),
    );
    setMask(false);
    expect(input).toHaveValue("opaque-draft");
    expect(screen.getByRole("alert")).toHaveTextContent("Host Birch refused");
  });

  it("keeps a reconnect refusal private and targets the original server", async () => {
    const user = userEvent.setup();
    const extensionId = "44000000-0000-4000-8000-000000000002";
    const componentId = "mcp-github";
    const item = installedConnector("github", extensionId, componentId);
    const reconnectMcpServer = vi.fn(
      async () =>
        ({
          kind: "refused",
          reason: "not-found",
          message: "Missing on Hazel",
        }) as const,
    );
    const { setMask } = renderWithMask(
      {
        items: [{ ...item, connection: { state: "failed" } }],
        initialDetailId: item.id,
        connectClient: {
          addUserMcpServer,
          mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" as const })),
          reconnectMcpServer,
        },
        localHost: true,
      },
      true,
    );
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(reconnectMcpServer).toHaveBeenCalledWith({ extensionId, componentId });
    expect(await screen.findByRole("alert")).toHaveTextContent("••••");
    setMask(false);
    expect(screen.getByRole("alert")).toHaveTextContent("Missing on Hazel");
  });

  it("saves agent access and a separate provider sharing choice from the service detail", async () => {
    const user = userEvent.setup();
    const available = buildLibrary({ snapshot: undefined }).find(
      (item) => item.connectorId === "github",
    );
    if (available === undefined) throw new Error("Expected GitHub in the catalog");
    const extensionId = "44000000-0000-4000-8000-000000000002";
    const componentId = "mcp-github";
    const binding = `sha256:${"a".repeat(64)}`;
    const item: LibraryItem = {
      ...available,
      id: `package:${extensionId}`,
      packageRef: { extensionId, stateVersion: 1, trusted: true, desired: true },
      mcpComponentId: componentId,
    };
    const providerId = decodeProviderInstanceId("44000000-0000-4000-8000-000000000003");
    const otherProviderId = decodeProviderInstanceId("44000000-0000-4000-8000-000000000004");
    const access = vi.fn(async (input: ConnectorAccessRequest) => ({
      kind: "access" as const,
      mode:
        input.kind === "read"
          ? ("ask" as const)
          : input.kind === "set"
            ? input.mode
            : ("allow" as const),
      revision:
        input.kind === "read" || input.kind === "set-new-thread-offer" ? 1 : input.revision + 1,
      binding,
      needsConfirmation: false,
      destinations: [
        {
          id: providerId,
          label: "Team provider",
          mode: input.kind === "set-provider-destination" ? input.mode : ("off" as const),
        },
        { id: otherProviderId, label: "Personal provider", mode: "off" as const },
      ],
    }));
    renderLibrary({
      items: [item],
      initialDetailId: item.id,
      connectClient: {
        addUserMcpServer,
        mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" as const })),
        connectorAccess: access,
      },
      localHost: true,
    });
    const region = within(screen.getByRole("region", { name: "Agent access" }));
    expect(await region.findByRole("button", { name: "Ask", pressed: true })).toBeEnabled();
    await user.click(region.getByRole("button", { name: "Allow" }));
    expect(await region.findByRole("button", { name: "Allow", pressed: true })).toBeEnabled();
    const destination = region.getByRole("combobox", {
      name: "Team provider earlier connector data",
    });
    await user.click(destination);
    await user.click(await screen.findByRole("option", { name: "Ask" }));
    expect(destination).toHaveTextContent("Ask");
    expect(
      region.getByRole("combobox", { name: "Personal provider earlier connector data" }),
    ).toHaveTextContent("Off");
    expect(access.mock.calls).toEqual([
      [{ kind: "read", extensionId, componentId }, expect.any(AbortSignal)],
      [{ kind: "set", extensionId, componentId, mode: "allow", revision: 1, binding }],
      [
        {
          kind: "set-provider-destination",
          extensionId,
          componentId,
          providerInstanceId: providerId,
          mode: "ask",
          revision: 2,
          binding,
        },
      ],
    ]);
  });

  function installedConnector(
    connectorId: string,
    extensionId: string,
    componentId: string,
  ): LibraryItem {
    const available = buildLibrary({ snapshot: undefined }).find(
      (item) => item.connectorId === connectorId,
    );
    if (available === undefined) throw new Error(`Expected ${connectorId} in the catalog`);
    return {
      ...available,
      id: `package:${extensionId}`,
      packageRef: { extensionId, stateVersion: 1, trusted: true, desired: true },
      mcpComponentId: componentId,
    };
  }

  it("offers a connector in every new thread from its detail, below Agent access", async () => {
    const user = userEvent.setup();
    const extensionId = "44000000-0000-4000-8000-000000000002";
    const componentId = "mcp-github";
    const item = installedConnector("github", extensionId, componentId);
    let offered = false;
    let mode: "allow" | "ask" | "off" = "ask";
    const access = vi.fn(async (input: ConnectorAccessRequest) => {
      if (input.kind === "set-new-thread-offer") offered = input.offered;
      if (input.kind === "set") mode = input.mode;
      return {
        kind: "access" as const,
        mode,
        revision: 1,
        needsConfirmation: false,
        offeredInNewThreads: offered,
      };
    });
    renderLibrary({
      items: [item],
      initialDetailId: item.id,
      connectClient: {
        addUserMcpServer,
        mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" as const })),
        connectorAccess: access,
      },
      localHost: true,
    });
    const region = within(screen.getByRole("region", { name: "Agent access" }));
    const offer = await region.findByRole("switch", { name: "Offer in every new thread" });
    expect(offer).not.toBeChecked();
    expect(
      region.getByText(
        "New threads start with this connector, without @. Running threads keep their tools. Agent access still applies.",
      ),
    ).toBeVisible();
    await user.click(offer);
    expect(access).toHaveBeenLastCalledWith({
      kind: "set-new-thread-offer",
      extensionId,
      componentId,
      offered: true,
    });
    expect(await region.findByRole("switch", { name: "Offer in every new thread" })).toBeChecked();
    await user.click(region.getByRole("button", { name: "Off" }));
    expect(await region.findByText("Agent access is Off, so it is not offered.")).toBeVisible();
  });

  it("shows the mark disabled on a device that cannot change it", async () => {
    const extensionId = "44000000-0000-4000-8000-000000000002";
    const item = installedConnector("github", extensionId, "mcp-github");
    renderLibrary({
      items: [item],
      initialDetailId: item.id,
      connectClient: { addUserMcpServer, mcpServerSignIn: vi.fn() } as never,
      newThreadOffers: [extensionId],
    });
    const offer = await screen.findByRole("switch", { name: "Offer in every new thread" });
    expect(offer).toBeChecked();
    expect(offer).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("Only the computer's own window or a device you paired can change this."),
    ).toBeVisible();
  });

  it("removes legacy Asana only on request and offers the v2 setup in the same detail", async () => {
    const user = userEvent.setup();
    const available = buildLibrary({ snapshot: undefined }).find(
      (item) => item.connectorId === "asana",
    );
    if (available === undefined) throw new Error("Expected catalog Asana");
    const legacy: LibraryItem = {
      ...available,
      id: "package:old-asana",
      packageRef: { extensionId: "old-asana", stateVersion: 1, trusted: true, desired: true },
      mcpComponentId: "asana",
      connection: {
        state: "blocked",
        catalogSetupChanged: true,
        reason: "Asana v2 requires a new app and account consent.",
      },
    };
    const onRemoveOldConnection = vi.fn(async () => true);
    const mcpServerSignIn = vi.fn();
    const props = {
      initialDetailId: legacy.id,
      connectClient: { addUserMcpServer, mcpServerSignIn } as never,
      localHost: true,
      disabled: false,
      onOpen: vi.fn(),
      onTrust: vi.fn(),
      onPluginDesired: vi.fn(),
      onRemoveOldConnection,
    };
    const { rerender } = render(<LibraryView {...props} items={[legacy]} />);
    const detail = within(screen.getByRole("dialog", { name: "Asana" }));
    expect(detail.getByText(/Asana v2 requires/)).toBeVisible();
    expect(mcpServerSignIn).not.toHaveBeenCalled();
    expect(onRemoveOldConnection).not.toHaveBeenCalled();
    await user.click(detail.getByRole("button", { name: "Remove old connection" }));
    expect(onRemoveOldConnection).toHaveBeenCalledWith(legacy);
    rerender(<LibraryView {...props} items={[available]} />);
    expect(
      within(screen.getByRole("dialog", { name: "Asana" })).getByRole("button", {
        name: "Connect",
      }),
    ).toBeEnabled();
    expect(addUserMcpServer).not.toHaveBeenCalled();
  });

  it("adds Paper through the local package route and keeps Desktop/file readiness unclaimed", async () => {
    const user = userEvent.setup();
    const addUserMcpServer = vi.fn(async () => ({ kind: "extension-state-updated", snapshot }));
    const mcpServerSignIn = vi.fn();
    renderLibrary({
      connectClient: { addUserMcpServer, mcpServerSignIn } as never,
      localHost: true,
    });
    await user.click(screen.getByRole("button", { name: "Set up… Paper" }));
    const dialog = screen.getByRole("dialog", { name: "Paper" });
    expect(within(dialog).getByText(/availability has not been checked/)).toBeTruthy();
    expect(within(dialog).getByText(/CLI is optional/)).toBeTruthy();
    expect(within(dialog).getByText(/If Desktop is closed or no file is open/)).toBeTruthy();
    expect(addUserMcpServer).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Add local server" }));
    expect(addUserMcpServer).toHaveBeenCalledWith({
      name: "Paper",
      localSetupId: "paper",
      server: { type: "streamable-http", url: "http://127.0.0.1:29979/mcp", headers: [] },
    });
    expect(mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("keeps Paper uninstalled with a retry action when the local add is unavailable", async () => {
    const user = userEvent.setup();
    const onConnected = vi.fn();
    const addUserMcpServer = vi.fn(async () => ({
      kind: "extension-command-failed",
      failure: { category: "unavailable", message: "Local server setup is unavailable." },
    }));
    renderLibrary({
      connectClient: { addUserMcpServer, mcpServerSignIn: vi.fn() } as never,
      localHost: true,
      onConnected,
    });
    await user.click(screen.getByRole("button", { name: "Set up… Paper" }));
    const dialog = screen.getByRole("dialog", { name: "Paper" });
    await user.click(within(dialog).getByRole("button", { name: "Add local server" }));
    expect(within(dialog).getByText("Local server setup is unavailable.")).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Add local server" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("keeps the Paper setup local to the host window", async () => {
    const user = userEvent.setup();
    renderLibrary({ connectClient, localHost: false });
    await user.click(screen.getByRole("button", { name: "Set up… Paper" }));
    const dialog = screen.getByRole("dialog", { name: "Paper" });
    expect(
      within(dialog).getByRole("button", { name: "Add local server" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(dialog).getByText(/Add the local server from the Octant window on that computer/),
    ).toBeTruthy();
  });

  it("leads with the hand-picked connectors, then installed items, then the catalog's categories", () => {
    renderLibrary({ connectClient, localHost: true });
    const lead = screen.getByRole("region", { name: "Featured" });
    expect(within(lead).getByRole("button", { name: "Doop" })).toBeTruthy();
    // The picks are there to be read: they and what is installed stand open.
    expect(lead.querySelector("details")).toHaveProperty("open", true);
    const groups = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
    expect(groups[0]).toMatch(/^Featured/);
    expect(groups[1]).toMatch(/^Installed/);
    expect(groups.some((title) => title.startsWith("Developer tools"))).toBe(true);
    // Nothing shows twice: a featured connector is not repeated under Popular.
    expect(screen.getAllByRole("button", { name: "Doop" })).toHaveLength(1);
    // Nor is the Popular category named on the featured rows that come from it.
    expect(within(lead).queryByText("Popular")).toBeNull();
  });

  it("gives a connector with no licensed logo a two-letter tile that tells its neighbours apart", async () => {
    const user = userEvent.setup();
    renderLibrary();
    // A long list shows its first few; the tiles below are in the rest.
    for (const more of screen.queryAllByRole("button", { name: /^Show all/ })) {
      await user.click(more);
    }
    // Context7 and Composio both begin "Co", so the tile is not unique.
    expect(screen.getAllByText("Co").length).toBeGreaterThan(0);
    expect(screen.getByText("De")).toBeTruthy();
    expect(monogramFor("Microsoft Learn")).toBe("Ml");
    expect(monogramFor("Stripe")).not.toBe(monogramFor("Sentry"));
    expect(monogramFor("Google Docs")).not.toBe(monogramFor("Doop"));
    expect(monogramFor("Google Slides")).not.toBe(monogramFor("Slack"));
  });

  it("puts the next step on a card that is not installed and keeps authority findable", () => {
    renderLibrary({ connectClient, localHost: true });
    expect(screen.getByRole("button", { name: "Connect… Linear" })).toBeTruthy();
    expect(screen.queryByText("Not installed")).toBeNull();
    expect(screen.getAllByText("Medium authority").length).toBeGreaterThan(0);
  });

  it("narrows by search and says plainly when nothing matches, with a way back", async () => {
    const user = userEvent.setup();
    renderLibrary();
    await user.type(screen.getByLabelText("Search connectors and MCP servers"), "zzzzqq");
    expect(screen.getByText(/^No tools match\./)).toHaveTextContent("No tools match. Clear search");
    expect(screen.queryByRole("heading", { name: "Nothing matches" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "Linear" })).toBeTruthy();
  });

  it("shows what an item can do and costs in authority, then trusts it on one click", async () => {
    const user = userEvent.setup();
    const props = renderLibrary();
    await user.click(screen.getByRole("button", { name: "Build Helper" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("What it can do")).toBeTruthy();
    expect(within(dialog).getByText(/Runs commands on this computer/)).toBeTruthy();
    expect(within(dialog).getByText("High")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Trust this source" }));
    expect(props.onTrust).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Build Helper" }),
      true,
    );
  });

  it("opens a connector's detail from its card and connects only on the confirming press there", async () => {
    const user = userEvent.setup();
    const onConnected = vi.fn();
    renderLibrary({ connectClient, localHost: true, onConnected });
    await user.click(screen.getByRole("button", { name: "Connect… Context7" }));
    expect(addUserMcpServer).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Sends your requests to/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));
    expect(addUserMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({ connectorId: "context7" }),
    );
    expect(onConnected).toHaveBeenCalled();
  });

  it("shows Composio's custody notice in the detail before the confirming Connect", async () => {
    const user = userEvent.setup();
    renderLibrary({ connectClient, localHost: true });
    for (const more of screen.queryAllByRole("button", { name: /^Show all/ })) {
      await user.click(more);
    }
    await user.click(screen.getByRole("button", { name: "Connect… Composio" }));
    expect(addUserMcpServer).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/third-party hosted service/)).toBeTruthy();
    expect(dialog).toHaveTextContent(/Document pane cannot open or save files through Composio/);
    expect(dialog).toHaveTextContent(/Google account, available tools or file permissions/);
    expect(within(dialog).getByRole("button", { name: "Connect" })).toBeTruthy();
  });

  it("keeps Composio sign-in separate from Google file access when managing a connection", async () => {
    const user = userEvent.setup();
    const extensionId = "44000000-0000-4000-8000-000000000002";
    const componentId = "mcp-composio";
    const item = installedConnector("composio", extensionId, componentId);
    const mcpServerSignIn = vi.fn(async ({ kind }: { kind: string }) =>
      kind === "sign-out"
        ? ({ kind: "signed-out" } as const)
        : ({ kind: "signed-in", issuer: "gateway.example" } as const),
    );
    renderLibrary({
      items: [item],
      initialDetailId: item.id,
      connectClient: { addUserMcpServer, mcpServerSignIn },
      localHost: true,
    });
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("Signed in through gateway.example")).toBeVisible();
    expect(
      dialog.getByText(/Document pane cannot open or save files through Composio/),
    ).toBeVisible();
    expect(dialog.getByText(/Disconnect linked accounts in Composio/)).toBeVisible();
    expect(mcpServerSignIn).toHaveBeenCalledExactlyOnceWith({
      kind: "status",
      extensionId,
      componentId,
    });
    await user.click(dialog.getByRole("button", { name: "Sign out" }));
    expect(await dialog.findByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(dialog.getByText(/third-party hosted service/)).toBeVisible();
    expect(dialog.getByText(/Google account, available tools or file permissions/)).toBeVisible();
    expect(mcpServerSignIn).toHaveBeenLastCalledWith({
      kind: "sign-out",
      extensionId,
      componentId,
    });
    expect(addUserMcpServer).not.toHaveBeenCalled();
  });

  it("takes a key in the detail before it connects a key connector", async () => {
    const user = userEvent.setup();
    const key = {
      id: "keyed",
      displayName: "Keyed",
      description: "A service that takes a key.",
      category: "business",
      url: "https://keyed.example/mcp",
      docs: "https://keyed.example/docs",
      auth: {
        kind: "key",
        header: "Authorization",
        prefix: "Bearer",
        keyPage: "https://keyed.example/keys",
      },
    } as const;
    renderLibrary({
      items: buildLibrary({ snapshot: undefined, connectors: [key] }),
      connectClient,
      localHost: true,
    });
    await user.click(screen.getByRole("button", { name: "Add key… Keyed" }));
    expect(addUserMcpServer).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByLabelText("Key");
    const submit = within(dialog).getByRole("button", { name: "Connect" });
    await user.click(submit);
    expect(within(dialog).getByRole("alert").textContent).toContain("Enter a key to connect.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(addUserMcpServer).not.toHaveBeenCalled();
    await user.type(input, "k-123");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await user.click(submit);
    expect(addUserMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        server: expect.objectContaining({
          headers: [{ name: "Authorization", value: "Bearer k-123", secret: true }],
        }),
      }),
    );
  });

  it("refuses to connect from a browser-hosted Settings and says why", async () => {
    const user = userEvent.setup();
    renderLibrary({ connectClient, localHost: false });
    await user.click(screen.getByRole("button", { name: "Connect… Linear" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Connect" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(within(dialog).getByText(/Connect from the Octant window/)).toBeTruthy();
    expect(addUserMcpServer).not.toHaveBeenCalled();
  });

  it("draws loading placeholders while loading", () => {
    renderLibrary({ loading: true });
    expect(screen.getByLabelText("Loading the library")).toBeTruthy();
  });

  describe("a long list", () => {
    const make = (name: string, state: LibraryItem["state"]): LibraryItem => ({
      id: `package:${name}`,
      kind: "mcp-server",
      name,
      summary: `${name} does one thing.`,
      source: "Installed",
      provider: "Every provider",
      providers: ["Every provider"],
      featured: false,
      state,
      stateLabel: {
        available: "Not connected",
        "needs-trust": "Needs trust",
        off: "Off",
        on: "On",
        blocked: "Blocked",
      }[state],
      steps: { install: "done", trust: "todo", enable: "todo" },
      abilities: ["Reads files"],
      authority: { level: "low", lines: ["Reads files"] },
      handoff: "installed",
    });
    const many = (prefix: string, count: number, state: LibraryItem["state"]) =>
      Array.from({ length: count }, (_, n) =>
        make(`${prefix} ${String(n + 1).padStart(2, "0")}`, state),
      );

    it("shows each row's state on its line and keeps the description in the detail", async () => {
      const user = userEvent.setup();
      renderLibrary({ items: [...many("Quiet", 2, "off"), ...many("Waiting", 1, "needs-trust")] });
      const row = screen.getByRole("button", { name: "Quiet 01" }).closest("article");
      if (row === null) throw new Error("expected a row");
      expect(within(row).getByText("Off")).toBeVisible();
      expect(screen.queryByText("Quiet 01 does one thing.")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Quiet 01" }));
      expect(
        within(screen.getByRole("dialog", { name: "Quiet 01" })).getByText(
          "Quiet 01 does one thing.",
        ),
      ).toBeVisible();
    });

    it("lists what awaits a decision first and draws every installed item", () => {
      renderLibrary({ items: [...many("Quiet", 14, "off"), ...many("Waiting", 3, "needs-trust")] });
      const list = screen.getByRole("list", { name: "Installed" });
      const names = within(list)
        .getAllByRole("button", { name: /^(Waiting|Quiet)/ })
        .map((button) => button.textContent);
      expect(names).toHaveLength(17);
      expect(names.slice(0, 3)).toEqual(["Waiting 01", "Waiting 02", "Waiting 03"]);
      expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    });

    it("draws every installed item that is switched on, however many there are", () => {
      renderLibrary({ items: many("Active", 12, "on") });
      const list = screen.getByRole("list", { name: "Installed" });
      expect(within(list).getAllByRole("button", { name: /^Active/ })).toHaveLength(12);
      expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    });

    it("caps only what is not installed, and keeps the installed rows beside it", async () => {
      const user = userEvent.setup();
      renderLibrary({ items: [...many("Catalog", 14, "available"), ...many("Active", 2, "on")] });
      const catalog = screen.getByRole("list", { name: "More" });
      expect(within(catalog).getAllByRole("button", { name: /^Catalog/ })).toHaveLength(8);
      expect(
        within(screen.getByRole("list", { name: "Installed" })).getAllByRole("button"),
      ).toHaveLength(2);
      await user.click(screen.getByRole("button", { name: "Show all 14" }));
      expect(within(catalog).getAllByRole("button", { name: /^Catalog/ })).toHaveLength(14);
    });

    it("draws a short list in full without a Show all", () => {
      renderLibrary({ items: many("Catalog", 5, "available") });
      expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    });
  });

  it("renders the shared 3-way Use in a Project control directly below Offer in every new thread on installed Connector detail", async () => {
    const user = userEvent.setup();
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const extId = "15000000-0000-4000-8000-000000000099";
    const onSetProjectOffer = vi.fn(async () => undefined);
    const linearItem: LibraryItem = {
      id: `package:${extId}`,
      kind: "connector",
      connectorId: "linear",
      name: "Linear",
      summary: "Track Linear issues.",
      source: "Installed",
      provider: "Every provider",
      providers: ["Every provider"],
      featured: false,
      state: "on",
      stateLabel: "On",
      steps: { install: "done", trust: "done", enable: "done" },
      abilities: ["Reads issues"],
      authority: { level: "medium", lines: ["Reads and updates issues"] },
      handoff: "installed",
      packageRef: {
        extensionId: extId,
        stateVersion: 1,
        trusted: true,
        desired: true,
      },
      mcpComponentId: "linear-mcp",
    };

    renderLibrary({
      items: [linearItem],
      localHost: true,
      newThreadOffers: [extId],
      projectPins: {
        projects: [{ projectId: projectId as never, name: "Studio", type: "code" }],
        pins: [],
        overrides: [
          { projectId: projectId as never, extensionId: extId as never, mode: "suppress" },
        ],
      },
      onSetProjectOffer,
      connectClient: {
        addUserMcpServer: vi.fn(),
        mcpServerSignIn: vi.fn(async () => ({ kind: "not-applicable" as const })),
        connectorAccess: vi.fn(async () => ({
          kind: "access" as const,
          mode: "ask" as const,
          revision: 1,
          offeredInNewThreads: true,
          needsConfirmation: false,
        })),
      },
    });

    await user.click(screen.getByRole("button", { name: "Linear" }));
    const dialog = screen.getByRole("dialog", { name: "Linear" });
    await within(dialog).findByRole("switch", { name: "Offer in every new thread" });

    const useInProject = within(dialog).getByText("Use in a Project");
    const offerSwitch = within(dialog).getByText("Offer in every new thread");
    expect(
      Boolean(offerSwitch.compareDocumentPosition(useInProject) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    await user.click(useInProject);
    const group = within(dialog).getByRole("group", { name: "Use in Studio" });
    expect(within(group).getByRole("button", { name: "Only with @" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(group).getByRole("button", { name: "Always offer" }));
    expect(onSetProjectOffer).toHaveBeenCalledWith(extId, projectId, "pin");
  });
});
