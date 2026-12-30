import "../styles/environment.css";
import { useState } from "react";
import type {
  ThreadId,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import {
  PullRequestCheckStatusIcon,
  PullRequestChecksPopover,
  describePullRequestChecks,
} from "../checkout/PullRequestChecksPopover";
import { CHECK_PRESENTATION, REVIEW_PRESENTATION } from "@octant/theme/status-presentation";
import { pullRequestStateMark } from "../checkout/pullRequestState";
import {
  stackJoin,
  stackPlaceSentence,
  stackPlaceWords,
  type StackJoin,
} from "../checkout/stackPlace";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import { markHolds } from "../ui/holds";
import { ArrowUpRight, Ellipsis } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { DiffStat } from "../ui/DiffStat";

type Summary = ThreadBoardPullRequestSummaries["items"][number];

export interface EnvironmentThreadPullRequestsProps {
  /**
   * This thread's pull requests as the host's cached snapshot holds them.
   * Absent and empty draw nothing: the renderer never reads GitHub itself.
   */
  readonly summaries?: ThreadBoardPullRequestSummaries | undefined;
  /** Opens the pull request in the app. Absent leaves the rows as plain facts. */
  readonly onOpen?: ((identity: ThreadBoardPullRequestIdentity) => void) | undefined;
  /** Opens the pull request's page on GitHub. Absent hides the menu entry. */
  readonly onOpenOnGithub?: ((identity: ThreadBoardPullRequestIdentity) => void) | undefined;
  /** Opens an address outside Octant: a pull request's checks or conflicts on
   * GitHub, for the row's Fix and Resolve. Absent, those rows offer no step.
   */
  readonly onOpenExternal?: ((url: string) => void) | undefined;
  /**
   * The GitHub host of the thread's Project, where Fix, Resolve and Copy link
   * point. Absent while the host is not known: those steps are not offered.
   */
  readonly repositoryHost?: string | undefined;
  /** The checkout thread this Environment belongs to, enabling Unlink from thread in row menus. */
  readonly threadId?: ThreadId | undefined;
}

/**
 * The one next step a row offers, by what blocks the pull request first:
 * conflicts must be resolved before checks can be fixed, and only a pull
 * request with neither, approved and freshly observed, is ready to merge. Merge
 * is the bottom layer's alone in a stack: a higher one merges into the branch of
 * the layer below it, not the branch the stack lands on.
 * Fix and Resolve open the place on GitHub where that work is seen; Merge
 * opens the pull request, whose Merge asks for the method before it acts.
 */
export type ThreadPullRequestNextStep =
  | { readonly kind: "resolve"; readonly url: string }
  | { readonly kind: "fix"; readonly url: string }
  | { readonly kind: "merge" };

export function threadPullRequestNextStep(
  summary: Summary,
  repositoryHost: string | undefined,
): ThreadPullRequestNextStep | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  const url = githubPullRequestUrl(summary.identity, repositoryHost);
  if (summary.mergeability === "conflicting" && url !== undefined) {
    return { kind: "resolve", url: `${url}/conflicts` };
  }
  if (summary.checks === "failing" && url !== undefined)
    return { kind: "fix", url: `${url}/checks` };
  // One already in the merge queue or set to merge itself needs no Merge.
  if (summary.readyToMerge && summary.merging === undefined && summary.stack?.parent === undefined)
    return { kind: "merge" };
  return undefined;
}

const NEXT_STEP_LABEL: Readonly<Record<ThreadPullRequestNextStep["kind"], string>> = {
  resolve: "Resolve",
  fix: "Fix",
  merge: "Merge",
};

/**
 * The state a row shows: the pull request's own, or that it sits in the merge
 * queue. Only an open one can be queued; a draft never is.
 */
function shownMark(summary: Summary) {
  return pullRequestStateMark(
    summary.state === "open" && summary.merging === "queued" ? "queued" : summary.state,
  );
}

/**
 * The state in a word: "Queued" in the merge queue, and "Merges when ready"
 * for an open one whose auto-merge waits on its requirements.
 */
function stateWord(summary: Summary): string | undefined {
  if (summary.state === "unknown") return undefined;
  if (summary.state === "open" && summary.merging === "auto-merge") return "Merges when ready";
  return shownMark(summary).label;
}

/** "19/26" while a pull request that can still merge has checks not yet passed. */
function checkCountWords(
  summary: Summary,
): { readonly short: string; readonly long: string } | undefined {
  if (checksWord(summary) === undefined) return undefined;
  const counts = summary.checkCounts;
  if (counts === undefined || counts.passed >= counts.total) return undefined;
  return {
    short: `${String(counts.passed)}/${String(counts.total)}`,
    long: `${String(counts.passed)} of ${String(counts.total)} passed`,
  };
}

