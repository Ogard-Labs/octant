import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { actsAsHostPerson, type PrincipalKind } from "./remoteAccessPolicy";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type {
  CodeDebugConfiguration,
  CodeDebugConfigurationDigest,
  CodeDebugStartRefusalReason,
} from "@octant/contracts/code-debug";
import type { ExtensionComponentId, ExtensionContentDigest } from "@octant/contracts/extensions";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import type { ToolExtensionId } from "@octant/contracts/tool-actions";

/**
 * Whether a debug session may start for a checkout thread, and how its capsule is
 * confined if it may. Canonical: docs/design/language-services.md § Approval
 * and starting.
 *
 * The thread, checkout, and reach checks a language read makes run before
 * this, and the host's confinement backend after it; nothing launches until
 * all pass. The decision reads only the facts of this start. Nothing from the
 * repository reaches it, so no file in the checkout can start a program or
 * widen what one may do.
 */

/** `other` is any host platform that is neither macOS nor Linux. */
export type DebugSessionHostPlatform = "macos" | "linux" | "windows" | "other";

/**
 * Who caused the start. The host's own person, at a local window or on a
 * device they paired, and the thread's agent each start a session at the
 * thread's level; any other device session is refused, whatever the posture.
 */
export type DebugSessionStarter = PrincipalKind | "agent";

/** One adapter in one package state: the state a configuration's approval covers. */
export interface DebugAdapterPackageState {
  readonly extensionId: ToolExtensionId;
  readonly componentId: ExtensionComponentId;
  readonly packageDigest: ExtensionContentDigest;
  /** Moves with every update, switch, trust change, and reinstall of the package. */
  readonly lifecycleVersion: number;
}

/** A person's confirmation of one configuration, as the host recorded it. */
export interface DebugConfigurationApproval {
  readonly configurationDigest: CodeDebugConfigurationDigest;
  readonly adapter: DebugAdapterPackageState;
  readonly scope:
    | { readonly kind: "checkout"; readonly checkoutId: CodeCheckoutId }
    | { readonly kind: "project" };
}

export interface DebugSessionStartRequest {
  readonly platform: DebugSessionHostPlatform;
  readonly mode: ThreadRoute;
  readonly posture: ProviderExecutionPolicy;
  readonly startedBy: DebugSessionStarter;
  readonly checkoutId: CodeCheckoutId;
  /** The digest of the configuration as it stands now. */
  readonly configurationDigest: CodeDebugConfigurationDigest;
  /** The configuration's adapter as it stands now. */
  readonly adapter: DebugAdapterPackageState;
  /** Every configuration approval the thread's Project holds. */
  readonly approvals: ReadonlyArray<DebugConfigurationApproval>;
  /**
   * Whether the person answered the agent's ask for this start in the thread,
   * on a card that showed this configuration. It stands in for a recorded
   * confirmation for that one session and for an agent's start only.
   */
  readonly answeredInThread: boolean;
  /**
   * Whether the configuration's program (a regular file) and folder still
   * resolve inside the checkout with symlinks followed, checked by the host
   * at this start.
   */
  readonly configurationPaths: "resolve" | "unresolved";
  /** The adapter's declared `debugPorts`. */
  readonly debugPorts: 0 | 1;
  /** The adapter's declared `runtimes`; `native` marks one that debugs native code. */
  readonly adapterRuntimes: ReadonlyArray<string>;
  /**
   * The thread's resolved Strict value. Read on Windows only, where a session
   * runs unconfined outside Strict; a request that does not say counts as
   * Strict.
   */
  readonly strict?: boolean | undefined;
}

export interface DebugSessionLaunchShape {
  /**
   * `none` on Windows outside Strict: Windows has no sandbox Octant can use
   * yet, so the adapter and program run with the person's own reach, as a
   * thread terminal there does, and nothing claims a wall.
   */
  readonly confinement: "seatbelt" | "bubblewrap" | "none";
  /** The adapter launches the program as its own child in the same capsule. */
  readonly capsule: "adapter-and-program";
  readonly checkout: "read-write";
  /** The checkout, and a per-session state folder made fresh at every start. */
  readonly writes: "checkout-and-session-state";
  readonly execution: "confined-as-terminal";
  /**
   * The thread's own rules, decided as its harness commands are, below Full
   * access; the open network the person chose under it.
   */
  readonly network: "proxied-under-thread-rules" | "allow";
  /**
   * Linux keeps loopback between adapter and program inside the capsule's
   * private network namespace. macOS opens one host-chosen `localhost` port
   * and nothing else on loopback.
   */
  readonly debugPort: "none" | "inside-capsule-namespace" | "host-chosen-localhost-port";
}

