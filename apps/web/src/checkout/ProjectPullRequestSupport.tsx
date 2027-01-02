import { ReviewTestSkips } from "./NewTestSkipNotice";
import { ownerMergeUnlockCopy, type PullRequestReviewClient } from "@octant/client-runtime";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestForge,
  type CodeProjectPullRequestFreshness,
  type CheckoutProjectPullRequestLinkedThread,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestSwitchesView,
  type ThreadId,
  type PullRequestCheckCounts,
  type PullRequestReviewTarget,
} from "@octant/contracts";
import { useState } from "react";
import { PullRequestControlsUnavailableError } from "@octant/client-runtime/checkout-thread-client";
import type { StatusTone } from "@octant/theme/status-presentation";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { PullRequestHandBackSwitch, usePullRequestHandBack } from "./PullRequestReviewerSettings";

/** What the dock's review and the page's reading pane both say about a pull request. */

export function pullRequestControlsLoadMessage(error: unknown): string | undefined {
  return error instanceof PullRequestControlsUnavailableError ? error.message : undefined;
}

export const CHECK_STATE_LABELS: Record<
  CodeProjectPullRequestDetailObserved["checks"][number]["state"],
  string
> = {
  success: "Passing",
  failure: "Failing",
  pending: "Pending",
  neutral: "Neutral",
  unknown: "Unknown",
};

export const CHECK_STATE_TONES: Record<
  CodeProjectPullRequestDetailObserved["checks"][number]["state"],
  StatusTone
> = {
  success: "positive",
  failure: "negative",
  pending: "progress",
  neutral: "neutral",
  unknown: "neutral",
};

