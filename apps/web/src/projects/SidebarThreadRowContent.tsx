import type {
  PullRequestStackPlace,
  SidebarRowFieldId,
  SidebarRowLayout,
  SidebarRowLineKey,
  SidebarRowPullRequestDisplay,
  SidebarRowSlotItem,
  SidebarRowTimeDisplay,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import { pruneRenderedLineItems, sidebarRowLayoutHasField } from "@octant/domain";
import {
  CHECK_PRESENTATION,
  type StatusGlyph as StatusGlyphName,
  type StatusTone,
} from "@octant/theme/status-presentation";
import { pullRequestStateMark } from "../code/pullRequestState";
import { stackPlaceSentence } from "../code/stackPlace";
import { Bot, Clock, Layers, Network, HostTower, Monitor, Terminal, Ticket } from "../ui/icons";
import { issueForgeState } from "../ui/forgeState";
import type { ThreadRowIssueKey } from "./threadRowPullRequests";
import { CheckoutGlyph } from "./CheckoutGlyph";
import { ProjectMark } from "./ProjectMark";
import { CoordinatorMark, WorkerMark } from "./coordinatorMarks";
import { Fragment, type ReactNode } from "react";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { StatusGlyph } from "../ui/StatusGlyph";
import type { ThreadCheckoutChip, ThreadProviderIdentity } from "../shell/navigationModel";

type ThreadRowPullRequest = ThreadBoardPullRequestSummaries["items"][number];

/** The words a pull request's state is read as on a row. */
const PULL_REQUEST_STATE_WORD: Readonly<Record<ThreadRowPullRequest["state"], string>> = {
  open: "open",
  merged: "merged",
  closed: "closed",
  draft: "draft",
  unknown: "status unknown",
};

/** " and 15 more pull requests", or nothing when the row's pull request is the only one. */
function morePullRequestsWords(more: number | undefined): string {
  if (more === undefined || more <= 0) return "";
  return ` and ${String(more)} more ${more === 1 ? "pull request" : "pull requests"}`;
}

/** "pull request #12 open and 15 more pull requests": the mark's name, said once. */
function pullRequestWords(pullRequest: ThreadRowPullRequest, more: number | undefined): string {
  return `pull request #${String(pullRequest.identity.number)} ${PULL_REQUEST_STATE_WORD[pullRequest.state]}${morePullRequestsWords(more)}`;
}

/** "4 issues": how many other issues a thread wrote to. */
function issueCountWords(count: number): string {
  return `${String(count)} ${count === 1 ? "issue" : "issues"}`;
}

/**
 * The issue chip's name, also read in the row's: "issue KEY and 2 issues",
 * the key alone, or the count alone.
 */
function issuesWords(
  issueKey: { readonly reference: string } | undefined,
  count: number,
): string | undefined {
  const others = count > 0 ? issueCountWords(count) : undefined;
  if (issueKey === undefined) return others;
  return others === undefined
    ? `issue ${issueKey.reference}`
    : `issue ${issueKey.reference} and ${others}`;
}

/** "in a stack of 3": the stack mark's name. */
function stackWords(stack: PullRequestStackPlace): string {
  return `in a stack of ${String(stack.size)}`;
}

function terminalCountWords(count: number): string {
  return `${String(count)} running ${count === 1 ? "terminal" : "terminals"}`;
}

function subagentCountWords(count: number): string {
  return `${String(count)} running ${count === 1 ? "agent" : "agents"}`;
}

/**
 * A name on a quiet line keeps a floor of about four characters and its
 * ellipsis when the line is short of room. A name that fits that floor whole,
 * or a chip drawn as its glyph alone, asks for none, so it leaves no gap.
 */
function nameFloor(name: string | undefined): { readonly "data-floor"?: "none" } {
  return name === undefined || [...name].length <= 5 ? { "data-floor": "none" } : {};
}

/** The longest branch a row writes out before it folds the middle away. */
const BRANCH_CHARACTERS = 22;

/**
 * A long branch keeps its start (the kind of work) and its end (the name that
 * tells two apart) and gives up the middle, which a trailing ellipsis would
 * hide along with the end.
 */
export function middleTruncate(label: string, limit: number = BRANCH_CHARACTERS): string {
  const characters = [...label];
  if (characters.length <= limit) return label;
  const keep = limit - 1;
  const head = Math.ceil(keep / 2);
  return `${characters.slice(0, head).join("")}…${characters.slice(characters.length - (keep - head)).join("")}`;
}

/**
 * What a row says of its thread's state: a word with its mark at the end of
 * the second line, with the longer words in its tooltip. The age at the end of
 * the first line is the row's own `age`; this one is what the state counts.
 */
export interface SidebarThreadRowState {
  readonly status: SidebarThreadStatus;
  /** The state in words, such as "Working 14m" or "Permission", for the tooltip. */
  readonly text: string;
  /** The word the row draws, such as "Working", "Input" or "Ready". */
  readonly word: string;
  /** What the state counts, such as "14m"; absent when there is none to say. */
  readonly age?: string | undefined;
  /** The state's tone and glyph from the shared presentation table. */
  readonly tone: StatusTone;
  readonly glyph: StatusGlyphName;
}

/** Where a thread executes, when shown by the Environment field. */
export interface SidebarThreadRowEnvironment {
  readonly label: string;
  readonly kind: "local" | "remote";
}

/**
 * The one name a screen reader hears for a row: the thread's title first, then
 * where it lives, then how it stands. The marks inside the row are all
 * decoration of the same facts, so reading them again would say each twice.
 */
export function sidebarThreadRowLabel(input: {
  readonly title: string;
  readonly projectName?: string | undefined;
  /** Where the thread runs when Environment is shown on the row. */
  readonly environment?: string | undefined;
  /** The server a server Project's thread runs on. */
  readonly host?: string | undefined;
  readonly branch?: string | undefined;
  readonly state?: string | undefined;
  /** What a running turn is doing, in plain words. */
  readonly activity?: string | undefined;
  readonly age?: string | undefined;
  readonly wakes?: boolean | undefined;
  readonly pullRequest?: ThreadRowPullRequest | undefined;
  /** The thread's pull requests beyond `pullRequest`. */
  readonly morePullRequests?: number | undefined;
  readonly stack?: PullRequestStackPlace | undefined;
  readonly issueKey?: { readonly reference: string } | undefined;
  readonly issueCount?: number | undefined;
  readonly runningTerminalCount?: number | undefined;
  readonly runningSubagentCount?: number | undefined;
}): string {
  const hostSuffix =
    input.host === undefined || input.host === input.environment ? undefined : `on ${input.host}`;
  return [
    input.title,
    input.projectName,
    input.environment,
    input.branch,
    input.pullRequest === undefined
      ? undefined
      : pullRequestWords(input.pullRequest, input.morePullRequests),
    input.stack === undefined ? undefined : stackWords(input.stack),
    issuesWords(input.issueKey, input.issueCount ?? 0),
    input.runningTerminalCount === undefined || input.runningTerminalCount <= 0
      ? undefined
      : terminalCountWords(input.runningTerminalCount),
    input.runningSubagentCount === undefined || input.runningSubagentCount <= 0
      ? undefined
      : subagentCountWords(input.runningSubagentCount),
    input.state,
    input.wakes || input.state === undefined ? input.age : undefined,
    input.activity,
    hostSuffix,
  ]
    .filter((part): part is string => part !== undefined && part !== "")
    .join(", ");
}

const LINE_CLASS_BY_KEY: Readonly<Record<SidebarRowLineKey, string>> = {
  top: "sidebar-navigation__thread-main",
  middle: "sidebar-navigation__thread-context",
  bottom: "sidebar-navigation__thread-detail",
};

/** The words a title starts with, as two look-alikes share them. A title of
 * one or two words has no ending past its start to keep. */
function titleStart(title: string): string | undefined {
  const words = title.trim().split(/\s+/u);
  const [first, second] = words;
  if (first === undefined || second === undefined || words.length < 3) return undefined;
  return `${first} ${second}`.toLocaleLowerCase();
}

/**
 * The titles in one list that have a look-alike there: another, different
 * title that starts with the same two words. Only such a row keeps its
 * title's ending (`oneLineTitle`); every other title is told apart by its
 * start, and cut in its middle it lost the words that say what it is about
 * ("Keep the… modes.").
 */
export function similarTitles(titles: Iterable<string>): ReadonlySet<string> {
  const byStart = new Map<string, Set<string>>();
  for (const title of titles) {
    const start = titleStart(title);
    if (start === undefined) continue;
    const alike = byStart.get(start);
    if (alike === undefined) byStart.set(start, new Set([title]));
    else alike.add(title);
  }
  const similar = new Set<string>();
  for (const alike of byStart.values()) {
    if (alike.size > 1) for (const title of alike) similar.add(title);
  }
  return similar;
}

/** Keep the last words of a title that has a look-alike in its list. Both
 * parts are still in the row's text: the start gives up whole words when the
 * line runs out of room (`fitTitleWords`), and the ending is never wrapped, so
 * it never shows only its last word beside blank room ("Cart p… size)" for
 * "(phone size)"). Any other title is one run of text, cut at its end. */
function oneLineTitle(title: string, similar: boolean): ReactNode {
  if (!similar || title.length < 20) return title;
  // A title that was stored cut short ends in an ellipsis, and its last word
  // is where the cut fell, not an ending that tells two titles apart. Kept as
  // one, it gave the row two ellipses: "Why does the sideba… arrive…".
  if (title.endsWith("…") || title.endsWith("...")) return title;
  const lastSpace = title.lastIndexOf(" ");
  const previousSpace = title.lastIndexOf(" ", lastSpace - 1);
  // A bracketed ending is kept whole, up to 24 characters: cut to its last
  // word, "Cart prototype (document size)" read "Cart… size)", and the word
  // that told it from "Cart prototype (phone size)" was gone.
  const opening = title.endsWith(")") ? title.lastIndexOf(" (") : -1;
  const bracket = opening > 0 && title.length - opening <= 25;
  // Two words only while they stay short, so the start keeps some room.
  const split = bracket
    ? opening
    : previousSpace >= title.length / 2 && title.length - previousSpace - 1 <= 12
      ? previousSpace
      : lastSpace;
  const suffix =
    bracket || (split >= title.length / 2 && split < title.length - 1)
      ? title.slice(split)
      : Array.from(title).slice(-8).join("");
  return (
    <>
      <span className="middle-truncated-text__head">{title.slice(0, -suffix.length)}</span>
      <span className="middle-truncated-text__tail">
        <bdi>{suffix}</bdi>
      </span>
    </>
  );
}

const ellipsisWidths = new Map<string, number>();

function ellipsisWidth(element: HTMLElement): number {
  const font = getComputedStyle(element).font;
  const known = ellipsisWidths.get(font);
  if (known !== undefined) return known;
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) return 0;
  context.font = font;
  const width = context.measureText("…").width;
  ellipsisWidths.set(font, width);
  return width;
}

