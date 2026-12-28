import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  editMobileQueuedMessage,
  loadMobileMessageQueue,
  moveMobileQueuedMessage,
  pauseMobileMessageQueue,
  queueMobileMessage,
  removeMobileQueuedMessage,
  resumeMobileMessageQueue,
  sendMobileQueuedMessageNow,
  type MobileQueueChangeResult,
  type MobileRemoteTransport,
  type MobileSendResult,
  type MobileStopResult,
} from "@octant/client-runtime";
import type { SideChatDraftReturnReference, ThreadMessageQueueSnapshot } from "@octant/contracts";
import { MOBILE_COPY } from "../../copy";
import { hapticFailure, hapticSuccess } from "../../ui/haptics";
import { messageIdentity, type UnansweredMessage } from "../threadDrafts";
import { runMutation } from "./runMutation";
import { STEERING_COPY } from "./steeringCopy";
import type { ThreadHookInput } from "./threadTypes";
import { t } from "../../language/translate";

// The queue empties as turns end, so it is read as often as the transcript is.
const QUEUE_REFRESH_MS = 4_000;
/** The computer offers a message to the running turn just after it takes it, so its answer cannot say yet. */
const SENT_READ_MS = 1_000;

const HOLD_WORDS: Readonly<Partial<Record<string, string>>> = STEERING_COPY.held;

/** A held queue sends and resumes nothing, and says why in the words shown above it. */
async function tellingWhyHeld(
  answer: Promise<MobileQueueChangeResult>,
): Promise<MobileQueueChangeResult> {
  const result = await answer;
  if (result.status !== "refused" || result.reason === undefined) return result;
  return { ...result, message: HOLD_WORDS[result.reason] ?? result.message };
}

export interface TurnControl {
  /** The computer's own queue; undefined where this phone may not read or use one. */
  readonly queue: ThreadMessageQueueSnapshot | undefined;
  /**
   * The computer has not said yet whether this phone may use its queue. No
   * queue after it has answered is a no.
   */
  readonly queueUnread: boolean;
  /** A change to the queue is on its way. */
  readonly pending: boolean;
  /** The message just sent, until the queue has said what becomes of it. */
  readonly settling: string | undefined;
  /** What the queue says became of the message sent last, once it has; for a screen reader. */
  readonly sentWords: string | undefined;
  /**
   * Sends the draft through the queue; `typedByPerson` when the person typed it
   * on this phone, `timing` to keep it out of the turn that runs.
   */
  readonly queueMessage: (typedByPerson: boolean, timing?: "next-turn") => Promise<void>;
  readonly removeQueued: (messageId: string) => Promise<void>;
  /** Resolves true once the computer holds the new words. */
  readonly editQueued: (
    messageId: string,
    prompt: string,
    typedByPerson: boolean,
  ) => Promise<boolean>;
  readonly sendQueuedNow: (messageId: string) => Promise<void>;
  readonly moveQueued: (messageId: string, step: -1 | 1) => Promise<void>;
  readonly pauseQueue: () => Promise<void>;
  readonly resumeQueue: () => Promise<void>;
  /** Stops the running turn; undefined while none runs that this phone may stop. */
  readonly stop: (() => Promise<void>) | undefined;
}

