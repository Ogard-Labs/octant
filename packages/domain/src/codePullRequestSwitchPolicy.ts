import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_MS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_SIGNALS,
  type CodeProjectPullRequestAutoFixFailure,
  type PullRequestBabysitRules,
  type CodeProjectPullRequestAutoFixPauseReason,
  type CodeProjectPullRequestAutoFixRecorded,
  type CodeProjectPullRequestAutoFixStopReason,
  type CodeProjectPullRequestAutoFixWakeResult,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestMergeWhenReadyRecorded,
  type CodeProjectPullRequestForgeTarget,
  type CodeProjectPullRequestWatchRecorded,
  type CodeProjectPullRequestWatchSignal,
  type CodeProjectPullRequestWatchStopReason,
  type CodeProjectPullRequestWatchUntil,
  type CheckoutThreadFollowUp,
} from "@octant/contracts";
import type { PullRequestLinkRecord } from "./pullRequestIdentityPolicy";

export const PULL_REQUEST_HANDOFF_HEADING = "Pull request updates\n";
export function readyPullRequestNotice(headSha: string): string {
  return `ready to merge at ${headSha}`;
}

/**
 * The follow-up line that offers Merge when ready on a linked issue's open
 * pull request. The person turns it on; nothing here merges.
 */
export const MERGE_WHEN_READY_OFFER =
  "is open for its linked issue. Turn on Merge when ready to land it once its checks pass.";
export const AUTO_FIX_OFFER =
  "was opened by this thread. Start Auto-fix to watch it and fix failing checks.";

export function autoFixOfferFor(input: {
  readonly threadId: string;
  readonly link: Pick<
    PullRequestLinkRecord,
    "status" | "threadIds" | "repositoryOwner" | "repositoryName" | "number"
  >;
  readonly autoFixOn: boolean;
}): { readonly ref: string; readonly line: string } | undefined {
  const { link, threadId, autoFixOn } = input;
  if (
    autoFixOn ||
    link.status !== "active" ||
    link.threadIds.length !== 1 ||
    String(link.threadIds[0]) !== String(threadId)
  )
    return undefined;
  const ref = `${link.repositoryOwner}/${link.repositoryName}#${link.number}`;
  return { ref, line: `${ref} ${AUTO_FIX_OFFER}` };
}

export function isPullRequestOfferLine(line: string): boolean {
  return line.endsWith(` ${AUTO_FIX_OFFER}`) || line.endsWith(` ${MERGE_WHEN_READY_OFFER}`);
}

const OFFERED_PULL_REQUEST = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#(\d+) /;

/** The GitHub pull request an offer's line names; nothing for any other line. */
export function pullRequestOfferTarget(line: string):
  | {
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    }
  | undefined {
  const named = isPullRequestOfferLine(line) ? OFFERED_PULL_REQUEST.exec(line) : null;
  const [, repositoryOwner, repositoryName, number] = named ?? [];
  return repositoryOwner === undefined || repositoryName === undefined || number === undefined
    ? undefined
    : { repositoryOwner, repositoryName, number: Number(number) };
}

export function pullRequestHandoffHasNotice(lines: readonly string[], ref: string): boolean {
  const prefix = `${ref.toLowerCase()} `;
  return lines.some(
    (line) => line.toLowerCase().startsWith(prefix) && !isPullRequestOfferLine(line),
  );
}

export function pullRequestHandoffLines(reason: string | undefined): string[] {
  return reason?.startsWith(PULL_REQUEST_HANDOFF_HEADING)
    ? reason.slice(PULL_REQUEST_HANDOFF_HEADING.length).split("\n")
    : [];
}

export function followUpAwaitsPerson(
  followUp: Pick<CheckoutThreadFollowUp, "state" | "origin" | "reason"> | undefined,
): boolean {
  if (followUp?.state !== "open") return false;
  if (followUp.origin !== "automatic") return true;
  const lines = pullRequestHandoffLines(followUp.reason);
  return lines.length === 0 || lines.some((line) => !line.endsWith(` ${AUTO_FIX_OFFER}`));
}

