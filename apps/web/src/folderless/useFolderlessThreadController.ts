import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { ThreadRestOutcome } from "../app/threadRestRowActions";
import type { ThreadUsageLimited, AggregateVersion } from "@octant/contracts";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import {
  FolderlessThreadClientFailure,
  createFolderlessThreadClient,
  type FolderlessAttachmentDiscard,
  type FolderlessAttachmentUpload,
  type FolderlessThreadClient,
  type FolderlessRouteCommand,
} from "@octant/client-runtime/folderless-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  FolderlessThreadBootstrap,
  FolderlessAttachmentId,
  FolderlessThreadCommand,
  FolderlessThreadCommandResult,
  FolderlessThreadEventFrame,
  FolderlessNavigationRow,
  FolderlessSubmissionId,
  ThreadWithoutFolder,
  FolderlessThreadView,
  FolderlessThreadWindow,
  FolderlessTurnId,
} from "@octant/contracts/folderless-threads";
import {
  decodeFolderlessSubmissionId,
  MAX_FOLDERLESS_NAVIGATION_THREADS,
} from "@octant/contracts/folderless-threads";
import type { SideChatDraftReturnReference } from "@octant/contracts";
import { decodeUtcTimestamp } from "@octant/contracts";
import type { CanvasContextSelection } from "@octant/contracts/canvasContext";
import type { PreviewContextSelection } from "@octant/contracts/previews";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import type { MentionableThreadId } from "@octant/contracts";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { samePollingData } from "../polling/samePollingData";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { useComposerThreadDraft } from "../composer/useComposerThreadDraft";
import { applyFolderlessAttemptFrame } from "@octant/client-runtime/folderless-thread-stream-frames";
import {
  appendFolderlessPage,
  FOLDERLESS_WINDOW_PAGE_TURNS,
  holdsTurn,
  joinDetachedRange,
  prependFolderlessPage,
  refreshFolderlessTail,
  wholeThreadWindowState,
  type FolderlessTranscriptWindowState,
} from "./folderlessTranscriptWindow";
import type { ComposerThreadDraftStore } from "../composer/composerThreadDraftStore";
import { failureMessage } from "../lib/failureMessage";
import { waitForReconnect } from "../lib/waitForReconnect";
import { replyBeatDelay } from "../transcript/replyBeat";
import {
  buildFolderlessThreadNavigation,
  sameLiveTurn,
  type ThreadNavigationItem,
  type LiveTurnFacts,
} from "../shell/navigationModel";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  createReadCursorStore,
  readThrough,
  type ReadCursorStore,
} from "../threads/readCursorStore";
import { hostReadStates, readStateOf, type ThreadReadSync } from "../threads/threadReadSync";
import {
  reopenMayMarkSettleUndo,
  threadActivityTime,
} from "@octant/domain/thread-completion-policy";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";

/** Told why a command failed; `status` is absent when the host gave no readable answer. */
export type FolderlessThreadFailureListener = (
  category: FolderlessThreadClientFailure["category"],
  status: number | undefined,
) => void;

export type FolderlessThreadControllerStatus =
  | "loading"
  | "ready"
  | "disconnected"
  | "conflict-reload";

/** What completing, reopening, snoozing, or waking a thread answered. */
export type FolderlessThreadRestOutcome = ThreadRestOutcome;

/**
 * The longest a dropped stream waits before trying the host again. Long enough
 * that a machine asleep for hours is not asking every quarter second, short
 * enough that waking it up catches the thread back up while the user is still
 * looking at it.
 */
const MAX_RECONNECT_DELAY_MS = 10_000;

/** The first wait after a failed catch-up, before the delay starts doubling. */
const MIN_RECONNECT_BACKOFF_MS = 100;
const THREAD_SERVICE_UNAVAILABLE = "The thread service is unavailable.";
const TOOLS_OFF_REFUSAL = "This action is unavailable with Tools off.";
const MAX_RECENT_FOLDERLESS_THREADS = 8;

interface CachedFolderlessThread {
  readonly view: FolderlessThreadView;
  readonly windowState: FolderlessTranscriptWindowState | undefined;
}

const recentFolderlessThreadsByClient = new WeakMap<
  FolderlessThreadClient,
  Map<string, CachedFolderlessThread>
>();

// Creation runs in the window controller. The thread tab has its own
// controller and must recognize the same submission if the answer is lost.
type PendingTextTurns = Map<
  ThreadId,
  { readonly revision: number; readonly submissionId: FolderlessSubmissionId }
>;
const pendingTextTurnsByClient = new WeakMap<FolderlessThreadClient, PendingTextTurns>();
function pendingTextTurns(client: FolderlessThreadClient): PendingTextTurns {
  const existing = pendingTextTurnsByClient.get(client);
  if (existing) return existing;
  const turns: PendingTextTurns = new Map();
  pendingTextTurnsByClient.set(client, turns);
  return turns;
}

function readRecentThreadWithoutFolder(
  client: FolderlessThreadClient,
  threadId: string,
): CachedFolderlessThread | undefined {
  const bucket = recentFolderlessThreadsByClient.get(client);
  const entry = bucket?.get(threadId);
  if (bucket !== undefined && entry !== undefined) {
    bucket.delete(threadId);
    bucket.set(threadId, entry);
  }
  return entry;
}

/** Whether `frame` gave its reply the first text `view` now holds for it. */
function startsReply(view: FolderlessThreadView, frame: FolderlessThreadEventFrame): boolean {
  const event = frame.event;
  // The queued-to-streaming transition carries the first reference on the
  // whole attempt. A reply already streaming can start with an append.
  if (event.kind === "attempt-updated") {
    return event.attempt.outcome === "streaming" && event.attempt.responseRefs.length === 1;
  }
  return (
    event.kind === "attempt-response-appended" &&
    view.turns
      .find((turn) => String(turn.id) === String(event.turnId))
      ?.attempts.find((attempt) => String(attempt.id) === String(event.attemptId))?.responseRefs
      .length === 1
  );
}

