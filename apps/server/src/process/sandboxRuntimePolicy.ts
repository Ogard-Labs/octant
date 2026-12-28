import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { macosSandboxScopeIdentity, revokeMacosSandboxScope } from "./macosSandboxScope";
import {
  pidNamespacesEnded,
  pidNamespacesStartedBy,
  type OwnedPidNamespace,
} from "./linuxPidNamespaces";
import type { SandboxPolicyLaunchDetails } from "@octant/contracts/sandbox-policy";
import type { ProviderExecutionPolicy, SafeNetworkPlace } from "@octant/contracts";
import type { ToolEgressRule } from "@octant/domain/tool-egress-policy";
import {
  decodeSandboxNetworkDestination,
  decodeSandboxLocalService,
} from "@octant/contracts/sandbox-policy";
import { AsyncLocalStorage } from "node:async_hooks";
import { sandboxLocalServiceAllowed } from "@octant/domain/sandbox-policy";
import type { SandboxPolicySelection, SandboxPolicyDenial } from "@octant/contracts/sandbox-policy";

export interface SandboxTurnRequest {
  readonly executionRoute?: "terminal" | "workflow-command";
  /** A workflow's enabled level is independent of the interactive default. */
  readonly workflowExecutionPolicy?: ProviderExecutionPolicy;
  readonly threadId: string;
  readonly projectId: string;
  readonly mode: FolderBoundRoute;
  readonly root: string;
  readonly provider: string;
  readonly parentThreadId?: string;
  /**
   * Set only for a folder thread's agent terminal: it takes its thread's
   * ceiling at start but outlives the turn running then, and ends when that
   * ceiling narrows instead. Every other child, a person's own Work-task
   * terminal included, ends with the parent turn.
   */
  readonly outlivesParentTurn?: true;
}
export interface SandboxTurnPolicy {
  readonly strict?: boolean;
  readonly legacy?: boolean;
  readonly selection?: SandboxPolicySelection;
  readonly summary: string;
  readonly current: () => boolean;
  readonly end: () => void | Promise<void>;
}
export interface SandboxCommandState {
  readonly strict: boolean;
  readonly legacy: boolean;
  readonly binding: string;
}
export type SandboxTurnAdmission =
  | { readonly status: "admitted"; readonly turn: SandboxTurnPolicy }
  | { readonly status: "refused"; readonly message: string };
export interface SandboxRestrictionsAuthority {
  readonly strictForActiveTurn?: (threadId: string) => boolean | undefined;
  readonly commandState?: (threadId: string) => SandboxCommandState;
  readonly currentTurn?: (threadId: string) => SandboxTurnPolicy | undefined;
  readonly recordLaunch?: (
    selection: SandboxPolicySelection,
    details: SandboxPolicyLaunchDetails,
  ) => void;
  readonly validateSelection: (selection: SandboxPolicySelection) => boolean;
  readonly registerCleanup: (sessionId: string, cleanup: () => Promise<void>) => () => void;
  readonly storageDirectory: () => string | undefined;
  readonly beginTurn: (request: SandboxTurnRequest) => SandboxTurnAdmission;
  readonly active: (threadId: string) => SandboxPolicySelection | undefined;
  readonly deny: (input: Omit<SandboxPolicyDenial, "id" | "count" | "dismissed">) => void;
}
let authority: SandboxRestrictionsAuthority | undefined;
export function configureSandboxRestrictionsAuthority(
  value: SandboxRestrictionsAuthority | undefined,
): void {
  authority = value;
}
export function beginSandboxTurn(request: SandboxTurnRequest): SandboxTurnAdmission {
  const parent =
    request.parentThreadId === undefined ? undefined : authority?.active(request.parentThreadId);
  const result = authority?.beginTurn(request) ?? {
    status: "admitted" as const,
    turn: { summary: "", current: () => true, end: () => undefined },
  };
  if (result.status !== "admitted") return result;
  const selection = result.turn.selection;
  if (selection !== undefined && captureNetwork !== undefined) {
    const inherited = parent === undefined ? undefined : sandboxNetworkSnapshot(parent);
    networkSnapshots.set(
      selection.context.sessionId,
      inherited ?? captureNetwork(request.threadId, selection),
    );
    registerSandboxCleanup(selection, async () => {
      networkSnapshots.delete(selection.context.sessionId);
    });
  }
  // A folder thread's agent terminal takes its thread's ceiling at start but
  // owns its own lifetime: ending it with that turn killed a dev server as
  // soon as the reply that started it finished. Its owner ends it when the
  // ceiling narrows instead.
  if (parent === undefined || request.outlivesParentTurn === true) return result;
  const turn = result.turn;
  const remove = registerSandboxCleanup(parent, async () => {
    await turn.end();
  });
  return {
    ...result,
    turn: {
      ...turn,
      end: async () => {
        try {
          await turn.end();
        } finally {
          remove();
        }
      },
    },
  };
}
export function activeSandboxPolicy(threadId: string): SandboxPolicySelection | undefined {
  return authority?.active(threadId);
}
/**
 * Whether a running turn of the thread holds a chosen sandbox policy. A folder
 * that changed identity under that policy makes the read throw; the answer is
 * then yes, so a provider terminal stays confined rather than opening wider.
 */
