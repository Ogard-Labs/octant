import { lstat } from "node:fs/promises";
import {
  boundHostRuntimeDiagnostics,
  deriveHostServiceState,
  requestHostRuntimeControl,
  ServicePolicyStore,
  type HostRuntimeControlResponse,
  type HostRuntimeDiagnostics,
  type HostRuntimeLocalControlRequest,
  type HostRuntimePaths,
  type HostServicePolicy,
  type HostServiceStateName,
  type HostLogReadOptions,
  type HostLogReadResult,
} from "@octant/host-runtime";
import {
  createUserServiceManager,
  userServiceStartup,
  ServiceManagerError,
  type UserServiceManager,
  type UserServiceStatus,
} from "./serviceManager";

export type { UserServiceManager } from "./serviceManager";

export type ServerLifecycleAction =
  | "start"
  | "stop"
  | "restart"
  | "status"
  | "enable"
  | "disable"
  | "logs";

export interface HostLifecycleControl {
  request(request: HostRuntimeLocalControlRequest): Promise<HostRuntimeControlResponse | undefined>;
  proveNoOwner?(): Promise<boolean>;
}

export interface ServerLifecycleDependencies {
  readonly action: ServerLifecycleAction;
  readonly policyStore?: HostServicePolicyStore;
  readonly serviceManager?: UserServiceManager;
  readonly control?: HostLifecycleControl;
  readonly paths?: HostRuntimePaths;
  readonly logs?: HostLogReadOptions;
  /**
   * `server disable --remove-service`: after stopping and disabling, delete the
   * login's service descriptor too, as removing Octant from a computer does.
   */
  readonly removeService?: boolean;
  /** SSH adoption must never replace a login service or attach to a prior owner. */
  readonly createService?: boolean;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly stdout?: { write: (chunk: string) => unknown };
}

/** What the lifecycle command reads and records about automatic startup. */
export type HostServicePolicyStore = Pick<ServicePolicyStore, "read" | "setEnabled">;

export interface ServerLifecycleReport {
  readonly state: HostServiceStateName;
  readonly policy: HostServicePolicy;
  readonly manager: UserServiceStatus;
  readonly diagnostics?: HostRuntimeDiagnostics;
  readonly logs?: HostLogReadResult;
  readonly message: string;
}

export async function runServerLifecycleCommand(
  dependencies: ServerLifecycleDependencies,
): Promise<ServerLifecycleReport> {
  const policyStore = dependencies.policyStore ?? defaultPolicyStore(dependencies.paths);
  const serviceManager = dependencies.serviceManager ?? defaultServiceManager(dependencies.paths);
  const control = dependencies.control ?? defaultControl(dependencies.paths);
  const policy = await policyStore.read();
  try {
    return await executeServerLifecycleCommand({
      dependencies,
      policy,
      policyStore,
      serviceManager,
      control,
    });
  } catch (error) {
    if (
      error instanceof ServiceManagerError &&
      (error.code === "manager-unavailable" || error.code === "manager-failed")
    ) {
      return writeReport(
        {
          state: "manager-unavailable",
          policy,
          manager: unavailableManagerStatus(serviceManager.kind),
          message: messageFor("manager-unavailable"),
        },
        dependencies.stdout,
      );
    }
    throw error;
  }
}

