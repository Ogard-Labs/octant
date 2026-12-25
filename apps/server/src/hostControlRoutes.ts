import { principalAuthorityKind } from "./clientPrincipal";
import { eventActorForPrincipal } from "./principalEventActor";
import {
  decodeHostBackupRequest,
  decodeHostDrainRequest,
  decodeHostLifecycleRequest,
  decodeSetHostMemoryLimitsRequest,
  type HostBackupOutcome,
  type HostControlPolicy,
  type HostControlStatus,
  type HostDrainRequest,
  type HostLifecycleAction,
  type HostMemoryStatus,
  type HostRestartRecovery,
  type HostLifecycleOutcome,
  type HostRestoreOutcome,
  type SetHostMemoryLimitsOutcome,
  type SetHostMemoryLimitsRequest,
} from "@octant/contracts/host-control";
import {
  decodeHostUpdateRequest,
  type HostUpdateCapabilities,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicyMode,
  type HostUpdatePolicyPatch,
  type HostUpdateRequest,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  decodeSetWebSearchKeyRequest,
  decodeSetWebSearchSettingsRequest,
  type SetWebSearchKeyOutcome,
  type SetWebSearchKeyRequest,
  type SetWebSearchSettingsOutcome,
  type SetWebSearchSettingsRequest,
  type WebSearchSettingsView,
} from "@octant/contracts/web-search";
import type { HostDataMap } from "@octant/contracts/host-data-map";
import {
  composeHostDataMap,
  type HostDataMapCredentialStoreInput,
  type HostDataMapProjectInput,
} from "./hostDataMap";
import {
  decodePurgeThreadsRequest,
  decodeSetThreadRetentionRequest,
  type PurgeThreadsRequest,
  type SetThreadRetentionRequest,
} from "@octant/contracts/thread-retention";
import { ThreadPurgeStopped, type ThreadRetentionService } from "./threadRetentionService";
import {
  actsAsHostPerson,
  authorizeHostControlAction,
  deriveHostLifecycleControls,
  encodeHostExportPage,
  type HostControlOperation,
  type HostControlServiceModeInput,
  type HostLifecycleControls,
  type PrincipalKind,
} from "@octant/domain";
import { boundHostRuntimeDiagnostics, type HostRuntimeDiagnostics } from "@octant/host-runtime";
import { isLoopbackHostname } from "./shellRoutes";
import { authenticateRoutePrincipal } from "./principalRouteContext";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { HostExportPage } from "@octant/contracts/host-export";
import type { HostDrain } from "./hostDrain";
import type { EventActor, WindowId } from "@octant/contracts";

/**
 * The one authenticated web entry point for host
 * control. It serves the Settings host card for an authorized local
 * principal — compact identity, owner mode, service policy, versions,
 * readiness, capabilities, and lifecycle/backup/recovery controls.
 *
 * Authority model:
 * - loopback only, allow-listed renderer origin, and the window-capability
 *   header as the local-authenticated-user gate (mirrors
 *   `./diagnosticsExportRoutes.ts`);
 * - a device the host's own person paired is that person (maintainer
 *   decision, 2026-11-12): the private listener forwards every route here but
 *   the export, and the request arrives with the device bound as its
 *   principal;
 * - `authorizeHostControlAction` judges that principal against the shared
 *   least-authority catalogue before every effect, so a hub-introduced device
 *   or an unproved pairing is refused here even if transport policy
 *   regressed. Memory limits, retention, purge and the export are judged by
 *   their own service against the same catalogue, which answers a typed
 *   refusal.
 *
 * Status, lifecycle, backup, and restore never carry secrets or raw host
 * paths: the control endpoint and backup destination stay in local
 * diagnostic tooling. The data-map read is the exception that names
 * locations — never values — so Settings can show what this host stores.
 */

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 8_192;

const ROUTES = {
  status: "/api/host-control/status",
  dataMap: "/api/host-control/data-map",
  lifecycle: "/api/host-control/lifecycle",
  drain: "/api/host-control/drain",
  update: "/api/host-control/update",
  backup: "/api/host-control/backup",
  restore: "/api/host-control/restore",
  memoryLimits: "/api/host-control/memory-limits",
  webSearch: "/api/host-control/web-search",
  webSearchKey: "/api/host-control/web-search/key",
  retention: "/api/host-control/thread-retention",
  purge: "/api/host-control/thread-purge",
  export: "/api/host-control/export",
} as const;

