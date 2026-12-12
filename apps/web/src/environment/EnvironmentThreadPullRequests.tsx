import "../styles/environment-details.css";
import { useId, useState } from "react";
import type {
  CodeThreadId,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "../code/PullRequestActionsMenu";
import {
  PullRequestCheckStatusIcon,
  PullRequestChecksPopover,
  describePullRequestChecks,
} from "../code/PullRequestChecksPopover";
import { CHECK_PRESENTATION, REVIEW_PRESENTATION } from "@octant/theme/status-presentation";
import { pullRequestStateMark } from "../code/pullRequestState";
import { stackJoin, stackPlaceSentence, stackPlaceWords, type StackJoin } from "../code/stackPlace";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import { ArrowUpRight, Ellipsis } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";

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
  /** Omits the inner "Pull requests" caption when rendered inside the Pull requests group. */
  readonly hideCaption?: boolean | undefined;
  /** The Code thread this Environment belongs to, enabling Unlink from thread in row menus. */
  readonly threadId?: CodeThreadId | undefined;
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

/** How many pull requests the thread has had, shown or not. */
export function threadPullRequestCount(
  summaries: ThreadBoardPullRequestSummaries | undefined,
): number {
  return summaries === undefined ? 0 : summaries.items.length + summaries.hiddenCount;
}

/**
 * An open pull request on its way in says so instead of "Open": "Merging" while
 * it sits in the merge queue, "Merges when ready" while auto-merge waits on its
 * requirements. Only an open one can be merging; a draft never is.
 */
function mergingWord(summary: Summary): string | undefined {
  if (summary.state !== "open") return undefined;
  if (summary.merging === "queued") return "Merging";
  if (summary.merging === "auto-merge") return "Merges when ready";
  return undefined;
}

function stateWord(summary: Summary): string | undefined {
  if (summary.state === "unknown") return undefined;
  return mergingWord(summary) ?? pullRequestStateMark(summary.state).label;
}

/**
 * The leading mark: the pull request's own state, the same glyph and ink the
 * sidebar and Home give it. A queued or auto-merging pull request is still
 * open, and its "Merging" word says the rest; amber was spent on the queue
 * once, which read as waiting on the person.
 */
function leadingMark(summary: Summary) {
  return pullRequestStateMark(summary.state);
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
): { readonly added: string; readonly removed: string; readonly spoken: string } | undefined {
  if (summary.additions === undefined || summary.deletions === undefined) return undefined;
  const added = summary.additions.toLocaleString("en");
  const removed = summary.deletions.toLocaleString("en");
  return {
    added,
    removed,
    spoken: `${added} ${summary.additions === 1 ? "line" : "lines"} added, ${removed} removed`,
  };
}

/** Checks matter while a pull request can still merge; afterwards they are history. */
function checksWord(summary: Summary): Exclude<Summary["checks"], "unknown"> | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  return summary.checks === "unknown" ? undefined : summary.checks;
}

/** "passed", "failing" or "running": the checks' word in the shared table. */
function checksSaid(checks: Exclude<Summary["checks"], "unknown">): string {
  return CHECK_PRESENTATION[checks].label.toLowerCase();
}

function staleWord(summary: Summary): string | undefined {
  if (summary.freshness === "stale") return "Stale snapshot";
  if (summary.freshness === "unavailable") return "GitHub unavailable";
  return undefined;
}

function rowName(summary: Summary): string {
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
    ...(lines === undefined ? [] : [lines.spoken]),
    ...(summary.readyToMerge ? ["ready to merge"] : []),
    ...(summary.stack === undefined ? [] : [stackPlaceSentence(summary.stack).toLowerCase()]),
    ...(staleWord(summary) === undefined ? [] : [staleWord(summary)?.toLowerCase() ?? ""]),
  ].join(", ");
}

/**
 * Line two: the repository, which gives way first when the room is short, then
 * the number and words, then the line counts in the two inks the changes row
 * uses.
 */
function reviewWord(summary: Summary): string | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  return summary.review === "unknown" ? undefined : REVIEW_PRESENTATION[summary.review].label;
}

