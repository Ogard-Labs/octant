import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";

type MoveAction =
  | { readonly kind: "retry" | "inspect" | "cancel" }
  | { readonly kind: "preview"; readonly destination: string }
  | { readonly kind: "confirm"; readonly destination: string; readonly review: string };

interface MoveState {
  readonly threadId: string;
  readonly history?: Extract<PersonalMoveResult, { status: "available" }>["history"];
  readonly result?: PersonalMoveResult;
  readonly pending?: MoveAction["kind"];
  readonly uncertain?: boolean;
}

export function usePersonalMove(
  threadId: string,
  baseUrl: string | undefined,
  windowCapability: string | undefined,
) {
  const [state, setState] = useState<MoveState>();
  const active = useRef<AbortController | undefined>(undefined);
  const run = useCallback(
    async (action: MoveAction) => {
      if (!baseUrl || !windowCapability || active.current) return;
      const request = new AbortController();
      active.current = request;
      const command: PersonalMoveCommand = { ...action, threadId };
      setState((previous) => ({ ...previous, threadId, pending: action.kind }));
      let result;
      try {
        const { requestPersonalMove } =
          await import("@octant/client-runtime/thread-move-request-client");
        result = await requestPersonalMove(
          { baseUrl, windowCapability, fetch: globalThis.fetch },
          command,
          request.signal,
        );
      } catch {
        // A lost response is ambiguous. Only a new inspection can settle it.
      } finally {
        if (active.current === request) active.current = undefined;
      }
      if (request.signal.aborted) return;
      if (result) {
        const reply = result;
        setState((previous) => ({
          threadId,
          result: reply,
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
    setState(undefined);
    void run({ kind: "inspect" });
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [run]);

  if (!baseUrl || !windowCapability || !state || state.threadId !== threadId) return undefined;
  const { result, pending, uncertain } = state;
  const notice = uncertain
    ? "Check the move in Environment before sending another message."
    : result?.status === "complete"
      ? "Moved to " + result.name + ". This copy is read-only."
      : result?.status === "pending" || pending === "confirm"
        ? "Moving this conversation. Check progress in Environment."
        : undefined;
  return {
    ...(state.history ? { history: state.history } : {}),
    result,
    run,
    busy: pending !== undefined,
    notice,
    uncertain,
  };
}
export type PersonalMoveControl = NonNullable<ReturnType<typeof usePersonalMove>>;