const GET_ROUTES = new Set<string>([ROUTES.status, ROUTES.dataMap, ROUTES.export]);

const RESTORE_GUIDANCE =
  "Stop the Octant host, then run the offline restore command with --confirm.";

export interface HostControlServicePolicyPort {
  /**
   * `logon-entry`: the Windows Run value, which is the policy itself and
   * restarts nothing; Settings then offers neither restart nor a startup change.
   */
  readonly supervisor?: "restarts" | "logon-entry";
  read(): Promise<{ readonly enabled: boolean; readonly updatedAt: string }>;
  setEnabled(enabled: boolean): Promise<{ readonly enabled: boolean; readonly updatedAt: string }>;
}

export interface HostControlBackupReceipt {
  readonly label: string;
  readonly migrationVersion: number;
  readonly journalHead: number;
  readonly byteLength: number;
}

export interface HostExportRoutePort {
  exportPages(input: {
    readonly principal: "local-window" | "remote-device" | "paired-device";
    readonly windowId: WindowId;
  }): AsyncIterable<HostExportPage>;
}

export interface HostControlRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Live owner diagnostics; `undefined` until the server is composed. */
  readonly diagnostics: () => HostRuntimeDiagnostics | undefined;
  /**
   * Persisted automatic-startup policy. Production owners inject the store.
   * Omitting it is a test seam that reports `unavailable` instead of
   * pretending a policy is wired.
   */
  readonly servicePolicy?: HostControlServicePolicyPort;
  /** Graceful owner drain request (the same authority the control socket uses). */
  readonly requestOwnerStop?: () => void;
  /** Available only when the supervisor can launch a fresh service child. */
  readonly requestOwnerRestart?: () => void;
  /**
   * Refusing new turns before an update (`octant server drain`); omitting it
   * answers that draining is unavailable on this host.
   */
  readonly drain?: Pick<HostDrain, "enter" | "lift" | "status">;
  /** Host-owned signed update coordinator (`/api/host-control/update`). */
  readonly hostUpdate?: {
    readonly handle: (request: HostUpdateRequest, actor?: EventActor) => Promise<HostUpdateStatus>;
    readonly capabilities?: () => Promise<HostUpdateCapabilities>;
    readonly inspect?: () => Promise<HostUpdateManagementSnapshot>;
    readonly setPolicy?: (
      patch: HostUpdatePolicyPatch,
    ) => Promise<
      | { readonly ok: true; readonly snapshot: HostUpdateManagementSnapshot }
      | { readonly ok: false; readonly statusCode: 400 | 409 | 503; readonly message: string }
    >;
    readonly clearQuarantine?: (version?: string) => Promise<HostUpdateManagementSnapshot>;
    readonly rollback?: (
      request: Extract<HostUpdateRequest, { readonly action: "rollback" }>,
      actor?: EventActor,
    ) => Promise<HostUpdateStatus>;
  };
  readonly backup?: (label: string) => HostControlBackupReceipt | Promise<HostControlBackupReceipt>;
  /** The newest finished backup; absent when the host has none. */
  readonly lastBackup?: () => HostControlStatus["lastBackup"];
  /** The memory guard's report; omitting it leaves `memory` off the status. */
  readonly memory?: () => HostMemoryStatus;
  /** What this start did with the turns a restart cut off; absent when none were. */
  readonly restartRecovery?: () => HostRestartRecovery | undefined;
  /** The journaled memory limits; omitting it makes the setting unavailable. */
  readonly memoryLimits?: {
    readonly set: (
      request: SetHostMemoryLimitsRequest,
      principalKind: PrincipalKind,
      actor?: EventActor,
    ) => SetHostMemoryLimitsOutcome;
  };
  /**
   * Verified host-runtime locations and Project list for the data map.
   * Omitting it is a test seam: every location category reports `unknown`.
   */
  readonly dataMap?: HostDataMapRouteDependencies;
  readonly threadRetention?: ThreadRetentionService;
  /** The journaled web search backends and data policy; omitting it makes the setting unavailable. */
  readonly webSearch?: {
    readonly view: () => Promise<WebSearchSettingsView>;
    readonly set: (
      request: SetWebSearchSettingsRequest,
      principalKind: PrincipalKind,
      actor?: EventActor,
    ) => Promise<SetWebSearchSettingsOutcome>;
    readonly setKey: (
      request: SetWebSearchKeyRequest,
      principalKind: PrincipalKind,
    ) => Promise<SetWebSearchKeyOutcome>;
  };
  readonly hostExport?: HostExportRoutePort;
  readonly now?: () => number;
  /** Defers the drain until after the response is written. Test seam. */
  readonly scheduleStop?: (callback: () => void) => void;
}

