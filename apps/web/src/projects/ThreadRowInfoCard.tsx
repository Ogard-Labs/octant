import "../styles/thread-row-info-card.css";
import {
  decodeThreadId,
  type ThreadId,
  type ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import { ProviderGlyph, hasProviderLogo } from "../providers/ProviderGlyph";
import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import { pullRequestStateMark } from "../checkout/pullRequestState";
import { issueForgeState } from "../ui/forgeState";
import { StatusGlyph } from "../ui/StatusGlyph";
import { stackJoin, stackPlaceWords } from "../checkout/stackPlace";
import {
  touchedIssueKey,
  touchedIssuePlace,
  touchedIssueReference,
} from "../environment/touchedIssues";
import { liveStepLine } from "../home/liveStepLine";
import { threadRowActivity, type ThreadNavigationItem } from "../shell/navigationModel";
import { describePullRequestSummary } from "../threadBoard/ThreadBoardPullRequestSummaries";
import { pullRequestIdentityIsAddressable } from "../threadBoard/githubPullRequestUrl";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import {
  Cpu,
  GitFork,
  CircleCheck,
  Issue,
  CircleSlash,
  CircleDashed,
  Clock,
  ExternalLink,
} from "../ui/icons";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { CheckoutGlyph } from "./CheckoutGlyph";
import { ProjectMark } from "./ProjectMark";
import { SidebarRequestActions } from "./SidebarRequestActions";
import { threadEngine } from "./threadEngine";
import { ThreadRowAskContext } from "./threadRowAsk";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { threadAgeAgo, threadWakeTitle } from "./threadRowShortAge";
import { snoozeEndedLabel, threadRowState } from "./threadRowState";
import type { ThreadRowActions } from "./ThreadRowMenu";
import {
  linkedIssueKey,
  linkedIssueReference,
  pullRequestKey,
  threadCardIssues,
  type ThreadCardIssue,
} from "./threadRowPullRequests";

/**
 * The states worth naming at the top of the card, most actionable first. A row
 * can hold several at once, so each is its own marker rather than a joined
 * phrase. A turn that ended unread is not among them: it is the thread's
 * state, drawn as its row draws it (`threadStateFact`).
 */
function threadRowStates(thread: ThreadNavigationItem): ReadonlyArray<string> {
  const states: string[] = [];
  if (thread.followUp === true) states.push("Follow-up");
  if (thread.pinned === true) states.push("Pinned");
  if (thread.woke === true) states.push(snoozeEndedLabel(thread.checkWait));
  if (thread.shelf === "completed") states.push("Settled");
  return states;
}

/** True once the window crosses the width at which the card opens under its row. */
function useCrossedNarrowLine(): boolean {
  const [crossed, setCrossed] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const narrow = window.matchMedia("(max-width: 960px)");
    const cross = () => setCrossed(true);
    narrow.addEventListener("change", cross);
    return () => narrow.removeEventListener("change", cross);
  }, []);
  return crossed;
}

/** One named fact of the info card. */
interface ThreadRowFact {
  readonly key: string;
  /** The provider's logo, which says whose model it is where the name does not. */
  /** Every fact has one, so the values start on one edge. */
  readonly mark: ReactNode;
  readonly name: string;
  readonly value: string;
}

/**
 * The thread's state in the word and mark its row uses: Working or Needs you
 * with the running turn's step or what it waits on, or Finished for a turn
 * that ended unread. A failure or a usage limit carries the same mark as on
 * the row. A snooze's end is a marker of its own above.
 */
