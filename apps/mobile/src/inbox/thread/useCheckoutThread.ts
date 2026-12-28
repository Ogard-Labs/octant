import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  loadMobileCheckoutConversation,
  loadMobileCheckoutThreadView,
  MobileInboxFailure,
  readMobileCheckoutNewestTurn,
  sendMobileCheckoutTurn,
  type MobileCheckoutConversation,
} from "@octant/client-runtime";
import type {
  ThreadWithCheckout,
  CheckoutThreadView,
  ComputerUseDestinationSelection,
} from "@octant/contracts";
import { parkedStopReleased, refreshNewestTurns } from "@octant/domain";
import {
  isCheckoutTurnUnderWay,
  loadCheckoutConversationPage,
  looksForTurnStartedElsewhere,
  refreshesForNewestTurn,
  rereadsCheckoutThread,
} from "./checkoutConversationPage";
import { growRunningReply, keepUnchangedTurns, withAcceptedTurn } from "./codeLiveTurn";
import { runCodeOperationFollow, type CodeFollowPlace } from "./codeOperationFollow";
import type { LoadEarlierState } from "./LoadEarlier";
import { createQuietReads } from "./quietReads";
import { runLoad, runMutation } from "./runMutation";
import type { LiveRefreshOutcome, RefreshOptions, ThreadHookInput } from "./threadTypes";
import { useRecentThread } from "./useRecentThread";
import { useThreadAttachments } from "./useThreadAttachments";
import { t } from "../../language/translate";

/** Longest the thread's own record goes unread while a turn is live. */
export const CODE_RECORD_REFRESH_INTERVAL_MS = 6_000;

type ShownTurn = MobileCheckoutConversation["turns"][number];

/**
 * The conversation after another read of the same range. While the reader holds
 * earlier pages, the page is joined onto them when its first turn is one the
 * phone holds; otherwise the two runs cannot be shown to touch and the page
 * replaces them. Turns that read the same are kept as they were.
 */
