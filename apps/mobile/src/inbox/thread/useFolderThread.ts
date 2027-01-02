import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  loadMobileFolderThread,
  loadMobileFolderTurns,
  MobileInboxFailure,
  sendMobileFolderTurn,
} from "@octant/client-runtime";
import type {
  ComputerUseDestinationSelection,
  ThreadWithFolderGrant,
  FolderTurnState,
  FolderTurnStreamFrame,
} from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";
import type { LoadEarlierState } from "./LoadEarlier";
import { runLoad, runMutation } from "./runMutation";
import { SILENT_THREAD_READ_MS } from "./silence";
import type { LiveRefreshOutcome, RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useRecentThread } from "./useRecentThread";
import { useThreadAttachments } from "./useThreadAttachments";
import { workFollowUpTarget } from "./workFollowUpTarget";
import { runFolderTurnFollow } from "./folderTurnFollow";
import {
  adoptsWorkRead,
  appendSentFolderTurn,
  endedFolderTurn,
  growFolderTurnRun,
  joinNewestFolderTurns,
  prependFolderTurns,
  reachesHeldTurns,
  takeUnstreamed,
  folderTurnUnderWay,
  type WorkFeedPlace,
  type FolderTurnRun,
} from "./folderTurnRun";
import { t } from "../../language/translate";

/** Maximum interval between folder thread metadata refreshes while a turn is live. */
export const WORK_METADATA_REFRESH_INTERVAL_MS = 6_000;
/** How many turns are read again for what may have changed at the thread's end. */
const NEWEST_FOLDER_TURNS = 3;
/**
 * How long after a turn settles its thread is read once more. The computer
 * starts a queued message about a second after the turn before it ended, and
 * no frame says so until the new turn has something to show.
 */
export const QUEUED_FOLDER_TURN_READ_MS = 2_000;

// Both signatures are of the newest turns alone, so a read of those compares
// with one of the whole window.
function folderTurnsStateSignature(turns: ReadonlyArray<FolderTurnState>): string {
  return turns
    .slice(-NEWEST_FOLDER_TURNS)
    .map(
      (turn) =>
        `${String(turn.turnId)}:${turn.status}:${turn.failure?.usageLimit === undefined ? "" : "usage-limit"}`,
    )
    .join("|");
}

/** Anything a person would see move in the turns, for the live loop's pace. */
function folderTurnsActivitySignature(turns: ReadonlyArray<FolderTurnState>): string {
  return turns
    .slice(-NEWEST_FOLDER_TURNS)
    .map(
      (turn) =>
        `${String(turn.turnId)}:${turn.status}:${turn.updatedAt}:${turn.response?.length ?? 0}:${turn.toolSteps?.length ?? 0}`,
    )
    .join("|");
}

/**
 * The selected folder thread. `focusTurnId` is a message search hit's turn: when
 * it is older than the newest window, earlier pages are read until it is held,
 * so the screen lands on it as it did when the phone read the whole transcript.
 */
