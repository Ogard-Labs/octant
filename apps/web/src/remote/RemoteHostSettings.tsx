import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import type { DiscoveryClient } from "@octant/client-runtime/discovery-client";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { PairedDeviceAdministrationClient } from "@octant/client-runtime/paired-device-administration-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import type { RemoteShellSurfaceKind } from "@octant/client-runtime";
import type { AgentAccessCommand } from "@octant/contracts";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AgentAccessSettingsSection } from "../agentAccess/AgentAccessSettingsSection";
import { ExtensionsSettingsView } from "../extensions/ExtensionsSettingsView";
import { HostNetworkNameContext, HostPlatformContext } from "../platform";
import { useSettingsDisplay } from "../privacy/displayMask";
import { ProviderComputerNameContext } from "../providers/AccountSignIn";
import type {
  ProviderOAuthCommand,
  ProviderOAuthCommandResult,
} from "../providers/ProviderOAuthSignIn";
import type { ProviderKeyHost } from "../providers/providerKeyHost";
import { nativeSetupRowId } from "../providers/ProviderNativeSetupSetting";
import { useDiscoveryController } from "../providers/useDiscoveryController";
import { useProviderController } from "../providers/useProviderController";
import type { EndpointOpening } from "../settings/harness/AddProviderFlow";
import { SettingsLinkedSetting, SettingsPageScope } from "../settings/primitives";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import type { ProviderDeviceSignInBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { RemotePairedDevices } from "./RemotePairedDevices";
import type { RemoteProductPort } from "./remoteProductClients";

const RemoteDiagnostics = lazy(() => import("./RemoteDiagnostics"));

// Loaded when the section is opened.
const LazyMcpServersSettings = lazy(async () => ({
  default: (await import("../extensions/McpServersSettings")).McpServersSettings,
}));
const LazyRemoteMcpServers = lazy(async () => ({
  default: (await import("./RemoteMcpServers")).RemoteMcpServers,
}));

// Loaded when the Claude and Codex section is opened, from the desktop Settings view it is made of.
const LazyProviderTooling = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteProviderTooling,
}));

// Loaded when the section is opened, from the desktop Settings view it is made of.
const LazyRemoteHostPermissions = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteHostPermissions,
}));
const LazyRemoteHostUpdates = lazy(async () => ({
  default: (await import("../settings/HostUpdateManagementPanel")).RemoteHostUpdates,
}));
const LazyRemotePreferences = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteComputerPreferences,
}));
const LazyRemoteHostAutomaticModels = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteHostAutomaticModels,
}));
const LazyRemoteHostOrchestration = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteHostOrchestration,
}));
const LazyRemoteProviderSetup = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteProviderSetup,
}));
const LazyRemoteHarnessSettings = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteHarnessSettings,
}));
const LazyRemoteHostSyncAndMirror = lazy(async () => ({
  default: (await import("../shell/SettingsView")).RemoteHostSyncAndMirror,
}));
const LazyRemoteHostDesktopRecipes = lazy(async () => ({
  default: (await import("./RemoteHostDesktopRecipes")).RemoteHostDesktopRecipes,
}));

export type HostSettingsSection =
  | "connectors"
  | "mcp-servers"
  | "skills"
  | "claude-codex"
  | "providers"
  | "harness"
  | "threads"
  | "compaction"
  | "orchestration"
  | "automatic-models"
  | "desktop-recipes"
  | "sync"
  | "devices"
  | "agents"
  | "permissions"
  | "updates"
  | "diagnostics";

const SECTIONS: ReadonlyArray<{
  readonly id: HostSettingsSection;
  readonly label: string;
  /**
   * The matrix surface whose routes the section sends to. Absent where the
   * section stands on what the shell hands it.
   */
  readonly surface?: RemoteShellSurfaceKind;
}> = [
  { id: "connectors", label: "Connectors", surface: "extension-install" },
  { id: "mcp-servers", label: "MCP servers", surface: "extension-install" },
  { id: "skills", label: "Skills", surface: "extension-install" },
  { id: "claude-codex", label: "Claude and Codex", surface: "extension-install" },
  { id: "providers", label: "Providers", surface: "provider-setup" },
  // Listed also while it is off: there is no Experimental page here, so this
  // is where its switch is.
  { id: "harness", label: "Octant Harness", surface: "provider-setup" },
  { id: "orchestration", label: "Orchestration" },
  { id: "automatic-models", label: "Navigator & background tasks" },
  { id: "threads", label: "Threads" },
  { id: "compaction", label: "Compaction" },
  { id: "desktop-recipes", label: "Desktop recipes" },
  { id: "sync", label: "Sync" },
  { id: "devices", label: "Paired devices", surface: "device-management" },
  // Every session that may revoke sees the grants; making and changing them
  // needs the agent-access surface as well.
  { id: "agents", label: "Agent access", surface: "agent-revoke" },
  { id: "permissions", label: "Permissions" },
  { id: "updates", label: "Updates", surface: "host-controls" },
  { id: "diagnostics", label: "Diagnostics", surface: "diagnostics" },
];

