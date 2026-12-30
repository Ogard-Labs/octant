import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { claudeSandboxToolchainReads } from "./providers/claudeSandboxToolchain";
import { linuxPinnedLaunchAvailable } from "./process/linuxPinnedLaunch";
import { linuxMediationProductionAvailable } from "./process/linuxMediationProduction";
import {
  resolveStrictPolicy,
  type StrictPreferences,
  type StrictDefaults,
} from "@octant/domain/strict-policy";
import type { ProviderExecutionPolicy } from "@octant/contracts";
import {
  macosSandboxScopeAvailable,
  macosSandboxScopeIdentity,
  revokeMacosSandboxScope,
} from "./process/macosSandboxScope";
import type { SandboxPolicyLaunchDetails } from "@octant/contracts/sandbox-policy";
import { admitSandboxPolicy, intersectSandboxPolicies } from "@octant/domain/sandbox-policy";
import {
  refusesFullAccessSandbox,
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_SANDBOX_OPERATION_REFUSAL,
  WINDOWS_STRICT_NETWORK_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  windowsStrictRuntimeRefusal,
} from "@octant/domain/guardrail-policy";
import { resolvePackagedWindowsConfineLauncher } from "./process/windowsConfinement";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import { isAcpProviderKind } from "./providers/acpProfiles";
import { ProviderDriverKind, ProjectId } from "@octant/contracts";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync, statSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Schema } from "effect";
import { decodeUtcTimestamp, type EventActor, type Project } from "@octant/contracts";
import {
  SANDBOX_POLICY_CHANGED,
  SANDBOX_POLICY_AGGREGATE_TYPE,
  SandboxPolicyChanged,
  decodeSandboxPolicy,
  decodeSandboxPolicySelection,
  decodeSandboxRestrictionsSnapshot,
  decodeSandboxRestrictionsResult,
  type SandboxRestrictionsScope,
  type SandboxPolicy,
  type SandboxPolicySelection,
  type SandboxRestrictionsCommand,
  type SandboxRestrictionsResult,
  type SandboxPolicyDenial,
} from "@octant/contracts/sandbox-policy";
import type { Journal } from "./persistence/journal";
import type { EventRegistry } from "./persistence/eventRegistry";
import { replayAggregateTypesInOrder } from "./persistence/journalHydration";
import { ConcurrencyConflict } from "./persistence/journalErrors";
import {
  sandboxPolicySummary,
  sandboxNetworkLimitsOn,
  type SandboxTurnRequest,
  type SandboxTurnAdmission,
  type SandboxTurnPolicy,
  type SandboxCommandState,
  type SandboxRestrictionsAuthority,
} from "./process/sandboxRuntimePolicy";

const defaultStrictPolicy: SandboxPolicy = decodeSandboxPolicy({
  schemaVersion: 1,
  revision: 0,
  filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
  network: "existing-policy",
  credentials: "existing-policy",
  hostServices: "existing-policy",
});
const aggregateId = "00000000-0000-4000-8000-0000000000e6";
const decodeChanged = Schema.decodeUnknownSync(SandboxPolicyChanged);
type StoredPolicy = typeof SandboxPolicyChanged.Type;
const keyOf = (scope: SandboxRestrictionsScope) =>
  scope.kind === "settings"
    ? `settings:${scope.mode}`
    : scope.kind === "project"
      ? `project:${scope.projectId}`
      : `session:${scope.threadId}`;
const refused = (
  reason: "stale-version" | "binding-changed" | "unavailable" | "not-grantable",
  message: string,
): SandboxRestrictionsResult =>
  decodeSandboxRestrictionsResult({
    kind: "sandbox-restrictions-refused",
    reason,
    message,
  });

export function registerSandboxRestrictionsEvents(registry: EventRegistry): EventRegistry {
  return registry.register(SANDBOX_POLICY_CHANGED, 1, SandboxPolicyChanged);
}

export interface SandboxRestrictionsDependencies {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly hostId: string;
  readonly actor: EventActor;
  readonly project: (id: string) => Project | undefined;
  readonly thread: (id: string) =>
    | {
        readonly projectId: string;
        readonly mode: FolderBoundRoute;
      }
    | undefined;
  readonly strictPreferences?: (scope: SandboxRestrictionsScope) => {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly thread?: StrictPreferences;
    readonly project?: StrictDefaults;
    readonly settings?: StrictDefaults;
  };
  readonly enrollmentEnabled?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly dataDirectory?: string;
  readonly accessTimeMediationAvailable?: (authority: string | undefined) => boolean;
  readonly windowsConfinementAvailable?: () => boolean;
}

export class SandboxRestrictionsService implements SandboxRestrictionsAuthority {
  readonly #dependencies: SandboxRestrictionsDependencies;
  readonly #stored = new Map<string, StoredPolicy>();
  readonly #sessions = new Map<string, StoredPolicy>();
  readonly #turns = new Map<
    string,
    {
      readonly selection?: SandboxPolicySelection;
      readonly projectId: string;
      readonly mode: FolderBoundRoute;
      readonly policyScope: SandboxRestrictionsScope;
      readonly workflowExecutionPolicy?: ProviderExecutionPolicy;
      readonly strict?: boolean;
      readonly legacy?: boolean;
      readonly launches: SandboxPolicyLaunchDetails[];
      readonly nonce: string;
      readonly parentThreadId?: string;
      readonly identities?: ReadonlyArray<{
        readonly path: string;
        readonly identity: string;
      }>;
      ending: boolean;
      readonly cleanups: Map<string, () => Promise<void>>;
    }
  >();
  readonly #denials = new Map<string, SandboxPolicyDenial>();
  #version = 0;
  #journalVersion = 0;
  #cachedMachineIdentity: string | undefined;
  readonly #audit: Array<Readonly<Record<string, string | number>>> = [];

