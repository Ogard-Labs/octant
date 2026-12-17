import { createHash } from "node:crypto";
import { Schema } from "effect";
import { UtcTimestamp, decodeUtcTimestamp } from "@octant/contracts";
import { ScriptedWorkflowDigest } from "@octant/contracts/scripted-workflows";
import {
  hasScriptedWorkflowDeadlinePassed,
  isScriptedWorkflowAtOrBefore,
} from "@octant/domain/scripted-workflow-policy";
import type {
  ForgePullRequestHistoryWindow,
  ForgePullRequestSwitchObservation,
} from "../code/forgePullRequestPorts";

const HistoryCondition = Schema.Literals(["review", "merge-queue-removed"]);
const Condition = Schema.Literals([
  "merged",
  "closed",
  "checks-passed",
  "checks-failed",
  "checks-settled",
  "behind",
  "conflict",
  "review",
  "merge-queue-removed",
  "workflow-approval",
]);
export type ScriptedWorkflowPullRequestCondition = typeof Condition.Type;

const MAX_HISTORY_IDS = 50;
const MAX_APPROVAL_NAMES = 10;
const HistoryIds = Schema.Array(ScriptedWorkflowDigest).check(Schema.isMaxLength(MAX_HISTORY_IDS));

const HistoryEvidence = Schema.Struct({
  kind: Schema.Literal("history"),
  until: HistoryCondition,
  observedAt: UtcTimestamp,
  totalCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ids: HistoryIds,
  eligibleIds: HistoryIds,
}).check(
  Schema.makeFilter(({ ids, eligibleIds, totalCount }) => {
    const rawIds = new Set(ids);
    return (
      totalCount >= ids.length &&
      rawIds.size === ids.length &&
      new Set(eligibleIds).size === eligibleIds.length &&
      eligibleIds.every((id) => rawIds.has(id))
    );
  }),
);

const WaitEvidence = Schema.Union([
  HistoryEvidence,
  Schema.Struct({
    kind: Schema.Literal("approvals"),
    until: Schema.Literal("workflow-approval"),
    observedAt: UtcTimestamp,
    head: ScriptedWorkflowDigest,
    names: Schema.Array(ScriptedWorkflowDigest).check(Schema.isMaxLength(MAX_APPROVAL_NAMES)),
  }),
  Schema.Struct({
    kind: Schema.Literal("matched"),
    until: Condition,
    observedAt: UtcTimestamp,
    at: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("observation-gap"),
    until: HistoryCondition,
    observedAt: UtcTimestamp,
  }),
]);
export type ScriptedWorkflowPullRequestWaitEvidence = typeof WaitEvidence.Type;

const decodeEvidence = Schema.decodeUnknownSync(WaitEvidence, { onExcessProperty: "error" });

export function readScriptedWorkflowPullRequestWaitEvidence(
  value: unknown,
): ScriptedWorkflowPullRequestWaitEvidence | undefined {
  try {
    return decodeEvidence(value);
  } catch {
    return undefined;
  }
}

function timestamp(value: string | undefined): UtcTimestamp | undefined {
  if (value === undefined) return undefined;
  try {
    return decodeUtcTimestamp(new Date(value).toISOString());
  } catch {
    return undefined;
  }
}

function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

type ObservedPullRequest = Extract<ForgePullRequestSwitchObservation, { status: "observed" }>;
type HistoryCursor = Extract<ScriptedWorkflowPullRequestWaitEvidence, { kind: "history" }>;
type ApprovalCursor = Extract<ScriptedWorkflowPullRequestWaitEvidence, { kind: "approvals" }>;
type Matched = Extract<ScriptedWorkflowPullRequestWaitEvidence, { kind: "matched" }>;

function matched(
  until: ScriptedWorkflowPullRequestCondition,
  observedAt: UtcTimestamp,
  at = observedAt,
): Matched {
  return { kind: "matched", until, observedAt, at };
}

function evaluateHistory(
  until: HistoryCursor["until"],
  observation: ObservedPullRequest,
  observedAt: UtcTimestamp,
  previous: HistoryCursor | undefined,
): ScriptedWorkflowPullRequestWaitEvidence | undefined {
  const window: ForgePullRequestHistoryWindow | undefined =
    until === "review" ? observation.evidence?.reviews : observation.evidence?.queueRemovals;
  const records =
    until === "review" ? observation.activity?.reviews : observation.activity?.queueRemovals;
  if (window === undefined || records === undefined) return undefined;
  const { ids, totalCount } = window;
  const rawIds = new Set(ids);
  if (
    ids.length > MAX_HISTORY_IDS ||
    rawIds.size !== ids.length ||
    !Number.isSafeInteger(totalCount) ||
    totalCount < ids.length
  )
    return undefined;
  const events = new Map<string, UtcTimestamp>();
  for (const record of records) {
    const at = timestamp(record.at);
    if (!rawIds.has(record.id) || at === undefined) return undefined;
    const id = digest(record.id);
    if (events.has(id)) return undefined;
    events.set(id, at);
  }
  const cursor: HistoryCursor = {
    kind: "history",
    until,
    observedAt,
    totalCount,
    ids: ids.map(digest),
    eligibleIds: [...events.keys()],
  };
  if (previous === undefined) return cursor;

  if (
    totalCount === previous.totalCount &&
    cursor.ids.length === previous.ids.length &&
    cursor.ids.every((id, index) => id === previous.ids[index]) &&
    cursor.eligibleIds.length === previous.eligibleIds.length &&
    cursor.eligibleIds.every((id, index) => id === previous.eligibleIds[index])
  )
    return undefined;
  const priorIds = new Set(previous.ids);
  const priorEligible = new Set(previous.eligibleIds);
  const firstOverlap = cursor.ids.findIndex((id) => priorIds.has(id));
  const covered = new Set(firstOverlap === -1 ? [] : cursor.ids.slice(firstOverlap));
  const priorIsComplete = previous.ids.length === previous.totalCount;
  const newTime = [...events]
    .filter(([id, at]) => {
      if (priorEligible.has(id)) return false;
      // A submitted review can keep the ID of its unsent draft. Queue
      // removals already present in the raw window do not become new activity.
      if (priorIds.has(id)) return until === "review";
      return priorIsComplete || covered.has(id) || (at > previous.observedAt && at <= observedAt);
    })
    .map(([, at]) => at)
    .sort()[0];
  if (newTime !== undefined) return matched(until, observedAt, newTime);

  // The bounded suffix can turn over exactly without dropping any new rows.
  // Only net growth beyond the entire disjoint suffix proves a coverage gap.
  if (firstOverlap === -1 && totalCount - previous.totalCount > ids.length) {
    return { kind: "observation-gap", until, observedAt };
  }
  return cursor;
}