export type DebugSessionStartRefusal = Extract<
  CodeDebugStartRefusalReason,
  | "unsupported-platform"
  | "mode-prohibited"
  | "plan-read-only"
  | "local-host-required"
  | "approval-required"
  | "configuration-invalid"
>;

export type DebugSessionStartDecision =
  | { readonly status: "launch"; readonly shape: DebugSessionLaunchShape }
  | { readonly status: "refused"; readonly reason: DebugSessionStartRefusal };

export function decideDebugSessionStart(
  request: DebugSessionStartRequest,
): DebugSessionStartDecision {
  const windows = request.platform === "windows" && request.strict === false;
  if (request.platform !== "macos" && request.platform !== "linux" && !windows) {
    return { status: "refused", reason: "unsupported-platform" };
  }
  // Debugging native code on macOS needs the program's task port, which no
  // Seatbelt profile Octant writes grants; it stays refused until a Mac
  // measurement names the rights and the maintainer approves them. An adapter
  // that needs them without saying so is refused by Seatbelt itself.
  if (request.platform === "macos" && request.adapterRuntimes.includes("native")) {
    return { status: "refused", reason: "unsupported-platform" };
  }
  // The component kind is Code only, and Chat and Work have no checkout a
  // session could run in.
  if (request.mode !== THREAD_ROUTE.checkout)
    return { status: "refused", reason: "mode-prohibited" };
  if (request.posture === "plan") return { status: "refused", reason: "plan-read-only" };
  // Starting runs the program on the host. Only the host's own person, at the
  // machine or on a device they paired, or the thread's agent at the thread's
  // level causes that; any other device session never does, whatever is on
  // record.
  if (request.startedBy !== "agent" && !actsAsHostPerson(request.startedBy)) {
    return { status: "refused", reason: "local-host-required" };
  }
  // At Full access the same thread already runs the program from an unwrapped
  // shell, so a confirmation there protects nothing. Below it a configuration
  // runs only once a person saw it and agreed: confirmed on record, or, for
  // an agent's start, answered in the thread for this one session. Asking for
  // both showed the person the same program twice.
  if (
    request.posture !== "full-access" &&
    !(request.startedBy === "agent" && request.answeredInThread) &&
    !request.approvals.some((approval) => approvalCovers(approval, request))
  ) {
    return { status: "refused", reason: "approval-required" };
  }
  if (request.configurationPaths !== "resolve") {
    return { status: "refused", reason: "configuration-invalid" };
  }
  const linux = request.platform === "linux";
  return {
    status: "launch",
    shape: {
      confinement: windows ? "none" : linux ? "bubblewrap" : "seatbelt",
      capsule: "adapter-and-program",
      checkout: "read-write",
      writes: "checkout-and-session-state",
      execution: "confined-as-terminal",
      // Windows has no egress proxy to hold a session to the thread's rules;
      // the confirmation above is what a level below Full access asks there.
      network:
        windows || request.posture === "full-access" ? "allow" : "proxied-under-thread-rules",
      debugPort:
        request.debugPorts === 0
          ? "none"
          : linux
            ? "inside-capsule-namespace"
            : "host-chosen-localhost-port",
    },
  };
}

/**
 * An approval covers this start only for the configuration's current digest
 * and the adapter's current package state, in its checkout or its Project.
 * Any edit or package change leaves it covering a state that no longer
 * exists, so the person confirms again; nothing has to revoke it.
 */
function approvalCovers(
  approval: DebugConfigurationApproval,
  request: DebugSessionStartRequest,
): boolean {
  return (
    String(approval.configurationDigest) === String(request.configurationDigest) &&
    String(approval.adapter.extensionId) === String(request.adapter.extensionId) &&
    String(approval.adapter.componentId) === String(request.adapter.componentId) &&
    String(approval.adapter.packageDigest) === String(request.adapter.packageDigest) &&
    approval.adapter.lifecycleVersion === request.adapter.lifecycleVersion &&
    (approval.scope.kind === "project" ||
      String(approval.scope.checkoutId) === String(request.checkoutId))
  );
}

/**
 * The text a configuration's digest is taken over: what the session runs, in
 * a fixed order, with the environment sorted by name because its order
 * changes nothing that runs. Every other change, the name included, is a new
 * configuration the person confirms again. An absent folder is the
 * checkout's root.
 */
export function canonicalDebugConfigurationText(configuration: CodeDebugConfiguration): string {
  const env = [...configuration.env]
    .map((entry) => [String(entry.key), entry.value] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify([
    "octant.code-debug-configuration@1",
    configuration.name,
    String(configuration.adapter),
    String(configuration.program),
    configuration.args,
    configuration.cwd === undefined ? null : String(configuration.cwd),
    env,
    configuration.stopOnEntry,
  ]);
}
