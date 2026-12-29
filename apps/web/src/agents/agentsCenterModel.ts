import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AgentRunCenterSummary,
  AgentRunCenterStatusFilter,
  AgentRunUsageQuality,
  ThreadRoute,
} from "@octant/contracts";
import type { AgentRunCenterQueryInput } from "@octant/client-runtime/agent-run-client";
import {
  accessLevelReceiptName,
  AGENT_RUN_CAPACITY_WAITING_REASON,
  AGENT_RUN_DEPENDENCY_WAITING_REASON,
  AGENT_RUN_POOL_WAITING_REASON,
  AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
  isAgentRunActiveStatus,
  receiptCapabilitiesText,
} from "@octant/domain";

export type AgentsCenterStatusFilter = AgentRunCenterStatusFilter;
export type AgentsCenterModeFilter = AgentRunCenterQueryInput["mode"];

export interface AgentsCenterThreadTarget {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** When present, open the Code child worktree thread instead of the parent. */
  readonly childThreadId?: string;
}

const usageQualityLabels: Record<AgentRunUsageQuality, string> = {
  "provider-reported": "Usage reported by the provider",
  estimated: "Usage is an estimate",
  unavailable: "No usage reported",
  stale: "Usage may be out of date",
};

export function agentRunUsageQualityLabel(quality: AgentRunUsageQuality): string {
  return usageQualityLabels[quality];
}

export function agentRunAuthoritySummary(authority: AgentRunCenterSummary["authority"]): string {
  // Only a helper started at Auto records a reviewer: Octant Shield answers
  // its prompts first. No other level records one.
  const reviewed =
    authority.reviewer !== undefined && authority.executionPolicy === "approval-gated";
  const level = accessLevelReceiptName(authority.executionPolicy, reviewed);
  // How long an approval lasts is left out: the record always names one value,
  // while the computer's setting, Strict and the provider decide it.
  return `${level}${reviewed ? " · Octant Shield reviews" : ""} · ${receiptCapabilitiesText(authority)}`;
}

export function agentRunWorkspaceLabel(kind: AgentRunCenterSummary["workspaceKind"]): string {
  if (kind === THREAD_WORKSPACE.text) return "No folder access";
  if (kind === THREAD_WORKSPACE.folder) return "Project folder";
  return "Agent worktree";
}

export function agentRunRouteLabel(
  summary: AgentRunCenterSummary,
  nameOf: (providerInstanceId: string, modelId: string) => string,
): string {
  const { route } = summary;
  const requested = nameOf(
    String(route.requestedProviderInstanceId),
    String(route.requestedModelId),
  );
  const ran = nameOf(String(route.executionProviderInstanceId), String(route.executionModelId));
  const models =
    route.executionModelId === route.requestedModelId &&
    route.executionProviderInstanceId === route.requestedProviderInstanceId
      ? requested
      : `${requested} → ${ran}`;
  if (!route.poolDerived) return models;
  if (route.selectionKind === "fallback") return `${models} · pool fallback`;
  if (route.selectionKind === "requested") return `${models} · pool`;
  return `${models} · pool waiting`;
}

export function agentRunAcknowledgementLabel(
  acknowledgement: AgentRunCenterSummary["resultAcknowledgement"],
): string | undefined {
  if (!acknowledgement.required) return undefined;
  return acknowledgement.acknowledged ? "Acknowledged" : "Needs acknowledgement";
}

