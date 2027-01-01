import type { ThreadBoardReason, ThreadBoardStatus } from "@octant/contracts/thread-board";
import type { ProjectId } from "@octant/contracts/projects";
import {
  THREAD_BOARD_GROUP_ORDER,
  THREAD_BOARD_GROUP_STATUSES,
  THREAD_BOARD_OPEN_GROUP_ORDER,
  compareThreadBoardActivityDescending,
  compareThreadBoardProjectOrder,
  threadBoardGroup,
  type ThreadBoardGroup,
} from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";

export type ThreadBoardGrouping = "status" | "project";

export interface ThreadBoardGroupableCard {
  readonly threadId: unknown;
  readonly projectId: ProjectId;
  readonly status: ThreadBoardStatus;
  readonly statusReason: ThreadBoardReason;
  /** Set when the thread waits for agents it started. */
  readonly waitingForAgents?: true | undefined;
  readonly lastMeaningfulActivityAt: string | null;
}

export interface ThreadBoardColumn<TCard extends ThreadBoardGroupableCard> {
  readonly key: string;
  readonly label: string;
  readonly kind: "status" | "project";
  readonly group?: ThreadBoardGroup;
  /** Why every card is in the group, said once beside its name. */
  readonly note?: string;
  readonly projectId?: ProjectId;
  readonly cards: readonly TCard[];
}

export interface ThreadBoardProjectRef {
  readonly id: ProjectId;
  readonly name: string;
}

export interface GroupThreadBoardCardsOptions {
  readonly projects: readonly ThreadBoardProjectRef[];
  /** When each thread the window lists last moved, which orders its card as it ages it. */
  readonly listedAt?: ReadonlyMap<string, string>;
}

/**
 * What a group's name leaves unsaid, once in its heading: a card under
 * Finished that also said so repeated it as many times as there were threads.
 */
const GROUP_NOTES: Readonly<Partial<Record<ThreadBoardGroup, string>>> = {
  finished: "Not settled yet",
  waiting: "On something else",
  paused: "Ready for another message",
};

/** The reason in full, for a thread's own details. */
const STATUS_REASON_LABELS: Record<ThreadBoardReason, string> = {
  "delivery-satisfied": "Previously marked done",
  executing: "An agent is working on it",
  "awaiting-input": "Waiting for a decision or answer",
  "decision-pending": "Asked you to decide how to continue",
  interrupted: "The agent stopped partway through",
  recovering: "Catching up after a restart",
  "delivery-waiting": "Finished, not settled yet",
  "idle-unmet-delivery": "Ready for another message",
};

const WAITING_FOR_AGENTS = "Waiting for its agents";

export function threadBoardCardGroup(
  card: Pick<ThreadBoardGroupableCard, "status" | "statusReason" | "waitingForAgents">,
): ThreadBoardGroup {
  return threadBoardGroup({
    status: card.status,
    reason: card.statusReason,
    waitingForAgents: card.waitingForAgents,
  });
}

export function threadBoardGroupLabel(group: ThreadBoardGroup): string {
  return WORK_GROUP_PRESENTATION[group].label;
}

/** Several groups named in their own order, "Needs you, Finished", for a filter's summary. */
export function threadBoardGroupNames(groups: ReadonlySet<ThreadBoardGroup>): string {
  return THREAD_BOARD_GROUP_ORDER.filter((group) => groups.has(group))
    .map(threadBoardGroupLabel)
    .join(", ");
}

export function threadBoardGroupNote(group: ThreadBoardGroup): string | undefined {
  return GROUP_NOTES[group];
}

export function threadBoardStatusReasonLabel(
  reason: ThreadBoardReason,
  waitingForAgents?: true,
): string {
  return waitingForAgents === true ? WAITING_FOR_AGENTS : STATUS_REASON_LABELS[reason];
}

/**
 * What one thread adds to its group's name: what it asks, or that it was cut
 * off or is being recovered. Nothing when the group already says it.
 */
export function threadBoardReasonBesideGroup(
  reason: ThreadBoardReason,
  waitingForAgents?: true,
): string | undefined {
  if (waitingForAgents === true) return WAITING_FOR_AGENTS;
  switch (reason) {
    case "awaiting-input":
    case "decision-pending":
    case "interrupted":
    case "recovering":
      return STATUS_REASON_LABELS[reason];
    case "delivery-satisfied":
    case "executing":
    case "delivery-waiting":
    case "idle-unmet-delivery":
      return undefined;
  }
}

/** Whether the Status filter leaves out any of the groups it offers. */
export function threadBoardGroupsFiltered(groups: ReadonlySet<ThreadBoardGroup>): boolean {
  return THREAD_BOARD_OPEN_GROUP_ORDER.some((group) => !groups.has(group));
}

/**
 * Whether the Status filter keeps a group. A thread with an old Done mark has no
 * chip of its own: it shows while every group is chosen.
 */
export function threadBoardFilterKeeps(
  groups: ReadonlySet<ThreadBoardGroup>,
  group: ThreadBoardGroup,
): boolean {
  return groups.has(group) || !threadBoardGroupsFiltered(groups);
}

/**
 * The statuses a query names so the host answers with every thread of the
 * chosen groups, in the group order. Nothing when every group is chosen. One
 * status can hold several groups, so the view still keeps only its own.
 */
