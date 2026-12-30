import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { threadRoute } from "@octant/domain/thread-policy";
import { NEW_THREAD_TITLE } from "@octant/domain/thread-scope-labels";
import { postWithTypedClaim } from "./typedClaim";
import { threadFailureWords } from "@octant/contracts/thread-responses";
import {
  type FolderlessThreadEventFrame,
  type ThreadWithoutFolder,
  type ThreadId,
  FolderlessThreadView,
  FolderlessThreadWindow,
  CodeBoardView,
  type ThreadLinkedPullRequest,
  type ThreadReviewState,
  type ThreadBoardPullRequestSummaries,
  type ProviderModelOptionValues,
  type SideChatDraftReturnReference,
  type Thread,
  type ThreadSettledBy,
  type CoordinatorProgressLine,
  type ThreadTurnProgress,
  type ThreadBoardPullRequestSummary,
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  FolderlessThreadBootstrap,
  FolderlessThreadCommandResult,
  FolderlessThreadNavigation,
  CheckoutThreadNavigation,
  FolderThreadBootstrap,
  decodeHostAnswer,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  MAX_WAITING_ASK_TEXT_LENGTH,
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PendingRequest,
  type ThreadPendingRequest,
  WaitingAsk,
  type WaitingAskKind,
} from "@octant/contracts/pending-requests";
import {
  ThreadListPage,
  THREAD_LIST_PATH,
  type ThreadListRow,
  type ThreadListShelf,
} from "@octant/contracts/thread-list";
import { lastTurnTimes, threadActivityTime } from "@octant/domain/thread-completion-policy";
import {
  FolderlessThreadNdjsonFailure,
  iterateFolderlessThreadEventNdjsonBatches,
} from "./folderlessThreadNdjsonStream";
import { refreshFolderlessTail } from "./folderlessThreadWindowJoin";
import { ListReader } from "./listReader";
import { remoteRefusalCopy } from "./remoteConnection";

export type MobileInboxMode = ThreadRoute;
export type MobileCodeReviewState = ThreadReviewState["state"];

/**
 * What the host's runtime sidecar says a thread is doing now: a turn running,
 * or a running turn parked on the person. Absent means the host reported
 * neither, which is idle, not unknown-and-therefore-working.
 */
export type MobileThreadLiveState = "working" | "needs-input";

/**
 * What the host says about a thread's latest turn beyond whether it runs.
 * Each is carried only when true, so absence is never read as a status.
 */
export interface MobileThreadRuntimeFacts {
  readonly awaitingKind?: "approval" | "user-input" | undefined;
  readonly turnStartedAt?: string | undefined;
  readonly turnProgress?: ThreadTurnProgress | undefined;
  /** The latest turn failed and nothing has replaced it. */
  readonly latestTurnFailed?: true | undefined;
  /** The latest turn is stopped on a provider usage limit; `resetsAt` is the provider's declared reset. */
  readonly limited?: { readonly resetsAt?: string | undefined } | undefined;
  /** Between turns the thread waits on a task, wake-up or child, since this time. */
  readonly waitingSince?: string | undefined;
  /** That wait is for its coordinator, which it asked something, so it has not finished. */
  readonly waitingForCoordinator?: true | undefined;
  /** Its own agents still work or will start by themselves, so it has not finished. */
  readonly waitingForAgents?: true | undefined;
  /** Host-derived concise coordinator progress line; absent for ordinary threads. */
  readonly coordinatorProgress?: CoordinatorProgressLine | undefined;
  readonly routineBackgroundOnly?: true | undefined;
  readonly notableLastSequence?: number | undefined;
}

export interface MobileThreadRuntimeReport extends MobileThreadRuntimeFacts {
  readonly threadId: string;
  readonly executing: boolean;
  readonly awaitingInput?: boolean | undefined;
}

/** Typed host reason an ask stays protected / requires opening the originating worker or host. */
export type MobileWaitingAskProtectedKind =
  | "secret"
  | "browser-sign-in"
  | "browser-approval"
  | "originating-worker-only"
  | "unsupported";

/**
 * A waiting ask as a row names it: what kind of ask, and the host's own line
 * about it when this build could read one. A row only finds the ask; its
 * thread's own card answers it.
 */
export interface MobileWaitingAsk {
  /** Stable host identity when this request has its own native answer card. */
  readonly requestId?: string;
  /** Retain the identity for ordered review even if this request has no native answer. */
  readonly reviewId?: string;
  /** Typed host ask/request kind so clients route without text heuristics. */
  readonly askKind?: string;
  readonly label: string;
  readonly text?: string;
  /** A choice the person makes (a decision or a proposal); any other wait is absent here. */
  readonly decision?: true;
  /** The agent, or one of its subagents, waits on the person's answer to a question. */
  readonly question?: true;
  /** The agent marked the decision urgent. */
  readonly urgent?: true;
  /** True when the host marked this question as requesting a secret (`secret: true`). */
  readonly secret?: true;
  /** Set strictly from typed host facts when inline coordinator answering is disallowed. */
  readonly protectedKind?: MobileWaitingAskProtectedKind;
  /** True when this ask requires opening the originating worker or host surface. */
  readonly requiresHostHandOff?: true;
  /** Timestamp the host recorded when this ask began waiting. */
  readonly requestedAt?: string;
}

/** How a row's detail line names its waiting ask. Protected/secret asks suppress preview text. */
export function mobileWaitingAskLine(ask: MobileWaitingAsk): string {
  if (
    ask.secret === true ||
    ask.protectedKind === "secret" ||
    ask.protectedKind === "browser-sign-in" ||
    ask.protectedKind === "unsupported"
  ) {
    return ask.label;
  }
  return ask.text === undefined ? ask.label : `${ask.label}: ${ask.text}`;
}

/** The pull requests the host's Code board names for a thread. */
export interface MobileRowPullRequests {
  /** The first one's number. */
  readonly number: number;
  readonly count: number;
  readonly state: ThreadBoardPullRequestSummary["state"];
  /** Repository identity for opening the pull request directly from the thread. */
  readonly projectId?: string;
  readonly repositoryOwner?: string;
  readonly repositoryName?: string;
  readonly baseBranch?: string;
  readonly headBranch?: string;
  /** The first one's checks, mergeability and merge state; absent when only the delivery link is known. */
  readonly checks?: ThreadBoardPullRequestSummary["checks"];
  readonly mergeability?: ThreadBoardPullRequestSummary["mergeability"];
  readonly readyToMerge?: boolean;
  readonly merging?: ThreadBoardPullRequestSummary["merging"];
}

export interface MobileInboxRow {
  readonly awaitingKind?: "approval" | "user-input";
  readonly turnStartedAt?: string;
  readonly turnProgress?: ThreadTurnProgress;
  readonly hostId: string;
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly freshness: string;
  readonly reviewState?: MobileCodeReviewState;
  readonly pullRequests?: MobileRowPullRequests;
  /** The branch a checkout thread's checkout is on, as the host's Code board reports it. */
  readonly branch?: string;
  /** The thread's Project; a Chat with no folder has none. */
  readonly projectId?: string;
  /**
   * The thread this conversation is a Side Chat about. Only a row this phone
   * made by opening the Side Chat has it: no computer lists one.
   */
  readonly sideChat?: {
    readonly mode: MobileInboxMode;
    readonly threadId: string;
    readonly title: string;
    readonly projectId?: string;
  };
  /** Only the host's local window can send in this Chat. */
  readonly toolsOff?: true;
  /** The provider that answers here; a row known only from an ask has none. */
  readonly providerInstanceId?: string;
  readonly pinned?: boolean;
  readonly live?: MobileThreadLiveState;
  /** The host's own facts about the latest turn; a row says Limited or Waiting from these. */
  readonly latestTurnFailed?: true;
  readonly limited?: { readonly resetsAt?: string };
  readonly waitingSince?: string;
  readonly waitingForCoordinator?: true;
  readonly waitingForAgents?: true;
  /** How far the thread's own activity has come, as its computer's journal position. */
  readonly lastSequence?: number;
  /**
   * How far the computer's own person has read the thread, as its journal
   * position. Present only when the computer shares read state with this phone
   * (a device the person paired); absent from an older computer and for a hub
   * guest, where the phone's own cursors decide. 0 means no position yet.
   */
  readonly hostReadThrough?: number;
  /** The person marked the thread unread on one of their devices (maintainer decision, 2026-12-13). */
  readonly hostMarkedUnread?: true;
  /** Activity past what this phone has read: the phone's own, no computer sends it. */
  readonly unread?: boolean;
  /** Restored on the phone before the host supplied current runtime facts. */
  readonly restored?: true;
  /** The oldest approval, question or other ask the host says waits on the person here. */
  readonly waitingAsk?: MobileWaitingAsk;
  /** Every pending request or waiting ask on this thread, ordered oldest-first. */
  readonly waitingAsks?: ReadonlyArray<MobileWaitingAsk>;
  /** The thread's aggregate version, which a row action sends as its expected version. */
  readonly version?: number;
  /** Put away (completed) at this time; absent while the thread is on the active list. */
  readonly completedAt?: string;
  /** Older hosts could mark a thread Done without settling it. */
  readonly legacyDone?: true;
  /** What settled the thread, as the host recorded it; absent for an older settle. */
  readonly settledBy?: ThreadSettledBy;
  /**
   * What the Settle recorded for its Undo; absent from a computer that
   * predates the record, whose Undo then reopens without asking to keep the
   * row's age.
   */
  readonly settledFrom?: { readonly at: string; readonly activityAt: string };
  /** The person's choice that the host never settles this thread on its own. */
  readonly autoSettle?: "never";
  readonly snooze?: { readonly until: string; readonly at: string; readonly duringTurn?: boolean };
  /** True when the host marks this checkout or folder thread as a coordinator (or legacy planner). */
  readonly coordinator?: true;
  /** The coordinator thread that started this worker thread, when it is a worker. */
  readonly coordinatorThreadId?: string;
  /** The coordinator a person put this thread under; the thread is still their own. */
  readonly directorThreadId?: string;
  /** Host-derived concise progress line for a coordinator row; absent for ordinary threads. */
  readonly coordinatorProgress?: CoordinatorProgressLine;
  readonly routineBackgroundOnly?: true;
  readonly notableLastSequence?: number;
}

