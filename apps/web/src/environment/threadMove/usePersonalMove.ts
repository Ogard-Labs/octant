import type { MoveContinuationField } from "@octant/contracts/thread-protocol";
import type { MovedFirstMessage } from "@octant/client-runtime/thread-move-request-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { scheduleVisibleInterval } from "../../polling/documentVisibility";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  moveMessageKey,
  moveReviewDestination,
  replaceableMoveRead,
  type MoveComputer,
  type ThreadMovePrompt,
} from "@octant/domain/thread-move-prompt";
import type {
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";

type MoveAction =
  | { readonly kind: "prompt"; readonly prompt: ThreadMovePrompt }
  | { readonly kind: "retry" | "inspect" | "cancel" }
  | Omit<Extract<PersonalMoveCommand, { kind: "preview-handover" }>, "threadId">
  | Omit<Extract<PersonalMoveCommand, { kind: "publish-handover" }>, "threadId">
  | Omit<Extract<PersonalMoveCommand, { kind: "preview" }>, "threadId">
  | Omit<Extract<PersonalMoveCommand, { kind: "confirm" }>, "threadId" | MoveContinuationField>;

interface MoveState {
  readonly threadId: string;
  readonly computers?: ReadonlyArray<MoveComputer> | undefined;
  readonly projects?: Extract<PersonalMoveResult, { status: "projects" }> | undefined;
  readonly continueAt?: string | undefined;
  readonly draft?: { readonly continuing: boolean; readonly prompt: string };
  readonly note?: string | undefined;
  readonly history?: Extract<PersonalMoveResult, { status: "available" }>["history"];
  readonly result?: PersonalMoveResult;
  readonly handover?: { readonly destination: string; readonly name: string };
  readonly pending?: MoveAction["kind"];
  readonly uncertain?: boolean;
  readonly continuation?: "accepted" | "unconfirmed";
}

type ContinueMove = {
  readonly mode: ThreadRoute;
  readonly send: (
    threadId: string,
    next: MovedFirstMessage,
    signal: AbortSignal,
  ) => Promise<boolean>;
};

export function usePersonalMove(
  threadId: string,
  baseUrl: string | undefined,
  windowCapability: string | undefined,
) {
  const [review, setReview] = useState<{
    readonly threadId: string;
    readonly prompt: ThreadMovePrompt | undefined;
  }>();
  const [state, setState] = useState<MoveState>();
  const active = useRef<{ controller: AbortController; replaceable: boolean } | undefined>(
    undefined,
  );
  const run = useCallback(
    async (action: MoveAction, continuation?: ContinueMove) => {
      if (!baseUrl || !windowCapability) return;
      if (active.current) {
        if (action.kind !== "prompt" || !active.current.replaceable) return;
        active.current.controller.abort();
      }
      const request = new AbortController();
      active.current = { controller: request, replaceable: replaceableMoveRead(action) };
      setState((previous) => ({ ...previous, threadId, pending: action.kind }));
      let result;
      let inspected: readonly MoveComputer[] | undefined;
      let refusedAt: MoveComputer | undefined;
      let accepted = false;
      try {
        const { requestPersonalMove, previewPromptedMove, movedFirstMessage, moveContinuation } =
          await import("@octant/client-runtime/thread-move-request-client");
        const read = (command: PersonalMoveCommand) =>
          requestPersonalMove(
            { baseUrl, windowCapability, fetch: globalThis.fetch },
            command,
            request.signal,
          );
        if (action.kind === "prompt") {
          const answer = await previewPromptedMove(
            threadId,
            action.prompt.target,
            async (command) => {
              const reply = await read(command);
              if (reply?.status === "available") inspected = reply.computers;
              return reply ? { kind: "result", result: reply } : { kind: "unconfirmed" };
            },
          );
          result = answer.kind === "result" ? answer.result : undefined;
          refusedAt = answer.refusedAt;
        } else {
          result = await read({
            ...action,
            threadId,
            ...(action.kind === "confirm" && continuation
              ? moveContinuation(continuation.mode)
              : {}),
          });
        }
        if (
          !request.signal.aborted &&
          continuation &&
          action.kind === "confirm" &&
          result?.status === "complete" &&
          result.destination === action.destination
        ) {
          const next = movedFirstMessage(continuation.mode, result);
          if (next)
            accepted = await continuation.send(result.destinationThreadId, next, request.signal);
        }
      } catch {
        // A lost response is ambiguous. Only a new inspection can settle it.
      } finally {
        if (active.current?.controller === request) active.current = undefined;
      }
      if (request.signal.aborted) return;
      if (!result && action.kind === "prompt")
        result = { status: "refused" as const, message: "Couldn’t check the move. Try again." };
      if (result) {
        const reply = result;
        const reviewing = moveReviewDestination(reply);
        const previewed = action.kind === "preview" ? action.destination : refusedAt?.memberId;
        setState((previous) => ({
          threadId,
          result: reply,
          projects:
            reply.status === "projects"
              ? reply
              : action.kind === "preview" &&
                  reply.status === "preview" &&
                  previous?.projects?.destination === reply.destination
                ? previous.projects
                : undefined,
          computers:
            reply.status === "available" ? reply.computers : (inspected ?? previous?.computers),
          continueAt: (
            action.kind === "prompt" ? action.prompt.continuing : previous?.continueAt === reviewing
          )
            ? reviewing
            : undefined,
          ...(action.kind === "preview" &&
          previous?.draft &&
          previous.result?.status === "preview" &&
          reply.status === "preview" &&
          moveMessageKey(reply) === moveMessageKey(previous.result)
            ? { draft: previous.draft }
            : {}),
          ...(previewed && reply.status === "refused"
            ? {
                handover: {
                  destination: previewed,
                  name:
                    refusedAt?.name ??
                    previous?.computers?.find((computer) => computer.memberId === previewed)
                      ?.name ??
                    "the other computer",
                },
              }
            : (action.kind === "preview-handover" || action.kind === "publish-handover") &&
                previous?.handover
              ? { handover: previous.handover }
              : {}),
          ...(continuation
            ? { continuation: accepted ? ("accepted" as const) : ("unconfirmed" as const) }
            : previous?.continuation && action.kind !== "preview"
              ? { continuation: previous.continuation }
              : {}),
          note:
            action.kind === "inspect" && "note" in reply && reply.status !== "handover-review"
              ? reply.note
              : action.kind !== "inspect" && previous?.threadId === threadId
                ? previous.note
                : undefined,
          history:
            "history" in reply
              ? reply.history
              : previous?.threadId === threadId
                ? previous.history
                : undefined,
        }));
      } else
        setState((previous) => ({
          threadId,
          history: previous?.history,
          note: previous?.note,
          ...(previous?.handover ? { handover: previous.handover } : {}),
          ...(continuation ? { continuation: "unconfirmed" as const } : {}),
          ...(previous?.result === undefined ? {} : { result: previous.result }),
          uncertain:
            previous?.uncertain === true ||
            action.kind === "confirm" ||
            action.kind === "retry" ||
            action.kind === "cancel",
        }));
    },
    [baseUrl, threadId, windowCapability],
  );

  useEffect(() => {
    setReview(undefined);
    setState(undefined);
    void run({ kind: "inspect" });
    return () => {
      active.current?.controller.abort();
      active.current = undefined;
    };
  }, [run]);

  const watch =
    state?.result?.status === "available" && state.result.watchCheckpoint && !state.uncertain;
  useEffect(() => {
    if (watch) return scheduleVisibleInterval(() => void run({ kind: "inspect" }), 30_000);
  }, [watch, run]);

  if (!baseUrl || !windowCapability || !state || state.threadId !== threadId) return undefined;
  const { result, pending, uncertain } = state;
  const notice = uncertain
    ? "Check the move in Environment before sending another message."
    : result?.status === "complete"
      ? (result.continuedOn ? "Continued on " + result.continuedOn : "Moved to " + result.name) +
        ". This copy is read-only."
      : result?.status === "pending" || pending === "confirm"
        ? "Moving this conversation. Check progress in Environment."
        : undefined;
  return {
    ...(!notice
      ? {
          openInline(prompt?: ThreadMovePrompt) {
            if (active.current && !active.current.replaceable) return;
            setReview({ threadId, prompt });
            void run(prompt ? { kind: "prompt", prompt } : { kind: "inspect" });
          },
          ...(review?.threadId === threadId
            ? {
                inline: {
                  prompt: review.prompt,
                  close() {
                    if (active.current) return;
                    setReview(undefined);
                    void run({ kind: "inspect" });
                  },
                },
              }
            : {}),
        }
      : {}),
    // Environment can be closed without leaving the thread. Keep a person's
    // edits and opt-out with this review, never in persisted composer text.
    ...(result?.status === "preview"
      ? {
          message: {
            draft: state.draft,
            change: (draft: NonNullable<MoveState["draft"]>) =>
              setState((current) => (current?.result === result ? { ...current, draft } : current)),
          },
        }
      : {}),
    ...(state.projects ? { projects: state.projects } : {}),
    ...(state.computers ? { computers: state.computers } : {}),
    ...(state.continueAt ? { continueAt: state.continueAt } : {}),
    ...(pending === "prompt" ? { preparingPrompt: true as const } : {}),
    ...(state.history ? { history: state.history } : {}),
    ...(state.note ? { note: state.note } : {}),
    async readAttachment(index: number) {
      const { requestPersonalMove } =
        await import("@octant/client-runtime/thread-move-request-client");
      const result = await requestPersonalMove(
        { baseUrl, windowCapability, fetch: globalThis.fetch },
        { kind: "read-attachment", threadId, index },
        new AbortController().signal,
      );
      if (result?.status !== "attachment") throw new Error("This attachment is unavailable.");
      const { file } = result;
      return new Blob(
        [
          "text" in file
            ? file.text
            : Uint8Array.from(atob(file.imageBase64), (c) => c.charCodeAt(0)),
        ],
        { type: file.mediaType },
      );
    },
    ...(state.handover ? { handover: state.handover } : {}),
    result,
    run,
    busy: pending !== undefined,
    ...(pending === "preview" ? { checking: true as const } : {}),
    notice,
    ...(!notice && result?.status === "available" && result.alsoContinuesOn
      ? { forkNotice: "Also continues on " + result.alsoContinuesOn + "." }
      : {}),
    uncertain,
    ...(state.continuation ? { continuation: state.continuation } : {}),
  };
}
export type PersonalMoveControl = NonNullable<ReturnType<typeof usePersonalMove>>;