export function turnHoldsSandboxPolicy(threadId: string): boolean {
  try {
    return activeSandboxPolicy(threadId) !== undefined;
  } catch {
    return true;
  }
}
export function activeSandboxStrict(threadId: string): boolean | undefined {
  return authority?.strictForActiveTurn?.(threadId);
}

/** A host command borrows a running turn's immutable boundary or owns a fresh one. */
export function acquireSandboxCommand(request: SandboxTurnRequest): SandboxTurnAdmission {
  const existing = authority?.currentTurn?.(request.threadId);
  if (existing !== undefined) return { status: "admitted", turn: existing };
  // Authorities without a turn view still expose an active Strict selection.
  const selection = activeSandboxPolicy(request.threadId);
  if (selection !== undefined)
    return {
      status: "admitted",
      turn: {
        selection,
        strict: true,
        summary: sandboxPolicySummary(selection),
        end: () => undefined,
        current: () => sandboxSelectionIsCurrent(selection),
      },
    };
  return beginSandboxTurn(request);
}
export function sandboxCommandState(threadId: string): SandboxCommandState | undefined {
  return authority?.commandState?.(threadId);
}
export function recordSandboxDenial(
  input: Omit<SandboxPolicyDenial, "id" | "count" | "dismissed">,
): void {
  authority?.deny(input);
}

export function sandboxPolicySummary(selection: SandboxPolicySelection): string {
  const policy = selection.policy;
  return `Strict protections apply; permitted work follows your access level and required approvals. Writes: Project${policy.filesystem.readWriteRoots.length ? ` + ${policy.filesystem.readWriteRoots.length} allowed folders` : ""}. Reads: Project${policy.filesystem.readOnlyRoots.length ? ` + ${policy.filesystem.readOnlyRoots.length} read-only folders` : ""}. Network: ${policy.network === "deny" ? "blocked (provider connection separate)" : policy.network === "unrestricted" ? "unrestricted" : "existing Safe networks settings"}. Host services: ${policy.hostServices === "blocked" ? "blocked" : "existing sandbox rules"}.`;
}

export function sandboxAuthorityDirectory(): string | undefined {
  return authority?.storageDirectory();
}

const toolPolicy = new AsyncLocalStorage<{
  readonly selection: SandboxPolicySelection;
  readonly threadId: string;
  active: boolean;
  readonly network?: SandboxToolNetwork;
}>();
export async function withSandboxToolPolicy<T>(
  threadId: string,
  run: () => Promise<T>,
): Promise<T> {
  const existing = toolPolicy.getStore();
  if (
    existing !== undefined &&
    (!existing.active || activeSandboxPolicy(existing.threadId) !== existing.selection)
  )
    throw new Error("This sandbox tool call has expired.");
  const selection = activeSandboxPolicy(threadId);
  if (selection === undefined) return run();
  if (existing?.selection === selection && existing.active) return run();
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const unregister = registerSandboxCleanup(selection, () => settled);
  let network: SandboxToolNetwork | undefined;
  try {
    network =
      (selection.policy.approvedDestinations?.length ?? 0) > 0 ||
      (selection.policy.localServices?.length ?? 0) > 0 ||
      (selection.policy.network === "existing-policy" &&
        ((sandboxNetworkSnapshot(selection)?.limitsOn ?? networkLimitsOn()) ||
          selection.policy.hostServices === "blocked")) ||
      (selection.policy.network === "unrestricted" && selection.policy.hostServices === "blocked")
        ? await startNetwork?.(threadId, selection)
        : undefined;
  } catch (error) {
    settle();
    unregister();
    throw error;
  }
  const context = {
    selection,
    threadId,
    active: true,
    ...(network === undefined ? {} : { network }),
  };
  return toolPolicy.run(context, async () => {
    try {
      return await run();
    } finally {
      context.active = false;
      try {
        await network?.close();
      } finally {
        settle();
        unregister();
      }
    }
  });
}
/** Run a host-owned check under its own fixed sandbox instead of a tool call's grants. */
export function withoutSandboxToolPolicy<T>(run: () => T): T {
  return toolPolicy.exit(run);
}

