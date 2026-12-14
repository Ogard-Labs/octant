import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadMobileCodeConversation,
  loadMobileCodeThread,
  MobileInboxFailure,
  readMobileCodeNewestTurn,
  sendMobileCodeTurn,
  type MobileCodeConversation,
} from "@octant/client-runtime";
import type { CodeThread, ComputerUseDestinationSelection } from "@octant/contracts";
import { parkedStopReleased, refreshNewestTurns } from "@octant/domain";
import {
  loadCodeConversationPage,
  looksForTurnStartedElsewhere,
  refreshesForNewestTurn,
  rereadsCodeThread,
} from "./codeConversationPage";
import { growRunningReply, keepUnchangedTurns } from "./codeLiveTurn";
import { runCodeOperationFollow } from "./codeOperationFollow";
import type { LoadEarlierState } from "./LoadEarlier";
import { runLoad, runMutation, sendThenReload } from "./runMutation";
import type { LiveRefreshOutcome, RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useThreadAttachments } from "./useThreadAttachments";

/** Longest the thread's own record goes unread while a turn is live. */
export const CODE_RECORD_REFRESH_INTERVAL_MS = 6_000;

type ShownTurn = MobileCodeConversation["turns"][number];

/**
 * The conversation after a read of the newest page. While the reader holds
 * earlier pages, the page is joined onto them when its first turn is one the
 * phone holds; otherwise the two runs cannot be shown to touch and the page
 * replaces them. Turns that read the same are kept as they were.
 */
function joinNewestPage(
  held: MobileCodeConversation | undefined,
  read: MobileCodeConversation,
): MobileCodeConversation {
  if (held === undefined || held.hasLater) return read;
  const joined = refreshNewestTurns(held.turns, read.turns, (turn) => turn.operationId);
  if (joined.kind === "replaced") return keepUnchangedTurns(held, read);
  const earlierHeld = joined.turns.length > read.turns.length;
  return keepUnchangedTurns(held, {
    turns: joined.turns,
    hasEarlier: earlierHeld ? held.hasEarlier : read.hasEarlier,
    hasLater: false,
    text: earlierHeld ? new Map([...held.text, ...read.text]) : read.text,
  });
}

/**
 * What changes the thread's record: which turns exist, how each stands, and
 * whether one is parked at a usage limit. The record (title, execution policy,
 * the limit's resume state) is read again when this differs.
 */
function turnStateSignature(turns: ReadonlyArray<ShownTurn>): string {
  return turns
    .map(
      (turn) =>
        `${turn.operationId}:${turn.status}:${turn.usageLimit === undefined ? "" : "usage-limit"}`,
    )
    .join("|");
}

/** Anything a person would see move: the state signature plus how much each turn shows. */
function turnActivitySignature(turns: ReadonlyArray<ShownTurn>): string {
  return turns
    .map(
      (turn) =>
        `${turn.operationId}:${turn.status}:${turn.updatedAt}:${turn.assistant.join("").length}:${turn.steps.length}`,
    )
    .join("|");
}

/**
 * The selected Code thread. `focusOperationId` is a message search hit's
 * provider turn: when it is older than the newest page, the thread opens on
 * the page ending with it, anchored there across refreshes until the reader
 * jumps to the latest turns or sends a follow-up.
 */