/**
 * Narrows the title's start to its last whole word that fits with the
 * ellipsis, so the browser's own ellipsis follows that word directly: cut at
 * the line's edge it fell inside a word ("Keep the sidebar scrol…") or after
 * a space ("Keep the sidebar …"). The leftover room is never more than the
 * next word, and it sits after the title, where a short title's room is.
 * When not even the first word fits beside a kept bracketed ending, the start
 * is the ellipsis alone ("…(phone size)"), never a cut word ("Car… (phone
 * size)"); a title with no kept ending keeps the line's own cut. A bracket
 * needs no space after that ellipsis: with it, "… (document size)" was 3px too
 * wide for a 127px line and lost its last bracket with nothing to show it, and
 * one row with the space over one without read as two styles ("tight"). An
 * ending still too long loses its first letters under its own ellipsis
 * ("cut"). A plain last word is not kept at that price: beside "Finished" in
 * the narrowest sidebar a row read "… modes." and named nothing, so the
 * ending gives way and the start takes the line on whole words ("Keep the…").
 */
function fitHeadWords(title: HTMLElement) {
  const head = title.querySelector<HTMLElement>(":scope > .middle-truncated-text__head") ?? title;
  head.style.removeProperty("max-width");
  title.removeAttribute("data-head-gone");
  title.removeAttribute("data-ending-gone");
  const text = head.firstChild;
  const range = document.createRange();
  if (!(text instanceof Text) || typeof range.getBoundingClientRect !== "function") return;
  const widthTo = (end: number): number => {
    range.setStart(text, 0);
    range.setEnd(text, end);
    return range.getBoundingClientRect().width;
  };
  const room = head.clientWidth;
  // A kept ending as wide as the line leaves the start no room at all.
  const crowded = room <= 0 && head !== title && title.clientWidth > 0;
  if (!crowded && (room <= 0 || widthTo(text.data.length) <= room + 0.5)) return;
  const ellipsis = ellipsisWidth(head);
  // The widest start that ends on a whole word and leaves the ellipsis room.
  const wholeWords = (line: number): number | undefined => {
    let cut: number | undefined;
    for (let space = text.data.indexOf(" "); space > 0; space = text.data.indexOf(" ", space + 1)) {
      const width = widthTo(space);
      if (width + ellipsis > line) break;
      cut = Math.ceil(width + ellipsis) + 1;
    }
    return cut;
  };
  const cut = wholeWords(room);
  if (cut !== undefined) head.style.maxWidth = `${cut}px`;
  else if (head === title) return;
  else if (title.lastElementChild?.textContent?.startsWith(" (") === true) {
    head.style.maxWidth = "0";
    for (const fit of ["tight", "cut"]) {
      title.setAttribute("data-head-gone", fit);
      if (title.scrollWidth <= title.clientWidth) break;
    }
  } else {
    title.setAttribute("data-ending-gone", "");
    const line = head.clientWidth;
    const start = wholeWords(line);
    const whole = widthTo(text.data.length);
    if (start !== undefined) head.style.maxWidth = `${start}px`;
    // One word that fits whole would stand as if it were the whole title.
    else if (whole <= line) head.style.maxWidth = `${Math.max(0, Math.floor(whole) - 1)}px`;
  }
}