function threadStateFact(thread: ThreadNavigationItem):
  | {
      readonly mark: ReactNode;
      readonly status: "working" | "attention" | "unread" | "failed" | "limited";
      readonly label: string;
      readonly step?: string;
    }
  | undefined {
  const { state } = threadRowState({
    activity: threadRowActivity(thread),
    unread: thread.unread === true,
    woke: false,
    failed: thread.latestTurnFailed,
    limited: thread.limited,
    shelf: thread.shelf,
    startedAt: thread.turnStartedAt,
    awaitingKind: thread.awaitingKind,
  });
  if (state === undefined) return undefined;
  if (state.status === "failed" || state.status === "limited") {
    return {
      mark: <StatusGlyph glyph={state.glyph} size={16} />,
      status: state.status,
      label: state.text,
    };
  }
  if (state.status !== "working" && state.status !== "attention") {
    return state.status === "unread"
      ? {
          mark: <StatusGlyph glyph={THREAD_STATUS_PRESENTATION.unread.glyph} size={16} />,
          status: "unread",
          label: THREAD_STATUS_PRESENTATION.unread.label,
        }
      : undefined;
  }
  const line =
    thread.liveStep !== undefined
      ? liveStepLine(thread.liveStep)
      : thread.awaitingKind !== undefined
        ? liveStepLine({ kind: "waiting", reason: thread.awaitingKind })
        : undefined;
  // "Needs you: input" already says what a waiting step would say again.
  const step = state.status === "attention" && line?.kind === "status" ? undefined : line?.text;
  return {
    mark: <StatusGlyph glyph={state.glyph} size={16} />,
    status: state.status,
    label: state.text,
    ...(step === undefined ? {} : { step }),
  };
}

/**
 * Builds the card's fact rows from values already present in the navigation
 * item and Project context. It does not invent transcript detail, model names,
 * or turn counts; those are not in the row's contract.
 */
function threadRowFacts(props: {
  readonly lineageParentTitle?: string;
  readonly projectName: string | undefined;
  readonly thread: ThreadNavigationItem;
}): ReadonlyArray<ThreadRowFact> {
  const facts: ThreadRowFact[] = [];
  if (props.projectName !== undefined) {
    facts.push({
      key: "project",
      mark: (
        <ProjectMark
          name={props.projectName}
          {...(props.thread.projectId === undefined ? {} : { projectId: props.thread.projectId })}
        />
      ),
      name: "Project",
      value: props.projectName,
    });
  }
  if (props.thread.checkoutChip !== undefined) {
    facts.push({
      key: "checkout",
      mark: <CheckoutGlyph checkout={props.thread.checkoutChip} />,
      name: "Checkout",
      value: props.thread.checkoutChip.label,
    });
  }
  const engine = threadEngine(props.thread);
  if (engine !== undefined) {
    facts.push({
      key: "provider",
      mark:
        props.thread.provider === undefined ||
        !hasProviderLogo(props.thread.provider.driverKind) ? (
          <Cpu aria-hidden="true" size={16} />
        ) : (
          <ProviderGlyph
            displayName={props.thread.provider.displayName}
            driverKind={props.thread.provider.driverKind}
            size={16}
          />
        ),
      name: engine === props.thread.provider?.displayName ? "Provider" : "Model",
      value: engine,
    });
  }
  if (props.lineageParentTitle !== undefined) {
    facts.push({
      key: "lineage",
      mark: <GitFork aria-hidden="true" size={16} />,
      name: "Forked from",
      value: props.lineageParentTitle,
    });
  } else if (props.thread.lineageParentThreadId !== undefined) {
    facts.push({
      key: "lineage",
      mark: <GitFork aria-hidden="true" size={16} />,
      name: "Forked from",
      value: "a thread no longer available",
    });
  }
  return facts;
}

type ThreadRowPullRequestSummary = ThreadBoardPullRequestSummaries["items"][number];

/** How a pull request's checks read beside its number, while it can still merge. */
function checksMark(summary: ThreadRowPullRequestSummary): string | undefined {
  if (summary.state !== "open" && summary.state !== "draft") return undefined;
  return summary.checks === "unknown" ? undefined : summary.checks;
}

/**
 * Every pull request the thread worked on, one line each, inside the card.
 *
 * A line is the state glyph in its colour, a checks dot while the pull request
 * can still merge, the number and the title; the remaining facts (checks,
 * review, conflicts, freshness) are in its tooltip and accessible name, so a
 * thread with dozens of pull requests still reads at a glance. The repository
 * is named only when the thread's pull requests span more than one.
 *
 * A click opens the pull request in Octant's Review dock; Cmd-click (Ctrl on
 * other platforms) and the trailing control go to github.com, so both
 * destinations stay one gesture apart. Without a Review route the reference
 * is plain text — a button that could open nothing would read as broken —
 * and without an external route neither the control nor the modifier is
 * offered. The facts come from the cached snapshot the row already carries;
 * nothing here asks GitHub for more.
 */