/** A receipt or a branch's review state alone never closes a thread. */
export function mobileThreadHasDoneMark(thread: {
  readonly markedDoneAt?: string | undefined;
  readonly completionConfirmed?: boolean | undefined;
}): boolean {
  return thread.markedDoneAt !== undefined || thread.completionConfirmed === true;
}

function restFields(thread: {
  readonly markedDoneAt?: string | undefined;
  readonly completionConfirmed?: boolean | undefined;
  readonly pinned?: boolean | undefined;
  readonly version: number;
  readonly completedAt?: string | undefined;
  readonly settledBy?: ThreadSettledBy | undefined;
  readonly settledFrom?: { readonly at: string; readonly activityAt: string } | undefined;
  readonly autoSettle?: "never" | undefined;
  readonly snooze?:
    | { readonly until: string; readonly at: string; readonly duringTurn?: boolean | undefined }
    | undefined;
}): Pick<
  MobileInboxRow,
  | "pinned"
  | "version"
  | "completedAt"
  | "legacyDone"
  | "settledBy"
  | "settledFrom"
  | "autoSettle"
  | "snooze"
> {
  return {
    version: thread.version,
    ...(thread.pinned === true ? { pinned: true } : {}),
    ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
    ...(thread.completedAt === undefined && mobileThreadHasDoneMark(thread)
      ? { legacyDone: true }
      : {}),
    ...(thread.settledBy === undefined ? {} : { settledBy: thread.settledBy }),
    ...(thread.settledFrom === undefined ? {} : { settledFrom: thread.settledFrom }),
    ...(thread.autoSettle === undefined ? {} : { autoSettle: thread.autoSettle }),
    ...(thread.snooze === undefined
      ? {}
      : {
          snooze: {
            until: thread.snooze.until,
            at: thread.snooze.at,
            ...(thread.snooze.duringTurn === true ? { duringTurn: true } : {}),
          },
        }),
  };
}

/** The live state a runtime report gives, if any. */
export function mobileThreadLiveState(
  report: MobileThreadRuntimeReport | ThreadListRow | undefined,
): MobileThreadLiveState | undefined {
  if (report === undefined) return undefined;
  if (report.awaitingInput === true) return "needs-input";
  return report.executing ? "working" : undefined;
}

/** The runtime facts a report carries, for the row of the thread it describes. */
function runtimeFacts(
  report: MobileThreadRuntimeFacts | undefined,
): Pick<
  MobileInboxRow,
  | "latestTurnFailed"
  | "limited"
  | "waitingSince"
  | "waitingForCoordinator"
  | "waitingForAgents"
  | "coordinatorProgress"
  | "routineBackgroundOnly"
  | "notableLastSequence"
  | "awaitingKind"
  | "turnStartedAt"
  | "turnProgress"
> {
  if (report === undefined) return {};
  return {
    ...(report.latestTurnFailed === true ? { latestTurnFailed: true as const } : {}),
    ...(report.limited === undefined
      ? {}
      : {
          limited:
            report.limited.resetsAt === undefined ? {} : { resetsAt: report.limited.resetsAt },
        }),
    ...(report.waitingSince === undefined ? {} : { waitingSince: report.waitingSince }),
    ...(report.waitingForCoordinator === true ? { waitingForCoordinator: true as const } : {}),
    ...(report.waitingForAgents === true ? { waitingForAgents: true as const } : {}),
    ...(report.coordinatorProgress === undefined
      ? {}
      : { coordinatorProgress: report.coordinatorProgress }),
    ...(report.routineBackgroundOnly === true ? { routineBackgroundOnly: true as const } : {}),
    ...(report.notableLastSequence === undefined
      ? {}
      : { notableLastSequence: report.notableLastSequence }),
    ...(report.awaitingKind === undefined ? {} : { awaitingKind: report.awaitingKind }),
    ...(report.turnStartedAt === undefined ? {} : { turnStartedAt: report.turnStartedAt }),
    ...(report.turnProgress === undefined ? {} : { turnProgress: report.turnProgress }),
  };
}

export interface MobileRemoteTransport {
  readonly hostId: string;
  readonly authenticatedFetch: (input: {
    readonly method: string;
    readonly path: string;
    readonly query?: string;
    readonly body?: string | Uint8Array;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly contentType?: string;
  }) => Promise<Response>;
}

export class MobileInboxFailure extends Error {
  readonly category:
    | "offline"
    | "rejected"
    | "unavailable"
    | "stale"
    | "incompatible"
    | "tools-changed";

  constructor(category: MobileInboxFailure["category"], message: string) {
    super(threadFailureWords(message));
    this.name = "MobileInboxFailure";
    this.category = category;
  }
}

async function decodeJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  failureMessage: string,
): Promise<T> {
  if (!response.ok) {
    // A paused host or this device's access level is the person's to change,
    // so the phone says which rather than a generic failure.
    const refusal =
      response.status === 403
        ? remoteRefusalCopy(await response.json().catch(() => undefined))
        : undefined;
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      refusal === undefined ? failureMessage : `${failureMessage} ${refusal}`,
    );
  }
  try {
    return decode(await response.json());
  } catch (cause) {
    if (Schema.isSchemaError(cause)) {
      throw new MobileInboxFailure(
        "incompatible",
        `${failureMessage} The host sent thread data this app version can't read. Update the app or the host.`,
      );
    }
    throw new MobileInboxFailure(
      "unavailable",
      `${failureMessage} The host returned an invalid response.`,
    );
  }
}

/** The read state a computer sent on a list row; empty from one that sends none. */
export interface MobileHostReadState {
  readonly readThrough?: number | undefined;
  readonly markedUnread?: true | undefined;
}

function hostReadFields(readState: MobileHostReadState | undefined): {
  readonly hostReadThrough?: number;
  readonly hostMarkedUnread?: true;
} {
  if (readState?.readThrough === undefined) return {};
  return {
    hostReadThrough: readState.readThrough,
    ...(readState.markedUnread === true ? { hostMarkedUnread: true as const } : {}),
  };
}

/** Older hosts send each thread and its activity in separate reads. */
interface BootstrapThread {
  readonly mode: MobileInboxMode;
  readonly thread: Thread;
  readonly runtime?: MobileThreadRuntimeReport | undefined;
  readonly readState?: MobileHostReadState | undefined;
  readonly lastSequence?: number | undefined;
  readonly lastTurnAt?: string | undefined;
  readonly coordinator?: boolean | undefined;
  readonly reviewState?: MobileCodeReviewState | undefined;
}

