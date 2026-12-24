import { decodeHostId, LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProviderInstance, decodeProviderInstanceId } from "@octant/contracts";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { defaultShellSettings } from "@octant/domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import {
  HostNetworkNameContext,
  HostPlatformContext,
  useHostNetworkName,
  useHostPlatform,
} from "../platform";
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
  it("switches Providers & Models to a paired computer, hides local-only sections, and keeps the selection across Model jobs", async () => {
    const user = userEvent.setup();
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
      render(
        <SettingsView
          hostFederationTransports={transports}
          initialDeepLink={{ section: "providers" }}
          nativeBoundsAvailable
          onResetLayout={vi.fn()}
          onResetNativeBounds={vi.fn()}
          onSearchChange={vi.fn()}
          onSettingsChange={vi.fn()}
          search=""
          settings={defaultShellSettings()}
          sidebarVibrancySupported
        />,
      );

      await user.click(screen.getByRole("combobox", { name: "Computer" }));
      await user.click(await screen.findByRole("option", { name: "devbox01" }));

      expect(await screen.findByText("Devbox Claude")).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Stalled turns" })).not.toBeInTheDocument();
      // Its channels are its own to change: the section says where, and holds no switch.
      expect(
        screen.queryByRole("switch", { name: "Let providers send their own telemetry" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("switch", { name: "Let providers update themselves" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText("Changed on devbox01, which keeps its own sign-ins and API keys."),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Model jobs" }));
      expect(await screen.findByText("Model jobs on devbox01.")).toBeInTheDocument();
      expect(
        screen.getByText(/Model roles, Navigator models, and automatic model calls are changed on/),
      ).toBeInTheDocument();
      expect(sent.map((url) => url.pathname)).toContain("/api/providers/discovery/scan");
    } finally {
      bridge.disconnect();
    }
  });
});