/** The running turn's Stop, and what waits behind it. */
export function useTurnControl(
  input: ThreadHookInput & {
    /** A turn runs, so a message waits or steers rather than starting one. */
    readonly live: boolean;
    readonly stopTurn: (() => Promise<MobileStopResult>) | undefined;
    readonly attachmentIds: ReadonlyArray<string>;
    readonly onQueued: () => void;
    /** The thread's message whose answer was lost, if it is still the draft. */
    readonly unanswered: UnansweredMessage | undefined;
    readonly noteUnanswered: (message: UnansweredMessage | undefined) => void;
    /** Sent, and no answer came: kept under its id until the computer says. */
    readonly onUnanswered: (message: {
      readonly id: string;
      readonly text: string;
      readonly typedByPerson: boolean;
      readonly fileMentionPaths?: ReadonlyArray<string>;
      readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
    }) => boolean | Promise<boolean>;
    readonly onStopped: () => void;
  },
): TurnControl {
  const { transport, target, guard, ui, gate, live } = input;
  const identity = target?.identity;
  const mode = target?.mode;
  const threadId = target?.threadId;
  const [queue, setQueue] = useState<ThreadMessageQueueSnapshot | undefined>();
  const [queueUnread, setQueueUnread] = useState(true);
  const [settling, setSettling] = useState<string>();
  const [lastSent, setLastSent] = useState<string>();
  const sentNow = (messageId: string) => {
    setSettling(messageId);
    setLastSent(messageId);
  };
  // One that has left the queue is in the transcript, which speaks for itself.
  const sentItem =
    settling === undefined
      ? queue?.items.find((item) => String(item.messageId) === lastSent)
      : undefined;
  const shown = useRef(identity);
  shown.current = identity;

  const read = useCallback(async () => {
    if (transport === undefined || mode === undefined || threadId === undefined) return;
    try {
      const held = await loadMobileMessageQueue(transport, { mode, threadId });
      if (shown.current !== identity) return;
      setQueue(held);
      setQueueUnread(false);
    } catch {
      // A read that was lost says nothing about the queue, so what was read
      // before stands; taking it as none closed the composer in mid-turn.
    }
  }, [identity, mode, threadId, transport]);

  useEffect(() => {
    setQueue(undefined);
    setQueueUnread(true);
    setSettling(undefined);
    void read();
  }, [read]);
  useEffect(() => {
    if (settling === undefined) return;
    let current = true;
    const timer = setTimeout(() => {
      void read().then(() => {
        if (current) setSettling(undefined);
      });
    }, SENT_READ_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [read, settling]);
  const waiting = (queue?.items.length ?? 0) > 0;
  useEffect(() => {
    if (!live && !waiting) return;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void read();
    }, QUEUE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, read, waiting]);

  // A turn is running, so the screen is busy already and cannot say that a
  // message is on its way: a second press would queue the same words again.
  const changing = useRef(false);
  const [pending, setPending] = useState(false);

  const change = async (
    run: (
      snapshot: ThreadMessageQueueSnapshot,
    ) => Promise<MobileSendResult | MobileQueueChangeResult>,
    failure: string,
    onDone: (status: "queued" | "refused" | "unreachable") => void,
  ) => {
    if (identity === undefined || queue === undefined || changing.current) return;
    changing.current = true;
    setPending(true);
    await runMutation({
      guard,
      identity,
      gate,
      ui,
      failure,
      run: () => run(queue),
      onDone: (result) => {
        if (result.status === "refused" || result.status === "changed") {
          hapticFailure();
          ui.setError(result.message);
          if (result.status === "changed") setQueue(result.snapshot);
          else void read();
          onDone("refused");
          return;
        }
        if (result.status === "withdrawn") return;
        if (result.status === "queued") setQueue(result.snapshot);
        onDone(result.status);
      },
    });
    changing.current = false;
    setPending(false);
  };
  const manage = (
    run: (
      transport: MobileRemoteTransport,
      snapshot: ThreadMessageQueueSnapshot,
    ) => Promise<MobileQueueChangeResult>,
    failure: string,
  ): Promise<void> =>
    transport === undefined || shown.current !== identity
      ? Promise.resolve()
      : change(
          (snapshot) => run(transport, snapshot),
          failure,
          () => undefined,
        );

  return {
    queue,
    queueUnread,
    pending,
    settling,
    sentWords:
      sentItem === undefined
        ? undefined
        : sentItem.steering === true
          ? MOBILE_COPY.queueSteering
          : MOBILE_COPY.queueWaitsForNextTurn,
    queueMessage: async (typedByPerson, timing) => {
      const prompt = input.prompt.trim();
      if (transport === undefined || prompt.length === 0) return;
      // The same words and files again are the same message until the computer
      // has answered for it.
      const mentionPaths =
        (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) &&
        input.fileMentionPaths !== undefined &&
        input.fileMentionPaths.length > 0
          ? input.fileMentionPaths
          : undefined;
      const { sideChatReturns } = input;
      const words = messageIdentity({
        prompt,
        attachmentIds: input.attachmentIds,
        mentionPaths,
        sideChatReturns,
      });
      if (changing.current || shown.current !== identity) return;
      const messageId =
        input.unanswered?.words === words ? input.unanswered.id : globalThis.crypto.randomUUID();
      // Noted before it leaves: the screen may be gone when the answer comes, and
      // the same words are this message until one does.
      input.noteUnanswered({ words, id: messageId });
      await change(
        ({ scope }) =>
          queueMobileMessage({
            transport,
            scope: { mode: scope.mode, threadId: String(scope.threadId) },
            messageId,
            prompt,
            attachmentIds: input.attachmentIds,
            ...(mentionPaths === undefined ? {} : { fileMentionPaths: mentionPaths }),
            ...(timing === undefined ? {} : { timing }),
            ...(sideChatReturns === undefined ? {} : { sideChatReturns }),
            typedByPerson,
          }),
        t("The message could not be queued."),
        (status) => {
          const done = () => {
            input.noteUnanswered(undefined);
            input.setPrompt("");
            input.onQueued();
          };
          if (status === "refused") {
            input.noteUnanswered(undefined);
            return;
          }
          if (status === "unreachable") {
            const settle = (held: boolean) => {
              if (held) done();
              else ui.setError(t("No answer came. Your draft stays here; send it again."));
            };
            const held = input.onUnanswered({
              id: messageId,
              text: prompt,
              typedByPerson,
              ...(mentionPaths === undefined ? {} : { fileMentionPaths: mentionPaths }),
              ...(sideChatReturns === undefined ? {} : { sideChatReturns }),
            });
            // Its files are sealed first, and the words stay until they are.
            if (typeof held === "boolean") settle(held);
            else void held.then(settle);
            return;
          }
          hapticSuccess();
          sentNow(messageId);
          done();
        },
      );
    },
    removeQueued: async (messageId) => {
      if (transport === undefined) return;
      await change(
        (snapshot) => removeMobileQueuedMessage({ transport, snapshot, messageId }),
        t("The message could not be removed."),
        () => undefined,
      );
    },
    editQueued: async (messageId, prompt, typedByPerson) => {
      if (transport === undefined) return false;
      let saved = false;
      await change(
        (snapshot) =>
          editMobileQueuedMessage({ transport, snapshot, messageId, prompt, typedByPerson }),
        t("The message could not be changed."),
        (status) => {
          saved = status === "queued";
        },
      );
      return saved;
    },
    sendQueuedNow: async (messageId) => {
      if (transport === undefined || shown.current !== identity) return;
      await change(
        (snapshot) =>
          tellingWhyHeld(sendMobileQueuedMessageNow({ transport, snapshot, messageId })),
        t("The message could not be sent now."),
        (status) => {
          if (status === "queued") sentNow(messageId);
        },
      );
    },
    moveQueued: (messageId, step) =>
      manage(
        (via, snapshot) => moveMobileQueuedMessage({ transport: via, snapshot, messageId, step }),
        STEERING_COPY.moveFailed,
      ),
    pauseQueue: () =>
      manage(
        (via, snapshot) => pauseMobileMessageQueue({ transport: via, snapshot }),
        STEERING_COPY.pauseFailed,
      ),
    resumeQueue: () =>
      manage(
        (via, snapshot) => tellingWhyHeld(resumeMobileMessageQueue({ transport: via, snapshot })),
        STEERING_COPY.resumeFailed,
      ),
    stop:
      input.stopTurn === undefined || identity === undefined
        ? undefined
        : async () => {
            const { stopTurn } = input;
            if (stopTurn === undefined) return;
            await runMutation({
              guard,
              identity,
              gate,
              ui,
              failure: t("The turn could not be stopped. Nothing changed."),
              run: stopTurn,
              onDone: (result) => {
                if (result.status === "refused") {
                  hapticFailure();
                  ui.setError(result.message);
                  return;
                }
                hapticSuccess();
                input.onStopped();
              },
            });
          },
  };
}