export function useFolderThread(input: ThreadHookInput, focusTurnId?: string) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === THREAD_ROUTE.folder;
  const [record, setRecord] = useState<{
    readonly identity: string;
    readonly thread: ThreadWithFolderGrant;
  }>();
  const [loadedRun, setRun] = useState<FolderTurnRun | undefined>();
  const liveThread = record?.identity === identity ? record?.thread : undefined;
  const liveRun = liveThread && loadedRun;
  const recent = useRecentThread(
    input,
    liveThread && liveRun && { mode: THREAD_ROUTE.folder, thread: liveThread, run: liveRun },
  );
  const held = recent?.mode === THREAD_ROUTE.folder ? recent : undefined;
  const thread = liveThread ?? held?.thread;
  const run = liveRun ?? held?.run;
  const threadRef = useRef<ThreadWithFolderGrant | undefined>(undefined);
  threadRef.current = thread;
  const lastMetadataReadAtRef = useRef(0);
  const lastTurnsSignatureRef = useRef<string | undefined>(undefined);
  const lastActivitySignatureRef = useRef<string | undefined>(undefined);
  // The turns held now, ahead of the render, for the reads and frames that
  // join onto them. A live run is set only where it changes: a render may still
  // hold the turns from before the newest frame.
  const runRef = useRef(run);
  if (liveRun === undefined) runRef.current = run;
  // Each read is numbered as it starts. One that went silent may land after a
  // newer one was shown.
  const readsStarted = useRef(0);
  const readShown = useRef(0);
  const recordShown = useRef(0);
  const reading = useRef<{
    readonly read: number;
    readonly startedAt: number;
    readonly ended: Promise<unknown>;
  }>(undefined);
  // Where the held turns stand in the computer's live feed, and the last read
  // that had started when frames last grew them or the feed was lost.
  const feedPlace = useRef<WorkFeedPlace>("unknown");
  const readsBeforeFrames = useRef(0);
  // Whether the live frames are arriving, which stands in for the window reads
  // that otherwise follow a running turn.
  const [following, setFollowing] = useState(false);
  // The computer went silent under the frames, until a read lands.
  const [outOfReach, setOutOfReach] = useState(false);
  // Wakes the follow loop while it waits on an idle thread.
  const endRest = useRef<() => void>(undefined);
  const turns = run?.turns;
  const [earlier, setEarlier] = useState<LoadEarlierState>("idle");
  const [toolsChanged, setToolsChanged] = useState(false);
  const attachments = useThreadAttachments(THREAD_ROUTE.folder, input);

  useEffect(() => {
    threadRef.current = held?.thread;
    lastMetadataReadAtRef.current = 0;
    lastTurnsSignatureRef.current = undefined;
    lastActivitySignatureRef.current = undefined;
    feedPlace.current = "unknown";
    runRef.current = held?.run;
    setRecord(undefined);
    setRun(undefined);
    setEarlier("idle");
    setToolsChanged(false);
    setOutOfReach(false);
  }, [identity]);

  /** What the held turns are current to is no longer known; the next read says. */
  const loseFeedPlace = useCallback(() => {
    feedPlace.current = "unknown";
    readsBeforeFrames.current = readsStarted.current;
  }, []);
  // A new connection may reach a computer that started again and counts anew.
  useEffect(loseFeedPlace, [loseFeedPlace, transport]);

  const showRecord = useCallback((read: number, of: string, loaded: ThreadWithFolderGrant) => {
    if (read < recordShown.current) return;
    recordShown.current = read;
    lastMetadataReadAtRef.current = Date.now();
    setRecord({ identity: of, thread: loaded });
  }, []);

  // A queued message starts about a second after the turn before it ended,
  // however the phone learnt that it did.
  const queuedTurnRead = useRef<ReturnType<typeof setTimeout>>(undefined);
  const followWith = useRef<{
    readonly growRun: (frames: ReadonlyArray<FolderTurnStreamFrame>) => boolean;
    readonly refresh: (options?: RefreshOptions) => Promise<LiveRefreshOutcome | undefined>;
  }>(undefined);
  const readQueuedTurnSoon = useCallback(() => {
    clearTimeout(queuedTurnRead.current);
    queuedTurnRead.current = setTimeout(() => {
      if (AppState.currentState !== "active") return;
      void followWith.current?.refresh({ quiet: true, transcriptOnly: true, newestOnly: true });
    }, QUEUED_FOLDER_TURN_READ_MS);
  }, []);
  useEffect(() => () => clearTimeout(queuedTurnRead.current), [identity, transport]);

  const read = useCallback(
    async (number: number, options?: RefreshOptions): Promise<LiveRefreshOutcome | undefined> => {
      if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
        return undefined;
      }
      // During 750ms live-turn polls, skip re-downloading `/api/work/threads/bootstrap`
      // on steady-state ticks, but still refresh thread metadata on turn-state
      // transitions (including settle and usage-limit stops) and on a slower cadence.
      const reuseLoadedThread =
        options?.transcriptOnly === true &&
        threadRef.current !== undefined &&
        String(threadRef.current.id) === threadId;
      const metadataDue =
        !reuseLoadedThread ||
        Date.now() - lastMetadataReadAtRef.current >= WORK_METADATA_REFRESH_INTERVAL_MS;
      const loadTurns = async () => {
        if (options?.newestOnly !== true || runRef.current === undefined) {
          return loadMobileFolderTurns(transport, threadId);
        }
        const newest = await loadMobileFolderTurns(transport, threadId, {
          limit: NEWEST_FOLDER_TURNS,
        });
        // So many turns came meanwhile that the few no longer touch the ones held.
        return runRef.current === undefined || reachesHeldTurns(runRef.current, newest)
          ? newest
          : loadMobileFolderTurns(transport, threadId);
      };
      let outcome: LiveRefreshOutcome = "unchanged";
      const result = await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: t("Could not load the thread."),
        load: async () => {
          if (!metadataDue) {
            const transcript = await loadTurns();
            const signature = folderTurnsStateSignature(transcript.turns);
            if (lastTurnsSignatureRef.current === signature) {
              return [
                undefined as ThreadWithFolderGrant | undefined,
                transcript,
                signature,
              ] as const;
            }
            const loaded = await loadMobileFolderThread(transport, threadId);
            return [loaded as ThreadWithFolderGrant | undefined, transcript, signature] as const;
          }
          const [loaded, transcript] = await Promise.all([
            loadMobileFolderThread(transport, threadId),
            loadTurns(),
          ]);
          return [
            loaded as ThreadWithFolderGrant | undefined,
            transcript,
            folderTurnsStateSignature(transcript.turns),
          ] as const;
        },
        onLoaded: ([loaded, transcript, signature]) => {
          setOutOfReach(false);
          if (number < readShown.current) return "dropped";
          if (loaded !== undefined) showRecord(number, identity, loaded);
          // Frames may have grown the turns while this was on its way.
          const adopted = adoptsWorkRead({
            startedAfterFrames: number > readsBeforeFrames.current,
            held: feedPlace.current,
            read: transcript.liveCursor,
          });
          if (runRef.current !== undefined && !adopted) {
            const joined = takeUnstreamed(runRef.current, transcript);
            runRef.current = joined;
            setRun(joined);
            return undefined;
          }
          readShown.current = number;
          feedPlace.current = transcript.liveCursor ?? "none";
          lastTurnsSignatureRef.current = signature;
          const joined = joinNewestFolderTurns(runRef.current, transcript);
          if (endedFolderTurn(runRef.current, joined)) readQueuedTurnSoon();
          runRef.current = joined;
          setRun(joined);
          const activity = folderTurnsActivitySignature(transcript.turns);
          outcome = activity === lastActivitySignatureRef.current ? "unchanged" : "changed";
          lastActivitySignatureRef.current = activity;
          return undefined;
        },
        onFailed: () => {
          threadRef.current = undefined;
          feedPlace.current = "unknown";
          lastMetadataReadAtRef.current = 0;
          lastTurnsSignatureRef.current = undefined;
          lastActivitySignatureRef.current = undefined;
          setRecord(undefined);
          runRef.current = undefined;
          setRun(undefined);
        },
      });
      if (result === "failed") return "failed";
      return result === "stale" ? undefined : outcome;
    },
    [enabled, guard, identity, readQueuedTurnSoon, showRecord, threadId, transport, ui],
  );
  const refresh = useCallback(
    (options?: RefreshOptions): Promise<LiveRefreshOutcome | undefined> => {
      const number = (readsStarted.current += 1);
      const ended = read(number, options);
      reading.current = { read: number, startedAt: Date.now(), ended };
      const done = () => {
        if (reading.current?.read === number) reading.current = undefined;
      };
      void ended.then(done, done);
      return ended;
    },
    [read],
  );

  /** Read the thread's record alone; the frames bring the turns meanwhile. */
  const refreshRecord = useCallback(async () => {
    if (transport === undefined || identity === undefined || threadId === undefined) return;
    const number = (readsStarted.current += 1);
    await runLoad({
      guard,
      identity,
      quiet: true,
      ui,
      failure: t("Could not load the thread."),
      load: () => loadMobileFolderThread(transport, threadId),
      onLoaded: (loaded) => showRecord(number, identity, loaded),
      onFailed: () => undefined,
    });
  }, [guard, identity, showRecord, threadId, transport, ui]);

  /** Put live frames on the held turns; false when the turns must be read again instead. */
  const growRun = useCallback(
    (frames: ReadonlyArray<FolderTurnStreamFrame>): boolean => {
      const before = runRef.current;
      const place = feedPlace.current;
      if (before === undefined || typeof place !== "number") return false;
      const grown = growFolderTurnRun(before, place, frames);
      if (grown.place !== place) {
        feedPlace.current = grown.place;
        readsBeforeFrames.current = readsStarted.current;
      }
      if (grown.run !== before) {
        runRef.current = grown.run;
        setRun(grown.run);
      }
      // The frame brought the whole turn; the record says what it left behind.
      if (grown.settled) {
        void refresh({ quiet: true });
        readQueuedTurnSoon();
      } else if (
        folderTurnsStateSignature(grown.run.turns) !== folderTurnsStateSignature(before.turns)
      ) {
        void refreshRecord();
      }
      return !grown.lost;
    },
    [readQueuedTurnSoon, refresh, refreshRecord],
  );
  followWith.current = { growRun, refresh };

  // A running turn grows from the computer's live frames, over one stream it
  // keeps open, instead of the window re-read every few hundred milliseconds.
  // The reads take over on a computer without the feed and while it is out of
  // reach (ThreadScreen, by `rereads`). The stream stays open between turns
  // too, as a window's does: a turn can start from the queue or from another
  // device, and only its first frame says so. A covered screen has none.
  const streamed = enabled && input.shown !== false && liveRun !== undefined;
  const underWay = streamed && liveRun.turns.some(folderTurnUnderWay);
  useEffect(() => {
    if (!streamed || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    const controller = new AbortController();
    void runFolderTurnFollow({
      transport,
      threadId,
      signal: controller.signal,
      place: () => feedPlace.current,
      grow: (frames) => followWith.current?.growRun(frames) ?? false,
      underWay: () => runRef.current?.turns.some(folderTurnUnderWay) === true,
      onRest: (wake) => {
        endRest.current = wake;
        return () => {
          endRest.current = undefined;
        };
      },
      onLost: loseFeedPlace,
      reread: async () => {
        // The screen reads again on its own when the app returns to the front.
        // One that took too long may never answer, and is not waited for again.
        const other = reading.current;
        const outcome =
          other !== undefined &&
          other.read > readsBeforeFrames.current &&
          other.read > readShown.current &&
          Date.now() - other.startedAt < SILENT_THREAD_READ_MS
            ? await other.ended
            : await followWith.current?.refresh({
                quiet: true,
                transcriptOnly: true,
                newestOnly: true,
              });
        return outcome !== "failed";
      },
      onFollowing: (value, silent) => {
        if (!guard.isSelected(identity)) return;
        setFollowing(value);
        setOutOfReach(silent);
      },
    });
    return () => {
      controller.abort();
      loseFeedPlace();
      setFollowing(false);
    };
  }, [guard, identity, loseFeedPlace, streamed, threadId, transport]);
  useEffect(() => {
    if (underWay) endRest.current?.();
  }, [underWay]);
  // No frame carries a running turn's subagents or what Strict kept from it.
  const readsUnstreamed = following && underWay;
  useEffect(() => {
    if (!readsUnstreamed) return;
    const timer = setInterval(() => {
      const other = reading.current;
      if (
        AppState.currentState !== "active" ||
        (other !== undefined && Date.now() - other.startedAt < SILENT_THREAD_READ_MS)
      ) {
        return;
      }
      void followWith.current?.refresh({ quiet: true, newestOnly: true });
    }, WORK_METADATA_REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [readsUnstreamed]);

  const sendFollowUp = async (options?: {
    readonly toolCatalogHandoff?: boolean;
    readonly computerUseDestination?: ComputerUseDestinationSelection;
  }) => {
    const typedClaim = typedClaimFor(input.typedScope, prompt);
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    if (held) return;
    const followUp = workFollowUpTarget(thread, threadId);
    if (followUp.status === "not-loaded") {
      ui.setError(followUp.message);
      return;
    }
    setToolsChanged(false);
    return runMutation({
      guard,
      identity,
      gate,
      ui,
      failure: t("Follow-up failed."),
      run: async () => {
        try {
          return await sendMobileFolderTurn({
            transport,
            thread: followUp.thread,
            prompt,
            ...typedClaim,
            attachmentIds: attachments.pending.map((attachment) => attachment.id),
            ...(input.fileMentionPaths === undefined || input.fileMentionPaths.length === 0
              ? {}
              : { fileMentionPaths: input.fileMentionPaths }),
            ...(input.sideChatReturns === undefined
              ? {}
              : { sideChatReturns: input.sideChatReturns }),
            ...(options?.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
            ...(options?.computerUseDestination === undefined
              ? {}
              : { computerUseDestination: options.computerUseDestination }),
          });
        } catch (cause) {
          if (cause instanceof MobileInboxFailure && cause.category === "tools-changed") {
            setToolsChanged(true);
            return undefined;
          }
          throw cause;
        }
      },
      onDone: (turn) => {
        if (turn === undefined) return;
        const sent = appendSentFolderTurn(runRef.current, turn);
        // A read that started before the send lacks the turn.
        readShown.current = readsStarted.current += 1;
        runRef.current = sent;
        setRun(sent);
        setOutOfReach(false);
        setPrompt("");
        setToolsChanged(false);
        attachments.sent();
      },
    });
  };

  /** Put the page of turns before the oldest one shown above the turns held. */
  const loadEarlier = async () => {
    const oldest = runRef.current?.turns[0];
    if (
      !enabled ||
      transport === undefined ||
      identity === undefined ||
      threadId === undefined ||
      oldest === undefined ||
      earlier === "loading"
    ) {
      return;
    }
    setEarlier("loading");
    try {
      const page = await loadMobileFolderTurns(transport, threadId, {
        before: String(oldest.requestId),
      });
      if (!guard.isSelected(identity)) return;
      const held = runRef.current;
      // A read that replaced the run while the page loaded makes the page foreign.
      if (held === undefined || String(held.turns[0]?.turnId) !== String(oldest.turnId)) {
        setEarlier("idle");
        return;
      }
      const joined = prependFolderTurns(held, page);
      runRef.current = joined;
      setRun(joined);
      setEarlier("idle");
    } catch {
      if (guard.isSelected(identity)) setEarlier("failed");
    }
  };

  // Each page that lands changes the run, which asks for the next page until
  // the hit's turn is held, the thread has no earlier turns, a read fails, or
  // a page brings no turns. Without that last stop, a host that answered an
  // empty page while still reporting earlier turns would be asked forever.
  const loadEarlierRef = useRef(loadEarlier);
  loadEarlierRef.current = loadEarlier;
  const focusPagedAtRef = useRef<{ readonly key: string; readonly held: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (held || focusTurnId === undefined || run === undefined || !run.hasEarlier) return;
    if (earlier !== "idle") return;
    if (run.turns.some((turn) => String(turn.turnId) === focusTurnId)) {
      focusPagedAtRef.current = undefined;
      return;
    }
    const key = `${String(threadId)}:${focusTurnId}`;
    const pagedAt = focusPagedAtRef.current;
    if (pagedAt !== undefined && pagedAt.key === key && run.turns.length <= pagedAt.held) return;
    focusPagedAtRef.current = { key, held: run.turns.length };
    void loadEarlierRef.current();
  }, [earlier, focusTurnId, held, run, threadId]);

  // Only the newest turn can still wait. One stopped at a usage limit keeps
  // that status when later turns follow it.
  const newest = turns?.at(-1);
  const waits =
    newest?.status === "waiting" &&
    !(
      newest.failure?.usageLimit !== undefined &&
      parkedStopReleased(thread ?? {}, String(newest.turnId))
    );
  return {
    thread,
    fromMemory: held !== undefined,
    turns,
    hasEarlier: run?.hasEarlier === true,
    earlier,
    loadEarlier,
    toolsChanged,
    live: !held && ((turns ?? []).some(folderTurnUnderWay) || waits),
    // While the frames arrive, a running turn needs no window reads; a turn
    // waiting for the person still does.
    rereads: !held && (waits || (!following && (turns ?? []).some(folderTurnUnderWay))),
    outOfReach,
    refresh,
    sendFollowUp,
    pendingAttachments: attachments.pending,
    attach: attachments.attach,
    pasteImage: attachments.pasteImage,
    receiveStagedAttachments: attachments.receiveStaged,
    removeAttachment: attachments.remove,
    attachmentsSent: attachments.sent,
    whileFilesKept: attachments.whileKept,
  };
}
