import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_FOLDERLESS_NAVIGATION_THREADS,
  type CoordinatorProgressLine,
  type GlobalSequence,
  type ThreadBoardPullRequestSummaries,
  type ThreadQuietUpdate,
  type ThreadSnooze,
  type ThreadTurnProgress,
  type ThreadUsageLimited,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import {
  MAX_THREAD_LIST_ROWS,
  THREAD_LIST_PAGE_SIZE,
  THREAD_LIST_SETTLED_NEWEST,
  THREAD_LIST_SETTLED_RECENT_MS,
  decodeThreadListPage,
  type ThreadListPage,
  type ThreadListRow,
  type ThreadListShelf,
} from "@octant/contracts/thread-list";
import { threadActivityTime, threadShelf } from "@octant/domain/thread-completion-policy";
import {
  decodeThreadPageTime,
  encodeThreadPageTime,
  type ThreadPageOrder,
} from "../archivedThreadsPage";

export type ThreadListMode = ThreadListRow["mode"];

export interface ThreadListQuery {
  readonly shelf: ThreadListShelf;
  readonly before?: string;
  readonly modes: ReadonlyArray<ThreadListMode>;
}

interface ListedThread {
  readonly id: string;
  readonly title: string;
  readonly lifecycle: string;
  readonly updatedAt: UtcTimestamp;
  readonly version: number;
  readonly providerInstanceId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly toolsOff?: true | undefined;
  readonly completedAt?: UtcTimestamp | undefined;
  readonly autoSettle?: ThreadListRow["autoSettle"];
  readonly settledBy?: ThreadListRow["settledBy"];
  readonly markedDoneAt?: UtcTimestamp | undefined;
  readonly completionConfirmed?: boolean | undefined;
  readonly snooze?: ThreadSnooze | undefined;
  readonly quietUpdate?: ThreadQuietUpdate | undefined;
  readonly settledFrom?: ThreadQuietUpdate | undefined;
  readonly pinned?: boolean | undefined;
  readonly coordinator?: true | undefined;
  readonly coordinatorThreadId?: string | undefined;
  readonly coordinatorDirection?: { readonly coordinatorThreadId: string } | undefined;
}

interface RuntimeFacts {
  readonly executing: boolean;
  readonly turnStartedAt?: UtcTimestamp | undefined;
  readonly turnProgress?: ThreadTurnProgress | undefined;
  readonly coordinatorProgress?: CoordinatorProgressLine | undefined;
  readonly routineBackgroundOnly?: true | undefined;
  readonly notableLastSequence?: GlobalSequence | undefined;
  readonly awaitingKind?: "approval" | "user-input" | undefined;
  readonly awaitingInput?: boolean | undefined;
  readonly limited?: ThreadUsageLimited | undefined;
  readonly latestTurnFailed?: true | undefined;
  readonly waitingSince?: UtcTimestamp | undefined;
  readonly lastSequence?: GlobalSequence | undefined;
  /** When the thread's latest turn last moved; a Work runtime row carries it. */
  readonly lastTurnAt?: UtcTimestamp | undefined;
  readonly pullRequestSummaries?: ThreadBoardPullRequestSummaries | undefined;
}

type FolderlessThreadRuntime = RuntimeFacts & { readonly id: string };
type ThreadRuntime = RuntimeFacts & { readonly threadId: string };

interface BoardCard {
  readonly threadId: string;
  readonly projectId: string;
  readonly reviewState: { readonly state: NonNullable<ThreadListRow["reviewState"]> };
  readonly worktree: {
    readonly kind: string;
    readonly head?: { readonly kind: string; readonly name?: string } | undefined;
  };
  readonly pullRequestSummaries: ThreadBoardPullRequestSummaries;
  readonly linkedPullRequest: NonNullable<ThreadListRow["linkedPullRequest"]>;
}

interface CheckoutThreadNavigationRead {
  readonly threads: ReadonlyArray<ListedThread>;
  readonly runtime: ReadonlyArray<ThreadRuntime>;
  readonly activity: ReadonlyArray<{
    readonly threadId: string;
    readonly lastSequence: GlobalSequence;
    readonly lastTurnAt?: UtcTimestamp | undefined;
  }>;
  readonly plannerThreadIds?: ReadonlyArray<string> | undefined;
}

interface BoardRead {
  readonly cards: ReadonlyArray<BoardCard>;
}