function RowMeta(props: { readonly summary: Summary }) {
  const summary = props.summary;
  const checks = checksWord(summary);
  const counts = checkCountWords(summary);
  const checksLabel =
    counts !== undefined
      ? `${counts.short} checks`
      : checks === undefined
        ? undefined
        : `Checks ${checksSaid(checks)}`;
  const stackParent =
    summary.stack?.parent === undefined ? undefined : `on top of #${String(summary.stack.parent)}`;
  const words = [
    summary.state === "open" && checksLabel !== undefined
      ? mergingWord(summary)
      : stateWord(summary),
    checksLabel,
    reviewWord(summary),
    summary.readyToMerge ? "Ready to merge" : undefined,
    stackParent,
    staleWord(summary),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" \u00b7 ");
  const lines = lineCounts(summary);
  return (
    <span className="environment-thread-pr__meta">
      {checks === undefined ? null : (
        <span
          aria-hidden="true"
          className="environment-thread-pr__meta-dot"
          data-checks={checks}
          data-tone={CHECK_PRESENTATION[checks].tone}
        />
      )}
      <span className="environment-thread-pr__words">{words}</span>
      {lines === undefined ? null : (
        <>
          {" "}
          <span className="environment-thread-pr__diffstat">
            <span className="environment-thread-pr__insertions">{`+${lines.added}`}</span>{" "}
            <span className="environment-thread-pr__deletions">{`\u2212${lines.removed}`}</span>
          </span>
        </>
      )}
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
 */
const FOLDED_PULL_REQUESTS = 10;

/**
 * The thread's own pull requests over its life (open, draft, merged, closed),
 * one two-line row each, inside the Changes section so the delivery history
 * sits beside the changes it came from. The Delivery section's Pull requests
 * group is the Project's open list; this is only what this thread produced.
 */
export function EnvironmentThreadPullRequests(props: EnvironmentThreadPullRequestsProps) {
  const captionId = useId();
  const [showingAll, setShowingAll] = useState(false);
  const summaries = props.summaries;
  if (summaries === undefined || summaries.items.length === 0) return null;
  const folds = summaries.items.length > FOLDED_PULL_REQUESTS;
  const shown =
    folds && !showingAll ? summaries.items.slice(0, FOLDED_PULL_REQUESTS) : summaries.items;
  return (
    <div
      aria-labelledby={props.hideCaption === true ? undefined : captionId}
      className="environment-thread-prs"
      role={props.hideCaption === true ? undefined : "group"}
    >
      {props.hideCaption === true ? null : (
        <p className="environment-card__caption" id={captionId}>
          Pull requests
        </p>
      )}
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
  readonly threadId: CodeThreadId | undefined;
}) {
  const pullRequestActions = usePullRequestActions();
  const summary = props.summary;
  const number = String(summary.identity.number);
  const { Icon, tone, statusTone, glyph } = leadingMark(summary);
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
      <span className="environment-thread-pr__text">
        <span className="environment-thread-pr__title-line">
          <span className="environment-thread-pr__number">{`#${number}`}</span>
          <span className="environment-thread-pr__title">{summary.title}</span>
        </span>
        <RowMeta summary={summary} />
      </span>
    </>
  );
  // Kept as a sibling of the open button, never inside it, so an interactive
  // checks popover trigger never nests inside another button.
  const checksEnd = (
    <span
      aria-hidden={checkInfo === undefined ? "true" : undefined}
      className="environment-thread-pr__checks-end"
      data-reserved={summary.state === "open" || summary.state === "draft" ? "true" : undefined}
    >
      {/* Above the checks, not on line two: that line gives way to the next
          step, and the place was the first thing it cut. */}
      {summary.stack === undefined ? null : (
        <span className="environment-thread-pr__stack">{stackPlaceWords(summary.stack)}</span>
      )}
      {checkRuns !== undefined && checkInfo !== undefined ? (
        <PullRequestChecksPopover
          align="end"
          allChecksUrl={checksUrl === undefined ? undefined : `${checksUrl}/checks`}
          checkCounts={summary.checkCounts}
          checks={checkRuns}
          onOpenExternal={props.onOpenExternal}
          side="bottom"
          stale={summary.freshness !== "fresh"}
          truncated={summary.checkRunsTruncated}
          trigger={
            <>
              <PullRequestCheckStatusIcon size={12} state={checkInfo.triggerState} />
              <span>{checkInfo.pillLabel}</span>
            </>
          }
          triggerClassName="pr-checks-trigger"
          triggerDataAttributes={{ "data-tone": checkInfo.tone }}
          triggerLabel={`Checks for pull request #${number}: ${checkInfo.summary}`}
        />
      ) : (
        <span className="environment-thread-pr__checks-line">
          {counts === undefined ? null : (
            <span className="environment-thread-pr__check-count">{counts.short}</span>
          )}
          {checks === undefined ? null : (
            <span
              className="environment-thread-pr__checks"
              data-checks={checks}
              data-tone={CHECK_PRESENTATION[checks].tone}
              title={
                counts === undefined
                  ? `Checks ${checksSaid(checks)}`
                  : `Checks ${checksSaid(checks)}, ${counts.long}`
              }
            />
          )}
        </span>
      )}
    </span>
  );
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
      {checksEnd}
      {step === undefined ||
      (step.kind !== "merge" && props.onOpenExternal === undefined) ||
      (step.kind === "merge" && onOpen === undefined) ? null : (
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
      {/* A sibling of the row, never inside it: a control inside a button is
          not reachable as its own control. It keeps its room at rest. */}
      <span className="environment-thread-pr__more">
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
    "data-interactive-checks": checkInfo === undefined ? undefined : "true",
    "data-stack-child": summary.stack?.parent === undefined ? undefined : "true",
    "data-stacked": summary.stack === undefined ? undefined : "true",
    "data-stack-join": props.stackJoin,
    "data-step":
      step === undefined ||
      (step.kind !== "merge" && props.onOpenExternal === undefined) ||
      (step.kind === "merge" && onOpen === undefined)
        ? undefined
        : step.kind,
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