export interface RemoteHostSettingsProps {
  readonly computerName?: string;
  /** The surfaces the host forwards for this session, from the shared matrix. */
  readonly reachable: ReadonlySet<RemoteShellSurfaceKind>;
  readonly extensionClient: ExtensionClient;
  readonly providerClient: ProviderClient;
  /** Stores, replaces and clears a provider key in the host's credential store. */
  readonly providerKeys: ProviderKeyHost;
  readonly pairedDevices: PairedDeviceAdministrationClient;
  readonly currentDeviceId?: string | undefined;
  /** Outside agents' grants, made, changed and revoked over the session. */
  readonly agentGrants: AgentGrantClient;
  /** The diagnostics bundle, failure report and journal growth over the session. */
  readonly diagnosticsClient: DiagnosticsExportClient;
  /** The host's Projects, which grants, ceilings, and desktop recipes name. */
  readonly projectClient: Pick<ProjectClient, "bootstrap"> &
    Partial<Pick<ProjectClient, "executeProject">>;
  /** Code settings for Automatic models on a host-person paired browser. */
  readonly checkoutThreadClient?: Pick<CheckoutThreadClient, "bootstrap" | "execute">;
  /** Disposable desktop provider catalog for checkout Project desktop recipes. */
  readonly desktopClient?: Pick<DesktopPaneClient, "request">;
  /** This device was paired Read only, so it may revoke a grant but not stop running turns. */
  readonly readOnly?: boolean;
  /** The host's address as this browser reached it. */
  readonly origin: string;
  /** Starts and polls a provider sign-in over the session. */
  readonly providerOAuth: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  /**
   * Starts and polls organization device-code sign-in (Amazon Bedrock and
   * opted-in Azure AI Foundry) over the session for Full host-person sessions.
   */
  readonly providerDeviceSignIn?: ProviderDeviceSignInBridge["providerDeviceSignIn"];
  /**
   * The session, given only for a browser the host's own person paired at Full:
   * it offers the Claude and Codex tab, Permissions, Sync, and model-endpoint
   * organization sign-in. Absent or read-only, none of those are offered and
   * the host refuses the routes anyway.
   */
  readonly personPort?: RemoteProductPort;
  /** Folder browser for choosing a sync folder on a Full host-person session. */
  readonly folderBrowse?: Pick<FolderBrowseClient, "browse">;
  /** Sync status reader for paired Sync settings. */
  readonly syncStatus?: ReplicaSyncStatusClient;
  /** Replica membership client, offered only on a Full host-person session. */
  readonly replicaMembership?: ReplicaMembershipClient;
  /** Opts supported endpoints in or out of provider cloud jobs over the session. */
  readonly providerCloudSessionClient?: ProviderCloudSessionClient;
  /** Scans the paired computer for installed provider CLIs and connects them. */
  readonly discoveryClient?: DiscoveryClient;
  /** Only tabs supported over the desktop paired-computer channel. */
  readonly onlySections?: ReadonlySet<HostSettingsSection>;
}

/**
 * The host's Extensions, Providers and Paired devices settings in a browser
 * the host's own person paired, driven by clients that travel over the
 * session (maintainer decision, 2026-11-12). Extensions and Providers are the
 * sections a local window's Settings mounts. A
 * section is offered only where the matrix says the host forwards its routes,
 * and each is closed until asked for so the shell opens without its reads.
 * The Providers section takes a key only where the matrix says the host
 * forwards the credential routes; the key then travels in a request body to
 * the host's credential store and is never read back.
 */
export function RemoteHostSettings(props: RemoteHostSettingsProps) {
  return (
    <SettingsPageScope.Provider value="remote">
      <ComputerSettingsSections {...props} />
    </SettingsPageScope.Provider>
  );
}

