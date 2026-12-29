import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AgentRun,
  AgentRunAuthority,
  AgentRunExecutionKind,
  AgentRunRole,
  AggregateVersion,
  ThreadRoute,
  ProviderCapabilitySupport,
} from "@octant/contracts";
import { defaultAgentRunAuthorityCeilingForMode } from "./agentRunAuthorityCeiling";
import { AgentRunPolicyRejected, clampAgentRunAuthorityAgainstLiveGrant } from "./agentRunPolicy";

export { AgentRunPolicyRejected };

const FOLDERLESS_ROLES = ["research"] as const satisfies ReadonlyArray<AgentRunRole>;
const WORK_ROLES = [
  "research",
  "implementation",
  "review",
] as const satisfies ReadonlyArray<AgentRunRole>;
const CODE_ROLES = ["implementation", "review"] as const satisfies ReadonlyArray<AgentRunRole>;

const NATIVE_EVIDENCE_KEYS = [
  "workspace",
  "authority",
  "observability",
  "cancellation",
  "steering",
  "recovery",
] as const;

export type AgentRunNativeEvidenceKey = (typeof NATIVE_EVIDENCE_KEYS)[number];

/**
 * Capability evidence the server must hold before a child may run
 * provider-native. Each field is a fact the host observed, never a client
 * claim: native is an optimization and is ineligible unless every guarantee
 * is true and the provider reports nativeChildAgents as supported.
 */
export interface AgentRunNativeCapabilityEvidence {
  readonly claimedNativeSupport: ProviderCapabilitySupport;
  readonly workspace: boolean;
  readonly authority: boolean;
  readonly observability: boolean;
  readonly cancellation: boolean;
  readonly steering: boolean;
  readonly recovery: boolean;
}

export interface AgentRunExecutionSelection {
  readonly selectedExecutionKind: AgentRunExecutionKind;
  readonly attemptedExecutionKind: AgentRunExecutionKind;
  readonly nativeFallbackReason?: string;
  readonly capabilityDegradations: ReadonlyArray<string>;
  readonly rejectedNativeReasons: ReadonlyArray<string>;
}

function reject(code: AgentRunPolicyRejected["code"], message: string): never {
  throw new AgentRunPolicyRejected(code, message);
}

function assertExpectedVersion(run: AgentRun, expectedVersion: AggregateVersion): void {
  if (run.version !== expectedVersion) {
    reject("stale-version", `Expected version ${expectedVersion}, got ${run.version}`);
  }
}

/**
 * Roles this parent mode may admit. Chat stays research-only. Work stays
 * inside the bound root. Code implementation and review require isolated
 * worktrees, so research is not offered there.
 */
export function allowedAgentRunRolesForMode(mode: ThreadRoute): ReadonlyArray<AgentRunRole> {
  switch (mode) {
    case THREAD_ROUTE.text:
      return FOLDERLESS_ROLES;
    case THREAD_ROUTE.folder:
      return WORK_ROLES;
    case THREAD_ROUTE.checkout:
      return CODE_ROLES;
  }
}

export function isAgentRunRoleAllowedForMode(mode: ThreadRoute, role: AgentRunRole): boolean {
  return allowedAgentRunRolesForMode(mode).some((allowed) => allowed === role);
}

export function assertAgentRunRoleAllowedForMode(mode: ThreadRoute, role: AgentRunRole): void {
  if (!isAgentRunRoleAllowedForMode(mode, role)) {
    reject(
      "unsupported-transition",
      mode === THREAD_ROUTE.text
        ? "Subagents in this thread can only do research."
        : mode === THREAD_ROUTE.checkout
          ? "Subagents in this thread can only implement or review changes."
          : "This thread cannot start a subagent in that role.",
    );
  }
}

/**
 * The authority a child should request: the parent's live grant, clamped to
 * the mode ceiling. Callers never take a renderer-supplied authority.
 */
export function deriveAgentRunRequestedAuthority(input: {
  readonly mode: ThreadRoute;
  readonly liveParentGrant: AgentRunAuthority;
  readonly projectCeiling?: AgentRunAuthority;
  readonly globalCeiling?: AgentRunAuthority;
}): AgentRunAuthority {
  return clampAgentRunAuthorityAgainstLiveGrant({
    modeCeiling: defaultAgentRunAuthorityCeilingForMode(input.mode),
    liveParentGrant: input.liveParentGrant,
    requestedAuthority: input.liveParentGrant,
    ...(input.projectCeiling === undefined ? {} : { projectCeiling: input.projectCeiling }),
    ...(input.globalCeiling === undefined ? {} : { globalCeiling: input.globalCeiling }),
  });
}