function lineCounts(
  summary: Summary,
): { readonly additions: number; readonly deletions: number; readonly spoken: string } | undefined {
  const { additions, deletions } = summary;
  if (additions === undefined || deletions === undefined) return undefined;
  const added = additions.toLocaleString("en");
  const removed = deletions.toLocaleString("en");
  return {
    additions,
    deletions,
    spoken: `${added} ${additions === 1 ? "line" : "lines"} added, ${removed} removed`,
  };
}

/** Checks matter while a pull request can still merge; afterwards they are history. */
function checksWord(summary: Summary): Exclude<Summary["checks"], "unknown"> | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  return summary.checks === "unknown" ? undefined : summary.checks;
}

/**
 * "passing", "failing" or "running": the word the pull request list, its
 * filter and the row's tooltip use for the same checks. The shared table's
 * "Passed" read as a second word for one state beside the list's "passing".
 */
const CHECKS_WORD: Readonly<Record<Exclude<Summary["checks"], "unknown">, string>> = {
  passing: "passing",
  failing: CHECK_PRESENTATION.failing.label.toLowerCase(),
  pending: CHECK_PRESENTATION.pending.label.toLowerCase(),
};

function checksSaid(checks: Exclude<Summary["checks"], "unknown">): string {
  return CHECKS_WORD[checks];
}

function sentenceWord(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function staleWord(summary: Summary): string | undefined {
  if (summary.freshness === "stale") return "Stale snapshot";
  if (summary.freshness === "unavailable") return "GitHub unavailable";
  return undefined;
}

function rowName(summary: Summary): string {
  const review = reviewWord(summary);
  const state = stateWord(summary)?.toLowerCase() ?? "status unknown";
  const checks = checksWord(summary);
  const counts = checkCountWords(summary);
  const lines = lineCounts(summary);
  return [
    `Pull request ${String(summary.identity.number)}`,
    summary.title,
    state,
    ...(checks === undefined ? [] : [`checks ${checksSaid(checks)}`]),
    ...(counts === undefined ? [] : [`checks ${counts.long}`]),
    ...(review === undefined ? [] : [review.toLowerCase()]),
    ...(lines === undefined ? [] : [lines.spoken]),
    ...(summary.readyToMerge ? ["ready to merge"] : []),
    ...(summary.stack === undefined ? [] : [stackPlaceSentence(summary.stack).toLowerCase()]),
    ...(staleWord(summary) === undefined ? [] : [staleWord(summary)?.toLowerCase() ?? ""]),
  ].join(", ");
}

function reviewWord(summary: Summary): string | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  return summary.review === "unknown" ? undefined : REVIEW_PRESENTATION[summary.review].label;
}

/**
 * The words of the second line: the state in its colour, then the place in a
 * stack and the review. "No review" is left to the row's name, one in the merge
 * queue has had its review, and a row whose next step is Merge says it with
 * that button.
 */
function RowMeta(props: { readonly summary: Summary; readonly offersMerge: boolean }) {
  const summary = props.summary;
  const words = [
    summary.stack === undefined ? undefined : stackPlaceWords(summary.stack),
    summary.stack?.parent === undefined ? undefined : `on top of #${String(summary.stack.parent)}`,
    props.offersMerge || summary.review === "none" || shownMark(summary).tone === "queued"
      ? undefined
      : reviewWord(summary),
    summary.readyToMerge && !props.offersMerge ? "Ready to merge" : undefined,
    staleWord(summary),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" \u00b7 ");
  return (
    // The row's name says all of this in one sentence.
    <span aria-hidden="true" className="environment-thread-pr__meta">
      <span data-forge-state={shownMark(summary).tone}>
        {stateWord(summary) ?? "Status unknown"}
      </span>
      {words === "" ? null : ` \u00b7 ${words}`}
    </span>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard in this window: the link stays reachable through Open on GitHub.
  }
}

/**
 * Rows shown before the list folds. A thread that worked through dozens of
 * pull requests would otherwise push every other Environment row out of view.
 * One row past it stays: folding a single row away saves no room.
 */
const FOLDED_PULL_REQUESTS = 5;

/**
 * The thread's own pull requests over its life (open, draft, merged, closed),
 * with a separate line for the checks and the next action when applicable.
 */
