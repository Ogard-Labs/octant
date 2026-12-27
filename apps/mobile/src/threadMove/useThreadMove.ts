import { useCallback, useEffect, useRef, useState } from "react";
import type { FederatedRemoteTransport, MobileRemoteTransport } from "@octant/client-runtime";
import {
  movedFirstMessage,
  movedMode,
  previewPromptedMove,
  requestMobilePersonalMove,
  sendMovedMessage,
} from "@octant/client-runtime/thread-move-request-client";
import type { PersonalMoveCommand } from "@octant/contracts/thread-move-requests";
import {
  moveReviewDestination,
  replaceableMoveRead,
  type ThreadMovePrompt,
} from "@octant/domain/thread-move-prompt";
import { pollWhileActive } from "../runtime/pollWhileActive";
import { nativeAppActivity } from "../runtime/usePolledResource";
import {
  moveUnsettled,
  NO_MOVE_YET,
  settleMove,
  type MovePreview,
  type MoveState,
} from "./moveState";

/** How often a move that is under way is looked at again while the app is in front. */
const MOVE_REREAD_MS = 10_000;

type WithoutThread<T> = T extends unknown ? Omit<T, "threadId"> : never;
export type MoveAction =
  | { readonly kind: "prompt"; readonly prompt: ThreadMovePrompt }
  | WithoutThread<
      Extract<
        PersonalMoveCommand,
        { readonly kind: "inspect" | "preview" | "confirm" | "retry" | "cancel" }
      >
    >;

/** One message to send once the move completes, straight to the thread's new computer. */
export interface MoveContinuation {
  readonly preview: MovePreview;
  readonly instruction: string;
  readonly transport: () => FederatedRemoteTransport | undefined;
}

export interface ThreadMove {
  readonly state: MoveState;
  readonly pending: MoveAction["kind"] | undefined;
  readonly run: (action: MoveAction, continuation?: MoveContinuation) => Promise<void>;
}

const CONTINUES = {
  chat: { continueChat: true },
  work: { continueWork: true },
  code: { continueCode: true },
} as const;

/**
 * One thread's move, run by its own computer. The phone keeps no part of it:
 * opening the thread, or bringing the app back, asks the computer where the
 * move stands. A command under way is let finish when the person leaves the
 * thread, since the computer carries on either way and a message promised with
 * the move is sent from here.
 */
export function useThreadMove(
  transport: MobileRemoteTransport | undefined,
  threadId: string | undefined,
): ThreadMove {
  const subject = `${transport?.hostId ?? ""}:${threadId ?? ""}`;
  const [shown, setShown] = useState<{
    readonly subject: string;
    readonly state: MoveState;
    readonly pending?: MoveAction["kind"];
  }>({ subject, state: NO_MOVE_YET });
  const latest = useRef(subject);
  latest.current = subject;
  /** The subjects with a command under way; one command at a time for each. */
  const active = useRef(new Map<string, { replaceable: boolean; controller: AbortController }>());

  const run = useCallback(
    async (action: MoveAction, continuation?: MoveContinuation) => {
      if (transport === undefined || threadId === undefined) return;
      const prior = active.current.get(subject);
      if (prior) {
        if (action.kind !== "prompt" || !prior.replaceable) return;
        prior.controller.abort();
      }
      const controller = new AbortController();
      active.current.set(subject, { replaceable: replaceableMoveRead(action), controller });
      const show = (change: (state: MoveState) => MoveState, pending?: MoveAction["kind"]) => {
        if (latest.current !== subject || controller.signal.aborted) return;
        setShown((previous) => ({
          subject,
          state: change(previous.subject === subject ? previous.state : NO_MOVE_YET),
          ...(pending === undefined ? {} : { pending }),
        }));
      };
      show((state) => state, action.kind);
      try {
        const read = (command: PersonalMoveCommand) =>
          requestMobilePersonalMove(transport, command, controller.signal);
        if (action.kind === "prompt") {
          const answer = await previewPromptedMove(threadId, action.prompt.target, read);
          show((previous) => {
            // A new request retires the old review, even on a lost response.
            const { result: _result, continueAt: _target, ...kept } = previous;
            const state = settleMove(kept, "preview", answer);
            const reviewing = moveReviewDestination(state.result);
            return action.prompt.continuing && reviewing
              ? { ...state, continueAt: reviewing }
              : state;
          });
          return;
        }
        const answer = await read({
          ...action,
          ...(action.kind === "confirm" && continuation !== undefined
            ? CONTINUES[movedMode(continuation.preview)]
            : {}),
          threadId,
        });
        let sent = false;
        if (
          continuation !== undefined &&
          answer.kind === "result" &&
          answer.result.status === "complete" &&
          answer.result.destination === continuation.preview.destination
        ) {
          const { preview } = continuation;
          const next = movedFirstMessage(movedMode(preview), answer.result);
          if (next !== undefined)
            sent = await sendMovedMessage({
              transport: continuation.transport,
              preview,
              threadId: answer.result.destinationThreadId,
              next,
              instruction: continuation.instruction,
              signal: new AbortController().signal,
            }).catch(() => false);
        }
        const refused = answer.kind === "result" && answer.result.status === "refused";
        show((state) => ({
          ...settleMove(state, action.kind, answer),
          // A refused move sent nothing, so nothing about a message is owed.
          ...(continuation === undefined || refused
            ? {}
            : { continuation: sent ? ("accepted" as const) : ("unconfirmed" as const) }),
        }));
      } finally {
        if (active.current.get(subject)?.controller === controller) active.current.delete(subject);
      }
    },
    [subject, threadId, transport],
  );

  useEffect(() => {
    void run({ kind: "inspect" });
  }, [run]);

  const current = shown.subject === subject ? shown : { state: NO_MOVE_YET, pending: undefined };
  const unsettled = moveUnsettled(current.state);
  useEffect(() => {
    if (!unsettled) return;
    return pollWhileActive({
      run: () => void run({ kind: "inspect" }),
      intervalMs: MOVE_REREAD_MS,
      activity: nativeAppActivity,
    });
  }, [run, unsettled]);

  return { state: current.state, pending: current.pending, run };
}
