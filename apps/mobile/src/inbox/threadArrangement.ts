import type { MobileInboxRow } from "@octant/client-runtime";
import { threadRowState } from "./threadRowState";
import { mobileThreadShelf } from "./threadShelf";
import type { JoinedThreadFolder, JoinedThreadFolders } from "@octant/domain/thread-folder-catalog";
import { t } from "../language/translate";
export { mobileThreadShelf, mobileThreadWoke } from "./threadShelf";

/**
 * The desktop sidebar's arrangements of one mode's threads
 * (docs/design/workspace.md › Sidebar): Status, the default, shown as List,
 * groups by what a thread needs from the person; Projects groups by Project;
 * Folders, shown as Groups, by the person's own groups, while a computer has
 * them on. All hold the same threads.
 */
export type MobileThreadArrangement = "status" | "projects" | "folders";

export const MOBILE_THREAD_ARRANGEMENTS: ReadonlyArray<{
  readonly id: MobileThreadArrangement;
  readonly label: string;
}> = [
  // The id stays: devices have stored it.
  { id: "status", label: t("List") },
  { id: "projects", label: t("Projects") },
];

const FOLDERS_ARRANGEMENT = { id: "folders", label: t("Groups") } as const;

/** What the person may choose: Groups only where a computer can keep them. */
export function threadArrangementChoices(offersGroups: boolean): typeof MOBILE_THREAD_ARRANGEMENTS {
  return offersGroups
    ? [...MOBILE_THREAD_ARRANGEMENTS, FOLDERS_ARRANGEMENT]
    : MOBILE_THREAD_ARRANGEMENTS;
}

/**
 * The arrangement to draw. A choice of Folders is kept while no computer has
 * them on, as when one is asleep, and the list is drawn until one does.
 */
export function shownArrangement(
  chosen: MobileThreadArrangement,
  foldersOn: boolean,
): MobileThreadArrangement {
  return chosen === "folders" && !foldersOn ? "status" : chosen;
}

export interface MobileThreadGroup {
  readonly id: string;
  readonly label: string;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  /** The person's own folder this group is, and how its threads stand. */
  readonly folder?: FolderGroup | undefined;
}

export interface FolderGroup {
  readonly folder: JoinedThreadFolder;
  /** A thread in it waits on the person. */
  readonly needsYou: boolean;
  /** A thread of it runs, and so stands under Working until it is done. */
  readonly working: boolean;
}

const NO_PROJECT = t("No Project");
/** The threads in none of the person's folders. */
const NOT_IN_A_FOLDER = "not-in-a-folder";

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
function byStatus(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
): ReadonlyArray<MobileThreadGroup> {
  const pinned: MobileInboxRow[] = [];
  const needsInput: MobileInboxRow[] = [];
  const finished: MobileInboxRow[] = [];
  const waiting: MobileInboxRow[] = [];
  const idle: MobileInboxRow[] = [];
  for (const row of rows) {
    if (row.pinned === true) {
      pinned.push(row);
      continue;
    }
    switch (threadRowState(row, now, false).kind) {
      case "asking":
      case "input":
      case "changes-requested":
        needsInput.push(row);
        break;
      case "finished":
        finished.push(row);
        break;
      default:
        (row.waitingSince !== undefined ? waiting : idle).push(row);
    }
  }
  return [
    { id: "pinned", label: t("Pinned"), rows: pinned },
    { id: "needs-input", label: t("Needs you"), rows: needsInput },
    // A folded heading is remembered under this id.
    { id: "ready-for-review", label: t("Finished"), rows: finished },
    { id: "waiting", label: t("Waiting"), rows: waiting },
    { id: "idle", label: t("Idle"), rows: idle },
  ].filter((group) => group.rows.length > 0);
}

/**
 * Projects: one group per Project, the most recently active Project first, and
 * No Project (a Chat with no folder, or a folder thread on a scratch folder)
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
    const label = noProject ? NO_PROJECT : (projectName(row) ?? t("Project"));
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { label, rows: [row] });
    else group.rows.push(row);
  }
  return [...groups.entries()]
    .sort(([leftKey], [rightKey]) => (leftKey === "" ? 1 : rightKey === "" ? -1 : 0))
    .map(([key, group]) => ({ id: key === "" ? "no-project" : key, ...group }));
}

const waitsOnPerson = (row: MobileInboxRow, now: Date): boolean => {
  const { kind } = threadRowState(row, now, false);
  return kind === "asking" || kind === "input" || kind === "changes-requested";
};

/**
 * Folders, as the desktop's: Pinned first, each of the person's folders in
 * their order, the threads in none, and Working last. An empty folder stands
 * only in the whole list, where the person can still rename or delete it; a
 * search or a filter leaves it out.
 */
