import { NativeSessionRuntimePool, type RetainedNativeRuntime } from "./nativeSessionRuntimePool";
import {
  decodeProviderObservedState,
  decodeProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
  type ProviderProcessState,
  type ProviderSlashCommand,
} from "@octant/contracts";
import type { ProviderFailure } from "@octant/contracts";
import type {
  ProviderActiveSessionHandle,
  ProviderRuntimeLifecyclePort,
} from "@octant/provider-sdk";
import { Effect } from "effect";
import type { CompatibleProtocol } from "./openAiProtocolSelection";
import {
  persistProcessReceipt,
  reconcileProcessReceipts,
  type OwnedProcessReceiptHandle,
} from "../process/nodeOwnedProcessReceipt";

export interface ProviderRuntimeResource<T> {
  readonly value: T;
  /** PID of the owned provider process, kept outside the consumer-facing value. */
  readonly pid?: number;
  /** Receipt persisted at spawn time, before provider startup/readiness completes. */
  readonly receipt?: OwnedProcessReceiptHandle;
  readonly close: () => Promise<void>;
  readonly exited?: Promise<void>;
}

export interface ProviderProcessStarted {
  readonly pid: number;
  readonly exited: Promise<void>;
}

export type ProviderProcessStartedListener = (
  process: ProviderProcessStarted,
) => Promise<OwnedProcessReceiptHandle>;

export interface ProviderRuntimeRegistryOptions {
  readonly receiptDirectory?: string;
  readonly processIdentity?: (pid: number) => Promise<string | undefined>;
  readonly processGroupExists?: (pid: number) => Promise<boolean> | boolean;
  readonly killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
  readonly shutdownTimeoutMs?: number;
  readonly observeAcquireMs?: (durationMs: number, kind: "started" | "reused") => void;
}

export interface ProviderRuntimeAcquireOptions<T> {
  readonly idleMs: number;
  /**
   * Separates processes on one instance that carry different authority, such
   * as one root under one posture. Without it the instance has one runtime.
   * A leased runtime's own exit is its holder's to observe: it does not end
   * the instance's other runtimes or clear what the instance was observed to be.
   */
  readonly lease?: string;
  readonly start: (
    onProcessStarted?: ProviderProcessStartedListener,
  ) => Promise<ProviderRuntimeResource<T>>;
}

/**
 * The registry as a provider driver holds it. The Verify tools record is the
 * host's: a driver that could write it would admit Octant's tools for a model
 * no person verified, so the record's writer is left out. Active-session
 * lifecycle reporting goes through the public `ProviderRuntimeLifecyclePort`
 * from `@octant/provider-sdk`, so host-internal lifecycle accounting methods
 * are left out too.
 */
export type ProviderDriverRuntimeRegistry = Omit<
  ProviderRuntimeRegistry,
  "setVerifiedToolModels" | "beginActiveSession" | "setObservedProcessState"
>;

/**
 * Adapts the host's runtime registry to the public, provider-neutral
 * {@link ProviderRuntimeLifecyclePort} so provider drivers report active
 * session lifecycle through `@octant/provider-sdk` without holding direct
 * access to host-internal registry accounting.
 */
export function createProviderRuntimeLifecyclePort(
  registry: ProviderRuntimeRegistry,
): ProviderRuntimeLifecyclePort {
  return {
    beginActiveSession: (instanceId) => registry.beginActiveSession(instanceId),
  };
}

export function trackProviderProcess<
  T extends { readonly pid: number; readonly exited: Promise<void> },
>(
  registry: ProviderDriverRuntimeRegistry,
  instanceId: ProviderInstanceId,
  process: T,
): Effect.Effect<T, ProviderFailure> {
  if (typeof (registry as Partial<ProviderDriverRuntimeRegistry>).trackProcess !== "function") {
    return Effect.succeed(process);
  }
  return Effect.tryPromise({
    try: async () => {
      await registry.trackProcess(instanceId, process);
      return process;
    },
    catch: () => ({
      category: "unavailable" as const,
      message: "Provider process receipt is unavailable.",
    }),
  });
}

interface RuntimeEntry<T = unknown> {
  readonly instanceId: ProviderInstanceId;
  readonly key: string;
  readonly lease: string | undefined;
  readonly resource: Promise<ProviderRuntimeResource<T>>;
  refs: number;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Release order, so the lease idle longest is the first one closed. */
  idleSince?: number;
  closing?: Promise<void>;
}

/**
 * Idle leased runtimes kept per instance. A Codex lease measured about 100 MB
 * resident (launcher and app-server) on macOS 27, so an instance whose threads
 * span many roots keeps the most recently used few warm for the next turn and
 * closes the rest rather than holding one process per root until each idles out.
 */
const IDLE_LEASES_PER_INSTANCE = 3;