  constructor(dependencies: SandboxRestrictionsDependencies) {
    this.#dependencies = dependencies;
    for (const envelope of replayAggregateTypesInOrder(dependencies.journal, [
      SANDBOX_POLICY_AGGREGATE_TYPE,
    ])) {
      const record = decodeChanged(envelope.payload);
      if (record.scope.kind !== "session") this.#stored.set(keyOf(record.scope), record);
      this.#journalVersion = envelope.aggregateVersion;
      this.#version = Math.max(
        this.#version,
        envelope.aggregateVersion,
        record.policy?.revision ?? 0,
      );
    }
  }
  #identity(path: string): {
    readonly path: string;
    readonly identity: string;
  } {
    const canonical = realpathSync(path);
    const stat = statSync(canonical, { bigint: true });
    if (!stat.isDirectory() || canonical === "/")
      throw new Error("Select an existing folder below the filesystem root.");
    return { path: canonical, identity: `${stat.dev}:${stat.ino}` };
  }
  #machineIdentity(): string {
    if (this.#cachedMachineIdentity !== undefined) return this.#cachedMachineIdentity;
    const platform = this.#dependencies.platform ?? process.platform;
    const value =
      platform === "linux"
        ? readFileSync("/etc/machine-id", "utf8").trim()
        : platform === "darwin"
          ? readCachedDarwinHostUuid()
          : this.#dependencies.hostId;
    if (value.length === 0) throw new Error("This machine's sandbox identity is unavailable.");
    const identity = createHash("sha256")
      .update(`${this.#dependencies.hostId}:${value}`)
      .digest("hex");
    this.#cachedMachineIdentity = identity;
    return identity;
  }
  storageDirectory(): string | undefined {
    return this.#dependencies.dataDirectory;
  }
  #binding(scope: SandboxRestrictionsScope): string {
    const projectId =
      scope.kind === "project"
        ? String(scope.projectId)
        : scope.kind === "session"
          ? this.#dependencies.thread(scope.threadId)?.projectId
          : undefined;
    if (scope.kind !== "settings" && projectId === undefined)
      throw new Error("This thread is unavailable.");
    if (projectId === undefined) return this.#machineIdentity();
    const project = this.#dependencies.project(projectId);
    if (
      project === undefined ||
      project.type === THREAD_ROUTE.text ||
      project.lifecycle !== "active"
    )
      throw new Error("This Project is unavailable.");
    const root = this.#identity(project.binding.canonicalRoot);
    let remote = "";
    try {
      let gitDirectory = join(root.path, ".git");
      if (statSync(gitDirectory).isFile()) {
        const marker = readFileSync(gitDirectory, "utf8").trim();
        if (!marker.startsWith("gitdir: ")) throw new Error("Invalid checkout binding");
        gitDirectory = resolve(root.path, marker.slice(8));
        const common = join(gitDirectory, "commondir");
        try {
          gitDirectory = resolve(gitDirectory, readFileSync(common, "utf8").trim());
        } catch {
          /* Ordinary separate git directories have no common directory. */
        }
      }
      remote = readFileSync(join(gitDirectory, "config"), "utf8");
    } catch {
      /* A Work folder need not be a repository. */
    }
    return createHash("sha256")
      .update(
        JSON.stringify({
          host: this.#machineIdentity(),
          projectId,
          root,
          extraRoots: (project.extraFolders ?? []).map((folder) =>
            this.#identity(folder.canonicalRoot),
          ),
          revision: project.bindingHistory.at(-1)?.revisionId,
          remote,
        }),
      )
      .digest("hex");
  }
  #records(scope: SandboxRestrictionsScope): ReadonlyArray<StoredPolicy | undefined> {
    if (scope.kind === "settings") return [this.#stored.get(keyOf(scope))];
    const thread = scope.kind === "session" ? this.#dependencies.thread(scope.threadId) : undefined;
    const projectId = scope.kind === "project" ? String(scope.projectId) : thread?.projectId;
    const project = projectId === undefined ? undefined : this.#dependencies.project(projectId);
    const mode =
      thread?.mode ??
      (project?.type === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout);
    return [
      scope.kind === "session" ? this.#sessions.get(keyOf(scope)) : undefined,
      projectId === undefined ? undefined : this.#stored.get(`project:${projectId}`),
      this.#stored.get(`settings:${mode}`),
    ];
  }
  #effective(scope: SandboxRestrictionsScope): StoredPolicy | undefined {
    return this.#records(scope).find((record) => record?.policy !== undefined);
  }
  #activeRecord(scope: SandboxRestrictionsScope, legacy: boolean): StoredPolicy | undefined {
    return this.#records(scope).find(
      (record) => record?.policy !== undefined && (!legacy || record.requiresStrict !== true),
    );
  }
  #strictPolicy(scope: SandboxRestrictionsScope, executionPolicy?: ProviderExecutionPolicy) {
    const legacy = this.#records(scope).find(
      (record) => record?.policy !== undefined && record.requiresStrict !== true,
    );
    return resolveStrictPolicy({
      ...(this.#dependencies.strictPreferences?.(scope) ?? {
        executionPolicy: "approval-gated",
      }),
      ...(executionPolicy === undefined ? {} : { executionPolicy }),
      ...(legacy === undefined
        ? {}
        : {
            legacyPolicyScope: legacy.scope.kind === "session" ? "thread" : legacy.scope.kind,
          }),
    });
  }
  #validate(record: StoredPolicy): void {
    if (record.binding !== this.#binding(record.scope))
      throw new Error(
        "The Project or machine binding changed. Review and save the sandbox restrictions again.",
      );
    for (const root of record.roots) {
      const current = this.#identity(root.path);
      if (current.path !== root.path || current.identity !== root.identity)
        throw new Error(
          "An allowed folder changed identity. Review and save that folder grant again.",
        );
    }
  }
  #resolvedPolicy(
    scope: SandboxRestrictionsScope,
    projectId: string,
    parentThreadId?: string,
    executionPolicy?: ProviderExecutionPolicy,
  ) {
    const strictResolution = this.#strictPolicy(scope, executionPolicy);
    const parentTurn = parentThreadId === undefined ? undefined : this.#turns.get(parentThreadId);
    const strictEnabled = strictResolution.enabled || parentTurn?.strict === true;
    const legacyStrict =
      strictEnabled &&
      (parentTurn?.strict === true
        ? parentTurn.legacy === true && (!strictResolution.enabled || strictResolution.legacy)
        : strictResolution.legacy);
    const record =
      this.#activeRecord(scope, legacyStrict) ??
      this.#activeRecord(
        {
          kind: "project",
          projectId: Schema.decodeUnknownSync(ProjectId)(projectId),
        },
        legacyStrict,
      );
    const parentRecord =
      parentThreadId === undefined
        ? undefined
        : this.#effective({ kind: "session", threadId: parentThreadId });
    const parentPolicy =
      parentThreadId === undefined ? undefined : this.#turns.get(parentThreadId)?.selection?.policy;
    const selectedPolicy =
      parentPolicy === undefined
        ? (record?.policy ?? (strictEnabled && !legacyStrict ? defaultStrictPolicy : undefined))
        : record?.policy === undefined
          ? parentPolicy
          : intersectSandboxPolicies(parentPolicy, record.policy);
    return {
      strictEnabled,
      legacyStrict,
      record,
      parentRecord,
      selectedPolicy: strictEnabled ? selectedPolicy : undefined,
    };
  }
  snapshot(scope: SandboxRestrictionsScope) {
    const effective = this.#effective(scope);
    const strictPolicy = this.#strictPolicy(scope);
    const platform = this.#dependencies.platform ?? process.platform;
    const policy = effective?.policy;
    const windowsBackendReady =
      platform === "win32" &&
      this.#dependencies.dataDirectory !== undefined &&
      (this.#dependencies.windowsConfinementAvailable?.() ??
        resolvePackagedWindowsConfineLauncher() !== undefined);
    const backendReady =
      (platform === "linux" && linuxPinnedLaunchAvailable(this.#dependencies.dataDirectory)) ||
      (platform === "darwin" && macosSandboxScopeAvailable()) ||
      windowsBackendReady;
    const accessTimeReady =
      platform === "linux" &&
      (this.#dependencies.accessTimeMediationAvailable ?? linuxMediationProductionAvailable)(
        this.#dependencies.dataDirectory,
      );
    const threadId = scope.kind === "session" ? scope.threadId : undefined;
    const projectId =
      scope.kind === "project"
        ? String(scope.projectId)
        : threadId === undefined
          ? undefined
          : this.#dependencies.thread(threadId)?.projectId;
    const limitations = [
      ...(platform === "linux" && !backendReady
        ? [
            "Strict cannot start here yet. It needs the Linux launch helper that comes with Octant, a private place for its files, and a Linux kernel with openat2 and close_range.",
          ]
        : []),
      ...(platform === "darwin" && !backendReady
        ? [
            "New Strict protections need the helper that comes with the Octant app, and someone signed in at this Mac's screen. Choices made with the older sandbox still work.",
          ]
        : []),
      ...(platform === "win32"
        ? [
            ...(windowsBackendReady
              ? []
              : [
                  "Strict on Windows needs octant-windows-confine.exe, which comes with Octant, and a private place for its files.",
                ]),
            "Strict on Windows works only at Full access, with Codex installed as its own .exe file. Commands run in Codex's Windows sandbox, which needs an administrator's approval once. Other providers, lower access levels, programs started through a script, network limits that only a proxy enforces, and Octant's own tools are refused, and the refusal says which.",
          ]
        : []),
      ...(this.#dependencies.enrollmentEnabled === false
        ? ["New protections cannot be saved on this computer yet. Those saved before still apply."]
        : []),
      ...((platform === "linux" && !accessTimeReady) || platform === "darwin"
        ? [
            "A read-only folder cannot be on the same disk as a folder agents may write to. Octant refuses to start then, because a file there could be changed through a second name for it (a hard link).",
          ]
        : []),
      "Under Strict, Claude Code runs without its startup hooks, MCP servers, Project startup code, REPL, Workflow scripts and new worktrees, since they would run outside its sandbox. Its web tools are off too while the network is limited. Octant's own tools keep their own checks.",
      `Under Strict, commands Claude Code runs may also read these system folders: ${claudeSandboxToolchainReads(platform).join(", ")}. None of your own folders are among them, and commands still write only in the allowed folders.`,
      ...(accessTimeReady
        ? []
        : [
            "Protecting single files or folders inside a Project is not available on this computer.",
          ]),
      `A local service exception opens one address and port on this computer and nothing else, but does not limit what that service does. A saved credential command still asks you each time, for that program and account.${accessTimeReady ? " This computer also keeps credentials away from what agents run." : " Keeping every credential away from what agents run is not available here, but protected files stay protected."}`,
    ];
    try {
      if (effective !== undefined) this.#validate(effective);
    } catch (error) {
      limitations.unshift(
        error instanceof Error ? error.message : "The saved grant is unavailable.",
      );
    }
    const matching = [...this.#turns.entries()].filter(([id, turn]) =>
      scope.kind === "session"
        ? id === scope.threadId
        : scope.kind === "project"
          ? turn.projectId === String(scope.projectId)
          : turn.mode === scope.mode,
    );
    const first = matching[0]?.[1];
    const mixed =
      first !== undefined &&
      matching.some(
        ([, turn]) =>
          JSON.stringify([turn.strict, turn.legacy, turn.selection?.policy]) !==
          JSON.stringify([first.strict, first.legacy, first.selection?.policy]),
      );
    const held = mixed ? undefined : first;
    const requestedPolicy = this.#activeRecord(scope, strictPolicy.legacy)?.policy;
    const actualPolicy =
      held === undefined
        ? strictPolicy.enabled
          ? requestedPolicy
          : undefined
        : held.selection?.policy;
    const actualStrict = held?.strict ?? strictPolicy.enabled;
    const actualLegacy = held?.legacy ?? strictPolicy.legacy;
    const actualSummary = mixed
      ? "Running work uses different admitted policies. Saved changes apply to new runs."
      : !actualStrict
        ? "Strict is off. Saved protection settings are inactive."
        : actualLegacy
          ? "The previous sandbox choice remains active until you explicitly choose Strict."
          : actualPolicy === undefined
            ? "Strict restores the standard protection rules."
            : `Strict protections apply; some actions still require approval. Writes: Project + ${actualPolicy.filesystem.readWriteRoots.length} allowed folders. Read only: ${actualPolicy.filesystem.readOnlyRoots.length} folders. Network: ${actualPolicy.network === "existing-policy" ? "recorded Safe networks settings" : actualPolicy.network}.`;
    return decodeSandboxRestrictionsSnapshot({
      kind: "sandbox-restrictions",
      runtimeDetails: matching.flatMap(([, turn]) => turn.launches).slice(-16),
      enrollmentEnabled:
        backendReady && (this.#dependencies.enrollmentEnabled !== false || policy !== undefined),
      version: this.#version,
      scope,
      source: effective?.scope.kind ?? "legacy",
      ...(policy === undefined ? {} : { policy }),
      inherited: effective !== undefined && keyOf(scope) !== keyOf(effective.scope),
      running: matching.length > 0,
      strict: strictPolicy.enabled,
      legacyStrict: strictPolicy.legacy,
      strictSource: strictPolicy.source,
      ...(first !== undefined && matching.every(([, turn]) => turn.strict === first.strict)
        ? { activeStrict: first.strict ?? false }
        : {}),
      ...(first !== undefined && matching.every(([, turn]) => turn.legacy === first.legacy)
        ? { activeLegacyStrict: first.legacy ?? false }
        : {}),
      ...(held?.selection === undefined ? {} : { activePolicy: held.selection.policy }),
      pending: matching.some(([, turn]) => {
        const desired = this.#resolvedPolicy(
          turn.policyScope,
          turn.projectId,
          turn.parentThreadId,
          turn.workflowExecutionPolicy,
        );
        return (
          turn.strict !== desired.strictEnabled ||
          turn.legacy !== desired.legacyStrict ||
          JSON.stringify(turn.selection?.policy) !== JSON.stringify(desired.selectedPolicy)
        );
      }),
      summary: actualSummary,
      limitations,
      capabilities: {
        folders: backendReady,
        protectedPaths: accessTimeReady,
        isolatedCredentials: accessTimeReady,
        blockedHostServices: backendReady && platform !== "win32",
      },
      denials: [...this.#denials.values()].filter(
        (denial) =>
          !denial.dismissed &&
          (threadId !== undefined
            ? denial.threadId === threadId
            : projectId === undefined || String(denial.projectId) === projectId),
      ),
    });
  }
  change(
    command: SandboxRestrictionsCommand,
    actor: EventActor = this.#dependencies.actor,
  ): SandboxRestrictionsResult {
    if (command.expectedVersion !== this.#version)
      return refused("stale-version", "Sandbox restrictions changed. Reload before saving.");
    if (
      command.kind === "set-policy" &&
      this.#dependencies.enrollmentEnabled === false &&
      this.#effective(command.scope) === undefined
    )
      return {
        kind: "sandbox-restrictions-refused",
        reason: "unsupported",
        message:
          "New sandbox policies are in maintainer preview. Saved restrictions continue to be enforced.",
      };
    if (command.kind === "keep-blocked") {
      const denial = this.#denials.get(command.denialId);
      if (denial === undefined)
        return refused("unavailable", "That blocked action is no longer available.");
      this.#denials.set(denial.id, { ...denial, dismissed: true });
      this.#version += 1;
      return this.snapshot({ kind: "session", threadId: denial.threadId });
    }
    let scope: SandboxRestrictionsScope;
    let policy: SandboxPolicy | undefined;
    if (command.kind === "grant-denial") {
      const denial = this.#denials.get(command.denialId);
      if (
        denial === undefined ||
        !denial.grantable ||
        (denial.operation !== "read" &&
          denial.operation !== "write" &&
          !(
            denial.operation === "network" &&
            (denial.destination !== undefined || denial.localService !== undefined)
          ))
      )
        return refused(
          "not-grantable",
          "This restriction cannot be widened with a folder exception.",
        );
      scope =
        command.duration === "session"
          ? { kind: "session", threadId: denial.threadId }
          : { kind: "project", projectId: denial.projectId };
      // Strict with nothing saved runs under the default Strict policy, as a
      // turn's admission and the status both resolve it; a grant widens that
      // same policy rather than refusing as if none were selected.
      const strictPolicy = this.#strictPolicy(scope);
      const current =
        this.#effective(scope)?.policy ??
        (strictPolicy.enabled && !strictPolicy.legacy ? defaultStrictPolicy : undefined);
      if (current === undefined)
        return refused("not-grantable", "The sandbox policy is no longer selected.");
      if (denial.operation === "network" && denial.localService !== undefined) {
        policy = decodeSandboxPolicy({
          ...current,
          hostServices: "blocked",
          localServices: [...(current.localServices ?? []), denial.localService],
        });
      } else if (denial.operation === "network" && denial.destination !== undefined) {
        policy = decodeSandboxPolicy({
          ...current,
          approvedDestinations: [...(current.approvedDestinations ?? []), denial.destination],
        });
      } else
        policy = decodeSandboxPolicy({
          ...current,
          filesystem: {
            ...current.filesystem,
            ...(denial.operation === "write"
              ? {
                  readOnlyRoots: current.filesystem.readOnlyRoots.filter(
                    (root) => root !== denial.resource,
                  ),
                }
              : {}),
            [denial.operation === "read" ? "readOnlyRoots" : "readWriteRoots"]: [
              ...(denial.operation === "read"
                ? current.filesystem.readOnlyRoots
                : current.filesystem.readWriteRoots),
              denial.resource,
            ],
          },
        });
    } else {
      scope = command.scope;
      policy = command.kind === "set-policy" ? command.policy : undefined;
    }
    let record: StoredPolicy;
    try {
      if (policy !== undefined)
        policy = decodeSandboxPolicy({
          ...policy,
          revision: this.#version + 1,
        });
      const roots =
        policy === undefined
          ? []
          : [...policy.filesystem.readOnlyRoots, ...policy.filesystem.readWriteRoots].map((path) =>
              this.#identity(path),
            );
      const previous = this.#effective(scope);
      record = {
        requiresStrict: previous?.requiresStrict ?? previous?.policy === undefined,
        scope,
        binding: this.#binding(scope),
        ...(policy === undefined
          ? {}
          : {
              policy: {
                ...policy,
                filesystem: {
                  ...policy.filesystem,
                  readOnlyRoots: policy.filesystem.readOnlyRoots.map(
                    (path) => this.#identity(path).path,
                  ),
                  readWriteRoots: policy.filesystem.readWriteRoots.map(
                    (path) => this.#identity(path).path,
                  ),
                },
              },
            }),
        roots,
      };
      if (scope.kind !== "session")
        this.#dependencies.journal.append({
          aggregate: {
            aggregateType: SANDBOX_POLICY_AGGREGATE_TYPE,
            aggregateId,
          },
          expectedVersion: this.#journalVersion,
          events: [
            {
              eventId: randomUUID(),
              eventName: SANDBOX_POLICY_CHANGED,
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: decodeUtcTimestamp(new Date().toISOString()),
              payload: record,
            },
          ],
        });
    } catch (error) {
      if (error instanceof ConcurrencyConflict)
        return refused("stale-version", "Sandbox restrictions changed. Reload before saving.");
      return refused(
        "unavailable",
        error instanceof Error ? error.message : "The selected folder is unavailable.",
      );
    }
    if (scope.kind === "session") {
      if (policy === undefined) this.#sessions.delete(keyOf(scope));
      else this.#sessions.set(keyOf(scope), record);
    } else this.#stored.set(keyOf(scope), record);
    // Session choices do not advance the durable journal's concurrency version.
    if (scope.kind !== "session") this.#journalVersion += 1;
    this.#version += 1;
    if (command.kind === "grant-denial") {
      const denial = this.#denials.get(command.denialId);
      if (denial !== undefined) this.#denials.set(denial.id, { ...denial, dismissed: true });
    }
    this.#recordAudit({
      operation: command.kind,
      scope: scope.kind,
      revision: this.#version,
    });
    return this.snapshot(scope);
  }
  beginTurn(request: SandboxTurnRequest): SandboxTurnAdmission {
    if (this.#turns.has(request.threadId))
      return {
        status: "refused",
        message:
          "The previous sandbox runtime is still stopping. Wait for cleanup before retrying.",
      };
    let selection: SandboxPolicySelection | undefined;
    let strictEnabled = false;
    let legacyStrict = false;
    let policyScope: SandboxRestrictionsScope = {
      kind: "session",
      threadId: request.threadId,
    };
    try {
      policyScope =
        request.executionRoute !== undefined
          ? request.parentThreadId === undefined
            ? {
                kind: "project" as const,
                projectId: Schema.decodeUnknownSync(ProjectId)(request.projectId),
              }
            : { kind: "session" as const, threadId: request.parentThreadId }
          : { kind: "session" as const, threadId: request.threadId };
      const resolved = this.#resolvedPolicy(
        policyScope,
        request.projectId,
        request.parentThreadId,
        request.workflowExecutionPolicy,
      );
      strictEnabled = resolved.strictEnabled;
      legacyStrict = resolved.legacyStrict;
      const { record, parentRecord, selectedPolicy } = resolved;
      const platform = this.#dependencies.platform ?? process.platform;
      if (platform === "win32" && strictEnabled) {
        if (request.executionRoute === "terminal") {
          throw new Error(WINDOWS_SANDBOX_OPERATION_REFUSAL);
        }
        if (legacyStrict) {
          throw new Error(WINDOWS_KEPT_SANDBOX_REFUSAL);
        }
      }
      if (strictEnabled && selectedPolicy !== undefined) {
        if (!legacyStrict && selectedPolicy.network === "unrestricted" && sandboxNetworkLimitsOn())
          throw new Error(
            "Strict cannot bypass your recorded Network limits. Choose Follow Safe networks settings or Block network access.",
          );
        if (record !== undefined) this.#validate(record);
        if (
          parentRecord !== undefined &&
          request.parentThreadId !== undefined &&
          this.active(request.parentThreadId) === undefined
        )
          this.#validate(parentRecord);
        const kind =
          request.executionRoute !== undefined
            ? undefined
            : Schema.decodeUnknownSync(ProviderDriverKind)(request.provider);
        const accessTimeBackendReady =
          platform === "linux" &&
          (this.#dependencies.accessTimeMediationAvailable ?? linuxMediationProductionAvailable)(
            this.#dependencies.dataDirectory,
          );
        // Native-harness and ACP client file calls execute in the server, not
        // the enrolled provider process. Until they have object-level
        // mediation, do not advertise alias-safe rules that only the
        // subprocess backend carries.
        const accessTimeReady =
          accessTimeBackendReady &&
          (kind === undefined || (!isNativeHarnessDriverKind(kind) && !isAcpProviderKind(kind)));
        if (platform === "linux" && !linuxPinnedLaunchAvailable(this.#dependencies.dataDirectory))
          throw new Error(
            "Linux Strict requires the installed native launch helper, private runtime storage and a kernel supporting openat2 and close_range. Rebuild the host runtime before enabling Strict.",
          );
        if (
          platform === "darwin" &&
          (!macosSandboxScopeAvailable() || this.#dependencies.dataDirectory === undefined)
        )
          throw new Error(
            "macOS Strict requires the installed native scope helper, private host storage and an active GUI session.",
          );
        if (platform === "win32") {
          const prefs = this.#dependencies.strictPreferences?.(policyScope);
          if (prefs?.executionPolicy !== "full-access") {
            throw new Error(WINDOWS_STRICT_REFUSAL);
          }
          if (kind !== "codex") {
            throw new Error(windowsStrictRuntimeRefusal(kind));
          }
          if (
            selectedPolicy.network === "deny" ||
            selectedPolicy.hostServices === "blocked" ||
            (selectedPolicy.approvedDestinations?.length ?? 0) > 0 ||
            (selectedPolicy.localServices?.length ?? 0) > 0 ||
            (selectedPolicy.network === "existing-policy" && sandboxNetworkLimitsOn())
          ) {
            throw new Error(WINDOWS_STRICT_NETWORK_REFUSAL);
          }
          const windowsReady =
            this.#dependencies.dataDirectory !== undefined &&
            (this.#dependencies.windowsConfinementAvailable?.() ??
              resolvePackagedWindowsConfineLauncher() !== undefined);
          if (!windowsReady) {
            throw new Error(
              "Strict on Windows needs octant-windows-confine.exe, which comes with Octant, and a private place for its files.",
            );
          }
        } else if (platform !== "linux" && platform !== "darwin") {
          throw new Error("This platform cannot enforce the selected sandbox restrictions.");
        }
        const admission = admitSandboxPolicy(selectedPolicy, {
          allowedFolders: true,
          protectedPaths: accessTimeReady,
          networkDeny: platform !== "win32",
          unrestrictedNetwork: true,
          isolatedCredentials: accessTimeReady,
          blockedHostServices: platform !== "win32",
        });
        if (admission.status === "refused")
          throw new Error(
            `Unsupported sandbox restrictions: ${admission.rules.join(", ")}. Review the unsupported rows in Sandbox restrictions.`,
          );
        if (
          kind !== undefined &&
          refusesFullAccessSandbox({
            access: { executionPolicy: "full-access", fullAccessSandbox: true },
            driverKind: kind,
          })
        )
          throw new Error(
            "This provider cannot enforce the selected sandbox restrictions. Choose a supported provider.",
          );
        const root = this.#identity(request.root);
        const parentSelection =
          request.parentThreadId === undefined ? undefined : this.active(request.parentThreadId);
        if (parentSelection !== undefined) {
          const inside = (allowed: string, path: string) =>
            allowed === path || path.startsWith(`${allowed}/`);
          const writable = [
            parentSelection.context.root,
            ...(parentSelection.context.extraRoots ?? []),
            ...parentSelection.policy.filesystem.readWriteRoots,
          ];
          if (
            !writable.some((allowed) => inside(allowed, root.path)) ||
            parentSelection.policy.filesystem.readOnlyRoots.some((allowed) =>
              inside(allowed, root.path),
            )
          )
            throw new Error(
              "The agent's workspace is outside its thread's sandbox. Choose a workspace within the thread's writable folders.",
            );
        }
        if (platform === "darwin" || (platform === "linux" && !accessTimeReady)) {
          const writableDevices = [root.path, ...selectedPolicy.filesystem.readWriteRoots].map(
            (path) => statSync(path).dev,
          );
          if (
            selectedPolicy.filesystem.readOnlyRoots.some((path) =>
              writableDevices.includes(statSync(path).dev),
            )
          )
            throw new Error(
              "This backend cannot enforce this read-only folder against writable hard-link aliases on the same filesystem. Use a separate filesystem, a supported backend, or explicitly choose read and write access.",
            );
        }
        const project = this.#dependencies.project(request.projectId);
        if (this.#dependencies.dataDirectory !== undefined) {
          const privateRoot = realpathSync(this.#dependencies.dataDirectory);
          for (const grant of [
            root.path,
            ...selectedPolicy.filesystem.readOnlyRoots,
            ...selectedPolicy.filesystem.readWriteRoots,
          ]) {
            const canonical = realpathSync(grant);
            if (
              canonical === privateRoot ||
              privateRoot.startsWith(`${canonical}/`) ||
              [
                "sandbox-filters",
                "sandbox-control",
                "sandbox-scopes",
                "sandbox-runtime",
                "linux-mediation-runtime",
              ].some(
                (name) =>
                  canonical === join(privateRoot, name) ||
                  canonical.startsWith(`${join(privateRoot, name)}/`) ||
                  join(privateRoot, name).startsWith(`${canonical}/`),
              )
            )
              throw new Error(
                "This folder would expose the host's private policy store. Choose a narrower Project or allowed folder.",
              );
          }
        }
        if (
          parentSelection !== undefined &&
          project !== undefined &&
          project.type !== THREAD_ROUTE.text &&
          (project.extraFolders ?? []).some(
            (folder) =>
              ![
                parentSelection.context.root,
                ...(parentSelection.context.extraRoots ?? []),
                ...parentSelection.policy.filesystem.readWriteRoots,
              ].some(
                (allowed) =>
                  allowed === folder.canonicalRoot ||
                  folder.canonicalRoot.startsWith(`${allowed}/`),
              ),
          )
        )
          throw new Error("The agent's extra folders are outside its thread's sandbox.");
        selection = decodeSandboxPolicySelection({
          policy: structuredClone(selectedPolicy),
          context: {
            threadId: request.threadId,
            root: root.path,
            rootIdentities: [
              root,
              ...selectedPolicy.filesystem.readOnlyRoots.map((path) => this.#identity(path)),
              ...selectedPolicy.filesystem.readWriteRoots.map((path) => this.#identity(path)),
              ...(project === undefined || project.type === THREAD_ROUTE.text
                ? []
                : (project.extraFolders ?? []).map((folder) =>
                    this.#identity(folder.canonicalRoot),
                  )),
            ],
            extraRoots:
              project === undefined || project.type === THREAD_ROUTE.text
                ? []
                : (project.extraFolders ?? []).map((folder) => folder.canonicalRoot),
            hostId: this.#machineIdentity(),
            projectId: request.projectId,
            checkoutId: `${root.path}:${root.identity}`,
            sessionId: randomUUID(),
            provider: request.provider,
          },
        });
        for (const rootList of [
          selection.policy.filesystem.readOnlyRoots,
          selection.policy.filesystem.readWriteRoots,
          selection.context.extraRoots ?? [],
        ])
          Object.freeze(rootList);
        for (const rule of selection.policy.filesystem.protectedPaths) Object.freeze(rule);
        Object.freeze(selection.policy.filesystem.protectedPaths);
        Object.freeze(selection.policy.filesystem);
        for (const destination of selection.policy.approvedDestinations ?? [])
          Object.freeze(destination);
        if (selection.policy.approvedDestinations !== undefined)
          Object.freeze(selection.policy.approvedDestinations);
        for (const service of selection.policy.localServices ?? []) Object.freeze(service);
        if (selection.policy.localServices !== undefined)
          Object.freeze(selection.policy.localServices);
        for (const identity of selection.context.rootIdentities ?? []) Object.freeze(identity);
        if (selection.context.rootIdentities !== undefined)
          Object.freeze(selection.context.rootIdentities);
        Object.freeze(selection.policy);
        Object.freeze(selection.context);
        Object.freeze(selection);
      }
    } catch (error) {
      return {
        status: "refused",
        message: error instanceof Error ? error.message : "The sandbox binding is unavailable.",
      };
    }
    const nonce = randomUUID();
    if (selection !== undefined)
      this.#recordAudit({
        operation: "admission",
        thread: request.threadId,
        provider: request.provider,
        revision: selection.policy.revision,
      });
    this.#turns.set(request.threadId, {
      projectId: request.projectId,
      mode: request.mode,
      policyScope,
      ...(request.workflowExecutionPolicy === undefined
        ? {}
        : { workflowExecutionPolicy: request.workflowExecutionPolicy }),
      nonce,
      launches: [],
      strict: strictEnabled,
      legacy: legacyStrict,
      ...(request.parentThreadId === undefined ? {} : { parentThreadId: request.parentThreadId }),
      ending: false,
      cleanups: new Map(),
      ...(selection === undefined
        ? {}
        : { selection, identities: selection.context.rootIdentities ?? [] }),
    });
    return {
      status: "admitted",
      turn: {
        strict: strictEnabled,
        legacy: legacyStrict,
        ...(selection === undefined ? {} : { selection }),
        summary: selection === undefined ? "" : sandboxPolicySummary(selection),
        current: () => {
          const held = this.#turns.get(request.threadId);
          if (held?.nonce !== nonce || held.ending) return false;
          // A command can queue after its one-use approval. A saved policy
          // change during that wait must invalidate the launch too.
          if (request.executionRoute !== "workflow-command") return true;
          const desired = this.#resolvedPolicy(
            policyScope,
            request.projectId,
            request.parentThreadId,
            request.workflowExecutionPolicy,
          );
          return (
            desired.strictEnabled === strictEnabled &&
            desired.legacyStrict === legacyStrict &&
            JSON.stringify(desired.selectedPolicy) === JSON.stringify(selection?.policy)
          );
        },
        end: () => {
          const held = this.#turns.get(request.threadId);
          if (held?.nonce !== nonce) return;
          held.ending = true;
          if (
            held.cleanups.size === 0 &&
            !(
              (this.#dependencies.platform ?? process.platform) === "darwin" &&
              held.selection !== undefined
            )
          ) {
            this.#turns.delete(request.threadId);
            return;
          }
          return this.#finishTurn(request.threadId, held);
        },
      },
    };
  }
  registerCleanup(sessionId: string, cleanup: () => Promise<void>): () => void {
    const turn = [...this.#turns.values()].find(
      (entry) => entry.selection?.context.sessionId === sessionId,
    );
    if (turn === undefined || turn.ending)
      throw new Error("This sandbox runtime is no longer admitted.");
    const id = randomUUID();
    turn.cleanups.set(id, cleanup);
    return () => turn.cleanups.delete(id);
  }
  async #finishTurn(
    threadId: string,
    turn: {
      readonly selection?: SandboxPolicySelection;
      readonly nonce: string;
      readonly parentThreadId?: string;
      ending: boolean;
      readonly cleanups: Map<string, () => Promise<void>>;
    },
  ): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = Promise.allSettled(
      [...turn.cleanups.values()].map((cleanup) => cleanup()),
    ).then(async (entries) => {
      if (
        !entries.every((entry) => entry.status === "fulfilled") ||
        (this.#dependencies.platform ?? process.platform) !== "darwin" ||
        turn.selection === undefined
      )
        return entries;
      const selected = turn.selection;
      const final = await Promise.allSettled([
        (async () => {
          const directory = this.#dependencies.dataDirectory;
          const scope =
            directory === undefined ? undefined : macosSandboxScopeIdentity(directory, selected);
          if (scope === undefined) throw new Error("Native scope revocation is unavailable.");
          await revokeMacosSandboxScope(scope);
        })(),
      ]);
      return [...entries, ...final];
    });
    const result = await Promise.race([
      stopped,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 5000);
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
    if (result !== undefined && result.every((entry) => entry.status === "fulfilled")) {
      if (this.#turns.get(threadId)?.nonce === turn.nonce) this.#turns.delete(threadId);
      return;
    }
    if (turn.selection !== undefined)
      this.deny({
        threadId,
        projectId: turn.selection.context.projectId,
        code: "sandbox-cleanup-incomplete",
        ruleId: "lifecycle.cleanup",
        operation: "cleanup",
        resource: "owned runtime",
        message:
          "Sandbox cleanup is incomplete. New turns are blocked until the owned runtime stops.",
        remedy: "Stop the running tools or restart the host before retrying.",
        grantable: false,
      });
    void stopped.then((entries) => {
      if (
        entries.every((entry) => entry.status === "fulfilled") &&
        this.#turns.get(threadId)?.nonce === turn.nonce
      )
        this.#turns.delete(threadId);
    });
  }
  recordLaunch(selection: SandboxPolicySelection, details: SandboxPolicyLaunchDetails): void {
    const turn = [...this.#turns.values()].find(
      (turn) => turn.selection === selection && !turn.ending,
    );
    if (turn === undefined) return;
    if (!turn.launches.some((entry) => JSON.stringify(entry) === JSON.stringify(details)))
      turn.launches.push(details);
    if (turn.launches.length > 16) turn.launches.shift();
  }
  validateSelection(selection: SandboxPolicySelection): boolean {
    const owner = [...this.#turns.entries()].find(
      ([, turn]) => turn.selection === selection && !turn.ending,
    );
    if (owner === undefined) return false;
    try {
      return this.active(owner[0]) === selection;
    } catch {
      return false;
    }
  }
  active(threadId: string): SandboxPolicySelection | undefined {
    const turn = this.#turns.get(threadId);
    if (turn?.ending) return undefined;
    if (turn?.selection !== undefined) {
      for (const expected of turn.identities ?? []) {
        const current = this.#identity(expected.path);
        if (current.path !== expected.path || current.identity !== expected.identity)
          throw new Error(
            "A sandbox folder changed identity during this turn. Stop the turn and review the folder grant before retrying.",
          );
      }
    }
    return turn?.selection;
  }
  commandState(threadId: string): SandboxCommandState {
    const turn = this.#turns.get(threadId);
    if (turn !== undefined)
      return {
        strict: turn.strict === true,
        legacy: turn.legacy === true,
        binding: JSON.stringify([
          turn.strict === true,
          turn.legacy === true,
          turn.selection?.policy,
          turn.ending,
        ]),
      };
    const scope = { kind: "session", threadId } as const;
    const strict = this.#strictPolicy(scope);
    const record = this.#activeRecord(scope, strict.legacy);
    return {
      strict: strict.enabled,
      legacy: strict.legacy,
      binding: JSON.stringify([
        strict.enabled,
        strict.legacy,
        strict.enabled
          ? (record?.policy ?? (!strict.legacy ? defaultStrictPolicy : undefined))
          : undefined,
        false,
      ]),
    };
  }
  strictForActiveTurn(threadId: string): boolean | undefined {
    const turn = this.#turns.get(threadId);
    return turn === undefined ? undefined : turn.strict === true && turn.legacy !== true;
  }
  currentTurn(threadId: string): SandboxTurnPolicy | undefined {
    const turn = this.#turns.get(threadId);
    if (turn === undefined || turn.ending) return undefined;
    const selection = this.active(threadId);
    return {
      ...(selection === undefined ? {} : { selection }),
      strict: turn.strict === true,
      legacy: turn.legacy === true,
      summary: selection === undefined ? "" : sandboxPolicySummary(selection),
      current: () => {
        try {
          return (
            this.#turns.get(threadId)?.nonce === turn.nonce &&
            !turn.ending &&
            this.active(threadId) === selection
          );
        } catch {
          return false;
        }
      },
      end: () => undefined,
    };
  }
  deny(input: Omit<SandboxPolicyDenial, "id" | "count" | "dismissed">): void {
    const parentThreadId = this.#turns.get(input.threadId)?.parentThreadId;
    if (parentThreadId !== undefined) input = { ...input, threadId: parentThreadId };
    const old = [...this.#denials.values()].find(
      (denial) =>
        denial.threadId === input.threadId &&
        denial.ruleId === input.ruleId &&
        denial.resource === input.resource &&
        denial.operation === input.operation &&
        !denial.dismissed,
    );
    const denial = {
      ...input,
      id: old?.id ?? randomUUID(),
      count: (old?.count ?? 0) + 1,
      dismissed: false,
    };
    this.#denials.set(denial.id, denial);
    if (old === undefined)
      this.#recordAudit({
        operation: input.operation,
        thread: input.threadId,
        rule: input.ruleId,
        resource: createHash("sha256").update(basename(input.resource)).digest("hex").slice(0, 16),
      });
    if (this.#denials.size > 128) {
      const first = this.#denials.keys().next().value;
      if (first !== undefined) this.#denials.delete(first);
    }
  }
  #recordAudit(entry: Readonly<Record<string, string | number>>): void {
    this.#audit.push({ ...entry, at: new Date().toISOString() });
    if (this.#audit.length > 256) this.#audit.shift();
    const data = this.#dependencies.dataDirectory;
    if (data === undefined) return;
    // This bounded diagnostic log never grants authority and contains no raw
    // paths, commands, file contents or credential values.
    const temporary = join(data, `sandbox-audit-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify(this.#audit), {
        mode: 0o600,
        flag: "wx",
      });
      renameSync(temporary, join(data, "sandbox-audit.json"));
    } catch {
      /* Audit diagnostics never change a policy decision. */
    } finally {
      try {
        rmSync(temporary, { force: true });
      } catch {
        /* Diagnostics cannot affect admission. */
      }
    }
  }
  revokeSession(threadId: string): void {
    this.#sessions.delete(`session:${threadId}`);
  }
}

let cachedDarwinHostUuid: string | undefined;

/**
 * The Mac's own id, the same across restarts and macOS updates. `kern.uuid`
 * names the kernel build instead, which other Macs share.
 */
function readCachedDarwinHostUuid(): string {
  if (cachedDarwinHostUuid !== undefined) return cachedDarwinHostUuid;
  const device = execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
    encoding: "utf8",
    timeout: 2000,
  });
  const value = /"IOPlatformUUID" = "([0-9A-F-]{36})"/u.exec(device)?.[1] ?? "";
  if (value.length > 0) cachedDarwinHostUuid = value;
  return value;
}
