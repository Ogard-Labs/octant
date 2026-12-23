import type { MobileInboxRow } from "@octant/client-runtime";
import {
  threadShelf,
  threadWoke,
  type ThreadRestLike,
  type ThreadRestSignals,
  type ThreadShelf,
} from "@octant/domain/thread-completion-policy";

/**
 * The desktop sidebar's two arrangements of one mode's threads
 * (docs/design/workspace.md › Sidebar): Status, the default, shown as List,
 * groups by what a thread needs from the person; Projects groups by Project.
 * Both hold the same threads.
 */
export type MobileThreadArrangement = "status" | "projects";

export const MOBILE_THREAD_ARRANGEMENTS: ReadonlyArray<{
  readonly id: MobileThreadArrangement;
  readonly label: string;
}> = [
  // The id stays: devices have stored it.
  { id: "status", label: "List" },
  { id: "projects", label: "Projects" },
];

export interface MobileThreadGroup {
  readonly id: string;
  readonly label: string;
  readonly rows: ReadonlyArray<MobileInboxRow>;
}

const NO_PROJECT = "No Project";

/** Newest first, ties by id, as the host lists them. */
function newestFirst(rows: ReadonlyArray<MobileInboxRow>): ReadonlyArray<MobileInboxRow> {
  return [...rows].sort((left, right) =>
    left.freshness === right.freshness
      ? left.threadId.localeCompare(right.threadId)
      : left.freshness < right.freshness
        ? 1
        : -1,
  );
}

/**
 * Status, with the desktop's meaning for each heading: Pinned, Needs you (an
 * approval or answer waits, or review asked for changes), Finished (a
 * finished turn nobody has opened), Waiting (the host says the thread waits on
 * something it started, such as its pull request), and Idle. A review waiting
 * on the person shows in the row's own word and its pull request place, not a
 * heading. A thread appears once, under the first heading that holds it.
 */
function byStatus(rows: ReadonlyArray<MobileInboxRow>): ReadonlyArray<MobileThreadGroup> {
  const headings: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly holds: (row: MobileInboxRow) => boolean;
  }> = [
    { id: "pinned", label: "Pinned", holds: (row) => row.pinned === true },
    {
      id: "needs-input",
      label: "Needs you",
      holds: (row) => row.live === "needs-input" || row.reviewState === "changes-requested",
    },
    {
      // The id stays: a folded heading is remembered under it.
      id: "ready-for-review",
      label: "Finished",
      // A running thread is not finished: the host lists it under Working.
      holds: (row) => row.unread === true && row.live !== "working",
    },
    { id: "waiting", label: "Waiting", holds: (row) => row.waitingSince !== undefined },
    { id: "idle", label: "Idle", holds: () => true },
  ];
  const placed = new Set<MobileInboxRow>();
  const groups: MobileThreadGroup[] = [];
  for (const heading of headings) {
    const held = rows.filter((row) => !placed.has(row) && heading.holds(row));
    for (const row of held) placed.add(row);
    if (held.length > 0) groups.push({ id: heading.id, label: heading.label, rows: held });
  }
  return groups;
}

/**
 * Projects: one group per Project, the most recently active Project first, and
 * No Project (a Chat with no folder, or a Work thread on a scratch folder)
 * last. A Project the phone has no name for is still its own group rather than
 * merged with another.
 */
function byProject(
  rows: ReadonlyArray<MobileInboxRow>,
  projectName: (row: MobileInboxRow) => string | undefined,
  isScratchProject?: (row: MobileInboxRow) => boolean,
): ReadonlyArray<MobileThreadGroup> {
  const groups = new Map<string, { label: string; rows: MobileInboxRow[] }>();
  for (const row of rows) {
    const noProject = row.projectId === undefined || isScratchProject?.(row) === true;
    const key = noProject ? "" : `${row.hostId}:${row.projectId}`;
    const label = noProject ? NO_PROJECT : (projectName(row) ?? "Project");
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { label, rows: [row] });
    else group.rows.push(row);
  }
  return [...groups.entries()]
    .sort(([leftKey], [rightKey]) => (leftKey === "" ? 1 : rightKey === "" ? -1 : 0))
    .map(([key, group]) => ({ id: key === "" ? "no-project" : key, ...group }));
}

/** What the resting policy reads of a row: its rest, and whether it runs or asks. */
function rested(row: MobileInboxRow): ThreadRestLike {
  return {
    ...(row.completedAt === undefined ? {} : { completedAt: row.completedAt }),
    ...(row.snooze === undefined ? {} : { snooze: row.snooze }),
  };
}

function restSignals(row: MobileInboxRow, now: Date): ThreadRestSignals & { readonly now: string } {
  return {
    executing: row.live === "working",
    awaitingInput: row.live === "needs-input",
    now: now.toISOString(),
  };
}

/** Where the desktop sidebar would file the row now, from the same policy. */
export function mobileThreadShelf(row: MobileInboxRow, now: Date): ThreadShelf {
  return threadShelf(rested(row), restSignals(row, now));
}

/** Its snooze has ended and nobody has opened it since, from the same policy. */
export function mobileThreadWoke(row: MobileInboxRow, now: Date): boolean {
  return threadWoke(rested(row), restSignals(row, now));
}

/** A running thread that nothing needs the person for; a pinned one stays among the pins. */
function runs(row: MobileInboxRow): boolean {
  return row.live === "working" && row.pinned !== true;
}

/**
 * The chosen arrangement of the active threads, then the shelves below it, as
 * the desktop sidebar orders them: Working in Status (a running thread changes
 * state on its own and would move rows around in the middle of the list),
 * Snoozed (hidden until a wake time, or until the agent needs the person), and
 * Settled.
 */