export function threadBoardQueryStatuses(
  groups: ReadonlySet<ThreadBoardGroup>,
): ThreadBoardStatus[] | undefined {
  if (!threadBoardGroupsFiltered(groups)) return undefined;
  return [
    ...new Set(
      THREAD_BOARD_GROUP_ORDER.filter((group) => groups.has(group)).flatMap(
        (group) => THREAD_BOARD_GROUP_STATUSES[group],
      ),
    ),
  ];
}

/**
 * Project a single ordered board result into columns for the chosen grouping.
 * Grouping is a pure projection: it performs no command and never reclassifies,
 * duplicates, or drops a card. By state it draws the groups the host's reason
 * puts each thread in, so an ask, a finished turn and a wait on something else
 * never share a lane.
 */
export function groupThreadBoardCards<TCard extends ThreadBoardGroupableCard>(
  cards: readonly TCard[],
  grouping: ThreadBoardGrouping,
  options: GroupThreadBoardCardsOptions,
): readonly ThreadBoardColumn<TCard>[] {
  const at = (card: TCard) =>
    options.listedAt?.get(String(card.threadId)) ?? card.lastMeaningfulActivityAt;
  return grouping === "status"
    ? groupByState(cards, at)
    : groupByProject(cards, options.projects, at);
}

/**
 * The Needs you column leads with the threads that have waited on the person
 * the longest, so it is cleared from the top. A card with no
 * listed request keeps its place after them, in the order grouping gave it.
 * Without a reader the columns come back untouched.
 */
export function needsYouColumnOldestFirst<TCard extends ThreadBoardGroupableCard>(
  columns: readonly ThreadBoardColumn<TCard>[],
  oldestRequestedAt: ReadonlyMap<string, string> | undefined,
): readonly ThreadBoardColumn<TCard>[] {
  if (oldestRequestedAt === undefined || oldestRequestedAt.size === 0) return columns;
  return columns.map((column) =>
    column.group === "needs-you"
      ? {
          ...column,
          cards: column.cards.toSorted((a, b) => {
            const first = oldestRequestedAt.get(String(a.threadId));
            const second = oldestRequestedAt.get(String(b.threadId));
            if (first === undefined) return second === undefined ? 0 : 1;
            if (second === undefined) return -1;
            return first.localeCompare(second);
          }),
        }
      : column,
  );
}

type ActivityOf<TCard> = (card: TCard) => string | null;

function groupByState<TCard extends ThreadBoardGroupableCard>(
  cards: readonly TCard[],
  at: ActivityOf<TCard>,
): readonly ThreadBoardColumn<TCard>[] {
  // An old Done mark is all the last lane can hold, so it stands only with a card in it.
  const groups = THREAD_BOARD_GROUP_ORDER.filter(
    (group) => group !== "done" || cards.some((card) => threadBoardCardGroup(card) === group),
  );
  return groups.map((group) => {
    const note = threadBoardGroupNote(group);
    return {
      key: `status:${group}`,
      label: threadBoardGroupLabel(group),
      kind: "status" as const,
      group,
      ...(note === undefined ? {} : { note }),
      cards: cards
        .filter((card) => threadBoardCardGroup(card) === group)
        .sort((a, b) =>
          compareThreadBoardActivityDescending(
            { lastMeaningfulActivityAtMs: activityMs(at(a)) },
            { lastMeaningfulActivityAtMs: activityMs(at(b)) },
          ),
        ),
    };
  });
}

function groupByProject<TCard extends ThreadBoardGroupableCard>(
  cards: readonly TCard[],
  projects: readonly ThreadBoardProjectRef[],
  at: ActivityOf<TCard>,
): readonly ThreadBoardColumn<TCard>[] {
  const present = new Set(cards.map((card) => String(card.projectId)));
  const ordered: ThreadBoardProjectRef[] = projects.filter((project) =>
    present.has(String(project.id)),
  );
  const known = new Set(ordered.map((project) => String(project.id)));
  // A thread started with no Project is filed under an id nobody named, so all
  // of them stand together under the name their cards give the place.
  const elsewhere = cards.filter((card) => !known.has(String(card.projectId)));
  const groups = [
    ...ordered.map((project) => ({
      key: `project:${String(project.id)}`,
      label: project.name,
      projectId: project.id,
      cards: cards.filter((card) => String(card.projectId) === String(project.id)),
    })),
    ...(elsewhere.length === 0
      ? []
      : [{ key: "project:none", label: SCRATCH_PROJECT_GROUP_LABEL, cards: elsewhere }]),
  ];
  return groups.map((group) => ({
    ...group,
    kind: "project" as const,
    cards: [...group.cards].sort((a, b) =>
      compareThreadBoardProjectOrder(
        {
          status: a.status,
          reason: a.statusReason,
          waitingForAgents: a.waitingForAgents,
          lastMeaningfulActivityAtMs: activityMs(at(a)),
        },
        {
          status: b.status,
          reason: b.statusReason,
          waitingForAgents: b.waitingForAgents,
          lastMeaningfulActivityAtMs: activityMs(at(b)),
        },
      ),
    ),
  }));
}

function activityMs(at: string | null): number | null {
  if (at === null) return null;
  const parsed = Date.parse(at);
  return Number.isFinite(parsed) ? parsed : null;
}