export function withoutPullRequestHandoffLine(reason: string, line: string): string | undefined {
  const lines = pullRequestHandoffLines(reason);
  if (!lines.includes(line)) return reason;
  const kept = lines.filter((entry) => entry !== line);
  return kept.length === 0 ? undefined : PULL_REQUEST_HANDOFF_HEADING + kept.join("\n");
}

/**
 * Offers for a pull request can coexist. A notice supersedes both offers.
 * Repeating an existing line leaves the follow-up untouched.
 */
export function withPullRequestHandoffLine(
  previous: string | undefined,
  key: string,
  line: string,
): string | undefined {
  const lines = pullRequestHandoffLines(previous);
  if (lines.includes(line)) return undefined;
  if (line.endsWith(` ${AUTO_FIX_OFFER}`)) {
    // An optional offer must never hide a failure on this or another pull request.
    if (pullRequestHandoffHasNotice(lines, key)) return undefined;
    if (lines.length === 0 && previous)
      return PULL_REQUEST_HANDOFF_HEADING + previous + "\n" + line;
  }
  const prefix = `${key.toLowerCase()} `;
  const offer = isPullRequestOfferLine(line);
  const kept = lines.filter(
    (entry) => !entry.toLowerCase().startsWith(prefix) || (offer && isPullRequestOfferLine(entry)),
  );
  return PULL_REQUEST_HANDOFF_HEADING + [...kept, line].join("\n");
}

export type PullRequestMergeWhenReadyFold =
  | { readonly status: "off" }
  | {
      readonly status: "on";
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly headSha: string;
      readonly enabledAt: string;
    }
  | { readonly status: "merged"; readonly observedAt: string }
  | { readonly status: "turned-off-by-forge"; readonly observedAt: string };

export interface PullRequestAutoFixWakeFold {
  readonly at: string;
  readonly headSha: string;
  readonly failures: ReadonlyArray<CodeProjectPullRequestAutoFixFailure>;
  readonly attempt: number;
  readonly result: CodeProjectPullRequestAutoFixWakeResult;
}

export type PullRequestAutoFixFold =
  | { readonly status: "off" }
  | {
      readonly status: "on";
      readonly threadId: string;
      readonly enabledAt: string;
      readonly babysit?: PullRequestBabysitRules;
      /** Each finding sent for the current head, even if another wake sent different findings. */
      readonly handled?: { readonly headSha: string; readonly failures: ReadonlySet<string> };
      /** Started wakes per failure identity since the switch was last turned on. */
      readonly attempts: ReadonlyMap<string, number>;
      readonly feedbackWakes: number;
      readonly lastWake?: PullRequestAutoFixWakeFold;
    }
  | {
      readonly status: "stopped";
      readonly threadId: string;
      readonly reason: CodeProjectPullRequestAutoFixStopReason;
      readonly babysit?: PullRequestBabysitRules;
      readonly readyHeadSha?: string;
      readonly feedbackWakes?: number;
      readonly stoppedAt: string;
    };

export interface PullRequestWatchWakeFold {
  readonly headSha: string;
  readonly signals: ReadonlyArray<CodeProjectPullRequestWatchSignal>;
  readonly result: CodeProjectPullRequestAutoFixWakeResult;
}

export type PullRequestWatchFold =
  | { readonly status: "off" }
  | {
      readonly status: "on";
      readonly threadId: string;
      readonly enabledAt: string;
      /** Persisted stop mode: `checks` disables the watch once checks settle; absent/`merged` watches until settled/unwatched. */
      readonly until?: CodeProjectPullRequestWatchUntil;
      /** Signal identities that need no wake: the baseline and every started wake's. */
      readonly seen: ReadonlySet<string>;
      /** The review decision the thread last heard about, from the baseline or a wake. */
      readonly reviewDecision?: string;
      /** Wakes that started a turn since the watch was last turned on. */
      readonly wakes: number;
      readonly lastWake?: PullRequestWatchWakeFold;
    }
  | {
      readonly status: "stopped";
      readonly threadId: string;
      readonly reason: CodeProjectPullRequestWatchStopReason;
      readonly stoppedAt: string;
    };