async function executeServerLifecycleCommand(input: {
  readonly dependencies: ServerLifecycleDependencies;
  readonly policy: HostServicePolicy;
  readonly policyStore: HostServicePolicyStore;
  readonly serviceManager: UserServiceManager;
  readonly control: HostLifecycleControl;
}): Promise<ServerLifecycleReport> {
  const { dependencies, policy, policyStore, serviceManager, control } = input;

  if (dependencies.createService && dependencies.action !== "start")
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Only start can create a new login service.",
    );

  if (dependencies.action === "logs") {
    if (dependencies.logs?.follow === true) {
      return followServerLogs({
        dependencies,
        policy,
        serviceManager,
        control,
      });
    }
    const logs = await readLogs(serviceManager, control, dependencies.logs);
    const report = await buildReport({
      policy,
      serviceManager,
      control,
      logs,
      allowUnavailableManager: true,
    });
    return writeReport(report, dependencies.stdout);
  }

  if (dependencies.action === "status") {
    const report = await buildReport({
      policy,
      serviceManager,
      control,
      allowUnavailableManager: true,
    });
    return writeReport(report, dependencies.stdout);
  }

  if (dependencies.action === "enable") {
    await userServiceStartup(serviceManager).write(true);
    const nextPolicy = await policyStore.setEnabled(true);
    const report = await buildReport({ policy: nextPolicy, serviceManager, control });
    return writeReport(report, dependencies.stdout);
  }

  if (dependencies.action === "disable") {
    const stopAccepted = await requestStop(control, serviceManager, dependencies.sleep);
    if (stopAccepted === "rejected") {
      const manager = await serviceManager.status();
      const report = await buildReport({ policy, serviceManager, manager, control });
      return writeReport(
        { ...report, state: "unauthorized", message: messageFor("unauthorized") },
        dependencies.stdout,
      );
    }
    const nextPolicy = await policyStore.setEnabled(false);
    await serviceManager.disable();
    const managerBeforeStop = await serviceManager.status();
    if (managerBeforeStop.active) await serviceManager.stop();
    if (dependencies.removeService === true) await serviceManager.uninstall();
    const manager = await serviceManager.status();
    const report = await buildReport({ policy: nextPolicy, serviceManager, manager, control });
    return writeReport(
      { ...report, state: "disabled", message: messageFor("disabled") },
      dependencies.stdout,
    );
  }

  if (dependencies.action === "stop") {
    const stopAccepted = await requestStop(control, serviceManager, dependencies.sleep);
    if (stopAccepted === "rejected") {
      const manager = await readManagerStatusOrUnavailable(serviceManager);
      const report = await buildReport({ policy, serviceManager, manager, control });
      return writeReport(
        { ...report, state: "unauthorized", message: messageFor("unauthorized") },
        dependencies.stdout,
      );
    }
    const managerBeforeStop =
      stopAccepted === "acknowledged"
        ? await readManagerStatusOrUnavailable(serviceManager)
        : await serviceManager.status();
    if (managerBeforeStop.active) await serviceManager.stop();
    const manager = managerBeforeStop.active
      ? await readManagerStatusOrUnavailable(serviceManager)
      : managerBeforeStop;
    const report = await buildReport({ policy, serviceManager, manager, control });
    return writeReport(
      { ...report, state: "stopped", message: messageFor("stopped") },
      dependencies.stdout,
    );
  }

  if (dependencies.action === "restart") {
    const stopAccepted = await requestStop(control, serviceManager, dependencies.sleep);
    if (stopAccepted === "rejected") {
      const manager = await serviceManager.status();
      const report = await buildReport({ policy, serviceManager, manager, control });
      return writeReport(
        { ...report, state: "unauthorized", message: messageFor("unauthorized") },
        dependencies.stdout,
      );
    }
    const manager = await serviceManager.status();
    if (manager.active) await serviceManager.stop();
  }

  let verifyNewService: ((ownerPid?: number) => Promise<void>) | undefined;
  if (dependencies.createService) {
    const prior = await serviceManager.status();
    if (
      !serviceManager.createAndStart ||
      prior.installed ||
      prior.active ||
      prior.enabled ||
      !(await control.proveNoOwner?.())
    )
      throw new ServiceManagerError(
        "unsafe-descriptor",
        "Octant cannot prove this service is new.",
      );
    verifyNewService = await serviceManager.createAndStart();
    await policyStore.setEnabled(true);
  } else {
    await serviceManager.install();
    await serviceManager.start();
  }
  const readiness = await waitForReady(control, dependencies.sleep, verifyNewService);
  const report = await buildReport({
    // Read again: on Windows the policy is the logon entry install just wrote.
    policy: await policyStore.read(),
    serviceManager,
    control,
    readiness,
  });
  if (verifyNewService) {
    await verifyNewService(
      report.state === "ready" ? serviceOwnerPid(readiness.response?.owner) : undefined,
    );
    if (!report.manager.active || !report.manager.enabled || !report.manager.installed)
      throw new ServiceManagerError(
        "unsafe-descriptor",
        "The new service is not active and enabled.",
      );
  }
  return writeReport(report, dependencies.stdout);
}

