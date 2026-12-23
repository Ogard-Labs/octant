import { ExtensionClientFailure } from "@octant/client-runtime/extension-client";
import { connectorById, connectorPackageName } from "@octant/domain";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ConnectorOnOtherComputers } from "./ConnectorOnOtherComputers";

// Each linked computer is a fake extension client that records what reached it,
// so a test can say which computer a request went to and which it never touched.
interface FakeClientOptions {
  readonly onMissingRoute?: () => void;
}
const fakes = vi.hoisted(() => ({
  build: new Map<unknown, (options: FakeClientOptions) => unknown>(),
  built: [] as Array<{ readonly bridge: unknown; readonly acts: boolean }>,
}));
vi.mock("../remote/remoteProductClients", () => ({
  createRemoteExtensionClient: (
    bridge: unknown,
    standing: { actsAsHostPerson: boolean },
    options: FakeClientOptions = {},
  ) => {
    fakes.built.push({ bridge, acts: standing.actsAsHostPerson });
    const build = fakes.build.get(bridge);
    if (build === undefined) throw new Error("No fake client for this bridge");
    return build(options);
  },
}));

function catalogEntry(id: string) {
  const entry = connectorById(id);
  if (entry === undefined) throw new Error(`Expected ${id} in the catalog`);
  return entry;
}
const linear = catalogEntry("linear");

const EXTENSION_ID = "44000000-0000-4000-8000-000000000002";
const COMPONENT_ID = "mcp-linear";
const ATTEMPT_ID = "55000000-0000-4000-8000-000000000001";

const activation = {
  installed: true,
  trusted: true,
  pluginDesired: true,
  componentDesired: true,
  compatible: true,
  policyAllowed: true,
  quarantined: false,
  draining: false,
  broken: false,
  unavailable: false,
  interrupted: false,
  waiting: false,
};

function snapshotWith(hasLinear: boolean) {
  return {
    sequence: 1,
    snapshotAt: "2026-12-14T00:00:00.000Z",
    collisions: [],
    packages: hasLinear
      ? [
          {
            extensionId: EXTENSION_ID,
            packageId: "pkg-linear",
            slug: connectorPackageName("linear"),
            displayName: "Linear",
            addedInSettings: true,
            stateVersion: 2,
            version: "1.0.0",
            digest: "sha256:x",
            source: { kind: "user-added" },
            compatibility: { platforms: ["macos"], modes: ["code"], providerFamilies: [] },
            activation,
            components: [
              {
                component: {
                  id: COMPONENT_ID,
                  kind: "mcp-server",
                  displayName: "Linear",
                  declaredCapabilities: ["mcp"],
                },
                activation,
                effectiveState: { kind: "effective" },
              },
            ],
            diagnostics: [],
          },
        ]
      : [],
  };
}

interface ComputerOptions {
  readonly name: string;
  readonly hostId: string;
  readonly acts?: boolean;
  readonly hasLinear?: boolean;
  readonly signIn?: "needs-sign-in" | "connected";
  readonly snapshotStatus?: number;
  readonly signInView?: unknown;
  readonly state?: { readonly kind: string };
  /** The computer's gateway has no Connect route: it answers 404. */
  readonly addMissing?: boolean;
  /** The computer does not answer the standing read. */
  readonly standingStatus?: number;
}