function ComputerSettingsSections(props: RemoteHostSettingsProps) {
  const computerName =
    useSettingsDisplay().enabled && props.computerName ? "Paired computer" : props.computerName;
  const canAdminister = props.personPort !== undefined && props.readOnly !== true;
  const canManageSync =
    canAdminister &&
    props.replicaMembership !== undefined &&
    props.folderBrowse !== undefined &&
    props.syncStatus !== undefined;
  const sections = SECTIONS.filter((section) => {
    if (props.onlySections !== undefined && !props.onlySections.has(section.id)) return false;
    if (section.id === "permissions" || section.id === "compaction" || section.id === "threads")
      return canAdminister;
    if (section.id === "updates" && !canAdminister) return false;
    if (section.id === "claude-codex" && !canAdminister) return false;
    if (section.id === "orchestration") return canAdminister;
    if (section.id === "automatic-models") {
      return canAdminister && props.checkoutThreadClient !== undefined;
    }
    if (section.id === "desktop-recipes") {
      return (
        canAdminister &&
        (props.projectClient.executeProject !== undefined || props.desktopClient !== undefined)
      );
    }
    if (section.id === "sync") return canManageSync;
    if (section.id === "providers" || section.id === "harness") {
      return canAdminister && section.surface !== undefined && props.reachable.has(section.surface);
    }
    return section.surface !== undefined && props.reachable.has(section.surface);
  });
  const [open, setOpenSection] = useState<HostSettingsSection>();
  const linkedFromOutside = useContext(SettingsLinkedSetting);
  const [linkedRow, setLinkedRow] = useState<string>();
  const [endpointOpening, setEndpointOpening] = useState<EndpointOpening>();
  const setOpen = (section: HostSettingsSection | undefined, row?: string) => {
    setOpenSection(section);
    setLinkedRow(row);
    setEndpointOpening(undefined);
  };
  const openHarness = (opening?: EndpointOpening) => {
    setOpen("harness");
    setEndpointOpening(opening);
  };
  if (sections.length === 0) return null;
  const activeOpen = sections.some((section) => section.id === open) ? open : undefined;
  const providerKeyHost =
    props.readOnly !== true && props.reachable.has("provider-credentials")
      ? props.providerKeys
      : undefined;
  return (
    <section aria-label="Computer settings" className="remote-shell__device-panel min-w-0">
      <h2 className="remote-shell__section-title">
        Computer settings{computerName ? ` · ${computerName}` : ""}
      </h2>
      <div className="flex flex-wrap gap-1">
        {sections.map((section) => (
          <OctantButton
            aria-pressed={activeOpen === section.id}
            key={section.id}
            onClick={() => setOpen(activeOpen === section.id ? undefined : section.id)}
            size="sm"
            type="button"
            variant={activeOpen === section.id ? "secondary" : "ghost"}
          >
            {section.label}
          </OctantButton>
        ))}
      </div>
      {activeOpen === "connectors" ? (
        <ExtensionsSettingsView
          client={props.extensionClient}
          onOpenServers={() => setOpen("mcp-servers")}
          surface="connectors"
        />
      ) : null}
      {activeOpen === "mcp-servers" ? (
        <Suspense fallback={null}>
          {canAdminister && props.personPort !== undefined ? (
            <LazyRemoteMcpServers
              client={props.extensionClient}
              onOpenClaudeAndCodex={() => setOpen("claude-codex")}
              port={props.personPort}
              providerClient={props.providerClient}
            />
          ) : (
            <LazyMcpServersSettings client={props.extensionClient} />
          )}
        </Suspense>
      ) : null}
      {activeOpen === "claude-codex" && canAdminister && props.personPort !== undefined ? (
        <RemoteClaudeAndCodex
          onOpenRunAsItself={(accountId) => setOpen("providers", nativeSetupRowId(accountId))}
          port={props.personPort}
          providerClient={props.providerClient}
        />
      ) : null}
      {activeOpen === "skills" ? (
        <ExtensionsSettingsView client={props.extensionClient} surface="skills" />
      ) : null}
      {activeOpen === "devices" ? (
        <RemotePairedDevices
          client={props.pairedDevices}
          currentDeviceId={props.currentDeviceId}
          origin={props.origin}
        />
      ) : null}
      {activeOpen === "agents" ? (
        props.reachable.has("agent-access") ? (
          <RemoteAgentAccess
            client={props.agentGrants}
            origin={props.origin}
            projectClient={props.projectClient}
          />
        ) : (
          <RemoteAgentRevoke
            client={props.agentGrants}
            projectClient={props.projectClient}
            readOnly={props.readOnly === true}
          />
        )
      ) : null}
      {activeOpen === "diagnostics" && props.reachable.has("diagnostics") ? (
        <Suspense fallback={null}>
          <RemoteDiagnostics client={props.diagnosticsClient} />
        </Suspense>
      ) : null}
      {activeOpen === "permissions" && canAdminister && props.personPort !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteHostPermissions port={props.personPort} projectClient={props.projectClient} />
        </Suspense>
      ) : null}
      {activeOpen === "updates" && canAdminister && props.personPort !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteHostUpdates port={props.personPort} />
        </Suspense>
      ) : null}
      {activeOpen === "threads" && canAdminister && props.personPort !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemotePreferences section="threads" port={props.personPort} />
        </Suspense>
      ) : null}
      {activeOpen === "compaction" && canAdminister && props.personPort !== undefined ? (
        <Suspense fallback={null}>
          <RemoteCompaction client={props.providerClient} port={props.personPort} />
        </Suspense>
      ) : null}
      {activeOpen === "orchestration" && canAdminister && props.personPort !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteHostOrchestration
            onOpenProviders={() => setOpen("providers")}
            port={props.personPort}
            providerClient={props.providerClient}
          />
        </Suspense>
      ) : null}
      {activeOpen === "automatic-models" &&
      canAdminister &&
      props.personPort !== undefined &&
      props.checkoutThreadClient !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteHostAutomaticModels
            checkoutThreadClient={props.checkoutThreadClient}
            onOpenModelEndpoints={() => openHarness()}
            onOpenProviders={() => setOpen("providers")}
            port={props.personPort}
            providerClient={props.providerClient}
          />
        </Suspense>
      ) : null}
      {activeOpen === "desktop-recipes" &&
      canAdminister &&
      props.personPort !== undefined &&
      (props.projectClient.executeProject !== undefined || props.desktopClient !== undefined) ? (
        <Suspense fallback={null}>
          <LazyRemoteHostDesktopRecipes
            {...(props.desktopClient === undefined ? {} : { desktopClient: props.desktopClient })}
            {...(props.projectClient.executeProject === undefined
              ? {}
              : {
                  projectClient: {
                    bootstrap: props.projectClient.bootstrap,
                    executeProject: props.projectClient.executeProject,
                  },
                })}
          />
        </Suspense>
      ) : null}
      {activeOpen === "sync" &&
      canManageSync &&
      props.personPort !== undefined &&
      props.folderBrowse !== undefined &&
      props.syncStatus !== undefined &&
      props.replicaMembership !== undefined ? (
        <Suspense fallback={null}>
          <LazyRemoteHostSyncAndMirror
            folderBrowse={props.folderBrowse}
            membershipClient={props.replicaMembership}
            port={props.personPort}
            syncStatus={props.syncStatus}
          />
        </Suspense>
      ) : null}
      {(activeOpen === "providers" || activeOpen === "harness") &&
      canAdminister &&
      props.personPort !== undefined ? (
        <SecretStoresClientContext.Provider value={undefined}>
          <HostPlatformContext.Provider value={undefined}>
            <HostNetworkNameContext.Provider value={undefined}>
              <ProviderComputerNameContext.Provider value={computerName}>
                <SettingsLinkedSetting.Provider value={linkedRow ?? linkedFromOutside}>
                  <div className="flex min-w-0 flex-col gap-3">
                    <Suspense fallback={null}>
                      <RemoteProviderSettings
                        endpointOpening={endpointOpening}
                        onOpenHarness={openHarness}
                        page={activeOpen}
                        port={props.personPort}
                        providerDeviceSignIn={props.providerDeviceSignIn}
                        client={props.providerClient}
                        keyHost={providerKeyHost}
                        providerOAuth={props.providerOAuth}
                        {...(canAdminister &&
                        props.discoveryClient !== undefined &&
                        props.reachable.has("provider-discovery")
                          ? { discoveryClient: props.discoveryClient }
                          : {})}
                        {...(props.providerCloudSessionClient === undefined
                          ? {}
                          : { providerCloudSessionClient: props.providerCloudSessionClient })}
                      />
                    </Suspense>
                  </div>
                </SettingsLinkedSetting.Provider>
              </ProviderComputerNameContext.Provider>
            </HostNetworkNameContext.Provider>
          </HostPlatformContext.Provider>
        </SecretStoresClientContext.Provider>
      ) : null}
    </section>
  );
}