export interface PullRequestSwitchFold {
  readonly target: CodeProjectPullRequestForgeTarget;
  readonly mergeWhenReady: PullRequestMergeWhenReadyFold;
  readonly autoFix: PullRequestAutoFixFold;
  readonly watch: PullRequestWatchFold;
}

export type PullRequestSwitchEvent =
  | {
      readonly kind: "merge-when-ready";
      readonly occurredAt: string;
      readonly record: CodeProjectPullRequestMergeWhenReadyRecorded;
    }
  | {
      readonly kind: "auto-fix";
      readonly occurredAt: string;
      readonly record: CodeProjectPullRequestAutoFixRecorded;
    }
  | {
      readonly kind: "watch";
      readonly occurredAt: string;
      readonly record: CodeProjectPullRequestWatchRecorded;
    };

/**
 * One pull request's identity as a map key. GitHub owner and repository
 * names are case-insensitive, so two spellings are one pull request.
 */
/**
 * A switch's key, `projectId:path#number` with the path lowercased. A GitHub
 * target's path is its `owner/name`, so its key is unchanged.
 */
export function pullRequestSwitchKey(
  target:
    | CodeProjectPullRequestForgeTarget
    | {
        readonly projectId: CodeProjectPullRequestForgeTarget["projectId"];
        readonly repositoryPath: string;
        readonly number: number;
      },
): string {
  const path =
    "repositoryPath" in target
      ? target.repositoryPath
      : `${target.repositoryOwner}/${target.repositoryName}`;
  const prefix = "forge" in target && target.forge === "gitlab" ? "gitlab:" : "";
  return `${prefix}${String(target.projectId)}:${path.toLowerCase()}#${target.number}`;
}

export function failureIdentity(failure: CodeProjectPullRequestAutoFixFailure): string {
  return `${failure.kind}:${failure.key}`;
}

function isReviewFeedback(failure: CodeProjectPullRequestAutoFixFailure): boolean {
  return failure.kind === "feedback" || failure.kind === "review-thread";
}

function failureSignature(failures: ReadonlyArray<CodeProjectPullRequestAutoFixFailure>): string {
  return failures.map(failureIdentity).toSorted().join("\n");
}

export function emptyPullRequestSwitchFold(
  target: CodeProjectPullRequestForgeTarget,
): PullRequestSwitchFold {
  return {
    target,
    mergeWhenReady: { status: "off" },
    autoFix: { status: "off" },
    watch: { status: "off" },
  };
}