/** The host's own words for why a run stopped or waits, as a person reads them. */
const REASON_WORDS: Readonly<Record<string, string>> = {
  [AGENT_RUN_CAPACITY_WAITING_REASON]: "Waiting for a free place",
  [AGENT_RUN_PROVIDER_SLOT_WAITING_REASON]: "Waiting for its provider to take another request",
  [AGENT_RUN_DEPENDENCY_WAITING_REASON]: "Starts when the runs it comes after finish.",
  [AGENT_RUN_POOL_WAITING_REASON]:
    "None of the models it may use could take it. Ask the thread to start it again.",
  "host-restart": "Recovered after Octant restarted",
  "journal-replay": "Recovered from saved history",
  "provider-reconnect": "Waiting after provider reconnect",
  "restart-without-resumable-execution": "Stopped when Octant restarted. Retry to run it again.",
  "Managed AgentRun turn exceeded its runtime deadline.":
    "Reached its working-time limit. Retry or Resume starts the time again. Waiting for your approval or answer does not count.",
  "tools-unsupported":
    "Its provider could not run Octant's tools when it was to start. Retry to run it again.",
  "provider-unavailable": "Its provider was not available. Retry to run it again.",
  "context-unavailable": "What it was to read was not available. Retry to run it again.",
  "capacity-unavailable": "It waited too long for a free place. Retry to run it again.",
  "spend-ceiling-exhausted": "The spending limit is reached.",
  "workspace-unavailable": "Its folder was not available. Retry to run it again.",
  "authority-drift": "What it may do changed before it could go on. Retry to run it again.",
  "approval-or-extension-drift":
    "An approval or extension it relied on changed. Retry to run it again.",
  "resume-unavailable": "It could not pick up where it left off. Retry to run it again.",
  "provider-process-death": "Its provider stopped unexpectedly.",
  "managed-session-completed-without-result": "It ended without leaving an answer.",
  "settlement-persistence-failure": "Octant could not save its result. Retry to run it again.",
  "dependency-failed": "An agent it came after failed, so it did not run.",
  "dependency-cancelled": "An agent it came after was cancelled, so it did not run.",
  "dependency-missing": "An agent it came after is gone, so it did not run.",
};

/** Codes whose message is an id or a fault of the host's own, which says nothing to a person. */
const REASON_WITHOUT_DETAIL = /^(?:dependency-|settlement-persistence-failure)/;

const REASON_CODE = /^([a-z]+(?:-[a-z]+)+)(?:: ([\s\S]+))?$/;

export interface AgentRunWait {
  readonly lifecycleStatus: string;
  readonly recoveryReason?: string | undefined;
  readonly heldBeforeStart?: true | undefined;
  readonly startsByItself?: true | undefined;
  readonly usageLimit?: unknown;
}

/** Whether a waiting run needs someone: one the host starts by itself waits for no one. */
export function agentRunWaitsOnPerson(run: AgentRunWait): boolean {
  return run.lifecycleStatus === "waiting" && run.startsByItself !== true;
}

/** Whether Resume does anything for a waiting run: one the host is about to start has no session. */
export function agentRunWaitTakesResume(run: AgentRunWait): boolean {
  return (
    run.lifecycleStatus === "waiting" &&
    !(run.heldBeforeStart === true && run.startsByItself === true)
  );
}

/** One sentence or two on what a waiting run waits for, and what happens next. */
export function agentRunWaitingLine(run: AgentRunWait): string | undefined {
  if (run.lifecycleStatus !== "waiting") return undefined;
  const known =
    agentRunRecoveryLabel(run.recoveryReason) ??
    (run.usageLimit === undefined ? undefined : "Waiting for its provider's usage limit to reset");
  if (known === undefined) return run.startsByItself === true ? "It goes on by itself." : undefined;
  if (run.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON) return known;
  const cause = /[.!?]$/.test(known) ? known : `${known}.`;
  if (run.startsByItself === true)
    return `${cause} It ${run.heldBeforeStart === true ? "starts" : "goes on"} by itself.`;
  return run.heldBeforeStart === true ? `${cause} It is on hold until you resume it.` : cause;
}

/** Why a finished run's result is not in its thread, when the host has met the same refusal twice. */
export function agentRunResultHeldLine(run: {
  readonly resultHeldBecause?: string | undefined;
}): string | undefined {
  return run.resultHeldBecause === undefined
    ? undefined
    : `Its result has not reached the thread yet, and Octant keeps trying. ${run.resultHeldBecause}`;
}