function evaluateApprovals(
  observation: ObservedPullRequest,
  observedAt: UtcTimestamp,
  previous: ApprovalCursor | undefined,
): ScriptedWorkflowPullRequestWaitEvidence | undefined {
  const coverage = observation.evidence?.workflowApprovals;
  const approvalNames = observation.activity?.awaitingApproval;
  if (
    coverage === undefined ||
    approvalNames === undefined ||
    approvalNames.length > MAX_APPROVAL_NAMES
  ) {
    return undefined;
  }
  const head = digest(observation.headSha);
  const names = [...new Set(approvalNames.map(digest))].sort();
  if (previous?.head === head && names.some((name) => !previous.names.includes(name))) {
    return matched("workflow-approval", observedAt);
  }
  // Absence cannot be read from a partial snapshot or from another commit.
  if (coverage !== "complete" || observation.activity?.awaitingApprovalUnnamed !== undefined)
    return undefined;
  if (previous?.head === head && names.length === previous.names.length) return undefined;
  return { kind: "approvals", until: "workflow-approval", observedAt, head, names };
}

/** Evaluate one authorized observation. The host retains the prior evidence when this returns nothing. */
export function evaluateScriptedWorkflowPullRequestObservation(input: {
  readonly until: ScriptedWorkflowPullRequestCondition;
  readonly observation: ForgePullRequestSwitchObservation;
  readonly observedAt: string;
  readonly previous?: ScriptedWorkflowPullRequestWaitEvidence | undefined;
  readonly deadline?: string | undefined;
}): ScriptedWorkflowPullRequestWaitEvidence | undefined {
  const { until, observation } = input;
  const previous = input.previous?.until === until ? input.previous : undefined;
  const observedAt = timestamp(input.observedAt);
  if (
    observation.status !== "observed" ||
    observedAt === undefined ||
    !isScriptedWorkflowAtOrBefore(observedAt, input.deadline) ||
    (previous !== undefined && observedAt < previous.observedAt) ||
    previous?.kind === "matched" ||
    previous?.kind === "observation-gap"
  )
    return undefined;

  const activity = observation.activity;
  switch (until) {
    case "merged":
    case "closed":
      return observation.state === until
        ? matched(until, observedAt, timestamp(observation.stateAt))
        : undefined;
    case "behind":
      return observation.state === "open" && activity?.behind === true && !activity.conflicting
        ? matched(until, observedAt)
        : undefined;
    case "conflict":
      return observation.state === "open" && activity?.conflicting === true
        ? matched(until, observedAt)
        : undefined;
    case "checks-passed":
      return activity?.checks === "passed" ? matched(until, observedAt) : undefined;
    case "checks-failed":
      return activity?.checks === "failed" ? matched(until, observedAt) : undefined;
    case "checks-settled":
      return activity?.checks === "passed" || activity?.checks === "failed"
        ? matched(until, observedAt)
        : undefined;
    case "review":
    case "merge-queue-removed":
      return evaluateHistory(
        until,
        observation,
        observedAt,
        previous?.kind === "history" ? previous : undefined,
      );
    case "workflow-approval":
      return evaluateApprovals(
        observation,
        observedAt,
        previous?.kind === "approvals" ? previous : undefined,
      );
  }
}

export type ScriptedWorkflowPullRequestWaitDecision =
  | { readonly outcome: "waiting" | "timed-out" }
  | { readonly outcome: "failed"; readonly reason: string }
  | {
      readonly outcome: "done";
      readonly value: {
        readonly signal: ScriptedWorkflowPullRequestCondition;
        readonly at: UtcTimestamp;
      };
    };

/** Use committed evidence so recovery after the deadline can still settle an on-time match. */
export function settleScriptedWorkflowPullRequestWait(input: {
  readonly evidence?: ScriptedWorkflowPullRequestWaitEvidence | undefined;
  readonly now: string;
  readonly deadline?: string | undefined;
}): ScriptedWorkflowPullRequestWaitDecision {
  const { evidence, now, deadline } = input;
  if (evidence !== undefined && isScriptedWorkflowAtOrBefore(evidence.observedAt, deadline)) {
    if (evidence.kind === "matched")
      return { outcome: "done", value: { signal: evidence.until, at: evidence.at } };
    if (evidence.kind === "observation-gap") {
      return {
        outcome: "failed",
        reason:
          "observation-gap: The forge history lost coverage after the wait's last observation.",
      };
    }
  }
  return { outcome: hasScriptedWorkflowDeadlinePassed(now, deadline) ? "timed-out" : "waiting" };
}