export function createLocalHostLifecycleControl(paths: HostRuntimePaths): HostLifecycleControl {
  return {
    request: (request) => requestHostRuntimeControl(paths, request),
    proveNoOwner: () => proveNoOwner(paths),
  };
}

function isUnavailableManagerError(error: unknown): boolean {
  return (
    error instanceof ServiceManagerError &&
    (error.code === "manager-unavailable" || error.code === "manager-failed")
  );
}

async function readManagerStatusOrUnavailable(
  serviceManager: UserServiceManager,
): Promise<UserServiceStatus> {
  try {
    return await serviceManager.status();
  } catch (error) {
    if (isUnavailableManagerError(error)) {
      return unavailableManagerStatus(serviceManager.kind);
    }
    throw error;
  }
}

async function buildReport(input: {
  readonly policy: HostServicePolicy;
  readonly serviceManager: UserServiceManager;
  readonly manager?: UserServiceStatus;
  readonly control: HostLifecycleControl;
  readonly readiness?: ReadinessObservation;
  readonly allowUnavailableManager?: boolean;
  readonly logs?: HostLogReadResult;
}): Promise<ServerLifecycleReport> {
  let manager: UserServiceStatus;
  let managerAvailable = true;
  if (input.manager !== undefined) {
    manager = input.manager;
  } else {
    try {
      manager = await input.serviceManager.status();
    } catch (error) {
      if (input.allowUnavailableManager === true && isUnavailableManagerError(error)) {
        manager = unavailableManagerStatus(input.serviceManager.kind);
        managerAvailable = false;
      } else {
        throw error;
      }
    }
  }
  let ownerResponse = input.readiness?.response;
  let diagnostics = input.readiness?.diagnostics;
  if (input.readiness === undefined) {
    ownerResponse = await input.control.request({ type: "status", principal: "local" });
    const response = await input.control.request({ type: "diagnostics", principal: "local" });
    diagnostics = response?.diagnostics ?? diagnosticsFromOwner(ownerResponse?.owner);
  }
  const owner =
    input.manager?.ownerState ??
    ownerObservation(
      ownerResponse,
      diagnostics,
      manager.active === true,
      input.readiness !== undefined,
    );
  // In a container or SSH session without a per-user service manager, a live
  // foreground `octant server run` owner still answers the authenticated local
  // control socket; report its observed state and diagnostics rather than
  // masking the live host behind `manager-unavailable`.
  if (!managerAvailable && owner !== "none") {
    return {
      state: owner,
      policy: input.policy,
      manager,
      ...(diagnostics === undefined
        ? {}
        : { diagnostics: boundHostRuntimeDiagnostics(diagnostics) }),
      ...(input.logs === undefined ? {} : { logs: input.logs }),
      message:
        owner === "ready"
          ? "The authenticated foreground owner is ready (per-user service manager unavailable)."
          : messageFor(owner),
    };
  }
  const stateInput = {
    // An explicit start reports the running service independently of login policy.
    enabled: input.readiness !== undefined || input.policy.enabled,
    manager: managerAvailable ? ("available" as const) : ("unavailable" as const),
    owner,
    crashLoop: manager.crashLoop === true || (manager.restartFailures ?? 0) >= 5,
  };
  const state = deriveHostServiceState(stateInput);
  return {
    state: state.state,
    policy: input.policy,
    manager,
    ...(diagnostics === undefined ? {} : { diagnostics: boundHostRuntimeDiagnostics(diagnostics) }),
    ...(input.logs === undefined ? {} : { logs: input.logs }),
    message: messageFor(state.state),
  };
}

function unavailableManagerStatus(kind: UserServiceManager["kind"]): UserServiceStatus {
  return {
    kind,
    installed: false,
    enabled: false,
    active: false,
    session: "unknown",
    lingering: "unknown",
  };
}