function ThreadRowPullRequests(props: {
  readonly actions: ThreadRowActions;
  readonly summaries: ThreadBoardPullRequestSummaries;
  readonly thread: ThreadNavigationItem;
  readonly threadInView?: boolean;
}) {
  const pullRequestActions = usePullRequestActions();
  const openInReview = props.actions.onOpenPullRequest;
  const openOnGithub = props.actions.onOpenPullRequestOnGithub;
  let checkoutThreadId: ThreadId | undefined;
  try {
    checkoutThreadId = decodeThreadId(props.thread.threadId);
  } catch {
    checkoutThreadId = undefined;
  }
  const threadInView = props.threadInView === true && checkoutThreadId !== undefined;
  const repositories = new Set(
    props.summaries.items.map(
      (summary) => `${summary.identity.repositoryOwner}/${summary.identity.repositoryName}`,
    ),
  );
  const namesRepository = repositories.size > 1;
  return (
    <span aria-label="Linked pull requests" className="thread-row-info-card__prs" role="group">
      <span className="thread-row-info-card__pr-list">
        {props.summaries.items.map((summary, index) => {
          const number = String(summary.identity.number);
          const repo = `${summary.identity.repositoryOwner}/${summary.identity.repositoryName}`;
          const meta = [repo, ...describePullRequestSummary(summary)].join(" · ");
          // Open on GitHub is offered only where the action would open
          // something: on the Project's host, never a guessed github.com.
          const offersGithub =
            openOnGithub === undefined ||
            (pullRequestActions === undefined
              ? !pullRequestIdentityIsAddressable(summary.identity)
              : pullRequestActions.addressOf(summary.identity) === undefined)
              ? undefined
              : true;
          const mark = pullRequestStateMark(summary.state);
          const checks = checksMark(summary);
          const reference = (
            <>
              <span
                className="thread-row-info-card__pr-state"
                data-forge-state={summary.state}
                data-pr-state={mark.tone}
              >
                <mark.Icon aria-hidden="true" size={16} />
              </span>
              {/* The dot's slot is kept on every line so numbers align down
                  the list whether or not a pull request still has checks. */}
              <span
                aria-hidden="true"
                className="thread-row-info-card__pr-checks"
                data-checks={checks ?? "none"}
              />
              <span className="thread-row-info-card__pr-number" data-forge-state={summary.state}>
                #{number}
              </span>
              <span className="thread-row-info-card__pr-title">{summary.title}</span>
              {summary.stack === undefined ? null : (
                <span className="thread-row-info-card__pr-stack">
                  {stackPlaceWords(summary.stack)}
                </span>
              )}
              {namesRepository ? (
                <span className="thread-row-info-card__pr-repository">
                  {summary.identity.repositoryName}
                </span>
              ) : null}
            </>
          );
          const tooltip = [
            `#${number} ${summary.title}`,
            meta,
            ...(pullRequestActions !== undefined || openInReview !== undefined
              ? [
                  pullRequestActions !== undefined || offersGithub !== undefined
                    ? "Opens in side panel. Cmd-click opens in system browser."
                    : "Opens in side panel.",
                ]
              : []),
          ].join("\n");
          const canOpen = pullRequestActions !== undefined || openInReview !== undefined;
          const rowInner = (
            <>
              {!canOpen ? (
                <span
                  aria-label={`Pull request #${number}: ${summary.title} · ${meta}`}
                  className="thread-row-info-card__pr-reference"
                  role="img"
                  title={tooltip}
                >
                  {reference}
                </span>
              ) : (
                <OctantButton
                  aria-label={`Open pull request #${number}: ${summary.title} · ${meta}`}
                  className="thread-row-info-card__pr-reference thread-row-info-card__pr-open"
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey) {
                      if (pullRequestActions !== undefined) {
                        pullRequestActions.openInSystemBrowser(summary.identity);
                      } else if (offersGithub !== undefined) {
                        openOnGithub?.(summary.identity);
                      }
                      return;
                    }
                    if (pullRequestActions !== undefined) {
                      pullRequestActions.openInSidePanel(summary.identity, summary.title);
                    } else {
                      openInReview?.(summary.identity);
                    }
                  }}
                  title={tooltip}
                  type="button"
                  variant="ghost"
                >
                  {reference}
                </OctantButton>
              )}
              {pullRequestActions !== undefined ? (
                <PullRequestMoreMenu
                  linkedToThread={threadInView}
                  pullRequest={summary.identity}
                  {...(checkoutThreadId === undefined ? {} : { threadId: checkoutThreadId })}
                  title={summary.title}
                  triggerClassName="thread-row-info-card__pr-github"
                  triggerLabel={`More for pull request #${number}`}
                />
              ) : offersGithub === undefined ? null : (
                <OctantIconButton
                  className="thread-row-info-card__pr-github"
                  label={`Open #${number} on GitHub`}
                  onClick={() => openOnGithub?.(summary.identity)}
                  title={`Open #${number} on GitHub`}
                  type="button"
                  variant="bare"
                >
                  <ExternalLink aria-hidden="true" size={16} />
                </OctantIconButton>
              )}
            </>
          );
          const spanProps = {
            className: "thread-row-info-card__pr",
            "data-stack-join": stackJoin(props.summaries.items, index),
          };
          if (pullRequestActions === undefined) {
            return (
              <span {...spanProps} key={pullRequestKey(summary.identity)}>
                {rowInner}
              </span>
            );
          }
          return (
            <PullRequestContextMenu
              key={pullRequestKey(summary.identity)}
              linkedToThread={threadInView}
              pullRequest={summary.identity}
              render={<span {...spanProps} />}
              stopPropagation
              {...(checkoutThreadId === undefined ? {} : { threadId: checkoutThreadId })}
              title={summary.title}
            >
              {rowInner}
            </PullRequestContextMenu>
          );
        })}
      </span>
      {props.summaries.hiddenCount === 0 ? null : (
        <span className="thread-row-info-card__pr-more">
          +{String(props.summaries.hiddenCount)} more
        </span>
      )}
    </span>
  );
}