/**
 * Claude and Codex where the host's own person paired this browser: the host's
 * accounts come from its provider list, and the commands run on the host
 * through the session.
 */
function RemoteClaudeAndCodex(props: {
  readonly providerClient: ProviderClient;
  readonly port: RemoteProductPort;
  readonly onOpenRunAsItself: (accountId: string) => void;
}) {
  const controller = useProviderController({ client: props.providerClient });
  const accounts = controller.instances.flatMap((instance) =>
    instance.driverKind === "claude" || instance.driverKind === "codex"
      ? [
          {
            id: String(instance.id),
            displayName: instance.displayName,
            driverKind: instance.driverKind,
            nativeSetup: instance.nativeSetup !== false,
          },
        ]
      : [],
  );
  return (
    <Suspense fallback={null}>
      <LazyProviderTooling
        accounts={accounts}
        port={props.port}
        onOpenRunAsItself={props.onOpenRunAsItself}
      />
    </Suspense>
  );
}

function RemoteCompaction(props: {
  readonly client: ProviderClient;
  readonly port: RemoteProductPort;
}) {
  const controller = useProviderController({ client: props.client, hostBridge: null });
  return <LazyRemotePreferences section="compaction" port={props.port} controller={controller} />;
}

/**
 * Providers and Octant Harness of the paired computer. One component keeps
 * what both read, so going from one to the other reads nothing again.
 */