async function readLogs(
  serviceManager: UserServiceManager,
  control: HostLifecycleControl,
  options: HostLogReadOptions | undefined,
): Promise<HostLogReadResult> {
  const response = await control.request({
    type: "logs",
    principal: "local",
    ...(options?.since === undefined ? {} : { since: options.since }),
    ...(options?.limit === undefined ? {} : { limit: options.limit }),
    ...(options?.follow === undefined ? {} : { follow: options.follow }),
  });
  return response?.logs ?? (await serviceManager.logs(options));
}

interface ReadinessObservation {
  readonly response?: HostRuntimeControlResponse;
  readonly diagnostics?: HostRuntimeDiagnostics;
}

// A cold service verifies the signed artifact before publishing its owner.
// Allow the same startup window as the CLI's foreground host launcher.
const SERVICE_READY_TIMEOUT_MS = 30_000;

async function waitForReady(
  control: HostLifecycleControl,
  sleep = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
  verifyNewService?: (ownerPid?: number) => Promise<void>,
): Promise<ReadinessObservation> {
  const deadline = performance.now() + SERVICE_READY_TIMEOUT_MS;
  let lastResponse: HostRuntimeControlResponse | undefined;
  let firstOwner: HostRuntimeDiagnostics | undefined;
  do {
    const response = await control.request({ type: "status", principal: "local" });
    lastResponse = response;
    if (response && controlRefusal(response)) return { response };
    if (verifyNewService)
      await verifyNewService(
        response?.ok && response.owner !== undefined ? serviceOwnerPid(response.owner) : undefined,
      );
    if (response?.ok === true && response.owner !== undefined) {
      if (verifyNewService) {
        const owner = diagnosticsFromOwner(response.owner);
        if (
          !owner ||
          owner.identity.serviceMode !== "service" ||
          (firstOwner && !sameService(firstOwner, owner))
        )
          throw new ServiceManagerError("unsafe-descriptor", "The new service owner changed.");
        firstOwner ??= owner;
      }
      const diagnosticsResponse = await control.request({
        type: "diagnostics",
        principal: "local",
      });
      if (diagnosticsResponse && controlRefusal(diagnosticsResponse)) {
        return { response: diagnosticsResponse };
      }
      const diagnostics = diagnosticsResponse?.diagnostics;
      if (firstOwner && diagnostics && !sameService(firstOwner, diagnostics))
        throw new ServiceManagerError(
          "unsafe-descriptor",
          "The new service diagnostics changed owner.",
        );
      if (
        diagnosticsResponse?.ok === true &&
        diagnostics &&
        diagnosticsMatchOwner(diagnostics, response.owner) &&
        !(verifyNewService
          ? diagnostics.store.state === "unknown" && diagnostics.store.integrity === "unknown"
          : storagePending(diagnostics))
      ) {
        return { response, diagnostics };
      }
    }
    const remaining = deadline - performance.now();
    if (remaining > 0) await sleep(Math.min(100, remaining));
  } while (performance.now() < deadline);
  return lastResponse === undefined ? {} : { response: lastResponse };
}

function serviceOwnerPid(owner: unknown): number {
  if (
    typeof owner !== "object" ||
    owner === null ||
    !("pid" in owner) ||
    typeof owner.pid !== "number" ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid <= 1
  )
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "The new service owner has no valid process ID.",
    );
  return owner.pid;
}

function sameService(left: HostRuntimeDiagnostics, right: HostRuntimeDiagnostics) {
  return (
    left.identity.hostId === right.identity.hostId &&
    left.identity.instanceId === right.identity.instanceId &&
    left.identity.serviceMode === right.identity.serviceMode &&
    left.version.server === right.version.server
  );
}

type StopAcceptance = "acknowledged" | "no-owner" | "rejected";

async function requestStop(
  control: HostLifecycleControl,
  serviceManager: UserServiceManager,
  sleep = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
): Promise<StopAcceptance> {
  const response = await control.request({ type: "stop", principal: "local" });
  if (response?.ok === true) return "acknowledged";
  if (response?.error === "unauthorized") return "rejected";

  // A missing/failed stop response is not success. The only idempotent
  // exception is a manager-confirmed inactive service followed by a second
  // owner-status request that proves there is no owner to stop.
  const manager = await serviceManager.status();
  if (manager.active) return "rejected";
  const status = await control.request({ type: "status", principal: "local" });
  if (status?.ok === true && status.owner === undefined) return "no-owner";
  if (control.proveNoOwner === undefined) return "rejected";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await control.proveNoOwner()) return "no-owner";
    if (attempt < 49) await sleep(100);
  }
  return "rejected";
}