export interface HostDataMapRouteDependencies {
  readonly dataDirectory: string;
  readonly homeDirectory?: string;
  readonly platform: "darwin" | "linux";
  readonly credentialStore?: HostDataMapCredentialStoreInput;
  /** Where the desktop app keeps Browser profile stores, when this host has one. */
  readonly browserProfilesDirectory?: string;
  /** Whether this host carries the on-device speech helper. */
  readonly speechModelDownloads?: boolean;
  /** Current headless automatic update mode for accurate outbound disclosure. */
  readonly autoUpdateMode?: () => HostUpdatePolicyMode;
  readonly listProjects?: () => ReadonlyArray<HostDataMapProjectInput>;
}

export function createHostControlRouteHandler(
  dependencies: HostControlRouteDependencies,
): (request: Request) => Promise<Response | undefined> {
  const now = dependencies.now ?? Date.now;
  const scheduleStop =
    dependencies.scheduleStop ?? ((callback: () => void) => void setTimeout(callback, 0));

  return async (request) => {
    const url = new URL(request.url);
    if (!Object.values(ROUTES).includes(url.pathname as (typeof ROUTES)[keyof typeof ROUTES])) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("Host control requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failure("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (url.search !== "") {
      return failure("Host control request is invalid.", 400, origin);
    }

    const route = url.pathname as (typeof ROUTES)[keyof typeof ROUTES];
    if (route === ROUTES.retention || route === ROUTES.webSearch) {
      if (request.method !== "GET" && request.method !== "POST") {
        return failure("HTTP method is not supported for this route.", 405, origin);
      }
    } else {
      const expectedMethod = GET_ROUTES.has(route) ? "GET" : "POST";
      if (request.method !== expectedMethod) {
        return failure("HTTP method is not supported for this route.", 405, origin);
      }
    }

    let caller: HostControlCaller;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      caller = {
        principalKind: principalAuthorityKind(context.principal),
        // Named only for a device: a window's change keeps each service's own
        // record of the local person.
        ...(context.principal.kind === "remote-device"
          ? { actor: eventActorForPrincipal(context.principal) }
          : {}),
      };
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("Host control is unauthorized.", 401, origin);
      }
      return failure("Host control request is invalid.", 400, origin);
    }
    const authorized = (
      operation: HostControlOperation,
      handle: () => Response | Promise<Response>,
    ) => authorizedFor(caller.principalKind, operation, origin, handle);

    if (route === ROUTES.status) {
      return authorized("status", () => handleStatus(dependencies, origin));
    }
    if (route === ROUTES.dataMap) {
      return authorized("data-map", () => handleDataMap(dependencies, origin));
    }
    if (route === ROUTES.export) {
      return handleExport(dependencies, request, origin, now());
    }
    if (route === ROUTES.retention && request.method === "GET") {
      return authorized("retention", () => handleReadRetention(dependencies, origin));
    }
    if (route === ROUTES.webSearch && request.method === "GET") {
      return handleReadWebSearch(dependencies, caller, origin);
    }

    const decoded = await readJson(request, BODY_LIMIT);
    if (decoded.kind === "too-large") {
      return failure("Request body is too large.", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return failure("Request body must be valid JSON.", 400, origin);
    }

    if (route === ROUTES.lifecycle) {
      let body;
      try {
        body = decodeHostLifecycleRequest(decoded.value);
      } catch {
        return failure("Host lifecycle request is invalid.", 400, origin);
      }
      return authorized(body.action, () =>
        handleLifecycle(dependencies, body.action, origin, scheduleStop),
      );
    }
    if (route === ROUTES.drain) {
      let body;
      try {
        body = decodeHostDrainRequest(decoded.value);
      } catch {
        return failure("Host drain request is invalid.", 400, origin);
      }
      return authorized("drain", () => handleDrain(dependencies, body, origin));
    }
    if (route === ROUTES.update) {
      let body;
      try {
        body = decodeHostUpdateRequest(decoded.value);
      } catch {
        return failure("Host update request is invalid.", 400, origin);
      }
      return authorized("update", () => handleUpdate(dependencies, caller, body, origin));
    }
    if (route === ROUTES.backup) {
      let body;
      try {
        body = decodeHostBackupRequest(decoded.value);
      } catch {
        return failure("Host backup request is invalid.", 400, origin);
      }
      return authorized("backup", () => handleBackup(dependencies, body.label ?? "manual", origin));
    }
    if (route === ROUTES.memoryLimits) {
      let body;
      try {
        body = decodeSetHostMemoryLimitsRequest(decoded.value);
      } catch {
        return failure("Memory limits request is invalid.", 400, origin);
      }
      return handleSetMemoryLimits(dependencies, caller, body, origin);
    }
    if (route === ROUTES.webSearch) {
      let body;
      try {
        body = decodeSetWebSearchSettingsRequest(decoded.value);
      } catch {
        return failure("Web search settings request is invalid.", 400, origin);
      }
      return handleSetWebSearch(dependencies, caller, body, origin);
    }
    if (route === ROUTES.webSearchKey) {
      let body;
      try {
        body = decodeSetWebSearchKeyRequest(decoded.value);
      } catch {
        return failure("Web search key request is invalid.", 400, origin);
      }
      return handleSetWebSearchKey(dependencies, caller, body, origin);
    }
    if (route === ROUTES.retention) {
      let body;
      try {
        body = decodeSetThreadRetentionRequest(decoded.value);
      } catch {
        return failure("Thread retention request is invalid.", 400, origin);
      }
      return handleSetRetention(dependencies, caller, body, origin);
    }
    if (route === ROUTES.purge) {
      let body;
      try {
        body = decodePurgeThreadsRequest(decoded.value);
      } catch {
        return failure("Thread purge request is invalid.", 400, origin);
      }
      return handlePurgeThreads(dependencies, caller, body, origin);
    }
    if (!isEmptyRecord(decoded.value)) {
      return failure("Host restore request is invalid.", 400, origin);
    }
    return authorized("restore", () => handleRestore(origin));
  };
}