/**
 * Fits a one-line title on whole words, and fits it again whenever its room
 * changes: the line's width, or a word, mark or action at the row's end (a
 * row that gained "Finished" kept the fit made for its age and read "Keep
 * th…"; one left by the pointer kept the fit made beside its actions).
 */
function fitTitleWords(title: HTMLSpanElement | null) {
  if (title === null || typeof ResizeObserver === "undefined") return;
  const line = title.parentElement;
  if (line === null) return;
  const observer = new ResizeObserver(() => fitHeadWords(title));
  // The spacer or the age grows back when the row's hover actions leave, and
  // the title, sized to its fit, does not.
  for (const box of [line, ...line.children]) observer.observe(box);
  return () => {
    observer.disconnect();
    title.removeAttribute("data-head-gone");
    title.removeAttribute("data-ending-gone");
    (
      title.querySelector<HTMLElement>(":scope > .middle-truncated-text__head") ?? title
    ).style.removeProperty("max-width");
  };
}

/** Measure the full inline combination even while the mark and
 * word are below, so a resize back to the wider layout cannot oscillate. */
function fitThreadStatus(copy: HTMLSpanElement | null) {
  if (copy === null || typeof ResizeObserver === "undefined") return;
  const title = copy.querySelector<HTMLElement>(".sidebar-navigation__thread-title");
  const word = copy.querySelector<HTMLElement>(".sidebar-navigation__thread-state-word");
  const top = title?.parentElement;
  const state = word?.parentElement;
  if (!title || !word || !top || !state) return;
  const wake = top.querySelector<HTMLElement>(".sidebar-navigation__thread-when[data-wake]");
  const provider = top.querySelector<HTMLElement>(
    "[data-wake] + .sidebar-navigation__thread-provider",
  );
  const observer = new ResizeObserver(() => {
    const age = state.querySelector<HTMLElement>(".sidebar-navigation__thread-state-time");
    const titleWidth =
      title.children.length === 0
        ? title.scrollWidth
        : [...title.children].reduce((width, part) => width + part.scrollWidth, 0);
    const wordWidth = word.offsetWidth;
    const stateWidth =
      wordWidth +
      (age ? age.offsetWidth + Number.parseFloat(getComputedStyle(state).columnGap) : 0);
    const gap = Number.parseFloat(getComputedStyle(top).columnGap);
    const providerWidth = provider?.offsetWidth ?? 0;
    const providerSpace =
      provider && providerWidth > 0
        ? providerWidth + gap + Number.parseFloat(getComputedStyle(provider).marginInlineStart)
        : 0;
    const required =
      titleWidth + stateWidth + 2 * gap + (wake ? wake.offsetWidth + gap : 0) + providerSpace;
    const crowded = required > top.clientWidth;
    // A folded mark can return to its own line, but never over the wake time.
    const providerBelow =
      crowded &&
      providerWidth > 0 &&
      wake !== null &&
      wordWidth + providerWidth + 2 * gap + wake.offsetWidth <= top.clientWidth;
    copy.toggleAttribute("data-status-below", crowded);
    copy.toggleAttribute("data-provider-below", providerBelow);
    if (crowded) copy.style.setProperty("--thread-state-width", `${wordWidth}px`);
  });
  observer.observe(top);
  observer.observe(title);
  observer.observe(word);
  observer.observe(state);
  if (wake) observer.observe(wake);
  if (provider) observer.observe(provider);
  return () => {
    observer.disconnect();
    copy.removeAttribute("data-status-below");
    copy.removeAttribute("data-provider-below");
    copy.style.removeProperty("--thread-state-width");
  };
}