async function proveNoOwner(paths: HostRuntimePaths): Promise<boolean> {
  const artifacts = [paths.socketPath, paths.ownerReceiptPath, paths.controlSecretPath];
  const present = await Promise.all(
    artifacts.map(async (path) => {
      try {
        await lstat(path);
        return true;
      } catch (error) {
        return !isMissing(error);
      }
    }),
  );
  return present.every((value) => value === false);
}

function controlRefusal(response: HostRuntimeControlResponse | undefined) {
  if (response?.error === "unauthorized") return "unauthorized" as const;
  if (response?.error === "incompatible" || response?.error === "owner-incompatible") {
    return "incompatible" as const;
  }
  return undefined;
}

function storagePending(diagnostics: HostRuntimeDiagnostics): boolean {
  return diagnostics.store.state === "unknown" || diagnostics.store.integrity === "unknown";
}

function ownerObservation(
  response: HostRuntimeControlResponse | undefined,
  diagnostics: HostRuntimeDiagnostics | undefined,
  managerActive: boolean,
  requireReadyDiagnostics: boolean,
) {
  const refusal = controlRefusal(response);
  if (refusal !== undefined) return refusal;
  if (requireReadyDiagnostics && response?.owner !== undefined && diagnostics === undefined) {
    return "starting" as const;
  }
  if (
    diagnostics !== undefined &&
    (diagnostics.store.state !== "current" || diagnostics.store.integrity !== "ok")
  ) {
    return "degraded" as const;
  }
  if (response?.owner !== undefined) return "ready" as const;
  return managerActive ? ("starting" as const) : ("none" as const);
}

function diagnosticsMatchOwner(diagnostics: HostRuntimeDiagnostics, owner: unknown): boolean {
  return (
    typeof owner === "object" &&
    owner !== null &&
    "instanceId" in owner &&
    typeof owner.instanceId === "string" &&
    diagnostics.identity.instanceId === owner.instanceId
  );
}

async function followServerLogs(input: {
  readonly dependencies: ServerLifecycleDependencies;
  readonly policy: HostServicePolicy;
  readonly serviceManager: UserServiceManager;
  readonly control: HostLifecycleControl;
}): Promise<ServerLifecycleReport> {
  const { dependencies, policy, serviceManager, control } = input;
  const sleep =
    dependencies.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  let since = dependencies.logs?.since;
  let lastReport: ServerLifecycleReport | undefined;
  while (dependencies.signal?.aborted !== true) {
    const options = {
      ...dependencies.logs,
      follow: true as const,
      ...(since === undefined ? {} : { since }),
    };
    const logs = await readLogs(serviceManager, control, options);
    lastReport = await buildReport({
      policy,
      serviceManager,
      control,
      logs,
      allowUnavailableManager: true,
    });
    if (logs.entries.length > 0) writeReport(lastReport, dependencies.stdout);
    if (logs.nextSince !== undefined) since = logs.nextSince;
    if (dependencies.signal?.aborted) break;
    await sleep(250);
  }
  if (lastReport !== undefined) return lastReport;
  const logs = await readLogs(serviceManager, control, {
    ...dependencies.logs,
    follow: true,
  });
  const report = await buildReport({
    policy,
    serviceManager,
    control,
    logs,
    allowUnavailableManager: true,
  });
  return writeReport(report, dependencies.stdout);
}

