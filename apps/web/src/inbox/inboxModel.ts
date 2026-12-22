import type { GithubAssignedWorkItem } from "@octant/contracts";
import type { LinearIssueRow } from "@octant/contracts/linear-issues";
import { decodeProjectId, type ProjectId } from "@octant/contracts/projects";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import type {
  ThreadPendingRequest,
  WaitingAsk,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import type { PendingRequestRowEntry } from "../pendingRequests/usePendingRequestRows";
import {
  isFindOnlyPendingRequest,
  pendingRequestKey,
  waitingAskKey,
} from "../pendingRequests/pendingRequests";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import { visibleModeOf, type VisibleMode } from "../shell/workKind";

/** Thread IDs in attention signals and pending requests are local to their mode. */
export function inboxThreadKey(
  thread: { readonly mode: string; readonly threadId: string } | ThreadAttentionSignal,
) {
  return `${"mode" in thread ? thread.mode : thread.source}:${thread.threadId}`;
}

/**
 * One thread waiting on the user, ready to render: the raw signal plus the
 * Project name the sidebar already knows, so a row can say where the thread
 * lives without the view re-deriving it. `modeName` is set only when the
 * thread lives in the other mode: the Inbox lists every mode's threads, and a
 * row from elsewhere has to say where it is.
 */
export interface InboxAttentionItem {
  readonly signal: ThreadAttentionSignal;
  readonly projectName?: string;
  readonly modeName?: string;
}

const VISIBLE_MODE_NAMES: Readonly<Record<VisibleMode, string>> = {
  work: "Work",
  code: "Code",
};

/**
 * An approval or question stops an agent cold, so it outranks a due follow-up,
 * and a finished turn only waits for what is next. A finished turn is listed
 * only under the Finished filter; see `matchesInboxFilter`.
 */
const REASON_PRIORITY: Readonly<Record<ThreadAttentionSignal["reason"], number>> = {
  "approval-required": 0,
  "question-asked": 1,
  "follow-up-due": 2,
  "turn-finished": 3,
};

const ATTENTION_REASON_LABELS: Readonly<Record<ThreadAttentionSignal["reason"], string>> = {
  "approval-required": "Waiting for approval",
  "question-asked": "Asked a question",
  "follow-up-due": "Follow-up due",
  "turn-finished": "Finished a turn",
};

/** The meta line under a row: why it is here, then where the thread lives. */
export function inboxAttentionMeta(item: InboxAttentionItem): string {
  return [ATTENTION_REASON_LABELS[item.signal.reason], item.projectName, item.modeName]
    .filter((part) => part !== undefined)
    .join(" · ");
}

export function buildInboxAttentionItems(
  signals: ReadonlyArray<ThreadAttentionSignal>,
  projectNames: ReadonlyMap<string, string>,
  currentMode: VisibleMode,
): ReadonlyArray<InboxAttentionItem> {
  const seen = new Set<string>();
  const items: InboxAttentionItem[] = [];
  for (const signal of signals) {
    const key = `${signal.threadId} ${signal.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const projectName =
      signal.projectId === undefined ? undefined : projectNames.get(signal.projectId);
    const threadMode = visibleModeOf(signal.source);
    items.push({
      signal,
      ...(projectName === undefined ? {} : { projectName }),
      ...(threadMode === currentMode ? {} : { modeName: VISIBLE_MODE_NAMES[threadMode] }),
    });
  }
  return items.toSorted(
    (left, right) =>
      REASON_PRIORITY[left.signal.reason] - REASON_PRIORITY[right.signal.reason] ||
      left.signal.title.localeCompare(right.signal.title),
  );
}

/**
 * The state glyph a row of assigned work wears, in the tones the pull request
 * and issue lists use. The read lists open items only, so an open issue, an
 * open pull request and a draft pull request are the states a row can claim.
 */
export function assignedWorkState(item: GithubAssignedWorkItem): {
  readonly label: string;
  readonly tone: "open" | "draft";
} {
  if (item.category === "issue") return { label: "Open issue", tone: "open" };
  return item.draft === true
    ? { label: "Draft pull request", tone: "draft" }
    : { label: "Open pull request", tone: "open" };
}

/** The words after the number in the meta line: repository, a review request, then age. */
export function assignedWorkMeta(item: GithubAssignedWorkItem, now: number = Date.now()): string {
  return [
    `${item.owner}/${item.name}`,
    ...(item.category === "review-request" ? ["Review requested"] : []),
    compactRelativeTimeLabel(item.updatedAt, now),
  ].join(" · ");
}

/**
 * Seen keys carry the update timestamp so an item that moves on GitHub lights
 * up again; a Linear row exposes no timestamp, so its key is identity only.
 */
export function assignedWorkSeenKey(item: GithubAssignedWorkItem): string {
  return `github:${item.owner}/${item.name}#${item.number}:${item.updatedAt}`;
}

export function linearIssueSeenKey(row: LinearIssueRow): string {
  return `linear:${row.id}`;
}

export function assignedLinearIssueState(row: LinearIssueRow) {
  switch (row.state.type) {
    case "completed":
      return "completed";
    case "canceled":
      // The Linear page's grey for work that was dropped: the closed red of a
      // pull request read as a failure.
      return "not-planned";
    case "started":
    case "unstarted":
    case "backlog":
    case "triage":
      return "open";
    default:
      return "unknown";
  }
}

/**
 * The GitHub and Linear rows the Inbox shows with an unseen dot. The rail's
 * Inbox count adds these to the threads that need the person, so the count
 * and the page agree on what is new.
 */
export function unseenAssignedItemCount(
  github: ReadonlyArray<GithubAssignedWorkItem>,
  linear: ReadonlyArray<LinearIssueRow>,
  seen: ReadonlySet<string>,
): number {
  return (
    github.filter((item) => !seen.has(assignedWorkSeenKey(item))).length +
    linear.filter((row) => !seen.has(linearIssueSeenKey(row))).length
  );
}

/** Decode the signal's Project so cross-Project opens can switch Project. */
export function inboxThreadProjectId(signal: ThreadAttentionSignal): ProjectId | undefined {
  return signal.projectId === undefined ? undefined : decodeProjectId(signal.projectId);
}

export type InboxFilter = "all" | "urgent" | "decide" | "stuck" | "finished";

export const INBOX_FILTERS: ReadonlyArray<{
  readonly id: InboxFilter;
  readonly label: string;
  /** The line shown when the filter matches nothing. */
  readonly empty: string;
}> = [
  {
    id: "all",
    label: "All",
    empty: "Threads that need an answer, an approval or a look show up here.",
  },
  { id: "urgent", label: "Urgent", empty: "Nothing urgent." },
  { id: "decide", label: "Decide", empty: "No decisions waiting." },
  { id: "stuck", label: "Stuck", empty: "Nothing stuck." },
  { id: "finished", label: "Finished", empty: "No finished turns waiting." },
];

/**
 * One thing waiting on the person, ready to filter and group: a pending
 * request (answered in place) or a thread's attention signal (opened).
 * `since` is when the wait began, which a signal does not record.
 */
export type InboxWaitingItem = {
  readonly key: string;
  readonly projectKey: string | undefined;
  readonly urgent: boolean;
  readonly deferred: boolean;
  readonly since: number | undefined;
} & (
  | { readonly kind: "request"; readonly entry: PendingRequestRowEntry }
  /** An ask a host service holds: a tool approval, a proposal, an offer, a Browser ask. */
  | { readonly kind: "ask"; readonly ask: WaitingAsk }
  /** A scripted workflow waiting on the person's choice; it belongs to a run, not a thread. */
  | { readonly kind: "workflow"; readonly question: WorkflowQuestionPendingRequest }
  | { readonly kind: "attention"; readonly item: InboxAttentionItem }
);

export function inboxAskItem(ask: WaitingAsk): InboxWaitingItem {
  return {
    kind: "ask",
    ask,
    key: waitingAskKey(ask),
    projectKey: ask.projectId === undefined ? undefined : String(ask.projectId),
    urgent: false,
    deferred: false,
    since: Date.parse(ask.requestedAt),
  };
}

export function inboxRequestItem(entry: PendingRequestRowEntry, now: number): InboxWaitingItem {
  const { request } = entry;
  return {
    kind: "request",
    entry,
    key: pendingRequestKey(request),
    projectKey: request.projectId === undefined ? undefined : String(request.projectId),
    urgent: request.kind === "decision" && request.urgent === true,
    deferred: request.deferredUntil !== undefined && Date.parse(request.deferredUntil) > now,
    since: Date.parse(request.requestedAt),
  };
}

export function inboxWaitingItems(
  requests: ReadonlyArray<PendingRequestRowEntry>,
  attention: ReadonlyArray<InboxAttentionItem>,
  now: number,
  asks: ReadonlyArray<WaitingAsk> = [],
): ReadonlyArray<InboxWaitingItem> {
  return [
    ...asks.map(inboxAskItem),
    ...requests.map((entry) => inboxRequestItem(entry, now)),
    ...attention.map(
      (item): InboxWaitingItem => ({
        kind: "attention",
        item,
        key: `${inboxThreadKey(item.signal)}:${item.signal.reason}`,
        projectKey: item.signal.projectId,
        urgent: false,
        deferred: false,
        since: undefined,
      }),
    ),
  ];
}

/**
 * All is what waits on the person today; a finished turn waits for what is
 * next, so only its own filter lists it. Stuck is every wait that is not a
 * decision: approvals, questions, waiting subagents, and the asks a host
 * service holds other than a proposal. A memory or routine proposal is a
 * decision the person makes, so Decide lists it, and so is a scripted
 * workflow's question: it asks the person to choose how a run goes on.
 */
export function matchesInboxFilter(item: InboxWaitingItem, filter: InboxFilter): boolean {
  const finished = item.kind === "attention" && item.item.signal.reason === "turn-finished";
  switch (filter) {
    case "all":
      return !finished;
    case "urgent":
      return item.urgent;
    case "decide":
      if (item.kind === "ask") return isProposalAsk(item.ask);
      if (item.kind === "workflow") return true;
      return item.kind === "request" && item.entry.request.kind === "decision";
    case "stuck":
      if (item.kind === "ask") return !isProposalAsk(item.ask);
      if (item.kind === "workflow") return false;
      return item.kind === "request"
        ? item.entry.request.kind !== "decision"
        : item.item.signal.reason === "approval-required" ||
            item.item.signal.reason === "question-asked";
    case "finished":
      return finished;
  }
}

export function inboxFilterCounts(
  items: ReadonlyArray<InboxWaitingItem>,
  suggestions = 0,
): Readonly<Record<InboxFilter, number>> {
  const count = (filter: InboxFilter) =>
    items.filter((item) => matchesInboxFilter(item, filter)).length;
  return {
    all: count("all") + suggestions,
    urgent: count("urgent"),
    decide: count("decide") + suggestions,
    stuck: count("stuck"),
    finished: count("finished"),
  };
}

export interface InboxProjectGroup {
  /** Empty for waits that belong to no Project. */
  readonly projectKey: string;
  readonly name: string;
  readonly items: ReadonlyArray<InboxWaitingItem>;
  readonly urgentCount: number;
}

export const NO_PROJECT_NAME = "No Project";

// Deferring takes a wait out of the active queue, urgent or not, until it comes back.
const waitingRank = (item: InboxWaitingItem) => (item.deferred ? 2 : item.urgent ? 0 : 1);
const activeUrgent = (group: InboxProjectGroup) =>
  group.items.some((item) => item.urgent && !item.deferred);
const oldestFirst = (left: number | undefined, right: number | undefined) =>
  (left ?? Number.POSITIVE_INFINITY) === (right ?? Number.POSITIVE_INFINITY)
    ? 0
    : (left ?? Number.POSITIVE_INFINITY) < (right ?? Number.POSITIVE_INFINITY)
      ? -1
      : 1;

/**
 * Groups waits under their Project. Groups holding an active urgent wait lead,
 * then the group that has waited longest; inside a group urgent waits come
 * first, then the rest oldest first, then deferred ones, urgent or not.
 */
export function groupInboxByProject(
  items: ReadonlyArray<InboxWaitingItem>,
  projectNames: ReadonlyMap<string, string>,
): ReadonlyArray<InboxProjectGroup> {
  const byProject = new Map<string, InboxWaitingItem[]>();
  for (const item of items) {
    // A Project this window cannot name joins the one No Project group rather
    // than heading a second group under the same name.
    const key =
      item.projectKey !== undefined && projectNames.has(item.projectKey) ? item.projectKey : "";
    byProject.set(key, [...(byProject.get(key) ?? []), item]);
  }
  const groups = [...byProject].map(([projectKey, members]): InboxProjectGroup => {
    const sorted = members.toSorted(
      (left, right) =>
        waitingRank(left) - waitingRank(right) || oldestFirst(left.since, right.since),
    );
    return {
      projectKey,
      name: projectNames.get(projectKey) ?? NO_PROJECT_NAME,
      items: sorted,
      urgentCount: sorted.filter((item) => item.urgent).length,
    };
  });
  const oldest = (group: InboxProjectGroup) =>
    group.items.reduce<number | undefined>(
      (best, item) =>
        item.since !== undefined && (best === undefined || item.since < best) ? item.since : best,
      undefined,
    );
  return groups.toSorted(
    (left, right) =>
      Number(activeUrgent(right)) - Number(activeUrgent(left)) ||
      oldestFirst(oldest(left), oldest(right)) ||
      left.name.localeCompare(right.name),
  );
}

function isProposalAsk(ask: WaitingAsk): boolean {
  return ask.kind === "memory-proposal" || ask.kind === "routine-proposal";
}

/**
 * The threads the Inbox badge counts beyond its attention signals: one whose
 * subagent or lead waits in a find-only request, and one whose agent holds a
 * waiting ask. An ask raises no attention signal of its own, so without this
 * the badge read 0 while the Inbox listed the ask.
 */
export function inboxWaitingThreadIds(
  requests: ReadonlyArray<ThreadPendingRequest>,
  asks: ReadonlyArray<WaitingAsk>,
): ReadonlyArray<string> {
  return [
    ...requests.filter(isFindOnlyPendingRequest).map((request) => String(request.threadId)),
    ...asks.map((ask) => String(ask.threadId)),
  ];
}