function joinConversationPage(
  held: MobileCheckoutConversation | undefined,
  read: MobileCheckoutConversation,
): MobileCheckoutConversation {
  // A detached search page can also have earlier turns loaded above it.
  // It may join only to a read ending at the same anchor.
  if (
    held === undefined ||
    held.hasLater !== read.hasLater ||
    (held.hasLater && held.turns.at(-1)?.operationId !== read.turns.at(-1)?.operationId)
  )
    return read;
  const joined = refreshNewestTurns(held.turns, read.turns, (turn) => turn.operationId);
  if (joined.kind === "replaced") return keepUnchangedTurns(held, read);
  const earlierHeld = joined.turns.length > read.turns.length;
  return keepUnchangedTurns(held, {
    turns: joined.turns,
    hasEarlier: earlierHeld ? held.hasEarlier : read.hasEarlier,
    hasLater: read.hasLater,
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
        `${turn.operationId}:${turn.status}:${turn.updatedAt}:${turn.reply.length}:${turn.steps.length}`,
    )
    .join("|");
}

/**
 * The selected checkout thread. `focusOperationId` is a message search hit's
 * provider turn: when it is older than the newest page, the thread opens on
 * the page ending with it, anchored there across refreshes until the reader
 * jumps to the latest turns or sends a follow-up.
 */
export function useCheckoutThread(
  input: ThreadHookInput,
  focusOperationId?: string,
  focusNonce?: number,
) {
  const { transport, target, guard, ui, gate, prompt, setPrompt } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === THREAD_ROUTE.checkout;
  const [record, setRecord] = useState<{
    readonly identity: string;
    readonly thread: ThreadWithCheckout;
    readonly checkoutKind: CheckoutThreadView["checkout"]["kind"];
  }>();
  const currentRecord = record?.identity === identity ? record : undefined;
  const [loadedConversation, setConversation] = useState<MobileCheckoutConversation | undefined>();
  const liveConversation = currentRecord && loadedConversation;
  const anchor = useRef<string | undefined>(undefined);
  // Until the host supplies the turn, its local prompt and live words belong
  // only to this screen. Never store that partial page as a recent view.
  const awaitingSnapshot = useRef<string | undefined>(undefined);
  const recent = useRecentThread(
    input,
    awaitingSnapshot.current === undefined
      ? currentRecord &&
          liveConversation && {
            mode: THREAD_ROUTE.checkout,
            thread: currentRecord.thread,
            checkoutKind: currentRecord.checkoutKind,
            conversation: liveConversation,
            anchor: anchor.current,
          }
      : undefined,
  );
  const held = recent?.mode === THREAD_ROUTE.checkout ? recent : undefined;
  const checkoutThread = currentRecord?.thread ?? held?.thread;
  const conversation = liveConversation ?? held?.conversation;
  const [toolsChanged, setToolsChanged] = useState(false);
  const [earlier, setEarlier] = useState<LoadEarlierState>("idle");
  // Whether the newest turn's operation frames are arriving, which stands in
  // for the window reads that otherwise follow a running turn.
  const [following, setFollowing] = useState(false);
  // The computer went silent under the frames, until a read lands.
  const [outOfReach, setOutOfReach] = useState(false);
  // How far each running turn was followed, so one that waited for the person,
  // or a new connection, goes on from there and not from its first word.
  const followPlace = useRef<{ readonly operationId: string; readonly place: CodeFollowPlace }>(
    undefined,
  );
  const attachments = useThreadAttachments(THREAD_ROUTE.checkout, input);
  // What the last reads of this thread showed, so a live tick reads the
  // conversation alone and the record only when it can have changed.
  const checkoutThreadRef = useRef<ThreadWithCheckout | undefined>(undefined);
  checkoutThreadRef.current = checkoutThread;
  // What the screen shows now, for the reads and the follow loop that join onto it.
  const shown = useRef(conversation);
  shown.current = conversation;
  const lastRecordReadAt = useRef(0);
  const lastStateSignature = useRef<string | undefined>(undefined);
  const lastActivitySignature = useRef<string | undefined>(undefined);
  // The text of the parts shown, which is not asked for again.
  const knownText = useRef<ReadonlyMap<string, string> | undefined>(undefined);
  // Bumped whenever the reader leaves a page (Jump to latest, a follow-up). The
  // selected-thread guard lets reads of one thread overlap, so a read of the
  // page left behind could otherwise land last and put it back.
  const pageGeneration = useRef(0);
  // Reads of one thread may overlap (a person's own refresh beside a quiet
  // one), so each is numbered as it starts, and one that started before what is
  // shown is dropped instead of putting older turns back.
  const readsStarted = useRef(0);
  const shownPageRead = useRef(0);
  const shownRecordRead = useRef(0);
  // A search hit is looked for on the next load: the thread's first, or the
  // one a new hit in the open thread asks for. The screen stays mounted for a
  // second hit in it (an iPad's column), so its draft and files stay too.
  const focus = useRef(focusOperationId);
  focus.current = focusOperationId;
  const pendingFocus = useRef<string | undefined>(focusOperationId);

  useEffect(() => {
    awaitingSnapshot.current = undefined;
    followPlace.current = undefined;
    setRecord(undefined);
    setConversation(undefined);
    setEarlier("idle");
    setFollowing(false);
    setOutOfReach(false);
    setToolsChanged(false);
    checkoutThreadRef.current = held?.thread;
    lastRecordReadAt.current = 0;
    lastStateSignature.current = undefined;
    lastActivitySignature.current = undefined;

    pendingFocus.current = focus.current;
    pageGeneration.current += 1;
  }, [identity]);

  useEffect(() => {
    if (liveConversation) return;
    knownText.current = held?.conversation.text;
    anchor.current = focus.current === undefined ? held?.anchor : undefined;
  }, [held, liveConversation, identity]);

  // Remembered at once, since a read or a frame can land before the next render.
  const show = useCallback((next: MobileCheckoutConversation) => {
    shown.current = next;
    knownText.current = next.text;
    setConversation(next);
  }, []);

  const read = useCallback(
    async (options?: RefreshOptions): Promise<LiveRefreshOutcome | undefined> => {
      if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
        return undefined;
      }
      const generation = pageGeneration.current;
      const started = (readsStarted.current += 1);
      // A live tick reads the conversation alone. The record is read on open,
      // on a refresh the person or the screen asked for, when a turn changed
      // state, and every few seconds, because a settled thread's record can
      // change without a turn doing so.
      const recordKnown =
        options?.transcriptOnly === true &&
        checkoutThreadRef.current !== undefined &&
        String(checkoutThreadRef.current.id) === threadId;
      const recordDue =
        !recordKnown || Date.now() - lastRecordReadAt.current >= CODE_RECORD_REFRESH_INTERVAL_MS;
      const readPage = () =>
        loadCheckoutConversationPage(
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
        failure: t("Could not load the thread."),
        load: async () => {
          if (!recordDue) {
            const page = await readPage();
            if (turnStateSignature(page.loaded.turns) === lastStateSignature.current) {
              return [undefined as CheckoutThreadView | undefined, page] as const;
            }
            return [await loadMobileCheckoutThreadView(transport, threadId), page] as const;
          }
          const [view, page] = await Promise.all([
            loadMobileCheckoutThreadView(transport, threadId),
            readPage(),
          ]);
          return [view as CheckoutThreadView | undefined, page] as const;
        },
        onLoaded: ([view, { loaded, anchoredAt }]) => {
          setOutOfReach(false);
          if (view !== undefined && started > shownRecordRead.current) {
            shownRecordRead.current = started;
            lastRecordReadAt.current = Date.now();
            setRecord({ identity, thread: view.thread, checkoutKind: view.checkout.kind });
          }
          if (generation !== pageGeneration.current || started < shownPageRead.current)
            return "dropped";
          // A read can reach the projection before the accepted operation.
          // Do not lose it to a stale quiet read. A manual refresh still wins.
          if (
            options?.quiet === true &&
            awaitingSnapshot.current !== undefined &&
            !loaded.turns.some((turn) => turn.operationId === awaitingSnapshot.current)
          )
            return "dropped";
          awaitingSnapshot.current = undefined;
          shownPageRead.current = started;
          pendingFocus.current = undefined;
          anchor.current = anchoredAt;
          lastStateSignature.current = turnStateSignature(loaded.turns);
          const activity = turnActivitySignature(loaded.turns);
          outcome = activity === lastActivitySignature.current ? "unchanged" : "changed";
          lastActivitySignature.current = activity;
          show(joinConversationPage(shown.current, loaded));
          return undefined;
        },
        onFailed: () => {
          // A newer read answered meanwhile, and what it brought stays.
          if (started < shownPageRead.current) return "superseded";
          awaitingSnapshot.current = undefined;
          setRecord(undefined);
          setConversation(undefined);
          lastRecordReadAt.current = 0;
          lastStateSignature.current = undefined;
          lastActivitySignature.current = undefined;
          knownText.current = undefined;
          return undefined;
        },
      });
      if (result === "failed") return "failed";
      return result === "stale" ? undefined : outcome;
    },
    [enabled, guard, identity, show, threadId, transport, ui],
  );
  const readRef = useRef(read);
  readRef.current = read;
  const quietReads = useMemo(
    () =>
      createQuietReads<LiveRefreshOutcome>(
        (options) => readRef.current({ ...options, quiet: true }),
        "failed",
      ),
    // Another thread or connection does not wait for a read of the one before.
    [identity, transport],
  );
  useEffect(() => () => quietReads.cancel(), [quietReads]);
  /** Read the thread again: at once when the person asks, in turn when the screen does. */
  const refresh = useCallback(
    (options?: RefreshOptions) =>
      options?.quiet === true ? quietReads.ask(options) : read(options),
    [quietReads, read],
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
    awaitingSnapshot.current = undefined;
    pendingFocus.current = focusOperationId;
    anchor.current = undefined;
    pageGeneration.current += 1;
    // The person's own tap: it does not wait behind a read of the page they left.
    void read({ quiet: true });
  }, [focusNonce, focusOperationId, read]);

  const sendFollowUp = async (options?: {
    readonly toolCatalogHandoff?: boolean;
    readonly computerUseDestination?: ComputerUseDestinationSelection;
  }) => {
    const typedClaim = typedClaimFor(input.typedScope, prompt);
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    if (held) return;
    const generation = pageGeneration.current;
    setToolsChanged(false);
    return runMutation({
      guard,
      identity,
      gate,
      ui,
      failure: t("Follow-up failed."),
      run: async () => {
        try {
          return await sendMobileCheckoutTurn({
            transport,
            threadId,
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
      onDone: (accepted) => {
        if (accepted === undefined) return;
        setPrompt("");
        setToolsChanged(false);
        attachments.sent();
        if (generation !== pageGeneration.current) return;
        anchor.current = undefined;
        pendingFocus.current = undefined;
        pageGeneration.current += 1;
        // The host already gave us the operation to follow. Do not hold
        // the first words or the mutation gate behind a conversation read.
        const page = shown.current;
        if (
          accepted.state === "running" &&
          page &&
          !page.turns.some((turn) => turn.operationId === accepted.operationId)
        ) {
          awaitingSnapshot.current = accepted.operationId;
          show(withAcceptedTurn(page, accepted.operationId, prompt.trim()));
        }
        // A missed refresh must never ask the person to re-send an accepted turn.
        void read({ quiet: true });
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
    const newest = await readMobileCheckoutNewestTurn(transport, threadId).catch(() => undefined);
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
      const page = await loadMobileCheckoutConversation(transport, threadId, {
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
      const joined: MobileCheckoutConversation = {
        turns: [...page.turns.filter((turn) => !have.has(turn.operationId)), ...current.turns],
        hasEarlier: page.hasEarlier,
        hasLater: current.hasLater,
        text: new Map([...page.text, ...current.text]),
      };
      show(joined);
      setEarlier("idle");
    } catch {
      if (guard.isSelected(identity)) setEarlier("failed");
    }
  }, [earlier, enabled, guard, identity, show, threadId, transport]);

  // A running newest turn grows from its operation frames, which the computer
  // sends as they are journaled, instead of the conversation window re-read
  // every few hundred milliseconds. The window is read when a frame changed
  // something the frames do not carry, when the turn ends, and when the host
  // cannot continue the replay. A covered screen follows nothing, and goes on
  // from the same frame when it is in front again.
  const newestTurn = conversation?.turns.at(-1);
  const followedOperation =
    enabled &&
    input.shown !== false &&
    !held &&
    conversation?.hasLater === false &&
    newestTurn?.status === "incomplete"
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
      ...(followPlace.current?.operationId === followedOperation
        ? { from: followPlace.current.place }
        : {}),
      onPlace: (place) => {
        followPlace.current = { operationId: followedOperation, place };
      },
      onText: (text) => {
        if (!guard.isSelected(identity)) return;
        const held = shown.current;
        const grown =
          held === undefined ? undefined : growRunningReply(held, followedOperation, text);
        if (grown !== undefined) show(grown);
      },
      onNeedsRead: () => void refreshRef.current({ quiet: true, transcriptOnly: true }),
      onEnded: () => undefined,
      onUnsupported: () => undefined,
      onFollowing: (value, silent) => {
        if (!guard.isSelected(identity)) return;
        setFollowing(value);
        setOutOfReach(silent);
      },
    });
    return () => {
      controller.abort();
      setFollowing(false);
    };
  }, [followedOperation, guard, identity, show, threadId, transport]);

  const turns = conversation?.turns;
  const runningTurn =
    held || conversation === undefined
      ? undefined
      : conversation.turns.findLast(
          (turn) =>
            isCheckoutTurnUnderWay(conversation, turn) &&
            !(
              turn.usageLimit !== undefined &&
              parkedStopReleased(checkoutThread ?? {}, turn.operationId)
            ),
        );
  return {
    policy: checkoutThread?.executionPolicy,
    thread: checkoutThread,
    fromMemory: held !== undefined,
    checkoutKind: currentRecord?.checkoutKind ?? held?.checkoutKind,
    conversation,
    turns,
    toolsChanged,
    /** The turn Stop ends and the working pill times; undefined when none is under way. */
    runningTurn,
    live: runningTurn !== undefined,
    // While the frames arrive, a running turn needs no window reads; a turn
    // waiting for the person still does.
    rereads:
      !held &&
      rereadsCheckoutThread(turns ?? []) &&
      !(following && !(turns ?? []).some((turn) => turn.status === "waiting")),
    outOfReach,
    earlier,
    loadEarlier,
    looksForNewTurn: !held && looksForTurnStartedElsewhere(conversation),
    noticeTurnStartedElsewhere,
    refresh,
    jumpToLatest,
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