function RemoteProviderSettings(props: {
  readonly page: "providers" | "harness";
  readonly endpointOpening: EndpointOpening | undefined;
  readonly onOpenHarness: (opening?: EndpointOpening) => void;
  readonly port: RemoteProductPort;
  readonly providerDeviceSignIn: RemoteHostSettingsProps["providerDeviceSignIn"];
  readonly client: ProviderClient;
  readonly keyHost: ProviderKeyHost | undefined;
  readonly discoveryClient?: DiscoveryClient;
  readonly providerOAuth: RemoteHostSettingsProps["providerOAuth"];
  readonly providerCloudSessionClient?: ProviderCloudSessionClient;
}) {
  const keyHost = props.keyHost ?? null;
  const controller = useProviderController({
    client: props.client,
    hostBridge: keyHost,
  });
  const retryRef = useRef(controller.retry);
  retryRef.current = controller.retry;
  const afterScan = useCallback(() => retryRef.current(), []);
  const discovery = useDiscoveryController({
    ...(props.discoveryClient === undefined ? {} : { client: props.discoveryClient }),
    afterScan,
  });
  const shared = {
    port: props.port,
    providerController: controller,
    keyHost,
    externalUrlHost: undefined,
    discoveryController: props.discoveryClient === undefined ? undefined : discovery,
    providerOAuth: props.providerOAuth,
    providerDeviceSignIn: props.providerDeviceSignIn ?? null,
    ...(props.providerCloudSessionClient === undefined
      ? {}
      : { providerCloudSessionClient: props.providerCloudSessionClient }),
  };
  return props.page === "harness" ? (
    <LazyRemoteHarnessSettings {...shared} opening={props.endpointOpening} />
  ) : (
    <LazyRemoteProviderSetup {...shared} onOpenHarness={props.onOpenHarness} />
  );
}

/**
 * Settings › Agent access as a local window shows it, its commands sent over
 * the session instead of the desktop bridge. The host takes them only from a
 * device its own person paired and journals that device as the actor.
 */
function RemoteAgentAccess(props: {
  readonly client: AgentGrantClient;
  readonly origin: string;
  readonly projectClient: Pick<ProjectClient, "bootstrap">;
}) {
  const { client } = props;
  const projectNames = useProjectNames(props.projectClient);
  const administration = useMemo(
    () => ({
      agentAccessRequest: async (
        request:
          | { readonly kind: "list" }
          | { readonly kind: "command"; readonly command: AgentAccessCommand },
      ) => ({
        status: 200,
        body:
          request.kind === "list" ? await client.grants() : await client.command(request.command),
      }),
    }),
    [client],
  );
  return (
    <AgentAccessSettingsSection
      administration={administration}
      client={client}
      endpoints={{ pairedOrigin: props.origin }}
      projectNames={projectNames}
    />
  );
}

/**
 * The grant list with Revoke and nothing else, for a session that may end a
 * grant but not make or change one: revoking only takes authority away.
 */
function RemoteAgentRevoke(props: {
  readonly client: AgentGrantClient;
  readonly projectClient: Pick<ProjectClient, "bootstrap">;
  readonly readOnly: boolean;
}) {
  const projectNames = useProjectNames(props.projectClient);
  return (
    <AgentAccessSettingsSection
      canStopTurns={!props.readOnly}
      client={props.client}
      projectNames={projectNames}
    />
  );
}

/** The host's checkout and folder Project names by id, which a grant's scope names. */
function useProjectNames(
  projectClient: Pick<ProjectClient, "bootstrap">,
): ReadonlyMap<string, string> {
  const [projectNames, setProjectNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let current = true;
    void projectClient
      .bootstrap()
      .then((bootstrap) => {
        if (current)
          setProjectNames(
            new Map(
              bootstrap.active
                .filter((project) => project.type !== THREAD_ROUTE.text)
                .map((project) => [String(project.id), project.name]),
            ),
          );
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [projectClient]);
  return projectNames;
}