export function sandboxToolPolicy(): SandboxPolicySelection | undefined {
  const context = toolPolicy.getStore();
  if (context === undefined) return undefined;
  if (!context.active || activeSandboxPolicy(context.threadId) !== context.selection)
    throw new Error(
      "This sandbox tool call expired before execution. Retry from the current turn.",
    );
  return context.selection;
}

export interface SandboxToolNetwork {
  readonly permitsHostRequest: (host: string, port: number) => boolean;
  readonly networkEgress: import("./threadEgressPolicy").OsNetworkEgress;
  readonly environment: Readonly<Record<string, string>>;
  readonly close: () => Promise<void>;
}
let startNetwork:
  | ((threadId: string, policy: SandboxPolicySelection) => Promise<SandboxToolNetwork>)
  | undefined;
let networkLimitsOn: () => boolean = () => true;
export function configureSandboxToolNetwork(
  start: typeof startNetwork,
  limits: () => boolean,
): void {
  startNetwork = start;
  networkLimitsOn = limits;
}
export function sandboxNetworkLimitsOn(): boolean {
  return sandboxNetworkSnapshot(toolPolicy.getStore()?.selection)?.limitsOn ?? networkLimitsOn();
}

/** One reading for shell selection, broker decisions and a person's launch confirmation. */
export function harnessShellNetwork(selection: SandboxPolicySelection | undefined) {
  if (selection === undefined) return "rules";
  const { network, approvedDestinations, localServices, hostServices } = selection.policy;
  if (network === "deny")
    return (approvedDestinations?.length ?? 0) + (localServices?.length ?? 0) > 0
      ? "exceptions"
      : "none";
  if (network === "unrestricted") return hostServices === "blocked" ? "public" : "unrestricted";
  return (sandboxNetworkSnapshot(selection)?.limitsOn ?? sandboxNetworkLimitsOn())
    ? "rules"
    : "public";
}
export function sandboxToolNetwork(
  expected?: SandboxPolicySelection,
): SandboxToolNetwork | undefined {
  const context = toolPolicy.getStore();
  if (
    context === undefined ||
    !context.active ||
    (expected !== undefined && context.selection !== expected)
  )
    return undefined;
  return activeSandboxPolicy(context.threadId) === context.selection ? context.network : undefined;
}

/** A separately admitted helper owns its tool lifetimes, not the launching call's async context. */
export function outsideSandboxToolCall<T>(run: () => T): T {
  return toolPolicy.exit(run);
}

export function registerSandboxCleanup(
  selection: SandboxPolicySelection | undefined,
  cleanup: () => Promise<void>,
): () => void {
  return selection === undefined
    ? () => undefined
    : (authority?.registerCleanup(selection.context.sessionId, cleanup) ?? (() => undefined));
}
export function trackSandboxChild(
  selection: SandboxPolicySelection | undefined,
  child: import("node:child_process").ChildProcess,
): void {
  if (selection === undefined) return;
  const directory = sandboxAuthorityDirectory();
  const scope =
    process.platform === "darwin" && directory !== undefined
      ? macosSandboxScopeIdentity(directory, selection)
      : undefined;
  let cleanup: Promise<void> | undefined;
  // Recorded outside the attempt so a failed wait stays failed: the cleanup
  // stays registered, and running it again finds the launched process gone
  // but must still wait for what it left running.
  let namespaces: ReadonlyArray<OwnedPidNamespace> = [];
  const revoke = () =>
    (cleanup ??= (async () => {
      if (child.pid === undefined) return;
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === "linux") namespaces = pidNamespacesStartedBy(child.pid);
        const exited = new Promise<void>((resolve) => {
          child.once("exit", () => resolve());
          child.once("error", () => resolve());
        });
        // Bubblewrap asks the kernel to kill the namespace's first process
        // when the outer one dies, but only once its setup reaches that step.
        // A revoke right after launch on a loaded Linux host found the first
        // process before then, and the namespace ran on after the outer exit.
        for (const namespace of namespaces) {
          try {
            process.kill(namespace.pid, "SIGKILL");
          } catch {
            // Already gone, or not ours to signal; the wait below decides.
          }
        }
        child.kill("SIGKILL");
        await exited;
      }
      // A turn reports its cleanup incomplete after 5 s and lifts that once
      // every cleanup succeeds, so this outwaits the report for a process in
      // uninterruptible sleep before it fails.
      const end = await pidNamespacesEnded(namespaces, 30_000);
      if (end.status === "outlived")
        throw new Error(
          `The sandbox's PID namespace (first process ${end.pids.join(", ")}) outlived its revoke.`,
        );
      if (scope !== undefined) await revokeMacosSandboxScope(scope, child.pid);
    })().catch((error: unknown) => {
      cleanup = undefined;
      throw error;
    }));
  let remove: () => void;
  try {
    remove = registerSandboxCleanup(selection, revoke);
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
  const completed = () => {
    if (scope === undefined && namespaces.length === 0) {
      remove();
      return;
    }
    // Keep a failed cleanup registered so turn expiry reports uncertainty. On
    // Linux this is the revoke that killed the child, still waiting for its
    // namespace.
    void revoke().then(remove, () => undefined);
  };
  child.once("exit", completed);
  child.once("error", completed);
}