export function PullRequestSwitches(props: {
  /** The page's status column: captions as text in a tooltip, not a paragraph under each. */
  readonly compact?: boolean;
  readonly detail: CodeProjectPullRequestDetailObserved;
  readonly freshness: CodeProjectPullRequestFreshness;
  readonly linkedThreads: ReadonlyArray<CheckoutProjectPullRequestLinkedThread>;
  readonly mergeMethod: CodeProjectPullRequestMergeMethod;
  readonly switches: CodeProjectPullRequestSwitchesView;
  readonly onMergeWhenReady?: (
    enabled: boolean,
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  readonly onAutoFix?: (
    enabled: boolean,
    threadId: ThreadId,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  readonly pullRequestReviewClient?: PullRequestReviewClient;
  readonly pullRequestTarget?: PullRequestReviewTarget;
  /** Merge permissions and wording follow the request's forge. */
  readonly forge?: CodeProjectPullRequestForge;
}) {
  const { detail, switches } = props;
  const gitlab = props.forge === "gitlab";
  const [pending, setPending] = useState<"merge-when-ready" | "auto-fix">();
  const [changed, setChanged] = useState<"merge-when-ready" | "auto-fix">();
  const [confirmingMergeWhenReady, setConfirmingMergeWhenReady] = useState(false);
  const [cancelledOptions, setCancelledOptions] =
    useState<CodeProjectPullRequestDetailObserved["mergeOptions"]>();
  const [refusal, setRefusal] = useState<{
    readonly switch: "merge-when-ready" | "auto-fix";
    readonly outcome: Exclude<CodeProjectPullRequestSwitchOutcome, { status: "applied" }>;
  }>();
  const autoFixThread =
    switches.autoFix.status === "off"
      ? props.linkedThreads[0]
      : props.linkedThreads.find(
          (thread) =>
            switches.autoFix.status !== "off" &&
            String(thread.threadId) === String(switches.autoFix.threadId),
        );
  const open = detail.pullRequestState === "open" || detail.pullRequestState === "draft";
  // The switch read can discover a drop after the detail was fetched.
  // A later detail may find that someone turned auto-merge back on in GitLab.
  const { mergeWhenReady } = switches;
  const mergeWhenReadyOn =
    mergeWhenReady.status === "on" ||
    (detail.mergeOptions !== cancelledOptions &&
      mergesWhenReady({ detail, freshness: props.freshness, gitlab, switches }));
  // GitLab says who may merge: turning it on needs merge rights, and turning
  // it off is also open to the author, whom only GitLab's own answer names.
  // Nothing is left to switch on once the request is merged or closed. One that is
  // still on stays, and one turned off here stays, so focus keeps its place.
  const mergeWhenReadyShown =
    (open || mergeWhenReadyOn || changed === "merge-when-ready") &&
    (!gitlab ||
      (mergeWhenReadyOn
        ? detail.mergeOptions?.viewerMayCancelAutoMerge !== false
        : detail.mergeOptions !== undefined && detail.mergeOptions.viewerMayMerge !== false));
  const autoFixOn = switches.autoFix.status === "on";
  const rebaseBeforeAutoMerge =
    gitlab && !mergeWhenReadyOn && detail.mergeOptions?.rebaseNeeded === true
      ? "Rebase the branch and review the new head before turning on Merge when ready."
      : undefined;
  const mergeWhenReadyBlocked =
    props.onMergeWhenReady === undefined
      ? "This computer cannot change Merge when ready."
      : !open && !mergeWhenReadyOn
        ? gitlab
          ? "Only an open merge request can merge when ready."
          : "Only an open pull request can merge when ready."
        : detail.headSha === "" && !mergeWhenReadyOn
          ? gitlab
            ? "Refresh the detail to read the merge request's head first."
            : "Refresh the detail to read the pull request's head first."
          : rebaseBeforeAutoMerge;
  const noun = gitlab ? "merge request" : "pull request";
  const autoFixShown =
    (open || autoFixOn || changed === "auto-fix") && (!gitlab || props.onAutoFix !== undefined);
  const autoFixText = autoFixCopy(
    switches.autoFix,
    autoFixThread?.title,
    switches.autoFixAttempts,
    props.forge,
  );
  const autoFixBlocked =
    props.onAutoFix === undefined
      ? "This computer cannot change Auto-fix."
      : autoFixThread === undefined
        ? `Link a thread to this ${noun} to use Auto-fix.`
        : !open && !autoFixOn
          ? `Only an open ${noun} can be fixed automatically.`
          : undefined;

  async function change(
    which: "merge-when-ready" | "auto-fix",
    run: () => Promise<CodeProjectPullRequestSwitchOutcome>,
  ): Promise<void> {
    setPending(which);
    setChanged(which);
    setRefusal(undefined);
    try {
      const outcome = await run();
      if (outcome.status !== "applied") {
        setRefusal({ switch: which, outcome });
      } else if (
        gitlab &&
        which === "merge-when-ready" &&
        outcome.view.mergeWhenReady.status === "off"
      ) {
        setCancelledOptions(detail.mergeOptions);
      }
    } catch {
      setRefusal({ switch: which, outcome: { status: "unavailable", reason: "unavailable" } });
    } finally {
      setPending(undefined);
    }
  }

  const handBack = usePullRequestHandBack(
    gitlab ? undefined : props.pullRequestReviewClient,
    props.pullRequestTarget,
    autoFixThread?.threadId,
  );
  const handBackShown =
    !gitlab &&
    props.pullRequestReviewClient !== undefined &&
    props.pullRequestTarget !== undefined &&
    (open || handBack.on);

  if (!mergeWhenReadyShown && !autoFixShown && !handBackShown) return null;
  const mergeWhenReadyText = gitlab
    ? (rebaseBeforeAutoMerge ??
      gitlabMergeWhenReadyCopy(
        mergeWhenReadyOn ? "on" : mergeWhenReady.status,
        detail.number,
        detail.mergeOptions?.train === true,
      ))
    : mergeWhenReadyCopy(mergeWhenReady);

  return (
    <section
      aria-label="Automatic actions"
      className="code-pr-review__section code-pr-review__switches"
      data-compact={props.compact === true ? "true" : undefined}
    >
      <header className="code-pr-review__section-header">
        {props.compact === true ? (
          <h2 className="oct-nav-group">Automatic actions</h2>
        ) : (
          <h2>Automatic actions</h2>
        )}
      </header>
      {mergeWhenReadyShown && (
        <div className="code-pr-review__switch">
          <div className="code-pr-review__switch-text" title={mergeWhenReadyText}>
            <strong id="code-pr-review-merge-when-ready">Merge when ready</strong>
            <p id="code-pr-review-merge-when-ready-status" role="status">
              {mergeWhenReadyText}
            </p>
          </div>
          <OctantSwitch
            checked={mergeWhenReadyOn}
            describedBy="code-pr-review-merge-when-ready-status"
            disabled={mergeWhenReadyBlocked !== undefined || pending !== undefined}
            {...(mergeWhenReadyBlocked === undefined
              ? {}
              : { disabledReason: mergeWhenReadyBlocked })}
            label="Merge when ready"
            onCheckedChange={(checked) => {
              const run = props.onMergeWhenReady;
              if (run === undefined) return;
              // Turning it on hands the merge to the forge, so it asks first, as a
              // merge does; turning it off is immediate.
              if (checked) {
                setConfirmingMergeWhenReady(true);
                return;
              }
              void change("merge-when-ready", () => run(false, props.mergeMethod, detail.headSha));
            }}
          />
        </div>
      )}
      {mergeWhenReadyShown && confirmingMergeWhenReady && rebaseBeforeAutoMerge === undefined ? (
        <div
          aria-label="Confirm Merge when ready"
          className="code-pr-review__merge-confirmation octant-card"
          role="region"
          onKeyDown={(event) => {
            if (event.key === "Escape" && pending === undefined) {
              event.preventDefault();
              event.stopPropagation();
              setConfirmingMergeWhenReady(false);
            }
          }}
        >
          {gitlab ? (
            <>
              <strong>Merge merge request !{detail.number} when ready?</strong>
              <p>
                GitLab merges the head you reviewed ({detail.headSha.slice(0, 7)}) once its pipeline
                passes, using {MERGE_METHOD_COPY[props.mergeMethod]}. A new push turns it off.
              </p>
            </>
          ) : (
            <>
              <strong>Merge pull request #{detail.number} when ready?</strong>
              <p>
                GitHub merges the head you reviewed ({detail.headSha.slice(0, 7)}) once its required
                checks and reviews pass, using {MERGE_METHOD_COPY[props.mergeMethod]}. A new push
                turns it off.
              </p>
            </>
          )}
          {props.freshness.status === "fresh" ? <ReviewTestSkips detail={detail} /> : null}
          <div className="code-pr-review__actions">
            <OctantButton
              autoFocus
              disabled={pending !== undefined}
              onClick={() => setConfirmingMergeWhenReady(false)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={pending !== undefined}
              onClick={() => {
                const run = props.onMergeWhenReady;
                if (run === undefined) return;
                setConfirmingMergeWhenReady(false);
                void change("merge-when-ready", () => run(true, props.mergeMethod, detail.headSha));
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Merge when ready
            </OctantButton>
          </div>
        </div>
      ) : null}
      {autoFixShown && (
        <div className="code-pr-review__switch">
          <div className="code-pr-review__switch-text" title={autoFixText}>
            <strong>Auto-fix</strong>
            <p id="code-pr-review-auto-fix-status" role="status">
              {autoFixText}
            </p>
          </div>
          <OctantSwitch
            checked={autoFixOn}
            describedBy="code-pr-review-auto-fix-status"
            disabled={autoFixBlocked !== undefined || pending !== undefined}
            {...(autoFixBlocked === undefined ? {} : { disabledReason: autoFixBlocked })}
            label="Auto-fix"
            onCheckedChange={(checked) => {
              const run = props.onAutoFix;
              if (run === undefined || autoFixThread === undefined) return;
              void change("auto-fix", () => run(checked, autoFixThread.threadId));
            }}
          />
        </div>
      )}
      {handBackShown ? <PullRequestHandBackSwitch disabled={!open} handBack={handBack} /> : null}
      {refusal === undefined ? null : (
        /* ui-boundary-exception: compact-status */
        <p
          className="code-pr-review__merge-result code-pr-review__merge-result--refused"
          role="alert"
        >
          {switchRefusalCopy(refusal.switch, refusal.outcome, props.forge)}
        </p>
      )}
    </section>
  );
}

export const MERGE_METHOD_COPY: Record<CodeProjectPullRequestMergeMethod, string> = {
  merge: "a merge commit",
  squash: "squash and merge",
  rebase: "rebase and merge",
};

export function mergeWhenReadyCopy(
  state: CodeProjectPullRequestSwitchesView["mergeWhenReady"],
): string {
  if (state.status === "off") {
    return "Off. Turn on to let GitHub merge this pull request once its required checks and reviews pass.";
  }
  if (state.status === "merged") return "GitHub merged this pull request.";
  if (state.status === "turned-off-by-forge") {
    return "GitHub turned auto-merge off. Turn it on again if you still want it.";
  }
  const waits = state.waitingOn.map((wait) =>
    wait === "checks" ? "checks" : wait === "reviews" ? "reviews" : "a merge conflict",
  );
  return waits.length === 0
    ? "On. GitHub merges once required checks and reviews pass."
    : `On. Waiting on ${waits.join(" and ")}.`;
}

/** Merge when ready on a GitLab merge request, which is GitLab's own auto-merge. */
export function gitlabMergeWhenReadyCopy(
  status: CodeProjectPullRequestSwitchesView["mergeWhenReady"]["status"],
  number: number,
  train: boolean,
): string {
  if (status === "off") {
    return "Off. Turn on to let GitLab merge this merge request once its pipeline passes.";
  }
  if (status === "merged") return `GitLab merged !${String(number)}.`;
  if (status === "turned-off-by-forge") {
    return `GitLab turned off Merge when ready for !${String(number)}.`;
  }
  return train
    ? "On. It waits in GitLab's merge train and lands when the train reaches it."
    : "On. GitLab merges it once its pipeline passes.";
}

/** Why Merge when ready did not change on a GitLab merge request. */
export function gitlabSwitchRefusalCopy(
  outcome: Exclude<CodeProjectPullRequestSwitchOutcome, { status: "applied" }>,
): string {
  if (outcome.status === "owner-unlock-required") {
    return `Merge when ready did not change. ${ownerMergeUnlockCopy(outcome).replace(" Nothing merged.", "")}`;
  }
  if (outcome.status === "unsupported" || outcome.status === "unavailable") {
    return "Merge when ready did not change: GitLab could not be reached or did not answer.";
  }
  switch (outcome.reason) {
    case "not-authorized":
      return "Only a window on this computer can change Merge when ready on GitLab.";
    case "not-open":
      return "Merge when ready did not change. The merge request is no longer open.";
    case "stale":
      return "The merge request changed since this review. Refresh and try again.";
    case "method-not-allowed":
      return "This project does not allow that merge method on GitLab.";
    default:
      return "GitLab couldn't update Merge when ready. Refresh to check its status.";
  }
}

export function autoFixCopy(
  state: CodeProjectPullRequestSwitchesView["autoFix"],
  threadTitle: string | undefined,
  attempts: number = CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  forge?: CodeProjectPullRequestForge,
): string {
  const thread = threadTitle === undefined ? "the linked thread" : `“${threadTitle}”`;
  const tries = attempts === 1 ? "1 try" : `${attempts} tries`;
  if (state.status === "off") {
    return `Off. Turn on to let ${thread} fix failed checks, review comments, and merge conflicts, up to ${tries} each.`;
  }
  if (state.status === "stopped") {
    if (state.reason === "ready")
      return `Babysitting finished. ${state.readyHeadSha ? state.readyHeadSha.slice(0, 12) : "The observed head"} met your merge conditions.`;
    if (state.reason === "needs-help")
      return "The repair turn finished and the same commit still has unresolved failures. Review the thread before restarting.";
    if (state.reason === "feedback-limit")
      return "The watch reached its feedback turn limit. Review the new feedback before restarting.";
    if (state.reason === "attempt-limit") {
      return `Stopped after ${tries} on the same failure. Look at the thread, then turn it on again.`;
    }
    const noun = forge === "gitlab" ? "merge request" : "pull request";
    if (state.reason === "merged") return `Stopped: the ${noun} merged.`;
    if (state.reason === "closed") return `Stopped: the ${noun} was closed.`;
    if (state.reason === "authority-lost") {
      return "The watch stopped because it lost access to the project or the paired device session.";
    }
    return "Stopped: the thread is archived or no longer available.";
  }
  if (state.pausedFor === "person-typing") return "On. Waiting while you type in the thread.";
  if (state.pausedFor === "turn-active") {
    return "On. Waiting for the thread's current turn to finish.";
  }
  if (state.lastWake !== undefined) {
    const result =
      state.lastWake.result === "started"
        ? "woke the thread"
        : state.lastWake.result === "unmarked"
          ? "could not mark the thread as reading outside content, so it sent nothing"
          : "tried to wake the thread, which refused the turn";
    return `On. Last ${result} ${formatUpdatedAt(state.lastWake.at)} (try ${state.lastWake.attempt} of ${attempts}).`;
  }
  if (state.babysit)
    return `Babysitting until ${state.babysit.checks} checks pass, reviews are clear, and the branch can merge${state.babysit.requiredLabel ? ` with the label “${state.babysit.requiredLabel}”` : ""}.`;
  return `On. Watching for failed checks, review comments, and merge conflicts for ${thread}.`;
}

export function switchRefusalCopy(
  which: "merge-when-ready" | "auto-fix",
  outcome: Exclude<CodeProjectPullRequestSwitchOutcome, { status: "applied" }>,
  forge?: CodeProjectPullRequestForge,
): string {
  if (forge === "gitlab" && which === "merge-when-ready") return gitlabSwitchRefusalCopy(outcome);
  const host = forge === "gitlab" ? "GitLab" : "GitHub";
  const noun = forge === "gitlab" ? "merge request" : "pull request";
  const name = which === "merge-when-ready" ? "Merge when ready" : "Auto-fix";
  if (outcome.status === "owner-unlock-required") {
    return `${name} did not change. ${ownerMergeUnlockCopy(outcome).replace(" Nothing merged.", "")}`;
  }
  if (outcome.status === "unsupported") {
    if (which === "auto-fix") return `Auto-fix is unavailable for this ${noun}.`;
    return "Merge when ready is unsupported: this repository does not allow auto-merge. Turn it on in the repository's GitHub settings, or merge by hand.";
  }
  if (outcome.status === "unavailable") {
    const reason =
      outcome.reason === "unauthenticated"
        ? `${host} authentication is unavailable`
        : outcome.reason === "disconnected"
          ? `${host} could not be reached`
          : `the ${host} command is unavailable`;
    return `${name} did not change: ${reason}.`;
  }
  if (outcome.reason === "already-active")
    return `Auto-fix is already active for this ${noun}. Stop it before starting with different rules.`;
  const reason =
    outcome.reason === "not-authorized"
      ? "this window or device does not have access to change it"
      : outcome.reason === "not-open"
        ? `the ${noun} is no longer open`
        : outcome.reason === "stale"
          ? `the ${noun} changed since this review; refresh and try again`
          : outcome.reason === "thread-not-linked"
            ? `the thread is not linked to this ${noun} or is not available`
            : outcome.reason === "method-not-allowed"
              ? "the repository does not allow the selected merge method"
              : `${host} rejected the change`;
  return `${name} did not change: ${reason}.`;
}

export function StaleTag(props: { readonly section: string }) {
  return (
    <span className="code-pr-review__stale" role="note">
      Stale · {props.section} could not be refreshed from GitHub
    </span>
  );
}

export function freshnessCopy(freshness: CodeProjectPullRequestFreshness): string {
  if (freshness.status === "empty") {
    return "No GitHub detail yet. Select a pull request to load it.";
  }
  if (freshness.status === "fresh") {
    return freshness.lastSuccessfulRefreshAt === undefined
      ? "Detail is fresh."
      : `Updated ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt)}.`;
  }
  const reason =
    freshness.staleReason === "rate-limited"
      ? "GitHub rate-limited the last detail refresh"
      : freshness.staleReason === "timeout"
        ? "The last detail refresh timed out"
        : freshness.staleReason === "malformed"
          ? "The last detail refresh returned unreadable output"
          : freshness.staleReason === "disconnected"
            ? "GitHub was disconnected on the last detail refresh"
            : "The last detail refresh failed";
  const last =
    freshness.lastSuccessfulRefreshAt === undefined
      ? ""
      : ` Last success ${formatUpdatedAt(freshness.lastSuccessfulRefreshAt)}.`;
  const retry =
    freshness.retryAfter === undefined
      ? ""
      : ` Retry after ${formatUpdatedAt(freshness.retryAfter)}.`;
  return `${reason}.${last}${retry}`;
}

export function formatUpdatedAt(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? absoluteTimeFormatter.format(new Date(parsed)) : value;
}

/**
 * The checks summary in Merge status or the tab bar. A failure wins over running
 * checks, and running ones over a plain count, so the line names what a person
 * would act on first.
 */
export function checksSummary(
  checks: ReadonlyArray<{
    readonly state: CodeProjectPullRequestDetailObserved["checks"][number]["state"];
  }>,
  options?: {
    readonly checkCounts?: PullRequestCheckCounts | undefined;
    readonly truncated?: boolean | undefined;
  },
): { readonly text: string; readonly state: "success" | "failure" | "pending" | "unknown" } {
  if (checks.length === 0) return { text: "No checks", state: "unknown" };
  const countedTotal = options?.checkCounts?.total;
  const truncated = options?.truncated === true || (countedTotal ?? 0) > checks.length;
  const total = Math.max(checks.length, countedTotal ?? 0);
  // Every check that was read is one of the total. More than were read is a
  // plus on the total, or on the count when it is all of what was read.
  const counted = (count: number, word: string): string => {
    const allRead = truncated && count === checks.length;
    if (total === count) {
      return allRead
        ? `${String(count)}+ checks ${word}`
        : `${String(count)} ${count === 1 ? "check" : "checks"} ${word}`;
    }
    const totalUnknown = truncated && total === checks.length;
    return `${String(count)}${allRead ? "+" : ""} of ${String(total)}${totalUnknown ? "+" : ""} checks ${word}`;
  };
  const failing = checks.filter((check) => check.state === "failure").length;
  if (failing > 0) return { text: counted(failing, "failing"), state: "failure" };
  const running = checks.filter((check) => check.state === "pending").length;
  if (running > 0) return { text: counted(running, "running"), state: "pending" };
  // GitHub's own rollup counts neutral and skipped checks as passed.
  if (checks.every((check) => check.state === "success" || check.state === "neutral")) {
    return { text: "All checks passed", state: "success" };
  }
  return {
    text:
      truncated && (countedTotal ?? 0) <= checks.length
        ? `${String(total)}+ checks`
        : `${String(total)} checks`,
    state: "unknown",
  };
}

/** The merge methods in one order and one set of words: each names what the press does. */
export const MERGE_METHODS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  squash: "Squash and merge",
  merge: "Create merge commit",
  rebase: "Rebase and merge",
};

type PullRequestReview = CodeProjectPullRequestDetailObserved["reviews"][number];

/**
 * What each reviewer's word stands at. The forge lists reviews oldest first
 * and keeps an approval or a request for changes until the same reviewer
 * decides again or it is dismissed: a comment after it changes nothing.
 */
export function standingReviews(
  reviews: ReadonlyArray<PullRequestReview>,
): ReadonlyArray<PullRequestReview> {
  const decides = ({ state }: PullRequestReview) =>
    state === "approved" || state === "changes-requested";
  const standing = new Map<string, PullRequestReview>();
  for (const review of reviews) {
    const before = standing.get(review.author);
    const keepsBefore =
      before !== undefined && decides(before) && !decides(review) && review.state !== "dismissed";
    if (!keepsBefore) standing.set(review.author, review);
  }
  return [...standing.values()];
}

interface MergeFacts {
  readonly detail: CodeProjectPullRequestDetailObserved;
  readonly freshness: CodeProjectPullRequestFreshness;
  readonly gitlab: boolean;
  readonly switches?: CodeProjectPullRequestSwitchesView | undefined;
}

/** Whether the forge is set to merge this by itself, as the last reads tell it. */
function mergesWhenReady({ detail, freshness, gitlab, switches }: MergeFacts): boolean {
  const state = switches?.mergeWhenReady;
  if (state?.status === "on") return true;
  if (!gitlab || detail.mergeOptions?.autoMerge !== true) return false;
  if (state?.status === "turned-off-by-forge") {
    return (
      freshness.status === "fresh" && (freshness.lastSuccessfulRefreshAt ?? "") >= state.observedAt
    );
  }
  return state === undefined || state.status === "off";
}

/**
 * What speaks against merging now though the forge would allow it: a check that
 * failed or has no result, a review that is missing or asked for changes, and
 * a merge that happens by itself. While there is a reason Merge steps back to
 * a secondary button with it beside; undefined, everything is green.
 */
export function mergeCaution(
  facts: MergeFacts & {
    /** The list saw it queued or set to merge by itself. */
    readonly mergeInProgress?: boolean | undefined;
  },
): string | undefined {
  const { detail, gitlab } = facts;
  const checks = checksSummary(detail.checks, {
    checkCounts: detail.checkCounts,
    truncated: detail.checksTruncated,
  });
  const inState = (state: CodeProjectPullRequestDetailObserved["checks"][number]["state"]) =>
    detail.checks.filter((check) => check.state === state).length;
  const counted = (count: number) => (count === 1 ? "1 check" : `${String(count)} checks`);
  const waits = [
    checks.state === "failure"
      ? `${counted(inState("failure"))} failing`
      : checks.state === "pending"
        ? `${counted(inState("pending"))} still running`
        : checks.state === "unknown" && detail.checks.length > 0
          ? `${counted(inState("unknown"))} without a result`
          : undefined,
    detail.reviewDecision === "changes-requested" ||
    standingReviews(detail.reviews).some((review) => review.state === "changes-requested")
      ? "changes requested"
      : detail.reviewDecision === "pending"
        ? "a review still missing"
        : undefined,
  ].filter((part) => part !== undefined);
  const byItself =
    facts.mergeInProgress === true || mergesWhenReady(facts)
      ? `${gitlab ? "GitLab" : "GitHub"} merges it by itself when it is ready.`
      : undefined;
  const reasons = waits.length === 0 ? undefined : `${sentenceStart(waits.join(", "))}.`;
  return [reasons, byItself].filter((part) => part !== undefined).join(" ") || undefined;
}

function sentenceStart(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function mergeOutcomeCopy(
  outcome: CodeProjectPullRequestMergeOutcome,
  /** Set for a GitLab merge request, which is said as `!12` and in GitLab's words. */
  gitlab?: { readonly number: number },
): string {
  if (gitlab !== undefined) return gitlabMergeOutcomeCopy(outcome, gitlab.number);
  if (outcome.status === "merged") {
    return `Merged pull request #${outcome.number}. Refreshing its review state.`;
  }
  if (outcome.status === "queued") {
    return `GitLab added !${outcome.number} to its merge train. It lands when the train reaches it.`;
  }
  if (outcome.status === "owner-unlock-required") {
    return ownerMergeUnlockCopy(outcome);
  }
  if (outcome.status === "unavailable") {
    const reason =
      outcome.reason === "unauthenticated"
        ? "GitHub authentication is unavailable"
        : outcome.reason === "disconnected"
          ? "GitHub could not be reached"
          : "the GitHub merge command is unavailable";
    return `Merge unavailable: ${reason}.`;
  }
  const reason =
    outcome.reason === "not-authorized"
      ? "this Project is not authorized for that repository"
      : outcome.reason === "not-open"
        ? "the pull request is no longer open"
        : outcome.reason === "not-mergeable"
          ? "GitHub reports that it is not mergeable"
          : outcome.reason === "stale"
            ? "the pull request changed since this review"
            : outcome.reason === "conflict"
              ? "GitHub reported a merge conflict"
              : outcome.reason === "not-confirmed"
                ? "the merge was not confirmed"
                : outcome.reason === "checks-not-passing"
                  ? "the required checks have not all passed"
                  : outcome.reason === "checks-unknown"
                    ? "the required checks could not be read"
                    : "GitHub rejected the merge";
  return `Merge refused: ${reason}.`;
}

/**
 * A GitLab merge's answer. A new head may be one Octant made: when GitLab
 * needs the branch rebased first, Octant rebases it and merges nothing, so
 * the person reviews what the rebase produced before merging it.
 */
function gitlabMergeOutcomeCopy(
  outcome: CodeProjectPullRequestMergeOutcome,
  number: number,
): string {
  const reference = `!${String(number)}`;
  switch (outcome.status) {
    case "merged":
      return `Merged merge request ${reference}. Refreshing its review state.`;
    case "queued":
      return `GitLab added ${reference} to its merge train. It lands when the train reaches it.`;
    case "owner-unlock-required":
      return ownerMergeUnlockCopy(outcome);
    case "unavailable":
      return outcome.reason === "unauthenticated"
        ? "Merge unavailable: Octant is not signed in to GitLab."
        : "Merge unavailable: GitLab could not be reached.";
    case "refused":
      break;
  }
  if (outcome.reason === "stale") {
    return `Nothing merged: ${reference} has a new head, pushed since this review or rebased by Octant. Review the new head, then merge again.`;
  }
  const reason =
    outcome.reason === "not-authorized"
      ? "this Project is not authorized for that merge request"
      : outcome.reason === "not-open"
        ? "the merge request is no longer open"
        : outcome.reason === "not-mergeable"
          ? "GitLab says it cannot be merged now"
          : outcome.reason === "conflict"
            ? "GitLab reported a merge conflict"
            : outcome.reason === "not-confirmed"
              ? "the merge was not confirmed"
              : outcome.reason === "checks-not-passing"
                ? "the required checks have not all passed"
                : outcome.reason === "checks-unknown"
                  ? "the required checks could not be read"
                  : "GitLab did not merge it";
  return `Merge refused: ${reason}.`;
}

export function isMergeMethod(value: string): value is CodeProjectPullRequestMergeMethod {
  return value === "merge" || value === "squash" || value === "rebase";
}
