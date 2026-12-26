import {
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES,
  type PullRequestBabysitStatus,
} from "@octant/contracts";
import type { ForgeObservation } from "@octant/plugin-host/ports/forge";
import type {
  ForgeAutoFixFailureDetail,
  ForgePullRequestActivity,
  ForgePullRequestSwitchReads,
  ForgePullRequestSwitchObservation,
} from "./forgePullRequestPorts";

function trusted(role: string | undefined) {
  return role === "member" || role === "bot";
}

export function gitlabCheckSnoozeOnly(reads: ForgePullRequestSwitchReads) {
  return (
    reads.checkSnooze === true &&
    !reads.activity &&
    !reads.failures &&
    !reads.babysit &&
    !reads.additionalBabysit?.length &&
    !reads.waitEvidence &&
    !reads.switchActivity
  );
}

/** Partial reads can report new activity but never prove a merge is ready. */
export function gitlabSwitchObservation(
  result: ForgeObservation,
  reads: ForgePullRequestSwitchReads,
): ForgePullRequestSwitchObservation {
  if (result.status !== "observed")
    return { status: "unavailable", ...(result.reason === "signed-out" && { disconnected: true }) };
  const { changeRequest: mr, checks, activity, unresolvedThreads, reviewDecision } = result;
  if (!mr.headSha || !mr.forgeId || !activity) return { status: "unavailable" };
  const conflicting = mr.mergeability === "conflicting";
  const behind = !conflicting && activity.behind;
  const jobs = checks.filter((job) => job.state !== "skipped");
  const blocked = jobs
    .filter((job) => job.state === "awaiting-approval" && job.required)
    .map((job) => job.name);
  const failed = jobs.filter((job) => job.state === "failed");
  const waiting =
    activity.workflowApproval || blocked.length > 0 || jobs.some((job) => job.state === "pending");
  const checksState: ForgePullRequestActivity["checks"] =
    !activity.checksComplete || waiting || mr.checks === "pending"
      ? "pending"
      : mr.checks === "failing" || failed.some((job) => job.required)
        ? "failed"
        : mr.checks === "passing"
          ? "passed"
          : "none";
  // An unavailable pipeline can carry a synthetic pending job. It proves no head.
  const checkSnooze =
    reads.checkSnooze &&
    activity.checksComplete &&
    jobs.length > 0 &&
    !jobs.some((job) => job.required && job.state === "cancelled") &&
    mr.checks !== undefined &&
    checksState !== "none"
      ? checksState
      : undefined;
  const snapshot = {
    status: "observed",
    state: mr.state,
    headSha: mr.headSha,
    pullRequestNodeId: mr.forgeId,
    headBranch: mr.headBranch,
    baseBranch: mr.baseBranch,
    autoMergeEnabled: result.autoMerge,
    waitingOn: [],
    ...(checkSnooze && { checkSnooze }),
  } as const;
  if (gitlabCheckSnoozeOnly(reads)) return { ...snapshot, failures: [] };
  const selected = jobs.filter((job) => job.required || reads.babysit?.checks === "all");
  const selectedPassed =
    activity.checksComplete &&
    !activity.workflowApproval &&
    (reads.babysit?.checks !== "all" || selected.length > 0) &&
    selected.every((job) => job.state === "passed") &&
    mr.checks !== "pending" &&
    mr.checks !== "failing" &&
    (selected.length === 0 || mr.checks === "passing");
  const threads = unresolvedThreads.filter((thread) => !thread.resolved && !thread.outdated);
  const failures: ForgeAutoFixFailureDetail[] = [];
  if (reads.failures && mr.state === "open") {
    for (const name of new Set(
      selected.filter((job) => job.state === "failed").map((job) => job.name),
    )) {
      failures.push({
        failure: { kind: "check", key: name.slice(0, 512) },
        detail: "GitLab job failed. Read its trace with ci-logs.",
      });
    }
    for (const thread of threads) {
      if (!trusted(thread.authorRole)) continue;
      failures.push({
        failure: { kind: "review-thread", key: thread.id },
        detail: `${thread.author}: ${thread.excerpt}`,
      });
    }
    if (conflicting)
      failures.push({
        failure: { kind: "conflict", key: "base" },
        detail: "The source and target branches conflict.",
      });
    if (behind)
      failures.push({
        failure: { kind: "behind", key: "base" },
        detail:
          "GitLab requires an up-to-date source branch. Merge the target branch into it without rewriting history.",
      });
  }
  const reviewClear =
    activity.reviewComplete && (reviewDecision === "approved" || reviewDecision === "none");
  const label = reads.babysit?.requiredLabel;
  const labelPresent = !label || mr.labels?.includes(label) === true;
  const ready =
    mr.state === "open" &&
    activity.complete === true &&
    activity.mergeBlockers?.length === 0 &&
    mr.mergeability === "mergeable" &&
    !mr.draft &&
    !behind &&
    reviewClear &&
    labelPresent &&
    selectedPassed &&
    activity.discussionsComplete &&
    unresolvedThreads.length === 0 &&
    failures.length === 0;
  const blocker: PullRequestBabysitStatus = mr.draft
    ? "draft"
    : !labelPresent
      ? "label"
      : !reviewClear
        ? "approval"
        : threads.some((thread) => !trusted(thread.authorRole))
          ? "outside-review"
          : !selectedPassed
            ? "checks"
            : "repository";
  const events: ForgePullRequestActivity = {
    checks: checksState,
    failedChecks: failed.map((job) => job.name),
    conflicting,
    behind,
    ...(activity.reviewComplete &&
      reviewDecision !== "none" && {
        reviewDecision: reviewDecision === "pending" ? "review-required" : reviewDecision,
      }),
    reviews: [],
    comments: activity.comments.map(({ id, author, at, body, authorRole, threadId }) => ({
      id,
      author,
      at,
      body,
      ...(trusted(authorRole) &&
        !threads.some((thread) => thread.id === threadId) && { trustedFeedback: true as const }),
    })),
    awaitingApproval: blocked,
    queueRemovals: activity.queueRemovals.map(({ id, at, reason }) => ({
      id,
      at,
      reason: reason ?? "",
    })),
    ...(activity.mergeCommit && { merged: { commit: activity.mergeCommit } }),
  };
  return {
    ...snapshot,
    failures: failures.slice(0, MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES),
    activity: events,
    train: { queued: mr.queue?.kind === "merge-train", enqueues: activity.queueEnqueues ?? [] },
    ...(reads.babysit && { babysitReady: ready, ...(!ready && { babysitBlocker: blocker }) }),
  };
}