function byFolder(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
  folders: JoinedThreadFolders,
  working: ReadonlyArray<MobileInboxRow>,
  showEmpty: boolean,
): ReadonlyArray<MobileThreadGroup> {
  const pinned: MobileInboxRow[] = [];
  const unfiled: MobileInboxRow[] = [];
  const filed = new Map<JoinedThreadFolder, MobileInboxRow[]>();
  const runs = new Set(working.map((row) => folders.folderOf(row)));
  for (const row of rows) {
    if (row.pinned === true) {
      pinned.push(row);
      continue;
    }
    const folder = folders.folderOf(row);
    if (folder === undefined) {
      unfiled.push(row);
      continue;
    }
    const held = filed.get(folder);
    if (held === undefined) filed.set(folder, [row]);
    else held.push(row);
  }
  return [
    ...(pinned.length > 0 ? [{ id: "pinned", label: t("Pinned"), rows: pinned }] : []),
    ...folders.folders.flatMap((folder): ReadonlyArray<MobileThreadGroup> => {
      const held = filed.get(folder) ?? [];
      if (held.length === 0 && !showEmpty && !runs.has(folder)) return [];
      return [
        {
          id: folder.key,
          label: folder.name,
          rows: held,
          folder: {
            folder,
            needsYou: held.some((row) => waitsOnPerson(row, now)),
            working: runs.has(folder),
          },
        },
      ];
    }),
    ...(unfiled.length > 0 ? [{ id: NOT_IN_A_FOLDER, label: t("Ungrouped"), rows: unfiled }] : []),
  ];
}

/**
 * All three arrangements share one foot. Keep pins in place, and leave an
 * agent asking for a decision among the active threads even while it runs.
 * A shelf that holds nothing is left out.
 */
export function arrangeMobileThreads(input: {
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly arrangement: MobileThreadArrangement;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  readonly isScratchProject?: (row: MobileInboxRow) => boolean;
  /** The person's folders, for Folders. */
  readonly folders?: JoinedThreadFolders;
  /** Whether nothing narrows the list, so a folder with no threads may stand in it. */
  readonly whole?: boolean;
  /** Settled threads the computers hold back, which the whole list's Settled offers. */
  readonly olderSettled?: number;
  readonly now?: Date;
}): ReadonlyArray<MobileThreadGroup> {
  const now = input.now ?? new Date();
  const rows = newestFirst(input.rows);
  const active: MobileInboxRow[] = [];
  const working: MobileInboxRow[] = [];
  const snoozed: MobileInboxRow[] = [];
  const settled: MobileInboxRow[] = [];
  for (const row of rows) {
    switch (mobileThreadShelf(row, now)) {
      case "snoozed":
        snoozed.push(row);
        break;
      case "completed":
        settled.push(row);
        break;
      case "active":
        if (
          row.pinned !== true &&
          row.live === "working" &&
          threadRowState(row, now, false).kind === "working"
        ) {
          working.push(row);
        } else {
          active.push(row);
        }
    }
  }
  const arranged =
    input.arrangement === "projects"
      ? byProject(active, input.projectName, input.isScratchProject)
      : input.arrangement === "folders" && input.folders !== undefined
        ? byFolder(active, now, input.folders, working, input.whole === true)
        : byStatus(active, now);
  const heldBack = input.whole === true && rows.length > 0 && (input.olderSettled ?? 0) > 0;
  const shelves = [
    { id: "working", label: t("Working"), rows: working },
    { id: "snoozed", label: t("Snoozed"), rows: snoozed },
    { id: "settled", label: t("Settled"), rows: settled },
  ].filter((shelf) => shelf.rows.length > 0 || (shelf.id === "settled" && heldBack));
  return [...arranged, ...shelves];
}

/** One group of a list, as a screen holds it: its fold, and whether the person may fold it. */
export interface ThreadListGroup {
  readonly id: string;
  /** Absent where the rows need no heading: the list's first group. */
  readonly label?: string | undefined;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly folded: boolean;
  readonly foldable: boolean;
  /** Include unloaded threads only when the host knows the total for this view. */
  readonly totalCount?: number;
  readonly folder?: FolderGroup | undefined;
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
      readonly folder?: FolderGroup;
    }
  | {
      readonly kind: "row";
      readonly key: string;
      readonly row: MobileInboxRow;
      /** The last of its group, or just above the selected row, which draws its own edge. */
      readonly last: boolean;
      /** Its heading already says the state, so the row does not say it again. */
      readonly stateSaid?: true;
    }
  | {
      /** Ends an unfolded Settled shelf: loads the next older page from each computer that has one. */
      readonly kind: "older-settled";
      readonly key: "older-settled";
      readonly count: number;
    };

/** The groups whose heading is their rows' own state: Needs you and Finished, in every list. */
const STATE_GROUPS: ReadonlySet<string> = new Set([
  "needs-input",
  "needs-attention",
  "asking",
  "ready-for-review",
  "finished",
]);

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

/** Whether the person may fold a group: the shelves, and in Folders every folder too. */
export const foldsGroup = (group: MobileThreadGroup): boolean =>
  THREAD_SHELVES.has(group.id) || group.folder !== undefined || group.id === NOT_IN_A_FOLDER;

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
        count: group.totalCount ?? group.rows.length,
        folded: group.folded,
        foldable: group.foldable,
        ...(offersSettleAll(group.id, group.rows.length) ? { settleRows: group.rows } : {}),
        ...(group.folder === undefined ? {} : { folder: group.folder }),
      });
    }
    if (group.folded) continue;
    const stateSaid = label !== undefined && STATE_GROUPS.has(group.id);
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