function threadRow(hostId: string, source: ThreadListRow | BootstrapThread): MobileInboxRow {
  const thread = "thread" in source ? source.thread : source;
  const runtime = "thread" in source ? source.runtime : source;
  const live = mobileThreadLiveState(runtime);
  const directorThreadId =
    "directorThreadId" in thread
      ? thread.directorThreadId
      : "coordinatorDirection" in thread && thread.coordinatorDirection !== undefined
        ? String(thread.coordinatorDirection.coordinatorThreadId)
        : undefined;
  return {
    hostId,
    mode: source.mode,
    threadId: "thread" in source ? source.thread.id : source.threadId,
    title: thread.title,
    status: thread.lifecycle,
    freshness: threadActivityTime<string>({
      updatedAt: thread.updatedAt,
      quietUpdate: thread.quietUpdate,
      lastTurnAt: source.lastTurnAt,
    }),
    ...restFields(thread),
    ...(thread.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: thread.providerInstanceId }),
    ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    ...(source.mode === THREAD_ROUTE.text && thread.toolsOff === true ? { toolsOff: true } : {}),
    ...(live === undefined ? {} : { live }),
    ...(source.lastSequence === undefined ? {} : { lastSequence: source.lastSequence }),
    ...hostReadFields("thread" in source ? source.readState : source),
    ...(thread.coordinator === true || source.coordinator === true ? { coordinator: true } : {}),
    ...(thread.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: thread.coordinatorThreadId }),
    ...(directorThreadId === undefined ? {} : { directorThreadId }),
    ...(source.reviewState === undefined ? {} : { reviewState: source.reviewState }),
    ...runtimeFacts(runtime),
  };
}

interface MobileInboxRouteRows {
  readonly runtime?: ReadonlyArray<MobileThreadRuntimeReport>;
  /** Journal positions by thread id. Missing entries have no reported activity. */
  readonly activity?: ReadonlyMap<string, number>;
  readonly readState?: ReadonlyMap<string, MobileHostReadState>;
  readonly lastTurns?: ReadonlyMap<string, string>;
  readonly coordinatorThreadIds?: ReadonlySet<string>;
}

interface MobileInboxBootstrapRows {
  readonly hostId: string;
  readonly threads: ReadonlyArray<Thread>;
  readonly byRoute?: Partial<Record<ThreadRoute, MobileInboxRouteRows>>;
  readonly failure?: MobileInboxFailure;
}

export function sortMobileInboxRows(
  rows: ReadonlyArray<MobileInboxRow>,
): ReadonlyArray<MobileInboxRow> {
  return [...rows].sort((left, right) => {
    if (left.freshness === right.freshness) {
      return left.threadId.localeCompare(right.threadId);
    }
    return left.freshness < right.freshness ? 1 : -1;
  });
}

export function normalizeMobileInbox(
  input: MobileInboxBootstrapRows & {
    readonly checkoutReviewStates?: ReadonlyMap<string, MobileCodeReviewState>;
  },
): ReadonlyArray<MobileInboxRow> {
  const rows: MobileInboxRow[] = [];
  // Older hosts can reuse an id in another route. Keep every index local
  // to its route, and look up activity once per thread, even on large lists.
  const byId = (route: ThreadRoute) =>
    new Map((input.byRoute?.[route]?.runtime ?? []).map((report) => [report.threadId, report]));
  const reports = {
    [THREAD_ROUTE.text]: byId(THREAD_ROUTE.text),
    [THREAD_ROUTE.folder]: byId(THREAD_ROUTE.folder),
    [THREAD_ROUTE.checkout]: byId(THREAD_ROUTE.checkout),
  };
  for (const thread of input.threads) {
    // A waiting or interrupted checkout can still have a pending approval.
    if (
      thread.lifecycle === "archived" ||
      thread.lifecycle === "deleting" ||
      thread.lifecycle === "deleted"
    )
      continue;
    const { id } = thread;
    const mode = threadRoute(thread);
    const route = input.byRoute?.[mode];
    const bound = mode === THREAD_ROUTE.text ? undefined : route;
    const reviewStates = mode === THREAD_ROUTE.checkout ? input.checkoutReviewStates : undefined;
    rows.push(
      threadRow(input.hostId, {
        mode,
        thread,
        runtime: reports[mode].get(id),
        lastSequence: route?.activity?.get(id),
        readState: route?.readState?.get(id),
        lastTurnAt: bound?.lastTurns?.get(id),
        coordinator: bound?.coordinatorThreadIds?.has(id),
        reviewState: reviewStates?.get(id),
      }),
    );
  }
  return sortMobileInboxRows(rows);
}

export async function fetchMobileCodeBoard(
  transport: MobileRemoteTransport,
): Promise<CodeBoardView> {
  return decodeJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/board",
      body: JSON.stringify({ version: 1 }),
    }),
    decodeHostAnswer(CodeBoardView),
    "Could not load the Board from the host.",
  );
}

async function fetchMobileInboxBootstrapRows(
  transport: MobileRemoteTransport,
): Promise<MobileInboxBootstrapRows> {
  const settled = await Promise.allSettled([
    transport.authenticatedFetch({ method: "GET", path: "/api/chat/bootstrap" }),
    transport.authenticatedFetch({ method: "GET", path: "/api/work/threads/bootstrap" }),
    // The list needs Code's threads, activity, runtime and planners, which the
    // navigation read carries without the bootstrap's checkout filesystem work.
    transport.authenticatedFetch({ method: "GET", path: "/api/code/navigation" }),
    transport.authenticatedFetch({ method: "GET", path: "/api/chat/navigation" }),
  ]);
  const failures: MobileInboxFailure[] = [];
  const decodeBootstrap = async <T>(
    result: PromiseSettledResult<Response>,
    decode: (value: unknown) => T,
    message: string,
  ): Promise<T | undefined> => {
    try {
      if (result.status === "rejected") throw result.reason;
      return await decodeJson(result.value, decode, message);
    } catch (cause) {
      const failure =
        cause instanceof MobileInboxFailure
          ? cause
          : new MobileInboxFailure("unavailable", `${message} The host could not be reached.`);
      failures.push(failure);
      return undefined;
    }
  };
  const text = await decodeBootstrap(
    settled[0],
    decodeHostAnswer(FolderlessThreadBootstrap),
    "Could not load text conversations from the host.",
  );
  const folder = await decodeBootstrap(
    settled[1],
    decodeHostAnswer(FolderThreadBootstrap),
    "Could not load folder threads from the host.",
  );
  // A host that predates the navigation read answers 404, and its bootstrap
  // carries the same fields.
  const checkoutSettled =
    settled[2].status === "fulfilled" && settled[2].value.status === 404
      ? await Promise.allSettled([
          transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" }),
        ]).then(([result]) => result)
      : settled[2];
  const checkout = await decodeBootstrap(
    checkoutSettled,
    decodeHostAnswer(CheckoutThreadNavigation),
    "Could not load general threads from the host.",
  );

  // Older hosts can list text conversations without returning navigation
  // details. The missing rows leave their runtime and read state unknown.
  const navigation = await folderlessNavigationRows(settled[3]);

  return {
    hostId: transport.hostId,
    threads: [...(text?.threads ?? []), ...(folder?.threads ?? []), ...(checkout?.threads ?? [])],
    byRoute: {
      [THREAD_ROUTE.text]: {
        runtime: navigation.map((thread) => ({
          threadId: thread.id,
          executing: thread.executing,
          ...runtimeFacts(thread),
          ...(thread.awaitingInput === undefined ? {} : { awaitingInput: thread.awaitingInput }),
        })),
        activity: new Map(navigation.map((thread) => [String(thread.id), thread.lastSequence])),
        readState: readStateByThread(navigation.map((thread) => [String(thread.id), thread])),
      },
      [THREAD_ROUTE.folder]: {
        coordinatorThreadIds: new Set((folder?.coordinatorThreadIds ?? []).map(String)),
        runtime: folder?.runtime ?? [],
        lastTurns: lastTurnTimes<string>(folder?.runtime ?? []),
        activity: new Map(
          (folder?.activity ?? []).map((entry) => [String(entry.threadId), entry.lastSequence]),
        ),
        readState: readStateByThread(
          (folder?.activity ?? []).map((entry) => [String(entry.threadId), entry]),
        ),
      },
      [THREAD_ROUTE.checkout]: {
        coordinatorThreadIds: new Set((checkout?.plannerThreadIds ?? []).map(String)),
        runtime: checkout?.runtime ?? [],
        lastTurns: lastTurnTimes<string>(checkout?.activity ?? []),
        activity: new Map(
          (checkout?.activity ?? []).map((entry) => [String(entry.threadId), entry.lastSequence]),
        ),
        readState: readStateByThread(
          (checkout?.activity ?? []).map((entry) => [String(entry.threadId), entry]),
        ),
      },
    },
    ...(failures[0] === undefined ? {} : { failure: failures[0] }),
  };
}