function computer(options: ComputerOptions) {
  const calls: string[] = [];
  let missingRoute: (() => void) | undefined;
  let hasLinear = options.hasLinear === true;
  let signIn = options.signIn ?? "connected";
  const client = {
    snapshot: vi.fn(async () => {
      calls.push("snapshot");
      if (options.snapshotStatus !== undefined)
        throw new ExtensionClientFailure("invalid", "Extension request failed.", 404);
      return snapshotWith(hasLinear);
    }),
    mcpServerConnections: vi.fn(async () => {
      calls.push("connections");
      return {
        servers: hasLinear
          ? [
              {
                extensionId: EXTENSION_ID,
                packageId: "pkg-linear",
                componentId: COMPONENT_ID,
                packageName: connectorPackageName("linear"),
                serverName: "Linear",
                transport: "streamable-http",
                state: signIn,
              },
            ]
          : [],
      };
    }),
    addUserMcpServer: vi.fn(async (request: { readonly connectorId?: string }) => {
      calls.push(`add:${request.connectorId}`);
      if (options.addMissing === true) {
        missingRoute?.();
        throw new ExtensionClientFailure("invalid", "Extension request failed.", 404);
      }
      hasLinear = true;
      signIn = "needs-sign-in";
      return {
        kind: "extension-state-updated" as const,
        addedPackage: { extensionId: EXTENSION_ID, componentId: COMPONENT_ID },
      };
    }),
    mcpServerSignIn: vi.fn(async (request: { readonly kind: string }) => {
      calls.push(`sign-in:${request.kind}`);
      if (request.kind === "begin") {
        return {
          kind: "awaiting-device-code" as const,
          attemptId: ATTEMPT_ID,
          issuerHost: "linear.app",
          verificationUri: "https://linear.app/device",
          userCode: "ABCD-1234",
          expiresAt: "2026-12-14T01:00:00.000Z",
        };
      }
      return options.signInView ?? { kind: "signed-out" as const };
    }),
    relayMcpServerSignIn: vi.fn(async (request: { readonly callbackUrl: string }) => {
      calls.push(`relay:${request.callbackUrl}`);
      signIn = "connected";
      return { kind: "signed-in" as const, issuer: "linear.app" };
    }),
  };
  const connection = {
    session: () => ({}),
    authenticatedFetch: vi.fn(async () =>
      options.standingStatus !== undefined
        ? new Response("", { status: options.standingStatus })
        : Response.json({
            deviceId: "11111111-1111-4111-8111-111111111111",
            deviceLabel: "MacBook Pro",
            origin: "https://octant.example",
            credentialGeneration: 1,
            createdAt: "2026-11-24T20:00:00.000Z",
            expiresAt: "2026-12-24T20:00:00.000Z",
            lastSeenAt: "2026-11-24T20:00:00.000Z",
            state: "active",
            actsAsHostPerson: options.acts !== false,
          }),
    ),
  };
  const bridge = { connection: () => connection, subscribe: () => () => undefined };
  fakes.build.set(bridge, (clientOptions) => {
    missingRoute = clientOptions.onMissingRoute;
    return client;
  });
  const slot = {
    hostId: options.hostId,
    kind: "remote",
    displayName: options.name,
    state: options.state ?? { kind: "ready", hostId: options.hostId, displayName: options.name },
    bridge,
  };
  return { slot, client, calls };
}

function transportsOf(...slots: ReadonlyArray<unknown>) {
  return {
    list: () => slots,
    subscribe: () => () => undefined,
  } as never;
}

const STUDIO = "11111111-aaaa-4aaa-8aaa-111111111111";
const MINI = "22222222-bbbb-4bbb-8bbb-222222222222";

