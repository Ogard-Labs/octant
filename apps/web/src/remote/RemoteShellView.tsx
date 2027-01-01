import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/remote-shell.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ConnectionDiagnosisNote } from "../host/ConnectionDiagnosisNote";
import { ContinuityScreenContext } from "../continuity/continuityScreen";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";

// Loaded with the notices it shows, so the shell's first load carries none of it.
const LazyRemoteChangeNotices = lazy(async () => ({
  default: (await import("./RemoteChangeNotices")).RemoteChangeNotices,
}));
const LazyRemoteActiveWork = lazy(async () => ({
  default: (await import("./RemoteActiveWork")).RemoteActiveWork,
}));
const LazyRemoteArtifactLibraryDialog = lazy(async () => ({
  default: (await import("./RemoteArtifactLibraryDialog")).RemoteArtifactLibraryDialog,
}));
import {
  createMachineChangeClient,
  createRemoteProductFetch,
  PAIRED_DEVICE_CHANGE_COALESCE_MS,
  type RemoteSessionBridge,
} from "@octant/client-runtime";
import { createRemoteServerProxyClient } from "@octant/client-runtime/remote-server-proxy-client";
import { createConnectionSupervisor, type ConnectionStatus } from "@octant/client-runtime";
import { useConnectionStatus } from "@octant/client-runtime/use-connection-status";
import {
  buildRemoteHostObservation,
  canExecuteRemoteProductMutation,
  listRemoteShellSurfacesByAvailability,
  readRemoteSessionStanding,
  RESTRICTED_REMOTE_SESSION,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import { AgentSignInApproval } from "../agentAccess/AgentSignInApproval";
import { AGENT_OAUTH_WEB_APPROVAL_PARAM } from "@octant/contracts";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";
import { HostStatus } from "../shell/HostSelector";
import { SyncStatusReadOnly } from "../settings/SyncMembershipSections";
import { RemoteDeviceSelfPanel } from "./RemoteDeviceSelfPanel";
import {
  canvasClientFor,
  createRemoteAgentGrantClient,
  createRemoteAgentSignInClient,
  createRemoteDiagnosticsExportClient,
  createRemoteDiscoveryClient,
  createRemoteExtensionClient,
  createRemoteNewDeviceAlertsClient,
  createRemotePairedDeviceAdministrationClient,
  createRemoteProductClients,
  createRemoteProviderCredentialClient,
  createRemoteProviderDeviceSignIn,
  createRemoteProviderOAuth,
  remoteProductPort,
  replicaMembershipClientFor,
} from "./remoteProductClients";
import { NewDeviceAlerts } from "../host/NewDeviceAlerts";
import { RemoteHostSettings, type HostSettingsSection } from "./RemoteHostSettings";
import { QuestionnaireDraftsProvider } from "../transcript/questionnaireDrafts";
import { RemoteWorkspace } from "./RemoteWorkspace";
import { createPairedThreadDraft } from "./RemoteThreadStart";
import { usePairedComposerStashScope } from "./usePairedComposerStashScope";
import { useRemoteSession } from "./useRemoteSession";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useMachineChangeFeed } from "../polling/useMachineChangeFeed";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";

const STANDING_REFRESH_INTERVAL_MS = 10_000;
const PAIRED_DESKTOP_SETTINGS_SECTIONS: ReadonlySet<HostSettingsSection> = new Set([
  "providers",
  "harness",
  "orchestration",
  "automatic-models",
  "threads",
  "compaction",
  "sync",
  "updates",
]);

/** The pending app sign-in a link from its sign-in page names, if this address is one. */
function readSignInRequest(): string | undefined {
  const location = globalThis.location;
  if (location === undefined) return undefined;
  const requestId = new URLSearchParams(location.search).get(AGENT_OAUTH_WEB_APPROVAL_PARAM);
  return requestId === null || requestId === "" ? undefined : requestId;
}

export interface RemoteShellViewProps {
  readonly bridge: RemoteSessionBridge;
  /** Uses the desktop's narrow pairing channel and its own device controls. */
  readonly pairedDesktop?: boolean;
  readonly onReset: (warning?: string) => void;
  readonly onSignedOut?: () => void;
  readonly origin?: string;
}