function readStateByThread(
  entries: ReadonlyArray<readonly [string, MobileHostReadState]>,
): ReadonlyMap<string, MobileHostReadState> {
  return new Map(
    entries.flatMap(([threadId, entry]) =>
      entry.readThrough === undefined
        ? []
        : [
            [
              threadId,
              {
                readThrough: entry.readThrough,
                ...(entry.markedUnread === true ? { markedUnread: true as const } : {}),
              },
            ] as const,
          ],
    ),
  );
}

async function folderlessNavigationRows(
  result: PromiseSettledResult<Response> | undefined,
): Promise<FolderlessThreadNavigation["threads"]> {
  if (result === undefined || result.status === "rejected" || !result.value.ok) return [];
  try {
    return decodeHostAnswer(FolderlessThreadNavigation)(await result.value.json()).threads;
  } catch {
    return [];
  }
}

function rowsFromMobileInboxBootstrap(
  input: MobileInboxBootstrapRows,
  board?: CodeBoardView,
): ReadonlyArray<MobileInboxRow> {
  const rows = normalizeMobileInbox({
    ...input,
    ...(board === undefined
      ? {}
      : {
          checkoutReviewStates: new Map(
            board.cards.map((card) => [String(card.threadId), card.reviewState.state]),
          ),
        }),
  });
  if (board === undefined) return rows;
  const cards = new Map(board.cards.map((card) => [String(card.threadId), card] as const));
  return rows.map((row) => {
    const card = row.mode === THREAD_ROUTE.checkout ? cards.get(row.threadId) : undefined;
    if (card === undefined) return row;
    const pullRequests = cardPullRequests(card);
    // A detached head or a checkout the host could not read names no branch.
    const head = card.worktree.kind === "available" ? card.worktree.head : undefined;
    return {
      ...row,
      ...(pullRequests === undefined ? {} : { pullRequests }),
      ...(head?.kind === "branch" ? { branch: String(head.name) } : {}),
    };
  });
}

function splitRepository(baseRepository: string):
  | {
      readonly repositoryOwner: string;
      readonly repositoryName: string;
    }
  | undefined {
  const [owner, name, ...rest] = baseRepository.split("/");
  if (owner === undefined || name === undefined || rest.length > 0 || owner === "" || name === "") {
    return undefined;
  }
  return { repositoryOwner: owner, repositoryName: name };
}

/** What names a checkout thread's pull requests: a board card or a thread-list row. */
interface PullRequestSource {
  readonly pullRequestSummaries: ThreadBoardPullRequestSummaries;
  readonly linkedPullRequest?: ThreadLinkedPullRequest | undefined;
  readonly projectId?: string | undefined;
}

/** A delivery branch's linked pull request stands in until the board has summaries. */
function cardPullRequests(card: PullRequestSource): MobileRowPullRequests | undefined {
  const [first] = card.pullRequestSummaries.items;
  if (first !== undefined) {
    return {
      number: first.identity.number,
      count: card.pullRequestSummaries.items.length + card.pullRequestSummaries.hiddenCount,
      state: first.state,
      projectId: String(first.identity.projectId),
      repositoryOwner: first.identity.repositoryOwner,
      repositoryName: first.identity.repositoryName,
      checks: first.checks,
      mergeability: first.mergeability,
      readyToMerge: first.readyToMerge,
      ...(first.merging === undefined ? {} : { merging: first.merging }),
    };
  }
  const linked = card.linkedPullRequest;
  if (linked?.kind !== "linked") return undefined;
  const repo = splitRepository(linked.baseRepository);
  return {
    number: linked.number,
    count: 1,
    state: linked.state,
    ...(card.projectId === undefined ? {} : { projectId: String(card.projectId) }),
    ...(repo === undefined ? {} : repo),
    baseBranch: linked.baseBranch,
    headBranch: linked.headBranch,
  };
}

const decodeThreadListPageAnswer = decodeHostAnswer(ThreadListPage);
const currentLists = new WeakMap<MobileRemoteTransport, ListReader<ThreadListPage>>();

/** A host that predates the thread list answers 404; the phone then reads its bootstraps. */
export type MobileThreadListRead =
  | { readonly kind: "page"; readonly page: ThreadListPage }
  | { readonly kind: "absent" };

