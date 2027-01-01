import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { constants, realpathSync } from "node:fs";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { access, mkdtemp, open, realpath, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, isAbsolute, join, relative, win32 } from "node:path";
import { googleWorkspaceServiceForResource, isToolAllowedByAllowlist } from "@octant/domain";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";
import {
  FORGE_CONNECTOR_MERGE_REFUSAL,
  forgeConnectorToolChanges,
} from "@octant/domain/forge-shell-change-policy";
import type { AnySchema, ValidateFunction } from "ajv";
import type { AgentPluginsMcpLaunchSpec } from "@octant/plugin-host/agent-plugins";
import type {
  ExtensionEffectiveSnapshot,
  ExtensionSnapshot,
  GoogleToolApproval,
  GoogleToolApprovalChoice,
} from "@octant/contracts/extension-rpc";
import {
  decodeProviderToolAnswer,
  decodeProviderToolDefinition,
  type ProviderToolDefinition,
  type ContentProvenance,
  type ShieldWatcherLabel,
  type WindowId,
} from "@octant/contracts";
import {
  CONNECTOR_APP_TOOL_RESULT_MAX_BYTES,
  type ConnectorAppToolCallOutcome,
  type ConnectorAppToolCallRefusal,
  type ConnectorAppToolCallRequest,
} from "@octant/contracts/connector-apps";
import type { ExtensionToolReach } from "@octant/domain/extension-tool-grant-policy";
import { watchedTextOf, watchOutsideContent } from "@octant/domain/shield-watcher-policy";
import {
  connectAgentPluginMcpSession,
  McpHttpStatusError,
  McpJsonRpcError,
  type AgentPluginMcpSession,
  type AgentPluginMcpStdioProcessPort,
  type McpAppPageRead,
  type McpToolAudience,
  type McpToolDefinition,
} from "./agentPluginMcpClient";
import {
  connectorAppPageDigest,
  type ConnectorAppCapture,
} from "../persistence/threadConnectorAppStore";
import {
  approvedWindowsMcpHostDirectories,
  prepareAgentPluginMcpRuntime,
} from "./agentPluginMcpRuntime";
import { startHostAllowListProxy } from "./hostAllowListProxy";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import { recordShieldWatcherLabels } from "../providers/appManagedToolTaint";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type { ExtensionPackageStore } from "./extensionPackageStore";
import type {
  ExtensionToolExecutionPort,
  ExtensionToolThread,
} from "./folderlessExtensionResolver";
import type { ConnectorAccessTarget } from "./connectorAccessStore";
import { isMcpInputRequired, readGoogleMcpForm } from "./googleMcpForm";
import {
  GOOGLE_REFERENCE_TOOL,
  googleEditorTools,
  googleToolReferenceSet,
  type GoogleToolReference,
} from "./googleMcpToolReference";
import type { ExtensionRuntimeStartInput, ExtensionSupervisor } from "./extensionSupervisor";

export interface AgentPluginMcpSessionKey {
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly version: string;
  readonly digest: string;
  readonly configurationEntryPoint: string;
  readonly scope: ExtensionEffectiveSnapshot["scope"];
}

interface McpSessionAuthentication {
  readonly googleReadOnly?: true;
  readonly googleGrantCurrent?: () => boolean;
  readonly check: () => Promise<"unchanged" | "changed" | "unavailable">;
  readonly rejected: () => Promise<void>;
}

interface PreparedMcpTool {
  readonly listed: McpToolDefinition;
  readonly providerDefinition: ProviderToolDefinition;
  /** No executor is installed for native update references. */
  readonly validateInput?: ValidateFunction<unknown>;
}

/**
 * Complete, validated tool listing cached in memory for an equivalent local
 * stdio MCP server launch. Never stores raw secrets, approvals, call results,
 * live processes, or thread-qualified tool names.
 */
interface CachedStdioToolCatalog {
  readonly cacheKey: string;
  readonly catalogDigest: string;
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly version: string;
  readonly digest: string;
  readonly serverName: string;
  readonly reach: ExtensionToolReach;
  readonly tools: ReadonlyArray<McpToolDefinition>;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
}

/**
 * Scope-bound view of a deferred local stdio MCP server whose tools came from
 * an unexpired, equivalent in-memory catalog cache entry. No process is running
 * until a first tool call starts and validates a live supervised session.
 */
interface DeferredStdioSessionRecord extends AgentPluginMcpSessionKey {
  readonly target: AgentPluginMcpSessionTarget;
  readonly cacheKey: string;
  readonly catalogDigest: string;
  readonly serverName: string;
  readonly tools: ReadonlyArray<PreparedMcpTool>;
  readonly reach: ExtensionToolReach;
  readonly strict: boolean;
  readonly allowNetwork?: true;
  readonly askEveryCall: ReadonlyArray<string>;
  readonly authenticationGeneration: number;
  readonly toolDefinitionDigests: ReadonlyMap<string, string>;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
  readonly abortController: AbortController;
}

interface PreparedTargetLaunch {
  readonly launch: AgentPluginsMcpLaunchSpec;
  readonly relaxedStdio: boolean;
  readonly service: ReturnType<typeof googleWorkspaceServiceForResource>;
  readonly editor: ReturnType<typeof googleEditorTools>;
  readonly documentTurn: boolean;
}

export interface AgentPluginMcpSessionRecord extends AgentPluginMcpSessionKey {
  readonly target: AgentPluginMcpSessionTarget;
  readonly connectedAt: string;
  readonly serverName: string;
  readonly session: AgentPluginMcpSession;
  readonly tools: ReadonlyArray<PreparedMcpTool>;
  readonly reach: ExtensionToolReach;
  readonly strict: boolean;
  readonly allowNetwork?: true;
  readonly askEveryCall: ReadonlyArray<string>;
  readonly authenticationGeneration: number;
  readonly authentication?: McpSessionAuthentication;
  /** Host-attested connection whose Google tool descriptions this session holds. */
  readonly referenceSource?: string;
  readonly googleEditor?: true;
  /** Each tool's definition digest, taken once from the listing at connect. */
  readonly toolDefinitionDigests: ReadonlyMap<string, string>;
}

/**
 * One MCP tool call as the host must judge it: who asks, which tool of which
 * package version, how that tool was listed when its session connected, and
 * where its server can reach.
 */
export interface ExtensionToolCall {
  readonly windowId: WindowId;
  readonly thread: ExtensionToolThread;
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly serverName: string;
  readonly version: string;
  readonly digest: string;
  readonly definitionDigest: string;
  readonly reach: ExtensionToolReach;
  /** True when the catalog lists this tool as ask-every-call. */
  readonly askEveryCall?: boolean;
  /** Check existing coverage for a local listing read, without requesting permission to run it. */
  readonly referenceOnly?: true;
  /** The tool marks itself read-only; only an app's call reads it. */
  readonly readOnly?: true;
  readonly providerToolName: string;
  readonly mcpToolName: string;
  readonly inputJson: string;
  readonly signal?: AbortSignal;
}

/**
 * Scope-isolated, strictly read-only inspection of one server component inside
 * one authority scope. Never connects, probes, authenticates, or prunes caches.
 */
export interface McpScopeComponentInspection {
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly runtimeState: "live-connected" | "connecting" | "cached-deferred" | "cold" | "failed";
  readonly toolsSource: "live" | "cached" | "unknown";
  readonly toolNames: ReadonlyArray<string>;
  /**
   * Provider-facing tool definitions currently live or cached for this scope,
   * read passively without pruning or starting any server.
   */
  readonly toolDefinitions?: ReadonlyArray<ProviderToolDefinition>;
  readonly observedAt?: string;
  readonly cachedAt?: string;
  readonly expiresAt?: string;
  readonly failureSignInOffered?: true;
}

/** What the manager last saw of one server, for the Settings connection listing. */
export interface McpConnectionObservation {
  readonly extensionId: string;
  readonly componentId: string;
  readonly state: "connected" | "connecting" | "failed" | "idle";
  readonly reason?: string;
  readonly at?: string;
  /** The failure was a server the person added by hand refusing with an OAuth sign-in on offer. */
  readonly signInOffered?: true;
  /** What an open connection last listed; absent when none is open. */
  readonly tools?: ReadonlyArray<string>;
}

function pick(
  target: Pick<AgentPluginMcpSessionKey, "extensionId" | "componentId">,
): Pick<McpConnectionObservation, "extensionId" | "componentId"> {
  return { extensionId: String(target.extensionId), componentId: String(target.componentId) };
}

/** What a sign-in change did to the component's grant, when it knows. */
export interface McpAuthenticationChange {
  readonly grant: "unchanged";
}

/** A component the manager should keep connected, with the server name its mcp.json uses. */
type AgentPluginMcpSessionTarget = AgentPluginMcpSessionKey & {
  readonly serverNameHint: string;
  /** Package source reference when present, for rechecking host-managed options before lazy start. */
  readonly sourceRef?: string;
  /** True for a package the host wrote for a server the person added by hand. */
  readonly userAdded: boolean;
  /**
   * Of those, one the person typed in themselves, not a catalog connector or
   * a local setup the host wrote for them: the catalog says how those sign
   * in, so a refusal never makes them offer a sign-in of its own.
   */
  readonly addedByHand?: true;
  /**
   * The hosts a stdio server may reach through the host's proxy, from the
   * bundled catalog entry the host's own store vouches for. Never read from
   * the package.
   */
  readonly egressHosts?: ReadonlyArray<string>;
  /** Tool names the catalog entry lists as ask-every-call, from the same vouched source. */
  readonly askEveryCall?: ReadonlyArray<string>;
  /**
   * The server keeps one login in its plugin data, which two processes must not
   * share (a second refresh revokes it), so at most one process runs at a time.
   */
  readonly exclusive?: true;
  /** Whether the active thread/host posture requires Strict confinement. */
  readonly strict: boolean;
  /** Opt-in outbound network access for a hand-added stdio server outside Strict. */
  readonly allowNetwork?: true;
};

export interface AgentPluginMcpSessionManagerOptions {
  readonly bindUserAddedAuthentication?: (
    launch: AgentPluginsMcpLaunchSpec,
    target: Pick<AgentPluginMcpSessionKey, "extensionId" | "componentId">,
  ) => Promise<McpSessionAuthentication | undefined>;
  readonly store: Pick<
    ExtensionPackageStore,
    "contentRoot" | "readVerifiedConfiguration" | "pluginDataRoot"
  >;
  readonly fetch?: typeof globalThis.fetch;
  readonly connectionTimeoutMs?: number;
  readonly toolCallTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  /** Lifetime for cached validated stdio MCP tool catalogs in memory (default 10 minutes). */
  readonly toolCatalogCacheTtlMs?: number;
  /** Maximum cached validated stdio MCP tool catalogs kept in memory (default 64; 0 disables). */
  readonly toolCatalogCacheMaxEntries?: number;
  /**
   * Identifies a Code scope's checkout context (such as repository + binding
   * revision + checkout id) so cached stdio tool catalogs are never shared
   * across different checkouts unless equivalence is proven. Returning
   * `undefined` for a Code scope treats equivalence as unknown and uses normal
   * discovery.
   */
  readonly checkoutContextForScope?: (
    scope: ExtensionEffectiveSnapshot["scope"],
  ) => string | undefined;
  readonly stdioSupervisor?: Pick<ExtensionSupervisor, "startInteractive">;
  readonly baseEnv?: Readonly<Record<string, string>>;
  /** The host platform; determines which confinement profile and executable checks apply. */
  readonly platform?: NodeJS.Platform;
  /** Creates a fresh private temporary directory for a confined Windows MCP launch. */
  readonly createTemporaryDirectory?: () => Promise<string>;
  readonly authorizeToolCall?: (call: ExtensionToolCall) => Promise<boolean>;
  /** Decides a call a connector app's page asked for; without it every such call is declined. */
  readonly authorizeAppToolCall?: (call: ExtensionToolCall) => Promise<boolean>;
  readonly authorizeGoogleToolCall?: (
    call: ExtensionToolCall,
    approval: GoogleToolApproval,
  ) => Promise<GoogleToolApprovalChoice | undefined>;
  readonly connectorCallsOff?: (target: ConnectorAccessTarget) => Promise<boolean>;
  /**
   * Whether the thread's Project lets agents merge: false only for a Code
   * Project whose Agents may merge switch is off or cannot be read. A model's
   * call to a GitHub connector's merge tool is refused while it is false, at
   * every access level, as Octant's own merge tool holds the switch.
   */
  readonly agentsMayMerge?: (threadId: string) => boolean;
  readonly connectorResultSource?: (
    target: ConnectorAccessTarget,
  ) => Promise<ContentProvenance["connectorSource"]>;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly uuid?: () => string;
  /** The clock for when a connection opened or failed, as Settings shows it. */
  readonly now?: () => Date;
  /**
   * Fills in the secret references in a launch for a package the host wrote
   * for a server the person added by hand. Only a package the host's own
   * store vouches for (`isUserAddedSource`, by source reference, since an
   * installed manifest's source kind is not trustworthy) is offered the
   * broker: a third-party package never gets to name a secret.
   */
  readonly isUserAddedSource?: (sourceRef: string) => boolean;
  /** Whether that package is a server the person typed in, not a catalog connector or local setup. */
  readonly addedByHandSource?: (sourceRef: string) => boolean;
  /** Whether the person explicitly opted a hand-added stdio server into outbound network outside Strict. */
  readonly allowNetworkForSource?: (sourceRef: string) => boolean;
  /**
   * Whether the scope runs under Strict. Defaults to true (fail closed) so
   * callers must explicitly supply the host/thread posture to allow non-Strict
   * trusted stdio ergonomics.
   */
  readonly strictForScope?: (scope: ExtensionEffectiveSnapshot["scope"]) => boolean;
  /** Host search PATH used only for hand-added stdio launchers outside Strict. */
  readonly hostPath?: string;
  /** The catalog's listed hosts for a package the host wrote for a command connector. */
  readonly egressHostsForSource?: (sourceRef: string) => ReadonlyArray<string> | undefined;
  readonly askEveryCallForSource?: (sourceRef: string) => ReadonlyArray<string> | undefined;
  readonly exclusiveForSource?: (sourceRef: string) => boolean;
  readonly resolveUserAddedSecrets?: (
    launch: AgentPluginsMcpLaunchSpec,
    target: { readonly extensionId: string; readonly componentId: string },
  ) => Promise<AgentPluginsMcpLaunchSpec>;
}

/**
 * Connects Agent Plugins MCP servers for effective components and exposes tools
 * for chat execution. Continues after individual server failures.
 */
export class AgentPluginMcpSessionManager {
  readonly #store: AgentPluginMcpSessionManagerOptions["store"];
  readonly #fetch: typeof globalThis.fetch | undefined;
  readonly #connectionTimeoutMs: number;
  readonly #toolCallTimeoutMs: number;
  readonly #idleTimeoutMs: number;
  readonly #toolCatalogCacheTtlMs: number;
  readonly #toolCatalogCacheMaxEntries: number;
  readonly #checkoutContextForScope:
    | AgentPluginMcpSessionManagerOptions["checkoutContextForScope"]
    | undefined;
  readonly #cacheKeySecret: Buffer = randomBytes(32);
  readonly #stdioToolCatalogCache = new Map<string, CachedStdioToolCatalog>();
  readonly #deferredSessions = new Map<string, DeferredStdioSessionRecord>();
  readonly #stdioSupervisor: Pick<ExtensionSupervisor, "startInteractive"> | undefined;
  readonly #baseEnv: Readonly<Record<string, string>>;
  readonly #platform: NodeJS.Platform;
  readonly #createTemporaryDirectory: (() => Promise<string>) | undefined;
  readonly #authorizeToolCall: AgentPluginMcpSessionManagerOptions["authorizeToolCall"];
  readonly #authorizeAppToolCall: AgentPluginMcpSessionManagerOptions["authorizeAppToolCall"];
  readonly #authorizeGoogleToolCall: AgentPluginMcpSessionManagerOptions["authorizeGoogleToolCall"];
  readonly #connectorCallsOff: AgentPluginMcpSessionManagerOptions["connectorCallsOff"];
  readonly #agentsMayMerge: AgentPluginMcpSessionManagerOptions["agentsMayMerge"];
  readonly #connectorResultSource: AgentPluginMcpSessionManagerOptions["connectorResultSource"];
  readonly #recordExternalContentIngestion: AgentPluginMcpSessionManagerOptions["recordExternalContentIngestion"];
  readonly #uuid: () => string;
  readonly #isUserAddedSource: AgentPluginMcpSessionManagerOptions["isUserAddedSource"];
  readonly #addedByHandSource: AgentPluginMcpSessionManagerOptions["addedByHandSource"];
  readonly #allowNetworkForSource: AgentPluginMcpSessionManagerOptions["allowNetworkForSource"];
  readonly #strictForScope: (scope: ExtensionEffectiveSnapshot["scope"]) => boolean;
  readonly #hostPath: string;
  readonly #egressHostsForSource: AgentPluginMcpSessionManagerOptions["egressHostsForSource"];
  readonly #askEveryCallForSource: AgentPluginMcpSessionManagerOptions["askEveryCallForSource"];
  readonly #exclusiveForSource: AgentPluginMcpSessionManagerOptions["exclusiveForSource"];
  /** Packages whose one process is running or starting, by package and component. */
  readonly #exclusiveHolders = new Set<string>();
  readonly #resolveUserAddedSecrets: AgentPluginMcpSessionManagerOptions["resolveUserAddedSecrets"];
  readonly #bindUserAddedAuthentication: AgentPluginMcpSessionManagerOptions["bindUserAddedAuthentication"];
  readonly #sessions = new Map<string, AgentPluginMcpSessionRecord>();
  readonly #desired = new Map<string, AgentPluginMcpSessionTarget>();
  readonly #authenticationGenerations = new Map<string, number>();
  readonly #connections = new Map<
    string,
    {
      readonly target: AgentPluginMcpSessionTarget;
      readonly generation: number;
      readonly controller: AbortController;
      readonly promise: Promise<void>;
      readonly expectedDeferred?: DeferredStdioSessionRecord;
      eager: boolean;
      waiters: number;
    }
  >();
  readonly #idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Active in-flight tool/resource calls per live session; holds idle retirement. */
  readonly #inFlightCalls = new Map<AgentPluginMcpSessionRecord, number>();
  /**
   * Authority scopes (a scope includes its thread) with a tool call waiting
   * for a person's approval, and how many. While one waits, none of that
   * scope's sessions idle out: the turn's tool set was fixed at its start,
   * so a connector that idled out under a long approval would refuse the
   * turn's next call to it, and the person's late approval would find the
   * asking session gone. The hold delays only idle retirement.
   */
  readonly #awaitingAuthorization = new Map<string, number>();
  /**
   * Each session's waiting authorizations. A session retired while one waits
   * (disabled, its authentication changed, reconciled away, drained, its
   * transport lost) withdraws the ask and gives back its share of the scope's
   * hold at once, so an obsolete prompt neither lingers in Needs you nor
   * keeps the scope's other sessions from idling out.
   */
  readonly #authorizations = new Map<
    AgentPluginMcpSessionRecord,
    Set<{ readonly withdraw: () => void }>
  >();
  readonly #toolIndex = new Map<
    string,
    { readonly sessionKey: string; readonly toolName: string }
  >();
  readonly #failures = new Map<
    string,
    {
      readonly target: AgentPluginMcpSessionKey;
      readonly reason: string;
      readonly at: string;
      readonly signInOffered?: true;
    }
  >();
  readonly #now: () => Date;
  /**
   * When each server last opened a session in any scope or version, keyed
   * by extension and component. Kept after an idle close so Settings can say
   * when it last worked; dropped with the component.
   */
  readonly #lastConnected = new Map<
    string,
    { readonly target: AgentPluginMcpSessionKey; readonly at: string }
  >();