function runtimeKey(instanceId: ProviderInstanceId, lease: string | undefined): string {
  return lease === undefined ? String(instanceId) : `${String(instanceId)}\u0000${lease}`;
}

export class ProviderRuntimeInvalidationRejected extends Error {
  override readonly name = "ProviderRuntimeInvalidationRejected";
}

export class ProviderExecutableUpdateRejected extends Error {
  override readonly name = "ProviderExecutableUpdateRejected";
}

/** The category of what needs a look on this host; see `attentionReason`. */
export type HostAttentionReason = "provider-not-ready" | "provider-stopped";

function isNonFailureReadiness(readiness: ProviderObservedState["readiness"]): boolean {
  return readiness === "ready" || readiness === "degraded" || readiness === "checking";
}

const MAX_OBSERVED_PROJECT_COMMANDS_PER_INSTANCE = 64;
const MAX_KNOWN_COMMANDS_PER_INSTANCE = 512;

export class ProviderRuntimeRegistry {
  readonly #receiptDirectory: string | undefined;
  readonly #processIdentity: ((pid: number) => Promise<string | undefined>) | undefined;
  readonly #processGroupExists: (pid: number) => Promise<boolean> | boolean;
  readonly #killProcessGroup: ((pid: number, signal: NodeJS.Signals) => void) | undefined;
  readonly #shutdownTimeoutMs: number;
  readonly #observeAcquireMs:
    | ((durationMs: number, kind: "started" | "reused") => void)
    | undefined;
  readonly #observedByInstance = new Map<ProviderInstanceId, ProviderObservedState>();
  readonly #observedProjectCommandsByInstance = new Map<
    ProviderInstanceId,
    Map<string, ReadonlyArray<ProviderSlashCommand>>
  >();
  readonly #knownCommandsByInstance = new Map<
    ProviderInstanceId,
    Map<string, ProviderSlashCommand>
  >();
  readonly #verifiedToolModelsByInstance = new Map<
    ProviderInstanceId,
    ReadonlyArray<ProviderModelId>
  >();
  readonly #activeSessionsByInstance = new Map<ProviderInstanceId, number>();
  readonly #lifecycleSessionsByInstance = new Map<ProviderInstanceId, number>();
  readonly #stoppedSessionsByInstance = new Map<ProviderInstanceId, number>();
  readonly #compatibleProtocols = new Map<ProviderInstanceId, CompatibleProtocol>();
  readonly #runtimes = new Map<string, RuntimeEntry>();
  #idleSequence = 0;
  readonly #idleNativeSessions = new NativeSessionRuntimePool();
  #closed = false;
  readonly #nativeSessionShutdown = new Map<symbol, () => Promise<void>>();
  readonly #nativeSessions = new Map<ProviderInstanceId, Map<string, symbol>>();
  readonly #invalidationListeners = new Map<ProviderInstanceId, Set<() => void>>();
  readonly #updatingByExecutable = new Map<string, ReadonlySet<string>>();
  readonly #executableByInstance = new Map<string, string>();
  readonly #busyMessageByExecutable = new Map<string, string>();

  constructor(options: ProviderRuntimeRegistryOptions = {}) {
    this.#receiptDirectory = options.receiptDirectory;
    this.#processIdentity = options.processIdentity;
    this.#processGroupExists = options.processGroupExists ?? defaultProcessGroupExists;
    this.#killProcessGroup = options.killProcessGroup;
    this.#shutdownTimeoutMs = options.shutdownTimeoutMs ?? 2_000;
    this.#observeAcquireMs = options.observeAcquireMs;
  }

