import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import {
  decodeThreadMcpDiagnosticsView,
  type ExtensionEffectiveSnapshot,
  type ExtensionEffectiveStateQuery,
  type ExtensionSnapshot,
  type McpServerSignInView,
  type ThreadActiveTurnConnector,
  type ThreadConnectorReasonCode,
  type ThreadConnectorRuntimeState,
  type ThreadMcpDiagnosticsRequest,
  type ThreadMcpDiagnosticsView,
  type ThreadNextTurnConnector,
} from "@octant/contracts/extension-rpc";

type ExtensionPackageState = ExtensionSnapshot["packages"][number];
import type { ProviderToolDefinition } from "@octant/contracts";
import type { ExtensionProviderFamily, ExtensionSelection } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { CONNECTOR_PACKAGE_PREFIX, connectorById } from "@octant/domain";
import { resolveDraftExtensionReference, revalidateExtensionSelection } from "@octant/plugin-host";
import type { LiveTurnMcpSnapshot } from "../liveTurn/liveTurnRegistry";
import type { ExtensionInstallInfo } from "../persistence/extensionProjection";
import { selectMcpServer, type McpScopeComponentInspection } from "./agentPluginMcpSessionManager";
import { buildCatalogs, type ExtensionSelectionSubject } from "./folderlessExtensionResolver";
import { transportOf } from "./mcpServerConnections";
import {
  draftAddressing,
  rebindDraftSelections,
  type McpServerTransport,
} from "./selectedExtensions";
import { hostReasonSentence, planThreadMcpOffers } from "./threadMcpOfferPlanner";

export interface ThreadMcpDiagnosticsThread {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly lifecycle?: string;
  readonly projectId: ProjectId | null;
  readonly projectName?: string;
  readonly projectActive: boolean;
  readonly version: number;
  readonly createdAt?: string;
  readonly createdSequence?: number;
  readonly providerInstanceId: ExtensionSelectionSubject["providerInstanceId"];
  readonly modelId: ExtensionSelectionSubject["modelId"];
  readonly providerFamily: ExtensionProviderFamily;
  readonly carriesTools: boolean | "unknown";
  readonly toolsOff?: boolean;
  readonly windowsStrict?: boolean;
  readonly onServer?: boolean;
  readonly offeredExtensionIds: ReadonlyArray<string>;
  readonly projectOverrides: ReadonlyMap<string, ExtensionProjectOfferMode>;
}

export interface ThreadMcpDiagnosticsViewer {
  /** True only when the caller acts as the host's person (local window or Full person-paired device). */
  readonly actsAsHostPerson: boolean;
}

export interface ThreadMcpDiagnosticsOptions {
  readonly snapshot: () => ExtensionSnapshot;
  readonly resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  readonly readThread: (
    mode: ThreadRoute,
    threadId: string,
  ) => ThreadMcpDiagnosticsThread | undefined;
  readonly inspectScope: (
    scope: ExtensionEffectiveSnapshot["scope"],
    targets: ReadonlyArray<{
      readonly extensionId: string;
      readonly packageId: string;
      readonly componentId: string;
      readonly version: string;
      readonly digest: string;
    }>,
  ) => ReadonlyArray<McpScopeComponentInspection>;
  readonly liveTurnMcpSnapshot?: (threadId: string) => LiveTurnMcpSnapshot | undefined;
  /** Passive sign-in status read (reader-only: never polls or completes auth). */
  readonly signInStatus: (extensionId: string, componentId: string) => Promise<McpServerSignInView>;
  readonly addedInSettings: (sourceRef: string) => boolean;
  readonly readConfiguration: (
    packageState: ExtensionPackageState,
    componentId: string,
  ) => Promise<string>;
  readonly connectorOff?: (target: {
    readonly extensionId: string;
    readonly componentId: string;
  }) => Promise<boolean>;
  readonly extensionInstallInfo?: (extensionId: string) => ExtensionInstallInfo | undefined;
  readonly assessFixedToolContinuation?: (input: {
    readonly thread: ThreadMcpDiagnosticsThread;
    readonly nextTurn: ReadonlyArray<ThreadNextTurnConnector>;
    readonly toolDefinitionsByComponent: ReadonlyMap<string, ReadonlyArray<ProviderToolDefinition>>;
  }) => "continue" | "handoff-required" | "not-applicable" | "unknown";
}