/** Applies one journaled switch event. Replaying every event in order rebuilds the state. */
export function applyPullRequestSwitchEvent(
  fold: PullRequestSwitchFold,
  event: PullRequestSwitchEvent,
): PullRequestSwitchFold {
  if (event.kind === "merge-when-ready") {
    const change = event.record.change;
    const mergeWhenReady: PullRequestMergeWhenReadyFold =
      change.kind === "enabled"
        ? {
            status: "on",
            method: change.method,
            headSha: change.headSha,
            enabledAt: event.occurredAt,
          }
        : change.kind === "disabled"
          ? { status: "off" }
          : change.kind === "merged"
            ? { status: "merged", observedAt: event.occurredAt }
            : { status: "turned-off-by-forge", observedAt: event.occurredAt };
    return { ...fold, mergeWhenReady };
  }
  if (event.kind === "watch") {
    return { ...fold, watch: applyPullRequestWatchRecord(fold.watch, event) };
  }
  const { change, threadId } = event.record;
  if (change.kind === "enabled") {
    // A fresh switch gets a fresh budget: the person chose to try again.
    return {
      ...fold,
      autoFix: {
        status: "on",
        threadId: String(threadId),
        enabledAt: event.occurredAt,
        attempts: new Map(),
        feedbackWakes: 0,
        ...(change.babysit === undefined ? {} : { babysit: change.babysit }),
      },
    };
  }
  if (change.kind === "disabled") return { ...fold, autoFix: { status: "off" } };
  if (change.kind === "stopped") {
    return {
      ...fold,
      autoFix: {
        status: "stopped",
        threadId: String(threadId),
        reason: change.reason,
        ...(fold.autoFix.status !== "off" && fold.autoFix.babysit
          ? { babysit: fold.autoFix.babysit, feedbackWakes: fold.autoFix.feedbackWakes }
          : {}),
        ...(change.readyHeadSha === undefined ? {} : { readyHeadSha: change.readyHeadSha }),
        stoppedAt: event.occurredAt,
      },
    };
  }
  if (fold.autoFix.status !== "on") return fold;
  const attempts = new Map(fold.autoFix.attempts);
  const handled =
    fold.autoFix.babysit && change.result === "started"
      ? new Set(
          fold.autoFix.handled?.headSha === change.headSha ? fold.autoFix.handled.failures : [],
        )
      : undefined;
  // Only a wake that started a turn spent an attempt; a refused one never
  // reached the agent.
  let feedbackWakes = fold.autoFix.feedbackWakes;
  if (change.result === "started") {
    if (fold.autoFix.babysit && change.failures.some(isReviewFeedback)) feedbackWakes++;
    for (const failure of change.failures) {
      const identity = failureIdentity(failure);
      attempts.set(identity, (attempts.get(identity) ?? 0) + 1);
      handled?.add(identity);
    }
  }
  return {
    ...fold,
    autoFix: {
      ...fold.autoFix,
      attempts,
      feedbackWakes,
      ...(handled ? { handled: { headSha: change.headSha, failures: handled } } : {}),
      lastWake: {
        at: event.occurredAt,
        headSha: change.headSha,
        failures: change.failures,
        attempt: change.attempt,
        result: change.result,
      },
    },
  };
}

export interface PullRequestAutoFixObservation {
  readonly state: "open" | "merged" | "closed";
  readonly headSha: string;
  readonly babysitReady?: boolean;
  readonly failures: ReadonlyArray<CodeProjectPullRequestAutoFixFailure>;
}

export type PullRequestAutoFixDecision =
  | { readonly kind: "confirm-stall"; readonly signature: string }
  | { readonly kind: "idle" }
  | { readonly kind: "paused"; readonly reason: CodeProjectPullRequestAutoFixPauseReason }
  | { readonly kind: "stop"; readonly reason: CodeProjectPullRequestAutoFixStopReason }
  | {
      readonly kind: "wake";
      readonly attempt: number;
      readonly failures: ReadonlyArray<CodeProjectPullRequestAutoFixFailure>;
    };

/**
 * What Auto-fix does with one observation of its pull request.
 *
 * - A merged or closed pull request stops it.
 * - No failure, or the same failures on the same head it already woke a turn
 *   for, is idle in ordinary Auto-fix. A babysitter hands remaining failures
 *   to the person after two quiet observations of the same head and failures. A wake that
 *   never started a turn (refused, or never sent) is tried again, because
 *   the reason is usually transient.
 * - A failure that already spent the attempt limit stops it, so a fix that
 *   keeps failing goes back to the person instead of looping.
 * - Otherwise it wakes, unless the person is typing in the thread or a turn
 *   is running there; then it holds the wake for a later observation.
 */