/** Who asked, as the catalogue judges them, and the device to name in the journal. */
interface HostControlCaller {
  readonly principalKind: PrincipalKind;
  readonly actor?: EventActor;
}

/**
 * Every effectful path is gated by the shared least-authority catalogue used
 * by remote-device, provider, and extension callers: a local window and a
 * device the host's own person paired pass, and every other authenticated
 * caller is refused.
 */
async function authorizedFor(
  principalKind: PrincipalKind,
  operation: HostControlOperation,
  origin: string | null,
  handle: () => Response | Promise<Response>,
): Promise<Response> {
  const decision = authorizeHostControlAction({ principalKind, operation });
  if (decision.kind === "deny") {
    return failure("Host control is unauthorized.", 403, origin);
  }
  return handle();
}

/**
 * Starts, reads or lifts the drain and answers how it stands. Waiting is the
 * caller's: it reads again until the drain is `drained` or `timed-out`, so
 * no request stays open for the minutes a wait may take.
 */
function handleDrain(
  dependencies: HostControlRouteDependencies,
  body: HostDrainRequest,
  origin: string | null,
): Response {
  const drain = dependencies.drain;
  if (drain === undefined) {
    return failure("Draining is unavailable on this host.", 503, origin);
  }
  if (body.action === "drain") return json(drain.enter(body.minutes), 200, origin);
  if (body.action === "lift") drain.lift();
  return json(drain.status(), 200, origin);
}