export function agentRunRecoveryLabel(recoveryReason: string | undefined): string | undefined {
  if (recoveryReason === undefined) return undefined;
  const words = REASON_WORDS[recoveryReason];
  if (words !== undefined) return words;
  const coded = REASON_CODE.exec(recoveryReason);
  if (coded === null) return recoveryReason;
  const [, code = "", detail] = coded;
  if (detail !== undefined && !REASON_WITHOUT_DETAIL.test(code)) return detail;
  // A code this build has no words for still reads as words.
  return (
    REASON_WORDS[code] ?? `${code.charAt(0).toUpperCase()}${code.slice(1).replaceAll("-", " ")}.`
  );
}

export function agentRunCenterThreadTarget(
  summary: AgentRunCenterSummary,
): AgentsCenterThreadTarget {
  if (summary.mode === THREAD_ROUTE.checkout && summary.childThreadId !== undefined) {
    return {
      mode: THREAD_ROUTE.checkout,
      threadId: String(summary.parentThreadId),
      childThreadId: String(summary.childThreadId),
    };
  }
  return { mode: summary.mode, threadId: String(summary.parentThreadId) };
}

export function agentRunCommandFailureMessage(input: {
  readonly reason?: string;
  readonly message?: string;
}): string {
  if (input.message !== undefined && input.message.length > 0) return input.message;
  if (input.reason === "stale-version") {
    return "This run changed on this computer. Refresh and retry against the latest version.";
  }
  if (input.reason === "unsupported-transition") {
    return "That control action is not supported for this run in its current state.";
  }
  if (input.reason === "unauthorized") return "You are not authorized to control this run.";
  return "That action was refused.";
}

export function agentRunTransportFailureMessage(error: unknown, fallback: string): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

export interface AgentsCenterClientFilters {
  readonly status: AgentsCenterStatusFilter;
  readonly mode: NonNullable<AgentsCenterModeFilter>;
  readonly projectId?: string;
  readonly providerInstanceId?: string;
  readonly parentThreadId?: string;
  readonly search: string;
}

export function buildAgentsCenterServerQuery(
  filters: AgentsCenterClientFilters,
  limit: number,
  cursor?: string,
): AgentRunCenterQueryInput {
  const trimmedSearch = filters.search.trim();
  return {
    status: filters.status,
    mode: filters.mode,
    limit,
    ...(filters.projectId === undefined ? {} : { projectId: filters.projectId }),
    ...(filters.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: filters.providerInstanceId }),
    ...(filters.parentThreadId === undefined
      ? {}
      : { parentThreadId: filters.parentThreadId as never }),
    ...(trimmedSearch.length === 0 ? {} : { search: trimmedSearch }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

export function filterAgentsCenterRows(
  rows: ReadonlyArray<AgentRunCenterSummary>,
  filters: AgentsCenterClientFilters,
): ReadonlyArray<AgentRunCenterSummary> {
  const query = filters.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.status === "active" && !isAgentRunActiveStatus(row.lifecycleStatus)) return false;
    if (filters.status === "history" && isAgentRunActiveStatus(row.lifecycleStatus)) return false;
    if (filters.mode !== "all" && row.mode !== filters.mode) return false;
    if (filters.projectId !== undefined && String(row.projectId ?? "") !== filters.projectId) {
      return false;
    }
    if (
      filters.providerInstanceId !== undefined &&
      row.route.requestedProviderInstanceId !== filters.providerInstanceId
    ) {
      return false;
    }
    if (
      filters.parentThreadId !== undefined &&
      String(row.parentThreadId) !== filters.parentThreadId
    ) {
      return false;
    }
    if (query.length === 0) return true;
    const haystack =
      `${row.task} ${row.role} ${row.parentThreadTitle} ${row.lifecycleStatus}`.toLowerCase();
    return haystack.includes(query);
  });
}