  constructor(options: AgentPluginMcpSessionManagerOptions) {
    this.#store = options.store;
    this.#fetch = options.fetch;
    this.#connectionTimeoutMs = options.connectionTimeoutMs ?? 5_000;
    this.#toolCallTimeoutMs = boundedTimeout(options.toolCallTimeoutMs, 30_000, 60_000);
    this.#idleTimeoutMs = boundedTimeout(options.idleTimeoutMs, 5 * 60_000, 30 * 60_000);
    this.#toolCatalogCacheTtlMs = boundedTimeout(
      options.toolCatalogCacheTtlMs,
      10 * 60_000,
      60 * 60_000,
    );
    this.#toolCatalogCacheMaxEntries = boundedCacheLimit(
      options.toolCatalogCacheMaxEntries,
      64,
      256,
    );
    this.#checkoutContextForScope = options.checkoutContextForScope;
    this.#stdioSupervisor = options.stdioSupervisor;
    this.#platform = options.platform ?? process.platform;
    this.#baseEnv = options.baseEnv ?? approvedAgentPluginMcpBaseEnvironment(this.#platform);
    this.#createTemporaryDirectory = options.createTemporaryDirectory;
    this.#authorizeToolCall = options.authorizeToolCall;
    this.#authorizeAppToolCall = options.authorizeAppToolCall;
    this.#authorizeGoogleToolCall = options.authorizeGoogleToolCall;
    this.#connectorCallsOff = options.connectorCallsOff;
    this.#agentsMayMerge = options.agentsMayMerge;
    this.#connectorResultSource = options.connectorResultSource;
    this.#recordExternalContentIngestion = options.recordExternalContentIngestion;
    this.#uuid = options.uuid ?? randomUUID;
    this.#now = options.now ?? (() => new Date());
    this.#isUserAddedSource = options.isUserAddedSource;
    this.#addedByHandSource = options.addedByHandSource;
    this.#allowNetworkForSource = options.allowNetworkForSource;
    this.#strictForScope = options.strictForScope ?? (() => true);
    this.#hostPath = options.hostPath ?? process.env.PATH ?? "";
    this.#egressHostsForSource = options.egressHostsForSource;
    this.#askEveryCallForSource = options.askEveryCallForSource;
    this.#exclusiveForSource = options.exclusiveForSource;
    this.#resolveUserAddedSecrets = options.resolveUserAddedSecrets;
    this.#bindUserAddedAuthentication = options.bindUserAddedAuthentication;
  }

  sessions(): ReadonlyArray<AgentPluginMcpSessionRecord> {
    return [...this.#sessions.values()];
  }

  failedComponents(): ReadonlyArray<{
    readonly packageId: string;
    readonly componentId: string;
    readonly reason: string;
  }> {
    return [...this.#failures.values()].map(({ target, reason }) => ({
      packageId: target.packageId,
      componentId: target.componentId,
      reason,
    }));
  }

  /**
   * What the manager last saw of each server, across every authority scope:
   * an open session, a connect in flight, a failure, or when it last
   * connected. A read of memory only; it never connects or lists tools.
   */
  connectionObservations(): ReadonlyArray<McpConnectionObservation> {
    // One server can hold sessions and failures in several task scopes and
    // package versions; the row shows the newest fact. A connect in flight
    // wins, then the latest failure unless a session connected after it.
    type Facts = {
      readonly target: AgentPluginMcpSessionKey;
      connecting: boolean;
      connected: boolean;
      tools?: ReadonlyArray<string>;
      failure?: { readonly reason: string; readonly at: string; readonly signInOffered?: true };
    };
    const components = new Map<string, Facts>();
    const entry = (target: AgentPluginMcpSessionKey): Facts => {
      const key = authenticationKey(target);
      const known = components.get(key);
      if (known !== undefined) return known;
      const created: Facts = { target, connecting: false, connected: false };
      components.set(key, created);
      return created;
    };
    for (const { target } of this.#lastConnected.values()) entry(target);
    for (const { target, reason, at, signInOffered } of this.#failures.values()) {
      const known = entry(target);
      if (known.failure === undefined || known.failure.at < at)
        known.failure = { reason, at, ...(signInOffered === undefined ? {} : { signInOffered }) };
    }
    for (const { target } of this.#connections.values()) entry(target).connecting = true;
    for (const record of this.#sessions.values()) {
      const known = entry(record);
      known.connected = true;
      known.tools = record.tools.map((tool) => tool.listed.name);
    }
    return [...components.entries()].map(([key, known]) => {
      const lastConnected = this.#lastConnected.get(key)?.at;
      const since = lastConnected === undefined ? {} : { at: lastConnected };
      if (known.connecting) return { ...pick(known.target), state: "connecting", ...since };
      if (
        known.failure !== undefined &&
        (!known.connected || lastConnected === undefined || known.failure.at >= lastConnected)
      )
        return {
          ...pick(known.target),
          state: "failed",
          reason: known.failure.reason,
          at: known.failure.at,
          ...(known.failure.signInOffered === undefined
            ? {}
            : { signInOffered: known.failure.signInOffered }),
        };
      return {
        ...pick(known.target),
        state: known.connected ? "connected" : "idle",
        ...since,
        ...(known.tools === undefined ? {} : { tools: known.tools }),
      };
    });
  }

  /**
   * A person's Reconnect: drop the server's sessions and failures in every
   * task scope so the next task's authority reconciliation connects fresh;
   * a task using it elsewhere connects again on its next turn. Nothing connects
   * from here and no failed call is replayed; connecting stays with the task
   * that has authority to use the server.
   */
  async reconnect(extensionId: string, componentId: string): Promise<void> {
    await this.invalidateAuthentication(extensionId, componentId);
  }

  projectEffectiveState(effective: ExtensionEffectiveSnapshot): ExtensionEffectiveSnapshot {
    if (this.#failures.size === 0) return effective;
    const failed = new Set(
      [...this.#failures.values()]
        .filter(
          ({ target }) => authorityScopeKey(target.scope) === authorityScopeKey(effective.scope),
        )
        .map(({ target }) => `${target.packageId}\u0000${target.componentId}`),
    );
    return {
      ...effective,
      packages: effective.packages.map((packageState) => ({
        ...packageState,
        components: packageState.components.map((componentState) => {
          if (
            componentState.effectiveState.kind !== "effective" ||
            !failed.has(`${packageState.packageId}\u0000${componentState.component.id}`)
          ) {
            return componentState;
          }
          return {
            ...componentState,
            effectiveState: { kind: "blocked" as const, reason: "unavailable" as const },
            contextContribution: { kind: "zero" as const, reason: "unavailable" as const },
          };
        }),
      })),
    };
  }

  toolDefinitions(): ReadonlyArray<ProviderToolDefinition> {
    this.#pruneExpiredAndEvictedDeferred();
    return this.#definitions([...this.#sessions.values(), ...this.#deferredSessions.values()]);
  }

  toolDefinitionsFor(
    packageId: string,
    componentId: string,
    scope: ExtensionEffectiveSnapshot["scope"],
  ): ReadonlyArray<ProviderToolDefinition> {
    this.#pruneExpiredAndEvictedDeferred();
    const requestedScope = authorityScopeKey(scope);
    return this.#definitions(
      [...this.#sessions.values(), ...this.#deferredSessions.values()].filter(
        (record) =>
          record.packageId === packageId &&
          record.componentId === componentId &&
          authorityScopeKey(record.scope) === requestedScope,
      ),
    );
  }

  /**
   * Scope-isolated, 100% read-only runtime inspection for one authority scope.
   * Checks exact `authorityScopeKey(scope)`, package identity (`extensionId`,
   * `packageId`, `componentId`, `version`, `digest`), desired target, current
   * auth generation, unexpired cache & cache digest, and policy without ever
   * pruning caches, aborting controllers, connecting, or starting processes.
   * Sibling threads/scopes never bleed into this result.
   */
  inspectScope(
    scope: ExtensionEffectiveSnapshot["scope"],
    targets: ReadonlyArray<{
      readonly extensionId: string;
      readonly packageId: string;
      readonly componentId: string;
      readonly version: string;
      readonly digest: string;
    }>,
  ): ReadonlyArray<McpScopeComponentInspection> {
    const requestedScope = authorityScopeKey(scope);
    const nowMs = this.#now().getTime();
    return targets.map((target): McpScopeComponentInspection => {
      const matchesIdentity = (candidate: AgentPluginMcpSessionKey): boolean =>
        authorityScopeKey(candidate.scope) === requestedScope &&
        candidate.extensionId === target.extensionId &&
        candidate.packageId === target.packageId &&
        candidate.componentId === target.componentId &&
        candidate.version === target.version &&
        candidate.digest === target.digest;

      // 1. Live connected session in this exact scope & identity.
      for (const [key, record] of this.#sessions) {
        if (!matchesIdentity(record)) continue;
        if (!this.#currentRecord(key, record)) continue;
        if (!this.#policyMatchesTarget(record.target)) continue;
        const offeredTools = record.tools.filter((tool) => offeredTo(tool.listed, "model"));
        return {
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "live-connected",
          toolsSource: "live",
          toolNames: offeredTools.map((tool) => tool.listed.name),
          toolDefinitions: offeredTools.map((tool) => tool.providerDefinition),
          observedAt: record.connectedAt,
        };
      }

      // 2. Active connection attempt in flight for this exact scope & identity.
      for (const connection of this.#connections.values()) {
        if (!matchesIdentity(connection.target)) continue;
        if (connection.generation !== this.#authenticationGeneration(connection.target)) continue;
        if (!this.#policyMatchesTarget(connection.target)) continue;
        return {
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "connecting",
          toolsSource: "unknown",
          toolNames: [],
        };
      }

      // 3. Deferred stdio session backed by an unexpired, matching cache entry in this exact scope.
      for (const [key, deferred] of this.#deferredSessions) {
        if (!matchesIdentity(deferred)) continue;
        if (!this.#desiredMatches(key, deferred.target)) continue;
        if (deferred.authenticationGeneration !== this.#authenticationGeneration(deferred))
          continue;
        if (!this.#policyMatchesTarget(deferred.target)) continue;
        if (!this.#isDeferredFresh(deferred, nowMs)) continue;
        const offeredTools = deferred.tools.filter((tool) => offeredTo(tool.listed, "model"));
        return {
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "cached-deferred",
          toolsSource: "cached",
          toolNames: offeredTools.map((tool) => tool.listed.name),
          toolDefinitions: offeredTools.map((tool) => tool.providerDefinition),
          cachedAt: new Date(deferred.cachedAtMs).toISOString(),
          expiresAt: new Date(deferred.expiresAtMs).toISOString(),
        };
      }

      // 4. Failure recorded specifically for this scope & identity.
      for (const failure of this.#failures.values()) {
        if (!matchesIdentity(failure.target)) continue;
        return {
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "failed",
          toolsSource: "unknown",
          toolNames: [],
          observedAt: failure.at,
          ...(failure.signInOffered === true ? { failureSignInOffered: true as const } : {}),
        };
      }

      // 5. Cold cache / not yet connected in this scope.
      return {
        extensionId: target.extensionId,
        packageId: target.packageId,
        componentId: target.componentId,
        runtimeState: "cold",
        toolsSource: "unknown",
        toolNames: [],
      };
    });
  }

  createToolExecutionPort(): ExtensionToolExecutionPort {
    return {
      captureSession: (name) => {
        const indexed = this.#toolIndex.get(name);
        if (!indexed) return undefined;
        const record = this.#sessions.get(indexed.sessionKey);
        return record?.googleEditor
          ? () => this.#currentRecord(indexed.sessionKey, record)
          : undefined;
      },
      references: ({ thread, mode, windowId, definitions, stillEffective }) => {
        const authorize = this.#authorizeToolCall;
        const allowed = thread.toolConstraints ?? [];
        if (
          !authorize ||
          thread.planTurn ||
          !thread.projectId ||
          !isToolAllowedByAllowlist(allowed, GOOGLE_REFERENCE_TOOL)
        )
          return undefined;
        const references = new Map<string, GoogleToolReference>();
        for (const { name } of definitions) {
          if (!isToolAllowedByAllowlist(allowed, name)) continue;
          const indexed = this.#toolIndex.get(name);
          if (!indexed) continue;
          const { sessionKey, toolName } = indexed;
          const record = this.#sessions.get(sessionKey);
          if (
            !record ||
            record.scope.mode !== mode ||
            record.scope.threadId !== thread.id ||
            record.scope.projectId !== thread.projectId
          )
            continue;
          const source = record.referenceSource;
          const tool = record.tools.find((entry) => entry.listed.name === toolName);
          const definitionDigest = record.toolDefinitionDigests.get(toolName);
          if (
            !source ||
            !definitionDigest ||
            !tool ||
            !offeredTo(tool.listed, "model") ||
            !tool.listed.description ||
            (tool.validateInput && tool.listed.description.trim().length <= 2_048)
          )
            continue;
          references.set(name, {
            description: tool.listed.description,
            read: async (page, signal) => {
              // This is a read of an already connected listing. Authentication.check
              // can refresh a token, so use the host's local binding and generation.
              const current = () =>
                !signal.aborted &&
                this.#currentRecord(sessionKey, record) &&
                record.toolDefinitionDigests.get(toolName) === definitionDigest &&
                stillEffective();
              if (
                !current() ||
                (await this.#connectorResultSource?.(record)) !== source ||
                (await this.#connectorCallsOff?.(record)) === true ||
                !(await authorize({
                  thread,
                  windowId,
                  extensionId: record.extensionId,
                  packageId: record.packageId,
                  componentId: record.componentId,
                  serverName: record.serverName,
                  version: record.version,
                  digest: record.digest,
                  definitionDigest,
                  reach: record.reach,
                  askEveryCall: record.askEveryCall.includes(toolName),
                  providerToolName: name,
                  mcpToolName: toolName,
                  inputJson: "{}",
                  signal,
                  referenceOnly: true,
                })) ||
                !current()
              )
                return { result: { error: "extension-tool-reference-unavailable" }, isError: true };
              this.#touchIdle(sessionKey);
              return this.#taintToolResult(thread.id, page, source, "reference");
            },
          });
        }
        return googleToolReferenceSet(references);
      },
      availability: ({ definitions }) => {
        this.#pruneExpiredAndEvictedDeferred();
        if (definitions.length === 0) return "unavailable";
        const missing = definitions.some((definition) => !this.#toolIndex.has(definition.name));
        return missing ? "unavailable" : "available";
      },
      execute: async ({ windowId, thread, name, inputJson, signal, selectionCurrent }) => {
        this.#pruneExpiredAndEvictedDeferred();
        const indexed = this.#toolIndex.get(name);
        if (indexed === undefined) {
          return { result: { error: "extension-tool-unavailable" }, isError: true };
        }
        let record = this.#sessions.get(indexed.sessionKey);
        if (record === undefined) {
          const deferred = this.#deferredSessions.get(indexed.sessionKey);
          if (deferred === undefined || !this.#currentDeferred(indexed.sessionKey, deferred)) {
            return { result: { error: "extension-tool-unavailable" }, isError: true };
          }
          if (
            String(deferred.scope.threadId) !== String(thread.id) ||
            String(deferred.scope.projectId ?? "") !== String(thread.projectId ?? "")
          ) {
            return { result: { error: "extension-tool-authority-mismatch" }, isError: true };
          }
          const deferredTool = deferred.tools.find(
            (candidate) => candidate.listed.name === indexed.toolName,
          );
          if (!deferredTool?.validateInput || !offeredTo(deferredTool.listed, "model")) {
            return { result: { error: "extension-tool-unavailable" }, isError: true };
          }
          let deferredArgs: unknown;
          try {
            deferredArgs = inputJson.trim() === "" ? {} : JSON.parse(inputJson);
          } catch {
            return { result: { error: "extension-tool-input-invalid" }, isError: true };
          }
          if (!deferredTool.validateInput(deferredArgs)) {
            return { result: { error: "extension-tool-input-invalid" }, isError: true };
          }
          if (
            forgeConnectorToolChanges(`${deferred.serverName}/${indexed.toolName}`).length > 0 &&
            this.#agentsMayMerge?.(String(thread.id)) === false
          ) {
            return { result: { error: FORGE_CONNECTOR_MERGE_REFUSAL }, isError: true };
          }
          const deferredDigest = deferred.toolDefinitionDigests.get(indexed.toolName);
          if (this.#authorizeToolCall === undefined || deferredDigest === undefined) {
            return { result: { error: "extension-tool-approval-required" }, isError: true };
          }
          if (signal?.aborted) {
            return {
              result: { error: "MCP tool call was cancelled before dispatch." },
              isError: true,
            };
          }
          if (
            (await this.#connectorCallsOff?.(deferred.target)) === true ||
            !this.#currentDeferred(indexed.sessionKey, deferred)
          ) {
            this.#retireDeferred(indexed.sessionKey, deferred, true);
            return { result: { error: "extension-tool-authentication-changed" }, isError: true };
          }
          const currentStrict = this.#strictForScope(deferred.target.scope);
          const currentAllowNetwork =
            deferred.target.addedByHand === true &&
            deferred.target.sourceRef !== undefined &&
            this.#allowNetworkForSource?.(deferred.target.sourceRef) === true;
          if (
            currentStrict !== deferred.strict ||
            currentAllowNetwork !== (deferred.allowNetwork === true)
          ) {
            this.#retireDeferred(indexed.sessionKey, deferred, true);
            return {
              result: {
                error:
                  "MCP server policy changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
              },
              isError: true,
            };
          }
          const startupSignal =
            signal === undefined
              ? deferred.abortController.signal
              : AbortSignal.any([signal, deferred.abortController.signal]);
          const verifiedKey = await this.#verifyDeferredEquivalence(deferred, startupSignal);
          if (signal?.aborted) {
            return {
              result: { error: "MCP tool call was cancelled before dispatch." },
              isError: true,
            };
          }
          if (deferred.abortController.signal.aborted) {
            return { result: { error: "extension-tool-authentication-changed" }, isError: true };
          }
          if (!verifiedKey) {
            this.#retireDeferred(indexed.sessionKey, deferred, true);
            return {
              result: {
                error:
                  "MCP server inputs changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
              },
              isError: true,
            };
          }
          if (!this.#currentDeferred(indexed.sessionKey, deferred)) {
            const promoted = this.#sessions.get(indexed.sessionKey);
            if (promoted === undefined) {
              return { result: { error: "extension-tool-authentication-changed" }, isError: true };
            }
            record = promoted;
          } else {
            try {
              await this.#connectLazy(deferred, signal);
            } catch (error) {
              if (signal?.aborted) {
                return {
                  result: { error: "MCP tool call was cancelled before dispatch." },
                  isError: true,
                };
              }
              if (error instanceof DeferredValidationError) {
                this.#retireDeferred(indexed.sessionKey, deferred, true);
                return {
                  result: { error: error.message },
                  isError: true,
                };
              }
              if (deferred.abortController.signal.aborted) {
                return {
                  result: { error: "extension-tool-authentication-changed" },
                  isError: true,
                };
              }
              this.#retireDeferred(indexed.sessionKey, deferred, true);
              return {
                result: {
                  error:
                    error instanceof Error
                      ? error.message
                      : "MCP server could not be started for this call.",
                },
                isError: true,
              };
            }
            if (signal?.aborted) {
              return {
                result: { error: "MCP tool call was cancelled before dispatch." },
                isError: true,
              };
            }
            record = this.#sessions.get(indexed.sessionKey);
            if (record === undefined || !this.#currentRecord(indexed.sessionKey, record)) {
              return { result: { error: "extension-tool-authentication-changed" }, isError: true };
            }
          }
          const liveTool = record.tools.find(
            (candidate) => candidate.listed.name === indexed.toolName,
          );
          const liveDigest = record.toolDefinitionDigests.get(indexed.toolName);
          if (
            liveTool === undefined ||
            !liveTool.validateInput ||
            !offeredTo(liveTool.listed, "model") ||
            liveDigest !== deferredDigest ||
            !liveTool.validateInput(deferredArgs) ||
            record.reach !== deferred.reach ||
            record.strict !== deferred.strict ||
            (record.allowNetwork === true) !== (deferred.allowNetwork === true)
          ) {
            this.#evictStdioCatalogForComponent(deferred.target);
            this.#desired.delete(indexed.sessionKey);
            await this.#close(indexed.sessionKey, record);
            return {
              result: {
                error:
                  "MCP server tool definition changed when the server started. Refresh this task's extension tools before trying again; no tool call was sent.",
              },
              isError: true,
            };
          }
        }
        const liveRecord = record;
        const current = () =>
          this.#currentRecord(indexed.sessionKey, liveRecord) &&
          (!liveRecord.googleEditor || selectionCurrent?.() === true);
        if (!current()) return { result: { error: "extension-tool-unavailable" }, isError: true };
        if (
          String(liveRecord.scope.threadId) !== String(thread.id) ||
          String(liveRecord.scope.projectId ?? "") !== String(thread.projectId ?? "")
        ) {
          return { result: { error: "extension-tool-authority-mismatch" }, isError: true };
        }
        const tool = liveRecord.tools.find(
          (candidate) => candidate.listed.name === indexed.toolName,
        );
        // A tool offered to its app alone was never in the model's definitions.
        if (
          !tool?.validateInput ||
          !offeredTo(tool.listed, "model") ||
          (liveRecord.googleEditor && !isToolAllowedByAllowlist(thread.toolConstraints ?? [], name))
        ) {
          return { result: { error: "extension-tool-unavailable" }, isError: true };
        }
        let args: unknown;
        try {
          args = inputJson.trim() === "" ? {} : JSON.parse(inputJson);
        } catch {
          return { result: { error: "extension-tool-input-invalid" }, isError: true };
        }
        if (!tool.validateInput(args)) {
          return { result: { error: "extension-tool-input-invalid" }, isError: true };
        }
        // A connector merge is held to the Project's Agents may merge switch
        // (maintainer decision, 2026-12-15). It is refused before any approval
        // is asked, so no prompt stands for a merge the switch does not allow.
        const mergeRefused = () =>
          forgeConnectorToolChanges(`${liveRecord.serverName}/${indexed.toolName}`).length > 0 &&
          this.#agentsMayMerge?.(String(thread.id)) === false;
        if (mergeRefused()) {
          return { result: { error: FORGE_CONNECTOR_MERGE_REFUSAL }, isError: true };
        }
        const definitionDigest = liveRecord.toolDefinitionDigests.get(indexed.toolName);
        if (this.#authorizeToolCall === undefined || definitionDigest === undefined)
          return { result: { error: "extension-tool-approval-required" }, isError: true };
        if (planNeedsReadOnlyGoogle(thread, liveRecord))
          return {
            result: { error: "Plan requires a read-only Google connection." },
            isError: true,
          };
        const call: ExtensionToolCall = {
          thread,
          windowId,
          extensionId: liveRecord.extensionId,
          packageId: liveRecord.packageId,
          componentId: liveRecord.componentId,
          serverName: liveRecord.serverName,
          version: liveRecord.version,
          digest: liveRecord.digest,
          definitionDigest,
          reach: liveRecord.reach,
          ...(liveRecord.askEveryCall.includes(indexed.toolName) ? { askEveryCall: true } : {}),
          providerToolName: name,
          mcpToolName: indexed.toolName,
          inputJson,
          ...(signal === undefined ? {} : { signal }),
        };
        const approved = await this.#whileAuthorizing(
          indexed.sessionKey,
          liveRecord,
          this.#authorizeToolCall,
          call,
        );
        if (!approved) {
          // A session retired while its ask waited withdrew the ask; say why
          // the call was refused, as a late approval would have heard.
          if (!current())
            return { result: { error: "extension-tool-authentication-changed" }, isError: true };
          return { result: { error: "extension-tool-approval-required" }, isError: true };
        }
        if (!current())
          return { result: { error: "extension-tool-authentication-changed" }, isError: true };
        if (liveRecord.authentication !== undefined) {
          const authentication = await liveRecord.authentication
            .check()
            .catch(() => "unavailable" as const);
          if (!current())
            return { result: { error: "extension-tool-authentication-changed" }, isError: true };
          if (authentication !== "unchanged") {
            await this.invalidateAuthentication(liveRecord.extensionId, liveRecord.componentId);
            return {
              result: {
                error:
                  authentication === "changed"
                    ? "Authentication changed. Refresh this task's extension tools before invoking the tool again; no tool call was sent."
                    : "Credentials are unavailable. Restore the credential broker, then refresh this task's extension tools; no tool call was sent.",
              },
              isError: true,
            };
          }
        }
        if ((await this.#connectorCallsOff?.(liveRecord)) === true || !current()) {
          return { result: { error: "extension-tool-authentication-changed" }, isError: true };
        }
        if (signal?.aborted)
          return {
            result: { error: "MCP tool call was cancelled before dispatch." },
            isError: true,
          };
        const endInFlight = this.#beginInFlightCall(indexed.sessionKey, liveRecord);
        const controller = new AbortController();
        const onCallerAbort = () => controller.abort();
        if (signal?.aborted) controller.abort();
        else signal?.addEventListener("abort", onCallerAbort, { once: true });
        let timedOut = false;
        const startTimeout = () => {
          const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, this.#toolCallTimeoutMs);
          timer.unref?.();
          return timer;
        };
        let timeout = startTimeout();
        let connectorSource: ContentProvenance["connectorSource"];
        try {
          connectorSource = await this.#connectorResultSource?.(liveRecord);
          if (
            (liveRecord.googleEditor && connectorSource !== liveRecord.referenceSource) ||
            !current() ||
            controller.signal.aborted
          )
            return {
              result: { error: "Connection access changed before dispatch." },
              isError: true,
            };
          // The person can turn the switch off while the approval waits, and
          // a tool approval is not the merge's own; the switch is read again
          // after the last wait, so a merge goes out only while it is on.
          if (mergeRefused())
            return { result: { error: FORGE_CONNECTOR_MERGE_REFUSAL }, isError: true };
          let result = await liveRecord.session.callTool(indexed.toolName, args, controller.signal);
          if (isMcpInputRequired(result) && current()) {
            // The editor surface admits known reads only. It cannot authorize
            // a continuation that may commit a change.
            if (liveRecord.googleEditor)
              return { result: { error: "extension-tool-unavailable" }, isError: true };
            clearTimeout(timeout);
            const authorize = this.#authorizeGoogleToolCall;
            const form = liveRecord.session.googleApproval ? readGoogleMcpForm(result) : undefined;
            if (
              form === undefined ||
              authorize === undefined ||
              liveRecord.authentication === undefined
            )
              return {
                result: { error: "The service requested a confirmation Octant cannot complete." },
                isError: true,
              };
            let choice: GoogleToolApprovalChoice | undefined;
            const answered = await this.#whileAuthorizing(
              indexed.sessionKey,
              liveRecord,
              async (pending) => {
                choice = await authorize(pending, form.approval);
                return choice !== undefined;
              },
              call,
            );
            if (!answered || choice === undefined || controller.signal.aborted)
              return {
                result: { error: "The Google confirmation ended before the action continued." },
                isError: true,
              };
            const authentication = await liveRecord.authentication
              .check()
              .catch(() => "unavailable" as const);
            if (
              authentication !== "unchanged" ||
              (await this.#connectorCallsOff?.(liveRecord)) === true ||
              !current() ||
              controller.signal.aborted
            )
              return {
                result: {
                  error:
                    "The Google connection changed while awaiting approval. The action was not continued.",
                },
                isError: true,
              };
            timeout = startTimeout();
            result = await liveRecord.session.callTool(indexed.toolName, args, controller.signal, {
              requestState: form.requestState,
              choice,
            });
            if (choice === "DENY_ONCE")
              return {
                result: {
                  error:
                    "The person declined the Google action. A new request from them is required to try again.",
                },
                isError: true,
              };
            if (isMcpInputRequired(result))
              return {
                result: {
                  error:
                    "Google did not accept the confirmation. Check the action before starting a new request.",
                },
                isError: true,
              };
          }
          if (
            liveRecord.googleEditor &&
            ((await this.#connectorResultSource?.(liveRecord)) !== liveRecord.referenceSource ||
              (await this.#connectorCallsOff?.(liveRecord)) === true ||
              controller.signal.aborted)
          )
            return { result: { error: "extension-tool-authentication-changed" }, isError: true };
          if (!current())
            return {
              result: {
                error:
                  "Authentication changed while this tool call was in flight. Its outcome may have completed; check before trying again.",
              },
              isError: true,
            };
          if (!isProviderSafeToolResult(result)) {
            return {
              result: { error: "MCP tool result exceeded provider limits." },
              isError: true,
            };
          }
          const framed = this.#taintToolResult(thread.id, result, connectorSource);
          if (
            liveRecord.session.googleApproval &&
            typeof result === "object" &&
            result !== null &&
            "isError" in result &&
            result.isError === true
          )
            return { ...framed, isError: true };
          // The app is read inside the call's own timeout; a page that cannot
          // be read or kept leaves the call's result as it is.
          // Only a call that succeeded keeps its app: a result the server
          // marked as an error draws nothing.
          const resultIsError =
            typeof result === "object" &&
            result !== null &&
            "isError" in result &&
            result.isError === true;
          const connectorApp =
            liveRecord.googleEditor ||
            framed.isError === true ||
            resultIsError ||
            tool.listed.app === undefined
              ? undefined
              : await this.#readConnectorApp({
                  sessionKey: indexed.sessionKey,
                  thread,
                  record: liveRecord,
                  tool: tool.listed,
                  inputJson,
                  result,
                  signal: controller.signal,
                  ...(connectorSource === undefined ? {} : { connectorSource }),
                });
          return connectorApp === undefined ? framed : { ...framed, connectorApp };
        } catch (error) {
          if (!current())
            return {
              result: {
                error:
                  "Authentication changed while this tool call was in flight. Its outcome is uncertain; check before trying again.",
              },
              isError: true,
            };
          if (error instanceof McpHttpStatusError && error.status === 401) {
            const rejected = liveRecord.authentication?.rejected().catch(() => undefined);
            await this.invalidateAuthentication(liveRecord.extensionId, liveRecord.componentId);
            await rejected;
            return {
              result: {
                error:
                  "The server rejected authentication. Refresh this task's extension tools or reconnect before trying again. The failed tool call was not replayed.",
              },
              isError: true,
            };
          }
          if (error instanceof McpJsonRpcError) {
            if (
              liveRecord.googleEditor &&
              ((await this.#connectorResultSource?.(liveRecord).catch(() => undefined)) !==
                liveRecord.referenceSource ||
                (await this.#connectorCallsOff?.(liveRecord).catch(() => true)) === true ||
                !current() ||
                controller.signal.aborted)
            )
              return { result: { error: "extension-tool-authentication-changed" }, isError: true };
            return {
              ...this.#taintToolResult(thread.id, { error: error.serverMessage }, connectorSource),
              isError: true,
            };
          }
          if (controller.signal.aborted) await this.#retireAborted(indexed.sessionKey, liveRecord);
          return {
            result: {
              error: timedOut ? "MCP tool call timed out." : "MCP tool call failed.",
            },
            isError: true,
          };
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener("abort", onCallerAbort);
          endInFlight();
        }
      },
    };
  }

  /**
   * A call whose transport was aborted leaves the session in an unknown
   * state: it is closed, and comes back only through reconciliation.
   */
  async #retireAborted(sessionKey: string, record: AgentPluginMcpSessionRecord): Promise<void> {
    this.#evictStdioCatalogForComponent(record);
    await this.#close(sessionKey, record);
    const desired = this.#desired.get(sessionKey);
    if (
      desired !== undefined &&
      record.authenticationGeneration === this.#authenticationGeneration(record) &&
      !this.#sessions.has(sessionKey)
    ) {
      this.#failures.set(sessionKey, {
        target: desired,
        reason: "MCP tool transport closed; authority reconciliation is required.",
        at: this.#now().toISOString(),
      });
    }
  }

  /**
   * A tool call a connector app's page asked for, on the live session of the
   * thread's scope that runs the package version and digest the app came
   * from. The host never connects for an app. The call is judged by
   * `authorizeAppToolCall`, checked for connection access and authentication
   * as a model's call is, and dispatched under the same timeout. Its result
   * marks the thread and passes the Watcher, and goes back to the page as the
   * server sent it: it never reaches the model.
   */
  async callToolForApp(
    input: AppSessionMatch & {
      readonly windowId: WindowId;
      readonly name: string;
      readonly inputJson: string;
      /** The thread as it stands once the person has answered. */
      readonly currentThread?: () => ExtensionToolThread | undefined;
      readonly signal?: AbortSignal;
    },
  ): Promise<ConnectorAppToolCallOutcome> {
    const refused = (reason: ConnectorAppToolCallRefusal): ConnectorAppToolCallOutcome => ({
      kind: "refused",
      reason,
    });
    const { thread, signal } = input;
    const found = this.#appSession(input);
    if (found === undefined) return refused("connector-not-connected");
    const [sessionKey, record] = found;
    const tool = record.tools.find((candidate) => candidate.listed.name === input.name);
    if (record.googleEditor || !tool?.validateInput || !offeredTo(tool.listed, "app")) {
      return refused("tool-not-offered-to-apps");
    }
    let args: unknown;
    try {
      args = input.inputJson.trim() === "" ? {} : JSON.parse(input.inputJson);
    } catch {
      return refused("input-invalid");
    }
    if (!tool.validateInput(args)) return refused("input-invalid");
    const definitionDigest = record.toolDefinitionDigests.get(input.name);
    const authorize = this.#authorizeAppToolCall;
    if (authorize === undefined || definitionDigest === undefined) return refused("declined");
    if (planNeedsReadOnlyGoogle(thread, record)) return refused("declined");
    const call: ExtensionToolCall = {
      thread,
      windowId: input.windowId,
      extensionId: record.extensionId,
      packageId: record.packageId,
      componentId: record.componentId,
      serverName: record.serverName,
      version: record.version,
      digest: record.digest,
      definitionDigest,
      reach: record.reach,
      ...(tool.listed.readOnly === true ? { readOnly: true } : {}),
      providerToolName: tool.providerDefinition.name,
      mcpToolName: input.name,
      inputJson: input.inputJson,
      ...(signal === undefined ? {} : { signal }),
    };
    const approved = await this.#whileAuthorizing(sessionKey, record, authorize, call);
    if (!this.#currentRecord(sessionKey, record)) return refused("connector-not-connected");
    if (!approved || signal?.aborted) return refused("declined");
    // The thread may have moved to Plan while the card waited.
    if (input.currentThread !== undefined) {
      const current = input.currentThread();
      if (current === undefined || planNeedsReadOnlyGoogle(current, record))
        return refused("declined");
    }
    if (!(await this.#appSessionReady(sessionKey, record)))
      return refused("connector-not-connected");
    const endInFlight = this.#beginInFlightCall(sessionKey, record);
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", onCallerAbort, { once: true });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#toolCallTimeoutMs);
    timeout.unref?.();
    try {
      const connectorSource = await this.#connectorResultSource?.(record);
      if (controller.signal.aborted) return refused("declined");
      const result = await record.session.callTool(input.name, args, controller.signal);
      if (!this.#currentRecord(sessionKey, record) || isMcpInputRequired(result)) {
        return refused("failed");
      }
      const resultJson = JSON.stringify(result);
      if (typeof resultJson !== "string") return refused("failed");
      if (Buffer.byteLength(resultJson, "utf8") > CONNECTOR_APP_TOOL_RESULT_MAX_BYTES) {
        return refused("result-too-large");
      }
      if (!this.#markAppResult(thread.id, result, resultJson, connectorSource, "mcp-app-call")) {
        return refused("failed");
      }
      const isError =
        typeof result === "object" && result !== null && "isError" in result
          ? result.isError === true
          : false;
      return { kind: "result", resultJson, isError };
    } catch (error) {
      if (error instanceof McpHttpStatusError && error.status === 401) {
        const rejected = record.authentication?.rejected().catch(() => undefined);
        await this.invalidateAuthentication(record.extensionId, record.componentId);
        await rejected;
        return refused("connector-not-connected");
      }
      // Stopping the app's call (Stop, its view closing, its request
      // withdrawn) sent the server `notifications/cancelled` for that request
      // alone, so the thread's session keeps serving the model. A call the
      // server left unanswered past the timeout retires the session, as a
      // model's call does: a server that stopped answering is not trusted on.
      if (timedOut && !(error instanceof McpJsonRpcError)) {
        await this.#retireAborted(sessionKey, record);
      }
      return refused(timedOut ? "timed-out" : "failed");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onCallerAbort);
      endInFlight();
    }
  }

  #appSession(input: AppSessionMatch): [string, AgentPluginMcpSessionRecord] | undefined {
    return [...this.#sessions].find(
      ([key, candidate]) => appOwns(candidate, input) && this.#currentRecord(key, candidate),
    );
  }

  /** All app requests require the same live connection and current account. */
  async #appSessionReady(key: string, record: AgentPluginMcpSessionRecord): Promise<boolean> {
    if (record.authentication !== undefined) {
      const authentication = await record.authentication
        .check()
        .catch(() => "unavailable" as const);
      if (authentication !== "unchanged") {
        if (this.#currentRecord(key, record))
          await this.invalidateAuthentication(record.extensionId, record.componentId);
        return false;
      }
    }
    return this.#appConnected(key, record);
  }

  async #appConnected(key: string, record: AgentPluginMcpSessionRecord): Promise<boolean> {
    return (
      (await this.#connectorCallsOff?.(record).catch(() => true)) !== true &&
      this.#currentRecord(key, record)
    );
  }

  /**
   * Displaying a stored page needs no session. Posting, saving and leaving
   * notes require its original connector to be live and enabled. A pending
   * prompt holds the session open and is withdrawn if it disconnects.
   */
  async authorizeAppRequest(
    input: AppSessionMatch,
    signal: AbortSignal | undefined,
    approve?: (owner: {
      readonly packageId: string;
      readonly signal: AbortSignal;
    }) => Promise<boolean>,
  ): Promise<"approved" | "declined" | "connector-not-connected"> {
    const found = this.#appSession(input);
    if (!found) return "connector-not-connected";
    const [key, record] = found;
    if (signal?.aborted) return "declined";
    if (approve !== undefined) {
      // Check access before asking, then check credentials only on approval.
      if (!(await this.#appConnected(key, record))) return "connector-not-connected";
      const approved = await this.#whileAuthorizing(key, record, approve, {
        packageId: record.packageId,
        ...(signal === undefined ? {} : { signal }),
      });
      if (!this.#currentRecord(key, record)) return "connector-not-connected";
      if (!approved || signal?.aborted) return "declined";
    }
    if (!(await this.#appSessionReady(key, record))) return "connector-not-connected";
    this.#touchIdle(key);
    return "approved";
  }

  /**
   * The connection an app's outside content is recorded under, as its call
   * results and reads are, so a note names the connector that wrote it.
   */
  async appContentSource(
    target: ConnectorAccessTarget,
  ): Promise<ContentProvenance["connectorSource"]> {
    return await this.#connectorResultSource?.(target);
  }

  /**
   * Reads a resource of the app's own server through the live session of the
   * thread's scope that runs the package the app came from, under the tool
   * call timeout; the host never connects for an app and never asks. The
   * whole `resources/read` result is bounded by `maxBytes`. With `mark` it
   * is outside content the page reads, recorded as an ingestion and read by
   * the Watcher; a file the person saves is read without one.
   */
  async readResourceForApp(
    input: AppSessionMatch & {
      readonly uri: string;
      readonly maxBytes: number;
      readonly mark: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<
    | { readonly kind: "read"; readonly result: unknown; readonly resultJson: string }
    | { readonly kind: "refused"; readonly reason: ConnectorAppToolCallRefusal }
  > {
    const refused = (reason: ConnectorAppToolCallRefusal) => ({ kind: "refused", reason }) as const;
    const found = this.#appSession(input);
    if (found === undefined) return refused("connector-not-connected");
    const [sessionKey, record] = found;
    if (record.googleEditor) return refused("tool-not-offered-to-apps");
    // As for an app's tool call: a connection whose account changed or whose
    // sign-in lapsed reads nothing until it is signed in again.
    if (!(await this.#appSessionReady(sessionKey, record)))
      return refused("connector-not-connected");
    const endInFlight = this.#beginInFlightCall(sessionKey, record);
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    if (input.signal?.aborted) controller.abort();
    else input.signal?.addEventListener("abort", onCallerAbort, { once: true });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#toolCallTimeoutMs);
    timeout.unref?.();
    try {
      const connectorSource = input.mark ? await this.#connectorResultSource?.(record) : undefined;
      // Base64 takes four characters for three bytes, and JSON adds its envelope.
      const result = await record.session.readResource(
        input.uri,
        Math.ceil((input.maxBytes * 4) / 3) + 64 * 1024,
        controller.signal,
      );
      if (!this.#currentRecord(sessionKey, record)) return refused("failed");
      const resultJson = JSON.stringify(result);
      if (typeof resultJson !== "string") return refused("failed");
      if (Buffer.byteLength(resultJson, "utf8") > input.maxBytes) {
        return refused("result-too-large");
      }
      if (
        input.mark &&
        !this.#markAppResult(
          input.thread.id,
          result,
          resultJson,
          connectorSource,
          "mcp-app-resource",
        )
      ) {
        return refused("failed");
      }
      return { kind: "read", result, resultJson };
    } catch (error) {
      // As for an app's tool call, a refused sign-in is marked for a refresh
      // so the connection asks to be signed in again rather than reconnecting.
      if (error instanceof McpHttpStatusError && error.status === 401) {
        const rejected = record.authentication?.rejected().catch(() => undefined);
        await this.invalidateAuthentication(record.extensionId, record.componentId);
        await rejected;
        return refused("connector-not-connected");
      }
      // As for an app's tool call: a stopped read was cancelled alone, and
      // only a server silent past the timeout retires the session.
      if (timedOut && !(error instanceof McpJsonRpcError)) {
        await this.#retireAborted(sessionKey, record);
      }
      return refused(timedOut ? "timed-out" : "failed");
    } finally {
      clearTimeout(timeout);
      input.signal?.removeEventListener("abort", onCallerAbort);
      endInFlight();
    }
  }

  /**
   * An app's call result or resource read is outside content although the
   * model never reads it: it is recorded as an ingestion and read by the
   * Watcher, as a model's call's result is. False when the journal refused
   * either mark.
   */
  #markAppResult(
    threadId: ExtensionToolThread["id"],
    result: unknown,
    body: string,
    connectorSource: ContentProvenance["connectorSource"],
    sourceLabel: "mcp-app-call" | "mcp-app-resource",
  ): boolean {
    const record = this.#recordExternalContentIngestion;
    if (record === undefined) return false;
    const digest = createHash("sha256")
      .update(connectorSource === undefined ? body : JSON.stringify([connectorSource, body]))
      .digest("hex");
    try {
      const ingested = record({
        threadId,
        provenance: {
          origin: "tool-result",
          sourceLabel,
          ...(connectorSource === undefined ? {} : { connectorSource }),
        },
        contentReference: `${sourceLabel}-${digest}`,
        correlationId: this.#uuid(),
        authorized: true,
      });
      if (ingested.kind === "refused") return false;
    } catch {
      return false;
    }
    const labels = watchOutsideContent(watchedTextOf(result));
    return recordShieldWatcherLabels({
      record,
      threadId,
      uuid: () => this.#uuid(),
      labels,
      digest,
    });
  }

  /**
   * Reads the app page a successful call's tool names and marks the thread:
   * the page is outside content even though the model never reads it. A
   * page that is refused, cannot be read, or whose ingestion is refused
   * keeps no app.
   */
  async #readConnectorApp(input: {
    readonly sessionKey: string;
    readonly thread: ExtensionToolThread;
    readonly record: AgentPluginMcpSessionRecord;
    readonly tool: McpToolDefinition;
    readonly inputJson: string;
    readonly result: unknown;
    readonly signal: AbortSignal;
    readonly connectorSource?: ContentProvenance["connectorSource"];
  }): Promise<ConnectorAppCapture | undefined> {
    const app = input.tool.app;
    const record = this.#recordExternalContentIngestion;
    if (app === undefined || record === undefined) return undefined;
    let read: McpAppPageRead;
    try {
      read = await input.record.session.readAppPage(app.resourceUri, input.signal);
    } catch {
      return undefined;
    }
    if (read.status !== "read") return undefined;
    // The session may have retired, or its connector been switched off,
    // while the page was read; then nothing it returned is kept.
    if (
      !this.#currentRecord(input.sessionKey, input.record) ||
      (await this.#connectorCallsOff?.(input.record)) === true
    )
      return undefined;
    let resultJson: string | undefined;
    try {
      resultJson = JSON.stringify(input.result);
    } catch {
      return undefined;
    }
    if (typeof resultJson !== "string") return undefined;
    const pageDigest = connectorAppPageDigest(read.html);
    // A journal that cannot take the mark keeps no app, and the call's own
    // result, whose side effect already ran, stands.
    let ingested: ReturnType<typeof record>;
    try {
      ingested = record({
        threadId: input.thread.id,
        provenance: {
          origin: "tool-result",
          sourceLabel: "mcp-app",
          ...(input.connectorSource === undefined
            ? {}
            : { connectorSource: input.connectorSource }),
        },
        contentReference: `mcp-app-${pageDigest}`,
        correlationId: this.#uuid(),
        authorized: true,
      });
    } catch {
      return undefined;
    }
    if (ingested.kind === "refused") return undefined;
    return {
      pageDigest,
      html: read.html,
      extensionId: input.record.extensionId,
      componentId: input.record.componentId,
      packageVersion: input.record.version,
      packageDigest: input.record.digest,
      serverName: input.record.serverName,
      toolName: input.tool.name,
      resourceUri: app.resourceUri,
      domains: read.domains,
      permissions: read.permissions,
      inputJson: input.inputJson.trim() === "" ? "{}" : input.inputJson,
      resultJson,
    };
  }

  #taintToolResult(
    threadId: ExtensionToolThread["id"],
    result: unknown,
    connectorSource?: ContentProvenance["connectorSource"],
    kind: "result" | "reference" = "result",
  ): {
    readonly result: unknown;
    readonly isError?: boolean;
    readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
  } {
    const record = this.#recordExternalContentIngestion;
    if (record === undefined) {
      return { result: { error: "extension-tool-unavailable" }, isError: true };
    }
    let body: string;
    try {
      const serialized = JSON.stringify(result);
      if (typeof serialized !== "string") {
        return { result: { error: "extension-tool-unavailable" }, isError: true };
      }
      // A description can quote the framing delimiter. JSON escaping keeps
      // that inert in the frame and restores the exact original on decoding.
      body =
        kind === "reference" ? serialized.replaceAll("<<<", "\\u003c\\u003c\\u003c") : serialized;
    } catch {
      return { result: { error: "extension-tool-unavailable" }, isError: true };
    }
    const digest = createHash("sha256")
      .update(connectorSource === undefined ? body : JSON.stringify([connectorSource, body]))
      .digest("hex");
    const ingested = record({
      threadId,
      provenance: {
        origin: "tool-result",
        sourceLabel: "mcp-tool",
        ...(connectorSource === undefined ? {} : { connectorSource }),
      },
      contentReference: `mcp-${digest}`,
      correlationId: this.#uuid(),
      authorized: true,
    });
    if (ingested.kind === "refused") {
      return { result: { error: "extension-tool-unavailable" }, isError: true };
    }
    // Octant Shield's Watcher reads what the server returned before the model does.
    const labels = watchOutsideContent(watchedTextOf(result));
    if (
      !recordShieldWatcherLabels({ record, threadId, uuid: () => this.#uuid(), labels, digest })
    ) {
      return { result: { error: "extension-tool-unavailable" }, isError: true };
    }
    const framed = frameExternalContentForModel({
      origin: "tool-result",
      sourceLabel: "mcp-tool",
      body,
      section: "tool-results",
    });
    if (!isProviderSafeToolResult(framed.text)) {
      return {
        result: { error: "MCP tool result exceeded provider limits." },
        isError: true,
      };
    }
    return { result: framed.text, outsideContent: { labels } };
  }

  /**
   * `placed` names the servers a turn will place. Only those start; a server
   * effective in the scope but not placed keeps a session it already holds,
   * so one used last turn is not restarted between turns, while one that is
   * no longer effective still stops. Starting every effective server instead
   * made each new thread launch every enabled command connector's program,
   * and a server thread's turn launch programs it could never use. Absent,
   * every effective server starts.
   */
  async reconcile(
    effective: ExtensionEffectiveSnapshot,
    placed?: ReadonlyArray<{ readonly packageId: string; readonly componentId: string }>,
  ): Promise<void> {
    const starts =
      placed === undefined
        ? undefined
        : new Set(placed.map((server) => `${server.packageId}\u0000${server.componentId}`));
    const currentScope = authorityScopeKey(effective.scope);
    const desired = new Map<string, AgentPluginMcpSessionTarget>();
    for (const packageState of effective.packages) {
      for (const componentState of packageState.components) {
        if (componentState.effectiveState.kind !== "effective") continue;
        if (componentState.component.kind !== "mcp-server") continue;
        if (
          (await this.#connectorCallsOff?.({
            extensionId: String(packageState.extensionId),
            componentId: String(componentState.component.id),
          })) === true
        )
          continue;
        const sourceRef =
          "sourceRef" in packageState.source ? packageState.source.sourceRef : undefined;
        const strict = this.#strictForScope(effective.scope);
        const userAdded = sourceRef !== undefined && this.#isUserAddedSource?.(sourceRef) === true;
        const addedByHand = userAdded && this.#addedByHandSource?.(sourceRef) === true;
        const allowNetwork = addedByHand && this.#allowNetworkForSource?.(sourceRef) === true;
        const egressHosts =
          sourceRef === undefined ? undefined : this.#egressHostsForSource?.(sourceRef);
        const askEveryCall =
          sourceRef === undefined ? undefined : this.#askEveryCallForSource?.(sourceRef);
        const key = {
          extensionId: packageState.extensionId,
          packageId: packageState.packageId,
          componentId: componentState.component.id,
          version: packageState.version,
          digest: packageState.digest,
          configurationEntryPoint: componentState.component.entryPoint ?? "mcp.json",
          scope: effective.scope,
          serverNameHint: componentState.component.displayName,
          ...(sourceRef === undefined ? {} : { sourceRef }),
          userAdded,
          strict,
          ...(addedByHand ? { addedByHand: true as const } : {}),
          ...(allowNetwork ? { allowNetwork: true as const } : {}),
          ...(egressHosts === undefined || egressHosts.length === 0 ? {} : { egressHosts }),
          ...(askEveryCall === undefined || askEveryCall.length === 0 ? {} : { askEveryCall }),
          ...(sourceRef !== undefined && this.#exclusiveForSource?.(sourceRef) === true
            ? { exclusive: true as const }
            : {}),
        };
        desired.set(sessionKey(key), key);
      }
    }
    for (const [key, target] of this.#desired) {
      if (authorityScopeKey(target.scope) === currentScope && !desired.has(key)) {
        this.#desired.delete(key);
      }
    }
    for (const [key, target] of desired) this.#desired.set(key, target);

    const abortedConnections: Promise<void>[] = [];
    for (const [key, connection] of this.#connections) {
      if (authorityScopeKey(connection.target.scope) !== currentScope) continue;
      const nextTarget = desired.get(key);
      if (nextTarget === undefined || !this.#targetMatches(connection.target, nextTarget)) {
        connection.controller.abort();
        if (this.#connections.get(key) === connection) this.#connections.delete(key);
        abortedConnections.push(connection.promise);
      }
    }
    if (abortedConnections.length > 0) await Promise.allSettled(abortedConnections);

    for (const [key, record] of this.#sessions) {
      if (authorityScopeKey(record.scope) === currentScope && !desired.has(key)) {
        await this.#close(key, record);
      }
    }

    let deferredChanged = false;
    for (const [key, deferred] of this.#deferredSessions) {
      if (authorityScopeKey(deferred.scope) === currentScope && !desired.has(key)) {
        deferred.abortController.abort();
        this.#deferredSessions.delete(key);
        deferredChanged = true;
      }
    }
    if (deferredChanged) this.#reindex();

    for (const [key, failure] of this.#failures) {
      if (authorityScopeKey(failure.target.scope) === currentScope && !desired.has(key)) {
        this.#failures.delete(key);
      }
    }

    for (const [key, target] of desired) {
      const authenticationGeneration = this.#authenticationGeneration(target);
      const existing = this.#sessions.get(key);
      if (
        existing !== undefined &&
        existing.version === target.version &&
        existing.digest === target.digest &&
        existing.strict === target.strict &&
        (existing.allowNetwork === true) === (target.allowNetwork === true) &&
        existing.authenticationGeneration === authenticationGeneration
      ) {
        this.#failures.delete(key);
        continue;
      }
      if (existing !== undefined) await this.#close(key, existing);
      const existingDeferred = this.#deferredSessions.get(key);
      if (existingDeferred !== undefined) {
        const deferredMatches =
          this.#targetMatches(existingDeferred.target, target) &&
          existingDeferred.authenticationGeneration === authenticationGeneration &&
          this.#isDeferredFresh(existingDeferred);
        if (!deferredMatches) {
          this.#retireDeferred(key, existingDeferred, false);
        } else if (
          starts !== undefined &&
          !starts.has(`${String(target.packageId)}\u0000${String(target.componentId)}`)
        ) {
          continue;
        } else if (!this.#failures.has(key)) {
          const stillEquivalent = await this.#verifyDeferredEquivalence(existingDeferred);
          if (stillEquivalent && this.#currentDeferred(key, existingDeferred)) {
            this.#failures.delete(key);
            continue;
          }
          this.#retireDeferred(key, existingDeferred, false);
        } else {
          this.#retireDeferred(key, existingDeferred, false);
        }
      }
      if (
        starts !== undefined &&
        !starts.has(`${String(target.packageId)}\u0000${String(target.componentId)}`)
      )
        continue;
      if (
        authenticationGeneration !== this.#authenticationGeneration(target) ||
        !this.#desired.has(key)
      )
        continue;
      try {
        if (
          !this.#failures.has(key) &&
          (await this.#tryHydrateDeferredFromCache(key, target, authenticationGeneration))
        ) {
          if (authenticationGeneration !== this.#authenticationGeneration(target)) continue;
          this.#failures.delete(key);
          continue;
        }
        await this.#connectOnce(target, true);
        if (authenticationGeneration !== this.#authenticationGeneration(target)) continue;
        this.#failures.delete(key);
      } catch (error) {
        if (
          authenticationGeneration !== this.#authenticationGeneration(target) ||
          !this.#desired.has(key)
        )
          continue;
        // Independent MCP server failure must not block siblings, but the
        // component must not remain advertised as effective/active.
        this.#failures.set(key, {
          target,
          reason: error instanceof Error ? error.message : "MCP connection failed.",
          at: this.#now().toISOString(),
          // Only a server added by hand carries the host's own sign-in on
          // connect, so only its refusal is one a sign-in here can answer.
          ...(target.addedByHand === true &&
          error instanceof McpHttpStatusError &&
          error.signInOffered
            ? { signInOffered: true as const }
            : {}),
        });
      }
    }
  }

  /**
   * `grant: "unchanged"` is a sign-out that found no grant, such as cancelling
   * a first sign-in. The server's refusal that offered the sign-in still
   * stands then, so it is kept while it is the newest fact: dropping it made
   * the thread stop offering Sign in until another turn failed the same way.
   */
  async invalidateAuthentication(
    extensionId: string,
    componentId: string,
    change?: McpAuthenticationChange,
  ): Promise<void> {
    const matches = (target: AgentPluginMcpSessionKey) =>
      target.extensionId === extensionId && target.componentId === componentId;
    const identity = { extensionId, componentId };
    this.#authenticationGenerations.set(
      authenticationKey(identity),
      this.#authenticationGeneration(identity) + 1,
    );
    for (const [key, connection] of this.#connections)
      if (matches(connection.target)) {
        connection.controller.abort();
        if (this.#connections.get(key) === connection) this.#connections.delete(key);
      }
    for (const [key, target] of this.#desired) if (matches(target)) this.#desired.delete(key);
    this.#evictStdioCatalogForComponent(identity);
    let droppedDeferred = false;
    for (const [key, deferred] of this.#deferredSessions) {
      if (matches(deferred)) {
        deferred.abortController.abort();
        this.#deferredSessions.delete(key);
        droppedDeferred = true;
      }
    }
    if (droppedDeferred) this.#reindex();
    // Kept only while it is still the component's newest fact, so a cancel
    // never brings back an older refusal over a later failure or connection.
    let newest:
      | { readonly key: string; readonly at: string; readonly offered: boolean }
      | undefined;
    for (const [key, failure] of this.#failures)
      if (matches(failure.target) && (newest === undefined || newest.at < failure.at))
        newest = { key, at: failure.at, offered: failure.signInOffered === true };
    const lastConnected = this.#lastConnected.get(authenticationKey(identity))?.at;
    const kept =
      change?.grant === "unchanged" &&
      newest?.offered === true &&
      (lastConnected === undefined || lastConnected < newest.at)
        ? newest.key
        : undefined;
    for (const [key, failure] of this.#failures)
      if (matches(failure.target) && key !== kept) this.#failures.delete(key);
    const closing: Promise<void>[] = [];
    for (const [key, record] of this.#sessions)
      if (matches(record)) closing.push(this.#close(key, record));
    await Promise.allSettled(closing);
  }

  #authenticationGeneration(
    target: Pick<AgentPluginMcpSessionKey, "extensionId" | "componentId">,
  ): number {
    return this.#authenticationGenerations.get(authenticationKey(target)) ?? 0;
  }

  #currentRecord(key: string, record: AgentPluginMcpSessionRecord): boolean {
    return (
      this.#sessions.get(key) === record &&
      this.#desired.has(key) &&
      (record.referenceSource === undefined ||
        record.authentication?.googleGrantCurrent?.() === true) &&
      record.authenticationGeneration === this.#authenticationGeneration(record)
    );
  }

  #targetMatches(a: AgentPluginMcpSessionTarget, b: AgentPluginMcpSessionTarget): boolean {
    return (
      a.extensionId === b.extensionId &&
      a.packageId === b.packageId &&
      a.componentId === b.componentId &&
      a.version === b.version &&
      a.digest === b.digest &&
      a.configurationEntryPoint === b.configurationEntryPoint &&
      authorityScopeKey(a.scope) === authorityScopeKey(b.scope) &&
      a.strict === b.strict &&
      (a.allowNetwork === true) === (b.allowNetwork === true) &&
      a.userAdded === b.userAdded &&
      (a.addedByHand === true) === (b.addedByHand === true) &&
      (a.exclusive === true) === (b.exclusive === true) &&
      a.sourceRef === b.sourceRef &&
      canonicalJson(a.egressHosts ?? []) === canonicalJson(b.egressHosts ?? []) &&
      canonicalJson(a.askEveryCall ?? []) === canonicalJson(b.askEveryCall ?? [])
    );
  }

  #desiredMatches(key: string, target: AgentPluginMcpSessionTarget): boolean {
    const desired = this.#desired.get(key);
    return desired !== undefined && this.#targetMatches(desired, target);
  }

  #policyMatchesTarget(target: AgentPluginMcpSessionTarget): boolean {
    const currentStrict = this.#strictForScope(target.scope);
    const currentAllowNetwork =
      target.addedByHand === true &&
      target.sourceRef !== undefined &&
      this.#allowNetworkForSource?.(target.sourceRef) === true;
    return (
      currentStrict === target.strict && currentAllowNetwork === (target.allowNetwork === true)
    );
  }

  #isDeferredFresh(deferred: DeferredStdioSessionRecord, nowMs = this.#now().getTime()): boolean {
    if (nowMs >= deferred.expiresAtMs) return false;
    const cached = this.#stdioToolCatalogCache.get(deferred.cacheKey);
    if (cached === undefined) return false;
    if (nowMs >= cached.expiresAtMs) return false;
    return cached.catalogDigest === deferred.catalogDigest;
  }

  #currentDeferred(key: string, deferred: DeferredStdioSessionRecord): boolean {
    return (
      this.#deferredSessions.get(key) === deferred &&
      this.#desiredMatches(key, deferred.target) &&
      deferred.authenticationGeneration === this.#authenticationGeneration(deferred) &&
      this.#isDeferredFresh(deferred)
    );
  }

  #retireDeferredForCacheKey(cacheKey: string): void {
    let changed = false;
    for (const [key, deferred] of this.#deferredSessions) {
      if (deferred.cacheKey === cacheKey) {
        deferred.abortController.abort();
        this.#deferredSessions.delete(key);
        const connection = this.#connections.get(key);
        if (connection?.expectedDeferred === deferred) {
          connection.controller.abort();
          this.#connections.delete(key);
        }
        changed = true;
      }
    }
    if (changed) this.#reindex();
  }

  #pruneExpiredAndEvictedDeferred(): void {
    const nowMs = this.#now().getTime();
    for (const [cacheKey, entry] of this.#stdioToolCatalogCache) {
      if (nowMs >= entry.expiresAtMs) {
        this.#stdioToolCatalogCache.delete(cacheKey);
      }
    }
    let changed = false;
    for (const [key, deferred] of this.#deferredSessions) {
      if (!this.#isDeferredFresh(deferred, nowMs)) {
        deferred.abortController.abort();
        this.#deferredSessions.delete(key);
        const connection = this.#connections.get(key);
        if (connection?.expectedDeferred === deferred) {
          connection.controller.abort();
          this.#connections.delete(key);
        }
        changed = true;
      }
    }
    if (changed) this.#reindex();
  }

  #retireDeferred(
    key: string,
    deferred: DeferredStdioSessionRecord,
    evictComponentCatalog: boolean,
  ): void {
    deferred.abortController.abort();
    const connection = this.#connections.get(key);
    if (connection?.expectedDeferred === deferred) {
      connection.controller.abort();
      this.#connections.delete(key);
    }
    if (this.#deferredSessions.get(key) === deferred) {
      this.#deferredSessions.delete(key);
      this.#reindex();
    }
    if (evictComponentCatalog) this.#evictStdioCatalogForComponent(deferred);
  }

  #evictStdioCatalogForComponent(
    target: Pick<AgentPluginMcpSessionKey, "extensionId" | "componentId">,
  ): void {
    const evictedKeys: string[] = [];
    for (const [cacheKey, entry] of this.#stdioToolCatalogCache) {
      if (entry.extensionId === target.extensionId && entry.componentId === target.componentId) {
        this.#stdioToolCatalogCache.delete(cacheKey);
        evictedKeys.push(cacheKey);
      }
    }
    for (const cacheKey of evictedKeys) this.#retireDeferredForCacheKey(cacheKey);
  }

  #lookupStdioToolCatalog(cacheKey: string): CachedStdioToolCatalog | undefined {
    if (this.#toolCatalogCacheMaxEntries === 0) return undefined;
    const entry = this.#stdioToolCatalogCache.get(cacheKey);
    if (entry === undefined) return undefined;
    if (this.#now().getTime() >= entry.expiresAtMs) {
      this.#stdioToolCatalogCache.delete(cacheKey);
      this.#retireDeferredForCacheKey(cacheKey);
      return undefined;
    }
    // Refresh recency for LRU eviction.
    this.#stdioToolCatalogCache.delete(cacheKey);
    this.#stdioToolCatalogCache.set(cacheKey, entry);
    return entry;
  }

  #storeStdioToolCatalog(
    entry: Omit<CachedStdioToolCatalog, "catalogDigest" | "cachedAtMs" | "expiresAtMs">,
  ): void {
    if (this.#toolCatalogCacheMaxEntries === 0) return;
    const nowMs = this.#now().getTime();
    const evictedKeys: string[] = [];
    for (const [key, existing] of this.#stdioToolCatalogCache) {
      if (nowMs >= existing.expiresAtMs) {
        this.#stdioToolCatalogCache.delete(key);
        evictedKeys.push(key);
      }
    }
    const catalogDigest = stdioToolCatalogDigest(entry);
    const previous = this.#stdioToolCatalogCache.get(entry.cacheKey);
    if (previous !== undefined && previous.catalogDigest !== catalogDigest) {
      evictedKeys.push(entry.cacheKey);
    }
    this.#stdioToolCatalogCache.delete(entry.cacheKey);
    this.#stdioToolCatalogCache.set(entry.cacheKey, {
      ...entry,
      catalogDigest,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + this.#toolCatalogCacheTtlMs,
    });
    while (this.#stdioToolCatalogCache.size > this.#toolCatalogCacheMaxEntries) {
      const oldest = this.#stdioToolCatalogCache.keys().next().value;
      if (oldest === undefined) break;
      this.#stdioToolCatalogCache.delete(oldest);
      evictedKeys.push(oldest);
    }
    for (const evictedKey of evictedKeys) this.#retireDeferredForCacheKey(evictedKey);
  }

  async drainAll(): Promise<void> {
    this.#desired.clear();
    this.#failures.clear();
    for (const deferred of this.#deferredSessions.values()) deferred.abortController.abort();
    this.#deferredSessions.clear();
    this.#stdioToolCatalogCache.clear();
    this.#toolIndex.clear();
    for (const timer of this.#idleTimers.values()) clearTimeout(timer);
    this.#idleTimers.clear();
    for (const connection of this.#connections.values()) connection.controller.abort();
    await Promise.allSettled(
      [...this.#connections.values()].map((connection) => connection.promise),
    );
    for (const [key, record] of this.#sessions) {
      await this.#close(key, record);
    }
  }

  /**
   * Applies lifecycle mutations without widening Settings into thread authority.
   * Only sessions whose installed package/component stopped being effective are
   * drained; unrelated transports and in-flight calls remain intact.
   */
  async reconcileLifecycleSnapshot(snapshot: ExtensionSnapshot): Promise<void> {
    const retained = new Set<string>();
    const stillEffective = (target: AgentPluginMcpSessionKey) => {
      const packageState = snapshot.packages.find(
        (candidate) =>
          candidate.extensionId === target.extensionId &&
          candidate.packageId === target.packageId &&
          candidate.version === target.version &&
          candidate.digest === target.digest,
      );
      const componentState = packageState?.components.find(
        (candidate) => candidate.component.id === target.componentId,
      );
      return componentState?.effectiveState.kind === "effective";
    };
    for (const [key, target] of this.#desired) if (stillEffective(target)) retained.add(key);

    for (const key of this.#desired.keys()) {
      if (!retained.has(key)) this.#desired.delete(key);
    }

    const abortedConnections: Promise<void>[] = [];
    for (const [key, connection] of this.#connections) {
      if (!retained.has(key)) {
        connection.controller.abort();
        if (this.#connections.get(key) === connection) this.#connections.delete(key);
        abortedConnections.push(connection.promise);
      }
    }

    let droppedDeferred = false;
    for (const [key, deferred] of this.#deferredSessions) {
      if (!retained.has(key)) {
        deferred.abortController.abort();
        this.#deferredSessions.delete(key);
        droppedDeferred = true;
      }
    }
    if (droppedDeferred) this.#reindex();

    const evictedCacheKeys: string[] = [];
    for (const [cacheKey, entry] of this.#stdioToolCatalogCache) {
      const packageState = snapshot.packages.find(
        (candidate) =>
          candidate.extensionId === entry.extensionId &&
          candidate.packageId === entry.packageId &&
          candidate.version === entry.version &&
          candidate.digest === entry.digest,
      );
      const componentState = packageState?.components.find(
        (candidate) => candidate.component.id === entry.componentId,
      );
      if (componentState?.effectiveState.kind !== "effective") {
        this.#stdioToolCatalogCache.delete(cacheKey);
        evictedCacheKeys.push(cacheKey);
      }
    }
    for (const cacheKey of evictedCacheKeys) this.#retireDeferredForCacheKey(cacheKey);

    if (abortedConnections.length > 0) await Promise.allSettled(abortedConnections);

    for (const [key, record] of this.#sessions) {
      if (!retained.has(key)) await this.#close(key, record);
    }
    // A cancelled first sign-in keeps its refusal without a desired session
    // (see invalidateAuthentication), so that refusal is judged by its own
    // package: an unrelated extension change must not hide Sign in.
    for (const [key, failure] of this.#failures)
      if (!retained.has(key) && !(failure.signInOffered === true && stillEffective(failure.target)))
        this.#failures.delete(key);
    const installed = new Set(
      snapshot.packages.flatMap((packageState) =>
        packageState.components.map((componentState) =>
          authenticationKey({
            extensionId: packageState.extensionId,
            componentId: componentState.component.id,
          }),
        ),
      ),
    );
    for (const key of this.#lastConnected.keys()) {
      if (!installed.has(key)) this.#lastConnected.delete(key);
    }
  }

  async #prepareTargetLaunch(
    target: AgentPluginMcpSessionTarget,
    authenticationGeneration: number,
    signal?: AbortSignal,
  ): Promise<PreparedTargetLaunch | undefined> {
    const versionRef = {
      extensionId: target.extensionId,
      packageId: target.packageId,
      version: target.version,
      digest: target.digest,
    };
    const mcpJson = JSON.parse(
      await this.#store.readVerifiedConfiguration(versionRef, target.componentId),
    );
    const pluginRoot = this.#store.contentRoot(versionRef);
    // On Windows there is no network-off-only wrapper for unconfined host-PATH
    // launchers. Keep offline hand-added stdio servers in Windows AppContainer
    // (`.exe` only, `reach: "confined-stdio"`) unless the person explicitly
    // opted into outbound network access outside Strict (`reach: "network"`).
    const relaxedStdio =
      !target.strict &&
      target.addedByHand === true &&
      (this.#platform !== "win32" || target.allowNetwork === true);
    const plan = await prepareAgentPluginMcpRuntime(mcpJson, {
      pluginRoot,
      pluginDataRoot: this.#store.pluginDataRoot(),
      pluginIdentity: `${target.extensionId}-${target.packageId}`,
      // Relaxed stdio launches receive the clean host toolchain environment
      // (including host PATH) from `nodeExtensionProcessPort`; passing the
      // confined fixed base environment here would overwrite host PATH even
      // when the server declared no PATH override.
      baseEnv: relaxedStdio ? {} : this.#baseEnv,
      supportedTransports: new Set(["stdio", "streamable-http"]),
      ...(target.userAdded ? { allowAbsoluteStdioCommand: true } : {}),
    });
    const selectedLaunch = selectMcpServer(
      plan.launches,
      target.serverNameHint,
      target.componentId,
    );
    if (selectedLaunch === undefined) {
      throw new Error(`MCP server for ${target.componentId} is unavailable.`);
    }
    const service =
      selectedLaunch.transport === "streamable-http"
        ? googleWorkspaceServiceForResource(selectedLaunch.url)
        : undefined;
    const editor = googleEditorTools(service);
    const documentTurn =
      (target.scope.mode === THREAD_ROUTE.folder || target.scope.mode === THREAD_ROUTE.checkout) &&
      target.scope.projectId !== null &&
      target.scope.threadId !== null;
    if (editor && (!documentTurn || !target.userAdded)) {
      throw new Error("Google document tools require a connected Project with a folder.");
    }
    const withSecrets =
      target.userAdded && this.#resolveUserAddedSecrets !== undefined
        ? await this.#resolveUserAddedSecrets(selectedLaunch, {
            extensionId: target.extensionId,
            componentId: target.componentId,
          })
        : selectedLaunch;
    if (signal?.aborted || authenticationGeneration !== this.#authenticationGeneration(target))
      return undefined;
    const launch =
      withSecrets.transport === "stdio" &&
      !isAbsoluteForPlatform(withSecrets.command, this.#platform)
        ? {
            ...withSecrets,
            command: relaxedStdio
              ? await resolveTrustedHostExecutable(
                  withSecrets.command,
                  this.#hostPath,
                  this.#baseEnv.PATH,
                  this.#platform,
                )
              : await resolveApprovedExecutable(
                  withSecrets.command,
                  this.#baseEnv.PATH,
                  this.#platform,
                ),
          }
        : withSecrets;
    if (signal?.aborted || authenticationGeneration !== this.#authenticationGeneration(target))
      return undefined;
    return { launch, relaxedStdio, service, editor, documentTurn };
  }

  async #computeStdioCacheKey(
    target: AgentPluginMcpSessionTarget,
    launch: Extract<AgentPluginsMcpLaunchSpec, { readonly transport: "stdio" }>,
    relaxedStdio: boolean,
    authenticationGeneration: number,
  ): Promise<string | undefined> {
    if (this.#toolCatalogCacheMaxEntries === 0) return undefined;
    let checkoutContext = "";
    if (this.#checkoutContextForScope !== undefined) {
      const resolved = this.#checkoutContextForScope(target.scope);
      if (target.scope.mode === THREAD_ROUTE.checkout && resolved === undefined) return undefined;
      checkoutContext = resolved ?? "";
    }
    let connectorSource: ContentProvenance["connectorSource"] | null = null;
    if (this.#connectorResultSource !== undefined) {
      try {
        connectorSource = (await this.#connectorResultSource(target)) ?? null;
      } catch {
        return undefined;
      }
    }
    // Hash all equivalence inputs with an ephemeral per-manager secret so raw
    // secrets never appear in cache keys or entries, while any change to
    // server identity, launch inputs, Project, working directory, checkout
    // context, account/credential generation, or policy misses the cache.
    const equivalence = canonicalJson({
      hostId: String(target.scope.hostId),
      mode: target.scope.mode,
      projectId: target.scope.projectId === null ? null : String(target.scope.projectId),
      checkoutContext,
      extensionId: target.extensionId,
      packageId: target.packageId,
      componentId: target.componentId,
      version: target.version,
      digest: target.digest,
      configurationEntryPoint: target.configurationEntryPoint,
      serverName: launch.name,
      authenticationGeneration,
      connectorSource,
      platform: this.#platform,
      strict: target.strict,
      relaxedStdio,
      userAdded: target.userAdded,
      addedByHand: target.addedByHand === true,
      allowNetwork: target.allowNetwork === true,
      egressHosts: target.egressHosts ?? [],
      askEveryCall: target.askEveryCall ?? [],
      exclusive: target.exclusive === true,
      hostPath: relaxedStdio ? this.#hostPath : "",
      command: launch.command,
      args: launch.args,
      cwd: launch.cwd,
      env: launch.env,
    });
    return createHmac("sha256", this.#cacheKeySecret).update(equivalence).digest("hex");
  }

  async #tryHydrateDeferredFromCache(
    key: string,
    target: AgentPluginMcpSessionTarget,
    authenticationGeneration: number,
  ): Promise<boolean> {
    if (this.#toolCatalogCacheMaxEntries === 0 || this.#stdioSupervisor === undefined) return false;
    const prepared = await this.#prepareTargetLaunch(target, authenticationGeneration);
    if (prepared === undefined || prepared.launch.transport !== "stdio") return false;
    await validateStdioLaunchPreconditions({
      launch: prepared.launch,
      platform: this.#platform,
      relaxedStdio: prepared.relaxedStdio,
      ...(target.egressHosts === undefined ? {} : { egressHosts: target.egressHosts }),
    });
    const cacheKey = await this.#computeStdioCacheKey(
      target,
      prepared.launch,
      prepared.relaxedStdio,
      authenticationGeneration,
    );
    if (cacheKey === undefined) return false;
    const cached = this.#lookupStdioToolCatalog(cacheKey);
    if (cached === undefined) return false;
    const compileInput = mcpCatalogueCompiler();
    const tools: PreparedMcpTool[] = [];
    for (const listed of cached.tools) {
      const rebuilt = await prepareMcpTool(target, listed, compileInput, false);
      if (rebuilt === undefined) {
        this.#stdioToolCatalogCache.delete(cacheKey);
        return false;
      }
      tools.push(rebuilt);
    }
    if (
      (await this.#connectorCallsOff?.(target)) === true ||
      authenticationGeneration !== this.#authenticationGeneration(target) ||
      !this.#desiredMatches(key, target) ||
      this.#sessions.has(key) ||
      this.#stdioToolCatalogCache.get(cacheKey)?.catalogDigest !== cached.catalogDigest ||
      this.#now().getTime() >= cached.expiresAtMs
    ) {
      return false;
    }
    const deferred: DeferredStdioSessionRecord = {
      extensionId: target.extensionId,
      packageId: target.packageId,
      componentId: target.componentId,
      version: target.version,
      digest: target.digest,
      configurationEntryPoint: target.configurationEntryPoint,
      scope: target.scope,
      target,
      cacheKey,
      catalogDigest: cached.catalogDigest,
      serverName: cached.serverName,
      tools,
      reach: cached.reach,
      strict: target.strict,
      ...(target.allowNetwork === true ? { allowNetwork: true as const } : {}),
      askEveryCall: target.askEveryCall ?? [],
      authenticationGeneration,
      toolDefinitionDigests: new Map(
        tools.map((tool) => [tool.listed.name, extensionToolDefinitionDigest(tool.listed)]),
      ),
      cachedAtMs: cached.cachedAtMs,
      expiresAtMs: cached.expiresAtMs,
      abortController: new AbortController(),
    };
    this.#deferredSessions.set(key, deferred);
    this.#reindex();
    return true;
  }

  #deferredCatalogMatchesLive(
    deferred: DeferredStdioSessionRecord,
    record: AgentPluginMcpSessionRecord,
  ): boolean {
    if (
      record.serverName !== deferred.serverName ||
      record.reach !== deferred.reach ||
      record.strict !== deferred.strict ||
      (record.allowNetwork === true) !== (deferred.allowNetwork === true)
    ) {
      return false;
    }
    const liveCatalogDigest = stdioToolCatalogDigest({
      serverName: record.serverName,
      reach: record.reach,
      tools: record.tools.map((tool) => tool.listed),
    });
    if (liveCatalogDigest !== deferred.catalogDigest) return false;
    if (record.tools.length !== deferred.tools.length) return false;
    const liveByName = new Map(record.tools.map((tool) => [tool.listed.name, tool]));
    const deferredModelCount = deferred.tools.filter((tool) =>
      offeredTo(tool.listed, "model"),
    ).length;
    const liveModelCount = record.tools.filter((tool) => offeredTo(tool.listed, "model")).length;
    if (deferredModelCount !== liveModelCount) return false;
    for (const deferredTool of deferred.tools) {
      const liveTool = liveByName.get(deferredTool.listed.name);
      if (liveTool === undefined) return false;
      if (Boolean(liveTool.validateInput) !== Boolean(deferredTool.validateInput)) return false;
      if (offeredTo(liveTool.listed, "model") !== offeredTo(deferredTool.listed, "model")) {
        return false;
      }
      if (offeredTo(liveTool.listed, "app") !== offeredTo(deferredTool.listed, "app")) {
        return false;
      }
      if ((liveTool.listed.readOnly === true) !== (deferredTool.listed.readOnly === true)) {
        return false;
      }
      if (
        (liveTool.listed.app?.resourceUri ?? undefined) !==
        (deferredTool.listed.app?.resourceUri ?? undefined)
      ) {
        return false;
      }
      if (
        record.toolDefinitionDigests.get(deferredTool.listed.name) !==
        deferred.toolDefinitionDigests.get(deferredTool.listed.name)
      ) {
        return false;
      }
    }
    return true;
  }

  async #verifyDeferredEquivalence(
    deferred: DeferredStdioSessionRecord,
    signal?: AbortSignal,
  ): Promise<boolean> {
    try {
      const prepared = await this.#prepareTargetLaunch(
        deferred.target,
        deferred.authenticationGeneration,
        signal,
      );
      if (prepared === undefined || prepared.launch.transport !== "stdio") return false;
      await validateStdioLaunchPreconditions({
        launch: prepared.launch,
        platform: this.#platform,
        relaxedStdio: prepared.relaxedStdio,
        ...(deferred.target.egressHosts === undefined
          ? {}
          : { egressHosts: deferred.target.egressHosts }),
      });
      const currentKey = await this.#computeStdioCacheKey(
        deferred.target,
        prepared.launch,
        prepared.relaxedStdio,
        deferred.authenticationGeneration,
      );
      return currentKey === deferred.cacheKey;
    } catch {
      return false;
    }
  }

  async #connect(
    target: AgentPluginMcpSessionTarget,
    authenticationGeneration: number,
    controller: AbortController,
    expectedDeferred?: DeferredStdioSessionRecord,
  ): Promise<void> {
    const key = sessionKey(target);
    if (
      controller.signal.aborted ||
      authenticationGeneration !== this.#authenticationGeneration(target) ||
      !this.#desiredMatches(key, target)
    ) {
      return;
    }
    if (expectedDeferred !== undefined) {
      if (!this.#currentDeferred(key, expectedDeferred)) return;
      if (!this.#policyMatchesTarget(target)) {
        this.#retireDeferred(key, expectedDeferred, true);
        throw new DeferredValidationError(
          "MCP server policy changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
        );
      }
    }
    if ((await this.#connectorCallsOff?.(target)) === true || controller.signal.aborted) {
      if (expectedDeferred !== undefined) this.#retireDeferred(key, expectedDeferred, true);
      return;
    }
    const prepared = await this.#prepareTargetLaunch(
      target,
      authenticationGeneration,
      controller.signal,
    );
    if (prepared === undefined) return;
    const { launch, relaxedStdio, service, editor, documentTurn } = prepared;
    if (expectedDeferred !== undefined) {
      if (launch.transport !== "stdio") {
        this.#retireDeferred(key, expectedDeferred, true);
        throw new DeferredValidationError(
          "MCP server inputs changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
        );
      }
      await validateStdioLaunchPreconditions({
        launch,
        platform: this.#platform,
        relaxedStdio,
        ...(target.egressHosts === undefined ? {} : { egressHosts: target.egressHosts }),
      });
    }
    const stdioCacheKey =
      launch.transport === "stdio"
        ? await this.#computeStdioCacheKey(target, launch, relaxedStdio, authenticationGeneration)
        : undefined;
    if (
      controller.signal.aborted ||
      authenticationGeneration !== this.#authenticationGeneration(target) ||
      !this.#desiredMatches(key, target)
    )
      return;
    const authentication =
      target.userAdded && launch.transport === "streamable-http"
        ? await this.#bindUserAddedAuthentication?.(launch, target)
        : undefined;
    const documentTools = documentTurn && (editor !== undefined || service?.id === "google-drive");
    const source =
      documentTools && authentication?.googleGrantCurrent?.() === true
        ? await this.#connectorResultSource?.(target).catch(() => undefined)
        : undefined;
    const referenceSource = source && /^sha256:[a-f0-9]{64}$/.test(source) ? source : undefined;
    if (editor && (!referenceSource || authentication?.googleGrantCurrent?.() !== true))
      throw new Error("Google document tools require an active catalog connection.");
    // Revalidate eligibility, policy, desired-session identity, and expected
    // deferred equivalence immediately before spawning the supervised process.
    if (
      controller.signal.aborted ||
      authenticationGeneration !== this.#authenticationGeneration(target) ||
      !this.#desiredMatches(key, target) ||
      (await this.#connectorCallsOff?.(target)) === true
    ) {
      if (expectedDeferred !== undefined) this.#retireDeferred(key, expectedDeferred, true);
      return;
    }
    if (!this.#policyMatchesTarget(target)) {
      if (expectedDeferred !== undefined) {
        this.#retireDeferred(key, expectedDeferred, true);
        throw new DeferredValidationError(
          "MCP server policy changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
        );
      }
      return;
    }
    if (expectedDeferred !== undefined) {
      if (!this.#currentDeferred(key, expectedDeferred)) return;
      if (stdioCacheKey === undefined || stdioCacheKey !== expectedDeferred.cacheKey) {
        this.#retireDeferred(key, expectedDeferred, true);
        throw new DeferredValidationError(
          "MCP server inputs changed since its tools were cached. Refresh this task's extension tools before trying again; no tool call was sent.",
        );
      }
    }
    const timeout = setTimeout(() => controller.abort(), this.#connectionTimeoutMs);
    timeout.unref?.();
    let session: AgentPluginMcpSession;
    let connectedSession: AgentPluginMcpSession | undefined;
    try {
      session = await connectAgentPluginMcpSession(launch, {
        signal: controller.signal,
        onTransportClosed: () =>
          this.#handleTransportClosed(
            key,
            target,
            authenticationGeneration,
            controller,
            connectedSession,
          ),
        ...(this.#fetch === undefined ? {} : { fetch: this.#fetch }),
        ...(launch.transport !== "stdio" || this.#stdioSupervisor === undefined
          ? {}
          : {
              stdioProcess: supervisedStdioProcessPort({
                supervisor: this.#stdioSupervisor,
                target,
                platform: this.#platform,
                relaxedStdio,
                allowNetwork: relaxedStdio && target.allowNetwork === true,
                hostPath: this.#hostPath,
                ...(this.#createTemporaryDirectory === undefined
                  ? {}
                  : { createTemporaryDirectory: this.#createTemporaryDirectory }),
                ...(target.egressHosts === undefined ? {} : { egressHosts: target.egressHosts }),
                ...(target.exclusive === true
                  ? {
                      exclusive: {
                        acquire: () => {
                          const exclusiveKey = `${target.extensionId}:${target.packageId}:${target.componentId}`;
                          if (this.#exclusiveHolders.has(exclusiveKey)) return undefined;
                          this.#exclusiveHolders.add(exclusiveKey);
                          // Effective once: a late second release (exit, then stop)
                          // must not delete a later holder's entry.
                          let released = false;
                          return () => {
                            if (released) return;
                            released = true;
                            this.#exclusiveHolders.delete(exclusiveKey);
                          };
                        },
                      },
                    }
                  : {}),
              }),
            }),
      });
    } catch (error) {
      if (
        error instanceof McpHttpStatusError &&
        error.status === 401 &&
        authenticationGeneration === this.#authenticationGeneration(target)
      )
        await authentication?.rejected().catch(() => undefined);
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const duplicateToolNames = duplicatedMcpToolNames(session.tools);
    const compileInput = mcpCatalogueCompiler();
    const tools: PreparedMcpTool[] = [];
    for (const tool of session.tools) {
      if (duplicateToolNames.has(tool.name)) continue;
      if (editor) {
        if (!offeredTo(tool, "model")) continue;
        if (
          tool.name === editor.update &&
          tool.description?.trim() &&
          !authentication?.googleReadOnly
        ) {
          // Keep the original listing for the per-tool digest. Its update schema
          // is never compiled, advertised as executable or dispatched.
          tools.push({
            listed: tool,
            providerDefinition: decodeProviderToolDefinition({
              name: toolQualifiedName(target, tool.name),
              description: `Reference only. Read the native edit description with ${GOOGLE_REFERENCE_TOOL}. Direct updates are unavailable.`,
              inputSchema: { type: "object", additionalProperties: false },
            }),
          });
          continue;
        }
        if (!editor.reads.includes(tool.name) || !tool.readOnly) continue;
      }
      const prepared = await prepareMcpTool(target, tool, compileInput, documentTools);
      if (prepared !== undefined) tools.push(prepared);
    }
    const record: AgentPluginMcpSessionRecord = {
      target,
      connectedAt: this.#now().toISOString(),
      extensionId: target.extensionId,
      packageId: target.packageId,
      componentId: target.componentId,
      version: target.version,
      digest: target.digest,
      configurationEntryPoint: target.configurationEntryPoint,
      scope: target.scope,
      serverName: launch.name,
      session,
      tools,
      // Under Strict (or for catalog/non-hand-added servers), stdio launches
      // run confined offline or through the catalog's host allow-list proxy.
      // Outside Strict, a hand-added stdio server with opt-in network access
      // is judged as `network` so outside-content tainting and Watcher apply.
      reach:
        session.transport !== "stdio"
          ? "network"
          : relaxedStdio && target.allowNetwork === true
            ? "network"
            : target.egressHosts === undefined
              ? "confined-stdio"
              : "proxied-stdio",
      strict: target.strict,
      ...(target.allowNetwork === true ? { allowNetwork: true as const } : {}),
      askEveryCall: target.askEveryCall ?? [],
      authenticationGeneration,
      ...(referenceSource === undefined ? {} : { referenceSource }),
      ...(editor ? { googleEditor: true } : {}),
      ...(authentication === undefined ? {} : { authentication }),
      toolDefinitionDigests: new Map(
        tools.map((tool) => [tool.listed.name, extensionToolDefinitionDigest(tool.listed)]),
      ),
    };
    if (
      controller.signal.aborted ||
      (referenceSource !== undefined && authentication?.googleGrantCurrent?.() !== true) ||
      authenticationGeneration !== this.#authenticationGeneration(target) ||
      !this.#desiredMatches(key, target) ||
      !this.#policyMatchesTarget(target) ||
      this.#sessions.has(key) ||
      (expectedDeferred !== undefined && !this.#currentDeferred(key, expectedDeferred))
    ) {
      await this.#closeTransport(session);
      if (
        controller.signal.aborted &&
        authenticationGeneration === this.#authenticationGeneration(target) &&
        this.#desiredMatches(key, target)
      )
        throw new Error("MCP connection closed before initialization completed.");
      return;
    }
    // Validate the ENTIRE offered deferred catalog before promoting the live
    // session, storing any cache entry, or updating the global tool index.
    if (
      expectedDeferred !== undefined &&
      !this.#deferredCatalogMatchesLive(expectedDeferred, record)
    ) {
      this.#desired.delete(key);
      await this.#closeTransport(session);
      this.#retireDeferred(key, expectedDeferred, true);
      throw new DeferredValidationError(
        "MCP server tool definition changed when the server started. Refresh this task's extension tools before trying again; no tool call was sent.",
      );
    }
    const connectedAt = this.#now().toISOString();
    const promotedRecord: AgentPluginMcpSessionRecord = { ...record, connectedAt };
    this.#deferredSessions.delete(key);
    this.#sessions.set(key, promotedRecord);
    connectedSession = session;
    if (session.transport === "stdio" && stdioCacheKey !== undefined) {
      this.#storeStdioToolCatalog({
        cacheKey: stdioCacheKey,
        extensionId: target.extensionId,
        packageId: target.packageId,
        componentId: target.componentId,
        version: target.version,
        digest: target.digest,
        serverName: launch.name,
        reach: promotedRecord.reach,
        tools: tools.map((preparedTool) => preparedTool.listed),
      });
    }
    this.#lastConnected.set(authenticationKey(target), {
      target,
      at: connectedAt,
    });
    this.#touchIdle(key);
    this.#reindex();
  }

  #connectOnce(
    target: AgentPluginMcpSessionTarget,
    eager = true,
    expectedDeferred?: DeferredStdioSessionRecord,
  ): Promise<void> {
    const key = sessionKey(target);
    const generation = this.#authenticationGeneration(target);
    const existing = this.#connections.get(key);
    if (
      existing !== undefined &&
      existing.generation === generation &&
      !existing.controller.signal.aborted &&
      this.#targetMatches(existing.target, target) &&
      existing.expectedDeferred === expectedDeferred
    ) {
      if (eager) existing.eager = true;
      return existing.promise;
    }
    const controller = new AbortController();
    const onDeferredAbort = () => controller.abort();
    if (expectedDeferred !== undefined) {
      if (expectedDeferred.abortController.signal.aborted) controller.abort();
      else
        expectedDeferred.abortController.signal.addEventListener("abort", onDeferredAbort, {
          once: true,
        });
    }
    const pending = this.#connect(target, generation, controller, expectedDeferred).finally(() => {
      expectedDeferred?.abortController.signal.removeEventListener("abort", onDeferredAbort);
      if (this.#connections.get(key)?.promise === pending) this.#connections.delete(key);
    });
    this.#connections.set(key, {
      target,
      generation,
      controller,
      promise: pending,
      ...(expectedDeferred === undefined ? {} : { expectedDeferred }),
      eager,
      waiters: 0,
    });
    return pending;
  }

  /**
   * Starts a deferred local stdio session on first tool call, coalescing
   * concurrent first calls within this one eligible session. If every waiting
   * caller cancels before startup finishes, the startup controller is aborted
   * so the spawned process is stopped and released.
   */
  async #connectLazy(deferred: DeferredStdioSessionRecord, signal?: AbortSignal): Promise<void> {
    const key = sessionKey(deferred.target);
    const promise = this.#connectOnce(deferred.target, false, deferred);
    const entry = this.#connections.get(key);
    if (entry === undefined) {
      await promise;
      return;
    }
    entry.waiters += 1;
    let released = false;
    const releaseWaiter = (aborted: boolean) => {
      if (released) return;
      released = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (aborted && !entry.eager && entry.waiters === 0) {
        entry.controller.abort();
      }
    };
    if (signal === undefined) {
      try {
        await promise;
      } finally {
        releaseWaiter(false);
      }
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        releaseWaiter(true);
        reject(new DOMException("MCP tool call was cancelled before dispatch.", "AbortError"));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        () => {
          signal.removeEventListener("abort", onAbort);
          releaseWaiter(false);
          resolve();
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort);
          releaseWaiter(false);
          reject(error);
        },
      );
    });
  }

  #handleTransportClosed(
    key: string,
    target: AgentPluginMcpSessionTarget,
    authenticationGeneration: number,
    controller: AbortController,
    session: AgentPluginMcpSession | undefined,
  ): void {
    if (authenticationGeneration !== this.#authenticationGeneration(target)) return;
    if (session === undefined) {
      if (this.#connections.get(key)?.controller !== controller) return;
      controller.abort();
    } else if (this.#sessions.get(key)?.session !== session) return;
    const idleTimer = this.#idleTimers.get(key);
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    this.#idleTimers.delete(key);
    const retired = this.#sessions.get(key);
    this.#sessions.delete(key);
    this.#deferredSessions.delete(key);
    this.#evictStdioCatalogForComponent(target);
    this.#reindex();
    if (retired !== undefined) this.#withdrawAuthorizations(retired);
    this.#failures.set(key, {
      target,
      reason: "MCP transport closed; authority reconciliation is required.",
      at: this.#now().toISOString(),
    });
  }

  async #close(key: string, record: AgentPluginMcpSessionRecord): Promise<void> {
    // A late failed call from a retired transport must not remove its replacement.
    if (this.#sessions.get(key) === record) {
      const idleTimer = this.#idleTimers.get(key);
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      this.#idleTimers.delete(key);
      this.#sessions.delete(key);
      this.#reindex();
    }
    this.#withdrawAuthorizations(record);
    await this.#closeTransport(record.session);
  }

  #withdrawAuthorizations(record: AgentPluginMcpSessionRecord): void {
    const pending = this.#authorizations.get(record);
    if (pending === undefined) return;
    for (const authorization of [...pending]) authorization.withdraw();
  }

  async #closeTransport(session: AgentPluginMcpSession): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve()
          .then(() => session.close())
          .catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 10_000);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /**
   * Asks for one call's authorization while holding idle retirement for
   * every session of its scope, and releases the hold however the ask ends:
   * approved, refused, cancelled or failed, or withdrawn because its own
   * session was retired. When the scope's last waiting approval ends, its
   * sessions idle on as usual. The hold delays only idle retirement; a
   * lifecycle disable, an authentication change and authority reconciliation
   * still close a session at once, and the caller's record check refuses the
   * call afterwards.
   */
  async #whileAuthorizing<Request extends { readonly signal?: AbortSignal }>(
    key: string,
    record: AgentPluginMcpSessionRecord,
    authorize: (call: Request & { readonly signal: AbortSignal }) => Promise<boolean>,
    call: Request,
  ): Promise<boolean> {
    const scope = authorityScopeKey(record.scope);
    const withdrawn = new AbortController();
    let released = false;
    // Gives back this ask's share of the scope's hold, exactly once, whether
    // the ask ended or its session was retired first.
    const release = () => {
      if (released) return;
      released = true;
      const pending = this.#authorizations.get(record);
      pending?.delete(authorization);
      if (pending?.size === 0) this.#authorizations.delete(record);
      const remaining = (this.#awaitingAuthorization.get(scope) ?? 1) - 1;
      if (remaining > 0) {
        this.#awaitingAuthorization.set(scope, remaining);
        return;
      }
      this.#awaitingAuthorization.delete(scope);
      // A sibling whose idle period ran out under the hold starts a new one.
      for (const [siblingKey, sibling] of this.#sessions)
        if (
          authorityScopeKey(sibling.scope) === scope &&
          !this.#idleTimers.has(siblingKey) &&
          (this.#inFlightCalls.get(sibling) ?? 0) === 0
        )
          this.#touchIdle(siblingKey);
    };
    const authorization = {
      withdraw: () => {
        // The approval service settles an aborted ask as refused and takes
        // its card out of Needs you.
        withdrawn.abort();
        release();
      },
    };
    const pending = this.#authorizations.get(record) ?? new Set();
    pending.add(authorization);
    this.#authorizations.set(record, pending);
    this.#awaitingAuthorization.set(scope, (this.#awaitingAuthorization.get(scope) ?? 0) + 1);
    const signal =
      call.signal === undefined
        ? withdrawn.signal
        : AbortSignal.any([call.signal, withdrawn.signal]);
    try {
      const approved = await authorize({ ...call, signal }).catch(() => false);
      return approved && !withdrawn.signal.aborted;
    } finally {
      release();
      // The idle period starts over from the answer, as it does after a call.
      if (this.#sessions.get(key) === record) this.#touchIdle(key);
    }
  }

  #beginInFlightCall(key: string, record: AgentPluginMcpSessionRecord): () => void {
    this.#inFlightCalls.set(record, (this.#inFlightCalls.get(record) ?? 0) + 1);
    const existing = this.#idleTimers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.#idleTimers.delete(key);
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const remaining = (this.#inFlightCalls.get(record) ?? 1) - 1;
      if (remaining > 0) {
        this.#inFlightCalls.set(record, remaining);
        return;
      }
      this.#inFlightCalls.delete(record);
      if (this.#sessions.get(key) === record) this.#touchIdle(key);
    };
  }

  #touchIdle(key: string): void {
    const existing = this.#idleTimers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.#idleTimers.delete(key);
    }
    const current = this.#sessions.get(key);
    if (current !== undefined && (this.#inFlightCalls.get(current) ?? 0) > 0) return;
    const timer = setTimeout(() => {
      this.#idleTimers.delete(key);
      const record = this.#sessions.get(key);
      if (record === undefined) return;
      // Held while an approval in its scope waits or any tool/resource call is
      // actively in flight; settlement restarts a fresh idle period.
      if (this.#awaitingAuthorization.has(authorityScopeKey(record.scope))) return;
      if ((this.#inFlightCalls.get(record) ?? 0) > 0) return;
      // Retire the scope entirely so an intentional idle close cannot trigger
      // reconnect. The next turn's authority reconciliation recreates it.
      this.#desired.delete(key);
      void this.#close(key, record);
    }, this.#idleTimeoutMs);
    timer.unref?.();
    this.#idleTimers.set(key, timer);
  }

  #reindex(): void {
    this.#toolIndex.clear();
    for (const [key, record] of this.#sessions) {
      for (const tool of record.tools) {
        this.#toolIndex.set(tool.providerDefinition.name, {
          sessionKey: key,
          toolName: tool.listed.name,
        });
      }
    }
    for (const [key, deferred] of this.#deferredSessions) {
      if (this.#sessions.has(key)) continue;
      for (const tool of deferred.tools) {
        this.#toolIndex.set(tool.providerDefinition.name, {
          sessionKey: key,
          toolName: tool.listed.name,
        });
      }
    }
  }

  #definitions(
    records: ReadonlyArray<Pick<AgentPluginMcpSessionRecord, "tools">>,
  ): ReadonlyArray<ProviderToolDefinition> {
    // A tool offered to its app alone is never offered to the model.
    return records.flatMap((record) =>
      record.tools.flatMap((tool) =>
        offeredTo(tool.listed, "model") ? [tool.providerDefinition] : [],
      ),
    );
  }
}

/**
 * Refusal raised when a deferred local stdio session's policy, launch inputs,
 * or live tool catalog no longer match what was offered from cache.
 */
class DeferredValidationError extends Error {}

/** The package, version and thread scope a kept app came from. */
interface AppSessionMatch {
  readonly mode: ConnectorAppToolCallRequest["mode"];
  readonly thread: ExtensionToolThread;
  readonly extensionId: string;
  readonly componentId: string;
  readonly version: string;
  readonly digest: string;
}

/** Whether a session or its target runs the package an app came from, for its thread. */
function appOwns(candidate: AgentPluginMcpSessionKey, app: AppSessionMatch): boolean {
  return (
    candidate.extensionId === app.extensionId &&
    candidate.componentId === app.componentId &&
    candidate.version === app.version &&
    candidate.digest === app.digest &&
    candidate.scope.mode === app.mode &&
    String(candidate.scope.threadId) === String(app.thread.id) &&
    String(candidate.scope.projectId ?? "") === String(app.thread.projectId ?? "")
  );
}

/** Plan uses a Google connection only when its grant can do no more than read. */
function planNeedsReadOnlyGoogle(
  thread: ExtensionToolThread,
  record: Pick<AgentPluginMcpSessionRecord, "session" | "authentication">,
): boolean {
  return (
    thread.planTurn === true &&
    record.session.googleApproval === true &&
    record.authentication?.googleReadOnly !== true
  );
}

/** Who a listed tool is offered to; a tool that names no audience is offered to both. */
function offeredTo(tool: McpToolDefinition, audience: McpToolAudience): boolean {
  return (tool.offeredTo ?? ["model", "app"]).includes(audience);
}

function duplicatedMcpToolNames(tools: ReadonlyArray<McpToolDefinition>): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) duplicates.add(tool.name);
    else seen.add(tool.name);
  }
  return duplicates;
}

const MAX_MCP_SCHEMA_EVALUATION_NODES = 1_024;

/**
 * MCP schemas are server-controlled and Ajv evaluates them synchronously on
 * the control-plane event loop. Reject asynchronous, regex-bearing, or
 * quadratic uniqueness schemas, nested reference resources, reference cycles,
 * and graphs that can expand into excessive synchronous work.
 */
function mcpInputSchemaIsUnsafeToValidate(schema: unknown): boolean {
  const visited = new Set<unknown>();
  const visit = (candidate: unknown): boolean => {
    if (Array.isArray(candidate)) return candidate.some(visit);
    if (candidate === null || typeof candidate !== "object") return false;
    if (visited.has(candidate)) return false;
    visited.add(candidate);
    const record = candidate as Readonly<Record<string, unknown>>;
    if (
      Object.prototype.hasOwnProperty.call(record, "pattern") ||
      Object.prototype.hasOwnProperty.call(record, "patternProperties") ||
      record.uniqueItems === true
    ) {
      return true;
    }
    if (
      Object.prototype.hasOwnProperty.call(record, "$async") ||
      Object.prototype.hasOwnProperty.call(record, "$dynamicRef") ||
      Object.prototype.hasOwnProperty.call(record, "$recursiveRef") ||
      (candidate !== schema && Object.prototype.hasOwnProperty.call(record, "$id"))
    ) {
      return true;
    }
    if (typeof record.$ref === "string") {
      const referenced = localJsonPointerTarget(schema, record.$ref);
      // Ajv can resolve more reference forms than this bounded inspector. Omit
      // those tools instead of compiling a schema whose safety is unknown.
      if (referenced === undefined || visit(referenced)) return true;
    }
    for (const keyword of [
      "additionalItems",
      "additionalProperties",
      "contains",
      "contentSchema",
      "else",
      "if",
      "items",
      "not",
      "propertyNames",
      "then",
      "unevaluatedItems",
      "unevaluatedProperties",
    ] as const) {
      if (visit(record[keyword])) return true;
    }
    for (const keyword of ["allOf", "anyOf", "oneOf", "prefixItems"] as const) {
      const nested = record[keyword];
      if (Array.isArray(nested) && nested.some(visit)) return true;
    }
    for (const keyword of [
      "$defs",
      "definitions",
      "dependencies",
      "dependentSchemas",
      "properties",
    ] as const) {
      const nested = record[keyword];
      if (
        nested !== null &&
        typeof nested === "object" &&
        !Array.isArray(nested) &&
        Object.values(nested).some(visit)
      ) {
        return true;
      }
    }
    return false;
  };
  return visit(schema) || mcpInputSchemaEvaluationIsUnsafe(schema);
}

/**
 * Bound the maximum schema graph Ajv may synchronously explore for one input
 * node. This deliberately expands repeated local references instead of
 * deduplicating them: two branches that point at the same schema are two units
 * of validation work. An active reference is a cycle whose work can grow with
 * attacker-controlled input depth, so it is never admitted.
 */
function mcpInputSchemaEvaluationIsUnsafe(schema: unknown): boolean {
  let remainingNodes = MAX_MCP_SCHEMA_EVALUATION_NODES;
  const active = new Set<unknown>();
  const visit = (candidate: unknown): boolean => {
    if (Array.isArray(candidate)) return candidate.some(visit);
    if (candidate === null || typeof candidate !== "object") return false;
    if (active.has(candidate) || --remainingNodes < 0) return true;
    active.add(candidate);
    try {
      const record = candidate as Readonly<Record<string, unknown>>;
      if (
        Object.prototype.hasOwnProperty.call(record, "$dynamicRef") ||
        Object.prototype.hasOwnProperty.call(record, "$recursiveRef")
      ) {
        return true;
      }
      if (typeof record.$ref === "string") {
        const referenced = localJsonPointerTarget(schema, record.$ref);
        if (referenced === undefined || visit(referenced)) return true;
      }
      for (const keyword of [
        "additionalItems",
        "additionalProperties",
        "contains",
        "contentSchema",
        "else",
        "if",
        "items",
        "not",
        "propertyNames",
        "then",
        "unevaluatedItems",
        "unevaluatedProperties",
      ] as const) {
        if (visit(record[keyword])) return true;
      }
      for (const keyword of ["allOf", "anyOf", "oneOf", "prefixItems"] as const) {
        const nested = record[keyword];
        if (Array.isArray(nested) && nested.some(visit)) return true;
      }
      for (const keyword of ["dependencies", "dependentSchemas", "properties"] as const) {
        const nested = record[keyword];
        if (
          nested !== null &&
          typeof nested === "object" &&
          !Array.isArray(nested) &&
          Object.values(nested).some(visit)
        ) {
          return true;
        }
      }
      return false;
    } finally {
      active.delete(candidate);
    }
  };
  return visit(schema);
}

function localJsonPointerTarget(root: unknown, reference: string): unknown {
  if (reference === "#") return root;
  if (!reference.startsWith("#/")) return undefined;
  let target = root;
  for (const encodedToken of reference.slice(2).split("/")) {
    if (target === null || typeof target !== "object") return undefined;
    let decodedToken: string;
    try {
      decodedToken = decodeURIComponent(encodedToken);
    } catch {
      return undefined;
    }
    const token = decodedToken.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!Object.prototype.hasOwnProperty.call(target, token)) return undefined;
    target = (target as Readonly<Record<string, unknown>>)[token];
    if (
      target !== root &&
      target !== null &&
      typeof target === "object" &&
      !Array.isArray(target) &&
      Object.prototype.hasOwnProperty.call(target, "$id")
    ) {
      // Ajv changes the reference base at every nested resource. Resolving the
      // final target against the document root would then inspect a different
      // schema from the one Ajv compiles, so fail closed on the whole path.
      return undefined;
    }
  }
  return target;
}

type McpSchemaDialect = NonNullable<ReturnType<typeof mcpInputSchemaDialect>>;

let ajvDraft7Module: Promise<typeof import("ajv")> | undefined;
let ajv2019Module: Promise<typeof import("ajv/dist/2019.js")> | undefined;
let ajv2020Module: Promise<typeof import("ajv/dist/2020.js")> | undefined;

function loadAjvDraft7() {
  return (ajvDraft7Module ??= import("ajv"));
}

function loadAjv2019() {
  return (ajv2019Module ??= import("ajv/dist/2019.js"));
}

function loadAjv2020() {
  return (ajv2020Module ??= import("ajv/dist/2020.js"));
}

function mcpInputSchemaDialect(
  schema: Readonly<Record<string, unknown>>,
): "draft-07" | "2019-09" | "2020-12" | undefined {
  if (schema.$schema === undefined) return "2020-12";
  if (typeof schema.$schema !== "string") return undefined;
  const dialect = schema.$schema.endsWith("#") ? schema.$schema.slice(0, -1) : schema.$schema;
  if (dialect === "http://json-schema.org/draft-07/schema") return "draft-07";
  if (dialect === "https://json-schema.org/draft/2019-09/schema") return "2019-09";
  if (dialect === "https://json-schema.org/draft/2020-12/schema") return "2020-12";
  return undefined;
}

async function createMcpSchemaCompiler(dialect: McpSchemaDialect) {
  const options = {
    allErrors: false,
    strict: false,
    validateFormats: false,
    validateSchema: true,
  } as const;
  if (dialect === "draft-07") {
    const { default: AjvDraft7 } = await loadAjvDraft7();
    return new AjvDraft7(options);
  }
  if (dialect === "2019-09") {
    const { default: Ajv2019 } = await loadAjv2019();
    return new Ajv2019(options);
  }
  const { default: Ajv2020 } = await loadAjv2020();
  return new Ajv2020(options);
}

/**
 * One compiler per dialect for a whole catalogue: schema compilation is the
 * hot cost of listing a server, and a pool pays it once per dialect instead
 * of once per tool. Compiles run one after another inside a catalogue, and
 * after each one `removeSchema()` drops the tool's untrusted registrations —
 * non-meta schemas, `$id`s, aliases and the compile cache — without
 * invalidating the validator it just returned, so a repeated `$id` cannot
 * collide with one a previous tool already released and a nested alias can
 * no longer resolve into the next tool's schema even where the input
 * inspector missed it. The pool is one catalogue's own; nothing is shared
 * across sessions.
 */
function mcpCatalogueCompiler() {
  const compilers = new Map<McpSchemaDialect, ReturnType<typeof createMcpSchemaCompiler>>();
  return async (
    schema: Readonly<Record<string, unknown>>,
  ): Promise<ValidateFunction<unknown> | undefined> => {
    const dialect = mcpInputSchemaDialect(schema);
    if (dialect === undefined) return undefined;
    let pending = compilers.get(dialect);
    if (pending === undefined) {
      pending = createMcpSchemaCompiler(dialect);
      compilers.set(dialect, pending);
    }
    const compiler = await pending;
    try {
      const validator = compiler.compile<unknown>(schema as AnySchema);
      return "$async" in validator ? undefined : validator;
    } finally {
      compiler.removeSchema();
    }
  };
}

async function prepareMcpTool(
  record: Pick<AgentPluginMcpSessionRecord, "extensionId" | "packageId" | "componentId" | "scope">,
  tool: McpToolDefinition,
  compileInput: ReturnType<typeof mcpCatalogueCompiler>,
  documentTools: boolean,
): Promise<PreparedMcpTool | undefined> {
  try {
    if (
      tool.inputSchema === undefined ||
      typeof tool.inputSchema !== "object" ||
      tool.inputSchema === null ||
      Array.isArray(tool.inputSchema)
    ) {
      return undefined;
    }
    const providerDefinition = decodeProviderToolDefinition({
      name: toolQualifiedName(record, tool.name),
      ...boundedToolDescription(tool.description, documentTools),
      inputSchema: tool.inputSchema,
    });
    if (mcpInputSchemaIsUnsafeToValidate(providerDefinition.inputSchema)) return undefined;
    const validateInput = await compileInput(providerDefinition.inputSchema);
    if (validateInput === undefined) return undefined;
    return { listed: tool, providerDefinition, validateInput };
  } catch {
    return undefined;
  }
}

export function approvedAgentPluginMcpBaseEnvironment(
  platform: NodeJS.Platform = process.platform,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Readonly<Record<string, string>> {
  if (platform === "win32") {
    const rawSystemRoot = Object.entries(environment).find(
      ([key, value]) => key.toUpperCase() === "SYSTEMROOT" && value !== undefined && value !== "",
    )?.[1];
    const systemRoot =
      rawSystemRoot === undefined
        ? "C:\\Windows"
        : (windowsNativePath(rawSystemRoot) ?? "C:\\Windows");
    return {
      PATH: approvedWindowsMcpHostDirectories(environment).join(";"),
      SystemRoot: systemRoot,
    };
  }
  return {
    HOME: homedir(),
    PATH: ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
  };
}

function isAbsoluteForPlatform(path: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" ? windowsNativePath(path) !== undefined : isAbsolute(path);
}

async function resolveApprovedExecutable(
  command: string,
  approvedPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
) {
  if (isAbsoluteForPlatform(command, platform)) return command;
  if (platform === "win32") {
    const exeName = /\.exe$/iu.test(command) ? command : `${command}.exe`;
    for (const directory of (approvedPath ?? "").split(";")) {
      const normalizedDirectory = windowsNativePath(directory);
      if (normalizedDirectory === undefined) continue;
      const candidate = win32.join(normalizedDirectory, exeName);
      try {
        const meta = await stat(candidate);
        if (meta.isFile()) return candidate;
      } catch {
        // Continue through the fixed, reviewed Windows search path.
      }
    }
    throw new Error(`MCP stdio executable ${command} is unavailable on the approved host path.`);
  }
  for (const directory of (approvedPath ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, command);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Continue through the fixed, reviewed search path.
    }
  }
  throw new Error(`MCP stdio executable ${command} is unavailable on the approved host path.`);
}

/**
 * The sandbox grants read access around the file it launches, not around the
 * interpreter a `#!` line hands it to, so a server declared as a script inside
 * the plugin exits right after it starts. It is refused before spawn instead,
 * with the fix. The same holds for a launcher found on the host path or at an
 * absolute path outside the plugin, such as `npx`, whose `env` interpreter lookup
 * the profile blocks before the server runs; on macOS that is refused too. A
 * command that cannot be opened is left to the normal start path.
 */
async function startsWithShebang(command: string): Promise<boolean> {
  let handle;
  try {
    handle = await open(command, "r");
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(2), 0, 2, 0);
    return bytesRead === 2 && buffer[0] === 0x23 && buffer[1] === 0x21;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function shebangCommandRefusal(serverName: string): string {
  return (
    `MCP server ${serverName} runs a script from the plugin that starts with a #! line, which the sandbox cannot run. ` +
    'Declare the interpreter as the command instead, for example "command": "node", ' +
    '"args": ["${PLUGIN_ROOT}/server.mjs"].'
  );
}

function launcherCommandRefusal(serverName: string, command: string): string {
  return (
    `MCP server ${serverName} starts ${basename(command)}, a launcher script that the sandbox cannot run, ` +
    "and it reads only the plugin's own folder. Put the server's package inside the plugin, for example " +
    '`npm install --prefix "${PLUGIN_ROOT}" <package>` when building it, then set "command" to "node" ' +
    'and "args" to ["${PLUGIN_ROOT}/node_modules/<package>/<entry>.js"].'
  );
}

/**
 * `uvx` and `uv tool run` / `uv run` are native binaries, not scripts: they
 * fail under the profile because they read `uv` beside them through a link it
 * does not allow. Matched by name, narrowly; every other binary starts as before.
 */
function isSandboxedPythonLauncher(command: string, args: ReadonlyArray<string>): boolean {
  const name = basename(command);
  return name === "uvx" || (name === "uv" && (args[0] === "tool" || args[0] === "run"));
}

function pythonLauncherRefusal(serverName: string, command: string): string {
  return (
    `MCP server ${serverName} starts ${basename(command)}, a launcher that the sandbox cannot run, ` +
    "and it reads only the plugin's own folder. Put the server's package inside the plugin, for example " +
    '`uv venv "${PLUGIN_ROOT}/.venv"` and `uv pip install --python "${PLUGIN_ROOT}/.venv/bin/python" <package>` ' +
    'when building it, then set "command" to "${PLUGIN_ROOT}/.venv/bin/python" and "args" to the package\'s script or ["-m", "<module>"].'
  );
}

async function resolveTrustedHostExecutable(
  command: string,
  hostPath: string,
  approvedPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  if (isAbsoluteForPlatform(command, platform)) return command;
  const separator = platform === "win32" ? ";" : delimiter;
  const directories: string[] = [];
  for (const part of [hostPath, approvedPath ?? ""].join(separator).split(separator)) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !directories.includes(trimmed)) directories.push(trimmed);
  }
  if (platform === "win32") {
    const hasExtension = /\.(exe|cmd|bat|com)$/iu.test(command);
    const names = hasExtension
      ? [command]
      : [`${command}.exe`, `${command}.cmd`, `${command}.bat`, `${command}.com`];
    for (const directory of directories) {
      const normalizedDirectory = windowsNativePath(directory);
      if (normalizedDirectory === undefined) continue;
      for (const name of names) {
        const candidate = win32.join(normalizedDirectory, name);
        try {
          const meta = await stat(candidate);
          if (meta.isFile()) return candidate;
        } catch {
          // Continue searching host PATH.
        }
      }
    }
    throw new Error(`MCP stdio executable ${command} was not found on this computer's PATH.`);
  }
  for (const directory of directories) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, command);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Continue searching host PATH.
    }
  }
  throw new Error(`MCP stdio executable ${command} was not found on this computer's PATH.`);
}

async function validateStdioLaunchPreconditions(input: {
  readonly launch: Extract<AgentPluginsMcpLaunchSpec, { readonly transport: "stdio" }>;
  readonly platform: NodeJS.Platform;
  readonly relaxedStdio: boolean;
  readonly egressHosts?: ReadonlyArray<string>;
}): Promise<{
  readonly pluginRoot: string;
  readonly pluginData: string;
  readonly insidePlugin: boolean;
}> {
  const { launch, platform, relaxedStdio } = input;
  if (!isAbsoluteForPlatform(launch.command, platform)) {
    throw new Error("MCP stdio command was not resolved before supervisor admission.");
  }
  const pluginRoot = launch.env.PLUGIN_ROOT;
  const pluginData = launch.env.PLUGIN_DATA;
  if (
    typeof pluginRoot !== "string" ||
    typeof pluginData !== "string" ||
    !isAbsoluteForPlatform(pluginRoot, platform) ||
    !isAbsoluteForPlatform(pluginData, platform)
  ) {
    throw new Error("MCP stdio sandbox roots are unavailable.");
  }
  const insidePlugin = isContainedPathForPlatform(pluginRoot, launch.command, platform);
  if (!relaxedStdio) {
    if (platform === "win32") {
      if (input.egressHosts !== undefined) {
        throw new Error(
          "Windows AppContainer confinement does not support host loopback egress proxies for MCP servers.",
        );
      }
      if (!/\.exe$/iu.test(launch.command)) {
        throw new Error(
          "Windows confinement starts only a .exe program; scripts and .cmd shims are not launched.",
        );
      }
    }
    if (platform === "darwin" && isSandboxedPythonLauncher(launch.command, launch.args)) {
      throw new Error(pythonLauncherRefusal(launch.name, launch.command));
    }
    if ((insidePlugin || platform === "darwin") && (await startsWithShebang(launch.command))) {
      throw new Error(
        insidePlugin
          ? shebangCommandRefusal(launch.name)
          : launcherCommandRefusal(launch.name, launch.command),
      );
    }
  }
  return { pluginRoot, pluginData, insidePlugin };
}

function supervisedStdioProcessPort(input: {
  readonly supervisor: Pick<ExtensionSupervisor, "startInteractive">;
  readonly target: AgentPluginMcpSessionKey;
  readonly platform: NodeJS.Platform;
  readonly relaxedStdio?: boolean;
  readonly allowNetwork?: boolean;
  readonly hostPath?: string;
  readonly createTemporaryDirectory?: () => Promise<string>;
  readonly egressHosts?: ReadonlyArray<string>;
  /** Returns a release, or undefined when another process already holds the one slot. */
  readonly exclusive?: { readonly acquire: () => (() => void) | undefined };
}): AgentPluginMcpStdioProcessPort {
  return {
    start: async (launch, signal) => {
      const relaxed = input.relaxedStdio === true;
      const { pluginRoot, pluginData, insidePlugin } = await validateStdioLaunchPreconditions({
        launch,
        platform: input.platform,
        relaxedStdio: relaxed,
        ...(input.egressHosts === undefined ? {} : { egressHosts: input.egressHosts }),
      });
      const release = input.exclusive?.acquire();
      if (input.exclusive !== undefined && release === undefined) {
        throw new Error(
          "This connector keeps one login for the whole computer and is already running for another thread. It frees up when that thread's connection closes.",
        );
      }
      let windowsTemporaryDirectory: string | undefined;
      const removeWindowsTemporaryDirectory = async () => {
        if (windowsTemporaryDirectory === undefined) return;
        const directory = windowsTemporaryDirectory;
        windowsTemporaryDirectory = undefined;
        if (process.platform === "win32" || input.createTemporaryDirectory === undefined) {
          await rm(directory, {
            recursive: true,
            force: true,
            ...(process.platform === "win32" ? { maxRetries: 10, retryDelay: 100 } : {}),
          }).catch(() => undefined);
        }
      };
      let proxy: Awaited<ReturnType<typeof startHostAllowListProxy>> | undefined;
      try {
        if (!relaxed && input.platform === "win32") {
          windowsTemporaryDirectory =
            input.createTemporaryDirectory !== undefined
              ? await input.createTemporaryDirectory()
              : await createWindowsMcpTemporaryDirectory();
        }
        proxy =
          relaxed || input.egressHosts === undefined
            ? undefined
            : await startHostAllowListProxy({
                allowedHosts: input.egressHosts,
                ...(input.platform === "linux" ? { transport: "unix-socket" as const } : {}),
              });
      } catch (error) {
        // No process started, so the one slot and temp folder must not stay taken.
        await removeWindowsTemporaryDirectory();
        release?.();
        throw error;
      }
      const proxyAddress =
        proxy === undefined ? undefined : `http://127.0.0.1:${String(proxy.port)}`;
      const entryPoint = insidePlugin
        ? launch.command
        : input.platform === "win32"
          ? win32.join(pluginRoot, input.target.configurationEntryPoint)
          : join(pluginRoot, input.target.configurationEntryPoint);
      const sandbox = relaxed
        ? ({
            kind: "trusted-host-stdio",
            scope: input.target.scope,
            allowNetwork: input.allowNetwork === true,
            hostPath: input.hostPath ?? "",
          } as const)
        : input.platform === "win32" && windowsTemporaryDirectory !== undefined
          ? ({
              kind: "windows-appcontainer",
              scope: input.target.scope,
              allowRead:
                isContainedPathForPlatform(pluginData, launch.cwd, "win32") ||
                isContainedPathForPlatform(pluginRoot, launch.cwd, "win32")
                  ? [pluginRoot]
                  : [pluginRoot, launch.cwd],
              allowWrite: [pluginData],
              temporaryDirectory: windowsTemporaryDirectory,
              allowNetwork: false,
            } as const)
          : input.platform === "linux"
            ? ({
                kind: "linux-bubblewrap",
                scope: input.target.scope,
                allowRead: [pluginRoot, pluginData, launch.cwd],
                allowWrite: [pluginData],
                allowNetwork: false,
                ...(proxy?.endpoint?.kind === "unix-socket"
                  ? { egressProxySocketPath: proxy.endpoint.path }
                  : {}),
              } as const)
            : ({
                kind: "macos-seatbelt",
                scope: input.target.scope,
                allowRead: [pluginRoot, pluginData, launch.cwd],
                allowWrite: [pluginData],
                allowNetwork: false,
                ...(proxy === undefined ? {} : { allowLoopbackPorts: [proxy.port] }),
              } as const);
      const runtime: ExtensionRuntimeStartInput = {
        extensionId: input.target.extensionId,
        packageId: input.target.packageId,
        componentId: input.target.componentId,
        version: input.target.version,
        digest: input.target.digest,
        entryPoint,
        command: launch.command,
        args: launch.args,
        cwd: launch.cwd,
        env: relaxed
          ? { ...launch.env }
          : {
              ...launch.env,
              HOME: pluginData,
              TMPDIR: windowsTemporaryDirectory ?? pluginData,
              ...(windowsTemporaryDirectory === undefined
                ? {}
                : {
                    USERPROFILE: pluginData,
                    TEMP: windowsTemporaryDirectory,
                    TMP: windowsTemporaryDirectory,
                  }),
              ...(proxyAddress === undefined
                ? {}
                : {
                    HTTPS_PROXY: proxyAddress,
                    https_proxy: proxyAddress,
                    NODE_USE_ENV_PROXY: "1",
                  }),
            },
        effective: true,
        approved: true,
        authority: { kind: "trusted-extension", extensionId: input.target.extensionId },
        readiness: "spawn",
        sandbox,
      };
      let started: Awaited<ReturnType<typeof input.supervisor.startInteractive>>;
      try {
        started = await input.supervisor.startInteractive(runtime, signal);
      } catch (error) {
        await proxy?.stop();
        await removeWindowsTemporaryDirectory();
        release?.();
        throw error;
      }
      if (started.process.stdin === undefined || started.process.stdout === undefined) {
        await started.process.stop().catch(() => undefined);
        await proxy?.stop();
        await removeWindowsTemporaryDirectory();
        release?.();
        throw new Error("Supervised MCP process did not expose stdio.");
      }
      return {
        stdin: started.process.stdin,
        stdout: started.process.stdout,
        stop: async () => {
          try {
            await started.process.stop();
          } finally {
            await proxy?.stop();
            await removeWindowsTemporaryDirectory();
            release?.();
          }
        },
        once: (_event, listener) =>
          started.process.once("exit", () => {
            void proxy?.stop();
            void removeWindowsTemporaryDirectory();
            release?.();
            listener();
          }),
      };
    },
  };
}

async function createWindowsMcpTemporaryDirectory(): Promise<string> {
  const base =
    process.platform === "win32" ? realpathSync.native(tmpdir()) : await realpath(tmpdir());
  const created = await mkdtemp(join(base, "octant-mcp-tmp-"));
  return process.platform === "win32" ? realpathSync.native(created) : created;
}

/**
 * What a person approves when they remember a tool: its name, description,
 * and input schema exactly as the server listed them. A server that later
 * lists the same name with another description or schema is offering a
 * different tool, and the changed digest makes the next call ask again.
 */
export function extensionToolDefinitionDigest(tool: McpToolDefinition): string {
  const listed = canonicalJson({
    name: tool.name,
    description: tool.description ?? null,
    inputSchema: tool.inputSchema ?? null,
  });
  return `sha256:${createHash("sha256").update(listed).digest("hex")}`;
}

function stdioToolCatalogDigest(
  entry: Pick<CachedStdioToolCatalog, "serverName" | "reach" | "tools">,
): string {
  const catalog = canonicalJson({
    serverName: entry.serverName,
    reach: entry.reach,
    tools: entry.tools.map((tool) => ({
      digest: extensionToolDefinitionDigest(tool),
      offeredTo: tool.offeredTo ?? ["model", "app"],
      readOnly: tool.readOnly === true,
      appUri: tool.app?.resourceUri ?? null,
    })),
  });
  return `sha256:${createHash("sha256").update(catalog).digest("hex")}`;
}

/** JSON with object keys in a fixed order, so equal listings hash equally. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sessionKey(target: AgentPluginMcpSessionKey): string {
  return `${authorityScopeKey(target.scope)}\u0000${target.extensionId}:${target.packageId}:${target.componentId}:${target.version}:${target.digest}`;
}

function toolQualifiedName(
  record: Pick<AgentPluginMcpSessionRecord, "extensionId" | "packageId" | "componentId" | "scope">,
  toolName: string,
): string {
  const identity = `${authorityScopeKey(record.scope)}:${record.extensionId}:${record.packageId}:${record.componentId}:${toolName}`;
  // Letters, digits, and underscores only: measured against codex-cli 0.159.2,
  // a dynamic tool named `ext_mcp-notes_…` never reached the model while the
  // same tool named `ext_mcp_notes_…` did, because Codex exposes tools to its
  // code mode as identifiers and drops a name that cannot be one.
  const readable = trimUnderscores(
    `${record.componentId}_${toolName}`.replace(/[^A-Za-z0-9_]+/g, "_"),
  ).slice(0, 42);
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 16);
  return `ext_${readable || "tool"}_${digest}`;
}

// `/^_+|_+$/` is quadratic on a long run of underscores.
function trimUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charAt(start) === "_") start += 1;
  while (end > start && value.charAt(end - 1) === "_") end -= 1;
  return value.slice(start, end);
}

function authorityScopeKey(scope: ExtensionEffectiveSnapshot["scope"]): string {
  return [
    scope.hostId,
    scope.mode,
    scope.projectId ?? "",
    scope.threadId ?? "",
    scope.providerFamily,
  ].join("\u0000");
}

function isContainedPathForPlatform(
  root: string,
  candidate: string,
  platform: NodeJS.Platform,
): boolean {
  if (platform === "win32") {
    const normalizedRoot = windowsNativePath(root);
    const normalizedCandidate = windowsNativePath(candidate);
    if (normalizedRoot === undefined || normalizedCandidate === undefined) return false;
    const child = win32.relative(normalizedRoot.toLowerCase(), normalizedCandidate.toLowerCase());
    return child === "" || (!win32.isAbsolute(child) && !child.split("\\").includes(".."));
  }
  if (!isAbsolute(root) || !isAbsolute(candidate)) return false;
  const child = relative(root, candidate);
  return child === "" || (!isAbsolute(child) && !child.split(/[\\/]/).includes(".."));
}

/**
 * The entry of a shared mcp.json a component runs: the one its display name
 * names, else the one whose name the component id was derived from.
 */
export function selectMcpServer<T extends { readonly name: string }>(
  servers: ReadonlyArray<T>,
  displayName: string,
  componentId: string,
): T | undefined {
  return (
    servers.find((candidate) => candidate.name === displayName) ??
    servers.find((candidate) => `mcp-${tokenize(candidate.name)}` === componentId)
  );
}

function tokenize(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function boundedTimeout(value: number | undefined, fallback: number, maximum: number): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.max(1, Math.min(Math.floor(value), maximum));
}

function boundedCacheLimit(value: number | undefined, fallback: number, maximum: number): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.max(0, Math.min(Math.floor(value), maximum));
}

function boundedToolDescription(
  description: string | undefined,
  documentTools: boolean,
): {
  readonly description?: string;
} {
  const value = description?.trim();
  if (documentTools && value && value.length > 2_048) {
    const suffix = " … [truncated]";
    const prefix = value
      .slice(0, 2_048 - suffix.length)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd();
    return { description: prefix + suffix };
  }
  return value === undefined || value === "" ? {} : { description: value.slice(0, 2_048) };
}

function isProviderSafeToolResult(result: unknown): boolean {
  try {
    const resultJson = JSON.stringify(result);
    if (typeof resultJson !== "string") return false;
    decodeProviderToolAnswer({
      sessionId: "00000000-0000-4000-8000-000000000001",
      requestId: "extension-tool-result-boundary",
      resultJson,
      isError: false,
    });
    return true;
  } catch {
    return false;
  }
}

function authenticationKey(target: {
  readonly extensionId: string;
  readonly componentId: string;
}): string {
  return `${target.extensionId}\u0000${target.componentId}`;
}