export function authorizeSandboxHostRequest(url: URL): void {
  const selection = sandboxToolPolicy();
  if (selection === undefined) return;
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  const permitted =
    (selection.policy.network === "unrestricted" && selection.policy.hostServices !== "blocked") ||
    (selection.policy.network === "existing-policy" &&
      selection.policy.hostServices !== "blocked" &&
      !sandboxNetworkLimitsOn()) ||
    sandboxToolNetwork()?.permitsHostRequest(url.hostname, port) === true;
  if (
    (selection.policy.network !== "deny" ||
      (selection.policy.approvedDestinations?.length ?? 0) > 0 ||
      (selection.policy.localServices?.length ?? 0) > 0) &&
    permitted
  )
    return;
  const threadId = toolPolicy.getStore()?.threadId;
  if (threadId !== undefined) recordSandboxNetworkDenial(threadId, url.hostname, port);
  throw new Error(
    `Sandbox network policy refused ${url.hostname}:${port}. Review Safe networks before retrying.`,
  );
}

/** The ordinary public-only host transport gains no ambient private authority. */
export function sandboxLocalServicePermitted(url: URL): boolean {
  const selection = sandboxToolPolicy();
  return (
    selection !== undefined &&
    sandboxLocalServiceAllowed(
      selection.policy.localServices,
      url.hostname,
      Number(url.port || (url.protocol === "https:" ? 443 : 80)),
    )
  );
}

export function recordSandboxNetworkDenial(threadId: string, host: string, port: number): void {
  const selection = activeSandboxPolicy(threadId);
  if (selection === undefined) return;
  let destination: import("@octant/contracts/sandbox-policy").SandboxNetworkDestination | undefined;
  let localService: import("@octant/contracts/sandbox-policy").SandboxLocalService | undefined;
  try {
    destination = decodeSandboxNetworkDestination({ host, port });
  } catch {
    try {
      localService = decodeSandboxLocalService({ host: host === "[::1]" ? "::1" : host, port });
    } catch {
      /* Other private destinations never become local-service grants. */
    }
  }
  recordSandboxDenial({
    threadId,
    projectId: selection.context.projectId,
    code: "sandbox-network-denied",
    ruleId: "network.destinations",
    operation: "network",
    resource: `${host}:${port}`,
    ...(destination === undefined ? {} : { destination }),
    ...(localService === undefined ? {} : { localService }),
    message: `Network access to ${host}:${port} is blocked by this sandbox.`,
    remedy: "Review the exact destination and port before allowing it for this session or Project.",
    grantable: destination !== undefined || localService !== undefined,
  });
}

export interface SandboxNetworkSnapshot {
  readonly places: ReadonlyArray<SafeNetworkPlace>;
  readonly rules: ReadonlyArray<ToolEgressRule>;
  readonly limitsOn: boolean;
}
const networkSnapshots = new Map<string, SandboxNetworkSnapshot>();
let captureNetwork:
  | ((threadId: string, selection: SandboxPolicySelection) => SandboxNetworkSnapshot)
  | undefined;
export function configureSandboxNetworkSnapshot(capture: typeof captureNetwork): void {
  captureNetwork = capture;
}
export function sandboxNetworkSnapshot(
  selection: SandboxPolicySelection | undefined,
): SandboxNetworkSnapshot | undefined {
  return selection === undefined ? undefined : networkSnapshots.get(selection.context.sessionId);
}

export function sandboxSelectionIsCurrent(selection: SandboxPolicySelection): boolean {
  return authority?.validateSelection(selection) ?? true;
}

export function recordSandboxLaunch(
  selection: SandboxPolicySelection,
  details: SandboxPolicyLaunchDetails,
): void {
  authority?.recordLaunch?.(selection, details);
}