export function EnvironmentThreadPullRequests(props: EnvironmentThreadPullRequestsProps) {
  const [showingAll, setShowingAll] = useState(false);
  const summaries = props.summaries;
  if (summaries === undefined || summaries.items.length === 0) return null;
  const folds = summaries.items.length > FOLDED_PULL_REQUESTS + 1;
  const shown =
    folds && !showingAll ? summaries.items.slice(0, FOLDED_PULL_REQUESTS) : summaries.items;
  return (
    <div aria-label="Pull requests" className="environment-thread-prs" role="group">
      <ul className="environment-thread-prs__list">
        {shown.map((summary, index) => (
          <ThreadPullRequestRow
            key={`${String(summary.identity.projectId)}:${summary.identity.repositoryOwner}/${summary.identity.repositoryName}#${String(summary.identity.number)}`}
            onOpen={props.onOpen}
            onOpenExternal={props.onOpenExternal}
            onOpenOnGithub={props.onOpenOnGithub}
            repositoryHost={props.repositoryHost}
            stackJoin={stackJoin(shown, index)}
            summary={summary}
            threadId={props.threadId}
          />
        ))}
      </ul>
      {/* As the sidebar folds a long thread list: one quiet row that opens the
          rest and folds it back. */}
      {folds ? (
        <OctantButton
          aria-expanded={showingAll}
          className="environment-link environment-thread-prs__fold window-no-drag"
          onClick={() => setShowingAll((current) => !current)}
          type="button"
          variant="bare"
        >
          {showingAll
            ? "Show less"
            : `Show more (${String(summaries.items.length - FOLDED_PULL_REQUESTS)})`}
        </OctantButton>
      ) : null}
      {(folds && !showingAll) || summaries.hiddenCount === 0 ? null : (
        <p className="environment-thread-prs__more">
          {`${String(summaries.hiddenCount)} more not shown`}
        </p>
      )}
    </div>
  );
}

