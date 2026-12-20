import { resolveSidebarThreadStatus } from "@octant/domain/sidebar-thread-status-policy";
import type { ThreadBoardPullRequestSummaries } from "@octant/contracts";
import {
  threadRowActivity,
  type ChatThreadNavigationItem,
  type ThreadCheckoutChip,
  type ThreadRowActivity,
  threadRowStatusInput,
} from "./navigationModel";

export const ACTIVITY_VIEW_STORAGE_KEY = "octant.sidebar.activity-view.v1";
export const ALL_ACTIVITY_VIEW_MODES = ["chat", "work", "code"] as const;
export type SidebarActivityMode = (typeof ALL_ACTIVITY_VIEW_MODES)[number];

export type SidebarListScope = SidebarActivityMode | "all";

function activityViewStorageKey(mode: SidebarListScope = "chat"): string {
  return `${ACTIVITY_VIEW_STORAGE_KEY}.${mode}`;
}

function resolveStorage(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined,
  storageHolder: { readonly localStorage?: Storage },
): Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined {
  return storage ?? storageHolder.localStorage;
}

function migrateLegacyActivityView(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
): void {
  const legacy = storage.getItem(ACTIVITY_VIEW_STORAGE_KEY);
  if (legacy === null) return;
  for (const mode of ALL_ACTIVITY_VIEW_MODES) {
    if (storage.getItem(activityViewStorageKey(mode)) === null) {
      storage.setItem(activityViewStorageKey(mode), legacy);
    }
  }
  storage.removeItem(ACTIVITY_VIEW_STORAGE_KEY);
}

export type SidebarActivityAttention = "unread" | "follow-up" | "live" | "none";

export interface SidebarActivityProject {
  readonly id: string;
  readonly name: string;
}

export interface SidebarActivityThread extends ChatThreadNavigationItem {
  readonly activity: ThreadRowActivity;
  /**
   * The row properties the list can show beside the Project name.
   * They are carried whether or not the view currently shows them, because
   * which of them a row wears is a per-view display choice, not a fact about
   * the thread.
   */
  readonly checkoutChip?: ThreadCheckoutChip;
  readonly pullRequests?: ThreadBoardPullRequestSummaries;
  readonly wakeLabel?: string;
  readonly unread: boolean;
  readonly followUp: boolean;
  readonly woke: boolean;
  readonly attention: SidebarActivityAttention;
  readonly pinned?: boolean;
  readonly navigationId: string;
  readonly projectName: string;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt?: string;
}

export interface SidebarActivityGroup {
  readonly id: string;
  readonly label: string;
  readonly threads: ReadonlyArray<SidebarActivityThread>;
}

export interface SidebarActivityView {
  readonly groups: ReadonlyArray<SidebarActivityGroup>;
  /**
   * Threads whose turn is running, listed at the foot of the sidebar rather
   * than among the groups: a running thread changes state on its own, and in
   * the middle of a long list it moved rows around and could scroll out of
   * sight. A pinned or coordinating thread keeps its fixed place instead.
   */
  readonly working: ReadonlyArray<SidebarActivityThread>;
}

/** A thread the foot of the sidebar lists while its turn runs. */
function isDockedWorking(thread: SidebarActivityThread): boolean {
  return thread.activity === "working" && thread.pinned !== true && thread.coordinator !== true;
}

/**
 * How a mode's sidebar arranges its threads: by Project, as one list
 * (`"status"`, the word it is stored under), or in opt-in
 * user/agent-organized Folders.
 */
export type SidebarThreadArrangement = "projects" | "status" | "folders";

// The stored words predate the list: "off" was the tree and "on" a feed that
// grouped the same rows by day. The feed is gone (maintainer decision,
// 2026-12-20: every row shows its age, so the days added nothing), and a
// window that had chosen it opens on the list.
const STORED_ARRANGEMENT: Readonly<Record<string, SidebarThreadArrangement>> = {
  on: "status",
  off: "projects",
  status: "status",
  folders: "folders",
};
const ARRANGEMENT_WORD: Readonly<Record<SidebarThreadArrangement, string>> = {
  projects: "off",
  status: "status",
  folders: "folders",
};

/**
 * Resolves the active sidebar arrangement against the opt-in Thread folders
 * setting: when Thread folders is off, a previously saved `"folders"` choice
 * falls back to `"status"` so the default sidebar remains unchanged.
 */