  observedStates(): ReadonlyArray<ProviderObservedState> {
    return [...this.#observedByInstance.values()];
  }

  observedState(instanceId: ProviderInstanceId): ProviderObservedState | undefined {
    return this.#observedByInstance.get(instanceId);
  }

  /**
   * Replaces what the instance was last observed to be. The Verify tools
   * record is never taken from the value: drivers and probes write here, and a
   * driver that claimed a model verified would otherwise widen tool admission
   * for it. The host's own record is kept across the replacement instead.
   *
   * For instances whose active sessions are tracked through
   * {@link beginActiveSession}, a non-failure observation carrying
   * `processState: "stopped"` (such as a routine probe or turn summary) does
   * not clobber a live running process while every tracked session is healthy;
   * an explicit stop, a crashed session, or a failure readiness still records
   * `"stopped"` so `/health` raises `provider-stopped`.
   */
  setObservedState(value: unknown): ProviderObservedState {
    return this.#storeObservedState(decodeProviderObservedState(value), true);
  }

  /**
   * Updates only the instance's observed process state, leaving the rest of
   * its probe observation and verified tools intact. No-op when unobserved.
   */
  setObservedProcessState(
    instanceId: ProviderInstanceId,
    processState: ProviderProcessState,
  ): ProviderObservedState | undefined {
    const current = this.#observedByInstance.get(instanceId);
    if (current === undefined || current.processState === processState) return current;
    return this.#storeObservedState({ ...current, processState }, false);
  }

  /**
   * Records which models a host-run Verify tools proved, either just now or as
   * restored from the persisted catalog. Only the provider service and Chat's
   * restore after a restart call this. Without an observation to attach it to
   * nothing is recorded, so a record cannot outlive a cleared observation.
   */
  setVerifiedToolModels(
    instanceId: ProviderInstanceId,
    modelIds: ReadonlyArray<ProviderModelId>,
  ): ProviderObservedState | undefined {
    const current = this.#observedByInstance.get(instanceId);
    if (current === undefined) return undefined;
    this.#verifiedToolModelsByInstance.set(instanceId, [...modelIds]);
    return this.#storeObservedState(current, false);
  }

  /**
   * Replaces the provider's own slash commands on the instance's observation,
   * for an account-level update (probe or Chat session). Without an observation
   * nothing is recorded.
   */
  setObservedCommands(
    instanceId: ProviderInstanceId,
    commands: ReadonlyArray<ProviderSlashCommand>,
  ): ProviderObservedState | undefined {
    const current = this.#observedByInstance.get(instanceId);
    if (current === undefined) return undefined;
    const { commands: _previous, ...rest } = current;
    return this.#storeObservedState(commands.length === 0 ? rest : { ...rest, commands }, false);
  }

  /**
   * Records slash commands observed for one local Project root without
   * overwriting the account-wide command list seen by other Projects or Chat.
   */
  setObservedProjectCommands(
    instanceId: ProviderInstanceId,
    projectRoot: string,
    commands: ReadonlyArray<ProviderSlashCommand>,
  ): void {
    let byProject = this.#observedProjectCommandsByInstance.get(instanceId);
    if (byProject === undefined) {
      byProject = new Map();
      this.#observedProjectCommandsByInstance.set(instanceId, byProject);
    }
    byProject.delete(projectRoot);
    byProject.set(projectRoot, [...commands]);
    if (byProject.size > MAX_OBSERVED_PROJECT_COMMANDS_PER_INSTANCE) {
      const oldest = byProject.keys().next();
      if (!oldest.done) byProject.delete(oldest.value);
    }
    this.#rememberKnownCommands(instanceId, commands);
  }

  /**
   * Records slash commands seen during a live turn-time command lookup into
   * the instance's bounded refusal history without overwriting the active
   * account or Project listings.
   */
  rememberObservedCommands(
    instanceId: ProviderInstanceId,
    commands: ReadonlyArray<ProviderSlashCommand>,
  ): void {
    this.#rememberKnownCommands(instanceId, commands);
  }

  observedProjectCommands(
    instanceId: ProviderInstanceId,
    projectRoot: string,
  ): ReadonlyArray<ProviderSlashCommand> | undefined {
    return this.#observedProjectCommandsByInstance.get(instanceId)?.get(projectRoot);
  }

  observedCommands(
    instanceId: ProviderInstanceId,
  ): ReadonlyArray<ProviderSlashCommand> | undefined {
    return this.#observedByInstance.get(instanceId)?.commands;
  }

  /**
   * Union of account-level, active Project-scoped, and previously advertised
   * commands for this instance, used by runtimes (such as OpenCode) to refuse
   * removed or other-Project slash commands rather than sending them as text.
   */
  observedAllCommands(
    instanceId: ProviderInstanceId,
  ): ReadonlyArray<ProviderSlashCommand> | undefined {
    const account = this.#observedByInstance.get(instanceId)?.commands;
    const byProject = this.#observedProjectCommandsByInstance.get(instanceId);
    const known = this.#knownCommandsByInstance.get(instanceId);
    if (
      account === undefined &&
      (byProject === undefined || byProject.size === 0) &&
      (known === undefined || known.size === 0)
    ) {
      return undefined;
    }
    const merged = new Map<string, ProviderSlashCommand>();
    for (const command of account ?? []) merged.set(command.name.toLowerCase(), command);
    if (byProject !== undefined) {
      for (const list of byProject.values()) {
        for (const command of list) {
          const key = command.name.toLowerCase();
          if (!merged.has(key)) merged.set(key, command);
        }
      }
    }
    if (known !== undefined) {
      for (const [key, command] of known) {
        if (!merged.has(key)) merged.set(key, command);
      }
    }
    return [...merged.values()];
  }

  clearObservedState(instanceId: ProviderInstanceId): void {
    this.#observedByInstance.delete(instanceId);
    this.#observedProjectCommandsByInstance.delete(instanceId);
    this.#knownCommandsByInstance.delete(instanceId);
    this.#verifiedToolModelsByInstance.delete(instanceId);
  }

  #rememberKnownCommands(
    instanceId: ProviderInstanceId,
    commands: ReadonlyArray<ProviderSlashCommand> | undefined,
  ): void {
    if (commands === undefined || commands.length === 0) return;
    let known = this.#knownCommandsByInstance.get(instanceId);
    if (known === undefined) {
      known = new Map();
      this.#knownCommandsByInstance.set(instanceId, known);
    }
    for (const command of commands) {
      const key = command.name.toLowerCase();
      known.delete(key);
      known.set(key, command);
      if (known.size > MAX_KNOWN_COMMANDS_PER_INSTANCE) {
        const oldest = known.keys().next();
        if (!oldest.done) known.delete(oldest.value);
      }
    }
  }