function ThreadPullRequestRow(props: {
  readonly summary: Summary;
  readonly stackJoin: StackJoin | undefined;
  readonly onOpen: EnvironmentThreadPullRequestsProps["onOpen"];
  readonly onOpenOnGithub: EnvironmentThreadPullRequestsProps["onOpenOnGithub"];
  readonly onOpenExternal: EnvironmentThreadPullRequestsProps["onOpenExternal"];
  readonly repositoryHost: string | undefined;
  readonly threadId: ThreadId | undefined;
}) {
  const pullRequestActions = usePullRequestActions();
  const summary = props.summary;
  const number = String(summary.identity.number);
  const { Icon, tone, statusTone, glyph } = shownMark(summary);
  const checks = checksWord(summary);
  const counts = checkCountWords(summary);
  const checkRuns =
    (summary.state === "open" || summary.state === "draft") &&
    summary.checkRuns !== undefined &&
    summary.checkRuns.length > 0
      ? summary.checkRuns
      : undefined;
  const checkInfo =
    checkRuns === undefined
      ? undefined
      : describePullRequestChecks(checkRuns, {
          checkCounts: summary.checkCounts,
          truncated: summary.checkRunsTruncated,
        });
  const url = githubPullRequestUrl(summary.identity, props.repositoryHost);
  const checksUrl = url ?? pullRequestActions?.addressOf(summary.identity);
  const openOnGithub = props.onOpenOnGithub;
  const onOpen =
    pullRequestActions !== undefined
      ? (identity: ThreadBoardPullRequestIdentity) =>
          pullRequestActions.openInSidePanel(identity, summary.title)
      : props.onOpen;
  const step = threadPullRequestNextStep(summary, props.repositoryHost);
  const menu = [
    ...(openOnGithub === undefined || url === undefined
      ? []
      : [{ value: "github", label: "Open on GitHub" }]),
    ...(url === undefined ? [] : [{ value: "copy", label: "Copy link" }]),
  ];
  const content = (
    <>
      <span
        aria-hidden="true"
        className="environment-tile environment-thread-pr__state"
        data-glyph={glyph}
        data-pr-state={tone}
        data-tone={statusTone}
      >
        <Icon size={16} />
      </span>
      <span className="environment-thread-pr__number">{`#${number}`}</span>
      <span className="environment-thread-pr__title">{summary.title}</span>
    </>
  );
  // A checks popover and the next step are independent of opening the PR.
  // The rollup still names the result when the host sent no individual runs.
  const checkState =
    checks === undefined
      ? checkInfo?.triggerState
      : checks === "passing"
        ? "success"
        : checks === "failing"
          ? "failure"
          : "pending";
  // "1 of 54 running" and "2 failing" where the runs are known and agree with
  // the rollup; its word and count otherwise. The mark says they are checks.
  const countsRuns = checkInfo !== undefined && checkInfo.triggerState === checkState;
  const checksLabel =
    countsRuns && checkState === "pending"
      ? checkInfo.summary
      : checkState === "success"
        ? "Passing"
        : countsRuns || checks === undefined
          ? checkInfo?.pillLabel
          : sentenceWord(checksSaid(checks));
  const checksContent =
    checkState === undefined ? null : (
      <>
        <PullRequestCheckStatusIcon size={16} state={checkState} />
        <span>{checksLabel}</span>
        {countsRuns || counts === undefined ? null : (
          <span className="environment-thread-pr__check-count">{counts.short}</span>
        )}
      </>
    );
  const lines = lineCounts(summary);
  const showStep =
    step !== undefined &&
    (step.kind === "merge" ? onOpen !== undefined : props.onOpenExternal !== undefined);
  const rowChildren = (
    <>
      {onOpen === undefined ? (
        <div aria-label={rowName(summary)} className="environment-thread-pr__open" role="group">
          {content}
        </div>
      ) : (
        <OctantButton
          aria-label={rowName(summary)}
          className="environment-link environment-thread-pr__open window-no-drag"
          onClick={() => onOpen(summary.identity)}
          title={summary.title}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      {/* Beside the row's button, not in it: the checks and the next step are
          controls of their own. The button's hit area lies under them, so the
          whole row opens the pull request. */}
      <div className="environment-thread-pr__line">
        <RowMeta offersMerge={showStep && step.kind === "merge"} summary={summary} />
        {checkRuns !== undefined && checkInfo !== undefined ? (
          <PullRequestChecksPopover
            align="start"
            allChecksUrl={checksUrl === undefined ? undefined : `${checksUrl}/checks`}
            checkCounts={summary.checkCounts}
            checks={checkRuns}
            onOpenExternal={props.onOpenExternal}
            side="bottom"
            stale={summary.freshness !== "fresh"}
            truncated={summary.checkRunsTruncated}
            trigger={checksContent}
            triggerClassName="pr-checks-trigger"
            triggerDataAttributes={{ "data-tone": checkInfo.tone }}
            triggerLabel={`Checks for pull request #${number}: ${checkInfo.summary}`}
          />
        ) : checks === undefined ? null : (
          <span
            aria-hidden="true"
            className="environment-thread-pr__checks"
            data-tone={CHECK_PRESENTATION[checks].tone}
          >
            {checksContent}
          </span>
        )}
        {lines === undefined && !showStep ? null : (
          <span className="environment-thread-pr__end">
            {lines === undefined ? null : (
              <span aria-hidden="true" className="environment-diffstat">
                <DiffStat additions={lines.additions} deletions={lines.deletions} />
              </span>
            )}
            {!showStep ? null : (
              <OctantButton
                aria-label={`${NEXT_STEP_LABEL[step.kind]} pull request #${number}${step.kind === "merge" ? "" : " on GitHub"}`}
                className="environment-thread-pr__step window-no-drag"
                data-step={step.kind}
                onClick={() => {
                  if (step.kind === "merge") onOpen?.(summary.identity);
                  else props.onOpenExternal?.(step.url);
                }}
                size="sm"
                title={
                  step.kind === "resolve"
                    ? "Resolve the conflicts on GitHub"
                    : step.kind === "fix"
                      ? "See the failing checks on GitHub"
                      : "Open the pull request to merge it"
                }
                type="button"
                variant="ghost"
              >
                {NEXT_STEP_LABEL[step.kind]}
                {step.kind === "merge" ? null : <ArrowUpRight aria-hidden="true" size={12} />}
              </OctantButton>
            )}
          </span>
        )}
      </div>
      {/* A sibling of the row, never inside it: a control inside a button is
          not reachable as its own control. It keeps its room at rest. */}
      <span className="environment-thread-pr__more" ref={markHolds}>
        {pullRequestActions !== undefined ? (
          <PullRequestMoreMenu
            linkedToThread={props.threadId !== undefined}
            pullRequest={summary.identity}
            {...(props.threadId === undefined ? {} : { threadId: props.threadId })}
            title={summary.title}
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="environment-menu-trigger"
            triggerLabel={`More for pull request #${number}`}
          />
        ) : menu.length === 0 ? null : (
          <OctantMenu
            items={menu}
            onValueChange={(value) => {
              if (value === "github") openOnGithub?.(summary.identity);
              else if (value === "copy" && url !== undefined) void copyText(url);
            }}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="environment-menu-trigger"
            triggerLabel={`More for pull request #${number}`}
            value=""
          />
        )}
      </span>
    </>
  );
  const liProps = {
    className: "environment-thread-pr",
    "data-stack-join": props.stackJoin,
  };
  if (pullRequestActions === undefined) {
    return <li {...liProps}>{rowChildren}</li>;
  }
  return (
    <PullRequestContextMenu
      linkedToThread={props.threadId !== undefined}
      pullRequest={summary.identity}
      render={<li {...liProps} />}
      {...(props.threadId === undefined ? {} : { threadId: props.threadId })}
      title={summary.title}
    >
      {rowChildren}
    </PullRequestContextMenu>
  );
}