function rememberRecentFolderlessThread(
  client: FolderlessThreadClient,
  view: FolderlessThreadView,
  windowState: FolderlessTranscriptWindowState | undefined,
): void {
  let bucket = recentFolderlessThreadsByClient.get(client);
  if (bucket === undefined) {
    bucket = new Map();
    recentFolderlessThreadsByClient.set(client, bucket);
  }
  const key = String(view.thread.id);
  bucket.delete(key);
  bucket.set(key, { view, windowState });
  while (bucket.size > MAX_RECENT_FOLDERLESS_THREADS) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

function forgetRecentFolderlessThread(client: FolderlessThreadClient, threadId: string): void {
  recentFolderlessThreadsByClient.get(client)?.delete(threadId);
}

/**
 * A stable identifier for one extension/skill selection. `ExtensionSelection`
 * has no single id field the way attachments and canvas/preview selections
 * do, so the fields that distinguish one selection from another are encoded
 * explicitly.
 */
function extensionSelectionKey(selection: ExtensionSelection): unknown {
  const origin = [selection.origin.kind, String(selection.origin.reference)];
  if (selection.kind === "skill") {
    return [
      "skill",
      String(selection.skillId),
      selection.packageVersion === undefined ? null : String(selection.packageVersion),
      String(selection.packageDigest),
      String(selection.catalogEpoch),
      origin,
    ];
  }
  return [
    "plugin",
    String(selection.extensionId),
    String(selection.packageId),
    selection.componentId === undefined ? null : String(selection.componentId),
    String(selection.packageVersion),
    String(selection.packageDigest),
    String(selection.catalogEpoch),
    origin,
  ];
}

/**
 * The identity a retry must match to be treated as "the same submission" by
 * the server's submissionId reconciliation. Keying off thread + text alone
 * let a retry that changed attachments, selections, extensions, or mentions
 * reuse the prior submissionId; the server then matched by submissionId plus
 * body text and handed back the original turn, silently discarding whatever
 * about the resend had actually changed. JSON-encoding the whole tuple, rather
 * than joining strings, keeps adjacent fields from bleeding into each other.
 */
function submissionIntentKey(
  threadId: string,
  prompt: string,
  attachmentIds: ReadonlyArray<FolderlessAttachmentId>,
  previewSelections: ReadonlyArray<PreviewContextSelection>,
  canvasSelections: ReadonlyArray<CanvasContextSelection>,
  extensionSelections: ReadonlyArray<ExtensionSelection>,
  threadMentionIds: ReadonlyArray<MentionableThreadId>,
  sideChatReturns: ReadonlyArray<SideChatDraftReturnReference>,
): string {
  return JSON.stringify([
    threadId,
    prompt,
    attachmentIds.map((id) => String(id)),
    previewSelections.map((selection) => String(selection.id)),
    canvasSelections.map((selection) => String(selection.id)),
    extensionSelections.map(extensionSelectionKey),
    threadMentionIds.map((id) => String(id)),
    sideChatReturns,
  ]);
}

type FolderlessThreadNavigationRows = ReadonlyArray<FolderlessNavigationRow>;

export interface FolderlessThreadControllerOptions {
  readonly activeThreadId?: ThreadId;
  readonly client?: FolderlessThreadClient;
  /** The shell follows navigation even before a surface needs full Chat details. */
  readonly navigationOnly?: boolean;
  readonly navigationRefreshMs?: number;
  readonly changeRevision?: number;
  readonly reconnectDelayMs?: number;
  readonly readCursorStore?: FolderlessThreadReadCursorStore;
  /** Where the host's read state is observed; absent, this device's own cursors decide. */
  readonly readSync?: ThreadReadSync;
  readonly draftStore?: ComposerThreadDraftStore;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

/** Chat keeps its own record, so Code's cursors never read as Chat's. */
const FOLDERLESS_READ_CURSOR_STORAGE_KEY = "octant.chat.readCursors.v2";
const FOLDERLESS_LEGACY_READ_CURSOR_STORAGE_KEY = "octant.chat.readCursors.v1";

/**
 * Chat's read cursors. The store itself is shared with Code — unread is the
 * same idea in both modes — and survives a relaunch, so a thread the user read
 * yesterday does not come back unread today.
 */
export type FolderlessThreadReadCursorStore = ReadCursorStore<ThreadId>;

export function createFolderlessThreadReadCursorStore(
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined,
  readSync?: ThreadReadSync,
): FolderlessThreadReadCursorStore {
  return createReadCursorStore<ThreadId>({
    storageKey: FOLDERLESS_READ_CURSOR_STORAGE_KEY,
    legacyStorageKey: FOLDERLESS_LEGACY_READ_CURSOR_STORAGE_KEY,
    ...(storage === undefined ? {} : { storage }),
    ...(readSync === undefined ? {} : { sync: readSync.forMode(THREAD_ROUTE.text) }),
  });
}

/** Clients that already answered 404 for the window route; asked once per client. */
const clientsWithoutFolderlessThreadWindow = new WeakSet<FolderlessThreadClient>();

/** A read of the newest turns: a window, or the whole thread from a host without one. */
type FolderlessTailRead =
  | { readonly kind: "window"; readonly window: FolderlessThreadWindow }
  | { readonly kind: "whole"; readonly view: FolderlessThreadView };

/**
 * The view on screen with each turn's steered messages taken from an older
 * read: the reply stream carries everything else about a turn but not those.
 */
function withSteeredMessagesFrom(
  shown: FolderlessThreadView,
  read: FolderlessThreadView,
): FolderlessThreadView {
  const steeredByTurn = new Map(
    read.turns.flatMap((turn) =>
      turn.steeredMessages === undefined ? [] : [[String(turn.id), turn.steeredMessages] as const],
    ),
  );
  let changed = false;
  const turns = shown.turns.map((turn) => {
    const steered = steeredByTurn.get(String(turn.id));
    if (steered === undefined || steered.length <= (turn.steeredMessages?.length ?? 0)) return turn;
    changed = true;
    return { ...turn, steeredMessages: steered };
  });
  return changed ? { ...shown, turns } : shown;
}

async function readFolderlessTail(
  client: FolderlessThreadClient,
  threadId: ThreadId,
): Promise<FolderlessTailRead> {
  // A test double or an older client may not carry the window read at all.
  if (
    typeof client.threadWindow === "function" &&
    !clientsWithoutFolderlessThreadWindow.has(client)
  ) {
    try {
      return {
        kind: "window",
        window: await client.threadWindow(threadId, { limit: FOLDERLESS_WINDOW_PAGE_TURNS }),
      };
    } catch (error) {
      if (!(error instanceof FolderlessThreadClientFailure && error.status === 404)) throw error;
      clientsWithoutFolderlessThreadWindow.add(client);
    }
  }
  return { kind: "whole", view: await client.thread(threadId) };
}

function sameSnooze(
  left: ThreadWithoutFolder["snooze"] | undefined,
  right: ThreadWithoutFolder["snooze"] | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.until === right.until && left.at === right.at && left.duringTurn === right.duringTurn;
}

export function useFolderlessThreadController(options: FolderlessThreadControllerOptions) {
  const localWindow = options.windowCapability !== undefined;
  const navigationRefreshMs = options.navigationRefreshMs ?? 1_000;
  const reconnectDelayMs = options.reconnectDelayMs ?? 250;
  const client = useMemo(
    () =>
      options.client ??
      createFolderlessThreadClient({
        baseUrl: required(options.serverUrl),
        fetch: globalThis.fetch,
        windowCapability: required(options.windowCapability),
      }),
    [options.client, options.serverUrl, options.windowCapability],
  );
  const readCursorStore = useMemo(
    () => options.readCursorStore ?? createFolderlessThreadReadCursorStore(),
    [options.readCursorStore],
  );
  const [status, setStatus] = useState<FolderlessThreadControllerStatus>("loading");
  const [bootstrap, setBootstrap] = useState<FolderlessThreadBootstrap | undefined>(undefined);
  const [sidebarThreads, setSidebarThreads] = useState<FolderlessThreadNavigationRows>();
  const shellNavigation = options.navigationOnly !== undefined;
  const navigationOnly = options.navigationOnly === true && options.activeThreadId === undefined;
  const needsBootstrap =
    !navigationOnly || sidebarThreads?.length === MAX_FOLDERLESS_NAVIGATION_THREADS;
  // A settings write carries the version it expects, and callers build that
  // command from a render. Two of them started before the first returns would
  // both claim the same version, and the server would reject the second — so
  // which one survived would be whichever arrived first, not the last choice
  // the user made. Settings writes queue, and each reads the version here as
  // it goes out. Updated wherever settings arrive, not during render, so a
  // queued write sees the previous one's result without waiting for React.
  const settingsVersion = useRef<FolderlessThreadBootstrap["settings"]["version"] | undefined>(
    undefined,
  );
  const settingsQueue = useRef<Promise<unknown>>(Promise.resolve());
  // A conflict means another window wrote these settings and the host reloaded
  // them. An update command carries the whole record, so a queued write
  // composed before that reload would be accepted at the new version and put
  // this window's stale research, endpoint, and personality values back over
  // the other window's. Queued writes check this and stand down instead.
  const settingsConflicts = useRef(0);
  const [activeView, setActiveView] = useState<FolderlessThreadView | undefined>(undefined);
  // The stream loop grows the view from consecutive frames faster than React
  // re-renders, so it reads the latest view here rather than from state: two
  // frames applied to the same rendered view would lose the first one's text.
  const activeViewRef = useRef<FolderlessThreadView | undefined>(undefined);
  // `activeView` holds the newest turns; this says what else is loaded or
  // offered. The ref serves async page reads the way `activeViewRef` does.
  const [transcriptWindow, setTranscriptWindow] = useState<
    FolderlessTranscriptWindowState | undefined
  >(undefined);
  const transcriptWindowRef = useRef<FolderlessTranscriptWindowState | undefined>(undefined);
  // Set when the open thread changes: the next newest read replaces what is
  // loaded, so leaving a thread releases its earlier pages.
  const releaseLoadedPages = useRef(true);
  // Counts jump requests, so a page read for an earlier jump that answers
  // after a later one cannot replace the later jump's range.
  const revealGeneration = useRef(0);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [toolCatalogHandoffRequired, setToolCatalogHandoffRequired] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | undefined>(undefined);
  const composerDraft = useComposerThreadDraft({
    mode: THREAD_ROUTE.text,
    threadId: options.activeThreadId === undefined ? undefined : String(options.activeThreadId),
    ...(options.draftStore === undefined ? {} : { store: options.draftStore }),
  });
  const pendingDraft = composerDraft.text;
  const readCursors = useSyncExternalStore(
    readCursorStore.subscribe,
    readCursorStore.getSnapshot,
    readCursorStore.getSnapshot,
  );
  const readBaseline = useSyncExternalStore(
    readCursorStore.subscribe,
    readCursorStore.getBaseline,
    readCursorStore.getBaseline,
  );
  const markedUnreadThreads = useSyncExternalStore(
    readCursorStore.subscribe,
    readCursorStore.getMarkedUnread,
    readCursorStore.getMarkedUnread,
  );
  const [followUpByThread, setFollowUpByThread] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [executingByThread, setExecutingByThread] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  // What each thread parked on the person is asked; a thread not parked has no entry.
  const [awaitingKindByThread, setAwaitingKindByThread] = useState<
    ReadonlyMap<string, "approval" | "user-input">
  >(new Map());
  const [limitedByThread, setLimitedByThread] = useState<ReadonlyMap<string, ThreadUsageLimited>>(
    () => new Map(),
  );
  // Threads whose latest turn failed, as the host reports it.
  const [failedThreads, setFailedThreads] = useState<ReadonlySet<string>>(() => new Set());
  const [stopIdByThread, setStopIdByThread] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [liveTurnByThread, setLiveTurnByThread] = useState<ReadonlyMap<string, LiveTurnFacts>>(
    new Map(),
  );
  const [subagentsByThread, setSubagentsByThread] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [sequenceByThread, setSequenceByThread] = useState<ReadonlyMap<string, number>>(new Map());
  // When each thread last moved, which is what its row is ordered and aged by:
  // a pin, a rename or a snooze stamps the update time and leaves this alone.
  const [updatedAtByThread, setUpdatedAtByThread] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const mounted = useRef(true);
  const activeThreadIdRef = useRef(options.activeThreadId);
  const bootstrapGeneration = useRef(0);
  const requestNavigation = useRef<(() => void) | undefined>(undefined);
  const threadGeneration = useRef(0);
  const replyBeatTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const replyBeatPending = useRef(false);
  const lastReplyCommit = useRef<number | undefined>(undefined);
  const streamAbort = useRef<AbortController | undefined>(undefined);
  const streamOpenRef = useRef(false);
  const pendingSubmissionIds = useRef(new Map<string, FolderlessSubmissionId>());
  const pendingToolsOff = pendingTextTurns(client);
  const bootstrapped = useRef(false);
  const composerDraftRef = useRef(composerDraft);
  // Why a ref and not the error line: `execute` deliberately says nothing on
  // screen about a command aimed at a thread that is not open, and reloads a
  // stale one without a word. Both are still refusals the caller may need to
  // report, so the reason is kept here where recording it disturbs nothing.
  const lastExecuteError = useRef<string | undefined>(undefined);
  composerDraftRef.current = composerDraft;
  const knownDraftThreads = useRef<ReadonlySet<string> | undefined>(undefined);

  const reconcileDrafts = useCallback((threadIds: ReadonlyArray<string>) => {
    if (knownDraftThreads.current === undefined) {
      composerDraftRef.current.dropUnknown(threadIds);
    } else {
      for (const threadId of knownDraftThreads.current) {
        if (!threadIds.includes(threadId)) composerDraftRef.current.purge(threadId);
      }
    }
    knownDraftThreads.current = new Set(threadIds);
  }, []);

  const updatePendingDraft = useCallback((value: string, caretIndex?: number) => {
    if (caretIndex === undefined) composerDraftRef.current.setDraft(value);
    else composerDraftRef.current.setDraft(value, caretIndex);
  }, []);

  const setPendingDraftCaret = useCallback((caretIndex: number) => {
    composerDraftRef.current.setCaret(caretIndex);
  }, []);

  const reportError = useCallback((message: string) => {
    setErrorMessage(message);
  }, []);

  const recordSequence = useCallback((threadId: ThreadId, sequence: number) => {
    const key = String(threadId);
    setSequenceByThread((current) => {
      const previous = current.get(key) ?? 0;
      if (current.has(key) && sequence <= previous) return current;
      const next = new Map(current);
      next.set(key, sequence);
      return next;
    });
  }, []);

  const recordFollowUp = useCallback((threadId: ThreadId, open: boolean) => {
    const key = String(threadId);
    setFollowUpByThread((current) => {
      if (current.has(key) && current.get(key) === open) return current;
      const next = new Map(current);
      next.set(key, open);
      return next;
    });
  }, []);

  const recordUpdatedAt = useCallback((threadId: ThreadId, updatedAt: string) => {
    const key = String(threadId);
    setUpdatedAtByThread((current) => {
      if (current.get(key) === updatedAt) return current;
      const next = new Map(current);
      next.set(key, updatedAt);
      return next;
    });
  }, []);

  const [hostReadByThread, setHostReadByThread] = useState<ReadonlyMap<string, ThreadReadState>>(
    () => new Map(),
  );
  const readSync = options.readSync;
  // A host that shares its person's read state sends it on every row; one that
  // does not leaves this device's own cursors in charge.
  const applyHostRead = useCallback(
    (threads: FolderlessThreadNavigationRows) => {
      if (threads.length === 0) return;
      readSync?.observe(threads.some((thread) => thread.readThrough !== undefined));
      const reported = hostReadStates(
        threads.map((thread) => ({
          threadId: String(thread.id),
          readThrough: thread.readThrough,
          markedUnread: thread.markedUnread,
        })),
      );
      // A Mark unread on the host, from this person's other windows or
      // devices, is cleared by the next read of the thread here, even when
      // this window had already sent that position.
      for (const [threadId, state] of reported) {
        if (state.markedUnread) readCursorStore.hostMarkedUnread(threadId);
      }
      setHostReadByThread((current) =>
        reported.size === 0 && current.size === 0 ? current : new Map([...current, ...reported]),
      );
    },
    [readCursorStore, readSync],
  );
  const applyNavigation = useCallback((threads: FolderlessThreadNavigationRows, fresh: boolean) => {
    setSequenceByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        if (!current.has(key) || thread.lastSequence > (current.get(key) ?? 0)) {
          next.set(key, thread.lastSequence);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setFollowUpByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        if (current.get(key) !== thread.followUpOpen) {
          next.set(key, thread.followUpOpen);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setExecutingByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        if (current.get(key) !== thread.executing) {
          next.set(key, thread.executing);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setAwaitingKindByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        // An older host reports only the agent's own approval, with no kind.
        const awaiting =
          thread.awaitingInput === true ? (thread.awaitingKind ?? "approval") : undefined;
        if (current.get(key) === awaiting) continue;
        if (awaiting === undefined) next.delete(key);
        else next.set(key, awaiting);
        changed = true;
      }
      return changed ? next : current;
    });
    setLimitedByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const limited = thread.limited;
        const previous = current.get(key);
        if (
          previous?.resetsAt === limited?.resetsAt &&
          current.has(key) === (limited !== undefined)
        )
          continue;
        if (limited === undefined) next.delete(key);
        else next.set(key, limited);
        changed = true;
      }
      return changed ? next : current;
    });
    setFailedThreads((current) => {
      let changed = false;
      const next = new Set(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const failed = thread.latestTurnFailed === true;
        if (current.has(key) === failed) continue;
        if (failed) next.add(key);
        else next.delete(key);
        changed = true;
      }
      return changed ? next : current;
    });
    setStopIdByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const stopId =
          thread.stoppedAttemptId === undefined ? undefined : String(thread.stoppedAttemptId);
        if (current.get(key) === stopId) continue;
        if (stopId === undefined) next.delete(key);
        else next.set(key, stopId);
        changed = true;
      }
      return changed ? next : current;
    });
    setLiveTurnByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const live =
          thread.turnStartedAt === undefined
            ? undefined
            : {
                turnStartedAt: thread.turnStartedAt,
                ...(thread.liveStep === undefined ? {} : { liveStep: thread.liveStep }),
              };
        if (sameLiveTurn(current.get(key), live)) continue;
        if (live === undefined) next.delete(key);
        else next.set(key, live);
        changed = true;
      }
      return changed ? next : current;
    });
    setSubagentsByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const count = thread.runningSubagentCount;
        if (current.get(key) === count) continue;
        if (count === undefined || count <= 0) next.delete(key);
        else next.set(key, count);
        changed = true;
      }
      return changed ? next : current;
    });
    // A bootstrap requested after this read owns the row fields. Its answer
    // omits the live activity above, which still comes from navigation.
    if (!fresh) return;
    setUpdatedAtByThread((current) => {
      let changed = false;
      const next = new Map(current);
      for (const thread of threads) {
        const key = String(thread.id);
        const movedAt = threadActivityTime(thread);
        if (current.get(key) !== movedAt) {
          next.set(key, movedAt);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    // A thread's rest can change without this window asking for it — a
    // message sent from another window reopens it, a wake command lands
    // elsewhere — so the navigation read is what keeps the bootstrap rows
    // honest about it, the way it already does for their activity. Its pin
    // travels the same way: a settle drops it, and another window may set it.
    setBootstrap((current) => {
      if (current === undefined) return current;
      const byId = new Map(threads.map((thread) => [String(thread.id), thread] as const));
      let changed = false;
      const nextThreads = current.threads.map((thread) => {
        const reported = byId.get(String(thread.id));
        if (reported === undefined) return thread;
        if (
          thread.completedAt === reported.completedAt &&
          sameSnooze(thread.snooze, reported.snooze) &&
          (thread.pinned === true) === (reported.pinned === true)
        ) {
          return thread;
        }
        changed = true;
        const { completedAt: _completedAt, snooze: _snooze, pinned: _pinned, ...rest } = thread;
        return {
          ...rest,
          ...(reported.completedAt === undefined ? {} : { completedAt: reported.completedAt }),
          ...(reported.snooze === undefined ? {} : { snooze: reported.snooze }),
          ...(reported.pinned === true ? { pinned: true } : {}),
        };
      });
      return changed ? { ...current, threads: nextThreads } : current;
    });
  }, []);

  const cancelReplyBeat = useCallback(() => {
    if (replyBeatTimer.current !== undefined) {
      clearTimeout(replyBeatTimer.current);
      replyBeatTimer.current = undefined;
    }
    replyBeatPending.current = false;
  }, []);

  const flushReplyBeat = useCallback(
    (request: number) => {
      if (request !== threadGeneration.current || !replyBeatPending.current) return;
      cancelReplyBeat();
      const view = activeViewRef.current;
      if (!mounted.current || view === undefined) {
        return;
      }
      recordSequence(view.thread.id, view.lastSequence);
      lastReplyCommit.current = performance.now();
      setActiveView(view);
      readCursorStore.markDeferred(view.thread.id, view.lastSequence);
    },
    [cancelReplyBeat, readCursorStore, recordSequence],
  );

  const scheduleReplyBeat = useCallback(
    (request: number, now: boolean) => {
      replyBeatPending.current = true;
      if (now) {
        flushReplyBeat(request);
        return;
      }
      if (replyBeatTimer.current !== undefined) return;
      replyBeatTimer.current = setTimeout(() => {
        replyBeatTimer.current = undefined;
        flushReplyBeat(request);
      }, replyBeatDelay(lastReplyCommit.current));
    },
    [flushReplyBeat],
  );

  const acceptToolsOffDraft = useCallback(
    (threadId: ThreadId, id: FolderlessSubmissionId) => {
      const pending = pendingToolsOff.get(threadId);
      if (pending?.submissionId !== id) return;
      pendingToolsOff.delete(threadId);
      const draft = composerDraftRef.current;
      if (draft.revisionFor(threadId) === pending.revision) draft.clearFor(threadId);
    },
    [pendingToolsOff],
  );

  const applyAuthoritativeView = useCallback(
    (view: FolderlessThreadView, markRead: boolean) => {
      cancelReplyBeat();
      recordSequence(view.thread.id, view.lastSequence);
      recordFollowUp(view.thread.id, view.followUp?.state === "open");
      recordUpdatedAt(view.thread.id, threadActivityTime(view.thread));
      activeViewRef.current = view;
      // The journal can confirm a send whose HTTP answer never arrived.
      const pending = pendingToolsOff.get(view.thread.id);
      if (pending && view.turns.some((turn) => turn.submissionId === pending.submissionId)) {
        acceptToolsOffDraft(view.thread.id, pending.submissionId);
      }
      rememberRecentFolderlessThread(client, view, transcriptWindowRef.current);
      setActiveView(view);
      if (markRead) readCursorStore.markDeferred(view.thread.id, view.lastSequence);
    },
    [
      acceptToolsOffDraft,
      pendingToolsOff,
      cancelReplyBeat,
      client,
      readCursorStore,
      recordFollowUp,
      recordSequence,
      recordUpdatedAt,
    ],
  );

  const applyWindowState = useCallback(
    (next: FolderlessTranscriptWindowState | undefined) => {
      transcriptWindowRef.current = next;
      const currentView = activeViewRef.current;
      if (
        currentView !== undefined &&
        (next === undefined || next.threadKey === String(currentView.thread.id))
      ) {
        rememberRecentFolderlessThread(client, currentView, next);
      }
      setTranscriptWindow(next);
    },
    [client],
  );

  /**
   * Publish a new run of newest turns. A detached range that now shares a
   * turn with it joins it, so the client never holds two runs that touch.
   */
  const applyTail = useCallback(
    (view: FolderlessThreadView, state: FolderlessTranscriptWindowState, markRead: boolean) => {
      let tail = view;
      let next = state;
      if (next.detached !== undefined) {
        const joined = joinDetachedRange(tail, next.hasEarlier, next.detached);
        if (joined !== undefined) {
          const { detached: _joined, ...rest } = next;
          tail = joined.view;
          next = { ...rest, hasEarlier: joined.hasEarlier };
        }
      }
      applyAuthoritativeView(tail, markRead);
      applyWindowState({ ...next, offerEarlier: next.offerEarlier || next.hasEarlier });
    },
    [applyAuthoritativeView, applyWindowState],
  );

  /**
   * Read the newest turns of the open thread and join them onto what is
   * loaded. Every read that refreshes the thread on screen goes through here,
   * so a reconnect, a frame the view cannot apply, or a command's answer
   * keeps the earlier pages the reader loaded while the two runs still touch.
   */
  const applyTailRead = useCallback(
    (threadId: ThreadId, read: FolderlessTailRead): FolderlessThreadView | undefined => {
      const threadKey = String(threadId);
      if (read.kind === "whole") {
        applyAuthoritativeView(read.view, true);
        applyWindowState(wholeThreadWindowState(read.view));
        releaseLoadedPages.current = false;
        return read.view;
      }
      const current = activeViewRef.current;
      const state = transcriptWindowRef.current;
      const release = releaseLoadedPages.current;
      releaseLoadedPages.current = false;
      const newest = read.window;
      if (
        release ||
        current === undefined ||
        state === undefined ||
        !state.windowed ||
        state.threadKey !== threadKey ||
        String(current.thread.id) !== threadKey
      ) {
        applyTail(
          newest.view,
          {
            threadKey,
            windowed: true,
            hasEarlier: newest.hasEarlier,
            offerEarlier: newest.hasEarlier,
            supersededTurnCount: newest.supersededTurnCount,
            earlier: "idle",
            shownRun: (state?.shownRun ?? 0) + 1,
          },
          true,
        );
        return activeViewRef.current;
      }
      const refreshed = refreshFolderlessTail(current, state.hasEarlier, newest);
      // An edit since the detached run was last known whole may have
      // superseded part of it, so it is let go and the newest turns show. The
      // run's own record decides: page reads update the shared count too, so
      // comparing against that could miss an edit inside the run.
      const { detached, ...rest } = state;
      const keepDetached =
        detached !== undefined && newest.supersededTurnCount === detached.verifiedAtSupersededCount;
      applyTail(
        refreshed.view,
        {
          ...rest,
          hasEarlier: refreshed.hasEarlier,
          supersededTurnCount: newest.supersededTurnCount,
          ...(keepDetached ? { detached } : {}),
          shownRun: detached !== undefined && !keepDetached ? state.shownRun + 1 : state.shownRun,
        },
        true,
      );
      return activeViewRef.current;
    },
    [applyAuthoritativeView, applyTail, applyWindowState],
  );

  const refreshTail = useCallback(
    async (
      threadId: ThreadId,
      isCurrent: () => boolean,
    ): Promise<FolderlessThreadView | undefined> => {
      const read = await readFolderlessTail(client, threadId);
      if (!isCurrent()) return undefined;
      return applyTailRead(threadId, read);
    },
    [applyTailRead, client],
  );

  /**
   * Record a thread as read at the newest sequence this window has heard of,
   * and spend any explicit unread mark, because the user asked — the row
   * menu's "Mark as read". The activation and stream marks stay tied to a
   * rendered view; this one is itself the user's gesture, so the freshest
   * summary this window holds is what they are declaring seen.
   */
  const markThreadRead = useCallback(
    (threadId: ThreadId) => {
      readCursorStore.mark(threadId, sequenceByThread.get(String(threadId)) ?? 0);
    },
    [readCursorStore, sequenceByThread],
  );

  const loadBootstrap = useCallback(async () => {
    const request = ++bootstrapGeneration.current;
    if (!bootstrapped.current) setStatus("loading");
    setErrorMessage(undefined);
    setToolCatalogHandoffRequired(false);
    try {
      const next = await client.bootstrap();
      if (!mounted.current || request !== bootstrapGeneration.current) return false;
      bootstrapped.current = true;
      settingsVersion.current = next.settings.version;
      setBootstrap(next);
      setSidebarThreads(undefined);
      reconcileDrafts(next.threads.map((thread) => String(thread.id)));
      setStatus("ready");
      return true;
    } catch (error) {
      if (!mounted.current || request !== bootstrapGeneration.current) return false;
      setStatus("disconnected");
      setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
      return false;
    }
  }, [client, reconcileDrafts]);

  /**
   * Older hosts report web search readiness only on bootstrap. Keep the
   * saved settings if that read fails or another save has overtaken it.
   */
  const refreshLegacyWebSearchReady = useCallback(
    async (savedVersion: number) => {
      let next: FolderlessThreadBootstrap;
      try {
        next = await client.bootstrap();
      } catch {
        return;
      }
      if (!mounted.current || next.settings.version !== savedVersion) return;
      setBootstrap((current) => {
        if (current?.settings.version !== savedVersion) return current;
        const { webSearchReady: _stale, ...rest } = current;
        return next.webSearchReady === undefined
          ? rest
          : { ...rest, webSearchReady: next.webSearchReady };
      });
    },
    [client],
  );

  const activateThread = useCallback(
    async (threadId: ThreadId) => {
      const request = ++threadGeneration.current;
      cancelReplyBeat();
      lastReplyCommit.current = undefined;
      streamAbort.current?.abort();
      streamAbort.current = undefined;
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      const isCurrent = () => mounted.current && request === threadGeneration.current;
      try {
        const view = await refreshTail(threadId, isCurrent);
        if (view === undefined) return;
        setStatus("ready");

        const controller = new AbortController();
        const signal = controller.signal;
        streamAbort.current = controller;
        let cursor = view.lastSequence;
        let reconnectBackoffMs = MIN_RECONNECT_BACKOFF_MS;
        let reconnectFailed = false;

        /**
         * Catch up from the authoritative snapshot after the event stream
         * dropped, and wait before opening it again.
         *
         * A snapshot the client cannot fetch is exactly what a machine that
         * slept through the host's answer sees, so it is a reason to ask again
         * more slowly — never a reason to stop. Giving up here would freeze the
         * thread at whatever event happened to arrive last, with nothing on
         * screen saying so. The stream is only reopened once a snapshot has
         * actually been read, because the events after a gap mean nothing
         * without the state they continue from.
         */
        const resume = async (): Promise<"stop" | "again"> => {
          for (;;) {
            try {
              const recovered = await refreshTail(threadId, isCurrent);
              if (recovered === undefined) return "stop";
              cursor = recovered.lastSequence;
              reconnectBackoffMs = MIN_RECONNECT_BACKOFF_MS;
              if (reconnectFailed) {
                reconnectFailed = false;
                setStatus("ready");
                setErrorMessage(undefined);
                setToolCatalogHandoffRequired(false);
              }
              await waitForReconnect(signal, reconnectDelayMs);
              return "again";
            } catch (error) {
              if (!mounted.current || request !== threadGeneration.current || signal.aborted) {
                return "stop";
              }
              reconnectFailed = true;
              setStatus("disconnected");
              setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
              await waitForReconnect(signal, reconnectBackoffMs);
              if (!mounted.current || request !== threadGeneration.current || signal.aborted) {
                return "stop";
              }
              reconnectBackoffMs = Math.min(reconnectBackoffMs * 2, MAX_RECONNECT_DELAY_MS);
            }
          }
        };

        for (;;) {
          if (!mounted.current || request !== threadGeneration.current || signal.aborted) {
            return;
          }
          try {
            let endedCleanly = true;
            const before = cursor;
            const frames = openFolderlessThreadEventStream(client, threadId, cursor, signal);
            streamOpenRef.current = true;
            try {
              for (;;) {
                const next = await frames.next();
                if (next.done) break;
                const frame = next.value;
                if (!mounted.current || request !== threadGeneration.current || signal.aborted) {
                  return;
                }
                if (!acceptFolderlessThreadEventFrame(frame, threadId, cursor)) {
                  endedCleanly = false;
                  break;
                }
                // A compaction changes what the model sees next, not the
                // thread: there is nothing to re-read and nothing unread.
                if (frame.event.kind === "compaction-settled") {
                  cursor = frame.sequence;
                  continue;
                }
                if (frame.event.kind === "follow-up-updated") {
                  recordFollowUp(threadId, frame.event.followUp.state === "open");
                }
                // A streaming delta grows the view in place. Anything the
                // frame cannot settle on its own re-reads the thread, which
                // is what every frame did before frames carried their body.
                const grown = applyFolderlessAttemptFrame(activeViewRef.current, frame);
                if (grown !== undefined) {
                  if (grown !== activeViewRef.current) {
                    activeViewRef.current = grown;
                    scheduleReplyBeat(request, startsReply(grown, frame));
                  } else {
                    recordSequence(threadId, frame.sequence);
                  }
                  cursor = frame.sequence;
                  continue;
                }
                recordSequence(threadId, frame.sequence);
                const refreshed = await refreshTail(threadId, () => isCurrent() && !signal.aborted);
                if (refreshed === undefined) return;
                cursor = refreshed.lastSequence;
              }
            } finally {
              streamOpenRef.current = false;
              await frames.return?.();
            }
            flushReplyBeat(request);
            if (!endedCleanly) {
              if ((await resume()) === "stop") return;
              continue;
            }
            // A clean close can be the end of a full replay page. Keep
            // reading while the cursor advances, backing off only on idle.
            if (cursor <= before) await waitForReconnect(signal, reconnectDelayMs);
          } catch {
            flushReplyBeat(request);
            if (!mounted.current || request !== threadGeneration.current || signal.aborted) {
              return;
            }
            if ((await resume()) === "stop") return;
          }
        }
      } catch (error) {
        if (!mounted.current || request !== threadGeneration.current) return;
        setStatus("disconnected");
        setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
      }
    },
    [
      cancelReplyBeat,
      client,
      flushReplyBeat,
      readCursorStore,
      reconnectDelayMs,
      recordFollowUp,
      recordSequence,
      refreshTail,
      scheduleReplyBeat,
    ],
  );

  useEffect(() => {
    mounted.current = true;
    bootstrapped.current = false;
    setBootstrap(undefined);
    setSidebarThreads(undefined);
    setStatus("loading");
    setErrorMessage(undefined);
    return () => {
      mounted.current = false;
      bootstrapGeneration.current += 1;
      threadGeneration.current += 1;
      cancelReplyBeat();
      streamAbort.current?.abort();
    };
  }, [cancelReplyBeat, client]);

  useEffect(() => {
    if (needsBootstrap && !bootstrapped.current) void loadBootstrap();
  }, [loadBootstrap, needsBootstrap]);

  const acceptSidebar = useEffectEvent((threads: FolderlessThreadNavigationRows) => {
    if (!navigationOnly) return;
    if (threads.length === MAX_FOLDERLESS_NAVIGATION_THREADS) {
      if (!bootstrapped.current) setSidebarThreads(threads);
      return;
    }
    // A host change while Chat is closed can replace the list or its settings.
    // Keep the new rows and read those details afresh the next time they matter.
    bootstrapGeneration.current += 1;
    bootstrapped.current = false;
    setBootstrap(undefined);
    setSidebarThreads((previous) => (samePollingData(previous, threads) ? previous : threads));
    if (status === "disconnected") setErrorMessage(undefined);
    setStatus("ready");
  });
  const failSidebar = useEffectEvent((error: unknown) => {
    if (!navigationOnly || bootstrapped.current || sidebarThreads !== undefined) return;
    setStatus("disconnected");
    setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
  });

  // Keep one subscription across a switch into Chat. The first navigation
  // answer can populate the whole sidebar unless it reached the SQL page
  // limit, when only a bootstrap can rule out missing older threads.
  const navigationReady = shellNavigation || bootstrap !== undefined;
  useEffect(() => {
    if (!navigationReady) return;
    const lifetime = new AbortController();
    let inFlight = false;
    let pending = false;
    const drain = async () => {
      if (inFlight || lifetime.signal.aborted || !documentIsVisible()) return;
      inFlight = true;
      try {
        while (pending && !lifetime.signal.aborted && documentIsVisible()) {
          pending = false;
          try {
            const generation = bootstrapGeneration.current;
            const next = await client.navigation(
              AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
            );
            if (lifetime.signal.aborted || !mounted.current) return;
            // Reads finish in order. A notice during this read asks for one
            // fresh snapshot afterwards, without multiplying decodes of the
            // coordinator's shared response or starving a long-running turn.
            const fresh = generation === bootstrapGeneration.current;
            if (fresh) acceptSidebar(next.threads);
            applyNavigation(next.threads, fresh);
            applyHostRead(next.threads);
            // A first look at this host starts with nothing to review: its
            // threads already read as read. The store ignores this once the
            // host has a baseline. A host with no threads yet starts at zero,
            // so its first turn after this look reads as unread instead of
            // becoming the baseline.
            readCursorStore.seedBaseline(
              Math.max(0, ...next.threads.map((thread) => thread.lastSequence)),
            );
          } catch (error) {
            // Retain the last authoritative facts; a later notice or tick retries.
            if (lifetime.signal.aborted || !mounted.current) return;
            failSidebar(error);
          }
        }
      } finally {
        inFlight = false;
      }
    };
    const request = () => {
      pending = true;
      void drain();
    };
    requestNavigation.current = request;
    const visible = () => {
      if (pending) void drain();
    };
    if (navigationRefreshMs <= 0) document.addEventListener("visibilitychange", visible);
    const stop =
      navigationRefreshMs > 0
        ? scheduleVisibleInterval(request, Math.max(10, navigationRefreshMs), {
            runImmediately: true,
          })
        : undefined;
    return () => {
      lifetime.abort();
      pending = false;
      if (requestNavigation.current === request) requestNavigation.current = undefined;
      document.removeEventListener("visibilitychange", visible);
      stop?.();
    };
  }, [
    applyHostRead,
    applyNavigation,
    client,
    navigationReady,
    navigationRefreshMs,
    readCursorStore,
  ]);

  useEffect(() => {
    if (!navigationReady || (!shellNavigation && options.changeRevision === undefined)) return;
    // A controller that follows the change feed also reads the list once it is
    // ready. A host that has just started has no change to announce, and a
    // window opened then showed every thread as read, with its own stale Mark
    // as unread winning over what its person had read elsewhere. An interval
    // makes its own first read.
    if ((options.changeRevision ?? 0) <= 0 && navigationRefreshMs > 0) return;
    requestNavigation.current?.();
  }, [client, navigationReady, navigationRefreshMs, options.changeRevision, shellNavigation]);

  useEffect(() => {
    activeThreadIdRef.current = options.activeThreadId;
    releaseLoadedPages.current = true;
    const cached =
      options.activeThreadId === undefined
        ? undefined
        : readRecentThreadWithoutFolder(client, String(options.activeThreadId));
    // Reopening a recently visited thread paints its last known snapshot
    // immediately while `activateThread` catches up in the background.
    if (cached !== undefined) {
      activeViewRef.current = cached.view;
      setActiveView(cached.view);
      applyWindowState(cached.windowState);
    } else {
      // A jump requested while the previous thread's pages were still held must
      // wait for this thread's newest read, not act on the old run.
      applyWindowState(undefined);
    }
    threadGeneration.current += 1;
    cancelReplyBeat();
    streamAbort.current?.abort();
    streamAbort.current = undefined;
    if (options.activeThreadId === undefined) {
      return;
    }
    void activateThread(options.activeThreadId);
  }, [activateThread, applyWindowState, cancelReplyBeat, client, options.activeThreadId]);

  const navigation = useMemo((): ReadonlyArray<ThreadNavigationItem> => {
    const items = [];
    for (const thread of bootstrap?.threads ?? sidebarThreads ?? []) {
      if (!("lifecycle" in thread) || thread.lifecycle === "active") {
        const awaitingKind = awaitingKindByThread.get(String(thread.id));
        items.push({
          ...(executingByThread.get(String(thread.id)) === true ? { executing: true } : {}),
          ...(awaitingKind === undefined ? {} : { awaitingInput: true, awaitingKind }),
          ...liveTurnByThread.get(String(thread.id)),
          ...(limitedByThread.has(String(thread.id))
            ? { limited: limitedByThread.get(String(thread.id)) }
            : {}),
          ...(failedThreads.has(String(thread.id)) ? { latestTurnFailed: true as const } : {}),
          ...(stopIdByThread.get(String(thread.id)) === undefined
            ? {}
            : { stopId: stopIdByThread.get(String(thread.id)) }),
          ...(followUpByThread.get(String(thread.id)) === undefined
            ? {}
            : { followUpOpen: followUpByThread.get(String(thread.id))! }),
          ...(sequenceByThread.get(String(thread.id)) === undefined
            ? {}
            : { lastSequence: sequenceByThread.get(String(thread.id))! }),
          ...(thread.branchedFrom === undefined
            ? {}
            : { lineageParentThreadId: String(thread.branchedFrom.threadId) }),
          ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
          providerInstanceId: String(thread.providerInstanceId),
          readSequence: readStateOf({
            threadId: String(thread.id),
            localReadThrough: readThrough(readBaseline, readCursors, String(thread.id)),
            localMarkedUnread: markedUnreadThreads.has(String(thread.id)),
            host: hostReadByThread,
            pendingMarkedUnread:
              readSync?.pendingMarkedUnread(THREAD_ROUTE.text, String(thread.id)) === true,
            readSinceHostMark:
              readSync?.readSinceHostMark(THREAD_ROUTE.text, String(thread.id)) === true,
          }).readSequence,
          threadId: String(thread.id),
          title: thread.title,
          updatedAt: updatedAtByThread.get(String(thread.id)) ?? threadActivityTime(thread),
          ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
          ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
          ...(thread.pinned === true ? { pinned: true } : {}),
          ...(thread.toolsOff === true ? { toolsOff: true as const } : {}),
          ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
          ...(thread.autoSettle === "never" ? { autoSettle: "never" as const } : {}),
          ...(subagentsByThread.get(String(thread.id)) === undefined
            ? {}
            : { runningSubagentCount: subagentsByThread.get(String(thread.id)) }),
        });
      }
    }
    const built = buildFolderlessThreadNavigation(items);
    // The explicit unread mark wins over the cursor comparison, including for
    // a thread whose latest sequence this window has not heard yet. With a
    // host that shares read state, the host's mark is the one that counts.
    return built.map((item) =>
      readStateOf({
        threadId: item.threadId,
        localReadThrough: 0,
        localMarkedUnread: markedUnreadThreads.has(item.threadId),
        host: hostReadByThread,
        pendingMarkedUnread:
          readSync?.pendingMarkedUnread(THREAD_ROUTE.text, item.threadId) === true,
        readSinceHostMark: readSync?.readSinceHostMark(THREAD_ROUTE.text, item.threadId) === true,
      }).markedUnread
        ? { ...item, unread: true }
        : item,
    );
  }, [
    awaitingKindByThread,
    bootstrap,
    sidebarThreads,
    executingByThread,
    failedThreads,
    stopIdByThread,
    followUpByThread,
    limitedByThread,
    liveTurnByThread,
    hostReadByThread,
    markedUnreadThreads,
    readBaseline,
    readSync,
    readCursors,
    subagentsByThread,
    sequenceByThread,
    updatedAtByThread,
  ]);
  // A row command asks whether its row was read as the command is sent.
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const sequenceByThreadRef = useRef(sequenceByThread);
  sequenceByThreadRef.current = sequenceByThread;

  // A sidebar command can target another thread, or arrive before its view.
  // The host checks the stored choice even for threads absent from both reads.
  const assertOrdinaryFolderless = useCallback((threadId: ThreadId) => {
    const thread = activeViewRef.current?.thread;
    if (
      (thread?.id === threadId && thread.toolsOff === true) ||
      navigationRef.current.some((row) => row.threadId === threadId && row.toolsOff === true)
    ) {
      throw new FolderlessThreadClientFailure({
        category: "unauthorized",
        message: TOOLS_OFF_REFUSAL,
      });
    }
  }, []);

  const execute = useCallback(
    async (
      command: FolderlessRouteCommand,
      options?: {
        readonly silent?: boolean;
        readonly onFailure?: FolderlessThreadFailureListener;
      },
    ): Promise<FolderlessThreadCommandResult | undefined> => {
      const silent = options?.silent === true;
      const commandThreadId = "threadId" in command ? String(command.threadId) : undefined;
      if (!silent) {
        setErrorMessage(undefined);
        setToolCatalogHandoffRequired(false);
      }
      lastExecuteError.current = undefined;
      if (command.kind === THREAD_COMMAND.text.updateSettings) setSettingsMessage(undefined);
      try {
        if (
          "threadId" in command &&
          command.threadId !== undefined &&
          command.kind !== THREAD_COMMAND.text.sendToolsOffTurn
        ) {
          assertOrdinaryFolderless(command.threadId);
        }
        const result = await client.execute(command);
        if (!mounted.current) return undefined;
        if (
          (result.kind === "deleted" || result.kind === "deletion-requested") &&
          "threadId" in command
        ) {
          forgetRecentFolderlessThread(client, String(command.threadId));
          composerDraftRef.current.purge(String(command.threadId));
          // Only a confirmed local deletion owns the local window's recovery.
          // A paired controller or an incomplete navigation read proves nothing.
          if (result.kind === "deleted" && localWindow && result.threadId === command.threadId) {
            void import("../composer/composerStashStore")
              .then(({ removePurgedComposerDrafts }) =>
                removePurgedComposerDrafts("local", [
                  { mode: THREAD_ROUTE.text, threadId: result.threadId },
                ]),
              )
              .catch(() => undefined);
          }
        }
        if (result.kind === "follow-up-updated") {
          recordFollowUp(result.followUp.threadId, result.followUp.state === "open");
        }
        if (result.kind === "settings-updated") {
          if (result.settings.version < (settingsVersion.current ?? 0)) return result;
          settingsVersion.current = result.settings.version;
          setBootstrap((current) =>
            current === undefined || result.settings.version < current.settings.version
              ? current
              : {
                  ...current,
                  settings: result.settings,
                  ...(result.webSearchReady === undefined
                    ? {}
                    : { webSearchReady: result.webSearchReady }),
                },
          );
          setStatus("ready");
          if (result.webSearchReady === undefined) {
            void refreshLegacyWebSearchReady(result.settings.version);
          }
          return result;
        }
        const currentThreadId = activeThreadIdRef.current;
        if (
          currentThreadId !== undefined &&
          "threadId" in command &&
          String(command.threadId) === String(currentThreadId)
        ) {
          const currentView = activeViewRef.current;
          if (
            command.kind === THREAD_COMMAND.text.changeProvider &&
            result.kind === "thread-updated" &&
            currentView !== undefined &&
            String(currentView.thread.id) === String(result.thread.id)
          ) {
            // The picker waits on this command. Publish its confirmed pairing
            // before returning; the background snapshot can arrive later.
            applyAuthoritativeView({ ...currentView, thread: result.thread }, false);
          }
          if (command.kind === THREAD_COMMAND.text.sendTurn && result.kind === "turn-created") {
            // Merge the accepted turn immediately so the transcript shows it
            // without waiting for a full reload, and keep the live event stream
            // open so early attempt/response frames are not aborted and replayed
            // across a second RTT.
            if (
              currentView !== undefined &&
              String(currentView.thread.id) === String(currentThreadId) &&
              result.turn.userMessageRef !== undefined &&
              !currentView.turns.some((turn) => String(turn.id) === String(result.turn.id))
            ) {
              const userRef = result.turn.userMessageRef;
              const hasContent = currentView.contents.some(
                (content) => String(content.contentId) === String(userRef.contentId),
              );
              applyAuthoritativeView(
                {
                  ...currentView,
                  turns: [...currentView.turns, result.turn],
                  contents: hasContent
                    ? currentView.contents
                    : [
                        ...currentView.contents,
                        {
                          contentId: userRef.contentId,
                          role: "user",
                          body: command.prompt,
                          digest: userRef.digest,
                          byteLength: userRef.byteLength,
                        },
                      ],
                },
                false,
              );
            }
            if (!streamOpenRef.current) void activateThread(currentThreadId);
          } else {
            // A branch targets the active thread but mints a different one, so
            // reactivating the target alone would leave this controller's thread
            // list unaware of the thread the command just created.
            if (result.kind === "thread-created") void loadBootstrap();
            void activateThread(currentThreadId);
          }
        } else {
          await loadBootstrap();
        }
        return result;
      } catch (error) {
        if (!mounted.current) return undefined;
        lastExecuteError.current = failureMessage(error, THREAD_SERVICE_UNAVAILABLE);
        if (error instanceof FolderlessThreadClientFailure)
          options?.onFailure?.(error.category, error.status);
        if (silent) return undefined;
        if (
          commandThreadId !== undefined &&
          String(activeThreadIdRef.current ?? "") !== commandThreadId
        ) {
          // A command for another thread must not disturb the open one, so
          // nothing here is shown or reloaded. The reason is still recorded
          // above, for a caller that has somewhere of its own to report it.
          return undefined;
        }
        if (failureCategory(error) === "stale") {
          if (command.kind === THREAD_COMMAND.text.updateSettings) settingsConflicts.current += 1;
          setStatus("conflict-reload");
          const reloaded = await loadBootstrap();
          if (command.kind === THREAD_COMMAND.text.updateSettings) {
            setSettingsMessage(
              reloaded
                ? "Text conversation settings changed elsewhere. Review the updated values and save again."
                : "Text conversation settings changed elsewhere but could not be reloaded. Reconnect and try again.",
            );
          }
          const currentThreadId = activeThreadIdRef.current;
          if (currentThreadId !== undefined) void activateThread(currentThreadId);
          return undefined;
        }
        setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
        setToolCatalogHandoffRequired(failureCategory(error) === "tools-changed");
        if (command.kind === THREAD_COMMAND.text.updateSettings)
          setSettingsMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
        return undefined;
      }
    },
    [
      activateThread,
      applyAuthoritativeView,
      assertOrdinaryFolderless,
      client,
      localWindow,
      loadBootstrap,
      recordFollowUp,
      refreshLegacyWebSearchReady,
    ],
  );

  const updateSettings = useCallback(
    async (
      command: Extract<
        FolderlessThreadCommand,
        { kind: typeof THREAD_COMMAND.text.updateSettings }
      >,
      /** The window's own write: it stands down once the settings are newer than it is. */
      automatic?: { readonly onFailure: FolderlessThreadFailureListener },
    ): Promise<boolean> => {
      const startedAt = settingsConflicts.current;
      const started = settingsQueue.current;
      const write = started
        .catch(() => undefined)
        .then(async () => {
          if (settingsConflicts.current !== startedAt) return false;
          const expectedVersion = settingsVersion.current ?? command.expectedVersion;
          // Queued behind the person's own write, it would put the settings it
          // was composed from back over theirs.
          if (automatic !== undefined && expectedVersion > command.expectedVersion) return false;
          const result = await execute({ ...command, expectedVersion }, automatic);
          return result?.kind === "settings-updated";
        });
      settingsQueue.current = write;
      return await write;
    },
    [execute],
  );

  const upload = useCallback(
    async (input: FolderlessAttachmentUpload) => {
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      try {
        assertOrdinaryFolderless(input.threadId);
        const attachment = await client.upload(input);
        if (!mounted.current) return attachment;
        const currentThreadId = activeThreadIdRef.current;
        if (currentThreadId !== undefined && String(currentThreadId) === String(input.threadId)) {
          await refreshTail(
            currentThreadId,
            () =>
              mounted.current &&
              String(activeThreadIdRef.current ?? "") === String(currentThreadId),
          );
        }
        return attachment;
      } catch (error) {
        if (!mounted.current) throw error;
        if (String(activeThreadIdRef.current ?? "") !== String(input.threadId)) throw error;
        setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
        throw error;
      }
    },
    [assertOrdinaryFolderless, client, refreshTail],
  );

  // Reads the open thread's newest turns again: a message that left its queue
  // into a running turn is journaled on that turn, and no frame of the reply
  // stream carries it, so the transcript asks for it.
  // The reply keeps streaming while this read is in flight, and the stream
  // skips frames at or below the sequence on screen, so a read that answers
  // after a newer frame landed only adds the steered messages to what is shown.
  const refreshOpenThread = useCallback(async (): Promise<void> => {
    const currentThreadId = activeThreadIdRef.current;
    if (currentThreadId === undefined) return;
    const read = await readFolderlessTail(client, currentThreadId);
    if (!mounted.current || String(activeThreadIdRef.current ?? "") !== String(currentThreadId)) {
      return;
    }
    const readView = read.kind === "whole" ? read.view : read.window.view;
    const shown = activeViewRef.current;
    if (
      shown !== undefined &&
      String(shown.thread.id) === String(currentThreadId) &&
      readView.lastSequence < shown.lastSequence
    ) {
      const merged = withSteeredMessagesFrom(shown, readView);
      if (merged !== shown) applyAuthoritativeView(merged, false);
      return;
    }
    applyTailRead(currentThreadId, read);
  }, [applyAuthoritativeView, applyTailRead, client]);

  // A sent attachment's bytes, for its chip to open. A failure belongs to the
  // chip that asked, not to the thread's error line.
  const readAttachment = useCallback(
    (attachment: {
      readonly id: FolderlessAttachmentDiscard["attachmentId"];
      readonly threadId: FolderlessAttachmentDiscard["threadId"];
    }) => client.attachment({ threadId: attachment.threadId, attachmentId: attachment.id }),
    [client],
  );
  const readAttachmentThumbnail = useCallback(
    (attachment: {
      readonly id: FolderlessAttachmentDiscard["attachmentId"];
      readonly threadId: FolderlessAttachmentDiscard["threadId"];
    }) =>
      client.attachmentThumbnail({ threadId: attachment.threadId, attachmentId: attachment.id }),
    [client],
  );

  const discard = useCallback(
    async (input: FolderlessAttachmentDiscard) => {
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      try {
        assertOrdinaryFolderless(input.threadId);
        const attachment = await client.discard(input);
        if (!mounted.current) return attachment;
        const currentThreadId = activeThreadIdRef.current;
        if (currentThreadId !== undefined && String(currentThreadId) === String(input.threadId)) {
          await refreshTail(
            currentThreadId,
            () =>
              mounted.current &&
              String(activeThreadIdRef.current ?? "") === String(currentThreadId),
          );
        }
        return attachment;
      } catch (error) {
        if (!mounted.current) throw error;
        if (String(activeThreadIdRef.current ?? "") !== String(input.threadId)) throw error;
        setErrorMessage(failureMessage(error, THREAD_SERVICE_UNAVAILABLE));
        throw error;
      }
    },
    [assertOrdinaryFolderless, client, refreshTail],
  );

  /**
   * The page before the oldest loaded turn, of the newest turns or of the
   * detached range. A page anchored on a turn an edit has since superseded
   * answers `stale`: the newest turns are read again and the earlier pages
   * and any detached range are let go.
   */
  const loadEarlier = useCallback(async () => {
    const threadId = activeThreadIdRef.current;
    const state = transcriptWindowRef.current;
    const tail = activeViewRef.current;
    if (threadId === undefined || state === undefined || !state.windowed) return;
    const threadKey = String(threadId);
    if (state.threadKey !== threadKey || tail === undefined) return;
    const detached = state.detached;
    const run = detached?.view ?? tail;
    const oldest = run.turns[0];
    const hasEarlier = detached?.hasEarlier ?? state.hasEarlier;
    const pending = detached?.earlier ?? state.earlier;
    if (oldest === undefined || !hasEarlier || pending === "loading") return;
    const isCurrent = () =>
      mounted.current &&
      String(activeThreadIdRef.current ?? "") === threadKey &&
      transcriptWindowRef.current?.threadKey === threadKey;
    const mark = (earlier: FolderlessTranscriptWindowState["earlier"]) => {
      const current = transcriptWindowRef.current;
      if (current === undefined || current.threadKey !== threadKey) return;
      if (detached === undefined) applyWindowState({ ...current, earlier });
      else if (current.detached !== undefined) {
        applyWindowState({ ...current, detached: { ...current.detached, earlier } });
      }
    };
    mark("loading");
    try {
      const page = await client.threadWindow(threadId, {
        limit: FOLDERLESS_WINDOW_PAGE_TURNS,
        before: oldest.id,
      });
      if (!isCurrent()) return;
      const current = transcriptWindowRef.current;
      const currentTail = activeViewRef.current;
      if (current === undefined || currentTail === undefined) return;
      if (detached === undefined) {
        // A newest read that could not prove it touched this run replaced
        // it while the page loaded; the page belongs to a run that is gone.
        if (String(currentTail.turns[0]?.id ?? "") !== String(oldest.id)) {
          applyWindowState({ ...current, earlier: "idle" });
          return;
        }
        applyTail(
          prependFolderlessPage(currentTail, page.view),
          {
            ...current,
            hasEarlier: page.hasEarlier,
            supersededTurnCount: page.supersededTurnCount,
            earlier: "idle",
          },
          false,
        );
        return;
      }
      if (
        current.detached === undefined ||
        String(current.detached.view.turns[0]?.id ?? "") !== String(oldest.id)
      ) {
        return;
      }
      applyTail(
        currentTail,
        {
          ...current,
          supersededTurnCount: page.supersededTurnCount,
          detached: {
            ...current.detached,
            view: prependFolderlessPage(current.detached.view, page.view),
            hasEarlier: page.hasEarlier,
            earlier: "idle",
          },
        },
        false,
      );
    } catch (error) {
      if (!isCurrent()) return;
      if (failureCategory(error) === "stale") {
        releaseLoadedPages.current = true;
        try {
          await refreshTail(threadId, isCurrent);
          return;
        } catch {
          if (!isCurrent()) return;
        }
      }
      mark("failed");
    }
  }, [applyTail, applyWindowState, client, refreshTail]);

  /** The page after the newest turn of the detached range; it joins the newest turns once they meet. */
  const loadLater = useCallback(async () => {
    const threadId = activeThreadIdRef.current;
    const state = transcriptWindowRef.current;
    const detached = state?.detached;
    if (threadId === undefined || state === undefined || detached === undefined) return;
    const threadKey = String(threadId);
    const newest = detached.view.turns.at(-1);
    if (state.threadKey !== threadKey || newest === undefined || detached.later === "loading") {
      return;
    }
    const isCurrent = () =>
      mounted.current &&
      String(activeThreadIdRef.current ?? "") === threadKey &&
      String(transcriptWindowRef.current?.detached?.view.turns.at(-1)?.id ?? "") ===
        String(newest.id);
    applyWindowState({ ...state, detached: { ...detached, later: "loading" } });
    try {
      const page = await client.threadWindow(threadId, {
        limit: FOLDERLESS_WINDOW_PAGE_TURNS,
        after: newest.id,
      });
      if (!isCurrent()) return;
      const current = transcriptWindowRef.current;
      const tail = activeViewRef.current;
      if (current?.detached === undefined || tail === undefined) return;
      applyTail(
        tail,
        {
          ...current,
          supersededTurnCount: page.supersededTurnCount,
          detached: {
            ...current.detached,
            view: appendFolderlessPage(current.detached.view, page.view),
            hasLater: page.hasLater,
            later: "idle",
            // The page was anchored on the run's last turn, so the whole run
            // was still active when it answered.
            verifiedAtSupersededCount: page.supersededTurnCount,
          },
        },
        false,
      );
    } catch (error) {
      if (!isCurrent()) return;
      const current = transcriptWindowRef.current;
      if (current?.detached === undefined) return;
      if (failureCategory(error) === "stale") {
        // The run this page continued is no longer the conversation.
        const { detached: _gone, ...rest } = current;
        applyWindowState({ ...rest, shownRun: current.shownRun + 1 });
        return;
      }
      applyWindowState({ ...current, detached: { ...current.detached, later: "failed" } });
    }
  }, [applyTail, applyWindowState, client]);

  /** Leave the detached range and show the newest turns again. */
  const jumpToLatest = useCallback(() => {
    revealGeneration.current += 1;
    const current = transcriptWindowRef.current;
    if (current?.detached === undefined) return;
    const { detached: _left, ...rest } = current;
    applyWindowState({ ...rest, shownRun: current.shownRun + 1 });
  }, [applyWindowState]);

  /**
   * Bring a turn on screen for a jump such as a search hit. A turn already
   * loaded needs nothing read; otherwise the page that ends with it becomes
   * the detached range, or joins the newest turns when it touches them. A
   * turn the conversation no longer holds (an edit superseded it) is left
   * alone, as it was before transcripts loaded in pages.
   */
  const revealTurn = useCallback(
    async (turnId: FolderlessTurnId): Promise<boolean> => {
      const threadId = activeThreadIdRef.current;
      const state = transcriptWindowRef.current;
      const tail = activeViewRef.current;
      if (threadId === undefined || state === undefined || tail === undefined) return false;
      const threadKey = String(threadId);
      if (state.threadKey !== threadKey || String(tail.thread.id) !== threadKey) return false;
      const key = String(turnId);
      if (holdsTurn(tail, key)) {
        jumpToLatest();
        return true;
      }
      if (!state.windowed) return false;
      // A newer jump, even one that needs no read, outdates any page still
      // being read for an earlier one.
      const generation = ++revealGeneration.current;
      if (holdsTurn(state.detached?.view, key)) return true;
      try {
        const page = await client.threadWindow(threadId, {
          limit: FOLDERLESS_WINDOW_PAGE_TURNS,
          through: turnId,
        });
        if (
          !mounted.current ||
          String(activeThreadIdRef.current ?? "") !== threadKey ||
          generation !== revealGeneration.current
        ) {
          return false;
        }
        const current = transcriptWindowRef.current;
        const currentTail = activeViewRef.current;
        if (current === undefined || currentTail === undefined || !holdsTurn(page.view, key))
          return false;
        applyTail(
          currentTail,
          {
            ...current,
            supersededTurnCount: page.supersededTurnCount,
            shownRun: current.shownRun + 1,
            detached: {
              view: page.view,
              hasEarlier: page.hasEarlier,
              hasLater: page.hasLater,
              earlier: "idle",
              later: "idle",
              verifiedAtSupersededCount: page.supersededTurnCount,
            },
          },
          false,
        );
        return true;
      } catch {
        // A superseded or unreachable target stays where the reader is.
        return false;
      }
    },
    [applyTail, client, jumpToLatest],
  );

  /**
   * The whole thread as the host holds it, for readers that must not stop at
   * the loaded pages: the Markdown export, and the thread's totals.
   */
  const readWholeThread = useCallback((threadId: ThreadId) => client.thread(threadId), [client]);

  const cachedActiveThread =
    options.activeThreadId === undefined
      ? undefined
      : readRecentThreadWithoutFolder(client, String(options.activeThreadId));
  const visibleActiveView =
    activeView !== undefined &&
    String(activeView.thread.id) === String(options.activeThreadId ?? "")
      ? activeView
      : cachedActiveThread?.view;

  /**
   * The host's answer to a row command is the thread as it now stands. A
   * command on the open thread reloads no list, and the navigation read lists
   * no archived thread, so the answer is folded in here: a pin shows at once
   * and an archived thread leaves the list, which holds active threads only.
   */
  const foldThread = useCallback((thread: ThreadWithoutFolder) => {
    setBootstrap((current) => {
      if (current === undefined) return current;
      const listed = current.threads.find(
        (candidate) => String(candidate.id) === String(thread.id),
      );
      if (listed === undefined || listed.version > thread.version) return current;
      return {
        ...current,
        threads:
          thread.lifecycle === "active"
            ? current.threads.map((candidate) => (candidate === listed ? thread : candidate))
            : current.threads.filter((candidate) => candidate !== listed),
      };
    });
  }, []);
  /**
   * A person's own row command (a pin, a snooze, Never settle) is nothing new
   * to read, yet it moves the thread's place in the journal, which is what a
   * row's unread mark counts. A row that was read before the command is read
   * through it, here and on the person's other devices: without this, pinning
   * a thread that is not open marked it Finished. Only the command itself is
   * read this way: `version` is the thread as the command left it, and a
   * thread the host has since moved again holds something new, which stays
   * unread.
   */
  // How far this window read a thread through its own row commands. The list's
  // positions reach a command only after a render; the second command of one
  // chain (Undo's reopen, then pin) is sent before that render.
  const readThroughCommand = useRef(new Map<string, number>());
  const keepRead = useCallback(
    async (threadId: ThreadId, version: AggregateVersion) => {
      const after = await client.thread(threadId).catch(() => undefined);
      if (after === undefined || !mounted.current || after.thread.version !== version) return;
      readThroughCommand.current.set(String(threadId), after.lastSequence);
      recordSequence(threadId, after.lastSequence);
      readCursorStore.mark(threadId, after.lastSequence);
    },
    [client, readCursorStore, recordSequence],
  );
  /**
   * Complete, reopen, snooze, and wake carry the thread's current version,
   * read from the host first: the navigation read keeps a row's rest current
   * but not its version, so a change made in another window would otherwise
   * make the next command stale. Whether completing or snoozing would hide
   * work in flight is the host's call, so the answer is a value the caller
   * must handle: these run from a sidebar row, where nothing else reports a
   * failure. The controller's own error line is read only while Chat is
   * disconnected, and a command for a thread that is not open sets no line at
   * all, so a refusal that is not returned here reaches the person as a click
   * that did nothing.
   */
  const restCommand = useCallback(
    async (
      threadId: ThreadId,
      command: (
        expectedVersion: AggregateVersion,
        thread: ThreadWithoutFolder,
      ) => FolderlessThreadCommand,
    ): Promise<FolderlessThreadRestOutcome> => {
      const listed = bootstrap?.threads.find(
        (candidate) => String(candidate.id) === String(threadId),
      );
      const row =
        listed ?? navigationRef.current.find((item) => item.threadId === String(threadId));
      if (row === undefined) {
        return { status: "refused", message: "This thread is no longer in the list." };
      }
      if (row.toolsOff) return { status: "refused", message: TOOLS_OFF_REFUSAL };
      const current = await client.thread(threadId).catch(() => undefined);
      if (current?.thread.toolsOff) return { status: "refused", message: TOOLS_OFF_REFUSAL };
      // Read before the command: the row carries no unread mark, and this
      // window has heard of everything the host held. The command is sent at
      // the version just read, so the host accepts it only if nothing else
      // reached the thread in between.
      const listedAt = sequenceByThreadRef.current.get(String(threadId));
      const heard =
        listedAt === undefined
          ? undefined
          : Math.max(listedAt, readThroughCommand.current.get(String(threadId)) ?? 0);
      const wasRead =
        current !== undefined &&
        heard !== undefined &&
        current.lastSequence <= heard &&
        navigationRef.current.find((item) => item.threadId === String(threadId))?.unread === false;
      const thread = current?.thread ?? listed;
      if (thread === undefined) {
        return { status: "refused", message: "This thread could not be read." };
      }
      const request = command(thread.version, thread);
      const tracksPin =
        request.kind === THREAD_COMMAND.text.pin ||
        request.kind === THREAD_COMMAND.text.complete ||
        request.kind === THREAD_COMMAND.text.reopen;
      const result = await execute(request);
      if (result !== undefined) {
        if (result.kind === "thread-updated") {
          foldThread(result.thread);
          // An archived row is read through its Archive too, so its Restore
          // finds it read and brings it back read.
          if (wasRead) await keepRead(threadId, result.thread.version);
          if (tracksPin) {
            return {
              status: "ok",
              version: result.thread.version,
              ...(result.thread.pinned ? { pinned: true as const } : {}),
              wasPinned: thread.pinned === true,
            };
          }
        }
        return { status: "ok" };
      }
      if (tracksPin) void loadBootstrap();
      return {
        status: "refused",
        message: lastExecuteError.current ?? "This computer could not change this thread.",
      };
    },
    [bootstrap, client, execute, foldThread, keepRead, loadBootstrap],
  );
  const completeThread = useCallback(
    (threadId: ThreadId, undoVersion?: AggregateVersion) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.complete,
        threadId,
        expectedVersion: undoVersion ?? expectedVersion,
      })),
    [restCommand],
  );
  const reopenThread = useCallback(
    (
      threadId: ThreadId,
      options?: {
        readonly undoesSettle?: true;
        readonly expectedVersion?: AggregateVersion;
      },
    ) =>
      restCommand(threadId, (expectedVersion, thread) => ({
        kind: THREAD_COMMAND.text.reopen,
        threadId,
        expectedVersion: options?.expectedVersion ?? expectedVersion,
        // Marked only where the host recorded the Settle; see reopenMayMarkSettleUndo.
        ...(options?.undoesSettle === true && reopenMayMarkSettleUndo(thread)
          ? { undoesSettle: true as const }
          : {}),
      })),
    [restCommand],
  );
  const snoozeThread = useCallback(
    (threadId: ThreadId, until: string) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.snooze,
        threadId,
        expectedVersion,
        until: decodeUtcTimestamp(until),
      })),
    [restCommand],
  );
  const wakeThread = useCallback(
    (threadId: ThreadId) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.wake,
        threadId,
        expectedVersion,
      })),
    [restCommand],
  );
  /** A sidebar pin from a row, which has nowhere else to show a refusal. */
  const setThreadPin = useCallback(
    (threadId: ThreadId, pinned: boolean, undoVersion?: AggregateVersion) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.pin,
        threadId,
        expectedVersion: undoVersion ?? expectedVersion,
        pinned,
      })),
    [restCommand],
  );
  /** Move a thread out of the lists without deleting it; it stays readable from the Archive. */
  const archiveThread = useCallback(
    (threadId: ThreadId) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.changeLifecycle,
        threadId,
        expectedVersion,
        lifecycle: "archived",
      })),
    [restCommand],
  );
  // The host's read positions, for a thread the list no longer holds.
  const hostReadRef = useRef(hostReadByThread);
  hostReadRef.current = hostReadByThread;
  /**
   * Puts an archived thread back in the list, from the Archive page, the
   * notice above its composer or the Undo of its Archive. The list holds
   * active threads only, so the thread is read from the host first, for its
   * version and for whether it was read: a row read through its Archive (or
   * read on another device, when the host keeps read state) comes back read,
   * through this command too.
   */
  const restoreThread = useCallback(
    async (threadId: ThreadId): Promise<FolderlessThreadRestOutcome> => {
      const current = await client.thread(threadId).catch(() => undefined);
      if (current === undefined) {
        return { status: "refused", message: "This thread could not be read." };
      }
      if (current.thread.toolsOff) return { status: "refused", message: TOOLS_OFF_REFUSAL };
      const key = String(threadId);
      const read = readStateOf({
        threadId: key,
        localReadThrough: Math.max(
          readThrough(readCursorStore.getBaseline(), readCursorStore.getSnapshot(), key),
          readThroughCommand.current.get(key) ?? 0,
        ),
        localMarkedUnread: readCursorStore.getMarkedUnread().has(key),
        host: hostReadRef.current,
        pendingMarkedUnread: readSync?.pendingMarkedUnread(THREAD_ROUTE.text, key) === true,
        readSinceHostMark: readSync?.readSinceHostMark(THREAD_ROUTE.text, key) === true,
      });
      const wasRead = !read.markedUnread && current.lastSequence <= read.readSequence;
      const result = await execute({
        kind: THREAD_COMMAND.text.changeLifecycle,
        threadId,
        expectedVersion: current.thread.version,
        lifecycle: "active",
      });
      if (result === undefined) {
        return {
          status: "refused",
          message: lastExecuteError.current ?? "This computer could not change this thread.",
        };
      }
      if (result.kind === "thread-updated" && result.thread.lifecycle === "active") {
        // The list may already hold it, read again after the command.
        setBootstrap((listed) => {
          if (listed === undefined) return listed;
          const held = listed.threads.find((candidate) => String(candidate.id) === key);
          if (held !== undefined && held.version >= result.thread.version) return listed;
          return {
            ...listed,
            threads:
              held === undefined
                ? [...listed.threads, result.thread]
                : listed.threads.map((candidate) =>
                    candidate === held ? result.thread : candidate,
                  ),
          };
        });
        if (wasRead) await keepRead(threadId, result.thread.version);
      }
      return { status: "ok" };
    },
    [client, execute, keepRead, readCursorStore, readSync],
  );
  /** Whether the host may settle the thread on its own, from its row menu. */
  const setThreadAutoSettle = useCallback(
    (threadId: ThreadId, autoSettle: "default" | "never") =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.setAutoSettle,
        threadId,
        expectedVersion,
        autoSettle,
      })),
    [restCommand],
  );
  /** The thread's Continue after restart switch, from its row menu. */
  const setThreadRestartContinuation = useCallback(
    (threadId: ThreadId, continueAfterRestart: boolean) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.setRestartContinuation,
        threadId,
        expectedVersion,
        continueAfterRestart,
      })),
    [restCommand],
  );
  /**
   * One more turn on a finished thread that is not open, from the Review page.
   * It is the ordinary send command with the thread's current version, and a
   * refusal comes back as a value for the same reason the rest commands'
   * do: nothing else reports it.
   */
  const sendBackTurn = useCallback(
    (threadId: ThreadId, prompt: string) =>
      restCommand(threadId, (expectedVersion) => ({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion,
        prompt,
      })),
    [restCommand],
  );

  const shownWindow =
    visibleActiveView === activeView ? transcriptWindow : cachedActiveThread?.windowState;
  const opening = releaseLoadedPages.current || visibleActiveView !== activeView;
  const visibleTranscriptWindow = useMemo(() => {
    if (
      visibleActiveView === undefined ||
      shownWindow?.threadKey !== String(visibleActiveView.thread.id)
    )
      return undefined;
    return opening ? { ...shownWindow, awaitingRefresh: true as const } : shownWindow;
  }, [opening, shownWindow, visibleActiveView]);

  // A dropped response may follow a committed turn. Only a person can send
  // again, and the same draft then names the original submission on the host.
  const sendToolsOffDraft = useCallback(
    async (thread: ThreadWithoutFolder, firstPrompt?: string): Promise<boolean> => {
      if (thread.toolsOff !== true || client.toolsOffReadOnly === true) return false;
      const draft = composerDraftRef.current;
      const prompt = draft.readFor(thread.id)?.text.trim();
      if (!prompt || (firstPrompt !== undefined && prompt !== firstPrompt.trim())) return false;
      const revision = draft.revisionFor(thread.id);
      const pending = pendingToolsOff.get(thread.id);
      const submissionId =
        pending?.revision === revision
          ? pending.submissionId
          : decodeFolderlessSubmissionId(globalThis.crypto.randomUUID());
      pendingToolsOff.set(thread.id, { revision, submissionId });
      if (firstPrompt === undefined) jumpToLatest();
      const result = await execute(
        {
          kind: THREAD_COMMAND.text.sendToolsOffTurn,
          threadId: thread.id,
          expectedVersion: thread.version,
          submissionId,
          prompt,
        },
        { silent: true },
      );
      if (
        result?.kind !== "turn-created" ||
        result.turn.threadId !== thread.id ||
        result.turn.submissionId !== submissionId
      ) {
        const shown = activeViewRef.current;
        return (
          shown?.thread.id === thread.id &&
          shown.turns.some((turn) => turn.submissionId === submissionId)
        );
      }
      acceptToolsOffDraft(thread.id, submissionId);
      return true;
    },
    [acceptToolsOffDraft, client, execute, jumpToLatest, pendingToolsOff],
  );

  const sendToolsOffTurn = useCallback(async (): Promise<boolean> => {
    const thread = visibleActiveView?.thread;
    if (!thread || thread.id !== activeThreadIdRef.current) return false;
    return sendToolsOffDraft(thread);
  }, [sendToolsOffDraft, visibleActiveView]);

  const sendFirstToolsOffTurn = useCallback(
    (thread: ThreadWithoutFolder, prompt: string) => sendToolsOffDraft(thread, prompt),
    [sendToolsOffDraft],
  );

  // Declared after `jumpToLatest`, which it calls and lists.
  const sendTurn = useCallback(
    async (
      prompt: string,
      attachmentIds: ReadonlyArray<FolderlessAttachmentId> = [],
      previewSelections: ReadonlyArray<PreviewContextSelection> = [],
      canvasSelections: ReadonlyArray<CanvasContextSelection> = [],
      extensionSelections: ReadonlyArray<ExtensionSelection> = [],
      /**
       * `#thread` mentions this turn points at. Ids only: the server resolves
       * each one against the sender's own authority when the turn runs, so the
       * mention is context for this turn and never part of the message.
       */
      threadMentionIds: ReadonlyArray<MentionableThreadId> = [],
      /**
       * The version a caller already knows the thread reached, for a send that
       * follows another command it issued. This closure holds the view from the
       * render that made it, so without this the send would present a version
       * the earlier command has already moved past and be refused as stale.
       */
      expectedVersion?: AggregateVersion,
      /**
       * Whether this send consumes the composer's draft. A turn the composer did
       * not write, such as asking the agent to fill a new Canvas, keeps it: the
       * person's unsent text is neither cleared on success nor replaced by the
       * turn's own text on a refusal.
       */
      sendOptions: {
        readonly composerDraft: "consume" | "consume-on-acceptance" | "keep";
        readonly contextInputPolicy?: ConversationInputPolicy;
        readonly draftRevision?: number;
        /** The person typed this message into the composer; a button's text is not. */
        readonly typedByPerson?: true;
        readonly onQuoteSend?: (messageId: string | null, prompt: string) => void;
      } = { composerDraft: "consume" },
      sideChatReturns: ReadonlyArray<SideChatDraftReturnReference> = [],
      toolCatalogHandoff = false,
    ): Promise<boolean> => {
      if (
        activeView === undefined ||
        activeView.thread.toolsOff === true ||
        String(activeView.thread.id) !== String(options.activeThreadId ?? "")
      ) {
        return false;
      }
      const sendingThreadId = String(activeView.thread.id);
      // The reply arrives after the newest turn, so a reader looking at an
      // earlier run is brought back to the newest turns first.
      jumpToLatest();
      const submissionKey =
        `${toolCatalogHandoff}:` +
        submissionIntentKey(
          sendingThreadId,
          prompt,
          attachmentIds,
          previewSelections,
          canvasSelections,
          extensionSelections,
          threadMentionIds,
          sideChatReturns,
        );
      const submissionId =
        pendingSubmissionIds.current.get(submissionKey) ??
        decodeFolderlessSubmissionId(globalThis.crypto.randomUUID());
      pendingSubmissionIds.current.set(submissionKey, submissionId);
      const consumesDraft =
        sendOptions.composerDraft !== "keep" &&
        (sendOptions.draftRevision === undefined ||
          composerDraftRef.current.revisionFor(sendingThreadId) === sendOptions.draftRevision);
      const clearsBeforeSend = consumesDraft && sendOptions.composerDraft === "consume";
      const previousDraft = clearsBeforeSend
        ? composerDraftRef.current.readFor(sendingThreadId)
        : undefined;
      if (clearsBeforeSend) composerDraftRef.current.clearFor(sendingThreadId);
      const revisionAfterClear = composerDraftRef.current.revisionFor(sendingThreadId);
      const result = await execute({
        kind: THREAD_COMMAND.text.sendTurn,
        ...(toolCatalogHandoff ? { toolCatalogHandoff: true } : {}),
        ...(sendOptions.contextInputPolicy === undefined
          ? {}
          : { contextInputPolicy: sendOptions.contextInputPolicy }),
        ...(sendOptions.typedByPerson === true ? { typedByPerson: true as const } : {}),
        threadId: activeView.thread.id,
        expectedVersion: expectedVersion ?? activeView.thread.version,
        prompt,
        submissionId,
        ...(attachmentIds.length === 0 ? {} : { attachmentIds: [...attachmentIds] }),
        ...(previewSelections.length === 0 ? {} : { previewSelections: [...previewSelections] }),
        ...(canvasSelections.length === 0 ? {} : { canvasSelections: [...canvasSelections] }),
        ...(extensionSelections.length === 0
          ? {}
          : { extensionSelections: [...extensionSelections] }),
        ...(threadMentionIds.length === 0 ? {} : { threadMentionIds: [...threadMentionIds] }),
        ...(sideChatReturns.length === 0 ? {} : { sideChatReturns: [...sideChatReturns] }),
      });
      if (
        consumesDraft &&
        composerDraftRef.current.revisionFor(sendingThreadId) === revisionAfterClear
      ) {
        if (clearsBeforeSend && result === undefined) {
          sendOptions.onQuoteSend?.(null, prompt);
          composerDraftRef.current.restoreFor(sendingThreadId, {
            ...previousDraft,
            text: prompt,
            caretIndex: previousDraft?.caretIndex ?? prompt.length,
            stagedDropped: previousDraft?.stagedDropped === true,
          });
        } else if (!clearsBeforeSend && result !== undefined) {
          composerDraftRef.current.clearFor(sendingThreadId);
        }
      }
      if (result?.kind === "turn-created") {
        sendOptions.onQuoteSend?.(String(result.turn.submissionId ?? result.turn.id), prompt);
      }
      if (result !== undefined) pendingSubmissionIds.current.delete(submissionKey);
      return result !== undefined;
    },
    [activeView, execute, jumpToLatest, options.activeThreadId],
  );

  const retry = useCallback(
    () =>
      bootstrapped.current
        ? options.activeThreadId === undefined
          ? loadBootstrap()
          : activateThread(options.activeThreadId)
        : loadBootstrap(),
    [activateThread, loadBootstrap, options.activeThreadId],
  );
  // One identity while nothing in it moved, so the surfaces that take the
  // controller whole can bail out of a render that changed none of it.
  const returnedDraftFacts: {
    readonly draftSideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
    readonly draftSideChatReturnsInvalid?: boolean;
    readonly draftRevision?: number;
    readonly readDraftRevision?: (threadId: string) => number;
    readonly restoreComposerDraft?: typeof composerDraft.restoreFor;
  } = {
    draftSideChatReturns: composerDraft.sideChatReturns,
    draftSideChatReturnsInvalid: composerDraft.sideChatReturnsInvalid,
    draftRevision: composerDraft.revisionFor(String(options.activeThreadId ?? "")),
    readDraftRevision: composerDraft.revisionFor,
    restoreComposerDraft: composerDraft.restoreFor,
  };
  return useRetainedRecord({
    activeView: visibleActiveView,
    /** What else of the open thread is loaded or offered beside `activeView`'s newest turns. */
    transcriptWindow: visibleTranscriptWindow,
    loadEarlier,
    loadLater,
    jumpToLatest,
    revealTurn,
    readWholeThread,
    bootstrap,
    archiveThread,
    restoreThread,
    completeThread,
    reopenThread,
    snoozeThread,
    setThreadPin,
    setThreadRestartContinuation,
    setThreadAutoSettle,
    wakeThread,
    errorMessage,
    toolCatalogHandoffRequired,
    // Failures on a thread that is not open never reach errorMessage; a
    // caller acting on a thread it just created reads the reason here.
    lastExecuteError,
    discard,
    readAttachment,
    readAttachmentThumbnail,
    execute,
    markThreadRead,
    navigation,
    pendingDraft,
    pendingDraftCaret: composerDraft.caretIndex,
    draftStagedDropped: composerDraft.stagedDropped,
    ...returnedDraftFacts,
    draftPersistError: composerDraft.persistError,
    markDraftStagedDropped: composerDraft.markStagedDropped,
    purgeThreadDraft: composerDraft.purge,
    /**
     * Reload the authoritative thread list. For a controller instance that
     * only feeds navigation (no active thread), this is how it learns of a
     * thread another instance created — e.g. a branch minted from a tab.
     */
    refreshNavigation: loadBootstrap,
    refreshOpenThread,
    reportError,
    retry,
    sendFirstToolsOffTurn,
    sendToolsOffTurn: client.toolsOffReadOnly ? undefined : sendToolsOffTurn,
    sendTurn,
    sendBackTurn,
    settingsMessage,
    setPendingDraft: updatePendingDraft,
    setPendingDraftCaret,
    status,
    updateSettings,
    upload,
  });
}

function required(value: string | undefined): string {
  if (value === undefined)
    throw new Error("Chat controller requires serverUrl and windowCapability.");
  return value;
}

function failureCategory(error: unknown): string | undefined {
  return error instanceof FolderlessThreadClientFailure ? error.category : undefined;
}

export type FolderlessThreadController = ReturnType<typeof useFolderlessThreadController>;

export function acceptFolderlessThreadEventFrame(
  frame: FolderlessThreadEventFrame,
  expectedThreadId: ThreadId,
  afterSequence: number,
): boolean {
  if (String(frame.threadId) !== String(expectedThreadId)) return false;
  return Number.isFinite(frame.sequence) && frame.sequence > afterSequence;
}

function openFolderlessThreadEventStream(
  client: FolderlessThreadClient,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncIterator<FolderlessThreadEventFrame> {
  return client.subscribe(threadId, afterSequence, signal)[Symbol.asyncIterator]();
}
