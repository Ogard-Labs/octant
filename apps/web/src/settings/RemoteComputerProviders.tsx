import {
  askRemoteSessionStanding,
  listRemoteShellSurfacesByAvailability,
  type RemoteConnection,
  type RemoteSessionBridge,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import type { FederatedHostTransportSlot } from "@octant/client-runtime/host-federation-transports";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HostNetworkNameContext, HostPlatformContext } from "../platform";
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
} from "../remote/remoteProductClients";
import type { ProviderDeviceSignInBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { SecretStoresClientContext } from "./SecretStoresClientContext";

export interface RemoteProviderControllers {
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
  readonly result: StandingCheck;
}

/**
 * Checks session standing for the selected paired computer, then mounts the
 * provider controllers scoped exclusively to that computer's session and
 * isolated from this computer's secret stores and platform metadata.
 */
export function RemoteComputerProviderScope(props: {
  readonly slot: FederatedHostTransportSlot;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly children: (controllers: RemoteProviderControllers) => ReactNode;
}) {
  const { slot } = props;
  const bridge = slot.bridge;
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

  useEffect(() => {
    if (connection === undefined) {
      setScopedCheck(undefined);
      return;
    }
    let cancelled = false;
    setScopedCheck({ connection, result: { kind: "checking" } });
    void askRemoteSessionStanding(connection)
      .then((asked) => {
        if (cancelled) return;
        setScopedCheck({
          connection,
          result: asked.answered
            ? { kind: "resolved", standing: asked.standing }
            : { kind: "failed" },
        });
      })
      .catch(() => {
        if (!cancelled) setScopedCheck({ connection, result: { kind: "failed" } });
      });
    return () => {
      cancelled = true;
    };
  }, [connection, connectionToken, attempt]);
  const check: StandingCheck =
    connection !== undefined && scopedCheck?.connection === connection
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
        message={`Update Octant on ${slot.displayName} to manage its providers from here.`}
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

  if (slot.state.kind !== "ready" || bridge === undefined || connection === undefined) {
    return (
      <OctantEmpty
        {...(bridge === undefined
          ? {}
          : { action: { label: "Reconnect", onClick: () => bridge.reconnect() } })}
        message={`Reconnect ${slot.displayName} to view or set up its providers.`}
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
  const canManageProviders =
    standing.actsAsHostPerson &&
    standing.accessLevel !== "read-only" &&
    reachable.has("provider-setup");
  if (!canManageProviders) {
    const message =
      standing.accessLevel === "read-only"
        ? `This device has read-only access to ${slot.displayName}. Raise its access to Full in Settings › Computers & devices on ${slot.displayName} to change its providers.`
        : `Only a device paired directly with ${slot.displayName} at Full access can manage its providers. Change its access in Settings › Computers & devices on ${slot.displayName}.`;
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
          <RemoteComputerProviderSession
            bridge={bridge}
            canDiscover={reachable.has("provider-discovery")}
            canManageCredentials={reachable.has("provider-credentials")}
            externalUrlHost={props.externalUrlHost}
            key={`${String(slot.hostId)}:${connectionToken}`}
          >
            {props.children}
          </RemoteComputerProviderSession>
        </HostNetworkNameContext.Provider>
      </HostPlatformContext.Provider>
    </SecretStoresClientContext.Provider>
  );
}

function RemoteComputerProviderSession(props: {
  readonly bridge: RemoteSessionBridge;
  readonly canDiscover: boolean;
  readonly canManageCredentials: boolean;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly children: (controllers: RemoteProviderControllers) => ReactNode;
}) {
  const { bridge, canDiscover, canManageCredentials } = props;
  const openBrowserExternal = props.externalUrlHost?.openBrowserExternal;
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
  return props.children({
    providerController,
    discoveryController: discoveryClient === undefined ? undefined : discoveryController,
    keyHost,
    externalUrlHost,
    providerOAuth,
    providerDeviceSignIn,
    providerCloudSessionClient,
  });
}
