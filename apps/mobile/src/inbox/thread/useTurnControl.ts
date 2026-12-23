import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  editMobileQueuedMessage,
  loadMobileMessageQueue,
  queueMobileMessage,
  removeMobileQueuedMessage,
  sendMobileQueuedMessageNow,
  textOnlyPrompt,
  type MobileSendResult,
  type MobileStopResult,
  type WaitingApprovalsDeclined,
} from "@octant/client-runtime";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts";
import { hapticFailure, hapticSuccess } from "../../ui/haptics";
import type { UnansweredMessage } from "../threadDrafts";
import { runMutation } from "./runMutation";
import type { ThreadHookInput } from "./threadTypes";

// The queue empties as turns end, so it is read as often as the transcript is.
const QUEUE_REFRESH_MS = 4_000;

const APPROVALS_NOT_DECLINED =
  "A waiting approval could not be declined, or a new one arrived, so this message was not sent. Your draft stays here.";
/** Shown when the draft changed while the waiting approvals were declined. */
const DRAFT_CHANGED_WHILE_DECLINING =
  "The waiting approvals were declined, but your message changed meanwhile, so it was not sent. Send it again when it is ready.";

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
  /** Queues the draft; `typedByPerson` when the person typed it on this phone. */
  readonly queueMessage: (typedByPerson: boolean) => Promise<void>;
  readonly removeQueued: (messageId: string) => Promise<void>;
  /** Resolves true once the computer holds the new words. */
  readonly editQueued: (
    messageId: string,
    prompt: string,
    typedByPerson: boolean,
  ) => Promise<boolean>;
  readonly sendQueuedNow: (messageId: string) => Promise<void>;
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
    }) => boolean;
    readonly onStopped: () => void;
    /**
     * Declines the approvals the thread shows before a message goes now, the
     * message's text the reason where one is taken; undefined where the
     * thread has none to decline (Chat).
     */
    readonly declineApprovals?: (reason: string | undefined) => Promise<WaitingApprovalsDeclined>;
  },
): TurnControl {
  const { transport, target, guard, ui, gate, live } = input;
  const identity = target?.identity;
  const mode = target?.mode;
  const threadId = target?.threadId;
  const [queue, setQueue] = useState<ThreadMessageQueueSnapshot | undefined>();
  const [queueUnread, setQueueUnread] = useState(true);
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
    void read();
  }, [read]);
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
  // The draft as the screen holds it now, read after the declines return.
  const promptNow = useRef(input.prompt);
  promptNow.current = input.prompt;

  // A message sent now declines the waiting approvals first. One the agent
  // took as its reason is done; one that could not decline them all stays.
  const declineFirst = async (reason: string | undefined): Promise<WaitingApprovalsDeclined> => {
    // A paused or held queue keeps the message, so nothing is sent now.
    const held = queue?.paused === true || queue?.holdReason !== undefined;
    if (!live || held || input.declineApprovals === undefined) return "none";
    // What the last try was refused for says nothing of this one, and a message
    // the agent takes as its reason goes through nothing else that clears it.
    ui.setError(undefined);
    changing.current = true;
    setPending(true);
    let declined: WaitingApprovalsDeclined;
    try {
      declined = await input.declineApprovals(reason);
    } finally {
      changing.current = false;
      setPending(false);
    }
    if (declined === "refused") {
      hapticFailure();
      ui.setError(APPROVALS_NOT_DECLINED);
    }
    return declined;
  };
  const change = async (
    run: (snapshot: ThreadMessageQueueSnapshot) => Promise<MobileSendResult>,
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
        if (result.status === "refused") {
          hapticFailure();
          ui.setError(result.message);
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

  return {
    queue,
    queueUnread,
    pending,
    queueMessage: async (typedByPerson) => {
      const prompt = input.prompt.trim();
      if (transport === undefined || prompt.length === 0) return;
      // The same words and files again are the same message until the computer
      // has answered for it.
      const mentionPaths =
        (mode === "work" || mode === "code") &&
        input.fileMentionPaths !== undefined &&
        input.fileMentionPaths.length > 0
          ? input.fileMentionPaths
          : undefined;
      const words =
        mentionPaths === undefined
          ? JSON.stringify([prompt, input.attachmentIds])
          : JSON.stringify([prompt, input.attachmentIds, mentionPaths]);
      if (changing.current) return;
      const declined = await declineFirst(
        input.attachmentIds.length === 0 && mentionPaths === undefined ? prompt : undefined,
      );
      if (shown.current !== identity || declined === "refused") return;
      const unchanged = promptNow.current.trim() === prompt;
      if (declined === "delivered") {
        // The computer journaled it on the asking turn already.
        hapticSuccess();
        if (unchanged) input.setPrompt("");
        input.onQueued();
        return;
      }
      if (declined === "declined" && !unchanged) {
        ui.setError(DRAFT_CHANGED_WHILE_DECLINING);
        return;
      }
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
            typedByPerson,
          }),
        "The message could not be queued.",
        (status) => {
          if (status === "refused") {
            input.noteUnanswered(undefined);
            return;
          }
          if (status === "unreachable") {
            // Files do not wait on the phone, so a message with them stays here.
            const held =
              input.attachmentIds.length === 0 &&
              input.onUnanswered({
                id: messageId,
                text: prompt,
                typedByPerson,
                ...(mentionPaths === undefined ? {} : { fileMentionPaths: mentionPaths }),
              });
            if (!held) {
              ui.setError("No answer came. Your draft stays here; send it again.");
              return;
            }
          } else hapticSuccess();
          input.noteUnanswered(undefined);
          input.setPrompt("");
          input.onQueued();
        },
      );
    },
    removeQueued: async (messageId) => {
      if (transport === undefined) return;
      await change(
        (snapshot) => removeMobileQueuedMessage({ transport, snapshot, messageId }),
        "The message could not be removed.",
        () => undefined,
      );
    },
    editQueued: async (messageId, prompt, typedByPerson) => {
      if (transport === undefined) return false;
      let saved = false;
      await change(
        (snapshot) =>
          editMobileQueuedMessage({ transport, snapshot, messageId, prompt, typedByPerson }),
        "The message could not be changed.",
        (status) => {
          saved = status === "queued";
        },
      );
      return saved;
    },
    sendQueuedNow: async (messageId) => {
      if (transport === undefined || changing.current) return;
      const payload = queue?.items.find((item) => item.messageId === messageId)?.payload;
      const declined = await declineFirst(
        payload === undefined ? undefined : textOnlyPrompt(payload),
      );
      if (shown.current !== identity || declined === "refused") return;
      await change(
        (snapshot) =>
          declined === "delivered"
            ? removeMobileQueuedMessage({ transport, snapshot, messageId })
            : sendMobileQueuedMessageNow({ transport, snapshot, messageId }),
        "The message could not be sent now.",
        () => undefined,
      );
    },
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
              failure: "The turn could not be stopped. Nothing changed.",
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