/** One read of a computer's bounded thread list, for a session that acts as its person. */
export async function fetchMobileThreadList(
  transport: MobileRemoteTransport,
  options: {
    readonly shelf?: ThreadListShelf;
    readonly before?: string;
    readonly modes?: ReadonlySet<MobileInboxMode>;
    readonly signal?: AbortSignal;
    /** Stable session transport when a timeout wrapper performs the read. */
    readonly identity?: MobileRemoteTransport;
  } = {},
): Promise<MobileThreadListRead> {
  const identity = options.identity?.hostId === transport.hostId ? options.identity : transport;
  const query = new URLSearchParams();
  if (options.shelf !== undefined && options.shelf !== "current") query.set("shelf", options.shelf);
  if (options.before !== undefined) query.set("before", options.before);
  if (options.modes !== undefined) query.set("modes", [...options.modes].join(","));
  const request = (changes?: string) => {
    if (changes === undefined) query.delete("changes");
    else query.set("changes", changes);
    return transport.authenticatedFetch({
      method: "GET",
      path: THREAD_LIST_PATH,
      ...(query.size === 0 ? {} : { query: `?${query.toString()}` }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  };
  const read = async (
    response: Response,
    decode: typeof decodeThreadListPageAnswer,
  ): Promise<MobileThreadListRead> => {
    if (response.status === 404) return { kind: "absent" };
    return {
      kind: "page",
      page: await decodeJson(
        response,
        decode,
        "The thread list could not be loaded from the host.",
      ),
    };
  };
  if (
    options.before !== undefined ||
    (options.shelf !== undefined && options.shelf !== "current")
  ) {
    const response = await request();
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      currentLists.get(identity)?.clear();
    }
    return read(response, decodeThreadListPageAnswer);
  }
  let lists = currentLists.get(identity);
  if (lists === undefined) {
    lists = new ListReader(ThreadListPage);
    currentLists.set(identity, lists);
  }
  return lists.read(request, read, query.toString(), options.signal);
}

/** The phone's rows for a thread-list page, with the facts the host carried on each. */
export function mobileRowsFromThreadList(
  hostId: string,
  page: ThreadListPage,
): ReadonlyArray<MobileInboxRow> {
  return page.rows.map((row: ThreadListRow): MobileInboxRow => {
    const pullRequests =
      row.mode === THREAD_ROUTE.checkout &&
      (row.pullRequestSummaries !== undefined || row.linkedPullRequest !== undefined)
        ? cardPullRequests({
            pullRequestSummaries: row.pullRequestSummaries ?? { items: [], hiddenCount: 0 },
            linkedPullRequest: row.linkedPullRequest,
            projectId: row.projectId,
          })
        : undefined;
    return {
      ...threadRow(hostId, row),
      ...(row.legacyDone === true ? { legacyDone: true } : {}),
      ...(row.branch === undefined ? {} : { branch: row.branch }),
      ...(pullRequests === undefined ? {} : { pullRequests }),
    };
  });
}

/** A settled or archived page, read on request and never kept. */
export async function readMobileThreadPage(
  transport: MobileRemoteTransport,
  options: {
    readonly shelf: "settled" | "archived";
    readonly before?: string;
    readonly signal?: AbortSignal;
  },
): Promise<{ readonly rows: ReadonlyArray<MobileInboxRow>; readonly next?: string }> {
  const read = await fetchMobileThreadList(transport, options);
  if (read.kind === "absent") return { rows: [] };
  return {
    rows: mobileRowsFromThreadList(transport.hostId, read.page),
    ...(read.page.next === undefined ? {} : { next: read.page.next.before }),
  };
}

/** Fan-out Chat/Work/Code bootstraps over an authenticated remote transport. */
export async function listMobileInbox(
  transport: MobileRemoteTransport,
): Promise<ReadonlyArray<MobileInboxRow>> {
  // The board is read beside the bootstraps: after them it cost a second round
  // trip over the person's network on every refresh.
  const [inboxInput, board] = await Promise.all([
    fetchMobileInboxBootstrapRows(transport),
    fetchMobileCodeBoard(transport),
  ]);
  return rowsFromMobileInboxBootstrap(inboxInput, board);
}

export interface MobileInboxHostFailure {
  readonly hostId: string;
  readonly category: MobileInboxFailure["category"];
  readonly message: string;
}

export interface AllHostsMobileInbox {
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly failures: ReadonlyArray<MobileInboxHostFailure>;
}

const WAITING_ASK_LABELS: Readonly<Record<WaitingAskKind, string>> = {
  "tool-approval": "Tool approval",
  "memory-proposal": "Memory proposal",
  "routine-proposal": "Routine proposal",
  "image-offer": "Image offer",
  "service-offer": "Offer",
  "browser-approval": "Browser approval",
  "browser-sign-in": "Browser sign-in",
};

const PENDING_REQUEST_LABELS: Readonly<Record<ThreadPendingRequest["kind"], string>> = {
  approval: "Approval",
  question: "Question",
  decision: "Decision",
  "child-approval": "Agent approval",
  "child-question": "Agent question",
  "lead-approval": "Approval",
  "lead-question": "Question",
};

/** What a row says for an ask this app version does not know. */
const UNKNOWN_ASK_LABEL = "Waiting on you";

interface MobileListedAsk {
  readonly mode: MobileInboxMode;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly requestedAt: string;
  readonly projectId?: string;
  readonly ask: MobileWaitingAsk;
}

const decodePendingRequestItem = decodeHostAnswer(PendingRequest);
const decodeWaitingAskItem = decodeHostAnswer(WaitingAsk);

function listedAsk(
  item: {
    readonly mode: MobileInboxMode;
    readonly threadId: string;
    readonly threadTitle: string;
    readonly requestedAt: string;
    readonly projectId?: string | undefined;
  },
  ask: MobileWaitingAsk,
): MobileListedAsk {
  return {
    mode: item.mode,
    threadId: String(item.threadId),
    threadTitle: item.threadTitle,
    requestedAt: item.requestedAt,
    ...(item.projectId === undefined ? {} : { projectId: String(item.projectId) }),
    ask,
  };
}

/**
 * An item this build cannot decode still names a thread the person is waited
 * on in, so it is listed by its thread alone and opens it. Nothing it says
 * beyond the host's one line is shown, and no list answers it.
 */
function unknownAsk(item: unknown): MobileListedAsk | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const fields = item as Readonly<Record<string, unknown>>;
  const mode = fields["mode"];
  const threadId = fields["threadId"];
  if (mode !== THREAD_ROUTE.text && mode !== THREAD_ROUTE.folder && mode !== THREAD_ROUTE.checkout)
    return undefined;
  if (typeof threadId !== "string" || threadId.trim().length === 0) return undefined;
  const title = fields["threadTitle"];
  const requestedAt = fields["requestedAt"];
  const projectId = fields["projectId"];
  const requestedAtStr = typeof requestedAt === "string" ? requestedAt : "";
  return {
    mode,
    threadId,
    threadTitle: typeof title === "string" && title.trim().length > 0 ? title : "Thread",
    requestedAt: requestedAtStr,
    ...(typeof projectId === "string" ? { projectId } : {}),
    ask: {
      askKind: "unknown",
      label: UNKNOWN_ASK_LABEL,
      protectedKind: "unsupported",
      requiresHostHandOff: true,
      ...(requestedAtStr.length > 0 ? { requestedAt: requestedAtStr } : {}),
    },
  };
}

type ParsedMobileWaitingAsk =
  | { readonly kind: "listed"; readonly entry: MobileListedAsk }
  | { readonly kind: "excluded" }
  | { readonly kind: "invalid" };

function fallbackListedAsk(item: unknown): ParsedMobileWaitingAsk {
  const fallback = unknownAsk(item);
  return fallback === undefined ? { kind: "invalid" } : { kind: "listed", entry: fallback };
}

function pendingRequestAsk(item: unknown): ParsedMobileWaitingAsk {
  try {
    const request = decodePendingRequestItem(item);
    // A workflow question has no thread to open, and the phone shows no row
    // for it until it can answer one.
    if (request.kind === "workflow-question") return { kind: "excluded" };
    const isBrowserApproval =
      request.mode === THREAD_ROUTE.checkout &&
      request.kind === "approval" &&
      request.browserOrigin !== undefined;
    const isSecretQuestion = request.kind === "question" && request.secret === true;
    const isOriginatingWorkerOnly =
      request.kind === "child-approval" ||
      request.kind === "child-question" ||
      request.kind === "lead-approval" ||
      request.kind === "lead-question";
    const protectedKind: MobileWaitingAskProtectedKind | undefined = isSecretQuestion
      ? "secret"
      : isBrowserApproval
        ? "browser-approval"
        : isOriginatingWorkerOnly
          ? "originating-worker-only"
          : undefined;
    const label = isBrowserApproval
      ? WAITING_ASK_LABELS["browser-approval"]
      : PENDING_REQUEST_LABELS[request.kind];
    const requestId =
      request.kind === "approval"
        ? String(
            request.mode === THREAD_ROUTE.checkout
              ? request.answer.approvalId
              : request.answer.requestId,
          )
        : request.kind === "question"
          ? String(request.answer.requestId)
          : undefined;
    const reviewId =
      request.kind === "decision"
        ? String(
            request.mode === THREAD_ROUTE.checkout
              ? request.answer.operationId
              : request.answer.turnId,
          )
        : (requestId ?? request.deferralKey ?? request.requestedAt);
    return {
      kind: "listed",
      entry: listedAsk(request, {
        ...(requestId === undefined ? {} : { requestId }),
        reviewId: JSON.stringify([request.kind, reviewId]),
        askKind: request.kind,
        label,
        ...(isSecretQuestion ? {} : { text: request.text }),
        ...(request.kind === "decision" ? { decision: true } : {}),
        ...(request.kind === "decision" && request.urgent === true ? { urgent: true } : {}),
        ...(request.kind === "question" ||
        request.kind === "child-question" ||
        request.kind === "lead-question"
          ? { question: true }
          : {}),
        ...(isSecretQuestion ? { secret: true as const } : {}),
        ...(protectedKind === undefined
          ? {}
          : { protectedKind, requiresHostHandOff: true as const }),
        ...(request.kind === "decision" ? { requiresHostHandOff: true as const } : {}),
        requestedAt: request.requestedAt,
      }),
    };
  } catch {
    return fallbackListedAsk(item);
  }
}

function waitingAskItem(item: unknown): ParsedMobileWaitingAsk {
  try {
    const ask = decodeWaitingAskItem(item);
    const protectedKind: MobileWaitingAskProtectedKind | undefined =
      ask.kind === "browser-sign-in"
        ? "browser-sign-in"
        : ask.kind === "browser-approval"
          ? "browser-approval"
          : undefined;
    return {
      kind: "listed",
      entry: listedAsk(ask, {
        reviewId: JSON.stringify([ask.kind, ask.askId]),
        askKind: ask.kind,
        ...(ask.kind === "browser-sign-in" ? {} : { requestId: String(ask.askId) }),
        label: WAITING_ASK_LABELS[ask.kind],
        ...(ask.kind === "browser-sign-in" ? {} : { text: ask.text }),
        ...(ask.kind === "memory-proposal" || ask.kind === "routine-proposal"
          ? { decision: true }
          : {}),
        ...(protectedKind === undefined ? {} : { protectedKind }),
        requiresHostHandOff: true,
        requestedAt: ask.requestedAt,
      }),
    };
  } catch {
    return fallbackListedAsk(item);
  }
}

type MobileWaitingAsksReadResult =
  | {
      readonly ok: true;
      readonly complete: boolean;
      readonly byThread: ReadonlyMap<string, ReadonlyArray<MobileListedAsk>>;
    }
  | { readonly ok: false };

/**
 * Every approval, question, decision and other waiting ask the host lists for
 * this device, ordered oldest-first per thread. Each item is read on its own,
 * so one kind a newer host adds lists that thread under a generic label
 * instead of hiding every other ask the list holds.
 */
async function readMobileWaitingAsksResult(
  transport: MobileRemoteTransport,
): Promise<MobileWaitingAsksReadResult> {
  const byThread = new Map<string, MobileListedAsk[]>();
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/pending-requests",
      headers: { accept: PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE },
    });
    if (!response.ok) return { ok: false };
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) return { ok: false };
    const { requests, asks: otherAsks, truncated } = body as Readonly<Record<string, unknown>>;
    if (!Array.isArray(requests)) return { ok: false };
    if (otherAsks !== undefined && !Array.isArray(otherAsks)) return { ok: false };
    if (truncated !== undefined && typeof truncated !== "boolean") return { ok: false };
    let complete = truncated !== true;
    const listed = [
      ...requests.map(pendingRequestAsk),
      ...(Array.isArray(otherAsks) ? otherAsks.map(waitingAskItem) : []),
    ];
    for (const parsed of listed) {
      if (parsed.kind === "excluded") continue;
      if (parsed.kind === "invalid") {
        complete = false;
        continue;
      }
      const { entry } = parsed;
      const key = `${entry.mode}:${entry.threadId}`;
      const existing = byThread.get(key);
      if (existing === undefined) {
        byThread.set(key, [entry]);
      } else {
        const dup = existing.some(
          (held) =>
            (entry.ask.reviewId !== undefined && held.ask.reviewId === entry.ask.reviewId) ||
            (entry.ask.requestId !== undefined &&
              held.ask.requestId === entry.ask.requestId &&
              held.ask.askKind === entry.ask.askKind),
        );
        if (!dup) existing.push(entry);
      }
    }
    for (const entries of byThread.values()) {
      entries.sort((left, right) => {
        const diff = left.requestedAt.localeCompare(right.requestedAt);
        if (diff !== 0) return diff;
        return (left.ask.reviewId ?? left.ask.requestId ?? "").localeCompare(
          right.ask.reviewId ?? right.ask.requestId ?? "",
        );
      });
    }
    return { ok: true, complete, byThread };
  } catch {
    // An older or restricted host may not offer this read at all.
    return { ok: false };
  }
}