export function decidePullRequestAutoFix(input: {
  readonly fold: PullRequestAutoFixFold;
  readonly observation: PullRequestAutoFixObservation;
  readonly turnActive: boolean;
  readonly personTyping: boolean;
  /** Attempts per failure from Settings; absent is the default three. */
  readonly maxAttempts?: number;
  readonly maxFeedbackWakes?: number;
  readonly priorStall?: string;
}): PullRequestAutoFixDecision {
  const { fold, observation } = input;
  if (fold.status !== "on") return { kind: "idle" };
  if (observation.state === "merged") return { kind: "stop", reason: "merged" };
  if (observation.state === "closed") return { kind: "stop", reason: "closed" };
  if (observation.failures.length === 0) {
    if (fold.babysit && observation.babysitReady && !input.turnActive) {
      return { kind: "stop", reason: "ready" };
    }
    return { kind: "idle" };
  }
  const handled = fold.handled;
  const failures =
    handled?.headSha === observation.headSha
      ? observation.failures.filter((failure) => !handled.failures.has(failureIdentity(failure)))
      : observation.failures;
  if (failures.length === 0) {
    if (!fold.babysit || input.turnActive || input.personTyping) return { kind: "idle" };
    const signature = JSON.stringify([
      observation.headSha,
      ...observation.failures.map(failureIdentity).toSorted(),
    ]);
    return input.priorStall === signature
      ? { kind: "stop", reason: "needs-help" }
      : { kind: "confirm-stall", signature };
  }
  // A repair may push a new head before it resolves the review. Recheck its result after the turn.
  if (fold.babysit && input.turnActive) return { kind: "paused", reason: "turn-active" };
  if (
    fold.babysit &&
    failures.some(isReviewFeedback) &&
    fold.feedbackWakes >= (input.maxFeedbackWakes ?? CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES)
  ) {
    return { kind: "stop", reason: "feedback-limit" };
  }
  if (
    fold.lastWake !== undefined &&
    fold.lastWake.result === "started" &&
    fold.lastWake.headSha === observation.headSha &&
    failureSignature(fold.lastWake.failures) === failureSignature(observation.failures)
  ) {
    return { kind: "idle" };
  }
  const spent = Math.max(
    ...failures.map((failure) => fold.attempts.get(failureIdentity(failure)) ?? 0),
  );
  if (spent >= (input.maxAttempts ?? CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS)) {
    return { kind: "stop", reason: "attempt-limit" };
  }
  if (input.turnActive) return { kind: "paused", reason: "turn-active" };
  if (input.personTyping) return { kind: "paused", reason: "person-typing" };
  return { kind: "wake", attempt: spent + 1, failures };
}

export function watchSignalIdentity(signal: CodeProjectPullRequestWatchSignal): string {
  return `${signal.kind}:${signal.key}`;
}

function applyPullRequestWatchRecord(
  fold: PullRequestWatchFold,
  event: Extract<PullRequestSwitchEvent, { kind: "watch" }>,
): PullRequestWatchFold {
  const { change, threadId } = event.record;
  if (change.kind === "enabled") {
    // A fresh watch gets a fresh budget and starts from what was true when the
    // person allowed it, so it never wakes for that.
    const decision = change.baseline.find((signal) => signal.kind === "review-decision");
    return {
      status: "on",
      threadId: String(threadId),
      enabledAt: event.occurredAt,
      ...(change.until === undefined ? {} : { until: change.until }),
      seen: new Set(
        change.baseline
          .filter((signal) => signal.kind !== "review-decision")
          .map(watchSignalIdentity),
      ),
      ...(decision === undefined ? {} : { reviewDecision: decision.key }),
      wakes: 0,
    };
  }
  if (change.kind === "mode-updated") {
    return fold.status === "on" ? { ...fold, until: change.until } : fold;
  }
  if (change.kind === "disabled") return { status: "off" };
  if (change.kind === "stopped") {
    return {
      status: "stopped",
      threadId: String(threadId),
      reason: change.reason,
      stoppedAt: event.occurredAt,
    };
  }
  if (fold.status !== "on") return fold;
  const lastWake = { headSha: change.headSha, signals: change.signals, result: change.result };
  // Only a wake that started a turn told the thread anything; a refused one
  // is tried again on the next pass.
  if (change.result !== "started") return { ...fold, lastWake };
  const seen = new Set(fold.seen);
  let reviewDecision = fold.reviewDecision;
  for (const signal of change.signals) {
    if (signal.kind === "review-decision") reviewDecision = signal.key;
    else seen.add(watchSignalIdentity(signal));
  }
  return {
    ...fold,
    seen,
    ...(reviewDecision === undefined ? {} : { reviewDecision }),
    wakes: fold.wakes + 1,
    lastWake,
  };
}