function diagnosticsFromOwner(owner: unknown): HostRuntimeDiagnostics | undefined {
  if (typeof owner !== "object" || owner === null || Array.isArray(owner)) return undefined;
  const value = owner as Record<string, unknown>;
  if (
    typeof value.hostId !== "string" ||
    typeof value.instanceId !== "string" ||
    typeof value.endpoint !== "string" ||
    typeof value.serviceMode !== "string" ||
    typeof value.serverVersion !== "string" ||
    typeof value.wireVersion !== "string"
  ) {
    return undefined;
  }
  return {
    identity: {
      hostId: value.hostId,
      instanceId: value.instanceId,
      endpoint: value.endpoint,
      serviceMode: value.serviceMode,
    },
    version: { server: value.serverVersion, wire: value.wireVersion },
    store: { state: "unknown", integrity: "unknown" },
    replay: { journalHead: 0, projections: 0 },
    clients: { connected: 0 },
    capabilities: [],
    work: { active: 0, attentionRequired: false },
    uptimeSeconds: 0,
  };
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

function defaultPolicyStore(paths: HostRuntimePaths | undefined): HostServicePolicyStore {
  if (paths === undefined)
    throw new ServiceManagerError("manager-failed", "Host runtime paths are required.");
  return new ServicePolicyStore({ path: paths.servicePolicyPath });
}

function defaultServiceManager(paths: HostRuntimePaths | undefined): UserServiceManager {
  if (paths === undefined)
    throw new ServiceManagerError("manager-failed", "Host runtime paths are required.");
  return createUserServiceManager({ paths, uid: paths.uid, runtimeEnvironment: process.env });
}

function defaultControl(paths: HostRuntimePaths | undefined): HostLifecycleControl {
  if (paths === undefined)
    throw new ServiceManagerError("manager-failed", "Host runtime paths are required.");
  return createLocalHostLifecycleControl(paths);
}

function writeReport(
  report: ServerLifecycleReport,
  stdout: { write: (chunk: string) => unknown } | undefined,
): ServerLifecycleReport {
  stdout?.write(formatServerLifecycleReport(report));
  return report;
}

export function formatServerLifecycleReport(report: ServerLifecycleReport): string {
  if (report.logs !== undefined) {
    return `${report.logs.entries.map((entry) => `${entry.timestamp} ${entry.level} ${entry.event}: ${entry.message}`).join("\n")}\n`;
  }
  const lines = [
    `Octant server service: ${report.state}`,
    `Policy: ${report.policy.enabled ? "enabled" : "disabled"}`,
    `Manager: ${report.manager.kind} (${report.manager.active ? "active" : "inactive"})`,
    report.message,
  ];
  if (report.diagnostics !== undefined) {
    lines.push(`Host: ${report.diagnostics.identity.hostId}`);
    lines.push(`Instance: ${report.diagnostics.identity.instanceId}`);
    lines.push(`Version: ${report.diagnostics.version.server}`);
    lines.push(
      `Store: ${report.diagnostics.store.state} (integrity ${report.diagnostics.store.integrity})`,
    );
    lines.push(
      `Replay: journal=${report.diagnostics.replay.journalHead} projections=${report.diagnostics.replay.projections}`,
    );
    lines.push(`Clients: ${report.diagnostics.clients.connected}`);
    lines.push(`Capabilities: ${report.diagnostics.capabilities.join(", ") || "none"}`);
    lines.push(
      `Active work: ${report.diagnostics.work.active} (attention=${report.diagnostics.work.attentionRequired})`,
    );
    lines.push(`Service mode: ${report.diagnostics.identity.serviceMode}`);
    lines.push(`Endpoint: ${report.diagnostics.identity.endpoint}`);
    lines.push(`Wire version: ${report.diagnostics.version.wire}`);
    lines.push(
      `Uptime: ${report.diagnostics.uptimeSeconds === undefined ? "unknown" : `${report.diagnostics.uptimeSeconds}s`}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function messageFor(state: HostServiceStateName): string {
  return {
    disabled: "Automatic startup is disabled; foreground `server run` remains available.",
    stopped: "The per-user service is stopped.",
    starting: "The per-user service is starting.",
    ready: "The authenticated owner is ready.",
    degraded: "The owner is running but requires attention.",
    "crash-loop": "The service is restarting repeatedly and requires attention.",
    incompatible: "The owner is incompatible with this CLI.",
    unauthorized: "The local owner authority is unavailable or unauthorized.",
    "manager-unavailable":
      "The per-user service manager is unavailable; foreground run remains available.",
  }[state];
}