export function useCodeThread(
  input: ThreadHookInput,
  focusOperationId?: string,
  focusNonce?: number,
) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === "code";
  const [policy, setPolicy] = useState<string | undefined>();
  const [codeThread, setCodeThread] = useState<CodeThread | undefined>();
  const [conversation, setConversation] = useState<MobileCodeConversation | undefined>();
  const [toolsChanged, setToolsChanged] = useState(false);
  const [earlier, setEarlier] = useState<LoadEarlierState>("idle");
  // Whether the newest turn's operation frames are arriving, which stands in
  // for the window reads that otherwise follow a running turn.
  const [following, setFollowing] = useState(false);
  const [threadModel, setThreadModel] = useState<
    { readonly providerInstanceId: string; readonly modelId: string } | undefined
  >();
  const attachments = useThreadAttachments("code", input);
  // What the last reads of this thread showed, so a live tick reads the
  // conversation alone and the record only when it can have changed.
  const codeThreadRef = useRef<CodeThread | undefined>(undefined);
  codeThreadRef.current = codeThread;
  // What the screen shows now, for the reads and the follow loop that join onto it.
  const shown = useRef(conversation);
  shown.current = conversation;
  const lastRecordReadAt = useRef(0);
  const lastStateSignature = useRef<string | undefined>(undefined);
  const lastActivitySignature = useRef<string | undefined>(undefined);
  // The text of the parts shown; a finished turn's text is not asked for again.
  const knownText = useRef<ReadonlyMap<string, string> | undefined>(undefined);
  // The provider turn the shown page ends with, while it is not the newest.
  const anchor = useRef<string | undefined>(undefined);
  // Bumped whenever the reader leaves a page (Jump to latest, a follow-up). The
  // selected-thread guard lets reads of one thread overlap, so a read of the
  // page left behind could otherwise land last and put it back.
  const pageGeneration = useRef(0);
  // A search hit is looked for on the next load: the thread's first, or the
  // one a new hit in the open thread asks for. The screen stays mounted for a
  // second hit in it (an iPad's column), so its draft and files stay too.
  const focus = useRef(focusOperationId);
  focus.current = focusOperationId;
  const pendingFocus = useRef<string | undefined>(focusOperationId);

  useEffect(() => {
    setPolicy(undefined);
    setCodeThread(undefined);
    setConversation(undefined);
    setEarlier("idle");
    setFollowing(false);
    setToolsChanged(false);
    setThreadModel(undefined);
    codeThreadRef.current = undefined;
    lastRecordReadAt.current = 0;
    lastStateSignature.current = undefined;
    lastActivitySignature.current = undefined;
    knownText.current = undefined;
    anchor.current = undefined;
    pendingFocus.current = focus.current;
    pageGeneration.current += 1;
  }, [identity]);

  const refresh = useCallback(
    async (options?: RefreshOptions): Promise<LiveRefreshOutcome | undefined> => {
      if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
        return undefined;
      }
      const generation = pageGeneration.current;
      // A live tick reads the conversation alone. The record is read on open,
      // on a refresh the person or the screen asked for, when a turn changed
      // state, and every few seconds, because a settled thread's record can
      // change without a turn doing so.
      const recordKnown =
        options?.transcriptOnly === true &&
        codeThreadRef.current !== undefined &&
        String(codeThreadRef.current.id) === threadId;
      const recordDue =
        !recordKnown || Date.now() - lastRecordReadAt.current >= CODE_RECORD_REFRESH_INTERVAL_MS;
      const readPage = () =>
        loadCodeConversationPage(
          transport,
          threadId,
          anchor.current,
          pendingFocus.current,
          knownText.current,
        );
      let outcome: LiveRefreshOutcome = "unchanged";
      const result = await runLoad({
        guard,
        identity,
        quiet: options?.quiet === true,
        ui,
        failure: "Could not load the Code thread.",
        load: async () => {
          if (!recordDue) {
            const page = await readPage();
            if (turnStateSignature(page.loaded.turns) === lastStateSignature.current) {
              return [undefined as CodeThread | undefined, page] as const;
            }
            return [await loadMobileCodeThread(transport, threadId), page] as const;
          }
          const [thread, page] = await Promise.all([
            loadMobileCodeThread(transport, threadId),
            readPage(),
          ]);
          return [thread as CodeThread | undefined, page] as const;
        },
        onLoaded: ([thread, { loaded, anchoredAt }]) => {
          if (thread !== undefined) {
            lastRecordReadAt.current = Date.now();
            setPolicy(thread.executionPolicy);
            setCodeThread(thread);
            setThreadModel({
              providerInstanceId: String(thread.providerInstanceId),
              modelId: String(thread.modelId),
            });
          }
          if (generation !== pageGeneration.current) return;
          pendingFocus.current = undefined;
          anchor.current = anchoredAt;
          lastStateSignature.current = turnStateSignature(loaded.turns);
          const activity = turnActivitySignature(loaded.turns);
          outcome = activity === lastActivitySignature.current ? "unchanged" : "changed";
          lastActivitySignature.current = activity;
          const next = joinNewestPage(anchoredAt === undefined ? shown.current : undefined, loaded);
          knownText.current = next.text;
          setConversation(next);
        },
        onFailed: () => {
          setPolicy(undefined);
          setCodeThread(undefined);
          setConversation(undefined);
          lastRecordReadAt.current = 0;
          lastStateSignature.current = undefined;
          lastActivitySignature.current = undefined;
          knownText.current = undefined;
        },
      });
      if (result === "failed") return "failed";
      return result === "stale" ? undefined : outcome;
    },
    [enabled, guard, identity, threadId, transport, ui],
  );

  // A new hit (or the same hit tapped again) loads its page; the thread opened
  // again with no hit (its row tapped) leaves an older page for the newest, as
  // a fresh open does.
  const lookedFor = useRef(focusOperationId);
  const lookedForNonce = useRef(focusNonce);
  useEffect(() => {
    const focusChanged = focusOperationId !== lookedFor.current;
    const retapped = focusNonce !== undefined && focusNonce !== lookedForNonce.current;
    if (!focusChanged && !retapped) return;
    lookedFor.current = focusOperationId;
    lookedForNonce.current = focusNonce;
    pendingFocus.current = focusOperationId;
    anchor.current = undefined;
    pageGeneration.current += 1;
    void refresh({ quiet: true });
  }, [focusNonce, focusOperationId, refresh]);

  const sendFollowUp = async (options?: {
    readonly toolCatalogHandoff?: boolean;
    readonly computerUseDestination?: ComputerUseDestinationSelection;
  }) => {
    const typedClaim = typedClaimFor(input.typedScope, prompt);
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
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
          return await sendThenReload({
            send: () =>
              sendMobileCodeTurn({
                transport,
                threadId,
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
              }),
            onSent: () => {
              if (!guard.isSelected(identity)) return;
              setPrompt("");
              setToolsChanged(false);
              attachments.sent();
              // The reply arrives at the newest turns, so the reader goes there.
              anchor.current = undefined;
              pageGeneration.current += 1;
            },
            reload: () => loadMobileCodeConversation(transport, threadId),
          });
        } catch (cause) {
          if (cause instanceof MobileInboxFailure && cause.category === "tools-changed") {
            setToolsChanged(true);
            return undefined;
          }
          throw cause;
        }
      },
      onDone: (loaded) => {
        if (loaded === undefined) return;
        knownText.current = loaded.text;
        setConversation(loaded);
      },
    });
  };

  /**
   * One light look at the newest turn; a turn the shown page does not have,
   * even one that already finished, brings one refresh, after which a running
   * turn's page re-reads itself.
   */
  const noticeTurnStartedElsewhere = useCallback(async () => {
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    const newest = await readMobileCodeNewestTurn(transport, threadId).catch(() => undefined);
    const page = shown.current;
    if (
      page !== undefined &&
      refreshesForNewestTurn(page, newest) &&
      guard.isSelected(identity) &&
      anchor.current === undefined
    ) {
      await refresh({ quiet: true });
    }
  }, [enabled, guard, identity, refresh, threadId, transport]);

  const jumpToLatest = useCallback(async () => {
    anchor.current = undefined;
    pendingFocus.current = undefined;
    pageGeneration.current += 1;
    await refresh();
  }, [refresh]);

  /** Put the page of turns before the oldest one shown above the turns held. */
  const loadEarlier = useCallback(async () => {
    const held = shown.current;
    const oldest = held?.turns[0];
    if (
      !enabled ||
      transport === undefined ||
      identity === undefined ||
      threadId === undefined ||
      held === undefined ||
      oldest === undefined ||
      earlier === "loading"
    ) {
      return;
    }
    setEarlier("loading");
    try {
      const page = await loadMobileCodeConversation(transport, threadId, {
        before: oldest.operationId,
        knownText: held.text,
      });
      if (!guard.isSelected(identity)) return;
      const current = shown.current;
      // A read that replaced the run while the page loaded makes the page foreign.
      if (current === undefined || current.turns[0]?.operationId !== oldest.operationId) {
        setEarlier("idle");
        return;
      }
      const have = new Set(current.turns.map((turn) => turn.operationId));
      const joined: MobileCodeConversation = {
        turns: [...page.turns.filter((turn) => !have.has(turn.operationId)), ...current.turns],
        hasEarlier: page.hasEarlier,
        hasLater: current.hasLater,
        text: new Map([...page.text, ...current.text]),
      };
      knownText.current = joined.text;
      setConversation(joined);
      setEarlier("idle");
    } catch {
      if (guard.isSelected(identity)) setEarlier("failed");
    }
  }, [earlier, enabled, guard, identity, threadId, transport]);

  // A running newest turn grows from its operation frames, read after a
  // cursor, instead of the conversation window re-read every few hundred
  // milliseconds. The window is read when a frame changed something the
  // frames do not carry, when the turn ends, and when the host cannot
  // continue the replay.
  const newestTurn = conversation?.turns.at(-1);
  const followedOperation =
    enabled && conversation?.hasLater === false && newestTurn?.status === "incomplete"
      ? newestTurn.operationId
      : undefined;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (
      followedOperation === undefined ||
      transport === undefined ||
      identity === undefined ||
      threadId === undefined
    ) {
      return;
    }
    const controller = new AbortController();
    void runCodeOperationFollow({
      transport,
      threadId,
      operationId: followedOperation,
      signal: controller.signal,
      onText: (text) => {
        if (!guard.isSelected(identity)) return;
        const held = shown.current;
        const grown =
          held === undefined ? undefined : growRunningReply(held, followedOperation, text);
        if (grown !== undefined) setConversation(grown);
      },
      onNeedsRead: () => void refreshRef.current({ quiet: true, transcriptOnly: true }),
      onEnded: () => undefined,
      onUnsupported: () => undefined,
      onFollowing: (value) => {
        if (guard.isSelected(identity)) setFollowing(value);
      },
    });
    return () => {
      controller.abort();
      setFollowing(false);
    };
  }, [followedOperation, guard, identity, threadId, transport]);

  const turns = conversation?.turns;
  return {
    policy,
    thread: codeThread,
    conversation,
    turns,
    toolsChanged,
    live: (turns ?? []).some(
      (turn) =>
        turn.status === "waiting" &&
        !(turn.usageLimit !== undefined && parkedStopReleased(codeThread ?? {}, turn.operationId)),
    ),
    // While the frames arrive, a running turn needs no window reads; a turn
    // waiting for the person still does.
    rereads:
      rereadsCodeThread(turns ?? []) &&
      !(following && !(turns ?? []).some((turn) => turn.status === "waiting")),
    earlier,
    loadEarlier,
    looksForNewTurn: looksForTurnStartedElsewhere(conversation),
    noticeTurnStartedElsewhere,
    refresh,
    jumpToLatest,
    sendFollowUp,
    threadModel,
    pendingAttachments: attachments.pending,
    attach: attachments.attach,
    pasteImage: attachments.pasteImage,
    receiveStagedAttachments: attachments.receiveStaged,
    removeAttachment: attachments.remove,
    attachmentsSent: attachments.sent,
  };
}