interface FolderThreadListSource {
  /** The window's own browse rules, including authorized archived threads. */
  readonly listSearchableThreads?: (
    windowId: WindowId,
  ) => ReadonlyArray<ListedThread> | Promise<ReadonlyArray<ListedThread>>;
}

/** The three modes' own listing reads, which this read composes on the host. */
export interface ThreadListSources<
  Navigation extends CheckoutThreadNavigationRead = CheckoutThreadNavigationRead,
> {
  readonly now: () => number;
  readonly [THREAD_ROUTE.text]: {
    /** Active and archived Chats in navigation order, without hidden sidecars. */
    readonly listSearchableThreads: () => ReadonlyArray<ListedThread>;
    readonly navigation: () => { readonly threads: ReadonlyArray<FolderlessThreadRuntime> };
    /**
     * Every active Chat's row without the bound `navigation` keeps, read once
     * per list so a host with thousands of unsettled Chats does not run the
     * navigation query once per Chat.
     */
    readonly navigationRows: () => ReadonlyArray<FolderlessThreadRuntime>;
  };
  readonly [THREAD_ROUTE.folder]: FolderThreadListSource & {
    readonly navigation: (windowId: WindowId) => Promise<{
      readonly threads: ReadonlyArray<ListedThread>;
      readonly runtime: ReadonlyArray<ThreadRuntime>;
      readonly coordinatorThreadIds?: ReadonlyArray<string> | undefined;
    }>;
  };
  readonly [THREAD_ROUTE.checkout]: FolderThreadListSource & {
    readonly navigation: (windowId: WindowId) => Promise<Navigation> | Navigation;
    readonly queryThreadListBoard?:
      | ((windowId: WindowId, navigation: Navigation) => Promise<ReadonlyArray<BoardCard>>)
      | undefined;
    readonly queryBoard?:
      | ((windowId: WindowId, query: { readonly version: 1 }) => Promise<BoardRead> | BoardRead)
      | undefined;
  };
}

interface Candidate {
  readonly identity: ThreadListRow;
  /** Runtime and board facts; only the current shelf carries them. */
  readonly facts: Partial<ThreadListRow>;
  readonly settled: boolean;
}

/** A cursor before every row, for a page whose first rows were all held back. */
const START_TIMESTAMP = "9999-12-31T23:59:59.999Z";

interface CursorPosition {
  readonly timestamp: string;
  readonly mode: ThreadListMode;
  readonly threadId: string;
}

export function encodeThreadListCursor(
  position: CursorPosition,
  order: ThreadPageOrder = "activity",
): string {
  return Buffer.from(
    `${encodeThreadPageTime(position.timestamp, order)}\u0000${position.mode}\u0000${position.threadId}`,
  ).toString("base64url");
}

/** Only the host reads a cursor; one it did not write decodes to nothing. */
export function decodeThreadListCursor(
  cursor: string,
): (CursorPosition & { readonly order: ThreadPageOrder }) | undefined {
  const [timestamp, mode, threadId, ...rest] = Buffer.from(cursor, "base64url")
    .toString("utf8")
    .split("\u0000");
  if (rest.length > 0 || timestamp === undefined || threadId === undefined) return undefined;
  if (mode !== THREAD_ROUTE.text && mode !== THREAD_ROUTE.folder && mode !== THREAD_ROUTE.checkout)
    return undefined;
  const time = decodeThreadPageTime(timestamp);
  if (threadId === "" || time === undefined) return undefined;
  return { ...time, mode, threadId };
}

const MODE_ORDER: Readonly<Record<ThreadListMode, number>> = {
  [THREAD_ROUTE.text]: 0,
  [THREAD_ROUTE.folder]: 1,
  [THREAD_ROUTE.checkout]: 2,
};

function compareTiebreak(left: CursorPosition, right: CursorPosition): number {
  if (left.mode !== right.mode) return MODE_ORDER[left.mode] - MODE_ORDER[right.mode];
  return left.threadId < right.threadId ? -1 : left.threadId > right.threadId ? 1 : 0;
}

/** Newest first, then by mode and id so a page boundary never depends on sort stability. */
function compareNewestFirst(left: CursorPosition, right: CursorPosition): number {
  if (left.timestamp !== right.timestamp) return left.timestamp < right.timestamp ? 1 : -1;
  return compareTiebreak(left, right);
}

function threadPosition(
  row: ThreadListRow,
  shelf: ThreadListShelf,
  order: ThreadPageOrder = "activity",
): CursorPosition {
  const completedAt = shelf === "settled" ? row.completedAt : undefined;
  return {
    timestamp: completedAt ?? (order === "updated" ? row.updatedAt : threadActivityTime(row)),
    mode: row.mode,
    threadId: row.threadId,
  };
}

