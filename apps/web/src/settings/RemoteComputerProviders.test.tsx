import { decodeHostId, LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  decodeShellSettingsReplacement,
  decodeProviderInstance,
  decodeProviderInstanceId,
} from "@octant/contracts";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { defaultShellSettings } from "@octant/domain";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { connectStack } from "../connect/connectHub.test-support";
import { readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import {
  HostNetworkNameContext,
  HostPlatformContext,
  useHostNetworkName,
  useHostPlatform,
} from "../platform";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ProviderSettingsView } from "../providers/ProviderSettingsView";
import { providerSettingsViewProps } from "../providers/providerSettingsViewProps";
import { ProviderComputerPicker } from "./ProviderComputerPicker";
import { RemoteComputerProviderScope } from "./RemoteComputerProviders";
import { SecretStoresClientContext, useSecretStoresClient } from "./SecretStoresClientContext";
import { SettingsView } from "../shell/SettingsView";

const DEVBOX_ID = decodeHostId("70000000-0000-4000-8000-000000000001");
const OTHER_ID = decodeHostId("70000000-0000-4000-8000-000000000002");
const CLAUDE_ID = decodeProviderInstanceId("70000000-0000-4000-8000-000000000010");
const NOW = "2026-12-16T12:00:00.000Z";