  #storeObservedState(
    value: ProviderObservedState,
    preserveRunningLifecycleProcess: boolean,
  ): ProviderObservedState {
    const { verifiedToolModelIds: _notTheHostRecord, ...observed } = value;
    const current = this.#observedByInstance.get(observed.instanceId);
    const preserveRunning =
      preserveRunningLifecycleProcess &&
      observed.processState === "stopped" &&
      this.#lifecycleSessionCount(observed.instanceId) > 0 &&
      this.#stoppedSessionCount(observed.instanceId) === 0 &&
      (current === undefined || current.processState === "running") &&
      isNonFailureReadiness(observed.readiness);
    const effective = preserveRunning
      ? { ...observed, processState: "running" as const }
      : observed;
    const verified = this.#verifiedToolModelsByInstance.get(effective.instanceId);
    const stored: ProviderObservedState =
      verified === undefined ? effective : { ...effective, verifiedToolModelIds: verified };
    this.#observedByInstance.set(stored.instanceId, stored);
    this.#rememberKnownCommands(stored.instanceId, stored.commands);
    return stored;
  }

  compatibleProtocol(instanceId: ProviderInstanceId): CompatibleProtocol | undefined {
    return this.#compatibleProtocols.get(instanceId);
  }

  setCompatibleProtocol(instanceId: ProviderInstanceId, protocol: CompatibleProtocol): void {
    this.#compatibleProtocols.set(instanceId, protocol);
  }

  clearCompatibleProtocol(instanceId: ProviderInstanceId): void {
    this.#compatibleProtocols.delete(instanceId);
  }

  activeSessionCount(instanceId: ProviderInstanceId): number {
    return this.#activeSessionsByInstance.get(instanceId) ?? 0;
  }

  activeSessionTotal(): number {
    let total = 0;
    for (const count of this.#activeSessionsByInstance.values()) total += count;
    return total;
  }

  attentionRequired(): boolean {
    return this.attentionReason() !== undefined;
  }

  /**
   * Why the host needs a look, as a category and never a name: `/health`
   * answers without authentication. A stopped process under live sessions is
   * the more urgent of the two, so it wins. A provider whose check is still
   * running is not a problem yet: counted, it raised the menu-bar mark on
   * every start and after every Check connection.
   */
  attentionReason(): HostAttentionReason | undefined {
    let reason: HostAttentionReason | undefined;
    for (const observed of this.#observedByInstance.values()) {
      if (this.activeSessionCount(observed.instanceId) > 0 && observed.processState !== "running") {
        return "provider-stopped";
      }
      if (observed.readiness !== "ready" && observed.readiness !== "checking") {
        reason = "provider-not-ready";
      }
    }
    return reason;
  }

  setActiveSessionCount(instanceId: ProviderInstanceId, count: number): void {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error("Provider active session count must be a non-negative integer.");
    }
    if (count > 0 && this.executableUpdateInProgress(instanceId)) {
      throw new ProviderExecutableUpdateRejected(this.#executableUpdateBusyMessage(instanceId));
    }
    if (count === 0) {
      this.#activeSessionsByInstance.delete(instanceId);
      this.#lifecycleSessionsByInstance.delete(instanceId);
      this.#stoppedSessionsByInstance.delete(instanceId);
    } else {
      this.#activeSessionsByInstance.set(instanceId, count);
    }
  }

  /**
   * Accounts for one active session backed by its own subprocess or managed
   * transport. While any active session on the instance has stopped
   * unexpectedly, the instance stays `"stopped"` so `/health` raises
   * `provider-stopped`; once the last stopped session ends, healthy survivors
   * restore `"running"` instead of staying stuck in `provider-stopped` for
   * their remaining lifetime.
   */
  beginActiveSession(instanceId: ProviderInstanceId): ProviderActiveSessionHandle {
    const nextCount = this.activeSessionCount(instanceId) + 1;
    this.setActiveSessionCount(instanceId, nextCount);
    this.#lifecycleSessionsByInstance.set(instanceId, this.#lifecycleSessionCount(instanceId) + 1);
    if (this.#stoppedSessionCount(instanceId) === 0) {
      this.setObservedProcessState(instanceId, "running");
    }
    let stopped = false;
    let ended = false;
    return {
      markProcessStopped: () => {
        if (ended || stopped) return;
        stopped = true;
        this.#stoppedSessionsByInstance.set(instanceId, this.#stoppedSessionCount(instanceId) + 1);
        this.setObservedProcessState(instanceId, "stopped");
      },
      end: () => {
        if (ended) return;
        ended = true;
        const wasStopped = stopped;
        if (wasStopped) {
          const remainingStopped = Math.max(0, this.#stoppedSessionCount(instanceId) - 1);
          if (remainingStopped === 0) this.#stoppedSessionsByInstance.delete(instanceId);
          else this.#stoppedSessionsByInstance.set(instanceId, remainingStopped);
        }
        const remainingLifecycle = Math.max(0, this.#lifecycleSessionCount(instanceId) - 1);
        if (remainingLifecycle === 0) this.#lifecycleSessionsByInstance.delete(instanceId);
        else this.#lifecycleSessionsByInstance.set(instanceId, remainingLifecycle);
        const remainingActive = Math.max(0, this.activeSessionCount(instanceId) - 1);
        this.setActiveSessionCount(instanceId, remainingActive);
        if (remainingActive === 0) {
          this.setObservedProcessState(instanceId, "stopped");
        } else if (wasStopped && this.#stoppedSessionCount(instanceId) === 0) {
          const current = this.#observedByInstance.get(instanceId);
          if (current !== undefined && isNonFailureReadiness(current.readiness)) {
            this.setObservedProcessState(instanceId, "running");
          }
        }
      },
    };
  }

  #lifecycleSessionCount(instanceId: ProviderInstanceId): number {
    return this.#lifecycleSessionsByInstance.get(instanceId) ?? 0;
  }

  #stoppedSessionCount(instanceId: ProviderInstanceId): number {
    return this.#stoppedSessionsByInstance.get(instanceId) ?? 0;
  }

  hasIdleNativeSession<T>(
    instanceId: ProviderInstanceId,
    identity: string,
    matches: (idle: T) => boolean,
  ) {
    return (
      !this.executableUpdateInProgress(instanceId) &&
      this.#idleNativeSessions.has(instanceId, identity, matches)
    );
  }

  takeNativeSessionRuntime<T>(
    instanceId: ProviderInstanceId,
    identity: string,
    compatibility: string | ((idle: T) => boolean),
  ): Promise<RetainedNativeRuntime<T> | undefined> {
    if (this.executableUpdateInProgress(instanceId)) return Promise.resolve(undefined);
    return this.#idleNativeSessions.take(instanceId, identity, compatibility);
  }

  retainNativeSessionRuntime<T>(
    instanceId: ProviderInstanceId,
    identity: string,
    resource: RetainedNativeRuntime<T>,
  ): Promise<void> {
    return this.#idleNativeSessions.retain(instanceId, identity, resource);
  }

  #hasLeasedNativeSession(instanceId: ProviderInstanceId): boolean {
    return [...(this.#nativeSessions.get(instanceId)?.keys() ?? [])].some(
      (identity) => !this.#idleNativeSessions.has(instanceId, identity),
    );
  }

  claimNativeSession(
    instanceId: ProviderInstanceId,
    nativeIdentity: string,
  ):
    | {
        readonly status: "claimed";
        readonly release: () => void;
        readonly onShutdown: (cleanup: () => Promise<void>) => void;
      }
    | { readonly status: "refused"; readonly failure: ProviderFailure } {
    if (this.#closed || this.executableUpdateInProgress(instanceId)) {
      return {
        status: "refused",
        failure: {
          category: "unavailable",
          message: this.#executableUpdateBusyMessage(instanceId),
        },
      };
    }
    const sessions = this.#nativeSessions.get(instanceId) ?? new Map<string, symbol>();
    if (sessions.has(nativeIdentity)) {
      return {
        status: "refused",
        failure: {
          category: "protocol",
          message: "The native session already has an active owner.",
        },
      };
    }
    const owner = Symbol();
    sessions.set(nativeIdentity, owner);
    this.#nativeSessions.set(instanceId, sessions);
    return {
      status: "claimed",
      onShutdown: (cleanup) => {
        if (sessions.get(nativeIdentity) === owner) this.#nativeSessionShutdown.set(owner, cleanup);
      },
      release: () => {
        if (sessions.get(nativeIdentity) !== owner) return;
        sessions.delete(nativeIdentity);
        this.#nativeSessionShutdown.delete(owner);
        if (sessions.size === 0 && this.#nativeSessions.get(instanceId) === sessions) {
          this.#nativeSessions.delete(instanceId);
        }
      },
    };
  }

  claimExecutableUpdate(
    executableKey: string,
    instanceIds: ReadonlyArray<ProviderInstanceId>,
    options?: {
      readonly activeSessionMessage?: string;
      readonly busyMessage?: string;
    },
  ): void {
    if (this.#updatingByExecutable.has(executableKey)) {
      throw new ProviderExecutableUpdateRejected(
        options?.busyMessage ?? "A CLI update is already running for this executable.",
      );
    }
    for (const instanceId of instanceIds) {
      if (this.activeSessionCount(instanceId) !== 0 || this.#hasLeasedNativeSession(instanceId)) {
        throw new ProviderRuntimeInvalidationRejected(
          options?.activeSessionMessage ??
            "Stop active sessions before updating this provider CLI.",
        );
      }
    }
    const claimed = new Set(instanceIds.map((instanceId) => String(instanceId)));
    this.#updatingByExecutable.set(executableKey, claimed);
    if (options?.busyMessage !== undefined) {
      this.#busyMessageByExecutable.set(executableKey, options.busyMessage);
    }
    for (const instanceId of claimed) this.#executableByInstance.set(instanceId, executableKey);
  }

  releaseExecutableUpdate(executableKey: string): void {
    const claimed = this.#updatingByExecutable.get(executableKey);
    this.#updatingByExecutable.delete(executableKey);
    this.#busyMessageByExecutable.delete(executableKey);
    if (claimed === undefined) return;
    for (const instanceId of claimed) {
      if (this.#executableByInstance.get(instanceId) === executableKey) {
        this.#executableByInstance.delete(instanceId);
      }
    }
  }

  executableUpdateInProgress(instanceId: ProviderInstanceId): boolean {
    return this.#executableByInstance.has(String(instanceId));
  }

  #executableUpdateBusyMessage(instanceId: ProviderInstanceId): string {
    const key = this.#executableByInstance.get(String(instanceId));
    return (
      (key === undefined ? undefined : this.#busyMessageByExecutable.get(key)) ??
      "Stop the CLI update before starting a session."
    );
  }

  acquireRuntime<T>(
    instanceId: ProviderInstanceId,
    options: ProviderRuntimeAcquireOptions<T>,
  ): Effect.Effect<T, ProviderFailure, import("effect").Scope.Scope> {
    let acquired: RuntimeEntry<T> | undefined;
    const acquire = Effect.tryPromise({
      try: async () => {
        if (this.#closed) {
          throw {
            category: "unavailable",
            message: "Provider runtime registry is closed.",
          } satisfies ProviderFailure;
        }
        if (this.executableUpdateInProgress(instanceId)) {
          throw {
            category: "unavailable",
            message: this.#executableUpdateBusyMessage(instanceId),
          } satisfies ProviderFailure;
        }
        const startedAt = performance.now();
        let createdRuntimeEntry = false;
        const key = runtimeKey(instanceId, options.lease);
        let entry = this.#runtimes.get(key) as RuntimeEntry<T> | undefined;
        if (entry === undefined) {
          createdRuntimeEntry = true;
          entry = {
            instanceId,
            key,
            lease: options.lease,
            refs: 0,
            resource: options
              .start((process) => this.trackProcess(instanceId, process))
              .then((resource) => this.#trackResource(instanceId, resource)),
            idleTimer: undefined,
          };
          const created = entry;
          this.#runtimes.set(key, created as RuntimeEntry);
          void created.resource.then(
            (resource) => {
              if (this.#closed) {
                void this.#closeEntry(created).catch(() => undefined);
                return;
              }
              if (resource.exited !== undefined) {
                void resource.exited.then(
                  () => this.#invalidateUnexpectedExit(created),
                  () => this.#invalidateUnexpectedExit(created),
                );
              }
            },
            () => {
              if (this.#runtimes.get(key) === created) this.#runtimes.delete(key);
            },
          );
        }
        if (entry.idleTimer !== undefined) {
          clearTimeout(entry.idleTimer);
          entry.idleTimer = undefined;
        }
        delete entry.idleSince;
        entry.refs += 1;
        acquired = entry;
        const value = (await entry.resource).value;
        if (this.#closed) {
          entry.refs = Math.max(0, entry.refs - 1);
          acquired = undefined;
          await this.#closeEntry(entry).catch(() => undefined);
          throw {
            category: "unavailable",
            message: "Provider runtime registry is closed.",
          } satisfies ProviderFailure;
        }
        try {
          this.#observeAcquireMs?.(
            performance.now() - startedAt,
            createdRuntimeEntry ? "started" : "reused",
          );
        } catch {
          // Operational observations must not change a successful acquire.
        }
        return value;
      },
      catch: (error): ProviderFailure => {
        try {
          return decodeProviderFailure(error);
        } catch {
          return { category: "unavailable", message: "Provider runtime is unavailable." };
        }
      },
    });

    return Effect.acquireRelease(acquire, () =>
      Effect.promise(async () => {
        const entry = acquired;
        if (entry === undefined || entry.refs === 0) return;
        entry.refs -= 1;
        if (entry.refs !== 0 || this.#runtimes.get(entry.key) !== entry) return;
        if (this.#closed || options.idleMs === 0) await this.#closeEntry(entry);
        else {
          entry.idleSince = ++this.#idleSequence;
          entry.idleTimer = setTimeout(() => {
            // Idle cleanup is recoverable through the persisted process receipt.
            // Observe a failed close so it cannot become an unhandled rejection
            // or surface as a native main-process dialog.
            void this.#closeEntry(entry).catch(() => undefined);
          }, options.idleMs);
          entry.idleTimer.unref?.();
          if (entry.lease !== undefined) this.#closeIdleLeasesBeyondLimit(instanceId);
        }
      }),
    );
  }

  onRuntimeInvalidated(instanceId: ProviderInstanceId, listener: () => void): () => void {
    let listeners = this.#invalidationListeners.get(instanceId);
    if (listeners === undefined) {
      listeners = new Set();
      this.#invalidationListeners.set(instanceId, listeners);
    }
    listeners.add(listener);
    return () => listeners?.delete(listener);
  }

  /**
   * Closes one leased runtime now when nothing holds it, instead of after its
   * idle delay. A runtime a connection still holds is left running, so no
   * other session loses its process.
   */
  async closeIdleLease(
    instanceId: ProviderInstanceId,
    lease: string,
  ): Promise<"closed" | "held" | "absent"> {
    const entry = this.#runtimes.get(runtimeKey(instanceId, lease));
    if (entry === undefined) return "absent";
    if (entry.refs !== 0) return "held";
    await this.#closeEntry(entry);
    return "closed";
  }

  /**
   * Closes every leased runtime of this instance that nothing holds and whose
   * lease the caller's test picks. A lease a connection still holds is left
   * running, as in {@link closeIdleLease}.
   */
  async closeIdleLeasesWhere(
    instanceId: ProviderInstanceId,
    picks: (lease: string) => boolean,
  ): Promise<void> {
    const idle = this.#entriesOf(instanceId).filter(
      (entry) => entry.lease !== undefined && entry.refs === 0 && picks(entry.lease),
    );
    await Promise.all(idle.map((entry) => this.#closeEntry(entry)));
  }

  hasRuntime(instanceId: ProviderInstanceId): boolean {
    return this.#entriesOf(instanceId).length > 0;
  }

  #entriesOf(instanceId: ProviderInstanceId): ReadonlyArray<RuntimeEntry> {
    return [...this.#runtimes.values()].filter(
      (entry) => String(entry.instanceId) === String(instanceId),
    );
  }

  #closeIdleLeasesBeyondLimit(instanceId: ProviderInstanceId): void {
    const idle = this.#entriesOf(instanceId)
      .filter(
        (entry) => entry.lease !== undefined && entry.refs === 0 && entry.idleSince !== undefined,
      )
      .sort((left, right) => (right.idleSince ?? 0) - (left.idleSince ?? 0));
    for (const entry of idle.slice(IDLE_LEASES_PER_INSTANCE)) {
      void this.#closeEntry(entry).catch(() => undefined);
    }
  }

  async invalidateRuntime(instanceId: ProviderInstanceId): Promise<void> {
    if (this.activeSessionCount(instanceId) !== 0 || this.#hasLeasedNativeSession(instanceId)) {
      throw new ProviderRuntimeInvalidationRejected(
        "Stop active sessions before changing this provider runtime.",
      );
    }
    try {
      await Promise.all(this.#entriesOf(instanceId).map((entry) => this.#closeEntry(entry)));
      await this.#idleNativeSessions.invalidate(instanceId);
    } finally {
      this.clearObservedState(instanceId);
      this.clearCompatibleProtocol(instanceId);
      for (const listener of this.#invalidationListeners.get(instanceId) ?? []) listener();
    }
  }

  /**
   * Stops what is only waiting: runtimes whose last lease ended and which sit
   * on their idle timer, and sessions parked for reuse. A runtime a turn still
   * holds is never touched. The next turn starts a stopped one again, so the
   * cost of relief is a slower first reply, never a lost one.
   */
  async releaseIdle(): Promise<{
    readonly idleRuntimesStopped: number;
    readonly idleSessionsReleased: number;
  }> {
    const idle = [...this.#runtimes.values()].filter(
      (entry) => entry.refs === 0 && entry.closing === undefined,
    );
    const [closed, idleSessionsReleased] = await Promise.all([
      Promise.allSettled(idle.map((entry) => this.#closeEntry(entry))),
      this.#idleNativeSessions.releaseAll(),
    ]);
    return {
      idleRuntimesStopped: closed.filter((result) => result.status === "fulfilled").length,
      idleSessionsReleased,
    };
  }

  async closeAll(): Promise<void> {
    this.#closed = true;
    const results = await Promise.allSettled([
      this.#idleNativeSessions.close(),
      ...[...this.#nativeSessionShutdown.values()].map((cleanup) =>
        Promise.resolve().then(cleanup),
      ),
      ...[...this.#runtimes.values()].map((entry) => this.#closeEntry(entry)),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }

  async reconcile(): Promise<void> {
    await reconcileProcessReceipts({
      supervisor: "provider",
      ...(this.#receiptDirectory === undefined ? {} : { receiptDirectory: this.#receiptDirectory }),
      ...(this.#processIdentity === undefined ? {} : { processIdentity: this.#processIdentity }),
      processGroupExists: this.#processGroupExists,
      ...(this.#killProcessGroup === undefined ? {} : { killProcessGroup: this.#killProcessGroup }),
      shutdownTimeoutMs: this.#shutdownTimeoutMs,
    });
  }

  /**
   * Persist a receipt for a provider process that is managed directly by a
   * provider driver rather than through acquireRuntime. The receipt is removed
   * only after the process reports that it exited and its detached process
   * group is confirmed gone; an uncertain shutdown stays recoverable on the
   * next server start.
   */
  async trackProcess(
    instanceId: string,
    process: { readonly pid: number; readonly exited: Promise<void> },
  ): Promise<OwnedProcessReceiptHandle> {
    if (!Number.isSafeInteger(process.pid) || process.pid < 1) {
      return { ready: Promise.resolve(), remove: async () => undefined };
    }
    const receipt = await persistProcessReceipt(
      {
        supervisor: "provider",
        ...(this.#receiptDirectory === undefined
          ? {}
          : { receiptDirectory: this.#receiptDirectory }),
        ...(this.#processIdentity === undefined ? {} : { processIdentity: this.#processIdentity }),
      },
      String(instanceId),
      process.pid,
    );
    await receipt.ready;
    const removeWhenReleased = async () => {
      try {
        if (await this.#waitForProcessGroupExit(process.pid)) await receipt.remove();
      } catch {
        // Keep the receipt when group ownership cannot be confirmed. Startup
        // reconciliation can safely retry it after the provider scope closes.
      }
    };
    void process.exited.then(removeWhenReleased, removeWhenReleased);
    return receipt;
  }

  async #trackResource<T>(
    instanceId: ProviderInstanceId,
    resource: ProviderRuntimeResource<T>,
  ): Promise<ProviderRuntimeResource<T>> {
    const pid = resource.pid;
    if (!Number.isSafeInteger(pid) || (pid as number) < 1) {
      return resource;
    }
    let receipt = resource.receipt;
    try {
      receipt ??= await persistProcessReceipt(
        {
          supervisor: "provider",
          ...(this.#receiptDirectory === undefined
            ? {}
            : { receiptDirectory: this.#receiptDirectory }),
          ...(this.#processIdentity === undefined
            ? {}
            : { processIdentity: this.#processIdentity }),
        },
        String(instanceId),
        pid as number,
      );
      await receipt.ready;
    } catch (error) {
      await resource.close().catch(() => undefined);
      throw error;
    }
    return {
      ...resource,
      close: async () => {
        await resource.close();
        await receipt.remove();
      },
    };
  }

  async #closeEntry(entry: RuntimeEntry): Promise<void> {
    if (entry.closing !== undefined) return entry.closing;
    if (entry.idleTimer !== undefined) clearTimeout(entry.idleTimer);
    if (this.#runtimes.get(entry.key) === entry) this.#runtimes.delete(entry.key);
    entry.closing = entry.resource.then((resource) => resource.close());
    return entry.closing;
  }

  #invalidateUnexpectedExit(entry: RuntimeEntry): void {
    if (this.#runtimes.get(entry.key) !== entry || entry.closing !== undefined) return;
    this.#runtimes.delete(entry.key);
    if (entry.lease === undefined) {
      this.clearObservedState(entry.instanceId);
      this.clearCompatibleProtocol(entry.instanceId);
      for (const listener of this.#invalidationListeners.get(entry.instanceId) ?? []) listener();
    }
    void this.#closeEntry(entry).catch(() => undefined);
  }

  async #waitForProcessGroupExit(pid: number): Promise<boolean> {
    if (this.#receiptDirectory === undefined) return true;
    const deadline = Date.now() + this.#shutdownTimeoutMs;
    while (await this.#processGroupExists(pid)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
  }
}

function defaultProcessGroupExists(pid: number): boolean {
  try {
    process.kill(process.platform === "win32" ? pid : -Math.abs(pid), 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}
