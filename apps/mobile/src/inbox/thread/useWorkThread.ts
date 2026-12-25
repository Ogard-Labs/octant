import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadMobileWorkThread,
  loadMobileWorkTurns,
  MobileInboxFailure,
  sendMobileWorkTurn,
} from "@octant/client-runtime";
import type { ComputerUseDestinationSelection, WorkThread, WorkTurnState } from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";
import type { LoadEarlierState } from "./LoadEarlier";
import { runLoad, runMutation } from "./runMutation";
import type { LiveRefreshOutcome, RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useRecentThread } from "./useRecentThread";
import { useThreadAttachments } from "./useThreadAttachments";
import { workFollowUpTarget } from "./workFollowUpTarget";
import { joinNewestWorkTurns, prependWorkTurns, type WorkTurnRun } from "./workTurnRun";

/** Maximum interval between Work thread metadata refreshes during live-turn polling. */
export const WORK_METADATA_REFRESH_INTERVAL_MS = 6_000;

function workTurnsStateSignature(turns: ReadonlyArray<WorkTurnState>): string {
  return turns
    .map(
      (turn) =>
        `${String(turn.turnId)}:${turn.status}:${turn.failure?.usageLimit === undefined ? "" : "usage-limit"}`,
    )
    .join("|");
}

/** Anything a person would see move in the turns, for the live loop's pace. */
function workTurnsActivitySignature(turns: ReadonlyArray<WorkTurnState>): string {
  return turns
    .map(
      (turn) =>
        `${String(turn.turnId)}:${turn.status}:${turn.updatedAt}:${turn.response?.length ?? 0}:${turn.toolSteps?.length ?? 0}`,
    )
    .join("|");
}

/**
 * The selected Work thread. `focusTurnId` is a message search hit's turn: when
 * it is older than the newest window, earlier pages are read until it is held,
 * so the screen lands on it as it did when the phone read the whole transcript.
 */
export function useWorkThread(input: ThreadHookInput, focusTurnId?: string) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === "work";
  const [record, setRecord] = useState<{
    readonly identity: string;
    readonly thread: WorkThread;
  }>();
  const [loadedRun, setRun] = useState<WorkTurnRun | undefined>();
  const liveThread = record?.identity === identity ? record?.thread : undefined;
  const liveRun = liveThread && loadedRun;
  const recent = useRecentThread(
    input,
    liveThread && liveRun && { mode: "work", thread: liveThread, run: liveRun },
  );
  const held = recent?.mode === "work" ? recent : undefined;
  const thread = liveThread ?? held?.thread;
  const run = liveRun ?? held?.run;
  const threadRef = useRef<WorkThread | undefined>(undefined);
  threadRef.current = thread;
  const lastMetadataReadAtRef = useRef(0);
  const lastTurnsSignatureRef = useRef<string | undefined>(undefined);
  const lastActivitySignatureRef = useRef<string | undefined>(undefined);
  const runRef = useRef(run);
  runRef.current = run;
  // A read that went silent may land after a newer one was shown.
  const readsStarted = useRef(0);
  const readShown = useRef(0);
  const turns = run?.turns;
  const [earlier, setEarlier] = useState<LoadEarlierState>("idle");
  const [toolsChanged, setToolsChanged] = useState(false);
  const attachments = useThreadAttachments("work", input);

  useEffect(() => {
    threadRef.current = held?.thread;
    lastMetadataReadAtRef.current = 0;
    lastTurnsSignatureRef.current = undefined;
    lastActivitySignatureRef.current = undefined;
    runRef.current = held?.run;
    setRecord(undefined);
    setRun(undefined);
    setEarlier("idle");
    setToolsChanged(false);
  }, [identity]);

  const refresh = useCallback(
    async (options?: RefreshOptions): Promise<LiveRefreshOutcome | undefined> => {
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
      let outcome: LiveRefreshOutcome = "unchanged";
      const read = (readsStarted.current += 1);
      const result = await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: "Could not load the Work thread.",
        load: async () => {
          if (!metadataDue) {
            const transcript = await loadMobileWorkTurns(transport, threadId);
            const signature = workTurnsStateSignature(transcript.turns);
            if (lastTurnsSignatureRef.current === signature) {
              return [undefined as WorkThread | undefined, transcript, signature] as const;
            }
            const loaded = await loadMobileWorkThread(transport, threadId);
            return [loaded as WorkThread | undefined, transcript, signature] as const;
          }
          const [loaded, transcript] = await Promise.all([
            loadMobileWorkThread(transport, threadId),
            loadMobileWorkTurns(transport, threadId),
          ]);
          return [
            loaded as WorkThread | undefined,
            transcript,
            workTurnsStateSignature(transcript.turns),
          ] as const;
        },
        onLoaded: ([loaded, transcript, signature]) => {
          if (read < readShown.current) return "dropped";
          readShown.current = read;
          lastTurnsSignatureRef.current = signature;
          if (loaded !== undefined) {
            lastMetadataReadAtRef.current = Date.now();
            setRecord({ identity, thread: loaded });
          }
          const joined = joinNewestWorkTurns(runRef.current, transcript);
          runRef.current = joined;
          setRun(joined);
          const activity = workTurnsActivitySignature(transcript.turns);
          outcome = activity === lastActivitySignatureRef.current ? "unchanged" : "changed";
          lastActivitySignatureRef.current = activity;
        },
        onFailed: () => {
          threadRef.current = undefined;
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
    [enabled, guard, identity, threadId, transport, ui],
  );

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
      failure: "Follow-up failed.",
      run: async () => {
        try {
          return await sendMobileWorkTurn({
            transport,
            thread: followUp.thread,
            prompt,
            ...typedClaim,
            attachmentIds: attachments.pending.map((attachment) => attachment.id),
            ...(input.fileMentionPaths === undefined || input.fileMentionPaths.length === 0
              ? {}
              : { fileMentionPaths: input.fileMentionPaths }),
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
        setRun((current) => ({
          turns: [...(current?.turns ?? []), turn],
          hasEarlier: current?.hasEarlier ?? false,
        }));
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
      const page = await loadMobileWorkTurns(transport, threadId, {
        before: String(oldest.requestId),
      });
      if (!guard.isSelected(identity)) return;
      const held = runRef.current;
      // A read that replaced the run while the page loaded makes the page foreign.
      if (held === undefined || String(held.turns[0]?.turnId) !== String(oldest.turnId)) {
        setEarlier("idle");
        return;
      }
      const joined = prependWorkTurns(held, page);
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

  return {
    thread,
    fromMemory: held !== undefined,
    turns,
    hasEarlier: run?.hasEarlier === true,
    earlier,
    loadEarlier,
    toolsChanged,
    live:
      !held &&
      (turns ?? []).some(
        (turn) =>
          turn.status === "accepted" ||
          turn.status === "running" ||
          (turn.status === "waiting" &&
            !(
              turn.failure?.usageLimit !== undefined &&
              parkedStopReleased(thread ?? {}, String(turn.turnId))
            )),
      ),
    refresh,
    sendFollowUp,
    pendingAttachments: attachments.pending,
    attach: attachments.attach,
    pasteImage: attachments.pasteImage,
    receiveStagedAttachments: attachments.receiveStaged,
    removeAttachment: attachments.remove,
    attachmentsSent: attachments.sent,
  };
}