/** What a watch reads of its pull request on one pass. Forge text stays out. */
export interface PullRequestWatchObservation {
  readonly state: "open" | "merged" | "closed";
  readonly headSha: string;
  /** Every check on the head: `passed` and `failed` only once none is still running. */
  readonly checks: "none" | "pending" | "passed" | "failed";
  readonly reviewDecision?: "approved" | "changes-requested" | "review-required";
  readonly conflicting: boolean;
  readonly reviews: ReadonlyArray<{ readonly id: string; readonly at: string }>;
  readonly comments: ReadonlyArray<{ readonly id: string; readonly at: string }>;
  /** The base requires an up-to-date branch and the head lacks its commits; absent when unknown. */
  readonly behind?: boolean;
  /** A workflow run on the head waits for a person's approval on the forge. */
  readonly workflowApproval?: boolean;
  /** Times the merge queue removed the pull request, other than the host's own removals or a merge. */
  readonly queueRemovals?: ReadonlyArray<{ readonly id: string; readonly at: string }>;
  /** A merged pull request's merge commit, when the forge names one. */
  readonly mergeCommit?: string;
}

export type PullRequestWatchDecision =
  | { readonly kind: "idle" }
  | { readonly kind: "paused"; readonly reason: CodeProjectPullRequestAutoFixPauseReason }
  | { readonly kind: "stop"; readonly reason: CodeProjectPullRequestWatchStopReason }
  | {
      readonly kind: "wake";
      readonly wake: number;
      readonly signals: ReadonlyArray<CodeProjectPullRequestWatchSignal>;
    };

/**
 * What is already settled, decided, conflicting, behind, or awaiting approval
 * when a watch begins. It is
 * journaled with the watch so neither the first pass nor a replay after a
 * restart wakes the thread for it. Reviews and comments need no baseline:
 * only those posted after the watch began wake it.
 */
export function pullRequestWatchBaseline(
  observation: PullRequestWatchObservation,
): ReadonlyArray<CodeProjectPullRequestWatchSignal> {
  const baseline: CodeProjectPullRequestWatchSignal[] = [];
  if (observation.checks === "passed" || observation.checks === "failed") {
    baseline.push({ kind: `checks-${observation.checks}`, key: observation.headSha });
  }
  if (observation.reviewDecision !== undefined) {
    baseline.push({ kind: "review-decision", key: observation.reviewDecision });
  }
  if (observation.conflicting) baseline.push({ kind: "conflict", key: observation.headSha });
  else if (observation.behind === true) {
    baseline.push({ kind: "behind", key: observation.headSha });
  }
  if (observation.workflowApproval === true) {
    baseline.push({ kind: "workflow-approval", key: observation.headSha });
  }
  return baseline;
}

/**
 * Whether a watch has outlived its lifetime (from Settings; absent is three
 * days); checked even while it cannot observe.
 */
export function pullRequestWatchExpired(
  fold: PullRequestWatchFold,
  now: string,
  lifetimeMs: number = CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_MS,
): boolean {
  return fold.status === "on" && Date.parse(now) - Date.parse(fold.enabledAt) >= lifetimeMs;
}