export function resolveThreadArrangement(
  arrangement: SidebarThreadArrangement,
  threadFoldersEnabled: boolean,
): SidebarThreadArrangement {
  return arrangement === "folders" && !threadFoldersEnabled ? "status" : arrangement;
}

/**
 * The arrangement this mode's sidebar shows. A mode nobody has chosen for
 * opens on Status, as does any storage that cannot be read.
 */
export function readThreadArrangement(
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  storageHolder: { readonly localStorage?: Storage } = globalThis,
  mode: SidebarListScope = "chat",
): SidebarThreadArrangement {
  try {
    const resolved = resolveStorage(storage, storageHolder);
    if (resolved === undefined) return "status";
    migrateLegacyActivityView(resolved);
    // The unified list has one arrangement. Reuse an existing choice until
    // the person changes it here, leaving the earlier preferences intact.
    const scopes: ReadonlyArray<SidebarListScope> =
      mode === "all" ? ["all", "work", "code", "chat"] : [mode];
    for (const scope of scopes) {
      const saved = resolved.getItem(activityViewStorageKey(scope));
      if (saved !== null) return STORED_ARRANGEMENT[saved] ?? "status";
    }
    return "status";
  } catch {
    return "status";
  }
}

export function writeThreadArrangement(
  arrangement: SidebarThreadArrangement,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  storageHolder: { readonly localStorage?: Storage } = globalThis,
  mode: SidebarListScope = "chat",
): void {
  try {
    const resolved = resolveStorage(storage, storageHolder);
    if (resolved === undefined) return;
    migrateLegacyActivityView(resolved);
    resolved.setItem(activityViewStorageKey(mode), ARRANGEMENT_WORD[arrangement]);
  } catch {
    // Presentation persistence is best-effort; the current session still toggles.
  }
}

const FOLDED_STATUS_GROUPS_STORAGE_KEY = "octant.sidebar.folded-status-groups.v1";

/**
 * The Status groups this window has folded. Session storage keeps the choice
 * per window, as a folded Project is, and across a reload of that window.
 */
