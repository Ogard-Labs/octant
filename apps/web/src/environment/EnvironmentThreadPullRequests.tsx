import "../styles/environment.css";
import { useContext, useState } from "react";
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
import type { CheckoutThreadRestOutcome } from "../checkout/useCheckoutThreadController";
import { couldNot, WindowNoticeContext } from "../shell/windowNotice";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import { ArrowUpRight, Ellipsis } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { EnvironmentMore, EnvironmentNotShown } from "./EnvironmentGroup";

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

/** "19 of 26" while a pull request that can still merge has checks not yet passed. */
function checkCountWords(
  summary: Summary,
): { readonly short: string; readonly long: string } | undefined {
  if (checksWord(summary) === undefined) return undefined;
  const counts = summary.checkCounts;
  if (counts === undefined || counts.passed >= counts.total) return undefined;
  const short = `${String(counts.passed)} of ${String(counts.total)}`;
  return { short, long: `${short} passed` };
}

function lineCounts(summary: Summary): { readonly spoken: string } | undefined {
  const { additions, deletions } = summary;
  if (additions === undefined || deletions === undefined) return undefined;
  const added = additions.toLocaleString("en");
  const removed = deletions.toLocaleString("en");
  return {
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

function hasConflicts(summary: Summary): boolean {
  return isInFlight(summary) && summary.mergeability === "conflicting";
}

/** Not merged or closed, or not known to be. */
function isInFlight(summary: Summary): boolean {
  return summary.state !== "merged" && summary.state !== "closed";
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
    ...(hasConflicts(summary) ? ["has conflicts"] : []),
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
 * The words after the number and the checks, and only those that change what a
 * person does next. Open is said by the mark, passing checks by theirs, and
 * "No review" and "Approved" by the row's name; one in the merge queue has had
 * its review, and a row whose next step is Merge says it with that button.
 */
function metaWords(summary: Summary, offersMerge: boolean): string {
  const mark = shownMark(summary);
  const state = stateWord(summary) ?? "Status unknown";
  const reviewed =
    offersMerge ||
    summary.review === "none" ||
    summary.review === "approved" ||
    mark.tone === "queued";
  return [
    summary.state === "open" && state === mark.label && mark.tone === "open" ? undefined : state,
    summary.stack === undefined ? undefined : stackPlaceWords(summary.stack),
    summary.stack?.parent === undefined ? undefined : `on top of #${String(summary.stack.parent)}`,
    hasConflicts(summary) ? "Conflicts" : undefined,
    reviewed ? undefined : reviewWord(summary),
    summary.readyToMerge && !offersMerge ? "Ready to merge" : undefined,
    staleWord(summary),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" \u00b7 ");
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard in this window: the link stays reachable through Open on GitHub.
  }
}

/** Open pull requests always in view; the rest stand behind "Show N more". */
const PULL_REQUESTS_IN_VIEW = 5;

/**
 * The thread's own pull requests over its life. Those still on their way in
 * stand in view; the merged and closed ones, and any open past five, stand
 * behind one quiet row. With none on its way in, the newest one stays.
 */
export function EnvironmentThreadPullRequests(props: EnvironmentThreadPullRequestsProps) {
  const [showingAll, setShowingAll] = useState(false);
  const summaries = props.summaries;
  if (summaries === undefined || summaries.items.length === 0) return null;
  const { items, hiddenCount } = summaries;
  const inFlight = items.filter(isInFlight);
  const inView = (inFlight.length === 0 ? items.slice(0, 1) : inFlight).slice(
    0,
    PULL_REQUESTS_IN_VIEW,
  );
  const folded = items.filter((summary) => !inView.includes(summary));
  const list = (shown: ReadonlyArray<Summary>) =>
    shown.map((summary, index) => (
      <ThreadPullRequestRow
        compact={!isInFlight(summary) && !inView.includes(summary)}
        key={`${String(summary.identity.projectId)}:${summary.identity.repositoryOwner}/${summary.identity.repositoryName}#${String(summary.identity.number)}`}
        onOpen={props.onOpen}
        onOpenExternal={props.onOpenExternal}
        onOpenOnGithub={props.onOpenOnGithub}
        repositoryHost={props.repositoryHost}
        stackJoin={stackJoin(shown, index)}
        summary={summary}
        threadId={props.threadId}
      />
    ));
  return (
    <div aria-label="Pull requests" className="environment-thread-prs" role="group">
      <ul className="environment-thread-prs__list">{list(inView)}</ul>
      {folded.length === 0 ? null : (
        <EnvironmentMore
          count={folded.length}
          of={["pull request", "pull requests"]}
          onToggle={() => setShowingAll((current) => !current)}
          open={showingAll}
        />
      )}
      {folded.length > 0 && showingAll ? (
        <ul aria-label="More pull requests" className="environment-thread-prs__list">
          {list(folded)}
        </ul>
      ) : null}
      {folded.length > 0 && !showingAll ? null : <EnvironmentNotShown count={hiddenCount} />}
    </div>
  );
}

function ThreadPullRequestRow(props: {
  readonly summary: Summary;
  /** One line, for a merged or closed one in the opened fold. */
  readonly compact: boolean;
  readonly stackJoin: StackJoin | undefined;
  readonly onOpen: EnvironmentThreadPullRequestsProps["onOpen"];
  readonly onOpenOnGithub: EnvironmentThreadPullRequestsProps["onOpenOnGithub"];
  readonly onOpenExternal: EnvironmentThreadPullRequestsProps["onOpenExternal"];
  readonly repositoryHost: string | undefined;
  readonly threadId: ThreadId | undefined;
}) {
  const pullRequestActions = usePullRequestActions();
  const notice = useContext(WindowNoticeContext);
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
  const sayRefusedUnlink = (outcome: CheckoutThreadRestOutcome) => {
    if (outcome.status === "ok") return;
    notice?.(couldNot("unlink the pull request", outcome.message));
  };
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
  // Passing is the mark alone. "2 failing" where the runs are known and agree
  // with the rollup, "19 of 26" while they run, and the rollup's word otherwise.
  const countsRuns = checkInfo !== undefined && checkInfo.triggerState === checkState;
  const checksLabel =
    checkState === "success"
      ? undefined
      : checkState === "pending" && counts !== undefined
        ? counts.short
        : countsRuns || checks === undefined
          ? checkInfo?.pillLabel
          : sentenceWord(checksSaid(checks));
  const checksContent =
    checkState === undefined ? null : (
      <>
        <PullRequestCheckStatusIcon size={16} state={checkState} />
        {checksLabel === undefined ? null : <span>{checksLabel}</span>}
      </>
    );
  const lines = lineCounts(summary);
  const showStep =
    step !== undefined &&
    (step.kind === "merge" ? onOpen !== undefined : props.onOpenExternal !== undefined);
  const words = metaWords(summary, showStep && step.kind === "merge");
  // Beside a next step there is room for a short word. Longer ones take a line of
  // their own, so the step stands beside the checks it is about.
  const wordsUnder = showStep && (checksLabel !== undefined || words.length > 8);
  const title = [summary.title, lines?.spoken]
    .filter((part) => part !== undefined)
    .join(" \u00b7 ");
  const more =
    pullRequestActions !== undefined ? (
      <PullRequestMoreMenu
        linkedToThread={props.threadId !== undefined}
        pullRequest={summary.identity}
        {...(props.threadId === undefined ? {} : { threadId: props.threadId })}
        onUnlinked={sayRefusedUnlink}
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
    );
  const rowChildren = (
    <>
      {onOpen === undefined ? (
        <div
          aria-label={rowName(summary)}
          className="environment-thread-pr__open"
          role="group"
          title={title}
        >
          {content}
        </div>
      ) : (
        <OctantButton
          aria-label={rowName(summary)}
          className="environment-link environment-thread-pr__open window-no-drag"
          onClick={() => onOpen(summary.identity)}
          title={title}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      {/* Beside the row's button, not in it: the checks, the menu and the next
          step are controls of their own. The button's hit area lies under them,
          so the whole row opens the pull request. */}
      <div className="environment-thread-pr__line">
        {/* The row's name says the number and the words in one sentence. */}
        <span aria-hidden="true" className="environment-thread-pr__number">{`#${number}`}</span>
        {props.compact ? null : checkRuns !== undefined && checkInfo !== undefined ? (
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
        {props.compact || words === "" ? null : (
          <span
            aria-hidden="true"
            className="environment-thread-pr__meta"
            data-under={wordsUnder || undefined}
          >
            {words}
          </span>
        )}
        {more === null && !showStep ? null : (
          <span className="environment-thread-pr__end">
            {more === null ? null : <span className="environment-thread-pr__more">{more}</span>}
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
                variant="secondary"
              >
                {NEXT_STEP_LABEL[step.kind]}
                {step.kind === "merge" ? null : <ArrowUpRight aria-hidden="true" size={12} />}
              </OctantButton>
            )}
          </span>
        )}
      </div>
    </>
  );
  const liProps = {
    className: "environment-thread-pr",
    "data-compact": props.compact || undefined,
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
      onUnlinked={sayRefusedUnlink}
      title={summary.title}
    >
      {rowChildren}
    </PullRequestContextMenu>
  );
}