async function handleUpdate(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  body: HostUpdateRequest,
  origin: string | null,
): Promise<Response> {
  const hostUpdate = dependencies.hostUpdate;
  if (hostUpdate === undefined) {
    return failure("Host updates are unavailable on this host.", 503, origin);
  }
  if (body.action === "capabilities") {
    if (hostUpdate.capabilities === undefined) {
      return failure("Host update capabilities are unavailable on this host.", 501, origin);
    }
    return json(await hostUpdate.capabilities(), 200, origin);
  }
  if (body.action === "inspect") {
    if (hostUpdate.inspect === undefined) {
      return failure("Host update inspection is unavailable on this host.", 501, origin);
    }
    return json(await hostUpdate.inspect(), 200, origin);
  }
  if (body.action === "set-policy") {
    if (hostUpdate.setPolicy === undefined) {
      return failure("Host update policy changes are unavailable on this host.", 501, origin);
    }
    const result = await hostUpdate.setPolicy(body.policy);
    if (!result.ok) {
      return failure(result.message, result.statusCode, origin);
    }
    return json(result.snapshot, 200, origin);
  }
  if (body.action === "clear-quarantine") {
    if (hostUpdate.clearQuarantine === undefined) {
      return failure("Host update quarantine clearing is unavailable on this host.", 501, origin);
    }
    return json(await hostUpdate.clearQuarantine(body.version), 200, origin);
  }
  if (body.action === "rollback") {
    if (hostUpdate.rollback === undefined) {
      return failure("Host update rollback is unavailable on this host.", 501, origin);
    }
    return json(await hostUpdate.rollback(body, caller.actor), 200, origin);
  }
  const status = await hostUpdate.handle(body, caller.actor);
  return json(status, 200, origin);
}

async function handleExport(
  dependencies: HostControlRouteDependencies,
  request: Request,
  origin: string | null,
  now: number,
): Promise<Response> {
  if (dependencies.hostExport === undefined) {
    return failure("Host export is unavailable while the owner is starting.", 503, origin);
  }
  let principalKind: "local-window" | "remote-device";
  let windowId;
  try {
    const context = authenticateRoutePrincipal({
      request,
      store: dependencies.windowAuthorityStore,
      now,
    });
    principalKind = context.principal.kind === "remote-device" ? "remote-device" : "local-window";
    windowId = context.scopeId;
  } catch (error) {
    if (error instanceof WindowAuthorityError) {
      return failure("Host control is unauthorized.", 401, origin);
    }
    return failure("Host control request is invalid.", 400, origin);
  }

  const pages = dependencies.hostExport.exportPages({ principal: principalKind, windowId });
  const iterator = pages[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) {
    return json({ kind: "refused", reason: "unrepresentable" }, 403, origin);
  }
  if (first.value.kind === "refused") {
    return json({ kind: "refused", reason: first.value.reason }, 403, origin);
  }

  const encoder = new TextEncoder();
  const firstPage = first.value;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (page: HostExportPage): boolean => {
        const encoded = encodeHostExportPage(page);
        if (encoded.kind === "refused") {
          controller.enqueue(
            encoder.encode(`${JSON.stringify({ kind: "refused", reason: "unrepresentable" })}\n`),
          );
          controller.close();
          return false;
        }
        controller.enqueue(encoder.encode(encoded.line));
        return true;
      };
      if (!write(firstPage)) return;
      for (;;) {
        const next = await iterator.next();
        if (next.done) break;
        if (!write(next.value)) return;
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson", ...corsHeaders(origin) },
  });
}

function handleDataMap(
  dependencies: HostControlRouteDependencies,
  origin: string | null,
): Response {
  const raw = dependencies.diagnostics();
  if (raw === undefined) {
    return failure("Host control is unavailable while the owner is starting.", 503, origin);
  }
  const diagnostics = boundHostRuntimeDiagnostics(raw);
  const serviceMode = decodeServiceMode(diagnostics.identity.serviceMode);
  if (serviceMode === undefined) {
    return failure("Host control is unavailable while the owner is starting.", 503, origin);
  }
  const dataMap = dependencies.dataMap;
  const report: HostDataMap = composeHostDataMap({
    hostId: diagnostics.identity.hostId,
    serviceMode,
    ...(dataMap === undefined
      ? {}
      : {
          platform: dataMap.platform,
          dataDirectory: dataMap.dataDirectory,
          ...(dataMap.homeDirectory === undefined ? {} : { homeDirectory: dataMap.homeDirectory }),
          ...(dataMap.credentialStore === undefined
            ? {}
            : { credentialStore: dataMap.credentialStore }),
          ...(dataMap.browserProfilesDirectory === undefined
            ? {}
            : { browserProfilesDirectory: dataMap.browserProfilesDirectory }),
          ...(dataMap.speechModelDownloads === undefined
            ? {}
            : { speechModelDownloads: dataMap.speechModelDownloads }),
          ...(dataMap.autoUpdateMode === undefined
            ? {}
            : { autoUpdateMode: dataMap.autoUpdateMode() }),
          ...(dataMap.listProjects === undefined ? {} : { projects: dataMap.listProjects() }),
        }),
  });
  return json(report, 200, origin);
}