export function readFoldedStatusGroups(
  mode: SidebarListScope = "chat",
  storageHolder: { readonly sessionStorage?: Storage } = globalThis,
): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(
      storageHolder.sessionStorage?.getItem(`${FOLDED_STATUS_GROUPS_STORAGE_KEY}.${mode}`) ?? "[]",
    );
    return new Set(
      Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export function writeFoldedStatusGroups(
  folded: ReadonlySet<string>,
  mode: SidebarListScope = "chat",
  storageHolder: { readonly sessionStorage?: Storage } = globalThis,
): void {
  try {
    storageHolder.sessionStorage?.setItem(
      `${FOLDED_STATUS_GROUPS_STORAGE_KEY}.${mode}`,
      JSON.stringify([...folded]),
    );
  } catch {
    // Presentation persistence is best-effort; the current window still folds.
  }
}

const FOLDED_COORDINATORS_STORAGE_KEY = "octant.sidebar.folded-coordinators.v1";

/**
 * The coordinators whose workers this window has folded away. Session storage
 * keeps the choice per window, as a folded Project or Status group is.
 */
export function readFoldedCoordinators(
  storageHolder: { readonly sessionStorage?: Storage } = globalThis,
): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(
      storageHolder.sessionStorage?.getItem(FOLDED_COORDINATORS_STORAGE_KEY) ?? "[]",
    );
    return new Set(
      Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export function writeFoldedCoordinators(
  folded: ReadonlySet<string>,
  storageHolder: { readonly sessionStorage?: Storage } = globalThis,
): void {
  try {
    storageHolder.sessionStorage?.setItem(
      FOLDED_COORDINATORS_STORAGE_KEY,
      JSON.stringify([...folded]),
    );
  } catch {
    // Presentation persistence is best-effort; the current window still folds.
  }
}

/**
 * Sidebar Search is an in-place filter of the rows already on screen.
 * Project, Recents, and No Project are folder words on a thread, so a query
 * that names the folder keeps those rows instead of hiding the attribution
 * that tells you where the match lives.
 */
export function matchesSidebarSearch(query: string, ...values: ReadonlyArray<string>): boolean {
  const needle = normalizeSearchText(query);
  if (needle === "") return true;
  return values.some((value) => normalizeSearchText(value).includes(needle));
}

export function filterSidebarActivityView(
  view: SidebarActivityView,
  query: string,
): SidebarActivityView {
  if (normalizeSearchText(query) === "") return view;
  return {
    working: view.working.filter((thread) =>
      matchesSidebarSearch(query, thread.title, thread.projectName),
    ),
    groups: view.groups
      .map((group) => ({
        ...group,
        threads: group.threads.filter((thread) =>
          matchesSidebarSearch(query, thread.title, thread.projectName),
        ),
      }))
      .filter((group) => group.threads.length > 0),
  };
}

/** The group a pin puts a thread in: it leads the list and is always headed. */
export const PINNED_GROUP_ID = "pinned";
/** The unpinned rows of the list without status headings. */
export const THREADS_GROUP_ID = "threads";
/** The finished threads under the status headings. A folded heading is stored under this id. */
export const FINISHED_GROUP_ID = "ready-for-review";

/**
 * Every thread in the order Folders files them: the pins, then what needs
 * the person, then the rest newest first. A running thread stands at the
 * foot, as it does in the list.
 */
export function buildSidebarFolderView(input: {
  readonly projects: ReadonlyArray<SidebarActivityProject>;
  readonly unfiledLabel?: "No Project" | "Recents" | "Chats";
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
}): SidebarActivityView {
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const rows = input.threads
    .map((thread) => toActivityThread(thread, projectNames, input.unfiledLabel ?? "No Project"))
    .sort(compareActivityThreads);
  const working = rows.filter(isDockedWorking);
  const listed = rows.filter((thread) => !isDockedWorking(thread));
  // A pin is the user saying "keep this where I can see it", so it outranks
  // both attention and recency; a pinned thread that also needs attention still
  // shows its mark, it just does not move.
  const pinned = listed.filter((thread) => thread.pinned === true);
  const unpinned = listed.filter((thread) => thread.pinned !== true);
  // A thread waiting on an approval or an answer needs the person whatever
  // its read state, so it leads the rows a folder holds.
  const isPriority = (thread: SidebarActivityThread) =>
    thread.activity === "attention" ||
    thread.attention === "unread" ||
    thread.attention === "follow-up";
  const groups: ReadonlyArray<SidebarActivityGroup> = [
    { id: PINNED_GROUP_ID, label: "Pinned", threads: pinned },
    { id: "priority", label: "Priority", threads: unpinned.filter(isPriority) },
    {
      id: THREADS_GROUP_ID,
      label: "Threads",
      threads: unpinned.filter((thread) => !isPriority(thread)),
    },
  ];
  return { groups: groups.filter((group) => group.threads.length > 0), working };
}

/**
 * The list under its headings: what each thread needs from the person, in the
 * order they would act on it. Pinned comes first. A thread waiting on an
 * approval or an answer needs you; a finished turn nobody has looked at is
 * finished; everything else is idle. A running turn is listed under Working
 * at the foot of the sidebar instead. Each group lists its newest threads
 * first.
 */
export function buildSidebarStatusView(input: {
  readonly projects: ReadonlyArray<SidebarActivityProject>;
  readonly unfiledLabel?: "No Project" | "Recents" | "Chats";
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
}): SidebarActivityView {
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const rows = input.threads
    .map((thread) => toActivityThread(thread, projectNames, input.unfiledLabel ?? "No Project"))
    .sort(compareActivityThreads);
  const buckets: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly holds: (thread: SidebarActivityThread) => boolean;
  }> = [
    // A coordinator stays open for as long as its line of work lasts, so it
    // keeps a fixed place with the pins rather than moving between headings
    // as its turns start and end (docs/design/workspace.md#coordinators).
    {
      id: PINNED_GROUP_ID,
      label: "Pinned",
      holds: (thread) => thread.pinned === true || thread.coordinator === true,
    },
    { id: "needs-input", label: "Needs you", holds: (thread) => thread.activity === "attention" },
    {
      // "Finished", the row's own word for the state (maintainer decision,
      // 2026-12-20).
      id: FINISHED_GROUP_ID,
      label: "Finished",
      holds: (thread) => thread.activity === "unread",
    },
    // Waiting on a pull request is not the person's to answer, and a turn the
    // watch started is still theirs to read first, so it sits after review.
    {
      id: "waiting",
      label: "Waiting",
      holds: (thread) => threadRowStatusInput(thread).waiting === true,
    },
    { id: "idle", label: "Idle", holds: () => true },
  ];
  const working = rows.filter(isDockedWorking);
  // Navigation IDs can repeat across kinds. Bucket the actual rows so
  // placing one never removes a different thread from the shared list.
  const placed = new Set(working);
  const groups: SidebarActivityGroup[] = [];
  for (const bucket of buckets) {
    const threads = rows.filter((thread) => !placed.has(thread) && bucket.holds(thread));
    for (const thread of threads) placed.add(thread);
    if (threads.length > 0) groups.push({ id: bucket.id, label: bucket.label, threads });
  }
  return { groups, working };
}

/**
 * The list without its status headings, the default (maintainer decisions,
 * 2026-12-07 and 2026-12-20): the pinned threads and coordinators stand first
 * under their own heading, the place a pin promises, and the rest is one run
 * of rows a person scans top to bottom, what waits on them first and then
 * every other thread newest first. Working threads stay at the foot of the
 * sidebar, as they do with headings.
 */
export function flattenSidebarStatusView(view: SidebarActivityView): SidebarActivityView {
  // A watch is background work until it has a result or needs an answer.
  const watches = new Set(
    view.groups
      .find((group) => group.id === "waiting")
      ?.threads.filter(
        (thread) => resolveSidebarThreadStatus(threadRowStatusInput(thread)) === "waiting",
      ),
  );
  const waiting = view.groups.find((group) => group.id === "needs-input")?.threads ?? [];
  const pinned = view.groups.find((group) => group.id === PINNED_GROUP_ID)?.threads ?? [];
  const rest = view.groups
    .filter((group) => group.id !== "needs-input" && group.id !== PINNED_GROUP_ID)
    .flatMap((group) => group.threads)
    .filter((thread) => !watches.has(thread))
    .sort(compareActivityThreads);
  const threads = [...waiting, ...rest];
  return {
    groups: [
      ...(pinned.length === 0 ? [] : [{ id: PINNED_GROUP_ID, label: "Pinned", threads: pinned }]),
      ...(threads.length === 0 ? [] : [{ id: THREADS_GROUP_ID, label: "Threads", threads }]),
    ],
    working: [...view.working, ...watches],
  };
}

function toActivityThread(
  thread: ChatThreadNavigationItem,
  projectNames: ReadonlyMap<string, string>,
  unfiledLabel: "No Project" | "Recents" | "Chats",
): SidebarActivityThread {
  const projectName =
    thread.projectId === undefined
      ? unfiledLabel
      : (projectNames.get(thread.projectId) ?? unfiledLabel);
  const activity = threadRowActivity(thread);
  return {
    ...thread,
    activity,
    ...(thread.checkoutChip === undefined ? {} : { checkoutChip: thread.checkoutChip }),
    ...(thread.pullRequests === undefined ? {} : { pullRequests: thread.pullRequests }),
    ...(thread.wakeLabel === undefined ? {} : { wakeLabel: thread.wakeLabel }),
    unread: activity === "unread" || thread.unread === true,
    followUp: thread.followUp === true,
    woke: thread.woke === true,
    attention: activityAttention(thread),
    ...(thread.pinned === true ? { pinned: true } : {}),
    navigationId: thread.navigationId ?? thread.threadId,
    projectName,
    threadId: thread.threadId,
    title: thread.title,
    ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
  };
}

function activityAttention(thread: ChatThreadNavigationItem): SidebarActivityAttention {
  if (thread.unread === true) return "unread";
  if (thread.followUp === true) return "follow-up";
  if (thread.meta === "waiting" || thread.meta === "interrupted") return "live";
  return "none";
}

function compareActivityThreads(left: SidebarActivityThread, right: SidebarActivityThread): number {
  const leftStamp = left.updatedAt ?? "";
  const rightStamp = right.updatedAt ?? "";
  if (leftStamp !== rightStamp) return rightStamp.localeCompare(leftStamp);
  return left.title.localeCompare(right.title, undefined, {
    sensitivity: "base",
  });
}

function normalizeSearchText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}