export function pageThreadList(
  rows: ReadonlyArray<ThreadListRow>,
  shelf: "settled" | "archived",
  before?: string,
): { readonly rows: ThreadListRow[]; readonly next?: { readonly before: string } } {
  const cursor = before === undefined ? undefined : decodeThreadListCursor(before);
  const position = (row: ThreadListRow) => threadPosition(row, shelf, cursor?.order);
  const sorted = [...rows].sort((a, b) => compareNewestFirst(position(a), position(b)));
  const rest =
    cursor === undefined
      ? sorted
      : sorted.filter((row) => compareNewestFirst(position(row), cursor) > 0);
  const page = rest.slice(0, THREAD_LIST_PAGE_SIZE);
  const last = page.at(-1);
  return {
    rows: page,
    ...(last !== undefined && rest.length > page.length
      ? { next: { before: encodeThreadListCursor(position(last), cursor?.order) } }
      : {}),
  };
}

/**
 * One computer's threads across Chat, Work and Code for a person-paired
 * device. Board facts follow the same authorized navigation read.
 */
export class ThreadListService<
  Navigation extends CheckoutThreadNavigationRead = CheckoutThreadNavigationRead,
> {
  readonly #sources: ThreadListSources<Navigation>;

  constructor(sources: ThreadListSources<Navigation>) {
    this.#sources = sources;
  }

  async read(windowId: WindowId, query: ThreadListQuery): Promise<ThreadListPage> {
    const candidates = (
      await Promise.all(query.modes.map((mode) => this.#gather(windowId, mode, query.shelf)))
    ).flat();
    if (query.shelf === "archived") {
      const archived = candidates
        .filter((candidate) => candidate.identity.lifecycle === "archived")
        .map((candidate) => candidate.identity);
      return decodeThreadListPage({
        version: 1,
        shelf: "archived",
        ...pageThreadList(archived, "archived", query.before),
      });
    }
    const active = candidates.filter((candidate) => candidate.identity.lifecycle === "active");
    const settled = active.filter((candidate) => candidate.settled);
    if (query.shelf === "settled") {
      return decodeThreadListPage({
        version: 1,
        shelf: "settled",
        ...pageThreadList(
          settled.map((candidate) => candidate.identity),
          "settled",
          query.before,
        ),
      });
    }
    // The route validates the current page after decorating read positions
    // and selecting the rows to emit. Historical pages never negotiate.
    return this.#current(active, settled);
  }

  #current(active: ReadonlyArray<Candidate>, settled: ReadonlyArray<Candidate>): ThreadListPage {
    const withFacts = (candidate: Candidate): ThreadListRow => ({
      ...candidate.identity,
      ...candidate.facts,
    });
    const current = active
      .filter((candidate) => !candidate.settled)
      .map(withFacts)
      .sort((a, b) =>
        compareNewestFirst(threadPosition(a, "current"), threadPosition(b, "current")),
      );
    const truncated = current.length > MAX_THREAD_LIST_ROWS;
    const kept = current.slice(0, MAX_THREAD_LIST_ROWS);

    const ordered = settled
      .map(withFacts)
      .sort((a, b) =>
        compareNewestFirst(threadPosition(a, "settled"), threadPosition(b, "settled")),
      );
    const recentSince = this.#sources.now() - THREAD_LIST_SETTLED_RECENT_MS;
    const recent = ordered.filter((row) => Date.parse(row.completedAt ?? "") >= recentSince).length;
    const take = Math.max(
      0,
      Math.min(
        Math.max(THREAD_LIST_SETTLED_NEWEST, recent),
        ordered.length,
        MAX_THREAD_LIST_ROWS - kept.length,
      ),
    );
    const heldSettled = ordered.slice(0, take);
    const last = heldSettled.at(-1);
    const rows = [...kept, ...heldSettled];
    return {
      version: 1,
      shelf: "current",
      rows,
      ...(take < ordered.length
        ? {
            olderSettled: {
              count: ordered.length - take,
              before: encodeThreadListCursor(
                last === undefined
                  ? { timestamp: START_TIMESTAMP, mode: THREAD_ROUTE.text, threadId: "start" }
                  : threadPosition(last, "settled"),
              ),
            },
          }
        : {}),
      ...(truncated ? { truncated: true as const } : {}),
    };
  }

  async #board(windowId: WindowId, navigation: Navigation): Promise<BoardFacts | undefined> {
    const { queryBoard, queryThreadListBoard } = this.#sources[THREAD_ROUTE.checkout];
    try {
      const cards =
        queryThreadListBoard === undefined
          ? (await queryBoard?.(windowId, { version: 1 }))?.cards
          : await queryThreadListBoard(windowId, navigation);
      return cards && new Map(cards.map((card) => [String(card.threadId), card] as const));
    } catch {
      // The board is a convenience: without it a Code row keeps its identity
      // and runtime facts and leaves out review state, branch and pull requests.
      return undefined;
    }
  }

  async #gather(
    windowId: WindowId,
    mode: ThreadListMode,
    shelf: ThreadListQuery["shelf"],
  ): Promise<ReadonlyArray<Candidate>> {
    const now = new Date(this.#sources.now()).toISOString();
    // Navigation reads omit archived folder and checkout threads. Use the same
    // authorized listing as Search only when the person requests Archive.
    if (shelf === "archived" && mode !== THREAD_ROUTE.text) {
      const source = this.#sources[mode];
      if (source.listSearchableThreads !== undefined) {
        const visible = await source.listSearchableThreads(windowId);
        return visible.flatMap((thread) =>
          thread.lifecycle === "archived" ? candidate(mode, thread, undefined, now, {}) : [],
        );
      }
    }
    if (mode === THREAD_ROUTE.text) {
      const textSource = this.#sources[THREAD_ROUTE.text];
      const visible = textSource.listSearchableThreads();
      if (shelf === "archived") {
        return visible.flatMap((thread) =>
          thread.lifecycle === "archived" ? candidate(mode, thread, undefined, now, {}) : [],
        );
      }
      // Both reads order active Chats by updated time then id. Decide which
      // runtime query to run before reading even the first page. Older settled
      // rows still get no runtime facts when a neighbour needs the full read.
      const active = visible.filter((thread) => thread.lifecycle === "active");
      const needsRuntime = (thread: ListedThread) =>
        thread.completedAt === undefined || thread.snooze !== undefined;
      const expanded = active.some(
        (thread, index) => index >= MAX_FOLDERLESS_NAVIGATION_THREADS && needsRuntime(thread),
      );
      const rows = expanded ? textSource.navigationRows() : textSource.navigation().threads;
      const navigation = new Map(rows.map((row) => [String(row.id), row]));
      return active.flatMap((thread, index) => {
        const row =
          index < MAX_FOLDERLESS_NAVIGATION_THREADS || needsRuntime(thread)
            ? navigation.get(String(thread.id))
            : undefined;
        return candidate(mode, thread, row, now, {});
      });
    }
    if (mode === THREAD_ROUTE.folder) {
      const folderNavigation = await this.#sources[THREAD_ROUTE.folder].navigation(windowId);
      const reports = new Map(
        folderNavigation.runtime.map((row) => [String(row.threadId), row] as const),
      );
      const coordinators = new Set((folderNavigation.coordinatorThreadIds ?? []).map(String));
      return folderNavigation.threads.flatMap((thread) =>
        candidate(
          THREAD_ROUTE.folder,
          thread,
          reports.get(String(thread.id)),
          now,
          coordinators.has(String(thread.id)) ? { coordinator: true as const } : {},
        ),
      );
    }
    const checkoutNavigation = await this.#sources[THREAD_ROUTE.checkout].navigation(windowId);
    const board = shelf === "current" ? await this.#board(windowId, checkoutNavigation) : undefined;
    const reports = new Map(
      checkoutNavigation.runtime.map((row) => [String(row.threadId), row] as const),
    );
    const activity = new Map(checkoutNavigation.activity.map((row) => [String(row.threadId), row]));
    const planners = new Set((checkoutNavigation.plannerThreadIds ?? []).map(String));
    return checkoutNavigation.threads.flatMap((thread) => {
      const report = reports.get(String(thread.id));
      const moved = activity.get(String(thread.id));
      const lastSequence = moved?.lastSequence;
      return candidate(
        THREAD_ROUTE.checkout,
        thread,
        report === undefined ? undefined : { ...report, lastSequence },
        now,
        {
          ...(planners.has(String(thread.id)) ? { coordinator: true as const } : {}),
          ...(lastSequence === undefined ? {} : { lastSequence }),
          // A turn leaves the thread's own `updatedAt` where it was, so the
          // row carries when its last turn moved for the reader to age it by.
          ...(moved?.lastTurnAt === undefined ? {} : { lastTurnAt: moved.lastTurnAt }),
          ...boardFields(board?.get(String(thread.id))),
        },
      );
    });
  }
}