function remoteClaudeInstance() {
  return decodeProviderInstance({
    id: CLAUDE_ID,
    driverKind: "claude",
    displayName: "Devbox Claude",
    configuration: {
      kind: "claude-agent-sdk",
      binaryPath: "/usr/local/bin/claude",
      authentication: "api-key",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

describe("ProviderComputerPicker", () => {
  it("renders nothing when no paired remote computer exists", () => {
    const { container } = render(
      <ProviderComputerPicker
        localLabel="This Mac"
        onSelect={vi.fn()}
        remoteSlots={[]}
        selectedHostId={String(LOCAL_HOST_ID)}
        selectedRemote={undefined}
        settingId="providers-computer"
        subject="providers"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the computer picker when at least one remote computer is paired", () => {
    const slot: FederatedHostTransportSlot = {
      hostId: DEVBOX_ID,
      kind: "remote",
      displayName: "devbox01",
      state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
    };
    render(
      <ProviderComputerPicker
        localLabel="This Mac"
        onSelect={vi.fn()}
        remoteSlots={[slot]}
        selectedHostId={String(LOCAL_HOST_ID)}
        selectedRemote={undefined}
        settingId="providers-computer"
        subject="providers"
      />,
    );
    expect(screen.getByRole("combobox", { name: "Computer" })).toBeInTheDocument();
  });
});

describe("RemoteComputerProviderScope", () => {
  it("keeps provider controls hidden and avoids provider calls for offline or non-Full pairings", async () => {
    const offlineSlot: FederatedHostTransportSlot = {
      hostId: DEVBOX_ID,
      kind: "remote",
      displayName: "devbox01",
      state: { kind: "unavailable", reason: "offline" },
    };
    const renderChildren = vi.fn(() => <div>Should not render</div>);
    const { rerender } = render(
      <RemoteComputerProviderScope externalUrlHost={undefined} slot={offlineSlot}>
        {renderChildren}
      </RemoteComputerProviderScope>,
    );
    expect(screen.getByText("devbox01 is offline")).toBeInTheDocument();
    expect(renderChildren).not.toHaveBeenCalled();

    const sent: URL[] = [];
    const restrictedBridge = await readyPairedBridge(sent, {
      actsAsHostPerson: false,
      accessLevel: "read-only",
    });
    try {
      rerender(
        <RemoteComputerProviderScope
          externalUrlHost={undefined}
          slot={{
            hostId: DEVBOX_ID,
            kind: "remote",
            displayName: "devbox01",
            state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
            bridge: restrictedBridge,
          }}
        >
          {renderChildren}
        </RemoteComputerProviderScope>,
      );
      expect(await screen.findByText("Full access required on devbox01")).toBeInTheDocument();
      expect(renderChildren).not.toHaveBeenCalled();
      expect(sent.some((url) => url.pathname.startsWith("/api/providers"))).toBe(false);
    } finally {
      restrictedBridge.disconnect();
    }
  });

  it("updates access while a paired computer stays connected", async () => {
    let full = true;
    const bridge = await readyPairedBridge([], {
      actsAsHostPerson: true,
      accessLevel: "full",
      wrapFetch: (send) => async (input, init) => {
        const response = await send(input, init);
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        if (full || path !== "/api/remote/auth/device") return response;
        return Response.json({
          ...(await response.json()),
          actsAsHostPerson: false,
          accessLevel: "read-only",
        });
      },
      handleProductRequest: ({ path }) =>
        path === "/api/providers/bootstrap"
          ? Response.json({
              instances: [],
              defaults: { permissionPersistence: "current-session", version: 1 },
              observedStates: [],
            })
          : undefined,
    });
    try {
      render(
        <RemoteComputerProviderScope
          externalUrlHost={undefined}
          slot={{
            hostId: DEVBOX_ID,
            kind: "remote",
            displayName: "devbox01",
            state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
            bridge,
          }}
        >
          {() => <div>Remote controls</div>}
        </RemoteComputerProviderScope>,
      );
      expect(await screen.findByText("Remote controls")).toBeVisible();
      full = false;
      fireEvent(window, new Event("online"));
      expect(await screen.findByText("Full access required on devbox01")).toBeVisible();
      expect(screen.queryByText("Remote controls")).toBeNull();
      full = true;
      fireEvent(window, new Event("online"));
      expect(await screen.findByText("Remote controls")).toBeVisible();
    } finally {
      bridge.disconnect();
    }
  });

  it("clears local host contexts and routes provider credentials, API key pool, and commands to the remote computer", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent, {
      actsAsHostPerson: true,
      accessLevel: "full",
      handleProductRequest: ({ path }) => {
        if (path === "/api/providers/bootstrap") {
          return Response.json({
            instances: [remoteClaudeInstance()],
            defaults: { permissionPersistence: "current-session", version: 1 },
            observedStates: [],
          });
        }
        if (path === "/api/providers/credentials/status") {
          return Response.json({ status: "stored" });
        }
        if (path === "/api/providers/credentials/keys/list") {
          return Response.json({ keys: [{ id: "k1", label: "Devbox key", active: true }] });
        }
        return undefined;
      },
    });
    const localListKeys = vi.fn(async () => [
      { id: "local", label: "Local Mac key", active: true },
    ]);
    const localManagedTools = vi.fn(async () => ({ tools: [] }));
    const openBrowserExternal = vi.fn(async () => undefined);
    const previous = (window as { octantHost?: unknown }).octantHost;
    Object.defineProperty(window, "octantHost", {
      configurable: true,
      writable: true,
      value: {
        listProviderApiKeys: localListKeys,
        providerCredentialStatus: vi.fn(async () => "stored"),
        getManagedToolsStatus: localManagedTools,
        checkManagedToolUpdates: vi.fn(async () => ({ tools: [] })),
        openBrowserExternal,
      },
    });
    const observedContexts: {
      secretStores?: unknown;
      platform?: unknown;
      networkName?: unknown;
    } = {};

    function ContextProbe() {
      observedContexts.secretStores = useSecretStoresClient();
      observedContexts.platform = useHostPlatform();
      observedContexts.networkName = useHostNetworkName();
      return null;
    }

    try {
      const slot: FederatedHostTransportSlot = {
        hostId: DEVBOX_ID,
        kind: "remote",
        displayName: "devbox01",
        state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
        bridge,
      };
      const fakeSecretStores = { status: vi.fn() } as unknown as SecretStoresClient;
      render(
        <SecretStoresClientContext.Provider value={fakeSecretStores}>
          <HostPlatformContext.Provider value="darwin">
            <HostNetworkNameContext.Provider value="local-mac">
              <RemoteComputerProviderScope externalUrlHost={{ openBrowserExternal }} slot={slot}>
                {(remote) => (
                  <>
                    <ContextProbe />
                    <ProviderSettingsView
                      {...providerSettingsViewProps(
                        remote.providerController,
                        remote.keyHost,
                        remote.externalUrlHost,
                      )}
                      discovery={null}
                      onProviderOAuth={remote.providerOAuth}
                      showManagedOpenCodeUpdate={false}
                    />
                  </>
                )}
              </RemoteComputerProviderScope>
            </HostNetworkNameContext.Provider>
          </HostPlatformContext.Provider>
        </SecretStoresClientContext.Provider>,
      );

      expect(await screen.findByText("Devbox Claude")).toBeInTheDocument();
      expect(observedContexts.secretStores).toBeUndefined();
      expect(observedContexts.platform).toBeUndefined();
      expect(observedContexts.networkName).toBeUndefined();
      expect(localListKeys).not.toHaveBeenCalled();
      expect(localManagedTools).not.toHaveBeenCalled();

      // Open the provider row and ensure the API key pool calls the remote computer, not the local desktop bridge.
      screen.getByRole("button", { name: /Devbox Claude/i }).click();
      expect(await screen.findByText("Devbox key")).toBeInTheDocument();
      expect(screen.queryByText("Local Mac key")).not.toBeInTheDocument();
      expect(localListKeys).not.toHaveBeenCalled();
      expect(sent.map((url) => url.pathname)).toContain("/api/providers/credentials/keys/list");
      expect(screen.queryByText(/OpenCode update/i)).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "octantHost", {
        configurable: true,
        writable: true,
        value: previous,
      });
      bridge.disconnect();
    }
  });

  it("does not reuse a previous computer's Full standing while checking a newly selected computer", async () => {
    const firstSent: URL[] = [];
    const firstBridge = await readyPairedBridge(firstSent, {
      actsAsHostPerson: true,
      accessLevel: "full",
    });
    const secondSent: URL[] = [];
    const secondBridge = await readyPairedBridge(secondSent, {
      actsAsHostPerson: false,
      accessLevel: "read-only",
    });
    const mountedHosts: string[] = [];
    try {
      const firstSlot: FederatedHostTransportSlot = {
        hostId: DEVBOX_ID,
        kind: "remote",
        displayName: "devbox01",
        state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
        bridge: firstBridge,
      };
      const secondSlot: FederatedHostTransportSlot = {
        hostId: OTHER_ID,
        kind: "remote",
        displayName: "devbox02",
        state: { kind: "ready", hostId: String(OTHER_ID), displayName: "devbox02" },
        bridge: secondBridge,
      };
      const renderFor = (slot: FederatedHostTransportSlot) => (
        <RemoteComputerProviderScope externalUrlHost={undefined} slot={slot}>
          {() => {
            mountedHosts.push(slot.displayName);
            return <div>Ready {slot.displayName}</div>;
          }}
        </RemoteComputerProviderScope>
      );
      const { rerender } = render(renderFor(firstSlot));
      expect(await screen.findByText("Ready devbox01")).toBeInTheDocument();

      rerender(renderFor(secondSlot));
      await waitFor(() =>
        expect(screen.getByText("Full access required on devbox02")).toBeInTheDocument(),
      );
      expect(mountedHosts).not.toContain("devbox02");
      expect(secondSent.some((url) => url.pathname.startsWith("/api/providers"))).toBe(false);
    } finally {
      firstBridge.disconnect();
      secondBridge.disconnect();
    }
  });
});

describe("SettingsView provider computer switching", () => {
  it("keeps the same masked computer in the picker, page title and reconnect action after a reorder", async () => {
    const user = userEvent.setup();
    const bridge = await readyPairedBridge([]);
    const reconnect = vi.fn();
    const local: FederatedHostTransportSlot = {
      kind: "local",
      hostId: LOCAL_HOST_ID,
      displayName: "Linden",
      state: { kind: "local-ready" },
    };
    const first: FederatedHostTransportSlot = {
      kind: "remote",
      hostId: DEVBOX_ID,
      displayName: "Birch",
      state: { kind: "connecting", hostId: String(DEVBOX_ID), displayName: "Birch" },
    };
    const second: FederatedHostTransportSlot = {
      kind: "remote",
      hostId: OTHER_ID,
      displayName: "Chestnut",
      state: { kind: "unavailable", reason: "offline" },
      bridge: { ...bridge, reconnect },
    };
    const { transports } = connectStack();
    const pane = (enabled: boolean, slots: readonly FederatedHostTransportSlot[]) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <SettingsView
          hostFederationTransports={{ ...transports, list: () => [local, ...slots] }}
          initialDeepLink={{ section: "providers" }}
          nativeBoundsAvailable
          onResetLayout={vi.fn()}
          onResetNativeBounds={vi.fn()}
          onSearchChange={vi.fn()}
          onSettingsChange={vi.fn()}
          search=""
          settings={defaultShellSettings()}
          sidebarVibrancySupported
        />
      </SettingsDisplayMaskContext>
    );
    try {
      const view = render(pane(false, [first, second]));
      const picker = screen.getByRole("combobox", { name: "Computer" });
      expect(picker).toHaveTextContent("Linden");
      await user.click(picker);
      expect(await screen.findByRole("option", { name: "Chestnut (offline)" })).toBeVisible();
      view.rerender(pane(true, [first, second]));
      const names = /Linden|Birch|Chestnut|Hazel/;
      expect(document.body.innerHTML).not.toMatch(names);
      expect(screen.getByRole("option", { name: "Computer 1 (connecting)" })).toBeVisible();
      await user.click(screen.getByRole("option", { name: "Computer 2 (offline)" }));
      expect(await screen.findByText("Computer 2 is offline")).toBeVisible();
      expect(
        screen.getByText("The AI services on Computer 2, and the models each offers."),
      ).toBeVisible();
      expect(screen.getByText("Viewing and changing providers on Computer 2.")).toBeVisible();
      const renamed = { ...second, displayName: "Hazel" };
      view.rerender(pane(true, [renamed, first]));
      expect(picker).toHaveTextContent("Computer 2 (offline)");
      expect(document.body.innerHTML).not.toMatch(names);
      await user.click(screen.getByRole("button", { name: "Reconnect" }));
      expect(reconnect).toHaveBeenCalledTimes(1);
      view.rerender(pane(false, [renamed, first]));
      expect(
        screen.getByText("The AI services on Hazel, and the models each offers."),
      ).toBeVisible();
      expect(screen.getByText("Hazel is offline")).toBeVisible();
    } finally {
      bridge.disconnect();
    }
  });

  it("keeps paired changes separate when opening the local Navigator avatar", async () => {
    const user = userEvent.setup();
    const sent: URL[] = [];
    const localChange = vi.fn();
    const agentWrites: unknown[] = [];
    let remoteSettings: ReturnType<typeof defaultShellSettings> = {
      ...defaultShellSettings(),
      providerSelfUpdate: true,
      disabledUsageHistoryDrivers: ["codex", "claude"],
      threadSettleRules: { whenPullRequestMerges: false },
    };
    let version = 12;
    const bridge = await readyPairedBridge(sent, {
      actsAsHostPerson: true,
      accessLevel: "full",
      handleProductRequest: ({ path, method, body }) => {
        if (path === "/api/shell/settings") {
          if (method === "POST") {
            const next = decodeShellSettingsReplacement(body);
            if (next.expectedVersion !== version) return new Response(null, { status: 409 });
            remoteSettings = next.settings;
            version++;
            return Response.json({ kind: "settings-replaced", settings: remoteSettings, version });
          }
          return Response.json({ settings: remoteSettings, version });
        }
        if (path === "/api/agent-run-settings") {
          if (method === "PUT") agentWrites.push(body);
          return Response.json({
            settings: {
              creationPosture: method === "PUT" ? "automatic" : "off",
              version: 3,
              updatedAt: NOW,
            },
          });
        }
        if (path === "/api/native-harness/routing")
          return Response.json({
            settings: { configuration: { slots: [], jobSlots: [] }, version: 0 },
          });
        if (path === "/api/providers/bootstrap") {
          return Response.json({
            instances: [remoteClaudeInstance()],
            defaults: { permissionPersistence: "current-session", version: 1 },
            observedStates: [],
          });
        }
        if (path === "/api/providers/discovery/scan") {
          return Response.json({
            kind: "scan-completed",
            snapshot: { scannedAt: NOW, candidates: [] },
          });
        }
        if (path === "/api/providers/credentials/status") {
          return Response.json({ status: "missing" });
        }
        if (path === "/api/providers/credentials/keys/list") {
          return Response.json({ keys: [] });
        }
        return undefined;
      },
    });
    const remoteSlot: FederatedHostTransportSlot = {
      hostId: DEVBOX_ID,
      kind: "remote",
      displayName: "devbox01",
      state: { kind: "ready", hostId: String(DEVBOX_ID), displayName: "devbox01" },
      bridge,
    };
    const transports = {
      list: () => [
        {
          hostId: LOCAL_HOST_ID,
          kind: "local" as const,
          displayName: "This computer",
          state: { kind: "local-ready" as const },
        },
        remoteSlot,
      ],
      get: (id: unknown) => (String(id) === String(DEVBOX_ID) ? remoteSlot : undefined),
      subscribe: () => () => undefined,
    } as unknown as HostFederationTransports;

    try {
      const pane = (fromAvatar = false) => (
        <SettingsView
          hostFederationTransports={transports}
          initialDeepLink={{ section: "providers" }}
          pendingDeepLink={
            fromAvatar ? { section: "navigator", setting: "navigator-avatar" } : undefined
          }
          nativeBoundsAvailable
          onResetLayout={vi.fn()}
          onResetNativeBounds={vi.fn()}
          onSearchChange={vi.fn()}
          onSettingsChange={localChange}
          search=""
          settings={defaultShellSettings()}
          sidebarVibrancySupported
        />
      );
      const view = render(pane());

      const computer = screen.getByRole("combobox", { name: "Computer" });
      const localName = computer.textContent;
      await user.click(computer);
      await user.click(await screen.findByRole("option", { name: "devbox01" }));

      expect(await screen.findByText("Devbox Claude")).toBeInTheDocument();
      await user.click(screen.getByText("Advanced", { selector: ".setfold__title" }));
      const update = await screen.findByRole("switch", { name: "Let providers update themselves" });
      expect(update).toBeChecked();
      await user.click(update);
      await waitFor(() => expect(remoteSettings.providerSelfUpdate).toBe(false));
      await user.click(screen.getByText("Usage access"));
      const access = screen.getByRole("switch", { name: "Read Claude Code usage history" });
      expect(access).not.toBeChecked();
      await user.click(access);
      await waitFor(() => expect(remoteSettings.disabledUsageHistoryDrivers).toEqual(["codex"]));

      await user.click(screen.getByRole("button", { name: "Navigator & background tasks" }));
      await user.click(await screen.findByRole("button", { name: "Navigator avatar, Robot" }));
      await user.click(await screen.findByRole("option", { name: "Luna" }));
      await waitFor(() => expect(remoteSettings.navigatorAssistant.avatar).toBe("luna"));
      await user.click(await screen.findByRole("radio", { name: "Purple" }));
      await waitFor(() => expect(remoteSettings.navigatorAssistant.avatarColor).toBe("purple"));
      await user.click(screen.getByRole("button", { name: "Done" }));

      await user.click(screen.getByRole("button", { name: "Agents & limits" }));
      expect(await screen.findByText("Orchestration on devbox01.")).toBeInTheDocument();
      await waitFor(() =>
        expect(sent.map((url) => url.pathname)).toEqual(
          expect.arrayContaining(["/api/providers/discovery/scan", "/api/native-harness/routing"]),
        ),
      );
      // Coordinators and playbooks are set on the computer they run on.
      expect(screen.queryByRole("heading", { name: "Coordinators" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Coordinator playbooks" })).toBeNull();
      await user.click(await screen.findByRole("switch", { name: "Let threads start agents" }));
      await waitFor(() =>
        expect(agentWrites).toEqual([{ creationPosture: "automatic", expectedVersion: 3 }]),
      );
      expect(await screen.findByRole("heading", { name: "Stalled turns" })).toBeInTheDocument();
      await user.click(screen.getByRole("combobox", { name: "Stalled-turn limit" }));
      await user.click(await screen.findByRole("option", { name: "4 hr" }));
      await waitFor(() => expect(remoteSettings.stalledTurnLimitMinutes).toBe(240));

      await user.click(screen.getByRole("button", { name: "Threads" }));
      await user.click(screen.getByRole("button", { name: "Compaction" }));
      const compact = await screen.findByRole("switch", { name: "Background compaction" });
      const previous = remoteSettings.backgroundCompaction === true;
      await user.click(compact);
      await waitFor(() => expect(remoteSettings.backgroundCompaction).toBe(!previous));

      const beforeThreads = sent.length;
      await user.click(screen.getByRole("button", { name: "Threads" }));
      expect(await screen.findByText("Thread rules on devbox01.")).toBeVisible();
      const mergeRule = await screen.findByRole("switch", { name: "When its pull request merges" });
      expect(mergeRule).not.toBeChecked();
      expect(screen.queryByRole("switch", { name: "When you mark it Done" })).toBeNull();
      expect(
        screen.queryByRole("switch", { name: "When its agent reports it finished" }),
      ).toBeNull();
      expect(
        sent.slice(beforeThreads).some((url) => url.pathname.startsWith("/api/providers")),
      ).toBe(false);
      version++;
      await user.click(mergeRule);
      expect(await screen.findByText(/Settings changed on that computer/)).toBeVisible();
      expect(remoteSettings.threadSettleRules?.whenPullRequestMerges).toBe(false);
      await user.click(screen.getByRole("button", { name: "Reload settings" }));
      await user.click(await screen.findByRole("switch", { name: "When its pull request merges" }));
      await waitFor(() =>
        expect(remoteSettings.threadSettleRules?.whenPullRequestMerges).toBe(true),
      );
      expect(remoteSettings.providerSelfUpdate).toBe(false);
      expect(remoteSettings.navigatorAssistant).toMatchObject({
        avatar: "luna",
        avatarColor: "purple",
      });

      // Opening the face in the shell must bring us back to this computer.
      view.rerender(pane(true));
      expect(await screen.findByRole("button", { name: "Navigator avatar, Robot" })).toBeVisible();
      expect(screen.getByRole("combobox", { name: "Computer" }).textContent).toBe(localName);
      expect(localChange).not.toHaveBeenCalled();
    } finally {
      bridge.disconnect();
    }
  });
});