export function RemoteShellView(props: RemoteShellViewProps) {
  const state = useRemoteSession(props.bridge);
  const origin = props.origin ?? globalThis.location?.origin ?? "";
  const supervisor = useMemo(
    () => createConnectionSupervisor({ bridge: props.bridge, origin }),
    [props.bridge, origin],
  );
  useEffect(() => {
    supervisor.start();
    return () => supervisor.stop();
  }, [supervisor]);
  const connectionStatus = useConnectionStatus(supervisor);
  const clients = useMemo(() => createRemoteProductClients(props.bridge), [props.bridge]);
  const hosts = buildRemoteHostObservation({ state });
  const [activeWorkOpen, setActiveWorkOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  // A thread opened from active work. Its count asks the mounted workspace to
  // open it, so opening it again after moving away opens it again, and opening
  // the one already open keeps its composer and staged attachments.
  const [openedThread, setOpenedThread] = useState<{
    readonly thread: { readonly mode: ThreadRoute; readonly threadId: string };
    readonly count: number;
  }>();
  const connected = canExecuteRemoteProductMutation(state);
  // When the session was last ready, so active work can say how long ago the
  // host last answered once it stops.
  const [lastReadyAt, setLastReadyAt] = useState<string>();
  useEffect(() => {
    if (state.kind === "ready") setLastReadyAt(new Date().toISOString());
  }, [state.kind]);
  // The host can change device access without replacing the session.
  const connection = props.bridge.connection();
  const session = state.kind === "ready" ? connection?.session() : undefined;
  const sessionId = session?.sessionId;
  const [newThreadDraft, setNewThreadDraft] =
    useState<ReturnType<typeof createPairedThreadDraft>>();
  useEffect(() => {
    if (state.kind === "idle" || state.kind === "unauthorized" || state.kind === "incompatible")
      setNewThreadDraft(undefined);
  }, [state.kind]);
  const [standingRead, setStandingRead] = useState<{
    readonly connection: NonNullable<typeof connection>;
    readonly sessionId: string;
    readonly standing: RemoteSessionStanding;
  }>();
  const refreshStanding = useCallback(
    async (signal: AbortSignal) => {
      if (connection === undefined || sessionId === undefined) return;
      const standing = await readRemoteSessionStanding(connection);
      const current = connection.session();
      if (signal.aborted || current?.sessionId !== sessionId) return;
      // A failed standing read hides the composer temporarily. Only a confirmed
      // grant for the same computer and device can restore its unsent draft.
      if (standing !== RESTRICTED_REMOTE_SESSION) {
        const owner = JSON.stringify([
          current.origin,
          current.hostId,
          current.deviceId,
          standing.actsAsHostPerson,
          standing.accessLevel,
        ]);
        setNewThreadDraft((previous) =>
          standing.accessLevel === "read-only"
            ? undefined
            : previous?.owner === owner
              ? previous
              : createPairedThreadDraft(owner),
        );
      }
      setStandingRead((previous) =>
        previous?.connection === connection &&
        previous.sessionId === sessionId &&
        (previous.standing === RESTRICTED_REMOTE_SESSION) ===
          (standing === RESTRICTED_REMOTE_SESSION) &&
        previous.standing.actsAsHostPerson === standing.actsAsHostPerson &&
        previous.standing.accessLevel === standing.accessLevel
          ? previous
          : { connection, sessionId, standing },
      );
    },
    [connection, sessionId],
  );
  useVisibleRefresh(refreshStanding, undefined, STANDING_REFRESH_INTERVAL_MS);
  const standing =
    standingRead !== undefined &&
    standingRead.connection === connection &&
    (standingRead.sessionId === sessionId || state.kind === "stale")
      ? standingRead.standing
      : RESTRICTED_REMOTE_SESSION;
  // One feed stream for the whole shell, held only for a session the host
  // says acts as its person; any other session keeps its bounded polling
  // (maintainer decision, 2026-12-13).
  const changesClient = useMemo(
    () =>
      standing.actsAsHostPerson
        ? createMachineChangeClient({
            baseUrl: "http://127.0.0.1",
            fetch: createRemoteProductFetch({ bridge: props.bridge }),
            windowCapability: "",
          })
        : undefined,
    [props.bridge, standing.actsAsHostPerson],
  );
  const machineChanges = useMachineChangeFeed(changesClient, {
    coalesceMs: PAIRED_DEVICE_CHANGE_COALESCE_MS,
  });
  // A session without the feed re-reads the open panel on a visible tick.
  const [activeWorkTick, setActiveWorkTick] = useState(0);
  useEffect(() => {
    if (!activeWorkOpen || standing.actsAsHostPerson) return;
    return scheduleVisibleInterval(() => setActiveWorkTick((tick) => tick + 1), 5_000);
  }, [activeWorkOpen, standing.actsAsHostPerson]);
  const stashScope = usePairedComposerStashScope(
    props.bridge,
    hosts[0]?.hostId ?? "paired-browser",
    connected && standing.actsAsHostPerson,
  );
  const extensionClient = useMemo(
    () => createRemoteExtensionClient(props.bridge, standing),
    [props.bridge, standing],
  );
  const pairedDevices = useMemo(
    () => createRemotePairedDeviceAdministrationClient(props.bridge),
    [props.bridge],
  );
  const newDeviceAlerts = useMemo(
    () => createRemoteNewDeviceAlertsClient(props.bridge),
    [props.bridge],
  );
  const providerKeys = useMemo(
    () => createRemoteProviderCredentialClient(props.bridge),
    [props.bridge],
  );
  const readOnly = standing.accessLevel === "read-only";
  const canAdministerHost = standing.actsAsHostPerson && !readOnly;
  const personPort = useMemo(
    () => (canAdministerHost ? remoteProductPort(props.bridge) : undefined),
    [props.bridge, canAdministerHost],
  );
  const replicaMembership = useMemo(
    () => replicaMembershipClientFor(clients, canAdministerHost),
    [clients, canAdministerHost],
  );
  const personCanvasClient = useMemo(() => canvasClientFor(clients, true), [clients]);
  const providerOAuth = useMemo(() => createRemoteProviderOAuth(props.bridge), [props.bridge]);
  const providerDeviceSignIn = useMemo(
    () => (canAdministerHost ? createRemoteProviderDeviceSignIn(props.bridge) : undefined),
    [props.bridge, canAdministerHost],
  );
  const discoveryClient = useMemo(
    () => (canAdministerHost ? createRemoteDiscoveryClient(props.bridge) : undefined),
    [props.bridge, canAdministerHost],
  );
  const agentGrants = useMemo(() => createRemoteAgentGrantClient(props.bridge), [props.bridge]);
  const agentSignIns = useMemo(() => createRemoteAgentSignInClient(props.bridge), [props.bridge]);
  const [signInRequest, setSignInRequest] = useState(readSignInRequest);
  const diagnosticsClient = useMemo(
    () => createRemoteDiagnosticsExportClient(props.bridge),
    [props.bridge],
  );
  const remoteHostName = hosts[0]?.displayName ?? "Paired computer";
  const remoteProxyClient = useMemo(() => {
    const signWithDeviceKey = props.bridge.signWithDeviceKey;
    if (
      props.pairedDesktop ||
      !standing.actsAsHostPerson ||
      standing.accessLevel === "read-only" ||
      signWithDeviceKey === undefined
    ) {
      return undefined;
    }
    return createRemoteServerProxyClient({
      hostName: remoteHostName,
      fetch: globalThis.fetch.bind(globalThis),
      issueSession: async () => {
        const connection = props.bridge.connection();
        if (connection === undefined) throw new Error("Not connected.");
        return connection.issueServerProxySession();
      },
      sign: signWithDeviceKey,
    });
  }, [
    props.bridge,
    props.pairedDesktop,
    remoteHostName,
    standing.actsAsHostPerson,
    standing.accessLevel,
  ]);
  useEffect(() => () => remoteProxyClient?.forget(), [remoteProxyClient]);
  const portForwards = useMemo(() => {
    if (remoteProxyClient === undefined) return undefined;
    return {
      open: async (port: number) => {
        const opening = await remoteProxyClient.openForward(port);
        if (opening.status === "refused")
          return { kind: "refused" as const, message: opening.message };
        return { kind: "opened" as const, port: Number(opening.forward.port) };
      },
      list: async () => {
        const listed = await remoteProxyClient.listForwards();
        if (listed.status === "refused")
          return { kind: "refused" as const, message: listed.message };
        return {
          kind: "listed" as const,
          forwards: listed.forwards.map((item) => ({
            forwardId: String(item.forwardId),
            remotePort: Number(item.port),
            expiresAt: item.expiresAt,
            connections: item.connections,
            ...(item.threadId === undefined ? {} : { threadId: String(item.threadId) }),
          })),
        };
      },
      close: async (forwardId: string) => {
        const closed = await remoteProxyClient.closeForward(forwardId);
        if (closed.status === "refused")
          return { kind: "refused" as const, message: closed.message };
        return { kind: "closed" as const, forwardId };
      },
    };
  }, [remoteProxyClient]);
  // The matrix names what the host forwards for this session; a restricted
  // session reaches only the grant list with Revoke among the settings surfaces.
  const reachableSettings = useMemo(
    () =>
      new Set(
        listRemoteShellSurfacesByAvailability("remote", standing).map((surface) => surface.id),
      ),
    [standing],
  );
  const localHostSurfaces = useMemo(
    () => listRemoteShellSurfacesByAvailability("local-host-only", standing),
    [standing],
  );

  if (
    state.kind === "connecting" ||
    state.kind === "negotiating" ||
    state.kind === "authenticating"
  ) {
    return <OctantEmpty state="loading" title="Connecting to Octant" />;
  }

  if (state.kind === "reconnecting") {
    return (
      <OctantEmpty
        message="Your draft is kept on this device. Send it once you are reconnected; nothing is sent for you."
        state="loading"
        title="Reconnecting"
      />
    );
  }

  if (state.kind === "incompatible") {
    return (
      <div className="remote-shell__failure">
        <OctantEmpty
          action={{ label: "Start over", onClick: () => props.onReset() }}
          message={state.reason}
          role="alert"
          state="warning"
          title="Computer incompatible"
        />
        {state.failedConnection === undefined ? null : (
          <ConnectionDiagnosisNote failedConnection={state.failedConnection} />
        )}
      </div>
    );
  }

  if (state.kind === "unauthorized") {
    return (
      <div className="remote-shell__failure">
        <OctantEmpty
          action={{ label: "Start over", onClick: () => props.onReset() }}
          message={state.reason}
          role="alert"
          state="disconnected"
          title="Remote access unauthorized"
        />
        {state.failedConnection === undefined ? null : (
          <ConnectionDiagnosisNote failedConnection={state.failedConnection} />
        )}
      </div>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <div className="remote-shell__failure">
        <OctantEmpty
          action={{ label: "Try reconnect", onClick: supervisor.retryNow }}
          message={state.reason}
          role="alert"
          state="disconnected"
          title="Computer unavailable"
        />
        {state.failedConnection === undefined ? null : (
          <ConnectionDiagnosisNote failedConnection={state.failedConnection} />
        )}
      </div>
    );
  }

  if (signInRequest !== undefined) {
    return (
      <AgentSignInApproval
        canApprove={standing.actsAsHostPerson && standing.accessLevel === undefined}
        grants={agentGrants}
        onNewGrant={() => {
          globalThis.history?.pushState(null, "", "/");
          setSignInRequest(undefined);
        }}
        requestId={signInRequest}
        signIns={agentSignIns}
      />
    );
  }

  return (
    <section aria-label="Remote Octant shell" className="remote-shell remote-shell--workspace">
      <ConnectionStatusLine status={connectionStatus} />
      <header className="remote-shell__header">
        <h1 className="remote-shell__title">Octant</h1>
        <HostStatus hosts={hosts} />
        <OctantButton
          aria-expanded={activeWorkOpen}
          onClick={() => setActiveWorkOpen((open) => !open)}
          type="button"
          variant="ghost"
        >
          Active work
        </OctantButton>
        {personPort === undefined ? null : (
          <OctantButton
            aria-expanded={artifactsOpen}
            onClick={() => setArtifactsOpen((open) => !open)}
            type="button"
            variant="ghost"
          >
            Artifacts
          </OctantButton>
        )}
      </header>

      {artifactsOpen && personPort !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteArtifactLibraryDialog
            canvasClient={personCanvasClient}
            onClose={() => setArtifactsOpen(false)}
            port={personPort}
          />
        </Suspense>
      ) : null}

      {activeWorkOpen ? (
        <section aria-label="Active work">
          <Suspense fallback={null}>
            <LazyRemoteActiveWork
              bridge={props.bridge}
              connected={connected}
              {...(lastReadyAt === undefined ? {} : { lastReadyAt })}
              reach={activeWorkReach(state.kind)}
              hostId={hosts[0]?.hostId ?? "paired-browser"}
              hostName={hosts[0]?.displayName ?? "Paired computer"}
              revision={
                standing.actsAsHostPerson
                  ? machineChanges.navigation[THREAD_ROUTE.text] +
                    machineChanges.navigation[THREAD_ROUTE.folder] +
                    machineChanges.navigation[THREAD_ROUTE.checkout]
                  : activeWorkTick
              }
              onOpen={(thread) => {
                setActiveWorkOpen(false);
                setOpenedThread((previous) => ({ thread, count: (previous?.count ?? 0) + 1 }));
              }}
            />
          </Suspense>
        </section>
      ) : null}

      {state.kind === "stale" ? (
        <OctantEmpty
          action={{ label: "Reconnect", onClick: () => props.bridge.reconnect() }}
          message="The connection to that computer is stale. What you see may be behind; reconnect to send a turn."
          role="status"
          state="warning"
          title="Connection stale"
        />
      ) : null}

      {props.pairedDesktop ? null : (
        <NewDeviceAlerts
          client={newDeviceAlerts}
          {...(standing.actsAsHostPerson
            ? {
                onRemoveDevice: async (deviceId) => {
                  await pairedDevices.revokeDevice(deviceId);
                },
              }
            : {})}
        />
      )}
      {/* The host answers only a device paired at Full; any other shows none. */}
      {!props.pairedDesktop && standing.actsAsHostPerson ? (
        <Suspense fallback={null}>
          <LazyRemoteChangeNotices
            bridge={props.bridge}
            changeRevision={machineChanges.changeNotices}
          />
        </Suspense>
      ) : null}

      <ContinuityScreenContext.Provider
        value={{
          hostLabel: hosts[0]?.displayName ?? "Paired computer",
          screenLabel: props.pairedDesktop ? "This computer" : "This paired browser",
          origin,
        }}
      >
        <QuestionnaireDraftsProvider
          serverUrl={origin}
          windowId={hosts[0]?.hostId ?? "paired-browser"}
        >
          <RemoteWorkspace
            newThreadDraft={newThreadDraft}
            actsAsHostPerson={standing.actsAsHostPerson}
            canWatchVideoClips={
              standing !== RESTRICTED_REMOTE_SESSION &&
              (standing.actsAsHostPerson || standing.accessLevel !== undefined)
            }
            clients={clients}
            confirmsOwnActions={
              standing.actsAsHostPerson || standing.accessLevel === "approve-and-steer"
            }
            connected={connected}
            extensionClient={extensionClient}
            {...(openedThread === undefined
              ? {}
              : { initialThread: openedThread.thread, initialThreadRequest: openedThread.count })}
            mode={THREAD_ROUTE.checkout}
            hostName={remoteHostName}
            {...(standing.actsAsHostPerson ? { machineChanges } : {})}
            {...(portForwards === undefined ? {} : { portForwards })}
            {...(personPort === undefined ? {} : { worktreePort: personPort })}
            readOnly={standing.accessLevel === "read-only"}
            stashScope={stashScope}
          />
        </QuestionnaireDraftsProvider>
      </ContinuityScreenContext.Provider>

      <RemoteHostSettings
        computerName={remoteHostName}
        agentGrants={agentGrants}
        currentDeviceId={session?.deviceId}
        checkoutThreadClient={clients[THREAD_ROUTE.checkout]}
        {...(clients.desktop === undefined ? {} : { desktopClient: clients.desktop })}
        diagnosticsClient={diagnosticsClient}
        {...(discoveryClient === undefined ? {} : { discoveryClient })}
        extensionClient={extensionClient}
        folderBrowse={clients.folderBrowse}
        {...(props.pairedDesktop ? { onlySections: PAIRED_DESKTOP_SETTINGS_SECTIONS } : {})}
        origin={origin}
        pairedDevices={pairedDevices}
        projectClient={clients.project}
        providerClient={clients.provider}
        {...(clients[THREAD_ROUTE.checkout].providerCloudSessions === undefined
          ? {}
          : { providerCloudSessionClient: clients[THREAD_ROUTE.checkout].providerCloudSessions })}
        {...(providerDeviceSignIn === undefined ? {} : { providerDeviceSignIn })}
        providerKeys={providerKeys}
        {...(personPort === undefined ? {} : { personPort })}
        providerOAuth={providerOAuth}
        reachable={reachableSettings}
        readOnly={readOnly}
        {...(replicaMembership === undefined ? {} : { replicaMembership })}
        syncStatus={clients.syncStatus}
      />

      {props.pairedDesktop ? null : (
        <>
          <RemoteDeviceSelfPanel
            bridge={props.bridge}
            origin={origin}
            onRevoked={props.onReset}
            onSignedOut={() => {
              if (props.onSignedOut !== undefined) {
                props.onSignedOut();
                return;
              }
              props.onReset();
            }}
            standing={standing}
          />

          {canAdministerHost ? null : (
            <div className="settings-section-stack">
              <SyncStatusReadOnly client={clients.syncStatus} />
            </div>
          )}

          <section
            aria-label="Only on that computer"
            className="remote-shell__surface-grid"
            role="note"
          >
            <h2 className="remote-shell__section-title">Only on that computer</h2>
            <p className="remote-shell__local-only">
              {standing.actsAsHostPerson
                ? "Only a window on that computer does these. You paired this browser yourself, so it takes your other requests as it takes a window's."
                : "These stay with the person at that computer. A paired browser reads threads and sends turns; it cannot bind folders, approve tool use, or manage credentials."}
            </p>
            {localHostSurfaces.map((surface) => (
              <OctantCard
                aria-disabled="true"
                className="remote-shell__surface-card remote-shell__surface-card--local-only p-2"
                key={surface.id}
                role="article"
              >
                <OctantBadge className="remote-shell__surface-badge" variant="secondary">
                  Unavailable remotely
                </OctantBadge>
                <h3 className="remote-shell__surface-title">{surface.label}</h3>
                <p className="remote-shell__surface-description">{surface.description}</p>
              </OctantCard>
            ))}
          </section>

          <OctantButton onClick={() => props.onReset()} type="button" variant="secondary">
            End remote session
          </OctantButton>
        </>
      )}
    </section>
  );
}

/** The browser's session, in the words active work uses for a computer. */
function activeWorkReach(kind: string): "ready" | "connecting" | "refused" | "unreachable" {
  switch (kind) {
    case "ready":
      return "ready";
    case "unauthorized":
      return "refused";
    case "stale":
    case "incompatible":
    case "unavailable":
      return "unreachable";
    default:
      return "connecting";
  }
}

function ConnectionStatusLine(props: { readonly status: ConnectionStatus }) {
  if (props.status.kind === "connected") return null;
  const message =
    props.status.kind === "blocked"
      ? (props.status.reason ?? "Remote access is blocked.")
      : props.status.kind === "offline"
        ? "Waiting for the network."
        : "Reconnecting to that computer…";
  return (
    <p aria-live="polite" className="remote-shell__status" role="status">
      {message}
    </p>
  );
}