async function readMobileWaitingAsks(
  transport: MobileRemoteTransport,
): Promise<ReadonlyMap<string, ReadonlyArray<MobileListedAsk>>> {
  const result = await readMobileWaitingAsksResult(transport);
  return result.ok ? result.byThread : new Map();
}

/**
 * Reads all individual pending asks from `/api/pending-requests`, keyed by
 * `${mode}:${threadId}` and ordered oldest-first per thread. Throws when the
 * host read fails, is malformed, or is truncated so callers distinguish an
 * incomplete read from a confirmed empty list.
 */
export async function readMobilePendingAsks(
  transport: MobileRemoteTransport,
): Promise<ReadonlyMap<string, ReadonlyArray<MobileWaitingAsk>>> {
  const read = await readMobileWaitingAsksResult(transport);
  if (!read.ok || !read.complete) {
    throw new Error("Could not read a complete list of pending requests.");
  }
  const result = new Map<string, ReadonlyArray<MobileWaitingAsk>>();
  for (const [key, entries] of read.byThread) {
    result.set(
      key,
      entries.map((entry) => entry.ask),
    );
  }
  return result;
}

/**
 * A thread a waiting ask names that the bootstraps did not list (its mode's
 * bootstrap failed, or it changed between the reads) is still listed, from
 * the ask's own thread title, so the ask is never hidden.
 */
function askOnlyRow(
  hostId: string,
  first: MobileListedAsk,
  entries: ReadonlyArray<MobileListedAsk>,
): MobileInboxRow {
  return {
    hostId,
    mode: first.mode,
    threadId: first.threadId,
    title: first.threadTitle,
    status: "active",
    freshness: first.requestedAt,
    ...(first.projectId === undefined ? {} : { projectId: first.projectId }),
    live: "needs-input",
    waitingAsk: first.ask,
    waitingAsks: entries.map((entry) => entry.ask),
  };
}

/** What one computer said, once all of its list reads have settled. */
export interface MobileInboxHostAnswer {
  readonly hostId: string;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly failure?: MobileInboxHostFailure;
}

export interface AllHostsMobileInboxOptions {
  /** Called as each computer settles, so the list shows it before the slowest has answered. */
  readonly onHost?: (answer: MobileHostRead) => void;
  /** How long one computer may take to answer its list reads. */
  readonly readTimeoutMs?: number;
  /**
   * The computers to read through the bounded thread list: those whose session
   * acts as the host's person, or has not said. Any other is read through the
   * mode bootstraps, as is one whose host refuses the list or lacks it.
   */
  readonly threadListHosts?: ReadonlySet<string>;
}

/**
 * A sleeping computer would otherwise hold the list reads open until the
 * network gave up; past this it is out of reach, with the rows it last gave.
 */
export const MOBILE_LIST_READ_TIMEOUT_MS = 20_000;

/**
 * Transports whose host answered no thread list (an older host, or a session
 * the host does not take it from). They are read through the bootstraps for
 * the rest of the session, so an older host is not asked on every refresh.
 */
const threadListAbsent = new WeakSet<MobileRemoteTransport>();

/**
 * The waiting asks laid over the listed rows: a row with an ask needs input,
 * and an ask whose thread the list left out (archived, or its mode failed) is
 * listed from the ask itself so it is never hidden.
 */
function withWaitingAsks(
  hostId: string,
  listed: ReadonlyArray<MobileInboxRow>,
  waitingAsks: ReadonlyMap<string, ReadonlyArray<MobileListedAsk>>,
): ReadonlyArray<MobileInboxRow> {
  const unlisted = new Map(waitingAsks);
  const rows = listed.map((row) => {
    const key = `${row.mode}:${row.threadId}`;
    const entries = waitingAsks.get(key);
    const first = entries?.[0];
    if (entries === undefined || first === undefined) return row;
    unlisted.delete(key);
    return {
      ...row,
      live: "needs-input" as const,
      waitingAsk: first.ask,
      waitingAsks: entries.map((entry) => entry.ask),
    };
  });
  return [
    ...rows,
    ...[...unlisted.values()].flatMap((entries) => {
      const first = entries[0];
      return first === undefined ? [] : [askOnlyRow(hostId, first, entries)];
    }),
  ];
}

/** What one read of a computer returns: its rows, and which modes they replace. */
export interface MobileHostRead extends MobileInboxHostAnswer {
  /** The modes these rows cover; a thread-list read may be narrowed to some. */
  readonly modes: "all" | ReadonlySet<MobileInboxMode>;
  /** Settled threads the computer holds back, and where a further page resumes. */
  readonly olderSettled?: { readonly count: number; readonly before: string };
}

/**
 * Reads one computer. A session that acts as its person is read through the
 * bounded thread list and its waiting asks, in two requests; otherwise, or
 * from a host that has no thread list, through the mode bootstraps and the
 * Code board.
 */
export async function readMobileHostInbox(
  transport: MobileRemoteTransport,
  options: {
    readonly threadList: boolean;
    readonly modes?: ReadonlySet<MobileInboxMode>;
    /** The transport the session holds, when `transport` is a bounded copy of it. */
    readonly identity?: MobileRemoteTransport;
  },
): Promise<MobileHostRead> {
  const identity = options.identity?.hostId === transport.hostId ? options.identity : transport;
  if (!options.threadList) currentLists.get(identity)?.clear();
  if (options.threadList && !threadListAbsent.has(identity)) {
    try {
      const [read, waitingAsks] = await Promise.all([
        fetchMobileThreadList(transport, {
          shelf: "current",
          identity,
          ...(options.modes === undefined ? {} : { modes: options.modes }),
        }),
        readMobileWaitingAsks(transport),
      ]);
      if (read.kind === "page") {
        // A narrowed read replaces only its modes' rows, so an ask of another
        // mode must not come back as a row of its own beside the one the
        // computer's earlier read already holds.
        const modes = options.modes;
        const asks =
          modes === undefined
            ? waitingAsks
            : new Map(
                [...waitingAsks].filter(([, entries]) =>
                  entries[0] !== undefined ? modes.has(entries[0].mode) : false,
                ),
              );
        return {
          hostId: transport.hostId,
          rows: withWaitingAsks(
            transport.hostId,
            mobileRowsFromThreadList(transport.hostId, read.page),
            asks,
          ),
          modes: options.modes ?? "all",
          ...(read.page.olderSettled === undefined ? {} : { olderSettled: read.page.olderSettled }),
        };
      }
      threadListAbsent.add(identity);
    } catch (cause) {
      // A session the host no longer takes the list from falls back to the
      // bootstraps; any other failure is the host's to report.
      if (!(cause instanceof MobileInboxFailure) || cause.category !== "rejected") throw cause;
      currentLists.get(identity)?.clear();
      threadListAbsent.add(identity);
    }
  }
  const [inboxInput, waitingAsks, boardRead] = await Promise.all([
    fetchMobileInboxBootstrapRows(transport),
    readMobileWaitingAsks(transport),
    // Settled here so a board that fails after the bootstraps are in is a
    // failure to report beside the rows, not one that discards them.
    fetchMobileCodeBoard(transport).then(
      (board) => ({ board }) as const,
      (reason: unknown) => ({ reason }) as const,
    ),
  ]);
  const hostFailure = (failure: MobileInboxFailure): MobileInboxHostFailure => ({
    hostId: transport.hostId,
    category: failure.category,
    message: failure.message,
  });
  if ("board" in boardRead) {
    return {
      hostId: transport.hostId,
      rows: withWaitingAsks(
        transport.hostId,
        rowsFromMobileInboxBootstrap(inboxInput, boardRead.board),
        waitingAsks,
      ),
      modes: "all",
      ...(inboxInput.failure === undefined ? {} : { failure: hostFailure(inboxInput.failure) }),
    };
  }
  if (!(boardRead.reason instanceof MobileInboxFailure)) throw boardRead.reason;
  return {
    hostId: transport.hostId,
    rows: withWaitingAsks(transport.hostId, rowsFromMobileInboxBootstrap(inboxInput), waitingAsks),
    modes: "all",
    failure: hostFailure(boardRead.reason),
  };
}