/** Transports whose computers can change while the section is open. */
function liveTransports(initial: ReadonlyArray<unknown>) {
  let slots = initial;
  const listeners = new Set<() => void>();
  return {
    transports: {
      list: () => slots,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as never,
    replace(next: ReadonlyArray<unknown>) {
      slots = next;
      for (const listener of listeners) listener();
    },
  };
}

function renderSection(...slots: ReadonlyArray<unknown>) {
  return render(<ConnectorOnOtherComputers entry={linear} transports={transportsOf(...slots)} />);
}

beforeEach(() => {
  fakes.build.clear();
  fakes.built.length = 0;
});

describe("connecting a connector on the person's other computers", () => {
  it("names the same computer in rows and actions after reordering, including during sign-in", async () => {
    const user = userEvent.setup();
    const studio = computer({
      name: "PrivateStudio",
      hostId: STUDIO,
      hasLinear: true,
      signIn: "needs-sign-in",
    });
    const mini = computer({ name: "desk.outpost", hostId: MINI });
    const live = liveTransports([studio.slot, mini.slot]);
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ConnectorOnOtherComputers entry={linear} transports={live.transports} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(true));
    const studioRow = await screen.findByRole("listitem", { name: "Linear on Computer 1" });
    expect(
      await screen.findByRole("button", { name: "Connect Linear on Computer 2" }),
    ).toBeVisible();
    act(() => live.replace([mini.slot, studio.slot]));
    await user.click(
      await within(studioRow).findByRole("button", { name: "Finish Linear sign-in on Computer 1" }),
    );
    expect(await within(studioRow).findByRole("code")).toHaveTextContent("••••");
    expect(mounted.container.innerHTML).not.toMatch(/PrivateStudio|outpost|linear\.app|ABCD-1234/);
    expect(mini.client.mcpServerSignIn).not.toHaveBeenCalled();
    mounted.rerender(pane(false));
    expect(studioRow).toHaveAccessibleName("Linear on PrivateStudio");
    expect(within(studioRow).getByRole("code")).toHaveTextContent("ABCD-1234");
    expect(studio.calls.filter((call) => call === "sign-in:begin")).toHaveLength(1);
  });

  it("keeps a connector key draft out of the markup and uses it only on the selected computer", async () => {
    const user = userEvent.setup();
    const mini = computer({ name: "desk.outpost", hostId: MINI });
    const transports = transportsOf(mini.slot);
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ConnectorOnOtherComputers entry={catalogEntry("github")} transports={transports} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(false));
    const key = await screen.findByLabelText("Key for desk.outpost");
    await user.type(key, "private-draft");
    mounted.rerender(pane(true));
    expect(screen.getByLabelText("Key for Computer 1")).toHaveValue("••••");
    expect(key).toHaveAttribute("readonly");
    expect(mounted.container.innerHTML).not.toMatch(/outpost|private-draft/);
    mini.client.addUserMcpServer.mockRejectedValueOnce(
      new Error("Account on desk.outpost declined."),
    );
    await user.click(screen.getByRole("button", { name: "Connect GitHub on Computer 1" }));
    expect(await screen.findByRole("alert")).not.toHaveTextContent("outpost");
    expect(mini.client.addUserMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        server: expect.objectContaining({
          headers: [{ name: "Authorization", value: "Bearer private-draft", secret: true }],
        }),
      }),
    );
    mounted.rerender(pane(false));
    expect(key).toHaveValue("private-draft");
    expect(screen.getByRole("alert")).toHaveTextContent("Account on desk.outpost declined.");
  });

  it("lists each linked computer with its own connector state", async () => {
    const studio = computer({
      name: "Studio",
      hostId: STUDIO,
      hasLinear: true,
      signIn: "needs-sign-in",
    });
    const mini = computer({ name: "Mini", hostId: MINI });
    renderSection(studio.slot, mini.slot);

    const studioRow = await screen.findByRole("listitem", { name: "Linear on Studio" });
    const miniRow = screen.getByRole("listitem", { name: "Linear on Mini" });
    expect(await within(studioRow).findByText("Needs sign-in")).toBeVisible();
    expect(
      within(studioRow).getByRole("button", { name: "Finish Linear sign-in on Studio" }),
    ).toBeVisible();
    expect(await within(miniRow).findByText("Not added")).toBeVisible();
    expect(within(miniRow).getByRole("button", { name: "Connect Linear on Mini" })).toBeVisible();
    expect(studio.calls).toEqual(["snapshot", "connections"]);
    expect(mini.calls).toEqual(["snapshot", "connections"]);
    expect(fakes.built.map((entry) => entry.acts)).toEqual([true, true]);
  });

  it("adds the connector on the chosen computer only when Connect there is pressed", async () => {
    const user = userEvent.setup();
    const studio = computer({ name: "Studio", hostId: STUDIO, hasLinear: true });
    const mini = computer({ name: "Mini", hostId: MINI });
    renderSection(studio.slot, mini.slot);

    await user.click(await screen.findByRole("button", { name: "Connect Linear on Mini" }));

    await waitFor(() => expect(mini.calls).toContain("add:linear"));
    expect(mini.client.addUserMcpServer).toHaveBeenCalledTimes(1);
    expect(studio.calls.some((call) => call.startsWith("add:"))).toBe(false);
    expect(studio.calls.some((call) => call.startsWith("sign-in:"))).toBe(false);
    // Only the two linked computers' own clients exist; nothing local took part.
    expect(fakes.built).toHaveLength(2);
    const miniRow = screen.getByRole("listitem", { name: "Linear on Mini" });
    expect(await within(miniRow).findByText("ABCD-1234")).toBeVisible();
    expect(mini.calls).toContain("sign-in:begin");
  });

  it("sends the callback only to the computer whose sign-in is being finished", async () => {
    const user = userEvent.setup();
    const attempt = {
      kind: "awaiting-consent" as const,
      attemptId: ATTEMPT_ID,
      flow: "relay" as const,
      relayable: true,
      authorizationUrl: "https://linear.app/oauth/authorize?x=1",
      expiresAt: "2026-12-14T01:00:00.000Z",
    };
    const studio = computer({
      name: "Studio",
      hostId: STUDIO,
      hasLinear: true,
      signIn: "needs-sign-in",
      signInView: attempt,
    });
    const mini = computer({
      name: "Mini",
      hostId: MINI,
      hasLinear: true,
      signIn: "needs-sign-in",
      signInView: attempt,
    });
    renderSection(studio.slot, mini.slot);

    const studioRow = await screen.findByRole("listitem", { name: "Linear on Studio" });
    await user.click(
      await within(studioRow).findByRole("button", { name: "Finish Linear sign-in on Studio" }),
    );
    await user.type(
      await within(studioRow).findByLabelText("Callback address"),
      "http://127.0.0.1:1234/oauth/callback?code=abc",
    );
    await user.click(within(studioRow).getByRole("button", { name: "Finish sign-in" }));

    await waitFor(() =>
      expect(studio.client.relayMcpServerSignIn).toHaveBeenCalledWith({
        attemptId: ATTEMPT_ID,
        callbackUrl: "http://127.0.0.1:1234/oauth/callback?code=abc",
      }),
    );
    expect(mini.client.relayMcpServerSignIn).not.toHaveBeenCalled();
    expect(mini.calls.some((call) => call.startsWith("sign-in:"))).toBe(false);
  });

  it("shows state but no Connect there to a view-only session", async () => {
    const studio = computer({ name: "Studio", hostId: STUDIO, acts: false, hasLinear: true });
    renderSection(studio.slot);

    const row = await screen.findByRole("listitem", { name: "Linear on Studio" });
    expect(await within(row).findByText("Added")).toBeVisible();
    expect(
      within(row).getByText("View only. Connect it from Studio's own Octant window."),
    ).toBeVisible();
    expect(within(row).queryByRole("button")).toBeNull();
    expect(studio.calls).toEqual(["snapshot"]);
    expect(studio.client.mcpServerConnections).not.toHaveBeenCalled();
    expect(studio.client.addUserMcpServer).not.toHaveBeenCalled();
    expect(studio.client.mcpServerSignIn).not.toHaveBeenCalled();
  });

  it("asks to update Octant on a computer that lacks the route or speaks another version", async () => {
    const studio = computer({ name: "Studio", hostId: STUDIO, snapshotStatus: 404 });
    const mini = computer({
      name: "Mini",
      hostId: MINI,
      state: { kind: "incompatible" },
    });
    renderSection(studio.slot, mini.slot);

    expect(await screen.findByText("Update Octant on Studio to connect it there.")).toBeVisible();
    expect(screen.getByText("Update Octant on Mini to connect it there.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Connect Linear/ })).toBeNull();
    expect(mini.calls).toEqual([]);
  });

  it("says a computer that is not connected cannot be reached", async () => {
    const studio = computer({ name: "Studio", hostId: STUDIO, state: { kind: "reconnecting" } });
    renderSection(studio.slot);

    expect(
      await screen.findByText("Can't reach Studio. Check that it's on and on the same network."),
    ).toBeVisible();
    expect(studio.calls).toEqual([]);
  });

  it("asks to update Octant when Connect there finds no such route on that computer", async () => {
    const user = userEvent.setup();
    const mini = computer({ name: "Mini", hostId: MINI, addMissing: true });
    renderSection(mini.slot);

    await user.click(await screen.findByRole("button", { name: "Connect Linear on Mini" }));

    expect(await screen.findByText("Update Octant on Mini to connect it there.")).toBeVisible();
    expect(screen.queryByText("Extension request failed.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect Linear on Mini" })).toBeNull();
  });

  it("says a computer that does not answer for this window cannot be reached, not that it is view only", async () => {
    const studio = computer({
      name: "Studio",
      hostId: STUDIO,
      hasLinear: true,
      standingStatus: 503,
    });
    renderSection(studio.slot);

    expect(
      await screen.findByText("Can't reach Studio. Check that it's on and on the same network."),
    ).toBeVisible();
    expect(screen.queryByText(/View only/)).toBeNull();
    expect(studio.calls).toEqual([]);
  });

  it("keeps one computer's sign-in in place while another computer reconnects", async () => {
    const user = userEvent.setup();
    const studio = computer({
      name: "Studio",
      hostId: STUDIO,
      hasLinear: true,
      signIn: "needs-sign-in",
    });
    const mini = computer({ name: "Mini", hostId: MINI });
    const live = liveTransports([studio.slot, mini.slot]);
    render(<ConnectorOnOtherComputers entry={linear} transports={live.transports} />);

    const studioRow = await screen.findByRole("listitem", { name: "Linear on Studio" });
    await user.click(
      await within(studioRow).findByRole("button", { name: "Finish Linear sign-in on Studio" }),
    );
    expect(await within(studioRow).findByText("ABCD-1234")).toBeVisible();

    act(() => live.replace([studio.slot, { ...mini.slot, state: { kind: "reconnecting" } }]));

    expect(
      await screen.findByText("Can't reach Mini. Check that it's on and on the same network."),
    ).toBeVisible();
    expect(within(studioRow).getByText("ABCD-1234")).toBeVisible();
    expect(studio.calls.filter((call) => call === "sign-in:begin")).toHaveLength(1);
    expect(studio.calls.filter((call) => call === "snapshot")).toHaveLength(1);
  });

  it("shows nothing when no other computer is linked", () => {
    const { container } = renderSection({
      hostId: "00000000-0000-4000-8000-000000000000",
      kind: "local",
      displayName: "This computer",
      state: { kind: "local-ready" },
    });
    expect(container).toBeEmptyDOMElement();
  });
});