export function arrangeMobileThreads(input: {
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly arrangement: MobileThreadArrangement;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  readonly isScratchProject?: (row: MobileInboxRow) => boolean;
  readonly now?: Date;
}): ReadonlyArray<MobileThreadGroup> {
  const now = input.now ?? new Date();
  const rows = newestFirst(input.rows);
  const shelf = new Map(rows.map((row) => [row, mobileThreadShelf(row, now)]));
  const active = rows.filter((row) => shelf.get(row) === "active");
  const snoozed = rows.filter((row) => shelf.get(row) === "snoozed");
  const putAway = rows.filter((row) => shelf.get(row) === "completed");
  const working = input.arrangement === "projects" ? [] : active.filter(runs);
  const running = new Set(working);
  const listed = active.filter((row) => !running.has(row));
  const arranged =
    input.arrangement === "projects"
      ? byProject(listed, input.projectName, input.isScratchProject)
      : byStatus(listed);
  return [
    ...arranged,
    ...(working.length > 0 ? [{ id: "working", label: "Working", rows: working }] : []),
    ...(snoozed.length > 0 ? [{ id: "snoozed", label: "Snoozed", rows: snoozed }] : []),
    ...(putAway.length > 0 ? [{ id: "settled", label: "Settled", rows: putAway }] : []),
  ];
}

/** One group of a list, as a screen holds it: its fold, and whether the person may fold it. */
export interface ThreadListGroup {
  readonly id: string;
  /** Absent where the rows need no heading: the list's first group. */
  readonly label?: string | undefined;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly folded: boolean;
  readonly foldable: boolean;
}

export type ThreadListItem =
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly groupId: string;
      readonly label: string;
      /** How many threads the group holds, folded or open. */
      readonly count: number;
      readonly folded: boolean;
      readonly foldable: boolean;
      /** The threads a heading-wide settle would put away; absent where the heading offers none. */
      readonly settleRows?: ReadonlyArray<MobileInboxRow>;
    }
  | {
      readonly kind: "row";
      readonly key: string;
      readonly row: MobileInboxRow;
      /** The last of its group, or just above the selected row, which draws its own edge. */
      readonly last: boolean;
      /** Its heading already says Finished, so the row does not say it again. */
      readonly stateSaid?: true;
    }
  | {
      /** Ends an unfolded Settled shelf: loads the next older page from each computer that has one. */
      readonly kind: "older-settled";
      readonly key: "older-settled";
      readonly count: number;
    };

/** The groups headed Finished: List's, and Activity's. */
const FINISHED_GROUPS: ReadonlySet<string> = new Set(["ready-for-review", "finished"]);

/** The Status headings that offer Settle all: what is finished and unopened, and what is quiet. */
const SETTLE_ALL_GROUPS: ReadonlySet<string> = new Set(["ready-for-review", "idle"]);

/**
 * Whether a group's heading offers Settle all: the Status groups of finished
 * or quiet threads, and only where there is more than one (one is a swipe). The
 * heading must be drawn for it, even where the group is first in the list.
 */
export const offersSettleAll = (groupId: string, count: number): boolean =>
  SETTLE_ALL_GROUPS.has(groupId) && count > 1;

/** The groups below the list, which are the person's to fold. */
export const THREAD_SHELVES: ReadonlySet<string> = new Set(["working", "snoozed", "settled"]);

/**
 * Whether a group draws its heading. List's first group goes without one,
 * since each row says its own state and so says what List puts first. Three
 * first groups keep theirs: Pinned, a shelf, and a group that offers Settle
 * all, whose heading is where the action is drawn. A pin is not a state: the
 * heading names the group and, with the one under it, shows where the pins
 * end, as in the desktop's sidebar. Projects heads every group, since a
 * Project's name is nowhere else.
 */
export function drawsGroupHeading(group: {
  readonly index: number;
  readonly id: string;
  readonly count: number;
  readonly arrangement: MobileThreadArrangement;
}): boolean {
  if (group.index > 0 || group.arrangement !== "status") return true;
  if (group.id === "pinned" || THREAD_SHELVES.has(group.id)) return true;
  return offersSettleAll(group.id, group.count);
}

export const threadRowKey = (row: MobileInboxRow): string =>
  `${row.hostId}:${row.mode}:${row.threadId}`;

/**
 * The groups as one array of headings and rows for a virtualized list, which
 * mounts only the rows near the screen. A folded group leaves only its
 * counted heading, and a group with no label and a fold leaves nothing.
 */
export function flattenThreadGroups(
  groups: ReadonlyArray<ThreadListGroup>,
  selectedKey?: string | undefined,
  /** How many settled threads the computers hold back; the Settled shelf offers them. */
  olderSettled = 0,
): ReadonlyArray<ThreadListItem> {
  const items: ThreadListItem[] = [];
  for (const group of groups) {
    const { label } = group;
    if (label !== undefined) {
      items.push({
        kind: "heading",
        key: `heading:${group.id}`,
        groupId: group.id,
        label,
        count: group.rows.length,
        folded: group.folded,
        foldable: group.foldable,
        ...(offersSettleAll(group.id, group.rows.length) ? { settleRows: group.rows } : {}),
      });
    }
    if (group.folded) continue;
    const stateSaid = label !== undefined && FINISHED_GROUPS.has(group.id);
    group.rows.forEach((row, index) => {
      const next = group.rows[index + 1];
      items.push({
        kind: "row",
        key: threadRowKey(row),
        row,
        last:
          next === undefined || (selectedKey !== undefined && threadRowKey(next) === selectedKey),
        ...(stateSaid ? { stateSaid } : {}),
      });
    });
    if (group.id === "settled" && olderSettled > 0) {
      items.push({ kind: "older-settled", key: "older-settled", count: olderSettled });
    }
  }
  return items;
}