function catalogRequiresSignIn(
  packageState: ExtensionPackageState,
  addedInSettings: (sourceRef: string) => boolean,
): boolean {
  if (!("sourceRef" in packageState.source) || !addedInSettings(packageState.source.sourceRef))
    return false;
  const slug = packageState.slug ?? "";
  if (!slug.startsWith(CONNECTOR_PACKAGE_PREFIX)) return false;
  return connectorById(slug.slice(CONNECTOR_PACKAGE_PREFIX.length))?.auth.kind === "sign-in";
}

function isLegacyAsanaSetup(
  packageState: ExtensionPackageState,
  addedInSettings: (sourceRef: string) => boolean,
  configuration: string,
  displayName: string,
  componentId: string,
): boolean {
  if (!catalogRequiresSignIn(packageState, addedInSettings)) return false;
  if (packageState.slug !== "connector-asana") return false;
  try {
    const parsed: unknown = JSON.parse(configuration);
    const servers =
      typeof parsed === "object" && parsed !== null && "mcpServers" in parsed
        ? parsed.mcpServers
        : undefined;
    if (typeof servers !== "object" || servers === null) return false;
    const entry = selectMcpServer(
      Object.entries(servers).map(([name, value]: [string, unknown]) => ({ name, value })),
      displayName,
      componentId,
    )?.value;
    return (
      typeof entry === "object" &&
      entry !== null &&
      "url" in entry &&
      entry.url === "https://mcp.asana.com/mcp"
    );
  } catch {
    return false;
  }
}

function signInRequiresAction(
  signIn: McpServerSignInView,
  signInRequired: boolean,
  failureSignInOffered: boolean,
):
  | { readonly needsSignIn: true; readonly code: "needs-sign-in" | "client-setup-required" }
  | { readonly needsSignIn: false; readonly blockedByBroker?: true } {
  if (signIn.kind === "client-setup-required") {
    return { needsSignIn: true, code: "client-setup-required" };
  }
  if (
    signIn.kind === "sign-in-again" ||
    signIn.kind === "awaiting-consent" ||
    signIn.kind === "awaiting-device-code" ||
    signIn.kind === "status-unavailable" ||
    signIn.kind === "cancel-pending"
  ) {
    return { needsSignIn: true, code: "needs-sign-in" };
  }
  if (signIn.kind === "signed-out" && (signInRequired || failureSignInOffered)) {
    return { needsSignIn: true, code: "needs-sign-in" };
  }
  if (signIn.kind === "refused" && signInRequired) {
    return { needsSignIn: false, blockedByBroker: true };
  }
  return { needsSignIn: false };
}

function mapCurrentRuntimeForActive(
  pkg: ExtensionPackageState | undefined,
  componentId: string,
  inspected: McpScopeComponentInspection | undefined,
): ThreadConnectorRuntimeState {
  const comp = pkg?.components.find((entry) => String(entry.component.id) === componentId);
  if (
    comp !== undefined &&
    (!comp.activation.pluginDesired ||
      !comp.activation.componentDesired ||
      (comp.effectiveState.kind === "blocked" &&
        (comp.effectiveState.reason === "plugin-disabled" ||
          comp.effectiveState.reason === "component-disabled")))
  ) {
    return "off";
  }
  if (comp?.effectiveState.kind === "blocked") return "blocked";
  return inspected?.runtimeState ?? "cold";
}

/**
 * Passive, scope-isolated diagnostics reader shared by the thread Connectors
 * popover and the narrowed `octant_connectors` `inspect` tool.
 *
 * Strictly read-only: never connects, probes, reconciles, starts processes,
 * polls OAuth, prompts for approval, writes to the journal, or prunes caches.
 */
