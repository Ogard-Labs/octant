import {
  askRemoteSessionStanding,
  listRemoteShellSurfacesByAvailability,
  type RemoteConnection,
  type RemoteSessionBridge,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import type { FederatedHostTransportSlot } from "@octant/client-runtime/host-federation-transports";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { HostNetworkNameContext, HostPlatformContext } from "../platform";
import { ProviderComputerNameContext } from "../providers/AccountSignIn";
import type { ProviderKeyHost } from "../providers/providerKeyHost";
import type {
  ProviderOAuthCommand,
  ProviderOAuthCommandResult,
} from "../providers/ProviderOAuthSignIn";
import {
  useDiscoveryController,
  type DiscoveryController,
} from "../providers/useDiscoveryController";
import { useProviderController, type ProviderController } from "../providers/useProviderController";
import {
  createRemoteDiscoveryClient,
  createRemoteProviderClient,
  createRemoteProviderCloudSessionClient,
  createRemoteProviderCredentialClient,
  createRemoteProviderDeviceSignIn,
  createRemoteProviderOAuth,
  remoteProductPort,
  type RemoteProductPort,
} from "../remote/remoteProductClients";
import type { ProviderDeviceSignInBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { createCodeClient, type CodeClient } from "@octant/client-runtime/code-client";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { BenchmarkAdviceContext } from "../usage/benchmarks/BenchmarkAdviceContext";
import { SecretStoresClientContext } from "./SecretStoresClientContext";

export interface RemoteProviderControllers {
  readonly port: RemoteProductPort;
  readonly code: CodeClient;
  readonly providerController: ProviderController;
  readonly discoveryController: DiscoveryController | undefined;
  /** Write-only remote key host, or `null` when unavailable so nothing falls back to the local desktop bridge. */
  readonly keyHost: ProviderKeyHost | null;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly providerOAuth: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly providerDeviceSignIn: ProviderDeviceSignInBridge["providerDeviceSignIn"] | null;
  readonly providerCloudSessionClient: ProviderCloudSessionClient;
}

type StandingCheck =
  | { readonly kind: "checking" }
  | { readonly kind: "failed" }
  | { readonly kind: "resolved"; readonly standing: RemoteSessionStanding };

interface ScopedStandingCheck {
  readonly connection: RemoteConnection;
  readonly sessionId: string;
  readonly result: StandingCheck;
}

/**
 * Checks session standing for the selected paired computer, then mounts the
 * provider controllers scoped exclusively to that computer's session and
 * isolated from this computer's secret stores and platform metadata.
 */
export function RemoteComputerProviderScope(
  props: { readonly slot: FederatedHostTransportSlot } & (
    | {
        readonly settingsOnly: true;
        readonly children: (target: Pick<RemoteProviderControllers, "port">) => ReactNode;
      }
    | {
        readonly settingsOnly?: false;
        readonly externalUrlHost: ExternalUrlHost | undefined;
        readonly children: (controllers: RemoteProviderControllers) => ReactNode;
      }
  ),
) {
  const { slot } = props;
  const bridge = slot.bridge;
  const port = useMemo(
    () => (bridge === undefined ? undefined : remoteProductPort(bridge)),
    [bridge],
  );
  const connection = slot.state.kind === "ready" ? bridge?.connection() : undefined;
  const tokens = useRef({ known: new WeakMap<RemoteConnection, number>(), next: 1 });
  const connectionToken = useMemo(() => {
    if (connection === undefined) return 0;
    const existing = tokens.current.known.get(connection);
    if (existing !== undefined) return existing;
    const next = tokens.current.next;
    tokens.current.next += 1;
    tokens.current.known.set(connection, next);
    return next;
  }, [connection]);
  const [attempt, setAttempt] = useState(0);
  const [scopedCheck, setScopedCheck] = useState<ScopedStandingCheck>();

  // Access can change without the connection being replaced. Do not carry
  // a decision or an open form over to a new session on the same bridge.
  const sessionId = connection?.session()?.sessionId;
  const refreshStanding = useCallback(
    async (signal: AbortSignal) => {
      if (connection === undefined || sessionId === undefined) return;
      const asked = await askRemoteSessionStanding(connection);
      if (signal.aborted || connection.session()?.sessionId !== sessionId) return;
      setScopedCheck((previous) => {
        if (
          previous?.connection === connection &&
          previous.sessionId === sessionId &&
          previous.result.kind === "resolved" &&
          asked.answered &&
          previous.result.standing.actsAsHostPerson === asked.standing.actsAsHostPerson &&
          previous.result.standing.accessLevel === asked.standing.accessLevel
        )
          return previous;
        return {
          connection,
          sessionId,
          result: asked.answered
            ? { kind: "resolved", standing: asked.standing }
            : { kind: "failed" },
        };
      });
    },
    [connection, sessionId],
  );
  useVisibleRefresh(refreshStanding, attempt, 10_000);
  const check: StandingCheck =
    connection !== undefined &&
    scopedCheck?.connection === connection &&
    scopedCheck.sessionId === sessionId
      ? scopedCheck.result
      : { kind: "checking" };

  if (
    slot.state.kind === "connecting" ||
    slot.state.kind === "negotiating" ||
    slot.state.kind === "authenticating" ||
    slot.state.kind === "reconnecting"
  ) {
    return (
      <OctantEmpty role="status" state="loading" title={`Connecting to ${slot.displayName}`} />
    );
  }

  if (slot.state.kind === "incompatible") {
    return (
      <OctantEmpty
        message={`Update Octant on ${slot.displayName} to manage its settings from here.`}
        role="status"
        state="warning"
        title={`Update Octant on ${slot.displayName}`}
      />
    );
  }

  if (slot.state.kind === "unauthorized") {
    return (
      <OctantEmpty
        message={`This pairing with ${slot.displayName} is no longer authorized. Pair it again in Settings › Computers & devices.`}
        role="status"
        state="warning"
        title={`Reconnect ${slot.displayName}`}
      />
    );
  }

  if (
    slot.state.kind !== "ready" ||
    bridge === undefined ||
    port === undefined ||
    connection === undefined
  ) {
    return (
      <OctantEmpty
        {...(bridge === undefined
          ? {}
          : { action: { label: "Reconnect", onClick: () => bridge.reconnect() } })}
        message={`Reconnect ${slot.displayName} to view or change its settings.`}
        role="status"
        state="warning"
        title={`${slot.displayName} is offline`}
      />
    );
  }

  if (check.kind === "checking") {
    return (
      <OctantEmpty role="status" state="loading" title={`Checking access on ${slot.displayName}`} />
    );
  }

  if (check.kind === "failed") {
    return (
      <OctantEmpty
        action={{ label: "Try again", onClick: () => setAttempt((count) => count + 1) }}
        message={`Octant couldn't confirm this device's access on ${slot.displayName}.`}
        role="status"
        state="warning"
        title={`Couldn't check ${slot.displayName}`}
      />
    );
  }

  const { standing } = check;
  const reachable = new Set(
    listRemoteShellSurfacesByAvailability("remote", standing).map((surface) => surface.id),
  );
  const canManageSettings =
    standing.actsAsHostPerson &&
    (standing.accessLevel === undefined || standing.accessLevel === "full") &&
    reachable.has(props.settingsOnly ? "shell-settings" : "provider-setup");
  if (!canManageSettings) {
    const message =
      standing.accessLevel === "read-only"
        ? `This device has read-only access to ${slot.displayName}. Raise its access to Full in Settings › Computers & devices on ${slot.displayName} to change its settings.`
        : `Only a device paired directly with ${slot.displayName} at Full access can manage its settings. Change its access in Settings › Computers & devices on ${slot.displayName}.`;
    return (
      <OctantEmpty
        message={message}
        role="status"
        state="warning"
        title={`Full access required on ${slot.displayName}`}
      />
    );
  }

  return (
    // Clear local computer contexts so remote providers never read or bind this
    // computer's secret stores or borrow its operating-system copy.
    <SecretStoresClientContext.Provider value={undefined}>
      <HostPlatformContext.Provider value={undefined}>
        <HostNetworkNameContext.Provider value={undefined}>
          <ProviderComputerNameContext.Provider
            value={slot.displayName}
            key={`${String(slot.hostId)}:${connectionToken}`}
          >
            {props.settingsOnly ? (
              props.children({ port })
            ) : (
              <RemoteComputerProviderSession
                bridge={bridge}
                port={port}
                canDiscover={reachable.has("provider-discovery")}
                canManageCredentials={reachable.has("provider-credentials")}
                externalUrlHost={props.externalUrlHost}
              >
                {props.children}
              </RemoteComputerProviderSession>
            )}
          </ProviderComputerNameContext.Provider>
        </HostNetworkNameContext.Provider>
      </HostPlatformContext.Provider>
    </SecretStoresClientContext.Provider>
  );
}

function RemoteComputerProviderSession(props: {
  readonly bridge: RemoteSessionBridge;
  readonly port: RemoteProductPort;
  readonly canDiscover: boolean;
  readonly canManageCredentials: boolean;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly children: (controllers: RemoteProviderControllers) => ReactNode;
}) {
  const { bridge, port, canDiscover, canManageCredentials } = props;
  const openBrowserExternal = props.externalUrlHost?.openBrowserExternal;
  const code = useMemo(() => createCodeClient(port), [port]);
  const providerClient = useMemo(() => createRemoteProviderClient(bridge), [bridge]);
  const discoveryClient = useMemo(
    () => (canDiscover ? createRemoteDiscoveryClient(bridge) : undefined),
    [bridge, canDiscover],
  );
  const keyHost = useMemo<ProviderKeyHost | null>(() => {
    if (!canManageCredentials) return null;
    const credentials = createRemoteProviderCredentialClient(bridge);
    return openBrowserExternal === undefined
      ? credentials
      : { ...credentials, openBrowserExternal };
  }, [bridge, canManageCredentials, openBrowserExternal]);
  const externalUrlHost = useMemo<ExternalUrlHost | undefined>(
    () => (openBrowserExternal === undefined ? undefined : { openBrowserExternal }),
    [openBrowserExternal],
  );
  const providerOAuth = useMemo(() => createRemoteProviderOAuth(bridge), [bridge]);
  const providerDeviceSignIn = useMemo(() => createRemoteProviderDeviceSignIn(bridge), [bridge]);
  const providerCloudSessionClient = useMemo(
    () => createRemoteProviderCloudSessionClient(bridge),
    [bridge],
  );
  const providerController = useProviderController({
    client: providerClient,
    hostBridge: keyHost,
  });
  const retryRef = useRef(providerController.retry);
  retryRef.current = providerController.retry;
  const afterScan = useCallback(() => retryRef.current(), []);
  const discoveryController = useDiscoveryController({
    ...(discoveryClient === undefined ? {} : { client: discoveryClient }),
    afterScan,
  });
  return (
    <BenchmarkAdviceContext.Provider value={undefined}>
      <PlanUsageProvider>
        {props.children({
          port,
          code,
          providerController,
          discoveryController: discoveryClient === undefined ? undefined : discoveryController,
          keyHost,
          externalUrlHost,
          providerOAuth,
          providerDeviceSignIn,
          providerCloudSessionClient,
        })}
      </PlanUsageProvider>
    </BenchmarkAdviceContext.Provider>
  );
}