type Activity = Extract<ForgePullRequestSwitchObservation, { status: "observed" }>;
type Removal = NonNullable<ForgePullRequestActivity["queueRemovals"]>[number];

/**
 * A confirmed exit may reach us before the system note. Record the interval
 * in the opaque wake identity, so replay can recognize the delayed note too.
 * A failed observation never changes the last confirmed queue membership.
 */
export class GitlabTrainWatch {
  #queuedAt: number | undefined;
  #pending: (Removal & { readonly start: number }) | undefined;

  observe(
    result: Activity,
    activity: ForgePullRequestActivity,
    seen: ReadonlySet<string>,
    now: string,
    cancelledAt?: string,
  ): ForgePullRequestActivity {
    const train = result.train;
    if (!train || result.state !== "open") return activity;
    const cancelled = cancelledAt ? Date.parse(cancelledAt) : -1;
    const intervals: Array<{ start: number; end: number }> = [];
    for (const key of seen) {
      const match = /^merge-queue-removed:exit:(\d+):(\d+)$/u.exec(key);
      if (match) intervals.push({ start: Number(match[1]), end: Number(match[2]) });
    }
    const enqueues = train.enqueues.map((note) => Date.parse(note.at));
    const covers = (start: number, end: number, time: number) =>
      time >= start && time <= end && !enqueues.some((at) => at > start && at < time);
    const removals = (activity.queueRemovals ?? []).filter((note) => {
      const time = Date.parse(note.at);
      if (time <= cancelled) return false;
      return !intervals.some(({ start, end }) => covers(start, end, time));
    });
    if (
      this.#pending &&
      (seen.has(`merge-queue-removed:${this.#pending.id}`) ||
        cancelled >= Date.parse(this.#pending.at))
    )
      this.#pending = undefined;
    if (train.queued) {
      this.#queuedAt = Date.parse(now);
    } else if (this.#queuedAt !== undefined) {
      const start = this.#queuedAt;
      if (start > cancelled) {
        this.#pending = { start, id: `exit:${start}:${Date.parse(now)}`, at: now, reason: "" };
      }
      this.#queuedAt = undefined;
    }
    const pending = this.#pending;
    if (
      pending &&
      removals.some((note) => covers(pending.start, Date.parse(pending.at), Date.parse(note.at)))
    )
      this.#pending = undefined;
    return { ...activity, queueRemovals: this.#pending ? [...removals, this.#pending] : removals };
  }
}