async function handleStatus(
  dependencies: HostControlRouteDependencies,
  origin: string | null,
): Promise<Response> {
  const composed = await composeStatus(dependencies);
  if (composed === undefined) {
    return failure("Host control is unavailable while the owner is starting.", 503, origin);
  }
  return json(composed, 200, origin);
}

async function composeStatus(
  dependencies: HostControlRouteDependencies,
): Promise<HostControlStatus | undefined> {
  const raw = dependencies.diagnostics();
  if (raw === undefined) return undefined;
  const diagnostics = boundHostRuntimeDiagnostics(raw);
  const serviceMode = decodeServiceMode(diagnostics.identity.serviceMode);
  if (serviceMode === undefined) return undefined;
  const policy = await readPolicy(dependencies.servicePolicy);
  const lifecycle = lifecycleControls(dependencies, serviceMode, policy);
  const restartRecovery = dependencies.restartRecovery?.();
  const lastBackup = dependencies.lastBackup?.();
  return {
    identity: {
      hostId: diagnostics.identity.hostId,
      instanceId: diagnostics.identity.instanceId,
      serviceMode,
    },
    versions: { server: diagnostics.version.server, wire: diagnostics.version.wire },
    policy,
    readiness: {
      store: { state: diagnostics.store.state, integrity: diagnostics.store.integrity },
      replay: {
        journalHead: diagnostics.replay.journalHead,
        projections: diagnostics.replay.projections,
      },
      clientsConnected: diagnostics.clients.connected,
      uptimeSeconds: diagnostics.uptimeSeconds ?? 0,
    },
    capabilities: diagnostics.capabilities,
    work: {
      active: diagnostics.work.active,
      attentionRequired: diagnostics.work.attentionRequired,
    },
    ...(dependencies.memory === undefined ? {} : { memory: dependencies.memory() }),
    ...(restartRecovery === undefined ? {} : { restartRecovery }),
    ...(lastBackup === undefined ? {} : { lastBackup }),
    lifecycle,
  };
}

async function handleLifecycle(
  dependencies: HostControlRouteDependencies,
  action: HostLifecycleAction,
  origin: string | null,
  scheduleStop: (callback: () => void) => void,
): Promise<Response> {
  const raw = dependencies.diagnostics();
  const serviceMode = raw === undefined ? undefined : decodeServiceMode(raw.identity.serviceMode);
  if (serviceMode === undefined) {
    return failure("Host control is unavailable while the owner is starting.", 503, origin);
  }
  const policy = await readPolicy(dependencies.servicePolicy);
  const controls = lifecycleControls(dependencies, serviceMode, policy);

  if (action === "enable" || action === "disable") {
    const availability = controls[action];
    if (availability.kind === "unavailable" || dependencies.servicePolicy === undefined) {
      return json(
        refusal(action, "policy-unavailable", policyUnavailableGuidance(availability)),
        200,
        origin,
      );
    }
    try {
      await dependencies.servicePolicy.setEnabled(action === "enable");
    } catch {
      return json(
        refusal(
          action,
          "policy-unavailable",
          "The service policy could not be written. Repair the policy file permissions and retry.",
        ),
        200,
        origin,
      );
    }
    return json(
      accepted(
        action,
        action === "enable"
          ? "Automatic startup is enabled for this host."
          : "Automatic startup is disabled; explicit foreground run remains available.",
      ),
      200,
      origin,
    );
  }

  if (action === "restart" && controls.restart.kind === "unavailable") {
    return json(refusal(action, "restart-unavailable", controls.restart.reason), 200, origin);
  }
  const request =
    action === "restart" ? dependencies.requestOwnerRestart : dependencies.requestOwnerStop;
  if (request === undefined) {
    return json(
      refusal(action, "unsupported", "This owner does not accept web lifecycle requests."),
      200,
      origin,
    );
  }
  scheduleStop(request);
  return json(
    accepted(
      action,
      action === "restart"
        ? "Restart requested. The Octant supervisor will relaunch the service after shutdown."
        : "The host is draining and will stop.",
    ),
    200,
    origin,
  );
}

