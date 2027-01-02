import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { resolveSidebarThreadStatus } from "@octant/domain/sidebar-thread-status-policy";
import type { ThreadBoardPullRequestSummaries } from "@octant/contracts";
import {
  threadRowActivity,
  type ThreadNavigationItem,
  type ThreadCheckoutChip,
  type ThreadRowActivity,
  threadRowStatusInput,
} from "./navigationModel";
import { projectThreadRowKey, resolveCoordinatorScope } from "../projects/projectThreadGrouping";
import { isFinishedThread } from "./runningNow";

export const ACTIVITY_VIEW_STORAGE_KEY = "octant.sidebar.activity-view.v1";
export const ALL_ACTIVITY_VIEW_MODES = THREAD_ROUTES;
export type SidebarActivityMode = (typeof ALL_ACTIVITY_VIEW_MODES)[number];

export type SidebarListScope = SidebarActivityMode | "all";

function activityViewStorageKey(mode: SidebarListScope = THREAD_ROUTE.text): string {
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

export interface SidebarActivityThread extends ThreadNavigationItem {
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
  /** Compact multi-Project scope for named coordinators spanning Projects. */
  readonly coordinatorScopeLabel?: string;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt?: string;
}

export interface SidebarActivityGroup {
  readonly id: string;
  readonly label: string;
  /** Drawn as one run of rows with no heading over it, so there is nothing to fold. */
  readonly unheaded?: true;
  readonly threads: ReadonlyArray<SidebarActivityThread>;
}

export interface SidebarActivityView {
  readonly groups: ReadonlyArray<SidebarActivityGroup>;
  /**
   * The running threads a list without state headings keeps at its foot
   * rather than among its rows: a running thread changes state on its own,
   * and in the middle of one long run it moved rows around and could scroll
   * out of sight. Under state headings they have a heading of their own, and
   * this is empty.
   */
  readonly working: ReadonlyArray<SidebarActivityThread>;
}

/** Named coordinators stay among the pinned threads while coordinating; permanent Project conversations appear by activity unless explicitly pinned. */
export function isNamedCoordinator(
  thread: Pick<ThreadNavigationItem, "coordinator" | "projectConversation">,
): boolean {
  return thread.coordinator === true && thread.projectConversation !== true;
}

/** Untouched permanent Project conversations never populate Activity or Groups. */
export function isUnusedProjectConversation(
  thread: Pick<
    ThreadNavigationItem,
    "projectConversation" | "projectConversationUsed" | "projectConversationShortcut"
  >,
): boolean {
  return (
    thread.projectConversation === true &&
    (thread.projectConversationShortcut === true || thread.projectConversationUsed === false)
  );
}

/** A running thread the list moves by its state: a manual pin and a named coordinator keep their place. */
export function isListedWorking(thread: SidebarActivityThread): boolean {
  return thread.activity === "working" && thread.pinned !== true && !isNamedCoordinator(thread);
}

/**
 * How the sidebar arranges its threads. The stored words are older than the
 * names the person sees: Activity is `"status"`, Projects is `"projects"` and
 * Groups, the person's own, is `"folders"`.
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
 * The arrangement drawn now: Activity stands in for Groups while groups are
 * off or have not been read yet.
 */
export function resolveThreadArrangement(
  arrangement: SidebarThreadArrangement,
  hasGroups: boolean,
): SidebarThreadArrangement {
  return arrangement === "folders" && !hasGroups ? "status" : arrangement;
}

/**
 * The arrangement this mode's sidebar shows. A mode nobody has chosen for
 * opens on Status, as does any storage that cannot be read.
 */
export function readThreadArrangement(
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  storageHolder: { readonly localStorage?: Storage } = globalThis,
  mode: SidebarListScope = THREAD_ROUTE.text,
): SidebarThreadArrangement {
  try {
    const resolved = resolveStorage(storage, storageHolder);
    if (resolved === undefined) return "status";
    migrateLegacyActivityView(resolved);
    // The unified list has one arrangement. Reuse an existing choice until
    // the person changes it here, leaving the earlier preferences intact.
    const scopes: ReadonlyArray<SidebarListScope> =
      mode === "all"
        ? ["all", THREAD_ROUTE.folder, THREAD_ROUTE.checkout, THREAD_ROUTE.text]
        : [mode];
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
  mode: SidebarListScope = THREAD_ROUTE.text,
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

const ARCHIVED_THREADS_STORAGE_KEY = "octant.sidebar.archived-threads.v1";

/** Whether the sidebar shows archived threads after the settled ones, on this device. */
export function readShowsArchivedThreads(
  storageHolder: { readonly localStorage?: Storage } = globalThis,
): boolean {
  try {
    return storageHolder.localStorage?.getItem(ARCHIVED_THREADS_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeShowsArchivedThreads(
  shown: boolean,
  storageHolder: { readonly localStorage?: Storage } = globalThis,
): void {
  try {
    if (shown) storageHolder.localStorage?.setItem(ARCHIVED_THREADS_STORAGE_KEY, "on");
    else storageHolder.localStorage?.removeItem(ARCHIVED_THREADS_STORAGE_KEY);
  } catch {
    // Presentation persistence is best-effort; the current session still toggles.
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
      matchesSidebarSearch(
        query,
        thread.title,
        thread.projectName,
        ...(thread.directorTitle === undefined ? [] : [thread.directorTitle]),
      ),
    ),
    groups: view.groups
      .map((group) => ({
        ...group,
        threads: group.threads.filter((thread) =>
          matchesSidebarSearch(
            query,
            thread.title,
            thread.projectName,
            ...(thread.directorTitle === undefined ? [] : [thread.directorTitle]),
          ),
        ),
      }))
      .filter((group) => group.threads.length > 0),
  };
}

/** The group a pin puts a thread in: it leads the list, and its rows say the pin themselves. */
export const PINNED_GROUP_ID = "pinned";
/** The unpinned rows of the list without status headings. */
export const THREADS_GROUP_ID = "threads";
/*
 * The state headings. A fold is stored under the id, so an id stays as it is
 * when its heading is renamed.
 */
export const NEEDS_YOU_GROUP_ID = "needs-input";
export const WORKING_GROUP_ID = "working";
export const FINISHED_GROUP_ID = "ready-for-review";
export const EARLIER_GROUP_ID = "idle";

/**
 * Every thread in the order Folders files them: the pins, then what needs
 * the person, then the rest newest first. A running thread stands at the
 * foot, as it does in the list. The list's own groups keep this order too, the
 * running ones last in the group they are in.
 */
export function buildSidebarFolderView(input: {
  readonly projects: ReadonlyArray<SidebarActivityProject>;
  readonly scratchProjectIds?: ReadonlySet<string>;
  readonly unfiledLabel?: "No Project" | "Recents";
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
}): SidebarActivityView {
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const rows = dedupeActivityThreads(input.threads)
    .filter(
      (thread) =>
        !isUnusedProjectConversation(thread) &&
        !isInaccessibleProjectBoundWorker(thread, projectNames, input.scratchProjectIds),
    )
    .map((thread) => toActivityThread(thread, projectNames, input.unfiledLabel ?? "No Project"))
    .sort(compareActivityThreads);
  const working = rows.filter(isListedWorking);
  const listed = rows.filter((thread) => !isListedWorking(thread));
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
 * The list under its state headings, in the order a person would act on them
 * (maintainer decision, 2026-12-23): the pins and coordinators, which carry
 * their own marks and so no heading, what needs
 * them, what finished and nobody has looked at, and then everything else as
 * Earlier, a turn that failed or stopped at a limit under its own word. What
 * runs is handed back apart, for the foot of the sidebar. Each group lists its
 * newest threads first. With no thread in either state, "Earlier" would name
 * every row there is, so the rest stands without it.
 */
export function buildSidebarStatusView(input: {
  readonly projects: ReadonlyArray<SidebarActivityProject>;
  readonly scratchProjectIds?: ReadonlySet<string>;
  readonly unfiledLabel?: "No Project" | "Recents";
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
}): SidebarActivityView {
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const rows = dedupeActivityThreads(input.threads)
    .filter(
      (thread) =>
        !isUnusedProjectConversation(thread) &&
        !isInaccessibleProjectBoundWorker(thread, projectNames, input.scratchProjectIds),
    )
    .map((thread) => toActivityThread(thread, projectNames, input.unfiledLabel ?? "No Project"))
    .sort(compareActivityThreads);
  const groupIdFor = (thread: SidebarActivityThread): string => {
    // A named coordinator stays among the pinned threads while it coordinates; a used
    // permanent Project conversation appears by activity unless explicitly
    // pinned (independently of the icon rail).
    if (thread.pinned === true || isNamedCoordinator(thread)) return PINNED_GROUP_ID;
    if (thread.activity === "attention") return NEEDS_YOU_GROUP_ID;
    if (isListedWorking(thread)) return WORKING_GROUP_ID;
    return isFinishedThread(thread) ? FINISHED_GROUP_ID : EARLIER_GROUP_ID;
  };
  const placed = Map.groupBy(rows, groupIdFor);
  const inAState = [NEEDS_YOU_GROUP_ID, FINISHED_GROUP_ID].some((id) => placed.has(id));
  const headings: ReadonlyArray<Omit<SidebarActivityGroup, "threads">> = [
    { id: PINNED_GROUP_ID, label: "Pinned", unheaded: true },
    { id: NEEDS_YOU_GROUP_ID, label: "Needs you" },
    { id: FINISHED_GROUP_ID, label: "Finished" },
    inAState
      ? { id: EARLIER_GROUP_ID, label: "Earlier" }
      : { id: EARLIER_GROUP_ID, label: "Threads", unheaded: true },
  ];
  return {
    groups: headings.flatMap((heading) => {
      const threads = placed.get(heading.id);
      return threads === undefined ? [] : [{ ...heading, threads }];
    }),
    working: placed.get(WORKING_GROUP_ID) ?? [],
  };
}

/**
 * The list with its headings turned off (Settings › Sidebar): the pinned
 * threads and coordinators stand first, the place a pin promises, and the rest
 * is one run of rows a person scans top to bottom,
 * what waits on them first and then every other thread newest first. With no
 * heading to stand under, the running threads and the ones that wait on
 * something else stay at the foot of the sidebar.
 */
export function flattenSidebarStatusView(view: SidebarActivityView): SidebarActivityView {
  const threadsIn = (id: string) => view.groups.find((group) => group.id === id)?.threads ?? [];
  // A watch is background work until it has a result or needs an answer.
  const watches = new Set(
    threadsIn(EARLIER_GROUP_ID).filter(
      (thread) => resolveSidebarThreadStatus(threadRowStatusInput(thread)) === "waiting",
    ),
  );
  const pinned = threadsIn(PINNED_GROUP_ID);
  const rest = [...threadsIn(FINISHED_GROUP_ID), ...threadsIn(EARLIER_GROUP_ID)]
    .filter((thread) => !watches.has(thread))
    .sort(compareActivityThreads);
  const threads = [...threadsIn(NEEDS_YOU_GROUP_ID), ...rest];
  return {
    groups: [
      ...(pinned.length === 0
        ? []
        : [{ id: PINNED_GROUP_ID, label: "Pinned", unheaded: true as const, threads: pinned }]),
      ...(threads.length === 0
        ? []
        : [{ id: THREADS_GROUP_ID, label: "Threads", unheaded: true as const, threads }]),
    ],
    working: [...view.working, ...watches],
  };
}

/**
 * Project-bound workers targeting a Project absent from the authorized catalog
 * fail closed so inaccessible titles or counts never fall back into No Project.
 */
function isInaccessibleProjectBoundWorker(
  thread: Pick<ThreadNavigationItem, "coordinatorThreadId" | "projectId">,
  authorizedProjectNames: ReadonlyMap<string, string>,
  scratchProjectIds?: ReadonlySet<string>,
): boolean {
  if (thread.coordinatorThreadId === undefined || thread.projectId === undefined) return false;
  if (scratchProjectIds?.has(thread.projectId) === true) return false;
  return !authorizedProjectNames.has(thread.projectId);
}

function dedupeActivityThreads(
  threads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<ThreadNavigationItem> {
  const seen = new Set<string>();
  const unique: ThreadNavigationItem[] = [];
  for (const thread of threads) {
    const key = projectThreadRowKey(thread);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(thread);
  }
  return unique;
}

function toActivityThread(
  thread: ThreadNavigationItem,
  projectNames: ReadonlyMap<string, string>,
  unfiledLabel: "No Project" | "Recents",
): SidebarActivityThread {
  const projectName =
    thread.projectId === undefined
      ? unfiledLabel
      : (projectNames.get(thread.projectId) ?? unfiledLabel);
  const scope = resolveCoordinatorScope(thread, projectNames);
  const activity = threadRowActivity(thread);
  const title = thread.projectConversation === true ? "Project conversation" : thread.title;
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
    ...(scope.compactLabel === undefined ? {} : { coordinatorScopeLabel: scope.compactLabel }),
    threadId: thread.threadId,
    title,
    ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
  };
}

function activityAttention(thread: ThreadNavigationItem): SidebarActivityAttention {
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
