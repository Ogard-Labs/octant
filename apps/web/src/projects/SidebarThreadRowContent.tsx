import type {
  PullRequestStackPlace,
  SidebarRowFieldId,
  SidebarRowLayout,
  SidebarRowLineKey,
  SidebarRowPullRequestDisplay,
  SidebarRowSlotItem,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import { pruneRenderedLineItems, sidebarRowLayoutHasField } from "@octant/domain";
import {
  CHECK_PRESENTATION,
  type StatusGlyph as StatusGlyphName,
  type StatusTone,
} from "@octant/theme/status-presentation";
import { pullRequestStateMark } from "../checkout/pullRequestState";
import { stackPlaceSentence } from "../checkout/stackPlace";
import { Bot, Clock, Devices, Issue, Layers, Monitor, Network, Pin, Terminal } from "../ui/icons";
import { issueForgeState } from "../ui/forgeState";
import type { ThreadRowIssueKey } from "./threadRowPullRequests";
import { CheckoutGlyph } from "./CheckoutGlyph";
import { ProjectMark } from "./ProjectMark";
import { CoordinatorMark, ProjectConversationMark, WorkerMark } from "./coordinatorMarks";
import { Fragment, type ReactNode } from "react";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { ProviderGlyph, hasProviderLogo } from "../providers/ProviderGlyph";
import { StatusGlyph } from "../ui/StatusGlyph";
import { StatusMark } from "../ui/StatusMark";
import type { ThreadCheckoutChip, ThreadProviderIdentity } from "../shell/navigationModel";
import type { PresentedRowLayout } from "../shell/sidebarRowProperties";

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
/**
 * A pull request's checks in the tooltip, in the words the pull request list
 * uses ("Checks passing"), not the shared chip's past tense ("Passed").
 */
const CHECKS_WORDS = {
  passing: "checks passing",
  failing: "checks failing",
  pending: "checks pending",
} as const;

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
  return `${String(count)} working ${count === 1 ? "agent" : "agents"}`;
}

/**
 * A name on a quiet line keeps a floor of about four characters and its
 * ellipsis when the line is short of room, and a Project's of about eight. A
 * name that fits its floor whole, or a chip drawn as its glyph alone, asks for
 * none, so it leaves no gap.
 */
function nameFloor(name: string | undefined, letters = 5): { readonly "data-floor"?: "none" } {
  return name === undefined || [...name].length <= letters ? { "data-floor": "none" } : {};
}

/**
 * An issue key as its team prefix and its number. The prefix gives way from its
 * start in a narrow sidebar ("…FORM-12345") and the number never does: "PLAT…"
 * named no issue. A key with no prefix ("#3") is its number alone.
 */
