import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadMobileWorkThread,
  loadMobileWorkTranscript,
  MobileInboxFailure,
  sendMobileWorkTurn,
} from "@octant/client-runtime";
import type { ComputerUseDestinationSelection, WorkThread, WorkTurnState } from "@octant/contracts";
import { parkedStopReleased } from "@octant/domain";
import { runLoad, runMutation } from "./runMutation";
import type { LiveRefreshOutcome, RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useThreadAttachments } from "./useThreadAttachments";
import { workFollowUpTarget } from "./workFollowUpTarget";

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

export function useWorkThread(input: ThreadHookInput) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === "work";
  const [thread, setThread] = useState<WorkThread | undefined>();
  const threadRef = useRef<WorkThread | undefined>(undefined);
  threadRef.current = thread;
  const lastMetadataReadAtRef = useRef(0);
  const lastTurnsSignatureRef = useRef<string | undefined>(undefined);
  const lastActivitySignatureRef = useRef<string | undefined>(undefined);
  const [turns, setTurns] = useState<ReadonlyArray<WorkTurnState> | undefined>();
  const [toolsChanged, setToolsChanged] = useState(false);
  const attachments = useThreadAttachments("work", input);

  useEffect(() => {
    threadRef.current = undefined;
    lastMetadataReadAtRef.current = 0;
    lastTurnsSignatureRef.current = undefined;
    lastActivitySignatureRef.current = undefined;
    setThread(undefined);
    setTurns(undefined);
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
      const result = await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: "Could not load the Work thread.",
        load: async () => {
          if (!metadataDue) {
            const transcript = await loadMobileWorkTranscript(transport, threadId);
            const signature = workTurnsStateSignature(transcript.turns);
            if (lastTurnsSignatureRef.current === signature) {
              return [undefined as WorkThread | undefined, transcript, signature] as const;
            }
            const loaded = await loadMobileWorkThread(transport, threadId);
            return [loaded as WorkThread | undefined, transcript, signature] as const;
          }
          const [loaded, transcript] = await Promise.all([
            loadMobileWorkThread(transport, threadId),
            loadMobileWorkTranscript(transport, threadId),
          ]);
          return [
            loaded as WorkThread | undefined,
            transcript,
            workTurnsStateSignature(transcript.turns),
          ] as const;
        },
        onLoaded: ([loaded, transcript, signature]) => {
          lastTurnsSignatureRef.current = signature;
          if (loaded !== undefined) {
            lastMetadataReadAtRef.current = Date.now();
            setThread(loaded);
          }
          setTurns(transcript.turns);
          const activity = workTurnsActivitySignature(transcript.turns);
          outcome = activity === lastActivitySignatureRef.current ? "unchanged" : "changed";
          lastActivitySignatureRef.current = activity;
        },
        onFailed: () => {
          threadRef.current = undefined;
          lastMetadataReadAtRef.current = 0;
          lastTurnsSignatureRef.current = undefined;
          lastActivitySignatureRef.current = undefined;
          setThread(undefined);
          setTurns(undefined);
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
        setTurns((current) => [...(current ?? []), turn]);
        setPrompt("");
        setToolsChanged(false);
        attachments.sent();
      },
    });
  };

  return {
    thread,
    turns,
    toolsChanged,
    live: (turns ?? []).some(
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