/**
 * Native is preferred only when the provider claims nativeChildAgents and
 * every required guarantee has evidence. Otherwise Octant-managed runs, and
 * the rejected reasons stay visible so a fallback is never silent.
 */
export function selectAgentRunExecutionKind(
  evidence: AgentRunNativeCapabilityEvidence,
): AgentRunExecutionSelection {
  const rejectedNativeReasons: string[] = [];
  if (evidence.claimedNativeSupport !== "supported") {
    rejectedNativeReasons.push(`nativeChildAgents-claimed-${evidence.claimedNativeSupport}`);
  }
  for (const key of NATIVE_EVIDENCE_KEYS) {
    if (!evidence[key]) rejectedNativeReasons.push(`missing-guarantee:${key}`);
  }
  if (rejectedNativeReasons.length === 0) {
    return {
      selectedExecutionKind: "provider-native",
      attemptedExecutionKind: "provider-native",
      capabilityDegradations: [],
      rejectedNativeReasons: [],
    };
  }
  return {
    selectedExecutionKind: "octant-managed",
    attemptedExecutionKind: "provider-native",
    nativeFallbackReason: rejectedNativeReasons.join(", "),
    capabilityDegradations: ["native-child-agents-unavailable"],
    rejectedNativeReasons,
  };
}

export function assertAgentRunSteerAllowed(run: AgentRun, expectedVersion: AggregateVersion): void {
  assertExpectedVersion(run, expectedVersion);
  if (run.lifecycleStatus !== "running" && run.lifecycleStatus !== "waiting") {
    reject("unsupported-transition", "Only a running or waiting agent can be steered.");
  }
}

export function assertAgentRunRetryAllowed(run: AgentRun, expectedVersion: AggregateVersion): void {
  assertExpectedVersion(run, expectedVersion);
  if (run.lifecycleStatus !== "failed" && run.lifecycleStatus !== "interrupted") {
    reject("unsupported-transition", "Only a failed or interrupted agent can be retried.");
  }
}

export function assertAgentRunResumeAllowed(
  run: AgentRun,
  expectedVersion: AggregateVersion,
  message?: string,
): void {
  assertExpectedVersion(run, expectedVersion);
  // Cursor/capability evidence is checked by the runtime before continuation;
  // a restart's historical reason cannot prove that durable evidence is absent.
  if (run.lifecycleStatus === "waiting" || run.lifecycleStatus === "interrupted") return;
  if (
    run.lifecycleStatus === "completed" &&
    message !== undefined &&
    message.trim().length > 0 &&
    message.length <= 4096
  )
    return;
  reject(
    "unsupported-transition",
    "Only a waiting or interrupted agent can resume. A finished one needs a follow-up message.",
  );
}

/**
 * The opt-in binds to the limit fact the run itself journaled, so only a run
 * still waiting on a disclosed reset can accept it — never a run that merely
 * mentions a limit somewhere in its history.
 */
export function assertAgentRunUsageResumeSchedulable(
  run: AgentRun,
  expectedVersion: AggregateVersion,
): void {
  assertExpectedVersion(run, expectedVersion);
  if (run.lifecycleStatus !== "waiting") {
    reject("unsupported-transition", "Only a waiting agent can resume at reset.");
  }
  if (run.usageLimit === undefined) {
    reject("unsupported-transition", "This agent is not waiting on a usage limit.");
  }
  if (run.usageLimit.resetsAt === undefined) {
    reject("unsupported-transition", "The provider did not disclose when the limit resets.");
  }
  if (run.usageResume?.status === "scheduled") {
    reject("unsupported-transition", "This agent is already set to resume at reset.");
  }
}

export function assertAgentRunUsageResumeCancellable(
  run: AgentRun,
  expectedVersion: AggregateVersion,
): void {
  assertExpectedVersion(run, expectedVersion);
  if (run.usageResume?.status !== "scheduled") {
    reject("unsupported-transition", "This agent is not set to resume at reset.");
  }
}