/**
 * Client-side All Hosts fan-out. One host's failure never clears another host's
 * rows; failures are returned for honest partial-availability UI.
 */
export async function listAllHostsMobileInbox(
  transports: ReadonlyArray<MobileRemoteTransport>,
  options: AllHostsMobileInboxOptions = {},
): Promise<AllHostsMobileInbox> {
  if (transports.length === 0) return { rows: [], failures: [] };
  const readTimeoutMs = options.readTimeoutMs ?? MOBILE_LIST_READ_TIMEOUT_MS;

  const settled = await Promise.allSettled(
    transports.map(async (transport) => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            new MobileInboxFailure(
              "unavailable",
              "This computer did not answer in time, so its last threads are shown.",
            ),
          );
        }, readTimeoutMs);
      });
      const bounded: MobileRemoteTransport = {
        hostId: transport.hostId,
        authenticatedFetch: (request) =>
          transport.authenticatedFetch({ ...request, signal: request.signal ?? controller.signal }),
      };
      try {
        const answer = await Promise.race([
          readMobileHostInbox(bounded, {
            threadList: options.threadListHosts?.has(transport.hostId) === true,
            identity: transport,
          }),
          timeout,
        ]);
        options.onHost?.(answer);
        return answer;
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  const rows: MobileInboxRow[] = [];
  const failures: MobileInboxHostFailure[] = [];
  for (const [index, result] of settled.entries()) {
    const transport = transports[index];
    if (transport === undefined) continue;
    const hostId = transport.hostId;
    if (result.status === "fulfilled") {
      rows.push(...result.value.rows);
      if (result.value.failure !== undefined) failures.push(result.value.failure);
      continue;
    }
    const reason = result.reason;
    if (reason instanceof MobileInboxFailure) {
      failures.push({ hostId, category: reason.category, message: reason.message });
    } else {
      failures.push({
        hostId,
        category: "unavailable",
        message: "Could not load threads from this host.",
      });
    }
  }

  return { rows: sortMobileInboxRows(rows), failures };
}

export async function loadMobileFolderlessThread(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<FolderlessThreadView> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    headers: { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE },
    path: `/api/chat/threads/${encodeURIComponent(threadId)}`,
  });
  return decodeJson(response, decodeHostAnswer(FolderlessThreadView), "Could not load the thread.");
}

/** How many folderless turns the phone asks for per window; the host answers at most 50. */
export const MOBILE_FOLDERLESS_WINDOW_TURNS = 30;

/** What the phone holds of a text thread: a run of turns and whether earlier ones exist. */
export interface MobileFolderlessTail {
  readonly view: FolderlessThreadView;
  readonly hasEarlier: boolean;
  /** False when the host has no window read and answered the whole thread. */
  readonly windowed: boolean;
}

async function readFolderlessThreadWindow(
  transport: MobileRemoteTransport,
  threadId: string,
  before: string | undefined,
): Promise<FolderlessThreadWindow | undefined> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    headers: { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE },
    path: `/api/chat/threads/${encodeURIComponent(threadId)}/window`,
    query: `?limit=${MOBILE_FOLDERLESS_WINDOW_TURNS}${before === undefined ? "" : `&before=${encodeURIComponent(before)}`}`,
  });
  // An older host has no window route and answers its plain 404 page.
  if (response.status === 404) return undefined;
  return decodeJson(
    response,
    decodeHostAnswer(FolderlessThreadWindow),
    "Could not load the thread.",
  );
}

/**
 * Read a text thread's newest window, so a long thread opens on its latest
 * turns instead of downloading all of them. Given what the phone holds it
 * joins the window onto the earlier pages it loaded, so a re-read does not
 * drop them. `held` is asked once the window arrives, not when it is
 * requested: a page loaded while the read was in flight would otherwise be
 * dropped by a join against what the phone held before it.
 */
export async function loadMobileFolderlessTail(
  transport: MobileRemoteTransport,
  threadId: string,
  held?: () => Pick<MobileFolderlessTail, "view" | "hasEarlier"> | undefined,
): Promise<MobileFolderlessTail> {
  const window = await readFolderlessThreadWindow(transport, threadId, undefined);
  if (window === undefined) {
    return {
      view: await loadMobileFolderlessThread(transport, threadId),
      hasEarlier: false,
      windowed: false,
    };
  }
  const current = held?.();
  if (current === undefined)
    return { view: window.view, hasEarlier: window.hasEarlier, windowed: true };
  return { ...refreshFolderlessTail(current.view, current.hasEarlier, window), windowed: true };
}

/** Read the page of turns before the oldest one held and join it above them. */
export async function loadMobileEarlierFolderlessTurns(
  transport: MobileRemoteTransport,
  threadId: string,
  oldestTurnId: string,
): Promise<{ readonly page: FolderlessThreadView; readonly hasEarlier: boolean }> {
  const window = await readFolderlessThreadWindow(transport, threadId, oldestTurnId);
  if (window === undefined) {
    throw new MobileInboxFailure("unavailable", "This host cannot load earlier messages.");
  }
  return { page: window.view, hasEarlier: window.hasEarlier };
}

function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  if (line.length === 0) return NEW_THREAD_TITLE;
  if (line.length <= 72) return line;
  return `${line.slice(0, 71).trimEnd()}…`;
}

/**
 * Create a text thread on the host. Same authoritative journal/SQLite path as
 * desktop — the phone never keeps a separate thread store.
 */
export async function createMobileFolderlessThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly title: string;
  readonly threadId?: string;
}): Promise<ThreadWithoutFolder> {
  const title = input.title.trim();
  if (title.length === 0) {
    throw new MobileInboxFailure("unavailable", "Enter a thread title.");
  }
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.text,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.text.create,
      threadId: input.threadId ?? globalThis.crypto.randomUUID(),
      title,
    }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not create a thread on the host.",
    );
  }
  let result: FolderlessThreadCommandResult;
  try {
    result = decodeHostAnswer(FolderlessThreadCommandResult)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "The host returned an invalid response when creating the thread.",
    );
  }
  if (result.kind !== "thread-created") {
    throw new MobileInboxFailure(
      "unavailable",
      "The host did not confirm that the thread was created.",
    );
  }
  return result.thread;
}

/**
 * Apply a host-advertised provider/model to an existing text thread before the
 * next turn. Returns the updated thread (version bumped).
 */
export async function changeMobileFolderlessProvider(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
}): Promise<ThreadWithoutFolder> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.text,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
    }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      response.status === 409
        ? "Thread changed on the host. Refresh and try again."
        : "Could not change the model on the host.",
    );
  }
  let result: FolderlessThreadCommandResult;
  try {
    result = decodeHostAnswer(FolderlessThreadCommandResult)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "The host returned an invalid response when changing providers.",
    );
  }
  if (result.kind !== "thread-updated") {
    throw new MobileInboxFailure("unavailable", "The host did not confirm the model change.");
  }
  return result.thread;
}

/**
 * Create a text thread on the placement host and send the first user turn —
 * same host-owned data the desktop Inbox sees. Optional provider/model is
 * applied via `thread.text.changeProvider` after create (create itself uses host
 * Chat settings defaults).
 */
export async function createMobileTextThreadWithFirstTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly prompt: string;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  /** The model's declared option values; sent with the model change. */
  readonly modelOptionValues?: ProviderModelOptionValues;
  /**
   * Told as soon as the host has made the thread, before its first turn: a
   * turn that then fails to start still leaves a thread the caller can name.
   */
  readonly onCreated?: (row: MobileInboxRow) => void;
  /**
   * Uploads what the first message carries once the thread exists, since an
   * attachment is held under its thread's authority, and answers their ids.
   */
  readonly attach?: (threadId: string) => Promise<ReadonlyArray<string>>;
}): Promise<MobileInboxRow> {
  const trimmed = input.prompt.trim();
  if (trimmed.length === 0) {
    throw new MobileInboxFailure("unavailable", "Prompt text is required.");
  }
  let thread = await createMobileFolderlessThread({
    transport: input.transport,
    title: titleFromPrompt(trimmed),
  });
  input.onCreated?.(threadRow(input.transport.hostId, { mode: THREAD_ROUTE.text, thread }));
  if (
    input.providerInstanceId !== undefined &&
    input.modelId !== undefined &&
    (thread.providerInstanceId !== input.providerInstanceId ||
      thread.modelId !== input.modelId ||
      input.modelOptionValues !== undefined)
  ) {
    thread = await changeMobileFolderlessProvider({
      transport: input.transport,
      threadId: thread.id,
      expectedVersion: thread.version,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
    });
  }
  const attachmentIds = input.attach === undefined ? [] : await input.attach(String(thread.id));
  // Each upload is an event on the thread, so the version the thread was made
  // with is behind once a file has gone up, and the host refuses a turn sent
  // against it.
  const expectedVersion =
    attachmentIds.length === 0
      ? thread.version
      : (await loadMobileFolderlessThread(input.transport, thread.id)).thread.version;
  await sendMobileFolderlessTurn({
    transport: input.transport,
    threadId: thread.id,
    expectedVersion,
    prompt: trimmed,
    ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
    ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
  });
  const view = await loadMobileFolderlessThread(input.transport, thread.id);
  return threadRow(input.transport.hostId, { mode: THREAD_ROUTE.text, thread: view.thread });
}

export async function sendMobileFolderlessTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly prompt: string;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  /** Sent with the model change; an absent value leaves the thread's values as they are. */
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly attachmentIds?: ReadonlyArray<string>;
  /** Side Chat replies in this draft; the host checks each again before it sends. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  /** Explicitly starts a fresh provider session after an external tool catalog change. */
  readonly toolCatalogHandoff?: boolean;
}): Promise<void> {
  const trimmed = input.prompt.trim();
  if (trimmed.length === 0) {
    throw new MobileInboxFailure("unavailable", "Follow-up text is required.");
  }
  let expectedVersion = input.expectedVersion;
  if (input.providerInstanceId !== undefined && input.modelId !== undefined) {
    const updated = await changeMobileFolderlessProvider({
      transport: input.transport,
      threadId: input.threadId,
      expectedVersion,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
    });
    expectedVersion = updated.version;
  }
  const response = await postWithTypedClaim(
    {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: input.threadId,
      expectedVersion,
      prompt: trimmed,
      ...(input.attachmentIds === undefined || input.attachmentIds.length === 0
        ? {}
        : { attachmentIds: [...input.attachmentIds] }),
      ...(input.sideChatReturns === undefined || input.sideChatReturns.length === 0
        ? {}
        : { sideChatReturns: [...input.sideChatReturns] }),
      ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
      ...(input.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
    },
    (body) =>
      input.transport.authenticatedFetch({
        method: "POST",
        path: THREAD_COMMAND_PATH.text,
        body: serializeThreadCommand(body),
        headers: ANSWER_AT_ACCEPTANCE,
      }),
  );
  if (!response.ok) {
    const parsed = (await response.json().catch(() => undefined)) as
      | { readonly category?: unknown; readonly message?: unknown }
      | undefined;
    if (parsed?.category === "tools-changed") {
      throw new MobileInboxFailure(
        "tools-changed",
        typeof parsed.message === "string" && parsed.message.length > 0
          ? parsed.message
          : "Tools changed since this session started.",
      );
    }
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      response.status === 409
        ? "Thread changed on the host. Refresh and try again."
        : "The host rejected the follow-up.",
    );
  }
}

/**
 * Asks the host to answer once the message is in rather than once the reply
 * ends: the phone reads the reply from the thread, and a connection rarely
 * outlives a long one. A host that predates it ignores the header.
 */
const ANSWER_AT_ACCEPTANCE = { prefer: "respond-async" };

async function postFolderlessThreadCommand(input: {
  readonly transport: MobileRemoteTransport;
  readonly body: Record<string, unknown>;
  readonly headers?: Record<string, string>;
  readonly rejectedMessage: string;
}): Promise<void> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.text,
    body: serializeThreadCommand(input.body),
    ...(input.headers === undefined ? {} : { headers: input.headers }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      response.status === 409
        ? "Thread changed on the host. Refresh and try again."
        : input.rejectedMessage,
    );
  }
}

/** Interrupt an in-flight folderless attempt on the host (Stop). */
export async function interruptMobileFolderlessTurn(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly turnId: string;
  readonly attemptId: string;
}): Promise<void> {
  await postFolderlessThreadCommand({
    transport: input.transport,
    body: {
      kind: THREAD_COMMAND.text.interruptTurn,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      turnId: input.turnId,
      attemptId: input.attemptId,
    },
    rejectedMessage: "Could not stop the turn on the host.",
  });
}

/** Retry a failed or interrupted folderless attempt on the host. */
export async function retryMobileFolderlessTurn(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly turnId: string;
  readonly attemptId: string;
}): Promise<void> {
  await postFolderlessThreadCommand({
    transport: input.transport,
    body: {
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      turnId: input.turnId,
      attemptId: input.attemptId,
    },
    headers: ANSWER_AT_ACCEPTANCE,
    rejectedMessage: "Could not retry the turn on the host.",
  });
}

/**
 * Subscribe to host Chat event NDJSON, the frames that arrived together at
 * once. Callers grow their view from each frame with `applyFolderlessAttemptFrame`
 * and read the window again when it cannot.
 */
export async function* subscribeMobileFolderlessThreadEvents(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly afterSequence: number;
  readonly signal: AbortSignal;
}): AsyncGenerator<ReadonlyArray<FolderlessThreadEventFrame>> {
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    headers: { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE },
    path: `/api/chat/threads/${encodeURIComponent(input.threadId)}/events`,
    // Each streamed delta arrives as the text it appended, with its body and
    // the one tool step it changed, so the held view grows in place instead of
    // taking a full attempt (and a thread read) per frame.
    query: `?afterSequence=${encodeURIComponent(String(input.afterSequence))}&appended=1&contents=1&toolSteps=1`,
    signal: input.signal,
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not subscribe to thread updates on the host.",
    );
  }
  try {
    yield* iterateFolderlessThreadEventNdjsonBatches(
      response,
      input.threadId as ThreadId,
      input.afterSequence,
      input.signal,
    );
  } catch (error) {
    if (error instanceof FolderlessThreadNdjsonFailure) {
      throw new MobileInboxFailure("unavailable", error.message);
    }
    throw error;
  }
}

export async function completeMobileThreadWorkItem(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly itemId: string;
}): Promise<void> {
  await postFolderlessThreadCommand({
    transport: input.transport,
    body: {
      kind: THREAD_COMMAND.text.completeWorkItem,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      itemId: input.itemId,
    },
    rejectedMessage: "Could not complete the work item on the host.",
  });
}

export async function cancelMobileThreadWorkItem(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly itemId: string;
}): Promise<void> {
  await postFolderlessThreadCommand({
    transport: input.transport,
    body: {
      kind: THREAD_COMMAND.text.cancelWorkItem,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      itemId: input.itemId,
    },
    rejectedMessage: "Could not cancel the work item on the host.",
  });
}

export async function completeMobileFolderlessFollowUp(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly acknowledgedThroughSequence: number;
}): Promise<void> {
  await postFolderlessThreadCommand({
    transport: input.transport,
    body: {
      kind: THREAD_COMMAND.text.completeFollowUp,
      threadId: input.threadId,
      expectedVersion: input.expectedVersion,
      acknowledgedThroughSequence: input.acknowledgedThroughSequence,
    },
    rejectedMessage: "Could not complete the follow-up on the host.",
  });
}