type BoardFacts = ReadonlyMap<string, BoardCard>;

function boardFields(card: BoardCard | undefined): Partial<ThreadListRow> {
  if (card === undefined) return {};
  // A detached head or a checkout the host could not read names no branch.
  const head = card.worktree.kind === "available" ? card.worktree.head : undefined;
  return {
    reviewState: card.reviewState.state,
    pullRequestSummaries: card.pullRequestSummaries,
    linkedPullRequest: card.linkedPullRequest,
    ...(head?.kind === "branch" && head.name !== undefined ? { branch: head.name } : {}),
  };
}

function candidate(
  mode: ThreadListMode,
  thread: ListedThread,
  report: RuntimeFacts | undefined,
  now: string,
  extra: Partial<ThreadListRow>,
): ReadonlyArray<Candidate> {
  // A deleted thread is gone; every other lifecycle that is not archived is
  // still in play (Code keeps waiting and interrupted beside active).
  if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") return [];
  const archived = thread.lifecycle === "archived";
  const executing = report?.executing === true;
  const awaitingInput = report?.awaitingInput === true;
  const identity: ThreadListRow = {
    mode,
    threadId: String(thread.id),
    title: thread.title,
    lifecycle: archived ? "archived" : "active",
    updatedAt: thread.updatedAt,
    version: thread.version,
    ...(thread.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: String(thread.providerInstanceId) }),
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    ...(mode === THREAD_ROUTE.text && thread.toolsOff === true ? { toolsOff: true as const } : {}),
    ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
    ...(thread.autoSettle === undefined ? {} : { autoSettle: thread.autoSettle }),
    ...(thread.settledBy === undefined ? {} : { settledBy: thread.settledBy }),
    ...(!archived &&
    thread.completedAt === undefined &&
    ((mode === THREAD_ROUTE.checkout && thread.markedDoneAt !== undefined) ||
      (mode === THREAD_ROUTE.folder && thread.completionConfirmed === true))
      ? { legacyDone: true as const }
      : {}),
    ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
    // A paired device marks its Undo of a Settle only where the host recorded it.
    ...(thread.settledFrom === undefined ? {} : { settledFrom: thread.settledFrom }),
    ...(thread.pinned === true ? { pinned: true as const } : {}),
    ...(thread.coordinator === true || extra.coordinator === true
      ? { coordinator: true as const }
      : {}),
    ...(thread.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: String(thread.coordinatorThreadId) }),
    ...(thread.coordinatorDirection === undefined
      ? {}
      : { directorThreadId: String(thread.coordinatorDirection.coordinatorThreadId) }),
  };
  const shelf = threadShelf(thread, { executing, awaitingInput, now });
  const facts: Partial<ThreadListRow> = {
    ...(executing ? { executing: true as const } : {}),
    ...(awaitingInput ? { awaitingInput: true as const } : {}),
    ...(awaitingInput && report?.awaitingKind ? { awaitingKind: report.awaitingKind } : {}),
    ...(report?.turnStartedAt === undefined ? {} : { turnStartedAt: report.turnStartedAt }),
    ...(report?.turnProgress === undefined ? {} : { turnProgress: report.turnProgress }),
    ...(report?.coordinatorProgress === undefined
      ? {}
      : { coordinatorProgress: report.coordinatorProgress }),
    ...(report?.routineBackgroundOnly === true ? { routineBackgroundOnly: true as const } : {}),
    ...(report?.notableLastSequence === undefined
      ? {}
      : { notableLastSequence: report.notableLastSequence }),
    ...(report?.lastSequence === undefined ? {} : { lastSequence: report.lastSequence }),
    ...(report?.lastTurnAt === undefined ? {} : { lastTurnAt: report.lastTurnAt }),
    ...(report?.waitingSince === undefined ? {} : { waitingSince: report.waitingSince }),
    ...(report?.limited === undefined ? {} : { limited: report.limited }),
    ...(report?.latestTurnFailed === true ? { latestTurnFailed: true as const } : {}),
    ...(report?.pullRequestSummaries === undefined
      ? {}
      : { pullRequestSummaries: report.pullRequestSummaries }),
    ...extra,
  };
  return [
    {
      identity,
      facts,
      // A settled thread that runs or waits on the person is current: hiding
      // it behind the cursor would hide an ask.
      settled: !archived && shelf === "completed" && !executing && !awaitingInput,
    },
  ];
}