export function createThreadMcpDiagnosticsReader(
  options: ThreadMcpDiagnosticsOptions,
): (
  request: ThreadMcpDiagnosticsRequest,
  viewer: ThreadMcpDiagnosticsViewer,
) => Promise<ThreadMcpDiagnosticsView | undefined> {
  return async (request, viewer) => {
    const thread = options.readThread(request.mode, request.threadId);
    if (thread === undefined) return undefined;

    const snapshot = options.snapshot();
    const scope: ExtensionEffectiveStateQuery["scope"] = {
      hostId: LOCAL_HOST_ID,
      mode: thread.mode,
      projectId: thread.projectId,
      threadId: thread.threadId,
      providerFamily: thread.providerFamily,
    };
    const effective = options.resolveEffectiveState(snapshot, { scope });
    const { addressing } = buildCatalogs(snapshot, effective, {
      mode: thread.mode,
      threadId: thread.threadId,
      projectId: thread.projectId === null ? null : String(thread.projectId),
      threadVersion: thread.version,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    });

    const rawSelections: ReadonlyArray<ExtensionSelection> = request.selections ?? [];
    const rebound =
      thread.mode === THREAD_ROUTE.text
        ? rawSelections
        : rebindDraftSelections(rawSelections, addressing.epoch, () =>
            draftAddressing(
              options.resolveEffectiveState,
              snapshot,
              effective,
              thread,
              thread.mode,
            ),
          ).flatMap((result) => (result.kind === "selected" ? [result.selection] : []));
    const carried = rebound.filter(
      (selection) =>
        revalidateExtensionSelection(selection, addressing, "provider-handoff").kind === "selected",
    );

    const draftReferences: Array<{
      readonly reference: string;
      readonly extensionId: string;
      readonly componentId: string;
    }> = [];
    for (const reference of request.references ?? []) {
      const resolved = resolveDraftExtensionReference(reference, addressing, "draft");
      if (
        resolved.kind === "selected" &&
        resolved.selection.kind === "plugin" &&
        resolved.selection.componentId !== undefined
      ) {
        draftReferences.push({
          reference,
          extensionId: String(resolved.selection.extensionId),
          componentId: String(resolved.selection.componentId),
        });
      }
    }

    const activeSnapshot = options.liveTurnMcpSnapshot?.(thread.threadId);

    // Gather ONLY the extension IDs relevant to this thread (never unrelated installations).
    const relevantExtensionIds = new Set<string>([
      ...carried.flatMap((selection) =>
        selection.kind === "plugin" ? [String(selection.extensionId)] : [],
      ),
      ...draftReferences.map((ref) => ref.extensionId),
      ...(thread.mode === THREAD_ROUTE.text ? [] : [...thread.projectOverrides.keys()]),
      ...thread.offeredExtensionIds,
      ...(activeSnapshot?.servers.map((server) => server.extensionId) ?? []),
    ]);

    const installInfoByExtension = new Map<string, ExtensionInstallInfo>();
    if (options.extensionInstallInfo !== undefined) {
      for (const extId of relevantExtensionIds) {
        const info = options.extensionInstallInfo(extId);
        if (info !== undefined) installInfoByExtension.set(extId, info);
      }
    }

    // Read transport, Agent access Off, sign-in status, and inspectScope ONLY for
    // the thread-relevant MCP components.
    const transportByComponent = new Map<string, McpServerTransport>();
    const agentAccessOffByComponent = new Map<string, boolean>();
    const signInByComponent = new Map<string, McpServerSignInView>();
    const configByComponent = new Map<string, string>();
    const inspectTargets: Array<{
      readonly extensionId: string;
      readonly packageId: string;
      readonly componentId: string;
      readonly version: string;
      readonly digest: string;
    }> = [];
    const packageByExt = new Map<string, ExtensionPackageState>();

    for (const pkg of snapshot.packages) {
      const extId = String(pkg.extensionId);
      if (!relevantExtensionIds.has(extId)) continue;
      packageByExt.set(extId, pkg);
      for (const entry of pkg.components) {
        if (entry.component.kind !== "mcp-server") continue;
        const compId = String(entry.component.id);
        const key = `${extId}/${compId}`;
        inspectTargets.push({
          extensionId: extId,
          packageId: String(pkg.packageId),
          componentId: compId,
          version: pkg.version,
          digest: pkg.digest,
        });
        const [config, signIn, accessOff] = await Promise.all([
          options.readConfiguration(pkg, compId).catch(() => ""),
          options
            .signInStatus(extId, compId)
            .catch((): McpServerSignInView => ({ kind: "not-applicable" })),
          options.connectorOff === undefined
            ? Promise.resolve(false)
            : options.connectorOff({ extensionId: extId, componentId: compId }).catch(() => true),
        ]);
        configByComponent.set(key, config);
        transportByComponent.set(key, transportOf(config, entry.component.displayName, compId));
        signInByComponent.set(key, signIn);
        agentAccessOffByComponent.set(key, accessOff);
      }
    }

    const inspectedList = options.inspectScope(scope, inspectTargets);
    const inspectedByComponent = new Map(
      inspectedList.map((entry) => [`${entry.extensionId}/${entry.componentId}`, entry]),
    );

    const plan = planThreadMcpOffers({
      mode: thread.mode,
      threadId: thread.threadId,
      projectId: thread.projectId === null ? null : String(thread.projectId),
      ...(thread.createdAt === undefined ? {} : { threadCreatedAt: thread.createdAt }),
      ...(thread.createdSequence === undefined
        ? {}
        : { threadCreatedSequence: thread.createdSequence }),
      addressing,
      snapshot,
      effectiveSnapshot: effective,
      explicitSelections: carried,
      draftReferences,
      projectOverrides: thread.projectOverrides,
      offeredExtensionIds: thread.offeredExtensionIds,
      carriesTools: thread.carriesTools,
      ...(thread.toolsOff === true ? { toolsOff: true } : {}),
      ...(thread.windowsStrict === true ? { windowsStrict: true } : {}),
      ...(thread.onServer === true ? { onServer: true } : {}),
      transportByComponent,
      agentAccessOffByComponent,
      installInfoByExtension,
    });

    const nextTurn: ThreadNextTurnConnector[] = plan.items.map((item) => {
      const key = `${item.extensionId}/${item.componentId}`;
      const pkg = packageByExt.get(item.extensionId);
      const inspected = inspectedByComponent.get(key);
      const signIn = signInByComponent.get(key) ?? { kind: "not-applicable" as const };
      const config = configByComponent.get(key) ?? "";
      const catalogSignIn =
        pkg !== undefined && catalogRequiresSignIn(pkg, options.addedInSettings);
      const legacyAsana =
        pkg !== undefined &&
        isLegacyAsanaSetup(pkg, options.addedInSettings, config, item.serverName, item.componentId);

      const liveState = inspected?.runtimeState ?? "cold";
      const toolsKnown = liveState === "live-connected" || liveState === "cached-deferred";
      const toolNames = toolsKnown ? [...(inspected?.toolNames ?? [])] : [];
      const toolsSource = toolsKnown ? (inspected?.toolsSource ?? "unknown") : "unknown";
      const checkedAt = inspected?.observedAt ?? inspected?.cachedAt;

      let eligible = item.eligible;
      let reasonCode: ThreadConnectorReasonCode = item.reasonCode;
      let runtimeState: ThreadConnectorRuntimeState = liveState;
      let needsSignIn = false;

      if (legacyAsana) {
        eligible = false;
        reasonCode = "catalog-setup-changed";
        runtimeState = "blocked";
      } else if (!item.eligible) {
        if (reasonCode === "plugin-disabled" || reasonCode === "component-disabled") {
          runtimeState = "off";
        } else if (
          reasonCode === "untrusted" ||
          reasonCode === "review-required" ||
          reasonCode === "incompatible" ||
          reasonCode === "quarantined" ||
          reasonCode === "broken" ||
          reasonCode === "host-prohibited" ||
          reasonCode === "scope-prohibited" ||
          reasonCode === "unavailable"
        ) {
          runtimeState = "blocked";
        }
      } else {
        const authCheck = signInRequiresAction(
          signIn,
          catalogSignIn,
          inspected?.failureSignInOffered === true,
        );
        if (authCheck.needsSignIn && liveState !== "live-connected") {
          eligible = false;
          needsSignIn = true;
          reasonCode = authCheck.code;
          runtimeState = "needs-sign-in";
        } else if (
          !authCheck.needsSignIn &&
          authCheck.blockedByBroker &&
          liveState !== "live-connected"
        ) {
          eligible = false;
          reasonCode = "unavailable";
          runtimeState = "blocked";
        } else if (liveState === "failed") {
          eligible = false;
          reasonCode = "connection-failed";
          runtimeState = "failed";
        } else if (liveState === "cold" || liveState === "connecting") {
          eligible = true;
          reasonCode = "eligible-cold-cache";
          runtimeState = liveState;
        } else {
          eligible = true;
          reasonCode = "eligible";
          runtimeState = liveState;
        }
      }

      return {
        extensionId: item.extensionId as never,
        packageId: item.packageId as never,
        componentId: item.componentId as never,
        packageName: item.packageName,
        serverName: item.serverName,
        transport: item.transport,
        source: item.source,
        projectOverride: item.projectOverride,
        offeredInThisThread: item.offeredInThisThread,
        eligible,
        reasonCode,
        reason: hostReasonSentence(reasonCode),
        runtimeState,
        toolsKnown,
        toolNames,
        toolsSource,
        needsSignIn,
        ...(checkedAt === undefined ? {} : { checkedAt: checkedAt as never }),
        ...(item.hiddenFromAgent === true ? { hiddenFromAgent: true } : {}),
      };
    });

    const activeTurn =
      activeSnapshot === undefined
        ? undefined
        : {
            turnStartedAt: activeSnapshot.turnStartedAt,
            servers: activeSnapshot.servers.map((attached): ThreadActiveTurnConnector => {
              const key = `${attached.extensionId}/${attached.componentId}`;
              return {
                extensionId: attached.extensionId as never,
                packageId: attached.packageId as never,
                componentId: attached.componentId as never,
                packageName: attached.packageName,
                serverName: attached.serverName,
                source: attached.source,
                runtimeAtStart: attached.runtimeAtStart,
                currentRuntimeState: mapCurrentRuntimeForActive(
                  packageByExt.get(attached.extensionId),
                  attached.componentId,
                  inspectedByComponent.get(key),
                ),
                toolNames: [...attached.toolNames],
              };
            }),
          };

    const providerCarriesTools =
      thread.carriesTools === true
        ? ("supported" as const)
        : thread.carriesTools === false
          ? ("unsupported" as const)
          : ("unknown" as const);

    const toolDefinitionsByComponent = new Map<string, ReadonlyArray<ProviderToolDefinition>>();
    for (const [key, inspected] of inspectedByComponent) {
      if (inspected.toolDefinitions !== undefined) {
        toolDefinitionsByComponent.set(key, inspected.toolDefinitions);
      }
    }

    const fixedToolContinuation =
      options.assessFixedToolContinuation?.({ thread, nextTurn, toolDefinitionsByComponent }) ??
      "not-applicable";

    const canEditProjectOverride =
      viewer.actsAsHostPerson &&
      thread.mode !== THREAD_ROUTE.text &&
      thread.projectId !== null &&
      thread.projectActive;

    return decodeThreadMcpDiagnosticsView({
      mode: thread.mode,
      threadId: thread.threadId,
      projectId: thread.projectId,
      ...(thread.projectName === undefined ? {} : { projectName: thread.projectName }),
      canEditProjectOverride,
      canSignIn: viewer.actsAsHostPerson,
      providerCarriesTools,
      fixedToolContinuation,
      ...(activeTurn === undefined ? {} : { activeTurn }),
      nextTurn,
    });
  };
}