function issueKeyParts(reference: string): { readonly prefix: string; readonly number: string } {
  const split = reference.lastIndexOf("-") + 1;
  return split > 0 && split < reference.length
    ? { prefix: reference.slice(0, split), number: reference.slice(split) }
    : { prefix: "", number: reference };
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
 * What a row says of its thread's state: a word with its mark, with the longer
 * words in its tooltip. The row's own time is `age`; this one is what the state
 * counts.
 */
export interface SidebarThreadRowState {
  readonly status: SidebarThreadStatus;
  /** The state in words, such as "Working 14m" or "Needs you: permission", for the tooltip. */
  readonly text: string;
  /** The word the row draws, such as "Working", "Needs you" or "Finished". */
  readonly word: string;
  /** What the state counts, such as "14m"; absent when there is none to say. */
  readonly age?: string | undefined;
  /** The state's tone and glyph from the shared presentation table. */
  readonly tone: StatusTone;
  readonly glyph: StatusGlyphName;
}

/** Where a thread executes, when shown by the Computer field. */
export interface SidebarThreadRowEnvironment {
  readonly label: string;
  readonly kind: "local" | "remote";
}

/**
 * Whether a row hands its computer to the layout's Computer field. A row that
 * names its Project stands in a list of threads from everywhere, so it names
 * the computer too, this one included. In the Project tree the heading has
 * said where the threads live, so a row there names only another computer.
 */
export function sidebarRowShowsComputer(
  environment: SidebarThreadRowEnvironment,
  layout: SidebarRowLayout,
): boolean {
  return (
    environment.kind === "remote" ||
    sidebarRowLayoutHasField(layout, "project-name") ||
    sidebarRowLayoutHasField(layout, "project-icon")
  );
}

/**
 * The one name a screen reader hears for a row: the thread's title first, then
 * where it lives, then how it stands. The marks inside the row are all
 * decoration of the same facts, so reading them again would say each twice.
 */
export function sidebarThreadRowLabel(input: {
  readonly title: string;
  readonly projectName?: string | undefined;
  /** Compact multi-Project scope for named coordinators spanning Projects. */
  readonly coordinatorScope?: string | undefined;
  /** Destination Project for a worker shown under an owner in another Project. */
  readonly destinationProjectName?: string | undefined;
  /** Coordinator owning this worker, when shown on the row. */
  readonly coordinatorName?: string | undefined;
  /** Where the thread runs when the row names its computer. */
  readonly environment?: string | undefined;
  /** The server a server Project's thread runs on. */
  readonly host?: string | undefined;
  readonly branch?: string | undefined;
  /** The person pinned the thread; the list's rows say it, since no heading does. */
  readonly pinned?: boolean | undefined;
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
    input.coordinatorScope ?? input.projectName,
    input.destinationProjectName,
    input.coordinatorName === undefined ? undefined : `Coordinator: ${input.coordinatorName}`,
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
    input.pinned === true ? "Pinned" : undefined,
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

function holdsOnlyProvider(items: ReadonlyArray<SidebarRowSlotItem>): boolean {
  const fields = items.filter((item) => item.kind === "field");
  return fields.length === 1 && fields[0]?.field === "provider";
}

function isLabelledState(item: SidebarRowSlotItem | undefined): boolean {
  return (
    item?.kind === "field" && item.field === "time-and-status" && item.display === "with-label"
  );
}

/**
 * Whether a quiet line opens with the labelled state. The state then leads the
 * line and its time closes it, so the times of a list stand under each other.
 */
function opensWithState(items: ReadonlyArray<SidebarRowSlotItem>): boolean {
  return isLabelledState(items[0]) && !holdsTitle(items);
}

/**
 * Whether a quiet line ends in the labelled state, after a spacer. The state
 * and its time then stand together at the line's end, clear of what is before
 * them.
 */
function closesWithState(items: ReadonlyArray<SidebarRowSlotItem>): boolean {
  return isLabelledState(items.at(-1)) && items.at(-2)?.kind === "spacer" && !holdsTitle(items);
}

/** Where a line draws the labelled state: at a quiet line's start or end, or beside the title. */
type StatePlacement = "leads" | "closes" | "beside-title";

/** Whether a line the state leads has only the time and the provider's mark to say. */
function holdsOnlyTime(items: ReadonlyArray<SidebarRowSlotItem>): boolean {
  return items.every(
    (item) =>
      item.kind === "spacer" || item.field === "time-and-status" || item.field === "provider",
  );
}

/** Whether a row opens on its title, rather than on a quiet line over it. */
export function sidebarRowOpensOnTitle(layout: SidebarRowLayout | undefined): boolean {
  return layout === undefined || layout.lines.top.length === 0 || holdsTitle(layout.lines.top);
}

function holdsTitle(items: ReadonlyArray<SidebarRowSlotItem>): boolean {
  return items.some((item) => item.kind === "field" && item.field === "title");
}

/** The title stands right after the Project's mark, as in a group of the person's. */
function titleFollowsMark([first, second]: ReadonlyArray<SidebarRowSlotItem>): boolean {
  return (
    first?.kind === "field" &&
    first.field === "project-icon" &&
    second?.kind === "field" &&
    second.field === "title"
  );
}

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
 * parts are still in the row's text: the start gives up letters at its end
 * when the line runs out of room, down to its first word (`fitTitleWords`),
 * and the ending is never wrapped, so it never shows only its last word beside
 * blank room ("Cart p… size)" for "(phone size)"). Any other title is one run
 * of text, cut at its end. */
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
 * A look-alike's start shares its line with the kept ending and gives up
 * letters at its own end, under its own ellipsis, down to its first three
 * letters: "Cart prot… (phone size)", "Car… (phone size)". When not even those
 * fit beside the ending, the ending gives way and the whole title is cut at its
 * end like any other ("Cart prototype (do…"): an ending alone
 * ("…(phone size)") named no thread. A title with no kept ending is one run of
 * text the line cuts at its end, so it runs to the 8px before its age; cut
 * after a whole word, it left up to a word's width blank there ("Keep the…"
 * stood 59px short of "1d" in the narrowest sidebar).
 */
function fitHeadWords(title: HTMLElement) {
  title.removeAttribute("data-ending-gone");
  const head = title.querySelector<HTMLElement>(":scope > .middle-truncated-text__head");
  if (head !== null) {
    head.style.maxWidth = "";
    head.style.flexShrink = "";
  }
  const text = head?.firstChild;
  const range = document.createRange();
  if (
    head === null ||
    head === undefined ||
    !(text instanceof Text) ||
    typeof range.getBoundingClientRect !== "function" ||
    title.clientWidth <= 0
  ) {
    return;
  }
  const widthTo = (end: number): number => {
    range.setStart(text, 0);
    range.setEnd(text, end);
    return range.getBoundingClientRect().width;
  };
  // Its room to the fraction, and half a pixel over is still whole: the line's
  // own cut takes a word for it, and left the ending standing clear of the "…".
  const room = head.getBoundingClientRect().width;
  const whole = widthTo(text.data.length);
  if (room > 0 && whole <= room + 0.5) {
    if (whole > room) head.style.flexShrink = "0";
    return;
  }
  // Three letters, or a shorter first word: "Car… (phone size)" still names
  // the thread, while two look-alikes cut at their ends read the same.
  const space = text.data.indexOf(" ");
  const kept = Math.min(space > 0 ? space : text.data.length, 3);
  const ellipsis = ellipsisWidth(head);
  if (widthTo(kept) + ellipsis > room) {
    title.setAttribute("data-ending-gone", "");
    return;
  }
  // The start ends on its last whole letter that fits, never on a space, and
  // the ending follows its ellipsis directly: cut by the line alone it read
  // "Cart …" a letter's slack short of "(document size)".
  let low = kept;
  let high = text.data.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (widthTo(middle) + ellipsis <= room) low = middle;
    else high = middle - 1;
  }
  let end = low;
  while (end > kept && text.data[end - 1] === " ") end -= 1;
  head.style.maxWidth = `${Math.min(Math.ceil(widthTo(end) + ellipsis), room)}px`;
}

/**
 * Fits a kept ending's title again whenever its room changes: the line's
 * width, or a word, mark or action at the row's end (a row that gained
 * "Finished" kept the fit made for its age; one left by the pointer kept the
 * fit made beside its actions). A title with no kept ending needs no fit.
 */
function fitTitleWords(title: HTMLSpanElement | null) {
  if (title === null || typeof ResizeObserver === "undefined") return;
  const line = title.parentElement;
  if (line === null || title.querySelector(":scope > .middle-truncated-text__head") === null) {
    return;
  }
  const observer = new ResizeObserver(() => fitHeadWords(title));
  // The spacer or the age grows back when the row's hover actions leave, and
  // the title, sized to its fit, does not.
  for (const box of [line, ...line.children]) observer.observe(box);
  return () => {
    observer.disconnect();
    title.removeAttribute("data-ending-gone");
    const head = title.querySelector<HTMLElement>(":scope > .middle-truncated-text__head");
    head?.style.removeProperty("max-width");
    head?.style.removeProperty("flex-shrink");
  };
}

/**
 * What a sidebar thread row shows, shared by the Project tree and the list.
 * When `layout` is supplied, items render on their configured
 * `top`, `middle`, and `bottom` lines with spacers, display variants, and the
 * chosen row-height rule (`fit` or `uniform`). Without `layout`, rows render
 * in Octant's default three-line shape.
 */
export function SidebarThreadRowContent(props: {
  readonly title: string;
  /** Optional slot-based row layout; absent keeps the built-in three-line shape. */
  readonly layout?: PresentedRowLayout;
  /** Names the outside agent that started the thread, when one did. */
  readonly threadId?: string;
  readonly provider?: ThreadProviderIdentity;
  /**
   * A permanent Project conversation wears its distinct conversation mark so
   * it reads separately from named coordinators, workers, and ordinary threads.
   */
  readonly projectConversation?: boolean;
  /**
   * A coordinator wears the coordinator mark in place of its provider's, so
   * the role reads at a glance in every view.
   */
  readonly coordinator?: boolean;
  /** Compact multi-Project scope for a coordinator spanning multiple Projects. */
  readonly coordinatorScope?: string;
  /** A worker's coordinator, named as a fact beneath the title. */
  readonly coordinatorName?: string;
  /**
   * The thread is a worker of the coordinator with this title, listed outside
   * that coordinator: it wears the worker mark, the coordinator mark's smaller
   * pair, instead of its provider's.
   */
  readonly workerOf?: string;
  /** True when the row is a worker even if its owner's title is omitted or unavailable. */
  readonly isWorker?: boolean;
  /** Destination Project for a worker shown under an owner in another Project or Across Projects. */
  readonly destinationProjectName?: string;
  readonly destinationProjectId?: string;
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
  /** The person pinned the thread: a small pin before the Project's name, or at a grouped row's end. */
  readonly pinned?: boolean;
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
  /** Host-derived timestamped progress line on a coordinator or Project conversation row. */
  readonly coordinatorProgress?: string;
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
  const stateMark = props.state === undefined ? null : <StatusMark state={props.state} />;

  // A layout's time-and-status field can name the state itself, with its mark.
  // Otherwise the state is a word at the end of the second line, and the field
  // draws the time alone. The state's own time (how long the turn has run, how
  // long until the limit resets) is the one the caller hands in as `age`
  // (`threadRowTime`). Leading a quiet line the state is its mark and its word,
  // and the time closes that line. Closing one it says both ("Working 50m").
  // Beside the title there is room for one of the two: an ask and a finished
  // turn say their word, a running turn keeps its mark and its time, and the
  // rest is in the tooltip and accessible name. A snoozed row's time counts to
  // when it wakes, so it keeps its own place.
  const renderLabelledState = (placement: StatePlacement): ReactNode => {
    if (props.state === undefined) return null;
    const leads = placement === "leads";
    const closes = placement === "closes";
    const wakes = props.age?.wakes === true;
    const { status } = props.state;
    const running = status === "working";
    // Under a group's heading the row has room for the mark alone; the word and
    // the time are in the tooltip and in the row's name.
    if (props.layout?.grouped === true) {
      return (
        <span
          className="sidebar-navigation__thread-state"
          title={
            running && props.age !== undefined
              ? `${props.state.word} ${props.age.label}`
              : props.state.text
          }
        >
          <span
            className="sidebar-navigation__thread-state-word"
            data-activity={status}
            data-glyph={props.state.glyph}
            data-tone={props.state.tone}
          >
            {stateMark}
          </span>
        </span>
      );
    }
    const wordAlone = !closes && (status === "attention" || status === "unread");
    const time =
      wakes || wordAlone
        ? undefined
        : (props.age?.label ?? (running && !closes ? "now" : undefined));
    return (
      <>
        <span
          className="sidebar-navigation__thread-state"
          data-leads={leads ? "true" : undefined}
          title={
            // At a line's end the word and the time are both drawn, so the
            // tooltip says the rest: "Needs you: permission".
            closes || time === undefined || props.age === undefined
              ? props.state.text
              : `${props.state.word} ${time}`
          }
        >
          <span
            className="sidebar-navigation__thread-state-word"
            data-activity={props.state.status}
            data-glyph={props.state.glyph}
            data-tone={props.state.tone}
          >
            {stateMark}
            {running && placement === "beside-title" ? null : <span>{props.state.word}</span>}
          </span>
          {leads || time === undefined ? null : (
            <>
              {" "}
              <span className="sidebar-navigation__thread-state-time">{time}</span>
            </>
          )}
        </span>
        {wakes && !leads ? whenNode : null}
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
        {stateMark}
        {props.state.word}
      </span>
    );

  const hasRoleMark =
    props.projectConversation === true ||
    props.coordinator === true ||
    props.workerOf !== undefined ||
    props.isWorker === true;

  // A permanent Project conversation, a named coordinator, and a worker each
  // wear their own distinct accessible role mark in place of the provider's.
  const provider =
    props.projectConversation === true ? (
      <span
        className="sidebar-navigation__thread-provider"
        data-role-mark="true"
        title="Project conversation"
      >
        <ProjectConversationMark size={12} />
      </span>
    ) : props.coordinator === true ? (
      <span
        className="sidebar-navigation__thread-provider"
        data-role-mark="true"
        title="Coordinator"
      >
        <CoordinatorMark />
      </span>
    ) : props.workerOf !== undefined || props.isWorker === true ? (
      <span
        className="sidebar-navigation__thread-provider"
        data-role-mark="true"
        title={props.workerOf === undefined ? "Worker" : `Worker of ${props.workerOf}`}
      >
        <WorkerMark coordinatorName={props.workerOf} />
      </span>
    ) : props.provider === undefined || !hasProviderLogo(props.provider.driverKind) ? (
      // A thread with no provider keeps the mark's empty place, so its age
      // ends at the same edge as every other row's and its title has the
      // same room. So does a provider with no drawn logo: its letters at the
      // row's 12px were a 7px "A" nobody could read; the hover card names it.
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

  const drawsProvider =
    hasRoleMark || (props.provider !== undefined && hasProviderLogo(props.provider.driverKind));

  // The list's own row has the computer, the issue and the provider on one line
  // with it, so a thread that worked through many pull requests says how many
  // more there are beside the newest one's mark. Its number is in the tooltip.
  // The one line of a thread at rest has the title there too, so its mark
  // stands without a number or a key, and counts only what comes after it.
  const resting = props.layout?.resting === true;
  const foldsNumber =
    resting || (props.layout?.activityFeed === true && (props.morePullRequests ?? 0) > 0);

  const pullRequestChecksNote = (checks: ThreadRowPullRequest["checks"] | undefined): string =>
    checks === undefined || checks === "unknown" ? "" : ` · ${CHECKS_WORDS[checks]}`;

  const stackNode =
    props.stack === undefined ? null : (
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
    );
  // Beside the key of the thread's issue the stack's size stands after it, in
  // one run that lets the size leave before the key is cut.
  const stackFollowsIssue = (items: ReadonlyArray<SidebarRowSlotItem>): boolean =>
    props.issueKey !== undefined &&
    !resting &&
    ["pull-request", "linked-issues"].every((field) =>
      items.some((item) => item.kind === "field" && item.field === field),
    );
  const renderPullRequestNode = (
    display: SidebarRowPullRequestDisplay,
    withStack = true,
  ): ReactNode =>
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
                {foldsNumber ? null : (
                  <span aria-hidden="true">{`#${String(props.pullRequest.identity.number)}`}</span>
                )}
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
        {withStack ? stackNode : null}
      </>
    );

  const pullRequestNode = renderPullRequestNode("icon-and-number", props.issueKey === undefined);

  // One chip for the thread's issues, read the way the pull request's is
  // (a number, then "+2"): one ticket, the key of the issue it belongs to, then how many
  // others it wrote to. Two tickets side by side read as two marks of one kind.
  const issuesWordsForChip = issuesWords(props.issueKey, issueCount);
  const moreIssues =
    issueCount <= 0 ? null : (
      <span aria-hidden="true" className="sidebar-navigation__thread-issue-more">
        +{String(issueCount)}
      </span>
    );
  const issueKeyText =
    props.issueKey === undefined ? undefined : issueKeyParts(props.issueKey.reference);
  const issuesChip =
    issuesWordsForChip === undefined ? null : (
      <span
        aria-label={issuesWordsForChip}
        className="sidebar-navigation__thread-count"
        data-count={props.issueKey === undefined ? "issues" : "issue-key"}
        data-forge-state={
          props.issueKey === undefined ? undefined : issueForgeState(props.issueKey.state)
        }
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
        <Issue aria-hidden="true" size={16} />
        {issueKeyText === undefined ? (
          <span aria-hidden="true">{String(issueCount)}</span>
        ) : resting ? (
          moreIssues
        ) : (
          <span aria-hidden="true" className="sidebar-navigation__thread-issue">
            <span className="sidebar-navigation__thread-issue-key">
              {issueKeyText.prefix === "" ? null : (
                <span className="sidebar-navigation__thread-issue-prefix">
                  <span>
                    <bdi>{issueKeyText.prefix}</bdi>
                  </span>
                </span>
              )}
              <span>{issueKeyText.number}</span>
            </span>
            {moreIssues}
          </span>
        )}
      </span>
    );

  const renderIssuesNode = (withStack: boolean): ReactNode =>
    issuesChip === null || props.issueKey === undefined || resting ? (
      issuesChip
    ) : (
      <span className="sidebar-navigation__thread-issue-run">
        {issuesChip}
        {withStack ? stackNode : null}
      </span>
    );
  const issuesNode = renderIssuesNode(true);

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
    props.coordinatorScope !== undefined ||
    props.destinationProjectName !== undefined ||
    props.coordinatorName !== undefined ||
    props.activity !== undefined ||
    props.host !== undefined;

  const detailNode = !hasDetail ? null : (
    <>
      {props.coordinatorScope === undefined ? null : (
        <span
          className="sidebar-navigation__thread-project"
          data-coordinator-scope="true"
          title={props.coordinatorScope}
        >
          <span className="sidebar-navigation__thread-project-label">{props.coordinatorScope}</span>
        </span>
      )}
      {props.destinationProjectName === undefined ? null : (
        <span
          className="sidebar-navigation__thread-project"
          data-worker-destination="true"
          title={`Destination: ${props.destinationProjectName}`}
        >
          <ProjectMark
            name={props.destinationProjectName}
            {...(props.destinationProjectId === undefined
              ? {}
              : { projectId: props.destinationProjectId })}
          />
          <span className="sidebar-navigation__thread-project-label">
            {props.destinationProjectName}
          </span>
        </span>
      )}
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
          data-worker-owner="true"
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
          <Monitor aria-hidden="true" size={16} />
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
    const pinNode =
      props.pinned !== true ? null : (
        <span className="sidebar-navigation__thread-pin" title="Pinned">
          <Pin aria-hidden="true" size={12} />
        </span>
      );
    const drawnItems = [...layout.lines.top, ...layout.lines.middle, ...layout.lines.bottom];
    const grouped = layout.grouped === true;
    // The pin stands before the Project's name, or the title of a row that
    // names no Project; at a grouped row's end it stands before the state.
    const pinBefore: SidebarRowFieldId =
      grouped && showsTimeAndStatus
        ? "time-and-status"
        : drawnItems.some((item) => item.kind === "field" && item.field === "project-name") &&
            (props.projectName !== undefined || props.coordinatorScope !== undefined)
          ? "project-name"
          : "title";
    const labelsState = drawnItems.some(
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
          return grouped
            ? props.pinned === true || props.state !== undefined || props.age?.wakes === true
            : whenNode !== null || (labelsState && props.state !== undefined);
        case "project-icon":
          return props.projectName !== undefined && props.coordinatorScope === undefined;
        case "project-name":
          return props.projectName !== undefined || props.coordinatorScope !== undefined;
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

    const renderSlotItem = (
      item: SidebarRowSlotItem,
      key: string,
      placement: StatePlacement,
      line: ReadonlyArray<SidebarRowSlotItem>,
    ): ReactNode => {
      if (item.kind === "spacer") {
        return <span aria-hidden="true" className="sidebar-navigation__thread-spacer" key={key} />;
      }
      switch (item.field) {
        case "title":
          return (
            <Fragment key={key}>
              {pinBefore === "title" ? pinNode : null}
              <span
                className="oct-nav-name sidebar-navigation__thread-title"
                data-title-lines={item.display}
                // A title that gains or loses its kept ending is a new
                // element, so the fit made for its other shape leaves with it.
                key={props.similarTitle === true ? "ending" : "start"}
                ref={item.display === "one-line" ? fitTitleWords : undefined}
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
              {pinBefore === "time-and-status" ? pinNode : null}
              {placement === "leads"
                ? renderLabelledState(placement)
                : ((item.display === "with-label" ? renderLabelledState(placement) : null) ??
                  (grouped && props.age?.wakes !== true ? null : whenNode))}
            </Fragment>
          );
        case "project-icon":
          return props.projectName === undefined &&
            props.coordinatorScope === undefined ? null : props.coordinatorScope !==
            undefined ? null : props.projectName === undefined ? null : (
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
        case "project-name": {
          const projectOrScope = props.coordinatorScope ?? props.projectName;
          return projectOrScope === undefined ? null : (
            <Fragment key={key}>
              {pinBefore === "project-name" ? pinNode : null}
              <span
                className="sidebar-navigation__thread-project"
                data-coordinator-scope={props.coordinatorScope === undefined ? undefined : "true"}
                title={projectOrScope}
                {...nameFloor(projectOrScope, 8)}
              >
                <span className="sidebar-navigation__thread-project-label">{projectOrScope}</span>
              </span>
            </Fragment>
          );
        }
        case "environment": {
          if (props.environment === undefined) return null;
          const Computer = props.environment.kind === "local" ? Monitor : Devices;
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
              {renderPullRequestNode(item.display ?? "icon-and-number", !stackFollowsIssue(line))}
            </Fragment>
          );
        case "linked-issues":
          return <Fragment key={key}>{renderIssuesNode(stackFollowsIssue(line))}</Fragment>;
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
                  <Monitor aria-hidden="true" size={16} />
                  <span className="sidebar-navigation__thread-host-label">{props.host}</span>
                </span>
              ) : null}
            </span>
          );
      }
    };

    // Each line stays where the layout put it; Fit each thread leaves out
    // only a line that is empty for this thread.
    const prunedTop = pruneRenderedLineItems(layout.lines.top, isPopulated);
    const prunedMiddle = pruneRenderedLineItems(layout.lines.middle, isPopulated);
    const prunedBottom = pruneRenderedLineItems(layout.lines.bottom, isPopulated);

    // In fit mode a line that would hold nothing but the provider's mark is
    // not opened for it: the mark ends the title's line above.
    const foldProviderFrom: SidebarRowLineKey | undefined =
      layout.rowHeight !== "fit"
        ? undefined
        : holdsOnlyProvider(prunedMiddle) && holdsTitle(prunedTop)
          ? "middle"
          : holdsOnlyProvider(prunedBottom) && holdsTitle(prunedMiddle)
            ? "bottom"
            : undefined;
    const foldProviderOntoTop = foldProviderFrom === "middle";
    // Nor is one the state leads opened for the time alone: a thread that says
    // nothing about where it lives is one line: its title, and at its end its
    // state's mark and its time. The word stays in the tooltip and the name, so
    // the title keeps the width.
    const foldTimeOntoTop =
      !foldProviderOntoTop &&
      layout.rowHeight === "fit" &&
      opensWithState(layout.lines.middle) &&
      prunedMiddle.length > 0 &&
      holdsOnlyTime(prunedMiddle) &&
      holdsTitle(prunedTop);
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

    const resolvedLines: ReadonlyArray<{
      readonly key: SidebarRowLineKey;
      readonly configured: ReadonlyArray<SidebarRowSlotItem>;
      readonly items: ReadonlyArray<SidebarRowSlotItem>;
    }> = [
      { key: "top", configured: layout.lines.top, items: prunedTop },
      {
        key: "middle",
        configured: layout.lines.middle,
        items: foldProviderOntoTop || foldTimeOntoTop ? [] : prunedMiddle,
      },
      {
        key: "bottom",
        configured: layout.lines.bottom,
        items: foldProviderFrom === "bottom" ? [] : prunedBottom,
      },
    ];

    return (
      <span
        className="sidebar-navigation__thread-copy"
        data-custom-layout="true"
        data-resting={resting ? "true" : undefined}
        data-row-height={layout.rowHeight}
        data-title-after-mark={titleFollowsMark(prunedTop) ? "true" : undefined}
      >
        {resolvedLines.map(({ key, configured, items }) => {
          const hasConfiguredFields = configured.some((item) => item.kind === "field");
          const hasPinnedStatus = key === "top" && pinnedStatusOnTop;
          // The state's word stands in for the provider's folded mark. Role marks
          // (Project conversation, Named coordinator, Worker) always stay drawn
          // so the role remains identifiable alongside state indicators.
          const hasFoldedProvider =
            (hasRoleMark || wordOn !== key) &&
            (key === "top"
              ? foldProviderFrom === "middle"
              : key === "middle" && foldProviderFrom === "bottom" && drawsProvider);
          const hasUnlistedRoleMark =
            key === "top" && hasRoleMark && !sidebarRowLayoutHasField(layout, "provider");
          const hasWord = key === wordOn;
          const isEmpty =
            items.length === 0 &&
            !hasPinnedStatus &&
            !hasFoldedProvider &&
            !hasUnlistedRoleMark &&
            !hasWord;
          if (isEmpty && (layout.rowHeight === "fit" || !hasConfiguredFields)) {
            return null;
          }
          const titleItem = configured.find(
            (item): item is Extract<SidebarRowSlotItem, { readonly field: "title" }> =>
              item.kind === "field" && item.field === "title",
          );
          const hasSpacer = items.some((item) => item.kind === "spacer");
          const placement: StatePlacement = opensWithState(configured)
            ? "leads"
            : closesWithState(configured)
              ? "closes"
              : "beside-title";
          if (placement !== "beside-title") {
            // What stands after the line's last spacer, and the time, close the
            // line outside the run of chips, so neither leaves it with them.
            const closes = items.findLastIndex((item) => item.kind === "spacer");
            const run = closes === -1 ? items : items.slice(0, closes);
            const end = closes === -1 ? [] : items.slice(closes + 1);
            return (
              <span
                aria-hidden={isEmpty ? true : undefined}
                className="sidebar-navigation__thread-line sidebar-navigation__thread-led"
                data-empty={isEmpty ? "true" : undefined}
                data-line={key}
                key={key}
              >
                <span
                  className={
                    // The top line is the title's class; without the title it is a quiet one.
                    key === "top" ? LINE_CLASS_BY_KEY.middle : LINE_CLASS_BY_KEY[key]
                  }
                >
                  {run.map((item, index) =>
                    renderSlotItem(item, `${key}-${String(index)}`, placement, run),
                  )}
                </span>
                <span className="sidebar-navigation__thread-end">
                  {end.map((item, index) =>
                    renderSlotItem(item, `${key}-end-${String(index)}`, placement, end),
                  )}
                  {/* The role is said on every row, whatever leads its top line. */}
                  {hasUnlistedRoleMark ? provider : null}
                  {placement === "leads" ? whenNode : null}
                </span>
              </span>
            );
          }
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
              {items.map((item, index) =>
                renderSlotItem(item, `${key}-${String(index)}`, "beside-title", items),
              )}
              {key === "top" && foldTimeOntoTop ? (
                <span className="sidebar-navigation__thread-end">
                  {hasRoleMark && sidebarRowLayoutHasField(layout, "provider") ? provider : null}
                  {props.state === undefined ? (
                    !hasRoleMark &&
                    drawsProvider &&
                    sidebarRowLayoutHasField(layout, "provider") ? (
                      provider
                    ) : null
                  ) : (
                    <span className="sidebar-navigation__thread-state" title={props.state.text}>
                      {stateMark}
                    </span>
                  )}
                  {whenNode}
                </span>
              ) : null}
              {hasPinnedStatus ? (
                <span className="sidebar-navigation__thread-pinned-status">{whenNode}</span>
              ) : null}
              {/* A short title otherwise leaves the mark in the middle of its line. */}
              {hasFoldedProvider && key === "middle" && !hasSpacer ? (
                <span aria-hidden="true" className="sidebar-navigation__thread-spacer" />
              ) : null}
              {hasFoldedProvider || hasUnlistedRoleMark ? provider : null}
              {hasWord ? wordNode : null}
            </span>
          );
        })}
        {props.coordinatorScope !== undefined &&
        !sidebarRowLayoutHasField(layout, "project-name") ? (
          <span className="sidebar-navigation__thread-detail" data-coordinator-scope="true">
            <span className="sidebar-navigation__thread-project" title={props.coordinatorScope}>
              <span className="sidebar-navigation__thread-project-label">
                {props.coordinatorScope}
              </span>
            </span>
          </span>
        ) : null}
        {props.destinationProjectName !== undefined &&
        !sidebarRowLayoutHasField(layout, "project-name") ? (
          <span className="sidebar-navigation__thread-detail" data-worker-destination="true">
            <span
              className="sidebar-navigation__thread-project"
              title={`Destination: ${props.destinationProjectName}`}
            >
              <ProjectMark
                name={props.destinationProjectName}
                {...(props.destinationProjectId === undefined
                  ? {}
                  : { projectId: props.destinationProjectId })}
              />
              <span className="sidebar-navigation__thread-project-label">
                {props.destinationProjectName}
              </span>
            </span>
          </span>
        ) : null}
        {props.coordinatorName !== undefined && !sidebarRowLayoutHasField(layout, "live-step") ? (
          <span className="sidebar-navigation__thread-detail" data-worker-owner="true">
            <span
              className="sidebar-navigation__thread-project"
              title={`Coordinator: ${props.coordinatorName}`}
            >
              <Network aria-hidden="true" size={16} />
              <span className="sidebar-navigation__thread-project-label">
                {props.coordinatorName}
              </span>
            </span>
          </span>
        ) : null}
        {props.coordinatorProgress === undefined ? null : (
          <span className="sidebar-navigation__thread-detail" data-coordinator-progress="true">
            <span className="sidebar-navigation__thread-activity" title={props.coordinatorProgress}>
              {props.coordinatorProgress}
            </span>
          </span>
        )}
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
        {hasQuietLine ? null : hasRoleMark ? (
          <>
            {provider}
            {statusWordNode}
          </>
        ) : (
          (statusWordNode ?? provider)
        )}
      </span>
      {hasQuietLine ? (
        <span className="sidebar-navigation__thread-context">
          {props.projectName === undefined ? null : (
            <span
              className="sidebar-navigation__thread-project"
              title={props.projectName}
              {...nameFloor(props.projectName, 8)}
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
              <Monitor aria-hidden="true" size={16} />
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
          {hasRoleMark ? (
            <>
              {provider}
              {statusWordNode}
            </>
          ) : (
            (statusWordNode ?? provider)
          )}
        </span>
      ) : null}
      {hasDetail ? <span className="sidebar-navigation__thread-detail">{detailNode}</span> : null}
      {props.coordinatorProgress === undefined ||
      props.coordinatorProgress === props.activity ? null : (
        <span className="sidebar-navigation__thread-detail" data-coordinator-progress="true">
          <span className="sidebar-navigation__thread-activity" title={props.coordinatorProgress}>
            {props.coordinatorProgress}
          </span>
        </span>
      )}
    </span>
  );
}