/**
 * What a sidebar thread row shows, shared by the Project tree, Activity feed,
 * and Status list. When `layout` is supplied, items render on their configured
 * `top`, `middle`, and `bottom` lines with spacers, display variants, and the
 * chosen row-height rule (`fit` or `uniform`). Without `layout`, rows render
 * in Octant's default three-line shape.
 */
export function SidebarThreadRowContent(props: {
  readonly title: string;
  /** Optional slot-based row layout; absent keeps the built-in three-line shape. */
  readonly layout?: SidebarRowLayout & { readonly activityFeed?: boolean };
  /** Names the outside agent that started the thread, when one did. */
  readonly threadId?: string;
  readonly provider?: ThreadProviderIdentity;
  /**
   * A coordinator wears the coordinator mark in place of its provider's, so
   * the role reads at a glance in every view.
   */
  readonly coordinator?: boolean;
  /** A worker's coordinator, named as a fact beneath the title. */
  readonly coordinatorName?: string;
  /**
   * The thread is a worker of the coordinator with this title, listed outside
   * that coordinator: it wears the worker mark, the coordinator mark's smaller
   * pair, instead of its provider's.
   */
  readonly workerOf?: string;
  readonly projectName?: string;
  /** The Project the mark names; absent for "No Project", which keeps the folder and asks for nothing. */
  readonly projectId?: string;
  /** The computer or remote server this thread runs on. */
  readonly environment?: SidebarThreadRowEnvironment;
  readonly pullRequest?: ThreadRowPullRequest;
  /**
   * The thread's pull requests beyond `pullRequest`, counted after it as "+15"
   * so a thread that worked through many is not read as having one.
   */
  readonly morePullRequests?: number;
  /** Where the thread's stacked pull request stands; the row counts the stack's layers. */
  readonly stack?: PullRequestStackPlace;
  /** The issue the thread belongs to, named by its key. */
  readonly issueKey?: ThreadRowIssueKey;
  /** How many other issues the thread's tool calls wrote to. */
  readonly issueCount?: number;
  /** Running terminals owned by this thread. */
  readonly runningTerminalCount?: number;
  /** Running child subagents owned by this thread. */
  readonly runningSubagentCount?: number;
  readonly checkout?: ThreadCheckoutChip;
  /** The short age, or the time a snoozed thread returns. */
  readonly age?: { readonly label: string; readonly title?: string; readonly wakes?: true };
  /** The thread's state, which ends the row's second line in its word and mark. */
  readonly state?: SidebarThreadRowState;
  /** What a running turn is doing, in plain words, on the row's last line. */
  readonly activity?: string;
  /** The server a server Project's running turn is on, named beside its activity. */
  readonly host?: string;
  /** A coordinator's workers that its row stands for, counted beside the title. */
  readonly workerCounts?: ReactNode;
  /**
   * Another thread in the row's list starts with the same two words
   * (`similarTitles`), so a one-line title keeps its ending.
   */
  readonly similarTitle?: boolean;
}) {
  const startedBy = useAgentThreadName(props.threadId);
  const issueCount = props.issueCount ?? 0;
  const terminalCount = props.runningTerminalCount ?? 0;
  const subagentCount = props.runningSubagentCount ?? 0;
  const pullRequestMark =
    props.pullRequest === undefined ? undefined : pullRequestStateMark(props.pullRequest.state);
  const stateGlyph =
    props.state === undefined ? null : <StatusGlyph glyph={props.state.glyph} size={16} />;

  // A layout's time-and-status field can name the state itself, with its mark.
  // Otherwise the state is a word at the end of the second line, and the field
  // draws the time alone. Named, the state keeps the time the row would show in
  // that field: how long a turn has run ("Working 4m"), how long the thread has
  // waited on the person ("Permission 3m", "Waiting 5m"), how long ago a turn
  // finished ("Ready 12m"), or how long until a limit resets ("Limited 2h").
  // The caller hands that time in as `age` (`threadRowTime`), and nothing for a
  // snooze that ended. Only Ready once carried it, and a Permission or Working
  // row showed no time while a row with no state showed its age. A snoozed
  // row's time counts to when it wakes, which "Ready 3h" would misread as three
  // hours since the turn, so that time keeps its own place and "Wakes" tooltip.
  const renderLabelledState = (): ReactNode => {
    if (props.state === undefined) return null;
    const wakes = props.age?.wakes === true;
    // Keep wake times separate. Requests and completed turns keep their age
    // in the accessible name without competing with the project for space.
    const { status } = props.state;
    const shortLabel =
      props.layout?.activityFeed && (status === "attention" || status === "unread");
    // "Finished", not "Done": Done is the Board's word for a thread the person
    // confirmed, and the same thread sat under the Board's Waiting.
    const word = shortLabel && status === "unread" ? "Finished" : props.state.word;
    const time = wakes || shortLabel ? undefined : props.age?.label;
    return (
      <>
        <span
          className="sidebar-navigation__thread-state"
          title={
            time === undefined
              ? props.state.text
              : `${props.state.status === "attention" ? props.state.text : props.state.word} ${time}`
          }
        >
          <span
            className="sidebar-navigation__thread-state-word"
            data-activity={props.state.status}
            data-glyph={props.state.glyph}
            data-tone={props.state.tone}
          >
            {props.state.status === "attention" ? (
              <span aria-label={props.state.text} role="img">
                {stateGlyph}
              </span>
            ) : (
              <>
                {stateGlyph}
                <span>{word}</span>
              </>
            )}
          </span>
          {time === undefined ? null : (
            <>
              {" "}
              <span className="sidebar-navigation__thread-state-time">{time}</span>
            </>
          )}
        </span>
        {wakes ? whenNode : null}
      </>
    );
  };

  const whenNode =
    props.age === undefined ? null : (
      <span className="sidebar-navigation__thread-when" data-wake={props.age.wakes}>
        <span className="sidebar-navigation__thread-age" title={props.age.title}>
          {props.age.wakes && <Clock aria-hidden="true" size={12} />}
          {props.age.label}
        </span>
      </span>
    );

  // The word never opens or keeps a line of its own: it ends the second line,
  // where the provider's mark otherwise stands, so a thread that starts or
  // stops being in a state does not change its row's height.
  const statusWordNode =
    props.state === undefined ? null : (
      <span
        className="sidebar-navigation__thread-word"
        data-activity={props.state.status}
        data-glyph={props.state.glyph}
        data-tone={props.state.tone}
        title={props.state.text}
      >
        {props.state.status === "attention" ? (
          <span aria-label={props.state.text} role="img">
            {stateGlyph}
          </span>
        ) : (
          <>
            {stateGlyph}
            {props.state.word}
          </>
        )}
      </span>
    );

  // A coordinator and a coordinator's worker wear their role's mark in place
  // of the provider's, so the role reads at a glance in every view.
  const provider =
    props.coordinator === true ? (
      <span className="sidebar-navigation__thread-provider" title="Coordinator">
        <CoordinatorMark />
      </span>
    ) : props.workerOf !== undefined ? (
      <span className="sidebar-navigation__thread-provider" title={`Worker of ${props.workerOf}`}>
        <WorkerMark coordinatorName={props.workerOf} />
      </span>
    ) : props.provider === undefined ? (
      // A thread with no provider keeps the mark's empty place, so its age
      // ends at the same edge as every other row's and its title has the
      // same room.
      <span aria-hidden="true" className="sidebar-navigation__thread-provider" />
    ) : (
      <span className="sidebar-navigation__thread-provider" title={props.provider.displayName}>
        <ProviderGlyph
          displayName={props.provider.displayName}
          driverKind={props.provider.driverKind}
          size={12}
        />
      </span>
    );

  const pullRequestChecksNote = (checks: ThreadRowPullRequest["checks"] | undefined): string =>
    checks === undefined || checks === "unknown"
      ? ""
      : ` · checks ${CHECK_PRESENTATION[checks].label.toLowerCase()}`;

  const renderPullRequestNode = (display: SidebarRowPullRequestDisplay): ReactNode =>
    props.pullRequest === undefined && props.stack === undefined ? null : (
      <>
        {props.pullRequest === undefined || pullRequestMark === undefined ? null : (
          <span
            aria-label={pullRequestWords(props.pullRequest, props.morePullRequests)}
            className="sidebar-navigation__thread-pr sidebar-navigation__thread-pr-mark"
            data-display={display}
            data-glyph={pullRequestMark.glyph}
            data-forge-state={props.pullRequest.state}
            data-pr-state={pullRequestMark.tone}
            data-state={props.pullRequest.state}
            data-tone={pullRequestMark.statusTone}
            role="img"
            title={`Pull request #${String(props.pullRequest.identity.number)} · ${PULL_REQUEST_STATE_WORD[props.pullRequest.state]}${pullRequestChecksNote(props.pullRequest.checks)}${morePullRequestsWords(props.morePullRequests)}`}
          >
            <pullRequestMark.Icon aria-hidden="true" size={16} />
            {display === "icon-only" ? null : (
              <>
                <span aria-hidden="true">{`#${String(props.pullRequest.identity.number)}`}</span>
                {props.morePullRequests === undefined || props.morePullRequests <= 0 ? null : (
                  <span aria-hidden="true" className="sidebar-navigation__thread-pr-more">
                    +{String(props.morePullRequests)}
                  </span>
                )}
              </>
            )}
            {display === "with-checks" &&
            (props.pullRequest.checks === "passing" ||
              props.pullRequest.checks === "failing" ||
              props.pullRequest.checks === "pending") ? (
              <span
                aria-hidden="true"
                className="sidebar-navigation__thread-pr-checks"
                data-checks={props.pullRequest.checks}
                data-glyph={CHECK_PRESENTATION[props.pullRequest.checks].glyph}
                data-tone={CHECK_PRESENTATION[props.pullRequest.checks].tone}
              >
                <StatusGlyph glyph={CHECK_PRESENTATION[props.pullRequest.checks].glyph} size={16} />
              </span>
            ) : null}
          </span>
        )}
        {props.stack === undefined ? null : (
          <span
            aria-label={stackWords(props.stack)}
            className="sidebar-navigation__thread-count"
            data-count="stack"
            role="img"
            title={stackPlaceSentence(props.stack)}
          >
            <Layers aria-hidden="true" size={16} />
            <span aria-hidden="true">{String(props.stack.size)}</span>
          </span>
        )}
      </>
    );

  const pullRequestNode = renderPullRequestNode("icon-and-number");

  // One chip for the thread's issues, read the way the pull request's is
  // (a number, then "+2"): one ticket, the key of the issue it belongs to, then how many
  // others it wrote to. Two tickets side by side read as two marks of one kind.
  const issuesWordsForChip = issuesWords(props.issueKey, issueCount);
  const issuesNode =
    issuesWordsForChip === undefined ? null : (
      <span
        aria-label={issuesWordsForChip}
        className="sidebar-navigation__thread-count"
        data-count={props.issueKey === undefined ? "issues" : "issue-key"}
        data-forge-state={
          props.issueKey === undefined ? undefined : issueForgeState(props.issueKey.state)
        }
        {...(props.issueKey === undefined ? {} : nameFloor(props.issueKey.reference))}
        role="img"
        title={[
          props.issueKey?.name,
          issueCount <= 0
            ? undefined
            : `Wrote to ${issueCountWords(issueCount)}${props.issueKey === undefined ? "" : ` besides ${props.issueKey.reference}`}`,
        ]
          .filter((part) => part !== undefined)
          .join(" · ")}
      >
        <Ticket aria-hidden="true" size={16} />
        {props.issueKey === undefined ? (
          <span aria-hidden="true">{String(issueCount)}</span>
        ) : (
          <>
            <span aria-hidden="true" className="sidebar-navigation__thread-issue-key">
              {props.issueKey.reference}
            </span>
            {issueCount <= 0 ? null : (
              <span aria-hidden="true" className="sidebar-navigation__thread-issue-more">
                +{String(issueCount)}
              </span>
            )}
          </>
        )}
      </span>
    );

  const terminalsNode =
    terminalCount <= 0 ? null : (
      <span
        aria-label={terminalCountWords(terminalCount)}
        className="sidebar-navigation__thread-count"
        data-count="terminals"
        role="img"
        title={terminalCountWords(terminalCount)}
      >
        <Terminal aria-hidden="true" size={16} />
        <span aria-hidden="true">{String(terminalCount)}</span>
      </span>
    );

  const subagentsNode =
    subagentCount <= 0 ? null : (
      <span
        aria-label={subagentCountWords(subagentCount)}
        className="sidebar-navigation__thread-count"
        data-count="subagents"
        role="img"
        title={subagentCountWords(subagentCount)}
      >
        <Bot aria-hidden="true" size={16} />
        <span aria-hidden="true">{String(subagentCount)}</span>
      </span>
    );

  const hasDetail =
    startedBy !== undefined ||
    props.coordinatorName !== undefined ||
    props.activity !== undefined ||
    props.host !== undefined;

  const detailNode = !hasDetail ? null : (
    <>
      {startedBy === undefined ? null : (
        <span className="sidebar-navigation__thread-project" title={`Started by ${startedBy}`}>
          <Bot aria-hidden="true" size={16} />
          <span className="sidebar-navigation__thread-project-label">
            {`Started by ${startedBy}`}
          </span>
        </span>
      )}
      {props.coordinatorName === undefined ? null : (
        <span
          className="sidebar-navigation__thread-project"
          title={`Coordinator: ${props.coordinatorName}`}
        >
          <Network aria-hidden="true" size={16} />
          <span className="sidebar-navigation__thread-project-label">{props.coordinatorName}</span>
        </span>
      )}
      {props.activity === undefined ? null : (
        <span className="sidebar-navigation__thread-activity" title={props.activity}>
          {props.activity}
        </span>
      )}
      {props.host === undefined ? null : (
        <span className="sidebar-navigation__thread-host" title={`On ${props.host}`}>
          <HostTower aria-hidden="true" size={16} />
          <span className="sidebar-navigation__thread-host-label">{props.host}</span>
        </span>
      )}
    </>
  );

  if (props.layout !== undefined) {
    const layout = props.layout;
    const showsTimeAndStatus = sidebarRowLayoutHasField(layout, "time-and-status");
    const showsEnvironment = sidebarRowLayoutHasField(layout, "environment");
    // Where the layout asks for the state's label beside the time, that field
    // already names the state, so the row adds no second word.
    const labelsState = [...layout.lines.top, ...layout.lines.middle, ...layout.lines.bottom].some(
      (item) =>
        item.kind === "field" && item.field === "time-and-status" && item.display === "with-label",
    );
    const wordNode = labelsState ? null : statusWordNode;
    const detailWithoutDuplicateHost =
      startedBy !== undefined ||
      props.coordinatorName !== undefined ||
      props.activity !== undefined ||
      (!showsEnvironment && props.host !== undefined);

    const isPopulated = (field: SidebarRowFieldId): boolean => {
      switch (field) {
        case "title":
          return true;
        case "time-and-status":
          return whenNode !== null || (labelsState && props.state !== undefined);
        case "project-icon":
        case "project-name":
          return props.projectName !== undefined;
        case "environment":
          return props.environment !== undefined;
        case "branch":
          return props.checkout !== undefined;
        case "pull-request":
          return pullRequestNode !== null;
        case "linked-issues":
          return issuesNode !== null;
        case "running-terminals":
          return terminalsNode !== null;
        case "running-subagents":
          return subagentsNode !== null;
        case "provider":
          return provider !== null;
        case "live-step":
          return detailWithoutDuplicateHost;
      }
    };

    const renderSlotItem = (item: SidebarRowSlotItem, key: string): ReactNode => {
      if (item.kind === "spacer") {
        return <span aria-hidden="true" className="sidebar-navigation__thread-spacer" key={key} />;
      }
      switch (item.field) {
        case "title":
          return (
            <Fragment key={key}>
              <span
                className="oct-nav-name sidebar-navigation__thread-title"
                data-title-lines={item.display}
                ref={item.display === "one-line" ? fitTitleWords : undefined}
                // A title that gains or loses its kept ending is a new
                // element, so the fit made for its other shape leaves with it.
                key={props.similarTitle === true ? "ending" : "start"}
              >
                {item.display === "one-line"
                  ? oneLineTitle(props.title, props.similarTitle === true)
                  : props.title}
              </span>
              {props.workerCounts}
            </Fragment>
          );
        case "time-and-status":
          return (
            <Fragment key={key}>
              {(item.display === "with-label" ? renderLabelledState() : null) ?? whenNode}
            </Fragment>
          );
        case "project-icon":
          return props.projectName === undefined ? null : (
            <span
              className="sidebar-navigation__thread-project-icon"
              key={key}
              title={props.projectName}
            >
              <ProjectMark
                name={props.projectName}
                {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
              />
            </span>
          );
        case "project-name":
          return props.projectName === undefined ? null : (
            <span
              className="sidebar-navigation__thread-project"
              key={key}
              title={props.projectName}
              {...nameFloor(props.projectName)}
            >
              <span className="sidebar-navigation__thread-project-label">{props.projectName}</span>
            </span>
          );
        case "environment": {
          if (props.environment === undefined) return null;
          const Computer = props.environment.kind === "local" ? Monitor : HostTower;
          const display = item.display;
          return (
            <span
              aria-label={display === "icon-only" ? props.environment.label : undefined}
              className="sidebar-navigation__thread-environment"
              data-kind={props.environment.kind}
              data-display={display}
              {...nameFloor(display === "icon-only" ? undefined : props.environment.label)}
              key={key}
              role={display === "icon-only" ? "img" : undefined}
              title={props.environment.label}
            >
              {display === "name-only" ? null : <Computer aria-hidden="true" size={16} />}
              {display === "icon-only" ? null : (
                <span className="sidebar-navigation__thread-environment-label">
                  {props.environment.label}
                </span>
              )}
            </span>
          );
        }
        case "branch":
          return props.checkout === undefined ? null : (
            <span
              aria-label={item.display === "icon-only" ? props.checkout.label : undefined}
              className="sidebar-navigation__thread-checkout"
              data-display={item.display}
              {...nameFloor(
                item.display === "icon-only" ? undefined : middleTruncate(props.checkout.label),
              )}
              key={key}
              role={item.display === "icon-only" ? "img" : undefined}
              title={props.checkout.label}
            >
              {item.display === "name-only" ? null : <CheckoutGlyph checkout={props.checkout} />}
              {item.display === "icon-only" ? null : (
                <span className="sidebar-navigation__thread-checkout-label">
                  {middleTruncate(props.checkout.label)}
                </span>
              )}
            </span>
          );
        case "pull-request":
          return (
            <Fragment key={key}>
              {renderPullRequestNode(item.display ?? "icon-and-number")}
            </Fragment>
          );
        case "linked-issues":
          return <Fragment key={key}>{issuesNode}</Fragment>;
        case "running-terminals":
          return <Fragment key={key}>{terminalsNode}</Fragment>;
        case "running-subagents":
          return <Fragment key={key}>{subagentsNode}</Fragment>;
        case "provider":
          return <Fragment key={key}>{provider}</Fragment>;
        case "live-step":
          return !detailWithoutDuplicateHost ? null : (
            <span className="sidebar-navigation__thread-live-group" key={key}>
              {startedBy === undefined ? null : (
                <span
                  className="sidebar-navigation__thread-project"
                  title={`Started by ${startedBy}`}
                >
                  <Bot aria-hidden="true" size={16} />
                  <span className="sidebar-navigation__thread-project-label">
                    {`Started by ${startedBy}`}
                  </span>
                </span>
              )}
              {props.coordinatorName === undefined ? null : (
                <span
                  className="sidebar-navigation__thread-project"
                  title={`Coordinator: ${props.coordinatorName}`}
                >
                  <Network aria-hidden="true" size={16} />
                  <span className="sidebar-navigation__thread-project-label">
                    {props.coordinatorName}
                  </span>
                </span>
              )}
              {props.activity === undefined ? null : (
                <span className="sidebar-navigation__thread-activity" title={props.activity}>
                  {props.activity}
                </span>
              )}
              {!showsEnvironment && props.host !== undefined ? (
                <span className="sidebar-navigation__thread-host" title={`On ${props.host}`}>
                  <HostTower aria-hidden="true" size={16} />
                  <span className="sidebar-navigation__thread-host-label">{props.host}</span>
                </span>
              ) : null}
            </span>
          );
      }
    };

    const configuredTitle = layout.lines.middle.find(
      (item): item is Extract<SidebarRowSlotItem, { readonly field: "title" }> =>
        item.kind === "field" && item.field === "title",
    );
    const keptTop = pruneRenderedLineItems(layout.lines.top, isPopulated);
    // A first line left with nothing but the time (the Project is not named
    // because every listed thread is in one) takes the title from the line
    // below, and the lines under it move up. Seen before this: "5h" alone on
    // the first line over "Keep the … modes." cut in the middle.
    const keptTopFields = keptTop.filter((item) => item.kind === "field");
    const liftTitle =
      configuredTitle !== undefined &&
      keptTopFields.length > 0 &&
      keptTopFields.every((item) => item.field === "time-and-status");
    const configuredLines: Readonly<Record<SidebarRowLineKey, ReadonlyArray<SidebarRowSlotItem>>> =
      liftTitle
        ? {
            top: [configuredTitle, { kind: "spacer" }, ...keptTopFields],
            middle: layout.lines.bottom,
            bottom: [],
          }
        : layout.lines;
    const prunedTop = liftTitle ? configuredLines.top : keptTop;
    const prunedMiddle = pruneRenderedLineItems(configuredLines.middle, isPopulated);
    const prunedBottomLine = pruneRenderedLineItems(configuredLines.bottom, isPopulated);

    // In fit mode, if middle carries only the provider icon and nothing else
    // for this thread, keep the row compact by folding the provider onto the
    // end of the top line instead of opening a second line for one glyph.
    const middlePopulatedFields = prunedMiddle.filter((item) => item.kind === "field");
    const foldProviderOntoTop =
      layout.rowHeight === "fit" &&
      middlePopulatedFields.length === 1 &&
      middlePopulatedFields[0]?.field === "provider" &&
      prunedTop.some((item) => item.kind === "field" && item.field === "title");
    // The same for a last line that carries only the provider under a title
    // line: the mark ends the title's line, so such a row is as tall as its
    // neighbours (measured 71px against 57px with the mark on a third line).
    const bottomPopulatedFields = prunedBottomLine.filter((item) => item.kind === "field");
    const foldProviderOntoMiddle =
      layout.rowHeight === "fit" &&
      provider !== null &&
      bottomPopulatedFields.length === 1 &&
      bottomPopulatedFields[0]?.field === "provider" &&
      prunedMiddle.some((item) => item.kind === "field" && item.field === "title");
    const prunedBottom = foldProviderOntoMiddle ? [] : prunedBottomLine;
    // The state's word ends the second line only where that line is drawn
    // without it, and the first otherwise. It never opens or keeps a line, so
    // a thread that starts or stops being in a state does not change its row's
    // height.
    const wordOn: SidebarRowLineKey | undefined =
      wordNode === null
        ? undefined
        : prunedMiddle.length > 0 && !foldProviderOntoTop
          ? "middle"
          : "top";

    // Guardrail: when Time and status is hidden, a snooze's wake time still
    // stays pinned at the end of the top line, and the state's word still ends
    // a line, so rested or urgent work is never silently invisible.
    const pinnedStatusOnTop = !showsTimeAndStatus && whenNode !== null;

    const canMoveStatus =
      props.state !== undefined &&
      labelsState &&
      !props.workerCounts &&
      prunedTop.length === 3 &&
      prunedTop[0]?.kind === "field" &&
      prunedTop[0].field === "title" &&
      prunedTop[0].display === "one-line" &&
      prunedTop[1]?.kind === "spacer" &&
      prunedTop[2]?.kind === "field" &&
      prunedTop[2].field === "time-and-status" &&
      ((prunedMiddle.length > 0 && !foldProviderOntoTop) ||
        (props.age?.wakes === true && layout.rowHeight === "fit")) &&
      prunedBottom.length === 0;

    const resolvedLines: ReadonlyArray<{
      readonly key: SidebarRowLineKey;
      readonly configured: ReadonlyArray<SidebarRowSlotItem>;
      readonly items: ReadonlyArray<SidebarRowSlotItem>;
    }> = [
      { key: "top", configured: configuredLines.top, items: prunedTop },
      {
        key: "middle",
        configured: configuredLines.middle,
        items: foldProviderOntoTop ? [] : prunedMiddle,
      },
      { key: "bottom", configured: configuredLines.bottom, items: prunedBottom },
    ];

    return (
      <span
        className="sidebar-navigation__thread-copy"
        data-custom-layout="true"
        data-row-height={layout.rowHeight}
        // Reconnect the size observer when a folded mark arrives or leaves.
        key={canMoveStatus && foldProviderOntoTop ? "folded" : "standard"}
        ref={canMoveStatus ? fitThreadStatus : undefined}
      >
        {resolvedLines.map(({ key, configured, items }) => {
          const hasConfiguredFields = configured.some((item) => item.kind === "field");
          const hasPinnedStatus = key === "top" && pinnedStatusOnTop;
          // The state's word stands in for the provider's folded mark.
          const hasFoldedProvider =
            (key === "top" && foldProviderOntoTop && provider !== null && wordOn !== "top") ||
            (key === "middle" && foldProviderOntoMiddle && wordOn !== "middle");
          const hasWord = key === wordOn;
          const isEmpty = items.length === 0 && !hasPinnedStatus && !hasFoldedProvider && !hasWord;
          if (isEmpty && (layout.rowHeight === "fit" || !hasConfiguredFields)) {
            return null;
          }
          const titleItem = configured.find(
            (item): item is Extract<SidebarRowSlotItem, { readonly field: "title" }> =>
              item.kind === "field" && item.field === "title",
          );
          const hasSpacer = items.some((item) => item.kind === "spacer");
          return (
            <span
              aria-hidden={isEmpty ? true : undefined}
              className={`${LINE_CLASS_BY_KEY[key]} sidebar-navigation__thread-line`}
              data-empty={isEmpty ? "true" : undefined}
              data-has-spacer={hasSpacer ? "true" : undefined}
              data-line={key}
              data-title-lines={titleItem?.display}
              key={key}
            >
              {items.map((item, index) => renderSlotItem(item, `${key}-${String(index)}`))}
              {hasPinnedStatus ? (
                <span className="sidebar-navigation__thread-pinned-status">{whenNode}</span>
              ) : null}
              {hasFoldedProvider ? provider : null}
              {hasWord ? wordNode : null}
            </span>
          );
        })}
      </span>
    );
  }

  const hasQuietLine =
    props.projectName !== undefined ||
    props.environment !== undefined ||
    props.checkout !== undefined ||
    props.pullRequest !== undefined ||
    props.stack !== undefined ||
    props.issueKey !== undefined ||
    issueCount > 0 ||
    terminalCount > 0 ||
    subagentCount > 0;
  return (
    <span className="sidebar-navigation__thread-copy">
      <span className="sidebar-navigation__thread-main">
        <span
          className="oct-nav-name sidebar-navigation__thread-title"
          key={props.similarTitle === true ? "ending" : "start"}
          ref={fitTitleWords}
        >
          {oneLineTitle(props.title, props.similarTitle === true)}
        </span>
        {props.workerCounts}
        {whenNode}
        {hasQuietLine ? null : (statusWordNode ?? provider)}
      </span>
      {hasQuietLine ? (
        <span className="sidebar-navigation__thread-context">
          {props.projectName === undefined ? null : (
            <span
              className="sidebar-navigation__thread-project"
              title={props.projectName}
              {...nameFloor(props.projectName)}
            >
              <ProjectMark
                name={props.projectName}
                {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
              />
              <span className="sidebar-navigation__thread-project-label">{props.projectName}</span>
            </span>
          )}
          {props.environment === undefined ? null : (
            <span
              className="sidebar-navigation__thread-environment"
              title={props.environment.label}
              {...nameFloor(props.environment.label)}
            >
              <HostTower aria-hidden="true" size={16} />
              <span className="sidebar-navigation__thread-environment-label">
                {props.environment.label}
              </span>
            </span>
          )}
          {props.checkout === undefined ? null : (
            <span
              className="sidebar-navigation__thread-checkout"
              title={props.checkout.label}
              {...nameFloor(middleTruncate(props.checkout.label))}
            >
              <CheckoutGlyph checkout={props.checkout} />
              <span className="sidebar-navigation__thread-checkout-label">
                {middleTruncate(props.checkout.label)}
              </span>
            </span>
          )}
          {/* Each count is one mark: a glyph and a number, named in words for
              a screen reader and a tooltip, so a list of rows can be scanned
              for how much each thread carries. The hover card lists them. */}
          {pullRequestNode}
          {issuesNode}
          {terminalsNode}
          {subagentsNode}
          {statusWordNode ?? provider}
        </span>
      ) : null}
      {hasDetail ? <span className="sidebar-navigation__thread-detail">{detailNode}</span> : null}
    </span>
  );
}