/** At most this many issues are named in the card; the rest are counted. */
const CARD_ISSUES = 5;

const ISSUE_MARK = {
  open: Issue,
  closed: CircleCheck,
  completed: CircleCheck,
  "not-planned": CircleSlash,
  unknown: CircleDashed,
};

/**
 * The issues the thread is linked to and those its tool calls wrote to, after
 * its pull requests, in the same one-line recipe: open or finished mark,
 * reference and title, with the repository or Linear and the state in the
 * tooltip and accessible name. A link no write has described says only
 * "Linked", in the neutral mark, since its title and state are unknown here and
 * the card asks no tracker. They are facts here, not links.
 */
function ThreadRowIssueList(props: {
  readonly issues: ReadonlyArray<ThreadCardIssue>;
  /** Touched issues past the navigation entry's bound. */
  readonly hiddenCount: number;
}) {
  const shown = props.issues.slice(0, CARD_ISSUES);
  const more = props.issues.length - shown.length + props.hiddenCount;
  return (
    <span aria-label="Issues" className="thread-row-info-card__prs" role="group">
      <span className="thread-row-info-card__pr-list">
        {shown.map((line) => {
          const state = issueForgeState(line.kind === "linked" ? undefined : line.issue.state);
          const Icon = ISSUE_MARK[state];
          const reference =
            line.kind === "linked"
              ? linkedIssueReference(line.link)
              : touchedIssueReference(line.issue);
          return (
            <span
              className="thread-row-info-card__pr"
              key={line.kind === "linked" ? linkedIssueKey(line.link) : touchedIssueKey(line.issue)}
            >
              <span
                aria-label={line.name}
                className="thread-row-info-card__pr-reference"
                role="img"
                title={line.name}
              >
                <span className="thread-row-info-card__pr-state" data-forge-state={state}>
                  <Icon aria-hidden="true" size={16} />
                </span>
                <span className="thread-row-info-card__pr-number" data-forge-state={state}>
                  {reference}
                </span>
                {line.kind === "linked" ? null : (
                  <span className="thread-row-info-card__pr-title">
                    {line.issue.title ?? touchedIssuePlace(line.issue)}
                  </span>
                )}
                {line.kind === "linked" || line.linked ? (
                  <span className="thread-row-info-card__issue-linked">Linked</span>
                ) : null}
              </span>
            </span>
          );
        })}
      </span>
      {more === 0 ? null : (
        <span className="thread-row-info-card__pr-more">+{String(more)} more</span>
      )}
    </span>
  );
}