/**
 * What a thread's watch on its pull request does with one observation.
 *
 * - A merged or closed pull request wakes it one last time with only that
 *   news, then ends it. With no wake left, past its lifetime, or once that
 *   final wake has started a turn, it ends with no wake. Its lifetime or its
 *   wake budget running out also ends it.
 * - Settled checks wake once per head and outcome; a conflict, a branch
 *   behind its base (never while it conflicts) and a workflow run awaiting
 *   approval once per head; a review, comment or merge queue removal once
 *   per id (and only if it happened after the watch began); and the review
 *   decision whenever it differs from the one the thread last heard.
 *   Everything new on one pass goes into one wake.
 * - A wake that never started a turn is tried again and spends nothing.
 * - Otherwise it wakes, unless a turn runs in the thread or the person is
 *   typing there; then it holds the wake for a later pass.
 */
export function decidePullRequestWatch(input: {
  readonly fold: PullRequestWatchFold;
  readonly observation: PullRequestWatchObservation;
  readonly now: string;
  readonly turnActive: boolean;
  readonly personTyping: boolean;
  /** Started wakes before the watch ends, from Settings; absent is ten. */
  readonly maxWakes?: number;
  /** The watch's lifetime, from Settings; absent is three days. */
  readonly lifetimeMs?: number;
}): PullRequestWatchDecision {
  const { fold, observation } = input;
  if (fold.status !== "on") return { kind: "idle" };
  const noWakeLeft = fold.wakes >= (input.maxWakes ?? CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES);
  if (observation.state === "merged" || observation.state === "closed") {
    const final: CodeProjectPullRequestWatchSignal =
      observation.state === "merged"
        ? { kind: "merged", key: (observation.mergeCommit ?? observation.headSha).slice(0, 512) }
        : { kind: "closed", key: observation.headSha.slice(0, 512) };
    if (
      fold.seen.has(watchSignalIdentity(final)) ||
      noWakeLeft ||
      pullRequestWatchExpired(fold, input.now, input.lifetimeMs)
    ) {
      return { kind: "stop", reason: observation.state };
    }
    if (input.turnActive) return { kind: "paused", reason: "turn-active" };
    if (input.personTyping) return { kind: "paused", reason: "person-typing" };
    return { kind: "wake", wake: fold.wakes + 1, signals: [final] };
  }
  if (pullRequestWatchExpired(fold, input.now, input.lifetimeMs)) {
    return { kind: "stop", reason: "expired" };
  }
  if (noWakeLeft) return { kind: "stop", reason: "wake-limit" };
  const since = Date.parse(fold.enabledAt);
  const current: CodeProjectPullRequestWatchSignal[] = [];
  if (observation.checks === "passed" || observation.checks === "failed") {
    current.push({ kind: `checks-${observation.checks}`, key: observation.headSha });
  }
  if (
    observation.reviewDecision !== undefined &&
    observation.reviewDecision !== fold.reviewDecision
  ) {
    current.push({ kind: "review-decision", key: observation.reviewDecision });
  }
  if (observation.conflicting) current.push({ kind: "conflict", key: observation.headSha });
  else if (observation.behind === true) {
    current.push({ kind: "behind", key: observation.headSha });
  }
  if (observation.workflowApproval === true) {
    current.push({ kind: "workflow-approval", key: observation.headSha });
  }
  for (const removal of observation.queueRemovals ?? []) {
    if (Date.parse(removal.at) > since) {
      current.push({ kind: "merge-queue-removed", key: removal.id.slice(0, 512) });
    }
  }
  for (const review of observation.reviews) {
    if (Date.parse(review.at) > since) current.push({ kind: "review", key: review.id });
  }
  for (const comment of observation.comments) {
    if (Date.parse(comment.at) > since) current.push({ kind: "comment", key: comment.id });
  }
  const signals = current
    .filter((signal) => !fold.seen.has(watchSignalIdentity(signal)))
    .slice(0, MAX_CODE_PROJECT_PULL_REQUEST_WATCH_SIGNALS);
  if (signals.length === 0) return { kind: "idle" };
  if (input.turnActive) return { kind: "paused", reason: "turn-active" };
  if (input.personTyping) return { kind: "paused", reason: "person-typing" };
  return { kind: "wake", wake: fold.wakes + 1, signals };
}