async function handleBackup(
  dependencies: HostControlRouteDependencies,
  label: string,
  origin: string | null,
): Promise<Response> {
  if (dependencies.backup === undefined) {
    return json(backupFailed(), 503, origin);
  }
  let receipt: HostControlBackupReceipt;
  try {
    receipt = await dependencies.backup(label);
  } catch {
    return json(backupFailed(), 503, origin);
  }
  const outcome: HostBackupOutcome = {
    kind: "created",
    label,
    migrationVersion: receipt.migrationVersion,
    journalHead: receipt.journalHead,
    byteLength: receipt.byteLength,
  };
  return json(outcome, 200, origin);
}

function handleSetMemoryLimits(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  body: SetHostMemoryLimitsRequest,
  origin: string | null,
): Response {
  if (dependencies.memoryLimits === undefined) {
    return failure("Memory limits are unavailable while the owner is starting.", 503, origin);
  }
  const outcome =
    caller.actor === undefined
      ? dependencies.memoryLimits.set(body, caller.principalKind)
      : dependencies.memoryLimits.set(body, caller.principalKind, caller.actor);
  const unauthorized = outcome.kind === "refused" && outcome.code === "unauthorized";
  return json(outcome, unauthorized ? 403 : 200, origin);
}

/**
 * Where a query may go is the host person's to read and change, as with a
 * provider's native setup; a device another person introduced reaches neither.
 */
async function handleReadWebSearch(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  origin: string | null,
): Promise<Response> {
  if (!actsAsHostPerson(caller.principalKind)) {
    return failure("Host control is unauthorized.", 403, origin);
  }
  if (dependencies.webSearch === undefined) {
    return failure("Web search settings are unavailable while the owner is starting.", 503, origin);
  }
  return json(await dependencies.webSearch.view(), 200, origin);
}

async function handleSetWebSearch(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  body: SetWebSearchSettingsRequest,
  origin: string | null,
): Promise<Response> {
  if (dependencies.webSearch === undefined) {
    return failure("Web search settings are unavailable while the owner is starting.", 503, origin);
  }
  const outcome =
    caller.actor === undefined
      ? await dependencies.webSearch.set(body, caller.principalKind)
      : await dependencies.webSearch.set(body, caller.principalKind, caller.actor);
  const unauthorized = outcome.kind === "refused" && outcome.code === "unauthorized";
  return json(outcome, unauthorized ? 403 : 200, origin);
}

/** A key goes to the credential broker; the response carries only the entry's state. */
async function handleSetWebSearchKey(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  body: SetWebSearchKeyRequest,
  origin: string | null,
): Promise<Response> {
  if (dependencies.webSearch === undefined) {
    return failure("Web search settings are unavailable while the owner is starting.", 503, origin);
  }
  const outcome = await dependencies.webSearch.setKey(body, caller.principalKind);
  const unauthorized = outcome.kind === "refused" && outcome.code === "unauthorized";
  return json(outcome, unauthorized ? 403 : 200, origin);
}

function handleReadRetention(
  dependencies: HostControlRouteDependencies,
  origin: string | null,
): Response {
  if (dependencies.threadRetention === undefined) {
    return failure("Thread retention is unavailable while the owner is starting.", 503, origin);
  }
  return json(dependencies.threadRetention.readState(), 200, origin);
}

function handleSetRetention(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  request: SetThreadRetentionRequest,
  origin: string | null,
): Response {
  if (dependencies.threadRetention === undefined) {
    return failure("Thread retention is unavailable while the owner is starting.", 503, origin);
  }
  const outcome = dependencies.threadRetention.setWindow(
    request,
    caller.principalKind,
    caller.actor,
  );
  return json(outcome, "kind" in outcome ? 403 : 200, origin);
}