/**
 * A delayed, non-modal summary of the facts the navigation row and its Project
 * context already carry, plus the row's exact linked pull requests. For a
 * thread that waits on the person and is not on screen it ends with what is
 * asked and the answers, which the row itself has no room for.
 *
 * It reads on the ordinary raised surface rather than the inverted tooltip
 * ground: the card's own tokens paint `--oct-fg` text, which on the tooltip's
 * `--oct-fg` background rendered the title invisible and left the facts at a
 * grey that failed against near-black.
 */
export function ThreadRowInfoCard(props: {
  readonly actions: ThreadRowActions;
  readonly lineageParentTitle?: string;
  readonly projectName: string | undefined;
  readonly thread: ThreadNavigationItem;
  readonly threadInView?: boolean;
}) {
  const live = threadStateFact(props.thread);
  const states = threadRowStates(props.thread);
  const format = useTimestampFormat();
  const snoozed = props.thread.shelf === "snoozed" && !props.thread.woke;
  const issues = threadCardIssues(props.thread);
  // The row's own age in the card's words, so the two never disagree beside each other.
  const age = threadAgeAgo(snoozed ? props.thread.snooze?.lastActivityAt : props.thread.updatedAt);
  const facts = threadRowFacts({
    ...(props.lineageParentTitle === undefined
      ? {}
      : { lineageParentTitle: props.lineageParentTitle }),
    projectName: props.projectName,
    thread: props.thread,
  });
  const waiting = useContext(ThreadRowAskContext);
  // The card is placed for the width it opened at: beside the sidebar when
  // wide, under its row when narrow. Once the window crosses that line it
  // stands where neither rule puts it (left open from 1440 to 900 it was
  // drawn 25px wide, a letter a line), so it steps aside until the row is
  // approached again and placed afresh.
  const moved = useCrossedNarrowLine();
  if (moved) return <span className="thread-row-info-card" data-moved="" />;
  return (
    <span className="thread-row-info-card">
      <span className="thread-row-info-card__header">
        <span className="thread-row-info-card__title">{props.thread.title}</span>
        {!snoozed && age !== undefined && <span className="thread-row-info-card__age">{age}</span>}
      </span>
      {snoozed && (
        <span className="thread-row-info-card__wake">
          <Clock aria-hidden="true" size={16} />
          <span>
            {props.thread.snooze === undefined
              ? "Snoozed"
              : threadWakeTitle(props.thread.snooze.until, format, props.thread.checkWait)}
          </span>
          {age !== undefined && (
            <span className="thread-row-info-card__age">Last active {age}</span>
          )}
        </span>
      )}
      {states.length === 0 ? null : (
        <span className="thread-row-info-card__states">
          {states.map((state) => (
            <span className="thread-row-info-card__state" key={state}>
              {state}
            </span>
          ))}
        </span>
      )}
      {facts.length === 0 && live === undefined ? null : (
        <span className="thread-row-info-card__facts">
          {live === undefined ? null : (
            <span className="thread-row-info-card__fact" data-live={live.status}>
              <span className="thread-row-info-card__mark">{live.mark}</span>
              <span className="thread-row-info-card__fact-label">
                {live.label}
                {live.step === undefined ? null : (
                  <span className="thread-row-info-card__step">{` · ${live.step}`}</span>
                )}
              </span>
            </span>
          )}
          {facts.map((fact) => (
            <span className="thread-row-info-card__fact" key={fact.key}>
              <span className="thread-row-info-card__fact-name">{fact.name}</span> {fact.mark}
              <span className="thread-row-info-card__fact-label">{fact.value}</span>
            </span>
          ))}
        </span>
      )}
      {props.thread.pullRequests === undefined ||
      (props.thread.pullRequests.items.length === 0 &&
        props.thread.pullRequests.hiddenCount === 0) ? null : (
        <ThreadRowPullRequests
          actions={props.actions}
          summaries={props.thread.pullRequests}
          thread={props.thread}
          {...(props.threadInView === true ? { threadInView: true } : {})}
        />
      )}
      {issues.length === 0 ? null : (
        <ThreadRowIssueList
          hiddenCount={props.thread.touchedIssues?.hiddenCount ?? 0}
          issues={issues}
        />
      )}
      {waiting === undefined ? null : (
        <SidebarRequestActions
          ask={waiting.ask}
          key={waiting.ask?.key ?? "none"}
          onOpen={waiting.onOpen}
          title={waiting.title}
        />
      )}
    </span>
  );
}