async function handlePurgeThreads(
  dependencies: HostControlRouteDependencies,
  caller: HostControlCaller,
  request: PurgeThreadsRequest,
  origin: string | null,
): Promise<Response> {
  if (dependencies.threadRetention === undefined) {
    return failure("Thread retention is unavailable while the owner is starting.", 503, origin);
  }
  try {
    const outcome = await dependencies.threadRetention.purge(
      request,
      caller.principalKind,
      caller.actor,
    );
    return json(outcome, "kind" in outcome ? 403 : 200, origin);
  } catch (error) {
    // A step that cannot finish stops the purge before that thread's removal
    // (an unreadable delegation state file, attachments that would not go).
    // Its own message says what stopped it and what to do; that message can
    // name a file on this computer, so, as with the files a purge leaves, a
    // paired device is told where to look and not the path.
    // A purge that stopped part way says how far it got, to either caller.
    const remote =
      error instanceof ThreadPurgeStopped
        ? `The purge stopped after it erased ${error.erasedThreads} ${
            error.erasedThreads === 1 ? "thread" : "threads"
          }. Run it again on that computer to finish and to see why.`
        : "The purge stopped before it finished. Run it again on that computer to see why.";
    return failure(
      caller.principalKind !== "local-window"
        ? remote
        : error instanceof Error
          ? error.message
          : "The purge stopped before it finished.",
      500,
      origin,
    );
  }
}

function handleRestore(origin: string | null): Response {
  const outcome: HostRestoreOutcome = { kind: "refused-online", guidance: RESTORE_GUIDANCE };
  return json(outcome, 200, origin);
}

function lifecycleControls(
  dependencies: HostControlRouteDependencies,
  serviceMode: HostControlServiceModeInput,
  policy: HostControlPolicy,
): HostLifecycleControls {
  const derived = deriveHostLifecycleControls({
    serviceMode,
    policy: policy.kind === "known" ? { kind: "known", enabled: policy.enabled } : policy,
    ...(dependencies.servicePolicy?.supervisor === undefined
      ? {}
      : { supervisor: dependencies.servicePolicy.supervisor }),
  });
  const restart =
    derived.restart.kind === "available" && dependencies.requestOwnerRestart === undefined
      ? {
          kind: "unavailable" as const,
          reason:
            "Restart requires the Octant service supervisor. Run `octant server restart` on this computer.",
        }
      : derived.restart;
  if (dependencies.servicePolicy === undefined) {
    const unavailable = {
      kind: "unavailable" as const,
      reason: "The service policy store is not wired on this host.",
    };
    return { ...derived, restart, enable: unavailable, disable: unavailable };
  }
  return { ...derived, restart };
}

async function readPolicy(
  servicePolicy: HostControlServicePolicyPort | undefined,
): Promise<HostControlPolicy> {
  if (servicePolicy === undefined) {
    return { kind: "unavailable", reason: "The service policy store is not wired on this host." };
  }
  try {
    const policy = await servicePolicy.read();
    return { kind: "known", enabled: policy.enabled, updatedAt: policy.updatedAt };
  } catch {
    return { kind: "unavailable", reason: "The service policy could not be read." };
  }
}

function decodeServiceMode(value: string): HostControlServiceModeInput | undefined {
  return value === "desktop" || value === "foreground" || value === "web" || value === "service"
    ? value
    : undefined;
}

function accepted(action: HostLifecycleAction, message: string): HostLifecycleOutcome {
  return { kind: "accepted", action, message };
}

function refusal(
  action: HostLifecycleAction,
  code: "restart-unavailable" | "policy-unavailable" | "unsupported",
  guidance: string,
): HostLifecycleOutcome {
  return { kind: "refused", action, code, guidance };
}

function policyUnavailableGuidance(availability: {
  readonly kind: string;
  readonly reason?: string;
}): string {
  return availability.kind === "unavailable" && availability.reason !== undefined
    ? availability.reason
    : "The service policy could not be read, so startup policy cannot change here.";
}

function backupFailed(): HostBackupOutcome {
  return { kind: "failed", code: "backup-failed" };
}

function isEmptyRecord(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
  );
}

type ReadJsonResult =
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "too-large" }
  | { readonly kind: "invalid" };

async function readJson(request: Request, limit: number): Promise<ReadJsonResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > limit) {
    return { kind: "too-large" };
  }
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > limit) return { kind: "too-large" };
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return json({ error: message }, status, origin);
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) ||
      parsed.protocol === "app:"
    );
  } catch {
    return false;
  }
}
